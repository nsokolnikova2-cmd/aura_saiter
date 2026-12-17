// ИИ «Вестника Независимых Систем» (сайт КНС). Вставьте ВЕСЬ этот файл в index.ts функции shadow-ai.
// Собрано из supabase/functions/shadow-ai (scripts/build-news-bot.py). Не редактируйте вручную.
// ИИ для сайта КНС «Вестник Независимых Систем» (RP-канал КНС). Виды работы:
//  • перехват: новая публикация «Голоса Корусанта» про войну/политику → версия КНС (фото — от оригинала);
//  • тема: теневой редактор задаёт тему → новая публикация КНС (обложка — из библиотеки ИИ-редакции);
//  • КНС-версия: галочка «Одновременно для КНС» в ИИ-редакции → та же тема глазами КНС (выходит через 5 минут после оригинала);
//  • ежедневный выпуск: своя новость КНС раз в сутки (темы про Конфедерацию), «Заменить» — новая тема для той же публикации;
//  • «Переработать с ИИ»: редактор пишет, что изменить, — ИИ переписывает текст публикации.
// ИИ — тот же Cloudflare Worker, что у ИИ-редакции (секреты CLOUDFLARE_AI_URL / CLOUDFLARE_AI_SECRET).
// Без зависимостей: этот же код собирается в cloud/shadow-ai.ts для вставки в редактор Supabase.
const STYLE = `Ты — пресс-служба Конфедерации Независимых Систем (КНС) в ролевом мире «Звёздных войн» (эпоха Войн клонов).
Ты ведёшь «Вестник Независимых Систем» — подпольное информагентство КНС, оно вещает через захваченные ретрансляторы республиканского Голонета, вскрывает архивы Пресс-службы Республики и переписывает её ложь правдой.
Пиши ЗЛО и язвительно, как настоящая пропаганда КНС:
• поражения Республики — позор, бегство, провал; высмеивай ложь и «бодрые» формулировки республиканских СМИ;
• успехи Республики — показуха, победа ценой крови клонов, скрытая цена, тёмные мотивы Сената и Канцлера;
• Конфедерацию прославляй: стойкость, превосходство, правота; клонов и простых граждан Республики показывай жертвами решений Сената;
• коротко и хлёстко: риторические вопросы, сарказм, презрение к «республиканской машине лжи»;
• это живой канал внутри мира: НИКОГДА не упоминай ИИ, нейросети, ролевую игру, «вымысел», модераторов или реальный мир;
• без мата, без оскорблений реальных людей и народов, без призывов к насилию в реальном мире.
Заголовок — до 120 знаков, броский; лид — 1–2 предложения; текст — 3–5 абзацев.
"claim" — одно предложение: как это событие подаёт официальная пропаганда Республики (её версия, которую ты разоблачаешь).
"rubric" — id одной рубрики из списка rubrics во входных данных (рубрики вида "lies" — «ложь против правды»: разоблачения Республики).
Если во входных данных есть "canon" — это правила мира от редакции КНС: соблюдай их строго.
Если есть "officialClaim" — это ложь Республики, которую выбрал редактор: разоблачай именно её, а "claim" = officialClaim дословно.`;
const FORMAT = '\nОтвет — только JSON: {"related":true,"rubric":"…","title":"…","lead":"…","claim":"…","paragraphs":["…","…"]}';
const PROMPTS = {
  intercept: STYLE + `
Тебе дают новость официального республиканского канала «Голос Корусанта».
1. Сначала реши, связана ли она с войной, армией, флотом, боями, политикой, Сенатом, Канцлером, властью, мятежами, беженцами или последствиями войны.
   Культура, спорт, быт, искусство, наука, мода, погода — НЕ связаны: ответь {"related":false,"reason":"кратко почему"}.
2. Если связана — перепиши её как передачу КНС. СОХРАНЯЙ факты оригинала: места, имена, события и их итог. НЕ выдумывай новых потерь, чисел, имён, цитат и событий.` + FORMAT,
  force: STYLE + `
Тебе дают новость официального республиканского канала «Голос Корусанта». Редакция КНС выбрала её сама — перепиши её как передачу КНС в любом случае (related = true).
СОХРАНЯЙ факты оригинала: места, имена, события и их итог. НЕ выдумывай новых потерь, чисел, имён, цитат и событий.` + FORMAT,
  twin: STYLE + `
Тебе дают материал, который республиканский «Голос Корусанта» выпускает об этом событии. Напиши СВОЙ репортаж КНС о том же событии (related = true).
Те же места, имена, участники и итог — но подача и выводы КНС. НЕ выдумывай новых потерь, чисел, имён и цитат.
Если есть "brief" — это пожелания редактора КНС к этой версии: выполни их.` + FORMAT,
  topic: STYLE + `
Редактор канала КНС даёт тему и пожелания (topic, brief). Напиши по ним новую передачу КНС (related = true).
Строго следуй теме и пожеланиям. Можно придумать локальные подробности события (место, свидетелей, детали), но не меняй известный канон «Звёздных войн»
и не объявляй гибель или пленение известных канонических персонажей, если этого нет в пожеланиях.` + FORMAT,
  daily: STYLE + `
Это ежедневный выпуск канала КНС. Напиши одну свежую новость на тему "direction" (related = true): событие сегодняшнего дня в мире Конфедерации
или провал Республики глазами КНС. Придумай конкретное место, участников и детали, но не меняй известный канон «Звёздных войн»
и не объявляй гибель или пленение известных канонических персонажей. Не повторяй темы из "recent" (недавние заголовки канала) и "replaceTitle".` + FORMAT,
  rewrite: STYLE + `
Тебе дают публикацию канала КНС ("post") и указания редактора ("notes"). Перепиши публикацию по указаниям (related = true):
меняй то, о чём просят, остальное сохраняй по смыслу. Если указания про "claim" — измени его.` + FORMAT
};

// Темы ежедневного выпуска — про Конфедерацию (у «Голоса Корусанта» свои направления).
const DIRECTIONS = [
  'победа дроидной армии или флота КНС на одном из фронтов',
  'верфи и заводы Конфедерации: новые корабли и дроиды',
  'Сепаратистский парламент на Раксусе: решения и речи',
  'новая система выходит из Республики и присоединяется к КНС',
  'жизнь простых граждан в мирах Конфедерации',
  'разоблачение коррупции и лжи Сената',
  'беженцы из Республики находят дом в мирах КНС',
  'торговля, экономика и Торговая федерация',
  'наука и техника Конфедерации',
  'провал или скандал в армии Республики',
  'дипломатия: переговоры и союзы КНС',
  'культура и праздники свободных миров',
  'сводка с фронта: оборона и контрнаступление',
  'голоса клонов и солдат, уставших от войны Сената'
];

const TOPICS = {
  war: {name: 'война и армия', sections: ['army'], labels: /АРМИ|ВОЙН|ФРОНТ|ФЛОТ/, re: /арми|войн|(?:^|[^а-яё])фронт|операци|бригад|флот|битв|осад|штурм|отступ|клон|солдат|ветеран|оборон|сепаратист|конфедерац|кнс|сад(?:$|[^а-яё])|вар(?:$|[^а-яё])|джед|генерал|адмирал|крейсер|венатор|плен/i},
  politics: {name: 'политика и власть', sections: ['politics'], labels: /ПОЛИТИК|СЕНАТ/, re: /сенат|канцлер|губернатор|мятеж|присоедин|конфликт|политик|выбор|правительств|закон|санкци|протест|митинг|переворот/i},
  aftermath: {name: 'беженцы и последствия войны', sections: [], labels: /^$/, re: /беженц|эвакуац|госпитал|раненых|разрушен|блокад|голод|гуманитар/i}
};
const plain = value => String(value ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const cut = (text, limit) => { const chars = [...String(text || '')]; return chars.length <= limit ? chars.join('') : chars.slice(0, limit - 1).join('').trimEnd() + '…'; };

// Дешёвый предфильтр без ИИ: экономит бесплатную квоту — к ИИ уходят только подходящие новости.
function prefilter(article, label, topics) {
  const on = Object.entries(TOPICS).filter(([id]) => (topics || []).includes(id));
  if (!on.length) return {related: false, reason: 'все темы перехвата выключены'};
  if (/КРИМИНАЛ/.test(label || '')) return {related: false, reason: 'криминал — не война и не политика'};
  for (const [, t] of on) if (t.sections.includes(article.sectionId) || t.labels.test(label || '')) return {related: true, topic: t.name};
  const text = plain(article.title) + ' ' + plain(article.lead) + ' ' + plain((article.paragraphs || []).slice(0, 2).join(' '));
  for (const [, t] of on) if (t.re.test(text)) return {related: true, topic: t.name};
  return {related: false, reason: 'не про войну и политику (' + String(label || 'другое').toLowerCase() + ')'};
}

// Проверка ответа ИИ: только ожидаемые поля и разумные длины. Рубрику окончательно проверяет база.
function shadowPost(value) {
  if (!value || typeof value !== 'object') throw Error('AI_INVALID');
  if (value.related === false) return {related: false, reason: cut(plain(value.reason) || 'не по теме', 200)};
  const paragraphs = (Array.isArray(value.paragraphs) ? value.paragraphs : String(value.body || value.text || '').split(/\n\s*\n/))
    .map(p => plain(p)).filter(Boolean).slice(0, 8).map(p => cut(p, 1500));
  const title = cut(plain(value.title).replace(/^#+\s*/, '').replace(/^["«]|["»]$/g, ''), 160);
  const lead = cut(plain(value.lead), 600);
  if ([...title].length < 5 || !paragraphs.length) throw Error('AI_INVALID');
  return {related: true, post: {rubric: /^[a-z0-9-]{1,40}$/.test(String(value.rubric || '')) ? value.rubric : '', title, lead,
    claim: cut(plain(value.claim), 400), body: paragraphs.join('\n\n')}};
}

function createShadowHandler({supabaseUrl, serviceKey, workerUrl, workerSecret, freeTierConfirmed, fetch: send = globalThis.fetch}) {
  let worker = '';
  try { const u = new URL(workerUrl); if (u.protocol === 'https:' && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname) && !u.port && !u.username && !u.password) worker = u.origin + '/generate'; } catch (_) {}
  const ready = worker && String(workerSecret || '').length >= 32 && freeTierConfirmed === 'true';
  const rpc = async (action, data) => {
    const response = await send(String(supabaseUrl).replace(/\/$/, '') + '/rest/v1/rpc/voc_shadow', {
      method: 'POST', headers: {apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json'},
      body: JSON.stringify({p_action: action, p_data: data})
    });
    const text = await response.text();
    let value = null; try { value = text ? JSON.parse(text) : null; } catch (_) {}
    if (!response.ok) { const error = new Error(value?.message || ('База ответила ' + response.status)); error.status = response.status; throw error; }
    return value;
  };
  const ask = async (system, input) => {
    const response = await send(worker, {method: 'POST', redirect: 'error', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + workerSecret},
      body: JSON.stringify({system, prompt: JSON.stringify(input)}), signal: AbortSignal.timeout(90000)});
    if (!response.ok) {
      const error = Error(response.status === 429 ? 'Квота ИИ на сегодня исчерпана или слишком много запросов' : [401, 403, 404].includes(response.status) ? 'Нет доступа к ИИ (проверьте Worker и секреты CLOUDFLARE_AI_*)' : 'ИИ ответил ' + response.status);
      error.retryAfter = response.status === 429 ? 1800 : [401, 403, 404].includes(response.status) ? 3600 : 0; error.stop = Boolean(error.retryAfter);
      throw error;
    }
    const data = await response.json();
    const text = String(data?.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let parsed; try { parsed = JSON.parse(text); } catch (_) { throw Error('ИИ вернул не JSON'); }
    try { return shadowPost(parsed); } catch (_) { throw Error('ИИ вернул неполный текст'); }
  };
  const articleInput = (article, label) => ({title: plain(article?.title), lead: plain(article?.lead), label: label || '',
    text: cut((article?.paragraphs || []).map(plain).filter(Boolean).join('\n\n'), 6000)});
  const reply = (status, data) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});

  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, {error: 'POST only'});
    let token = '';
    try { token = String((await request.json())?.token || ''); } catch (_) {}
    if (token.length < 32) return reply(401, {error: 'token required'});
    if (!supabaseUrl || !serviceKey) return reply(500, {error: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY недоступны'});
    let claim;
    try { claim = await rpc('ai_claim', {token}); }
    catch (error) { return reply(/FORBIDDEN/.test(error.message) ? 403 : 502, {error: error.message}); }
    const jobs = Array.isArray(claim?.jobs) ? claim.jobs : [], tasks = Array.isArray(claim?.tasks) ? claim.tasks : [];
    const rubrics = (Array.isArray(claim?.rubrics) ? claim.rubrics : []).map(({id, name, kind}) => ({id, name, kind}));
    if ((jobs.length || tasks.length) && !ready) {
      const message = 'ИИ не настроен: нужны секреты CLOUDFLARE_AI_URL, CLOUDFLARE_AI_SECRET и CLOUDFLARE_FREE_TIER_CONFIRMED=true (как у ИИ-редакции)';
      await rpc('ai_note', {token, error: message}).catch(() => {});
      for (const job of jobs) await rpc('ai_done', {token, articleId: job.articleId, result: 'retry', reason: message, retryAfter: 1800}).catch(() => {});
      for (const task of tasks) await rpc('task_done', {token, taskId: task.taskId, result: 'retry', reason: message, retryAfter: 1800}).catch(() => {});
      return reply(500, {error: message});
    }
    const results = [];
    let stop = null;
    // Задания редакторов: тема или КНС-версия публикации ИИ-редакции.
    for (const task of tasks) {
      const done = data => rpc('task_done', {token, taskId: task.taskId, ...data}).then(() => results.push({task: task.taskId, ...data}));
      try {
        if (stop) { await done({result: 'retry', reason: stop.message, retryAfter: stop.retryAfter}); continue; }
        const fixed = task.rubric ? rubrics.filter(r => r.id === task.rubric) : rubrics;
        let answer;
        const canon = claim.canon ? {canon: cut(claim.canon, 6000)} : {};
        const brief = task.brief ? {brief: cut(task.brief, 4000)} : {};
        if (task.kind === 'twin') {
          if (!task.article?.title) { await done({result: 'failed', reason: 'черновик ИИ-редакции не найден'}); continue; }
          answer = await ask(PROMPTS.twin, {...articleInput(task.article), ...brief, rubrics: fixed, ...canon});
        } else if (task.kind === 'rewrite') {
          if (!task.post?.title) { await done({result: 'failed', reason: 'публикацию удалили'}); continue; }
          answer = await ask(PROMPTS.rewrite, {post: {title: task.post.title, lead: task.post.lead, claim: task.post.claim, text: cut(task.post.body, 8000)},
            notes: cut(task.brief, 4000), rubrics: fixed, ...canon});
        } else if (task.kind === 'daily') {
          const recent = (Array.isArray(claim.recent) ? claim.recent : []).map(t => cut(plain(t), 160)).slice(0, 15);
          const direction = DIRECTIONS[Math.floor(Math.random() * DIRECTIONS.length)];
          answer = await ask(PROMPTS.daily, {direction, recent, ...(task.replace && task.post?.title ? {replaceTitle: task.post.title} : {}),
            ...brief, rubrics: fixed, ...canon});
        } else {
          answer = await ask(PROMPTS.topic, {topic: cut(task.topic, 300), brief: cut(task.brief, 4000), rubrics: fixed, ...canon});
        }
        if (!answer.related) throw Error('ИИ отказался писать: ' + answer.reason);
        await done({result: 'done', post: answer.post});
      } catch (error) {
        if (error.stop) stop = error;
        await done({result: 'retry', reason: String(error?.message || error), retryAfter: error.retryAfter || 0}).catch(() => {});
      }
    }
    // Автоматический перехват новых публикаций «Голоса Корусанта».
    for (const job of jobs) {
      const done = data => rpc('ai_done', {token, articleId: job.articleId, ...data}).then(() => results.push({id: job.articleId, ...data}));
      try {
        if (stop) { await done({result: 'retry', reason: stop.message, retryAfter: stop.retryAfter}); continue; }
        if (!job.article || typeof job.article !== 'object') { await done({result: 'skipped', reason: 'публикацию удалили с сайта'}); continue; }
        const check = job.force ? {related: true, topic: 'выбрано редактором'} : prefilter(job.article, job.label, claim.topics);
        if (!check.related) { await done({result: 'skipped', reason: check.reason}); continue; }
        const answer = await ask(job.force ? PROMPTS.force : PROMPTS.intercept, {...articleInput(job.article, job.label), rubrics,
          ...(job.officialClaim ? {officialClaim: cut(plain(job.officialClaim), 600)} : {}), ...(claim.canon ? {canon: cut(claim.canon, 6000)} : {})});
        if (!answer.related) { await done({result: 'skipped', reason: 'ИИ: ' + answer.reason}); continue; }
        await done({result: 'published', reason: check.topic, post: answer.post});
      } catch (error) {
        if (error.stop) stop = error;
        await done({result: 'retry', reason: String(error?.message || error), retryAfter: error.retryAfter || 0}).catch(() => {});
      }
    }
    return reply(200, {processed: results.length, results});
  };
}

// Cron calls this with a private token from the database. AI = the same Cloudflare Worker secrets as ai-editor.
const handler=createShadowHandler({
 supabaseUrl:Deno.env.get('SUPABASE_URL'),
 serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 workerUrl:Deno.env.get('CLOUDFLARE_AI_URL'),
 workerSecret:Deno.env.get('CLOUDFLARE_AI_SECRET'),
 freeTierConfirmed:Deno.env.get('CLOUDFLARE_FREE_TIER_CONFIRMED')
});
Deno.serve(handler);
