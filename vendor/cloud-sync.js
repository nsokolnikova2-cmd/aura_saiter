/* Supabase HTTPS transport. No SDK/CDN dependency; credentials never enter the shared room. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.VocCloudSync = factory;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createCloud(config, hooks, env) {
  'use strict';
  const url = new URL(config.url);
  if (url.protocol !== 'https:' || !config.publishableKey) throw new Error('Нужны HTTPS Project URL и публичный ключ Supabase');
  if (/^sb_secret_/.test(config.publishableKey)) throw new Error('Секретный ключ нельзя использовать в браузере');
  if (config.publishableKey.split('.').length === 3) {
    try {
      const part = config.publishableKey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const decoded = typeof atob === 'function' ? atob(part) : Buffer.from(part, 'base64').toString();
      if (JSON.parse(decoded).role === 'service_role') throw new Error('SERVICE_ROLE_FORBIDDEN');
    } catch (err) { if (err.message === 'SERVICE_ROLE_FORBIDDEN') throw new Error('Нужен anon, не service_role ключ'); }
  }
  env = env || { fetch: (...args) => fetch(...args), storage: localStorage, now: () => Date.now() };
  const base = url.origin;
  const prefix = 'voc_cloud_' + url.hostname;
  function read(key, fallback) { try { return JSON.parse(env.storage.getItem(prefix + key)) || fallback; } catch (_) { return fallback; } }
  // Browser storage can be full (big site state + local history). A full disk must NEVER stop
  // a publication from being sent: free the page's own caches once, otherwise keep it in memory.
  let storageIssue = false;
  function write(key, value) {
    const text = JSON.stringify(value);
    try { env.storage.setItem(prefix + key, text); return true; } catch (_) {}
    try { if (hooks.storageFull) hooks.storageFull(); env.storage.setItem(prefix + key, text); return true; } catch (_) {}
    if (key.startsWith('_outbox_')) { try { env.storage.removeItem(prefix + key); } catch (_) {} }
    storageIssue = true; return false;
  }
  let session = read('_session', null), user = null, queue = [], working = false, initialized = false;
  let stateRevision = 0, revision = -1, conflict = false, deferredState = false, generation = 0, rerun = false;
  let pendingProfileEmail = null, accessRevision = null, accessUnavailable = false, characterVersion = 0;
  // Match the SQL editorial allowlist; preserve server-owned settings when an old
  // snapshot gains UI normalization defaults (sections/nav etc.). SQL still
  // validates direct requests independently of this convenience projection.
  const editorialFields=['articles','postOrder','activeArticleId','broadcastRequestId','broadcastSeq','sidebarItems','otherHeadlines','alsoInNews','poll','tickerItems','updatedAt'];
  let canonicalState=null, seenAccessRevision;
  // Small saves: diff against the last state the server is known to hold at a given revision.
  const PATCH_THRESHOLD=env.patchThreshold??100000;
  let patchBase=null, patchBaseRevision=null, patchUnsupported=false;
  const sameJson=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b);
  function statePatch(base,next){
    const top={},drop=[],articles={},removed=[];
    for(const key of Object.keys(next))if(key!=='articles'&&!sameJson(base[key],next[key]))top[key]=next[key];
    for(const key of Object.keys(base))if(key!=='articles'&&!Object.hasOwn(next,key))drop.push(key);
    const before=base.articles&&typeof base.articles==='object'?base.articles:{},after=next.articles&&typeof next.articles==='object'?next.articles:{};
    for(const id of Object.keys(after))if(!sameJson(before[id],after[id]))articles[id]=after[id];
    for(const id of Object.keys(before))if(!Object.hasOwn(after,id))removed.push(id);
    return {top,drop,articles,removed};
  }
  const allowed = new Set(['state_commit','state_live','chat_msg','chat_delete','disc_msg','disc_delete','vote','votes_reset']);
  const status = (text, ok) => hooks.status && hooks.status(text + (storageIssue && queue.length && !ok ? ' · Память браузера заполнена: не закрывайте вкладку, пока не появится «сохранение подтверждено».' : ''), Boolean(ok));
  function persist() { if (user && write('_outbox_' + user.key, queue)) storageIssue = false; }
  async function request(path, body, token, method = 'POST', timeout = 12000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      // Publishable keys identify the app through apikey; they are NOT user JWTs.
      // Legacy anon JWTs are supported, but never send sb_publishable_ as a Bearer token.
      const headers = { apikey: config.publishableKey, 'Content-Type':'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      else if (config.publishableKey.split('.').length === 3) headers.Authorization = 'Bearer ' + config.publishableKey;
      const response = await env.fetch(base + path, {
        method, headers,
        body: method === 'GET' ? undefined : JSON.stringify(body), signal: controller.signal
      });
      const data = response.status === 204 ? null : await response.json();
      if (!response.ok) {
        const messages = {
          email_not_confirmed: 'Email ещё не подтверждён. Владельцу нужно проверить Confirm email в Supabase.',
          over_email_send_rate_limit: 'Превышен лимит отправки писем. Не отправляйте запрос повторно подряд; обратитесь к владельцу сайта.',
          email_address_not_authorized: 'Почтовый сервис проекта не разрешает отправку на этот адрес. Владельцу нужно настроить SMTP или отключить Confirm email.',
          over_request_rate_limit: 'Слишком много попыток входа или регистрации. Подождите немного и повторите.',
          captcha_failed: 'Сервис входа отклонил проверку CAPTCHA. Обратитесь к владельцу сайта.',
          signup_disabled: 'Регистрация отключена в настройках проекта. Обратитесь к владельцу сайта.',
          invalid_credentials: 'Не удалось войти. Проверьте логин (или прежний email) и пароль.',
          user_already_exists: 'Такой логин или email уже зарегистрирован. Переключитесь на «Вход».',
          weak_password: 'Пароль не соответствует требованиям проекта. Используйте более длинный и сложный пароль.'
        };
        const rawMessage = data.msg || data.message || data.error_description || data.error || 'Ошибка облачного сервиса';
        if(path.endsWith('/voc_poll_vote')&&(response.status===404||data.code==='PGRST202'))throw new Error('Для новых вариантов голосования установите cloud/polls-upgrade.sql в Supabase. Голос не подтверждён и остаётся в очереди.');
        if(path.endsWith('/voc_publications')&&(response.status===404||data.code==='PGRST202'))throw new Error('Отложенная публикация ещё не установлена. Владельцу нужно выполнить cloud/scheduled-publications.sql в Supabase.');
        const publicationMessages={PUBLICATION_SCHEDULER_REQUIRED:'Серверный планировщик выключен или не установлен. Нужен cloud/scheduled-publications.sql.',PUBLICATION_TIME_INVALID:'Укажите будущее корусантское время (CRS) с секундами, не дальше 366 дней.',PUBLICATION_SOURCE_CHANGED:'Черновик изменён, удалён или не готов. Откройте актуальную версию и запланируйте её заново.',PUBLICATION_SCHEDULED:'Для материала уже задано расписание. Управление — в кабинете редакции.',PUBLICATION_CONFLICT:'Запись расписания изменилась. Обновите кабинет перед повтором.',PUBLICATION_NOT_FOUND:'Запись не найдена или недоступна.',PUBLICATION_FINAL:'Запись уже опубликована или отменена.',PUBLICATION_QUEUE_FULL:'Очередь заполнена: до 50 ожидающих записей на редактора и 200 на сайт.',PUBLICATION_SECTION_INVALID:'Раздел удалён или недоступен.',PUBLICATION_INVALID:'Проверьте данные публикации.',PUBLICATION_TOO_LARGE:'Материал слишком большой для отложенной публикации.'};
        const publicationCode=Object.keys(publicationMessages).find(code=>String(rawMessage).includes(code));if(publicationCode)throw new Error(publicationMessages[publicationCode]);

        if(/voc_characters|voc_character_update/.test(String(rawMessage))&&(response.status===404||data.code==='PGRST202'))throw new Error('Персонажи ещё не подключены. Владельцу нужно установить cloud/characters.sql в Supabase.');
        const characterMessages={CHARACTER_LIMIT:'Можно создать не более трёх персонажей, включая первого.',CHARACTER_NOT_FOUND:'Персонаж не найден или принадлежит другому игроку.',INVALID_CHARACTER:'Некорректные данные персонажа.'};
        const characterCode=Object.keys(characterMessages).find(code=>String(rawMessage).includes(code));
        if(characterCode)throw new Error(characterMessages[characterCode]);
        if(String(rawMessage).includes('voc_character_username_unique'))throw Object.assign(new Error('Позывной уже занят. Выберите другой.'),{needsNickname:path.endsWith('/voc_me')});
        if(String(rawMessage).includes('voc_discussion_delete')&&(response.status===404||data.code==='PGRST202'))throw new Error('Для удаления обсуждений установите cloud/discussion-delete.sql в Supabase.');
        if(String(rawMessage).includes('voc_discussion_create')&&(response.status===404||data.code==='PGRST202'))throw new Error('Чтобы участники могли создавать темы, владельцу нужно установить cloud/discussion-create.sql в Supabase.');
        const topicMessages={TOPIC_TITLE_INVALID:'Название темы — от 2 до 110 символов.',TOPIC_RATE_LIMIT:'Слишком много новых тем подряд. Подождите несколько минут и попробуйте снова.',TOPIC_LIMIT:'На сайте уже 300 тем. Попросите владельца удалить старые обсуждения.',TOPIC_EXISTS:'Такая тема уже есть. Обновите страницу.',TOPIC_DELETED:'Эта тема была удалена.',BANNED:'Ваш аккаунт заблокирован: создавать темы нельзя.',PROFILE_REQUIRED:'Сначала завершите регистрацию и выберите позывной.',STATE_REQUIRED:'Сайт ещё не загружен в облако. Попробуйте позже.'};
        if(path.endsWith('/voc_discussion_create')){const topicCode=Object.keys(topicMessages).find(code=>String(rawMessage).includes(code));if(topicCode)throw new Error(topicMessages[topicCode]);}
        if(String(rawMessage).includes('voc_achievements')&&(response.status===404||data.code==='PGRST202'))throw new Error('Для достижений установите cloud/achievements.sql в Supabase.');
        if(/voc_dm|voc_ratings/.test(String(rawMessage))&&(response.status===404||data.code==='PGRST202'))throw new Error('Установите обновление cloud/social.sql для ЛС и оценок публикаций.');
        const socialMessages={GROUP_INVALID:'Укажите название группы от 2 до 80 символов и выберите минимум двух участников.',GROUP_MEMBERS:'Выберите разных участников. Нельзя добавить себя или второго персонажа одного игрока.',GROUP_FULL:'В группе может быть не больше 20 участников.',DM_FORBIDDEN:'Нет доступа к этой переписке.',DM_UNAVAILABLE:'Переписка недоступна: проверьте блокировку собеседника.',DM_INVALID:'Сообщение должно содержать от 1 до 2000 символов.',DM_REQUEST_CONFLICT:'Запрос отправки уже использован. Обновите диалог.',DM_RATE_LIMIT:'Между личными сообщениями нужна пауза 2 секунды.',DM_DAILY_LIMIT:'Не более 200 личных сообщений за 24 часа.',DM_THREAD_LIMIT:'Не более 20 новых диалогов за 24 часа.',POST_NOT_FOUND:'Публикация уже удалена или ещё не сохранена.',RATING_INVALID:'Недопустимая оценка публикации.'};
        const socialCode=Object.keys(socialMessages).find(code=>String(rawMessage).includes(code));
        if(socialCode)throw new Error(socialMessages[socialCode]);
        const profileMessages = {
          INVALID_USERNAME:'Позывной должен содержать от 2 до 24 символов без переносов строк.',
          INVALID_STATUS:'Статус должен содержать от 1 до 80 символов без переносов строк.',
          INVALID_BIO:'Описание должно быть не длиннее 500 символов.',
          INVALID_LOCATION:'Местоположение должно быть не длиннее 80 символов.',
          INVALID_AVATAR:'Фото не принято. Выберите JPG, PNG или WebP заново.'
        };
        const profileCode = Object.keys(profileMessages).find(code => String(rawMessage).includes(code));
        const missingRoles = /voc_access_me|voc_staff_members|voc_set_access|voc_moderate/.test(String(rawMessage)) && (response.status === 404 || data.code === 'PGRST202');
        const missingProfiles = /voc_profile_update|voc_public_profiles/.test(String(rawMessage)) && (response.status === 404 || data.code === 'PGRST202');
        const roleMessages={ROLE_MANAGER_REQUIRED:'Нет права управлять ролями.',OWNER_PROTECTED:'Аккаунт владельца и собственную роль менять нельзя.',OWNER_REQUIRED:'Только владелец назначает и снимает помощников.',ROLE_CONFLICT:'Роль уже изменена другим руководителем. Обновите список.',SETTINGS_FORBIDDEN:'Редактор может менять публикации, но не настройки сайта.',EDITOR_REQUIRED:'Для публикации нужна роль редактора.',MODERATOR_REQUIRED:'Нет права модерировать участников.',PROTECTED_MEMBER:'Этого участника нельзя заблокировать с вашими правами.',BANNED:'Действие запрещено: аккаунт заблокирован.'};
        const suggestionMessages={SUGGESTION_DRAFT_LIMIT:'Можно хранить не более 10 личных черновиков. Удалите ненужные.',SUGGESTION_INVALID:'Проверьте заголовок (3–180 символов), лид (до 800) и текст (1–12 абзацев, до 2500 символов каждый).',SUGGESTION_SECTION_INVALID:'Раздел удалён или недоступен. Выберите существующий раздел.',SUGGESTION_REVIEW_REQUIRED:'Нет права просматривать очередь модерации.',SUGGESTION_CONFLICT:'Предложение уже изменилось. Обновите список; введённый текст оставлен в форме.',SUGGESTION_NOT_FOUND:'Предложение не найдено или недоступно.',SUGGESTION_COOLDOWN:'Между новыми предложениями нужна пауза 30 секунд.',SUGGESTION_LIMIT:'Не более 5 предложений за 24 часа и 3 ожидающих проверки.',SUGGESTION_FINAL:'Материал уже опубликован, отклонён или возвращён автору. Обновите список.',SUGGESTION_REASON_REQUIRED:'Укажите замечания или причину отклонения для автора.',SUGGESTION_SITE_NOT_READY:'Облачное состояние сайта ещё не готово к публикации.'};
        const suggestionCode=Object.keys(suggestionMessages).find(key=>String(rawMessage).includes(key));
        if(/voc_reader|voc_article_history/.test(path+String(rawMessage))&&(response.status===404||data.code==='PGRST202'))throw new Error('Установите единое обновление docs/reader-editor-install.txt в Supabase SQL Editor.');
        const readerMessages={READER_INVALID:'Проверьте заполненные поля.',READER_CONFLICT:'Данные уже изменены в другой вкладке. Обновите список.',READER_FORBIDDEN:'Можно действовать только своим персонажем.',READER_NOT_FOUND:'Объект не найден или уже закрыт.',READER_LIMIT:'Достигнут лимит. Удалите старые записи.',EDITOR_REQUIRED:'Нужны права редакции.',HISTORY_NOT_FOUND:'Версия не найдена.',HISTORY_INVALID:'Эту версию нельзя восстановить.',STATE_CONFLICT:'Сайт изменился. Обновите историю и повторите.'};
        const readerCode=/voc_reader|voc_article_history/.test(path)&&Object.keys(readerMessages).find(code=>String(rawMessage).includes(code));if(readerCode)throw new Error(readerMessages[readerCode]);
        if(String(rawMessage).includes('voc_editorial_appeals')&&(response.status===404||data.code==='PGRST202'))throw new Error('Обращения в редакцию ещё не подключены. Владельцу нужно запустить единое обновление docs/reader-editor-install.txt в Supabase.');
        const appealMessages={APPEAL_INVALID:'Выберите тему, укажите заголовок 3–140 символов и текст 10–4000 символов.',APPEAL_LIMIT:'Слишком много обращений подряд. Попробуйте позже (до 3 в час с одного адреса; до 5 в сутки на аккаунт).',APPEAL_COOLDOWN:'Подождите 30 секунд перед следующим обращением.',APPEAL_BUSY:'Редакция получила слишком много обращений от гостей. Войдите в аккаунт или попробуйте позже.',APPEAL_CONFLICT:'Обращение уже изменено. Обновите список; ваш текст оставлен в форме.',APPEAL_NOT_FOUND:'Обращение не найдено или уже удалено.',APPEAL_STAFF_REQUIRED:'Входящие обращения видит только редакция.',APPEAL_HANDLER_REQUIRED:'Отвечать на обращения могут главный редактор и помощники.'};
        const appealCode=path.includes('voc_editorial_appeals')&&Object.keys(appealMessages).find(key=>String(rawMessage).includes(key));if(appealCode)throw new Error(appealMessages[appealCode]);
        if(path.endsWith('/voc_shadow_ping')&&(response.status===404||data.code==='PGRST202'))throw Object.assign(new Error('Выбор пинга ещё не подключён. Владельцу нужно выполнить обновлённый cloud/shadow-bot.sql в Supabase.'),{pingMissing:true});
        if(path.includes('voc_shadow')&&(response.status===404||data.code==='PGRST202'))throw new Error('Теневая страница ещё не подключена. Владельцу нужно выполнить cloud/shadow.sql в Supabase → SQL Editor.');
        const shadowMessages={SHADOW_EDITOR_REQUIRED:'Редактировать «Вестник Независимых Систем» могут только редакторы КНС. Попросите владельца выдать доступ.',SHADOW_OWNER_REQUIRED:'Это может только владелец сайта.',SHADOW_NOT_FOUND:'Публикация не найдена — возможно, её уже удалили.',SHADOW_INVALID_RUBRIC:'Проверьте рубрику: название 2–40 символов, цвет, вид (не больше 20 рубрик).',SHADOW_INVALID_TEXT:'Заголовок 3–180 символов, лид до 800, текст до 12000, подпись до 60 символов.',SHADOW_INVALID_IMAGE:'Фото: только ссылка, начинающаяся с https://.',SHADOW_INVALID_MEDIA:'Видео и документы: до 10 штук, только ссылки https:// (документы — Google Документы, Таблицы, Презентации, Формы или Диск).',SHADOW_CONFLICT:'Публикацию уже изменили в другой вкладке или другой редактор. Ваш текст остался в форме — обновите и повторите.',SHADOW_USER_NOT_FOUND:'Не найден аккаунт или персонаж с таким именем.',SHADOW_ACTION:'Неизвестное действие. Обновите страницу (Ctrl+F5).',SHADOW_LAST_RUBRIC:'Нельзя удалить последнюю рубрику.',SHADOW_RUBRIC_IN_USE:'В рубрике есть публикации — выберите, куда их перенести.',SHADOW_TASK_LIMIT:'На сегодня заданий для ИИ слишком много (40 в сутки). Попробуйте завтра.',SHADOW_FORBIDDEN:'Нет доступа.',SHADOW_PING_ROLES:'Роли: до 10 штук, у каждой название 1–60 символов и ID из 15–25 цифр («Копировать ID роли»), без повторов.',SHADOW_PING_ROLE:'Этой роли нет в списке ролей для пинга. Обновите страницу и выберите заново.'};
        if(path.endsWith('/voc_galaxy')){if(response.status===404||data.code==='PGRST202')throw Object.assign(new Error('GALAXY_NOT_INSTALLED'),{status:404});const galaxyCode=String(rawMessage).match(/GALAXY_[A-Z_]+/);throw Object.assign(new Error(galaxyCode?galaxyCode[0]:String(rawMessage)),{status:response.status,code:data.code||''});}
        const shadowCode=path.includes('voc_shadow')&&Object.keys(shadowMessages).find(key=>String(rawMessage).includes(key));if(shadowCode)throw new Error(shadowMessages[shadowCode]);
        if(String(rawMessage).includes('voc_suggestion_lifecycle')&&(response.status===404||data.code==='PGRST202'))throw new Error('Для отзыва и удаления предложений установите suggestion-lifecycle.sql в Supabase.');
        if(String(rawMessage).includes('voc_post_suggestions')&&(response.status===404||data.code==='PGRST202'))throw new Error('Предложения постов ещё не подключены. Владельцу нужно установить SQL post-suggestions.sql.');
        if(String(rawMessage).includes('PACKET_TOO_LARGE'))throw new Error('PACKET_TOO_LARGE: изменения больше 2,5 МБ за одну отправку. Если сайт ещё не обновлён — запустите единый SQL-установщик и обновите сайт; иначе в статье слишком тяжёлая картинка: вставьте её ссылкой или уменьшите.');
        if(suggestionCode)throw new Error(suggestionMessages[suggestionCode]);
        if(String(rawMessage).includes('voc_notification_delete')&&(response.status===404||data.code==='PGRST202'))throw new Error('Для удаления уведомлений установите notification-delete.sql в Supabase.');
        if(String(rawMessage).includes('voc_editorial')&&(response.status===404||data.code==='PGRST202'))throw new Error('Установите обновление editorial-workflow.sql в Supabase.');
        const workflowMessages={ANNOUNCEMENT_CONFLICT:'Объявление уже изменили. Обновите кабинет; ваш текст оставлен в форме.',ANNOUNCEMENT_INVALID:'Укажите заголовок 3–120 символов, текст до 1200 и дату снятия в ближайшие 90 дней.',EDITORIAL_REQUIRED:'Для кабинета нужна роль сотрудника редакции.',EDITORIAL_INVALID:'Некорректное действие кабинета редакции.'};
        const workflowCode=Object.keys(workflowMessages).find(key=>String(rawMessage).includes(key));if(workflowCode)throw new Error(workflowMessages[workflowCode]);
        const roleCode=Object.keys(roleMessages).find(key=>String(rawMessage).includes(key));
        const friendly = missingRoles ? 'Роли ещё не настроены в облаке. Владельцу нужно выполнить cloud/roles.sql.' : roleCode ? roleMessages[roleCode] : missingProfiles ? 'Профили ещё не включены в облаке. Владельцу нужно выполнить cloud/profiles.sql в SQL Editor.' : String(rawMessage).includes('voc_username_unique') ? 'Позывной уже занят. Укажите другой позывной и повторите отправку формы.' : profileCode ? profileMessages[profileCode] : rawMessage;
        const error = new Error(messages[data.code || data.error_code] || friendly);
        error.code=data.code||data.error_code||'';
        error.eventCode=['EDITOR_REQUIRED','SETTINGS_FORBIDDEN','FORBIDDEN'].find(code=>String(rawMessage)===code);
        error.status = response.status;
        error.accessDenied = Boolean(roleCode) || String(rawMessage)==='FORBIDDEN';
        error.needsNickname = String(rawMessage).includes('voc_username_unique');
        throw error;
      }
      return data;
    } finally { clearTimeout(timer); }
  }
  async function token() {
    if (!session) return null;
    if (Number(session.expires_at) * 1000 < env.now() + 60000) {
      try {
        const next = await request('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token });
        session = next; write('_session', session);
      } catch (err) {
        if (err.status === 400 || err.status === 401) {
          session = null; user = null; queue = []; write('_session', null); hooks.user(null);
        }
        throw err;
      }
    }
    return session.access_token;
  }
  async function rpc(name, params, authenticated) {
    const access = authenticated ? await token() : null;
    if (authenticated && !access) throw new Error('Войдите в облачный аккаунт');
    return request('/rest/v1/rpc/' + name, params, access);
  }
  async function refreshAccess(force=false) {
    if(!user || (accessUnavailable&&!force))return;
    const owner=user.key, activeGeneration=generation;
    try {
      const access=await rpc('voc_access_me',{},true);
      if(generation!==activeGeneration||user?.key!==owner)return;
      if(!['owner','deputy','editor','moderator','member'].includes(access?.accessRole))throw Error('Облако не подтвердило права доступа');
      accessUnavailable=false;accessRevision=access.accessRevision;
      const changed=user.accessRole!==access.accessRole||user.isAdmin!==access.isAdmin;
      user={...user,...access};if(changed)hooks.user(user);
    }catch(error){
      if(error.status===404){accessUnavailable=true;return;}
      throw error;
    }
  }
  async function profile(username, role) {
    const context=generation;
    const loaded = await rpc('voc_me', { p_username: username || session.user?.user_metadata?.username || ('Участник-' + String(session.user?.id || '').slice(0,8)), p_role: role || session.user?.user_metadata?.role || 'Гражданин' }, true);
    if(context!==generation)throw Error('Аккаунт изменился во время входа');
    user=loaded;
    const savedCharacter=read('_character_'+user.key,null);
    if(savedCharacter && savedCharacter!==user.key){
      try {
        const list=await characterList();
        const selected=list.characters.find(value=>value.key===savedCharacter);
        if(selected)user=withCharacter(selected);
      }catch(error){if(context!==generation)throw error;status('Не удалось восстановить персонажа. Пока выбран основной профиль; откройте «Мои персонажи».',false);}
    }
    queue = read('_outbox_' + user.key, []);
    accessUnavailable=false;accessRevision=null;
    revision=-1;
    hooks.user(user);
    return user;
  }
  function withCharacter(value) {
    if(!value||typeof value.key!=='string'||typeof value.username!=='string')throw Error('Облако не подтвердило персонажа');
    return {...user,...value,key:user.key,characterId:value.key,isAdmin:user.isAdmin,accessRole:user.accessRole};
  }
  async function characterList(action='list',data={}) {
    const owner=user?.key,context=generation;
    if(!owner)throw Error('Сначала войдите в аккаунт');
    const result=await rpc('voc_characters',{p_action:action,p_data:data},true);
    if(context!==generation||user?.key!==owner)throw Error('Аккаунт изменился во время операции');
    if(!Array.isArray(result?.characters)||result.characters.length>3||result.limit!==3)throw Error('Облако не подтвердило список персонажей');
    return result;
  }
  async function chooseCharacter(id,createName) {
    const task=++characterVersion;
    const result=await characterList(createName===undefined?'list':'create',createName===undefined?{}:{username:createName});
    if(task!==characterVersion)throw Error('Выбор персонажа уже изменился');
    const selected=result.characters.find(value=>value.key===(createName===undefined?id:result.createdId));
    if(!selected)throw Error('Облако не подтвердило персонажа');
    user=withCharacter(selected);write('_character_'+user.key,user.characterId);
    hooks.user(user);
    return user;
  }
  function deliver(snapshot) {
    if (snapshot.cloudRevision === revision && !deferredState) return;
    revision = snapshot.cloudRevision;
    const applied = hooks.snapshot(snapshot);
    deferredState = applied === false;
    if (!deferredState) stateRevision = snapshot.stateRevision;
    initialized = true;
  }
  async function pull(force=false) {
    const snapshot = await rpc('voc_snapshot', {p_since: force||deferredState ? -1 : revision}, false);
    if (snapshot && snapshot.unchanged) return;
    if (snapshot && snapshot.accessRevision !== undefined) seenAccessRevision = snapshot.accessRevision;
    if(user&&snapshot&&(snapshot.accessRevision!==undefined&&snapshot.accessRevision!==accessRevision))await refreshAccess(snapshot.accessRevision!==undefined);
    if (!snapshot || typeof snapshot.stateRevision !== 'number') throw new Error('Выполните cloud/schema.sql в SQL Editor');
    if(snapshot.state&&typeof snapshot.state==='object'){canonicalState=snapshot.state;patchBase=snapshot.state;patchBaseRevision=snapshot.stateRevision;}
    if(force)revision=-1;
    deliver(snapshot);
  }
  function rebaseEditorState(entry) {
    if(user?.accessRole!=='editor'||!entry.packet.type.startsWith('state_')||!entry.packet.state||!canonicalState)return;
    const own=entry.packet.state;
    entry.packet.state={...canonicalState,...Object.fromEntries(editorialFields.filter(key=>Object.hasOwn(own,key)).map(key=>[key,own[key]]))};
  }
  function promoteTopicDependency(entry) {
    // Older clients queued the first comment BEFORE publishing its new topic.
    // Promote only the first pending committed snapshot, never reverse snapshots
    // or discard a comment. The server still checks role and expected revision.
    if(!queue.includes(entry)||entry.packet.type!=='disc_msg')return false;
    const topicId=entry.packet.comment?.topicId;
    if(!topicId)return false;
    const index=queue.findIndex(item=>['state_commit','state_live'].includes(item.packet.type));
    if(index<=queue.indexOf(entry))return false;
    const dependency=queue[index];
    if(dependency.packet.type!=='state_commit'||!Array.isArray(dependency.packet.state?.discussionTopics)||
       !dependency.packet.state.discussionTopics.some(topic=>topic.id===topicId))return false;
    queue.splice(index,1);queue.splice(queue.indexOf(entry),0,dependency);persist();return true;
  }
  async function ensureDefaultDiscussion() {
    // A local UI fallback is not a server topic. Repair only an empty topic list,
    // using the exact current server snapshot and its CAS revision, never a local draft.
    if(!['owner','deputy'].includes(user?.accessRole)||!canonicalState||canonicalState.discussionTopicsInitialized===true||
      !canonicalState.articles||typeof canonicalState.articles!=='object'||
      (Array.isArray(canonicalState.discussionTopics)&&canonicalState.discussionTopics.length))return;
    const owner=user.key,context=generation;
    const fresh=await rpc('voc_snapshot',{p_since:-1},false);
    if(context!==generation||owner!==user?.key)return;
    if(!fresh?.state?.articles||fresh.state.discussionTopicsInitialized===true||(Array.isArray(fresh.state.discussionTopics)&&fresh.state.discussionTopics.length)){await pull();return;}
    const packet={type:'state_commit',msgId:'repair-default-topic-'+fresh.stateRevision,state:{...fresh.state,discussionTopics:[{id:'topic-main',title:'Общее обсуждение новостей',author:'Редакция',isEditor:true,createdAt:env.now()}]}};
    try{
      const result=await rpc('voc_apply',{p_event:packet,p_expected:fresh.stateRevision},true);
      if(context!==generation)return;
      if(result?.ok!==true||result.msgId!==packet.msgId)throw Error('Нет подтверждения восстановления общей темы');
      // Rebase only snapshots based on the exact revision we just extended; the
      // only added content is our own default topic. Older/conflicting drafts stay intact.
      for(const entry of queue){
        if(entry.packet.type.startsWith('state_')&&entry.base===fresh.stateRevision){
          const topics=entry.packet.state?.discussionTopics;
          if(entry.packet.state&&!topics?.some(topic=>topic.id==='topic-main'))entry.packet.state.discussionTopics=[...(Array.isArray(topics)?topics:[]),packet.state.discussionTopics[0]];
          entry.base=result.stateRevision;
        }
      }
      persist();
      if(hooks.committed)hooks.committed();
      await pull();
    }catch(error){
      if(context!==generation)return;
      if(error.message.includes('STATE_CONFLICT')){await pull();return;}
      throw error;
    }
  }
  async function sync() {
    if (working) { rerun = true; return; }
    working = true;
    rerun = false;
    try {
      // First load: news snapshot and account restore travel in parallel (the snapshot is public),
      // so readers see fresh news without waiting for the login round trips.
      if (session && !user && !initialized) {
        const early = pull().then(()=>null,error=>error);
        try { await profile(); } finally { const failed = await early; if (failed && !initialized) await pull(); else if (!failed && user && seenAccessRevision !== undefined && seenAccessRevision !== accessRevision) await refreshAccess(true); }
      }
      if (session && !user) await profile();
      if (!initialized) await pull();
      let repairIssue=null;
      if(user)try{await ensureDefaultDiscussion();}catch(error){repairIssue='Общая тема пока не восстановлена: '+error.message;}
      const failed=new Set();let lastIssue=null;
      if (user) {
        while (queue.length) {
          // Publication conflicts and rejected comments must not freeze unrelated
          // chat, deletion, votes or messages to other existing topics.
          const entry=queue.find(item=>!failed.has(item.packet.msgId)&&(!conflict||!item.packet.type.startsWith('state_')));
          if(!entry)break;
          const activeGeneration = generation;
          let result;
          // Members may add discussion topics (discussion-create.sql) without changing the editorial
          // revision. Editors cannot change those settings, so their save always carries the latest
          // server copy of every non-editorial field.
          rebaseEditorState(entry);
          // Editorial saves send only the changes (voc_state_patch) when the server holds exactly the
          // state this save was based on; otherwise, or before the SQL is installed, the full snapshot.
          // Small sites keep the original full-snapshot path; above ~100 KB only the diff travels.
          const large=entry.packet.type.startsWith('state_')&&entry.packet.state&&!patchUnsupported&&JSON.stringify(entry.packet.state).length>PATCH_THRESHOLD;
          // Unknown/stale base: read the server copy once (revisions only grow, so if it is still not the
          // save's base the server answers STATE_CONFLICT as before instead of PACKET_TOO_LARGE).
          if(large&&patchBaseRevision!==entry.base)try{
            const fresh=await rpc('voc_snapshot',{p_since:-1},false);
            if(fresh&&fresh.state&&typeof fresh.state==='object'&&typeof fresh.stateRevision==='number'){patchBase=fresh.state;patchBaseRevision=fresh.stateRevision;}
          }catch(_){}
          if(generation!==activeGeneration)return;
          const patchable=large&&!!patchBase;
          try {
            result = patchable
              ? await rpc('voc_state_patch', { p_event: { type:entry.packet.type, msgId:entry.packet.msgId, statePatch:statePatch(patchBase,entry.packet.state) }, p_expected: entry.base }, true)
              : await rpc(entry.packet.type==='vote'&&entry.packet.pollVersion===2?'voc_poll_vote':'voc_apply', { p_event: entry.packet, p_expected: entry.base }, true);
          }
          catch(error){
            if(generation!==activeGeneration)return;
            if(patchable&&(error.status===404||['PGRST202','42883'].includes(error.code)||/voc_state_patch/.test(error.message)&&/does not exist|could not find/i.test(error.message))){patchUnsupported=true;continue;}
            if(error.message.includes('TOPIC_NOT_FOUND')&&promoteTopicDependency(entry))continue;
            const voteError=entry.packet.type==='vote'&&['POLL_NOT_FOUND','INVALID_VOTE'].find(code=>error.message.includes(code));
            if(voteError){queue=queue.filter(item=>item.packet.msgId!==entry.packet.msgId);persist();if(hooks.rejected)hooks.rejected(entry.packet,voteError);continue;}
            if(error.message.includes('SETTINGS_FORBIDDEN')&&user?.accessRole==='editor'&&entry.packet.state&&!entry.settingsRetried){
              entry.settingsRetried=true;try{await pull(true);}catch(_){}
              if(generation!==activeGeneration)return;
              continue;
            }
            const code=['TOPIC_NOT_FOUND','INVALID_MESSAGE','MESSAGE_EXISTS','FORBIDDEN','SETTINGS_FORBIDDEN','EDITOR_REQUIRED','STATE_CONFLICT'].find(code=>error.message.includes(code)||error.eventCode===code);
            if(code){
              entry.error=code;failed.add(entry.packet.msgId);lastIssue=code;persist();
              if(code==='STATE_CONFLICT')conflict=true;
              if(hooks.rejected)hooks.rejected(entry.packet,code);
              continue;
            }
            throw error;
          }
          if (generation !== activeGeneration) return;
          if (!result.ok || result.msgId !== entry.packet.msgId) throw new Error('Нет подтверждения сохранения');
          queue = queue.filter((item) => item.packet.msgId !== entry.packet.msgId);
          // Later edits from this client were based on its own unconfirmed edit, not a competing writer.
          if (entry.packet.type.startsWith('state_')) {
            for (const next of queue) if (next.base === entry.base) next.base = result.stateRevision;
            stateRevision = result.stateRevision;
            if (entry.packet.state) { patchBase = entry.packet.state; patchBaseRevision = result.stateRevision; }
          }
          persist();
          if (hooks.committed) hooks.committed();
          if (hooks.applied) hooks.applied(entry.packet);
        }
      }
      await pull(Boolean(lastIssue));
      if (hooks.settled) hooks.settled();
      const issueText=lastIssue==='TOPIC_NOT_FOUND'?'Тема не найдена. Сообщение сохранено на устройстве — выберите тему в разделе помощи ниже.':lastIssue==='INVALID_MESSAGE'?'Сообщение не принято: допустимо от 1 до 800 символов. Копия сохранена.':lastIssue==='EDITOR_REQUIRED'?'Для этого изменения нужна роль редактора. Локальная копия сохранена.':lastIssue?'Часть действий не принята облаком. Копии сохранены в разделе помощи.':'';
      status(conflict ? 'Конфликт публикации: копия сохранена на устройстве. Чат и обсуждения синхронизируются отдельно.' : issueText||repairIssue||('Облачная база подключена · ' + (queue.length ? 'в очереди: ' + queue.length : 'сохранение подтверждено')), !conflict&&!lastIssue&&!repairIssue);
    } catch (err) {
      // A revoked role must become visible even if an old outbox entry is rejected.
      try { if(user&&err.accessDenied)await pull(); } catch (_) {}
      if (err.needsNickname) pendingProfileEmail = session?.user?.email;
      rerun = false; // retry failures on the scheduled fallback, not a tight microtask loop
      if (err.message.includes('STATE_CONFLICT')) conflict = true;
      status(conflict ? 'Конфликт публикации. Скачайте локальную копию; серверную версию не перезаписываем.' : 'Облако: ' + (err.message.includes('TOPIC_NOT_FOUND')?'Тема обсуждения ещё не сохранена или уже удалена (TOPIC_NOT_FOUND). Сообщение сохранено на устройстве':err.message) + (queue.length ? ' · изменения остаются в очереди' : ''), false);
    } finally {
      working = false;
      if (rerun) { rerun = false; Promise.resolve().then(sync); }
    }
  }
  return {
    async start() {
      // Profile restoration is inside the same single-flight guard as polling/writes.
      await sync();
    },
    sync,
    accessToken: token,
    async publications(action,data={}) {
      const owner=user?.key,context=generation,character=characterVersion;
      if(!owner)throw new Error('Сначала войдите в аккаунт');
      const result=await rpc('voc_publications',{p_action:action,p_data:data},true);
      if(context!==generation||owner!==user?.key||character!==characterVersion)throw new Error('Аккаунт или персонаж изменился во время операции');
      return result;
    },
    async reader(action,data={}) {
      const publicAction=['hub','profile'].includes(action),owner=user?.key,activeGeneration=generation,character=characterVersion;
      if(!publicAction&&!owner)throw new Error('Сначала войдите в аккаунт');
      const result=await rpc('voc_reader',{p_action:action,p_data:data},!publicAction);
      if(!publicAction&&(generation!==activeGeneration||user?.key!==owner||character!==characterVersion))throw new Error('Аккаунт или персонаж изменился во время операции');
      if(action==='hub_save'||action==='restore'){if(hooks.committed)hooks.committed();try{await sync();}catch(_){}}
      return result;
    },
    async articleHistory(action,data={}) {
      const owner=user?.key,activeGeneration=generation;if(!owner)throw new Error('Сначала войдите в аккаунт');
      const result=await rpc('voc_article_history',{p_action:action,p_data:data},true);
      if(generation!==activeGeneration||user?.key!==owner)throw new Error('Аккаунт изменился во время операции');
      if(action==='restore'){if(hooks.committed)hooks.committed();try{await sync();}catch(_){}}
      return result;
    },
    async editorial(action,data={}) {
      const owner=user?.key,activeGeneration=generation;if(!owner)throw new Error('Сначала войдите в аккаунт');
      const result=action==='notification_delete'?await rpc('voc_notification_delete',{p_id:data.id||null,p_all:data.all===true},true):await rpc('voc_editorial',{p_action:action,p_data:data},true);
      if(generation!==activeGeneration||user?.key!==owner)throw new Error('Аккаунт изменился во время операции');
      if(action==='announcement_save'||action==='announcement_clear'){if(hooks.committed)hooks.committed();try{await sync();}catch(_){}}
      return result;
    },
    // Кантина: restore the signed-in account (and chosen character) WITHOUT downloading the whole site snapshot.
    async identify() {
      if (session && !user) { try { await profile(); } catch (error) { if (!user) return null; } }
      return user ? {...user} : null;
    },
    // Кантина: shared record tables. Reading is public; results are accepted only from signed-in accounts.
    async games(action,data={}) {
      const owner=user?.key||null,activeGeneration=generation;
      const result=await rpc('voc_games',{p_action:action,p_data:data},Boolean(owner&&session));
      if(generation!==activeGeneration||(user?.key||null)!==owner)throw new Error('Аккаунт изменился во время операции');
      return result;
    },
    get user() { return user ? {...user} : null; },
    // Карта Галактики (отдельная страница): только чтение новостей; доступ проверяет база (пока — только владелец).
    async galaxy(action,data={}) {
      const owner=user?.key||null,activeGeneration=generation;
      const result=await rpc('voc_galaxy',{p_action:action,p_data:data},Boolean(owner&&session));
      if(generation!==activeGeneration||(user?.key||null)!==owner)throw new Error('Аккаунт изменился во время операции');
      return result;
    },
    // «Вестник Независимых Систем»: reading is public; editing is checked by the database (shadow editors / owner).
    async shadow(action,data={}) {
      const owner=user?.key||null,activeGeneration=generation;
      const result=await rpc('voc_shadow',{p_action:action,p_data:data},Boolean(owner&&session));
      if(generation!==activeGeneration||(user?.key||null)!==owner)throw new Error('Аккаунт изменился во время операции');
      return result;
    },
    // Пинги бота КНС: список ролей, публикация с выбранной ролью, настройка списка (владелец).
    async shadowPing(action,data={}) {
      const owner=user?.key||null,activeGeneration=generation;
      if(!owner)throw new Error('Войдите в аккаунт');
      const result=await rpc('voc_shadow_ping',{p_action:action,p_data:data},true);
      if(generation!==activeGeneration||(user?.key||null)!==owner)throw new Error('Аккаунт изменился во время операции');
      return result;
    },
    // «Обращение в редакцию»: guests call anonymously, signed-in users with their session.
    async appeals(action,data={}) {
      const owner=user?.key||null,activeGeneration=generation;
      const result=await rpc('voc_editorial_appeals',{p_action:action,p_data:data},Boolean(owner&&session));
      if(generation!==activeGeneration||(user?.key||null)!==owner)throw new Error('Аккаунт изменился во время операции');
      return result;
    },
    async suggestions(action,data={}) {
      const owner=user?.key,activeGeneration=generation;
      if(!owner)throw new Error('Сначала войдите в аккаунт');
      let result;
      try{result=await rpc(['list','get','withdraw','delete'].includes(action)?'voc_suggestion_lifecycle':'voc_post_suggestions',{p_action:action,p_data:data},true);}
      catch(error){
        // Before the small upgrade is installed, preserve existing reading/review.
        // Never retry mutations through another endpoint.
        if(['list','get'].includes(action)&&error.message.includes('suggestion-lifecycle.sql')){
          if(generation!==activeGeneration||user?.key!==owner)throw new Error('Аккаунт изменился во время операции');
          result=await rpc('voc_post_suggestions',{p_action:action,p_data:data},true);
        }else throw error;
      }
      if(generation!==activeGeneration||user?.key!==owner)throw new Error('Аккаунт изменился во время операции');
      if(action==='publish'&&result?.status==='published') {
        if(hooks.committed)hooks.committed();
        // Publication is already atomic on the server. A refresh failure must not
        // masquerade as a rejected publish, or encourage a duplicate submission.
        try{await sync();}catch(_){}
      }
      return result;
    },
    async dm(action,data={}) {
      const owner=user?.key,character=user?.characterId||owner,context=generation,version=characterVersion;
      if(!owner)throw Error('Сначала войдите в аккаунт');
      let result;try{result=await rpc('voc_dm',{p_action:action,p_data:{...data,character}},true);}catch(error){
        if(['search','group_create'].includes(action)&&/Нет доступа к этой переписке|Сообщение должно содержать/.test(error.message))throw Error('Для поиска людей и создания групп установите обновление cloud/messenger.sql.');
        throw error;
      }
      if(context!==generation||user?.key!==owner||character!==(user?.characterId||user?.key)||version!==characterVersion)throw Error('Аккаунт или персонаж изменился во время операции');
      return result;
    },
    async ratings(post,value) {
      const owner=user?.key,context=generation;
      if(value!==undefined&&!owner)throw Error('Сначала войдите в аккаунт');
      const result=await rpc('voc_ratings',{p_action:value===undefined?'get':'set',p_data:{post,...(value===undefined?{}:{value})}},Boolean(owner));
      if(context!==generation||user?.key!==owner)throw Error('Аккаунт изменился во время оценки');
      if(result?.post!==post||![result.likes,result.dislikes].every(v=>Number.isSafeInteger(v)&&v>=0)||![-1,0,1].includes(result.mine))throw Error('Облако не подтвердило оценку');
      return result;
    },
    async achievements(profileId) {
      const owner=user?.key,context=generation,own=profileId===undefined;
      if(own&&!owner)throw Error('Сначала войдите в аккаунт');
      const result=await rpc('voc_achievements',{p_profile:profileId||null},own);
      if(own&&(context!==generation||user?.key!==owner))throw Error('Аккаунт изменился во время загрузки достижений');
      if(!Array.isArray(result?.earned))throw Error('Облако не подтвердило достижения');
      return result;
    },
    async publicProfiles(ids, known = {}) {
      const result = await rpc('voc_public_profiles', {p_ids:ids,p_known:known}, false);
      if (!Array.isArray(result)) throw new Error('Профили ещё не настроены в облаке');
      return result;
    },
    characters: () => characterList(),
    selectCharacter: id => chooseCharacter(id),
    createCharacter: username => chooseCharacter(null,username),
    refreshAccess,
    staffMembers: (search='',offset=0) => rpc('voc_staff_members',{p_search:search,p_offset:offset},true),
    async setAccessRole(target,role,expected) {
      const owner=user?.key, activeGeneration=generation;
      const result=await rpc('voc_set_access',{p_target:target,p_role:role,p_expected:expected},true);
      if(generation!==activeGeneration||user?.key!==owner)throw Error('Аккаунт изменился во время операции');
      if(result?.ok!==true)throw Error('Облако не подтвердило смену роли');
      if(hooks.committed)hooks.committed();
      await sync();return result;
    },
    async deleteDiscussionTopic(id) {
      const owner=user?.key,context=generation;
      if(!owner)throw Error('Сначала войдите в аккаунт');
      if(working||queue.length||deferredState||!initialized)throw Error('Дождитесь синхронизации и сохраните изменения редактора перед удалением темы.');
      let result;
      try{result=await rpc('voc_discussion_delete',{p_id:id,p_expected:stateRevision},true);}
      catch(error){
        if(context!==generation||user?.key!==owner)throw Error('Аккаунт изменился во время удаления');
        if(error.message.includes('STATE_CONFLICT')){
          try{await pull(true);}catch(_){}
          throw Error('Сайт уже изменился. Проверьте обновлённый список и повторите удаление нужной темы.');
        }
        throw error;
      }
      if(context!==generation||user?.key!==owner)throw Error('Аккаунт изменился во время удаления');
      if(result?.ok!==true||result.id!==id)throw Error('Облако не подтвердило удаление обсуждения');
      if(hooks.committed)hooks.committed();
      // A refresh failure must not make a completed deletion look rejected.
      try{await pull(true);}catch(_){status('Обсуждение удалено. Ожидаем обновление списка из облака.',false);}
      return result;
    },
    async createDiscussionTopic(id,title) {
      const owner=user?.key,context=generation;
      if(!owner)throw Error('Создавать темы могут только зарегистрированные пользователи. Войдите или зарегистрируйтесь.');
      const result=await rpc('voc_discussion_create',{p_id:id,p_title:title},true);
      if(context!==generation||user?.key!==owner)throw Error('Аккаунт изменился во время создания темы');
      if(result?.ok!==true||result.id!==id||!result.topic)throw Error('Облако не подтвердило создание темы');
      // Keep the confirmed topic visible right away, even before the snapshot refresh.
      if(canonicalState){
        const topics=Array.isArray(canonicalState.discussionTopics)?canonicalState.discussionTopics:[];
        if(!topics.some(topic=>topic.id===id))canonicalState={...canonicalState,discussionTopics:[result.topic,...topics],discussionTopicsInitialized:true};
      }
      if(hooks.committed)hooks.committed();
      try{await pull(true);}catch(_){status('Тема создана. Ожидаем обновление списка из облака.',false);}
      return result.topic;
    },
    async moderateMember(target,banned) {
      const owner=user?.key, activeGeneration=generation;
      const result=await rpc('voc_moderate',{p_target:target,p_banned:banned},true);
      if(generation!==activeGeneration||user?.key!==owner)throw Error('Аккаунт изменился во время операции');
      if(result?.ok!==true)throw Error('Облако не подтвердило модерацию');
      if(hooks.committed)hooks.committed();
      await sync();return result;
    },
    async saveProfile({username,bio,location,avatarData,role}) {
      if (!user) throw new Error('Сначала войдите в аккаунт');
      const activeGeneration = generation, owner = user.key, selected=user.characterId, version=characterVersion;
      const result = await rpc(selected?'voc_character_update':'voc_profile_update', {...(selected?{p_id:selected}:{}),p_username:username,p_bio:bio,p_location:location,p_avatar_data:avatarData,...(role===undefined?{}:{p_role:role})}, true);
      if (generation !== activeGeneration || user?.key !== owner || selected!==user?.characterId || version!==characterVersion) throw new Error('Аккаунт изменился или выбран другой персонаж во время сохранения. Откройте свой профиль заново.');
      if (result?.key !== owner || (selected&&result.characterId!==selected)) throw new Error('Облако не подтвердило сохранение вашего профиля');
      user = {...user,...result};
      hooks.user(user);
      if (hooks.committed) hooks.committed();
      await sync();
      return user;
    },
    get loginIdentifier() {
      if(!user||session?.user?.id!==user.key)return '';
      const address=String(session?.user?.email||'');
      return address.toLowerCase().endsWith('@login.voice-of-coruscant.invalid')?address.split('@')[0]:address;
    },
    registrationInfo: () => request('/auth/v1/settings', undefined, null, 'GET'),
    async resendConfirmation(email) {
      email=String(email||'').trim();
      if(!email.includes('@')||email.toLowerCase().endsWith('@login.voice-of-coruscant.invalid'))throw new Error('Для аккаунта по логину письма не отправляются.');
      return request('/auth/v1/resend',{type:'signup',email});
    },
    async auth({ login, email, password, username, role, register }) {
      // Supabase keeps password hashing/sessions. No custom password DB or exposed admin key.
      // A reserved, non-deliverable address represents a NEW immutable login internally.
      let alias=false;
      if(login!==undefined){
        const input=String(login).trim();
        if(!input)throw new Error('Введите логин. Для старого аккаунта — прежний email.');
        if(input.includes('@')){
          if(register)throw new Error('Для нового аккаунта придумайте логин без @: 3–24 символа, латинские буквы, цифры, точка, дефис или подчёркивание. Со старым email используйте «Вход».');
          email=input;
        }else{
          if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,23}$/.test(input)||input.includes('..')||input.endsWith('.'))throw new Error('Логин: 3–24 символа. Латинские буквы, цифры, точка, дефис и подчёркивание; первый символ — буква или цифра. Точки не могут идти подряд или стоять в конце.');
          email=input.toLowerCase()+'@login.voice-of-coruscant.invalid';alias=true;
          if(!username)username=input;
        }
      }
      email=String(email||'').trim();
      const repairingProfile = pendingProfileEmail === email;
      if(register&&alias&&!repairingProfile){
        const settings=await request('/auth/v1/settings',undefined,null,'GET');
        if(settings.mailer_autoconfirm!==true)throw Object.assign(new Error('Регистрация по логину ещё не включена владельцем. В Supabase нужно выключить Confirm email и сохранить настройку. Письмо отправлять не нужно.'),{code:'LOGIN_SETUP_REQUIRED'});
      }
      if (register && !repairingProfile) {
        const result = await request('/auth/v1/signup', { email, password, data: { username, role } });
        if (!result.access_token){if(alias)throw Object.assign(new Error('Сервис не подтвердил вход по логину. Не создавайте второй аккаунт: проверьте Confirm email в Supabase, затем попробуйте «Вход». Страница не будет ждать письмо.'),{code:'LOGIN_CONFIRMATION_BLOCKED'});return { confirmationRequired: true };}
        session = result;
      } else session = await request('/auth/v1/token?grant_type=password', { email, password });
      generation++;
      write('_session', session);
      conflict = false;
      try { await profile(register || repairingProfile ? username : undefined, role); }
      catch (err) { if (err.needsNickname) pendingProfileEmail = email; throw err; }
      pendingProfileEmail = null;
      if (hooks.authChanged) hooks.authChanged();
      await sync();
      return { user };
    },
    async logout() {
      const access = session?.access_token;
      generation++;
      session = null; user = null; queue = []; conflict = false;
      write('_session', null); hooks.user(null);
      if (hooks.authChanged) hooks.authChanged();
      if (access) try { await request('/auth/v1/logout', {}, access); } catch (_) { /* local logout still completes */ }
    },
    send(packet) {
      if (!allowed.has(packet.type)) return;
      if (!user) { status('Войдите в облачный аккаунт. Изменение не отправлено.', false); return; }
      if (!initialized && packet.type.startsWith('state_')) { status('Дождитесь загрузки облачной базы перед редактированием', false); return; }
      const copy = JSON.parse(JSON.stringify(packet));
      // Freeze identity at enqueue time, not when a later reconnect delivers it.
      if(['chat_msg','disc_msg'].includes(copy.type)&&user.characterId)copy.characterId=user.characterId;
      if(user.accessRole==='editor'&&copy.type.startsWith('state_')&&copy.state&&canonicalState){
        copy.state={...canonicalState,...Object.fromEntries(editorialFields.filter(key=>Object.hasOwn(copy.state,key)).map(key=>[key,copy.state[key]]))};
      }
      // Draft live events are coalesced, but never replace a committed publication.
      if (copy.type === 'state_live') queue = queue.filter((item, index) => (working && index === 0) || item.packet.type !== 'state_live');
      // A commit is a full snapshot: it supersedes queued, not yet sent snapshots (one copy, not dozens).
      if (copy.type === 'state_commit') queue = queue.filter((item, index) => (working && index === 0) || item.error || !item.packet.type.startsWith('state_'));
      queue.push({ packet: copy, base: stateRevision }); persist();
      status('Облако: отправка…', false);
      void sync();
    },
    recoverDiscussion(msgId,topicId) {
      if(!user)throw Error('Сначала войдите в аккаунт.');
      if(working)throw Error('Подождите завершения синхронизации и повторите.');
      const entry=queue.find(item=>item.packet.msgId===msgId&&item.packet.type==='disc_msg'&&item.error==='TOPIC_NOT_FOUND');
      if(!entry||!canonicalState?.discussionTopics?.some(topic=>topic.id===topicId))throw Error('Выберите существующую облачную тему.');
      entry.originalTopicId=entry.originalTopicId||entry.packet.comment.topicId;
      entry.packet.comment.topicId=topicId;delete entry.error;persist();return sync();
    },
    get pendingIssues() {return queue.filter(entry=>entry.error).map(entry=>JSON.parse(JSON.stringify(entry)));},
    get discussionTopics() {return JSON.parse(JSON.stringify(canonicalState?.discussionTopics||[]));},
    exportPending() { return JSON.stringify(queue, null, 2); },
    discardPending() { if (working) return Promise.resolve(); generation++; queue = []; persist(); conflict = false; revision = -1; initialized = false; return sync(); },
    get pendingCount() { return queue.length; },
    get pendingVotes() { return queue.filter(item => item.packet.type === 'vote').map(item => ({...item.packet})); },
    get ready() { return initialized; }
  };
});
