/* Dedicated editorial page. No provider key is accepted or stored in the browser. */
(function(){
 'use strict';
 const build='20261231-weekly-124';window.VocBuildGuard?.loaded(build);
 if(window.VocBuildGuard&&window.VocBuildGuard.build!==build)return;
 const $=id=>document.getElementById(id),config=window.VOC_SYNC_CONFIG?.supabase;
 let shadowCan=false,shadowBlock=null;
 let weeklyWidget=null;
 let site={},workflowUI=null,calendarSupport=null,draftOpen=0,draftLoading=false;
 let user=null,client,model={items:[],media:[]},selected=null,providerReady=false,editorTopicsReady=false,backgroundReady=false,recoveryReady=false,topicDraft=null,busy=false,identity=0,loading=0;
 const databankInfo=$('aiImageProviderInfo').textContent;
 const permissions=()=>window.VocAccess.permissions(user),canEdit=()=>permissions().edit;
 const message=(text,error=false)=>{$('aiStatus').textContent=text;$('aiStatus').classList.toggle('error',error);};
 const timeZoneLabel=zone=>zone==='Europe/Moscow'?'CRS (Corusant)':zone;
 const labels={draft:'Черновик',approved:'Одобрено',paused:'Снято',published:'Опубликовано',stale:'Нужна переработка'};
 const translations={PUBLICATION_SCHEDULED:'Материал уже запланирован. Отмена и перенос — в кабинете редакции.',AI_INPUT_TOO_LARGE:'Слишком большой объём текста или оформления. Текст сохраняется отдельно от фотографий; сократите текст, если он превышает лимит.',AI_INVALID_PRESENTATION:'Проверьте раздел, фотографии и оформление: допустимы главное фото и до трёх фото в статье; оформление должно совпадать с текстом.',AI_DRAFT_NOT_FOUND:'Черновик удалён или недоступен вашему аккаунту.',AI_BACKGROUND_REQUIRED:'Нужно обновление фоновой генерации: cloud/AI-BACKGROUND.md. Worker и ключи менять не нужно.',AI_PROVIDER_TIMEOUT:'Модель не успела ответить за отведённое время.',AI_JOB_INTERRUPTED:'Фоновый этап был прерван. Состояние календарного выпуска показано отдельно.',AI_JOB_BUSY:'Есть незавершённое фоновое задание. Нажмите «Продолжить фоновое задание».',AI_INVALID_TOPIC:'Укажите тему от 3 до 300 символов; пожелания — не более 6000 символов.',AI_INVALID_ACTION:'Облачная часть ещё не поддерживает эту кнопку. Установите обновление из инструкции AI-UPDATE.',AI_IMAGE_RATE_LIMIT:'Поиск иллюстраций временно ограничен. Повторите позже.',AI_INVALID_SETTINGS:'Проверьте настройки: внутренний бюджет — целое число от 2 до 50.',AI_SCHEDULER_REQUIRED:'Сначала установите обновление облачного планировщика.',AI_DAILY_LIMIT:'Дневной бюджет исчерпан. Облачная очередь продолжится после сброса квоты.',AI_COOLDOWN:'После ошибки действует пауза. Время повтора указано в состоянии очереди.',AI_NOT_CONFIGURED:'ИИ ещё не подключён.',AI_PROVIDER_LIMIT:'Провайдер ограничил запросы: квота или частота. Платный резерв не используется.',AI_PROVIDER_ACCESS:'Провайдер отказал в доступе: проверьте серверные настройки.',AI_PROVIDER_FAILED:'ИИ временно недоступен.',AI_CONTINUITY_FAILED:'Найдены противоречия хронологии. Новость не опубликована.',EDITOR_REQUIRED:'Нужна роль редактора.',BANNED:'Аккаунт заблокирован.',AI_REVISION_CONFLICT:'Материал изменён другим редактором. Ваш текст оставлен в форме. Обновите список перед повторной правкой.',AI_DRAFT_NOT_READY:'Материал ещё не готов или снят с публикации.',AI_RP_REQUIRES_DATE_AND_CHECK:'RP-выпуск публикуется в свой день после проверки хронологии.',AI_ALREADY_PUBLISHED:'Материал уже опубликован. Правьте его в обычном редакторе сайта.',SETTINGS_FORBIDDEN:'Эти настройки доступны владельцу и помощникам.',AI_CONTEXT_CHANGED:'Контекст изменился. Результат не записан — обновите список.',AI_INVALID_ARTICLE:'Проверьте заголовок, лид и текст: от 1 до 12 абзацев, каждый до 2500 символов.'};
 async function request(path,body,timeout=110000){
  const token=await client.accessToken();if(!token)throw Error('Сначала войдите в аккаунт на основном сайте.');
  const response=await fetch(config.url.replace(/\/$/,'')+path,{method:'POST',headers:{apikey:config.publishableKey,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});
  let value;try{value=await response.json();}catch(_){throw Error('Облако не вернуло ответ. Проверьте подключение функции ai-editor.');}
  if(!response.ok){
   const raw=String(value.error||value.message||'Ошибка облака');
   if(response.status===404||value.code==='PGRST202')throw Error(path.endsWith('/voc_ai_topic')?'Серверная функция тем ещё не установлена. Нужен SQL из cloud/AI-EDITOR-TOPICS.md.':'ИИ-редакция ещё не установлена в облаке. Инструкция: cloud/AI.md.');
   const code=Object.hasOwn(translations,value.code)?value.code:Object.keys(translations).find(c=>raw.includes(c));const safeCode=/^[A-Z0-9_]{2,60}$/.test(String(value.code||''))?'; код '+value.code:'';const error=Error(code?translations[code]:value.error?raw:'Облачная операция отклонена (HTTP '+response.status+safeCode+').');error.code=code||'';error.retryable=response.status>=500&&!code;throw error;
  }return value;
 }
 const rpc=(action,data={})=>request('/rest/v1/rpc/voc_ai',{p_action:action,p_data:data},25000);
 const draftRpc=(action,data={})=>request('/rest/v1/rpc/voc_ai_draft',{p_action:action,p_data:data},30000);
 const edge=body=>request('/functions/v1/ai-editor',body,body.action==='generate'?110000:25000);
 const generationMemos=new Map();
 async function prepare(input={},memo){
  if(!backgroundReady)throw Error(translations.AI_BACKGROUND_REQUIRED);
  const generation=identity;
  const current=()=>{if(generation!==identity||!canEdit())throw Error('Сеанс редактора изменился. Публикация не продолжена.');};
  const key=JSON.stringify(input);memo=memo||generationMemos.get(key)||{};generationMemos.set(key,memo);
  let result;
  if(input.resume)result=await edge({action:'generate_resume'});
  else{
   memo.requestId=memo.requestId||crypto.randomUUID();
   result=await edge({action:'generate_start',...input,requestId:memo.requestId});
  }
  current();
  // A shared cloud lease can belong to the calendar, another editor, or an
  // interrupted request. Never clear it or resume a different job to get past it.
  // Retry only an explicitly selected draft and reuse its idempotency key.
  const waitingSince=Date.now();let busyRetries=0;
  while(result.idle&&result.reason==='busy'&&input.id&&!input.resume&&busyRetries<24&&Date.now()-waitingSince<240000){
   const text='Облачная очередь занята. Ваше задание сохранено; ожидаем свободное место ('+(++busyRetries)+' / 24). Не создавайте второй материал. Можно закрыть страницу и позже открыть этот черновик.';
   message(text);$('aiTopicStatus').textContent=text;
   await new Promise(resolve=>setTimeout(resolve,10000));current();
   result=await edge({action:'generate_start',...input,requestId:memo.requestId});current();
  }
  const started=Date.now();let pollFailures=0;
  for(;;){
   if(result.idle){generationMemos.delete(key);return result;}
   if(result.state==='done'){memo.requestId=null;generationMemos.delete(key);return {...result.result,itemId:result.itemId};}
   if(result.state==='failed'){memo.requestId=null;generationMemos.delete(key);throw Error(translations[result.error]||'Фоновая подготовка не завершена. Обновите список материалов.');}
   if(!result.jobId||!['queued','running'].includes(result.state))throw Error('Сервер не подтвердил фоновое задание. Обновите список перед повтором.');
   const phase={write:'ИИ пишет текст',check:'Проверяем канон и хронологию',cover:'Подбираем иллюстрацию и сохраняем черновик'}[result.phase]||'Готовим материал';
   const retryCount=Number.isInteger(result.retryCount)&&result.retryCount>=0?result.retryCount:null;
   const retry=result.retryAt&&Date.parse(result.retryAt)>Date.now()?' Временная ошибка; '+(retryCount===null?'повтор этапа запланирован':'повторов этапа: '+retryCount+' из 2')+' не раньше '+new Date(result.retryAt).toLocaleTimeString('ru-RU')+'.':'';
   message(phase+'… '+Math.round((Date.now()-started)/1000)+' с. Задание сохранено в облаке.'+retry);
   $('aiTopicStatus').textContent=phase+'…'+retry;
   if(Date.now()-started>480000)throw Error('Ожидание приостановлено. Нажмите «Продолжить фоновое задание»; не создавайте второй материал.');
   await new Promise(resolve=>setTimeout(resolve,2000));current();
   try{result=await edge({action:'generate_poll',jobId:result.jobId});pollFailures=0;}
   catch(error){
    current();
    if((error.retryable||['TimeoutError','AbortError','TypeError'].includes(error.name))&&pollFailures<2){pollFailures++;message('Связь с заданием прервалась. Повтор проверки '+pollFailures+' / 2; новый материал не создаём.');await new Promise(resolve=>setTimeout(resolve,2000*pollFailures));continue;}
    throw error;
   }
   current();
  }
 }

 function idleMessage(result){
  if(result.reason==='busy')return 'Облачная очередь всё ещё занята. Ваш черновик сохранён, но генерация не запущена и публикация не выполнена. Откройте его ниже и нажмите «Составить / переработать с ИИ» позже. Если блокировка повторяется, пришлите статус сегодняшнего выпуска; очередь сбрасывать не нужно.';
  if(result.reason==='retry_wait')return 'Подготовка отложена после временной ошибки.'+(result.retryAt?' Следующая попытка не раньше '+new Date(result.retryAt).toLocaleString('ru-RU')+'.':'')+' Материалы сохранены.';
  if(result.reason==='needs_attention')return 'Автоматическая подготовка приостановлена после ошибок. Откройте материал и проверьте замечания; новая публикация не выполнена.';
  return 'Сервер не выдал задание для подготовки. Новая генерация не запущена; публикация не выполнена. Обновите список материалов.';
 }
 function element(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
 function button(text,fn,cls='ed-btn'){const b=element('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;}
 const topicTime=window.VocPublicationTime?.create({container:$('aiTopicForm'),before:$('aiTopicPublish').parentElement,id:'aiTopicPublishAt',button:$('aiTopicPublish'),scheduledLabel:'Подготовить и запланировать'});
 const draftTime=window.VocPublicationTime?.create({container:$('aiDraftForm'),before:$('aiPublish').parentElement,id:'aiPublishAt',button:$('aiPublish')});
 const scheduleButton=draftTime?button('Запланировать на указанное время',()=>publishSelected(true)):null;
 if(scheduleButton){scheduleButton.id='aiSchedulePost';scheduleButton.hidden=true;$('aiPublish').parentElement.append(scheduleButton);}
 let scheduleDraftId=null;
 const draftSections=()=>{
  const entries=(site.navItems||[]).filter(s=>!['main','archive'].includes(s.id));
  return entries.length?entries:[{id:'society',label:'ОБЩЕСТВО'},{id:'army',label:'АРМИЯ'},{id:'politics',label:'ПОЛИТИКА'},{id:'holonet',label:'ГОЛОНЕТ'}];
 };
 const visualEditor=window.VocDraftEditor?.create({host:$('aiVisualEditor'),source:$('aiParagraphs'),getSections:draftSections,onError:text=>message(text,true)});
 // Links to published articles travel with the draft and appear in the article after publication.
 const linkPicker=visualEditor&&window.VocLinkPicker?window.VocLinkPicker.create({container:$('aiDraftForm'),before:$('aiPublish').parentElement,getState:()=>site,onChange:ids=>visualEditor.setRelated(ids)}):null;
 if(linkPicker)linkPicker.element.hidden=true;
 async function deleteDraft(item){
  if(!confirm('Удалить этот черновик?'+(item.kind==='rp'?' Выпуск этой даты будет отменён и не создастся заново автоматически.':' Опубликованные статьи не затрагиваются.')))return;
  await action(async()=>{await draftRpc('delete',{id:item.id,revision:item.revision});if(selected?.id===item.id)closeDraft();},'Черновик удалён. Опубликованные статьи не изменены.');
 }
 function draftBody(){const body={...(selected?.body||{}),title:$('aiTitle').value.trim(),lead:$('aiLead').value.trim(),paragraphs:$('aiParagraphs').value.split(/\n\s*\n/).map(p=>p.trim()).filter(Boolean),planet:$('aiPlanet').value,tags:$('aiTags').value};if($('aiDraftImage').value)body.imageId=$('aiDraftImage').value;else delete body.imageId;return body;}
 async function saveDraft(){
  if(!selected||draftLoading)throw Error('Дождитесь загрузки черновика.');
  const data={id:selected.id,revision:selected.revision,notes:$('aiNotes').value,body:draftBody()};
  if(model.config?.draftEditorVersion>=1&&visualEditor){
   const presentation=visualEditor.value(),generation=identity;
   if(window.VocDraftEditor.needsUpgrade(presentation)){
    const features=await draftRpc('version');if(!Number.isInteger(features?.version)||features.version<2)throw Error('Для новых цветов, размеров текста и опросов установите SQL из docs/ai-formatting-install.txt. Черновик не опубликован, правки остались в форме.');
    if(generation!==identity||!canEdit()||selected?.id!==data.id)throw Error('Сеанс редактора изменился.');
   }
   try{return await draftRpc('save',{...data,presentation});}
   catch(error){
    // Compatibility with the first AI-DRAFTS SQL: it mistakenly forwards photos
    // to the 40 KB text RPC when the body changes. Only an explicit, rolled-back
    // size rejection is safe to retry; never retry network/timeouts/conflicts.
    if(error.code!=='AI_INPUT_TOO_LARGE'||new TextEncoder().encode(JSON.stringify(data)).length>35000)throw error;
    if(generation!==identity||!canEdit()||selected?.id!==data.id)throw error;
    await rpc('save',data);
    if(generation!==identity||!canEdit()||selected?.id!==data.id)throw Error('Сеанс редактора изменился. Публикация не продолжена.');
    // Ordinary save increments this item's revision exactly once. Do not fetch
    // and adopt somebody else's newer revision between these guarded writes.
    selected={...selected,body:data.body,notes:data.notes,revision:data.revision+1};
    try{return await draftRpc('save',{...data,revision:data.revision+1,presentation});}
    catch(photoError){photoError.message='Текст сохранён, но фото и оформление не подтверждены. Публикация не выполнена. '+photoError.message;throw photoError;}
   }
  }
  return rpc('save',data);
 }
 function lock(value){busy=value;document.querySelectorAll('#aiWorkspace button,#aiWorkspace input,#aiWorkspace textarea,#aiWorkspace select').forEach(e=>e.disabled=value);document.querySelectorAll('#aiDraftForm button,#aiDraftForm input,#aiDraftForm textarea,#aiDraftForm select').forEach(e=>e.disabled=value||draftLoading);visualEditor?.enabled(!value&&!draftLoading);}
 async function action(task,success){
  if(busy||!canEdit())return;const generation=identity;lock(true);message('Работаем… Не закрывайте страницу при ручной генерации.');
  try{const result=await task();if(generation!==identity||!canEdit())return;await load();if(generation===identity)message(typeof success==='function'?success(result):success||'Подтверждено облаком.');}
  catch(error){if(generation===identity)message(error.name==='TimeoutError'?'Ожидание закончилось. Задание могло сохраниться на сервере — обновите список, прежде чем повторять.':error.message,true);}
  finally{if(generation===identity)lock(false);}
 }
 async function load(background=false){
  if(!canEdit()||(background&&(selected||busy)))return;const generation=identity,request=++loading;
  const result=await rpc('list');if(generation!==identity||request!==loading||!canEdit())return;
  if(background&&(selected||busy))return;
  model=result;render();
  if(!weeklyWidget&&window.VocWeeklyBrief)weeklyWidget=window.VocWeeklyBrief.create({host:$('aiWeekly'),side:'voc',config,token:()=>client.accessToken(),active:()=>canEdit()});
  if(weeklyWidget)void weeklyWidget.refresh();
 }
 function card(item){
  const card=element('article',undefined,'ai-day'),badge=element('span',labels[item.status]||item.status,'ai-badge '+item.status);
  if(item.target_date){const date=element('time',new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(item.target_date+'T12:00:00Z')));date.dateTime=item.target_date;card.append(date);}
  const cover=model.media.find(m=>m.id===item.body?.imageId&&m.approved);
  if(cover&&/^https:\/\//.test(cover.url||'')){const img=element('img');img.src=cover.url;img.alt=cover.title;img.className='ai-day-cover';img.loading='lazy';img.referrerPolicy='no-referrer';img.addEventListener('error',()=>img.hidden=true,{once:true});card.append(img);}
  card.append(badge,element('strong',item.body?.title||(item.generation_mode==='topic'?(item.notes||'').split('\n')[0]:'Сюжет ещё не подготовлен')));
  if(item.body){card.append(element('p',item.body.lead,'ai-day-lead'));if(!cover){
   const attempts=Number.isInteger(item.image_attempts)&&item.image_attempts>=0?item.image_attempts:null,reasons={download_failed:'Сервер не смог скачать картинку источника',storage_failed:'Не удалось сохранить копию обложки',storage_full:'Лимит хранилища обложек достигнут',cache_busy:'Копия обложки уже загружается',no_match:'Подходящая иллюстрация не найдена',rate_limit:'Источник временно ограничил поиск',timeout:'Источник не ответил вовремя',search_unavailable:'Поиск иллюстраций временно недоступен',context_changed:'Материал изменился во время подбора'};
   let status=item.image_attempted?(reasons[item.image_error]||'Иллюстрация не найдена'):'Иллюстрация ожидает подбора';
   if(item.status!=='published'&&(item.image_attempted||attempts!==null))status+=attempts===null?' · число попыток подбора фото недоступно':' · попыток подбора фото: '+attempts+' из 4'+(attempts>=4?' · автоповторы завершены':item.image_retry_at?' · повтор не раньше '+new Date(item.image_retry_at).toLocaleTimeString('ru-RU'):'');
   card.append(element('small',status));
   if(item.kind==='rp'&&['draft','approved'].includes(item.status)&&item.target_date>=model.today&&item.image_attempted)card.append(button('Повторить подбор фото',()=>action(()=>rpc('image_retry',{id:item.id,revision:item.revision}),'Подбор фото поставлен в облачную очередь. Текст и дата не изменены.')));
  }}
  if(item.body?.topicLabel)card.append(element('span',item.body.topicLabel,'ai-topic-label'));
  if(item.text_pending&&item.body&&item.status!=='paused')card.append(element('small','Текст сохранён; требуется проверка или переработка перед выпуском.'));
  if(Number.isInteger(item.failures)&&item.failures>=0)card.append(element('small','Ошибок текста с последнего сброса (без отказов по лимиту провайдера): '+item.failures+(item.failure_code?' · '+(translations[item.failure_code]||item.failure_code):'')));
  if(Number.isInteger(item.failure_count_today)&&/^\d{4}-\d{2}-\d{2}$/.test(item.failure_day||''))card.append(element('small','Ошибок текста за '+item.failure_day+' (включая отказы провайдера): '+item.failure_count_today+'. Это ошибки, а не число всех запусков.'));
  card.append(element('small','Полное число запросов к ИИ здесь недоступно.'));
  if(item.text_retry_at&&new Date(item.text_retry_at)>new Date())card.append(element('small','Следующая автоматическая попытка не раньше '+new Date(item.text_retry_at).toLocaleString('ru-RU')));
  (item.problems||[]).forEach(problem=>card.append(element('small',problem)));
  if(item.status==='published'&&item.post_id){const link=element('a','Читать выпуск','ed-btn');link.href='index.html?post='+encodeURIComponent(item.post_id);card.append(link);}
  else{card.append(button('Открыть материал',()=>openDraft(item)));if(model.config?.draftEditorVersion>=1)card.append(button('Удалить черновик',()=>void deleteDraft(item),'ed-btn ed-btn-danger'));}
  return card;
 }
 function empty(container,text){if(!container.childElementCount)container.append(element('p',text,'ai-empty'));}
 function renderDailyPublication(){
  const info=model.dailyPublication,cfg=model.config||{};
  const status=$('aiTodayStatus'),details=$('aiTodayDetails'),link=$('aiTodayLink');
  link.hidden=true;
  if(!info||info.version!==1){
   status.textContent='Сервер пока не сообщает состояние сегодняшнего выпуска.';
   details.textContent='Нужно установить обновление AI-CALENDAR: SQL и Edge ai-editor. Одних галочек расписания недостаточно. Очередь и тексты не сбрасывайте.';return;
  }
  const phase={write:'написание текста',check:'проверка хронологии',cover:'подбор иллюстрации'}[info.phase]||'подготовка';
  const reasons={published:'Опубликован',paused:'Выпуск снят редактором',auto_publish_off:'Автопубликация выключена',publication_scheduler_missing:'Облачное задание публикации не установлено или выключено',ready_waiting_hour:'Готов к автоматическому выпуску — одобрение не требуется',ready_due:'Готов: ожидаем ближайший минутный запуск публикации',preparation_off:'Текст не готов, а фоновая подготовка выключена',preparation_scheduler_missing:'Облачное задание подготовки не установлено или выключено',running:'Выполняется: '+phase,stage_retry:'Временная ошибка: назначен повтор этапа «'+phase+'» с сохранённым текстом',queued_stage:'В очереди: '+phase,worker_busy:'Ожидаем завершения другого задания редакции',provider_quota:'Провайдер ограничил запросы — ожидаем повтора',cooldown:'Короткая пауза после ошибки, продолжение автоматическое',daily_budget:'Исчерпан внутренний дневной бюджет — ожидаем его сброса',retry_wait:'Автоматический повтор отложен; дневное число попыток ограничено',needs_attention:'Подготовка остановлена: требуется исправить задачу, канон или доступ к ИИ',not_planned:'Сегодняшний выпуск ещё не создан в плане',needs_recheck:'Текст сохранён: ожидаем перепроверку актуальности',needs_text:'Ожидаем подготовку текста'};
  status.textContent=info.date+' · '+(reasons[info.reason]||'Состояние уточняется');
  const parts=['Расписание: '+String(info.publishHour).padStart(2,'0')+':00 · '+timeZoneLabel(info.timezone)+'.'];
  if(calendarSupport!==null&&!providerReady&&!info.ready&&info.reason!=='published')parts.push('ИИ не подключён или его конфигурация не подтверждена сервером.');
  if(calendarSupport===false&&!info.ready&&info.reason!=='published')parts.push('Поэтапная подготовка ещё не подтверждена: обновите Edge ai-editor и SQL по инструкции AI-CALENDAR.');
  if(info.late&&!['published','paused','auto_publish_off'].includes(info.reason))parts.push('Назначенный час уже наступил. Готовый актуальный текст может выйти позже сегодня, но не задним числом завтра.');
  if(info.reason!=='published'&&info.retryAt&&new Date(info.retryAt)>new Date())parts.push('Следующая попытка не раньше '+new Date(info.retryAt).toLocaleString('ru-RU',{timeZone:info.timezone})+' ('+timeZoneLabel(info.timezone)+').');
  if(info.code&&!info.ready&&info.reason!=='published')parts.push('Последняя ошибка этого материала: '+(translations[info.code]||info.code)+'.');
  if(info.reason!=='published'&&!info.ready&&cfg.enabled&&calendarSupport===true&&(!info.lastTickAt||Date.now()-new Date(info.lastTickAt).getTime()>300000))parts.push(info.lastTickAt?'Более 5 минут нет подтверждённого облачного запуска: проверьте cron и журнал Edge.':'Первый облачный запуск подготовки пока не подтверждён.');
  if(info.ready)parts.push('Картинка и ручное одобрение выпуск не задерживают.');
  details.textContent=parts.join(' ');
  if(info.postId){link.href='index.html?post='+encodeURIComponent(info.postId);link.hidden=false;}
 }
 async function refreshDailyPublication(){
  const generation=identity;
  const info=await rpc('daily_status');
  if(generation!==identity)return;
  model.dailyPublication=info;renderDailyPublication();
 }
 function render(){
  const cfg=model.config||{};
  renderDailyPublication();
  $('aiIdentity').textContent=(user?.username||'')+' · '+permissions().label;
  $('aiBudget').textContent='Бюджет сохранённых текстов: '+(cfg.used||0)+' / '+(cfg.dailyLimit||20);
  $('aiSchedule').textContent=cfg.autoPublish?(!cfg.schedulerReady?'Автовыпуск включён, но планировщик не установлен':'Автовыпуск '+String(cfg.publishHour).padStart(2,'0')+':00 · '+timeZoneLabel(cfg.timezone)+' · без одобрения'):(cfg.enabled?'Подготовка включена · автовыпуск выключен':'Подготовка и автовыпуск выключены');
  const planned=model.items.filter(i=>i.kind==='rp'&&i.target_date>=model.today&&(!cfg.batchUntil||i.target_date<=cfg.batchUntil));
  const ready=planned.filter(i=>i.status==='published'||(['draft','approved'].includes(i.status)&&i.body&&!i.text_pending)).length;
  const pending=planned.filter(i=>i.status!=='paused'&&i.status!=='published'&&(!i.body||i.status==='stale'||i.text_pending===true));
  const cooling=cfg.cooldownUntil&&new Date(cfg.cooldownUntil)>new Date();
  const transient=i=>['AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED'].includes(i.failure_code||cfg.lastError);
  const waiting=pending.find(i=>i.failures>=3&&transient(i)),blocked=pending.find(i=>i.failures>=3&&i.failure_code!=='AI_PROVIDER_LIMIT'&&!transient(i)),quota=(cfg.used||0)+2>(cfg.dailyLimit||20);
  const available=Math.max(0,Math.floor(((cfg.dailyLimit||20)-(cfg.used||0))/2));
  $('aiBudget').textContent+=' · можно сохранить ещё '+available+' материалов сегодня';
  $('aiBatchStop').hidden=!cfg.batchUntil;
  $('aiBatchProgress').textContent='Готово: '+ready+' / '+planned.length+' · снято: '+planned.filter(i=>i.status==='paused').length+'. '+(cfg.batchUntil?(blocked?'Очередь приостановлена после 3 ошибок. Откройте материал и уточните правила или задачу, затем запустите план снова.':waiting&&recoveryReady?'Временная ошибка. Очередь сохранена; повтор не раньше '+(waiting.text_retry_at?new Date(waiting.text_retry_at).toLocaleString('ru-RU'):'ближайшего запуска планировщика после установки обновления повторов')+'. Не более 6 неудачных попыток на материал в сутки.':waiting?'Временная ошибка. Для автоматических повторов нужно обновление AI-RELIABILITY (SQL и ai-editor). Очередь и тексты не сбрасывайте.':quota?'Ожидаем сброса дневного бюджета в 00:00 UTC. Продолжение автоматическое.':cooling?'Пауза до '+new Date(cfg.cooldownUntil).toLocaleString('ru-RU')+'. Продолжение автоматическое.':'Облачная очередь включена. Материалы готовятся по порядку; страница может быть закрыта.'):'Нажмите «Подготовить все 14 дней». Фоновая подготовка по настройкам управляется отдельно.')+(cfg.lastError?' Последняя ошибка: '+(translations[cfg.lastError]||cfg.lastError):'');
  $('aiSettingsTab').hidden=!permissions().settings;$('aiMediaForm').hidden=!permissions().settings;
  const assistant=$('aiAssistantList'),calendar=$('aiCalendar'),past=$('aiPast');[assistant,calendar,past].forEach(e=>e.replaceChildren());
  model.items.forEach(item=>{if(item.kind==='assistant')assistant.append(card(item));else if(item.target_date>=model.today)calendar.append(card(item));else past.append(card(item));});
  empty(assistant,'Начните с нового материала: передайте факты, затем уточняйте текст вместе с ИИ.');empty(calendar,'Сохранённых будущих материалов нет.');empty(past,'Предыдущих выпусков пока нет.');
  const media=$('aiMedia');media.replaceChildren();(model.media||[]).forEach(item=>media.append(mediaCard(item,false)));empty(media,'Одобренных иллюстраций пока нет. Можно публиковать без картинки.');
  if(permissions().settings){$('aiBudgetForm').elements.dailyLimit.value=cfg.dailyLimit||20;const form=$('aiSettingsForm');['canon','timezone','publishHour'].forEach(key=>form.elements[key].value=cfg[key]??'');form.elements.enabled.checked=Boolean(cfg.enabled);form.elements.autoPublish.checked=Boolean(cfg.autoPublish);}
  if(selected){const item=model.items.find(i=>i.id===selected.id);if(item&&item.status!=='published')openDraft(item,false);else closeDraft();}
  if(busy)lock(true);
 }
 function closeDraft(){draftOpen++;draftLoading=false;selected=null;visualEditor?.waiting();$('aiDraftEditor').hidden=true;shadowBlock?.close();}
 function openDraft(item,scroll=true){
  if(scheduleDraftId!==item.id){draftTime?.reset();scheduleDraftId=item.id;}
  selected=item;$('aiDraftEditor').hidden=false;if(shadowCan&&shadowBlock)shadowBlock.open(item);else shadowBlock?.close();const body=item.body||{};const ticket=++draftOpen,generation=identity;
  if(linkPicker){linkPicker.set([]);linkPicker.element.hidden=true;}
  draftLoading=model.config?.draftEditorVersion>=1&&Boolean(visualEditor);
  $('aiDraftUpgrade').hidden=model.config?.draftEditorVersion>=1;$('aiVisualEditor').hidden=!visualEditor||!(model.config?.draftEditorVersion>=1);
  $('aiDeleteDraft').hidden=!(model.config?.draftEditorVersion>=1);
  if(draftLoading){visualEditor.waiting();$('aiVisualEditor').hidden=true;$('aiParagraphs').hidden=true;}else $('aiParagraphs').hidden=false;
  $('aiDraftHeading').textContent=item.kind==='rp'?'RP-выпуск · '+item.target_date:item.generation_mode==='topic'?'RP-публикация по теме редактора':'Материал редактора';
  $('aiDraftMeta').textContent=(labels[item.status]||item.status)+' · версия '+item.revision;
  $('aiNotes').value=item.notes||'';$('aiTitle').value=body.title||'';$('aiLead').value=body.lead||'';$('aiParagraphs').value=(body.paragraphs||[]).join('\n\n');$('aiPlanet').value=body.planet||'';$('aiTags').value=Array.isArray(body.tags)?body.tags.join(', '):body.tags||'';
  const images=$('aiDraftImage');images.replaceChildren();const auto=element('option','Подобрать по тегам / без картинки');auto.value='';images.append(auto);
  (model.media||[]).filter(m=>m.approved).forEach(m=>{const option=element('option',m.title+' · '+m.license);option.value=m.id;images.append(option);});images.value=body.imageId||'';
  $('aiPublish').hidden=item.kind!=='assistant';$('aiReplace').hidden=item.kind!=='rp';$('aiApprove').hidden=item.kind!=='rp';
  $('aiPause').hidden=item.kind!=='rp';
  lock(busy);
  if(draftLoading)void draftRpc('get',{id:item.id}).then(full=>{if(ticket!==draftOpen||generation!==identity||selected?.id!==item.id)return;selected=full;const latest=full.body||{};$('aiNotes').value=full.notes||'';$('aiTitle').value=latest.title||'';$('aiLead').value=latest.lead||'';$('aiParagraphs').value=(latest.paragraphs||[]).join('\n\n');$('aiPlanet').value=latest.planet||'';$('aiTags').value=Array.isArray(latest.tags)?latest.tags.join(', '):latest.tags||'';$('aiDraftImage').value=latest.imageId||'';$('aiDraftMeta').textContent=(labels[full.status]||full.status)+' · версия '+full.revision;draftLoading=false;visualEditor.load(full.body,full.presentation,draftSections(),full.kind);if(linkPicker){linkPicker.set(visualEditor.related());linkPicker.element.hidden=false;}lock(busy);$('aiVisualEditor').hidden=false;$('aiParagraphs').hidden=true;}).catch(error=>{if(ticket===draftOpen){draftLoading=false;lock(busy);$('aiParagraphs').hidden=false;message(error.message,true);}});
  if(scroll)$('aiDraftEditor').scrollIntoView({behavior:'smooth',block:'start'});
 }
 function selectedAction(type,extra={}){if(!selected)throw Error('Выберите материал.');return rpc(type,{id:selected.id,revision:selected.revision,...extra});}
 function mediaCard(item,search){
  const card=element('article',undefined,'ai-media-card');
  if(/^https:\/\//.test(item.thumbnail||item.url||'')){const image=document.createElement('img');image.src=item.thumbnail||item.url;image.alt=item.title||'Иллюстрация';image.loading='lazy';image.referrerPolicy='no-referrer';card.append(image);}
  card.append(element('strong',item.title),element('small',item.credit+' · '+item.license));
  if(item.mirrorError)card.append(element('small',({download_failed:'Не удалось скачать изображение на сервер. Копия не создана.',storage_failed:'Не удалось сохранить копию в хранилище.',storage_full:'Достигнут лимит хранилища обложек. Оплата не включается.',cache_busy:'Копия уже загружается. Повторите поиск позже.'})[item.mirrorError]||'Копия изображения недоступна.'));
  if(/^https:\/\//.test(item.source||'')){const link=element('a','Источник и условия использования');link.href=item.source;link.target='_blank';link.rel='noopener noreferrer';card.append(link);}
  if(permissions().settings&&!item.mirrorError){if(search)card.append(button('Проверить и добавить',()=>{const form=$('aiMediaForm');['title','url','source','credit','license','tags'].forEach(k=>form.elements[k].value=item[k]||'');form.elements.rights.checked=false;form.scrollIntoView({behavior:'smooth'});}));else card.append(button('Убрать из медиатеки',()=>{if(confirm('Убрать иллюстрацию из будущего подбора? Уже опубликованные статьи не изменятся.'))void action(()=>rpc('remove_media',{id:item.id}),'Иллюстрация убрана.');}));}
  return card;
 }
 document.querySelectorAll('[data-tab]').forEach(tab=>tab.addEventListener('click',()=>{if(busy)return;document.querySelectorAll('.ai-tab').forEach(e=>e.hidden=e.id!=='aiTab-'+tab.dataset.tab);document.querySelectorAll('[data-tab]').forEach(e=>e.classList.toggle('active',e===tab));closeDraft();if(tab.dataset.tab==='media')void showCatalog();}));
 $('aiWeeklyRefresh').onclick=()=>void weeklyWidget?.refresh();
 $('aiCloseDraft').onclick=closeDraft;
 $('aiNew').onclick=()=>void action(async()=>{const item=await rpc('new');selected=item;},'Новый черновик создан. Опишите задачу ниже.');
 $('aiTopicForm').onsubmit=event=>{
  event.preventDefault();if(busy||!canEdit())return;
  if(!providerReady){message('Сначала подключите ИИ.',true);return;}
  if(!editorTopicsReady){message('Нужно обновление «Темы редактора»: cloud/AI-EDITOR-TOPICS.md. Старый сервер ещё не поддерживает этот режим.',true);return;}
  if(!backgroundReady){message(translations.AI_BACKGROUND_REQUIRED,true);return;}
  const topic=$('aiTopic').value.trim(),brief=$('aiTopicBrief').value.trim(),publish=event.submitter?.dataset.publish==='true',twin=!$('aiShadowTwinBox').hidden&&$('aiShadowTwin').checked,shadowBrief=$('aiTopicBriefShadow').value.trim();
  if(topic.length<3||topic.length>300||brief.length>6000){message(translations.AI_INVALID_TOPIC,true);return;}
  let publishAt=null;try{if(publish)publishAt=topicTime?.read();}catch(error){message(error.message,true);return;}
  if(publishAt&&!confirm('Подготовить тему и запланировать её на '+window.VocPublicationTime.format(publishAt)+'?'))return;
  if(publish&&!publishAt&&!confirm('ИИ подготовит вымышленную RP-публикацию по теме «'+topic+'», проверит её и сразу разместит на основном сайте без предварительного просмотра. Продолжить?'))return;
  if(selected&&$('aiDraftEditor').hidden===false&&!confirm('Перейти к материалу по теме? Несохранённые правки открытого черновика не будут использованы.'))return;
  const generation=identity,signature=JSON.stringify([topic,brief]);
  const current=()=>{if(generation!==identity||!canEdit())throw Error('Сеанс редактора изменился. Публикация не продолжена.');};
  $('aiTopicStatus').textContent='Сохраняем задание, затем готовим и проверяем текст…';
  void action(async()=>{
   try{
    let item=null;
    if(topicDraft?.signature===signature){
     await load();current();
     item=model.items.find(i=>i.id===topicDraft.id);
     if(item?.status==='published'&&item.post_id){
      const postId=item.post_id;topicDraft=null;$('aiTopic').value='';$('aiTopicBrief').value='';
      $('aiTopicStatus').textContent='Этот материал уже опубликован. Повторная публикация не создаётся. ';
      const link=element('a','Читать публикацию');link.href='index.html?post='+encodeURIComponent(postId);$('aiTopicStatus').append(link);
      return {topicPrepared:true,postId};
     }
     if(!item||!['draft','stale'].includes(item.status)||item.generation_mode!=='topic')throw Error('Задание недоступно для повторной подготовки. Обновите список и откройте нужный материал.');
    }
    if(!item){item=await request('/rest/v1/rpc/voc_ai_topic',{p_data:{topic,brief}},25000);current();topicDraft={id:item.id,signature};}
    selected=item;
    const result=await prepare({id:item.id,notes:item.notes},topicDraft);current();
    if(result.idle){$('aiTopicStatus').textContent=idleMessage(result);return result;}
    await load();current();
    const saved=model.items.find(i=>i.id===item.id);
    if(!saved?.body||saved.status!=='draft')throw Error('Не удалось подтвердить готовый черновик. Обновите список перед публикацией.');
    let postId='';
    if(publishAt){
     const queued=await window.VocPublicationTime.schedule(client,{kind:'ai',sourceId:saved.id,sourceRevision:saved.revision,publishAt});current();
     if(!queued?.id||queued.status!=='pending')throw Error('Нет подтверждения расписания. Проверьте кабинет редакции.');
    }else if(publish){
     $('aiTopicStatus').textContent='Текст подготовлен и проверен. Публикуем…';
     const published=await rpc('publish',{id:saved.id,revision:saved.revision});current();
     postId=published.result;if(typeof postId!=='string'||!/^ai-[0-9a-f-]+$/i.test(postId))throw Error('Проверьте список: сервер не подтвердил адрес публикации.');
    }
    const twinNote=twin?await shadowTwin({itemId:saved.id,mode:'draft',brief:shadowBrief,...(postId?{postId}:{})},publish||publishAt):'';current();
    topicDraft=null;$('aiTopic').value='';$('aiTopicBrief').value='';$('aiTopicBriefShadow').value='';$('aiShadowTwin').checked=false;$('aiTopicBriefShadowLabel').hidden=true;
    $('aiTopicStatus').textContent=publishAt?'Запланировано на '+window.VocPublicationTime.format(publishAt)+'. Вкладку можно закрыть. ':publish?'Публикация создана на основном сайте. ':'Черновик создан. Проверьте текст в редакторе ниже; публикации на сайте пока нет.';
    if(twinNote)$('aiTopicStatus').append(twinNote+' ');
    if(postId){const link=element('a','Читать публикацию');link.href='index.html?post='+encodeURIComponent(postId);$('aiTopicStatus').append(link);}
    topicTime?.reset();return {topicPrepared:true,postId,scheduledAt:publishAt};
   }catch(error){
    if(generation===identity&&canEdit()){
     $('aiTopicStatus').textContent='Операция не завершена. Тема оставлена в форме; если задание успело сохраниться, оно доступно в списке материалов. Перед повторной публикацией обновите список.';
     await load().catch(()=>{});
    }
    throw error;
   }
  },result=>result.idle?idleMessage(result):result.scheduledAt?'Тема подготовлена и запланирована на '+window.VocPublicationTime.format(result.scheduledAt)+'.':result.postId?'Материал по вашей теме подготовлен, проверен и опубликован.':'Материал по вашей теме сохранён в черновике и открыт для проверки.');
 };
 $('aiSeed').onclick=()=>void action(()=>rpc('seed'),'Даты созданы. Существующие материалы не заменены.');
 $('aiBatch').onclick=()=>{
  if(!providerReady){message('Подключение ИИ пока не подтверждено.',true);return;}
  void action(()=>rpc('batch_start'),'План поставлен в облачную очередь. Страницу можно закрыть. Выпуски появятся на сайте в назначенные дни при включённом автовыпуске.');
 };
 $('aiBatchStop').onclick=()=>void action(()=>rpc('batch_stop'),'Разовая очередь остановлена. Уже выполняющийся запрос может завершиться. Регулярная фоновая подготовка, если включена, управляется в настройках.');
 $('aiResume').onclick=()=>void action(async()=>{
  const result=await prepare({resume:true});
  if(result.idle)return result;
  await load();const item=model.items.find(i=>i.id===result.itemId);if(item)openDraft(item);
  return result;
 },result=>result.idle?'Незавершённых заданий нет.':'Фоновая подготовка завершена. Проверьте материал; возобновление не запускает публикацию темы.');
 $('aiStep').onclick=()=>void action(()=>prepare(),result=>result.idle?idleMessage(result):result.postId?'RP-выпуск проверен и опубликован на основном сайте.':'Материал подготовлен и проверен.');
 $('aiGenerate').onclick=()=>{if(!selected)return;if(!providerReady){message('Сначала подключите ИИ по инструкции cloud/AI.md.',true);return;}if(selected.body&&!confirm('ИИ заменит текущий текст черновика. Несохранённые изменения формы не используются. Продолжить?'))return;const item=selected,notes=$('aiNotes').value;void action(async()=>{if(item.kind==='rp'){await rpc('replace',{id:item.id,revision:item.revision,notes});await load();}return prepare({id:item.id,notes});},result=>result.idle?idleMessage(result):result.postId?'RP-выпуск проверен и опубликован на основном сайте.':'Ответ ИИ сохранён в черновике.');};
 $('aiDraftForm').onsubmit=event=>{event.preventDefault();void action(saveDraft,'Текст, оформление, фотографии и раздел сохранены. Изменённый RP-текст проверяется перед автовыпуском.');};
 $('aiDeleteDraft').onclick=()=>{if(selected)void deleteDraft(selected);};
 $('aiApprove').onclick=()=>void action(()=>selectedAction('approve'),'Отметка редакции сохранена.');
 $('aiPause').onclick=()=>{if(confirm('Отменить автоматический выпуск этого материала?'))void action(()=>selectedAction('pause'),'Выпуск снят. Он не будет опубликован автоматически.');};
 $('aiReplace').onclick=()=>{if(confirm('Отправить этот и зависящие будущие материалы на переработку? Старый текст останется виден до успешной замены.'))void action(()=>selectedAction('replace',{notes:$('aiNotes').value}),'Замена поставлена в план. Можно запустить ИИ вручную или дождаться фонового задания.');};
 function publishSelected(scheduleOnly=false){
  if(!selected)return;let publishAt=null;try{publishAt=draftTime?.read();if(scheduleOnly&&!publishAt)throw Error('Укажите дату и время публикации CRS.');}catch(error){message(error.message,true);return;}
  if(!confirm(publishAt?'Сохранить материал и запланировать на '+window.VocPublicationTime.format(publishAt)+'?':'Сохранить изменения формы и опубликовать материал на основном сайте?'))return;
  void action(async()=>{
   const id=selected?.id,generation=identity;let phase='Сохранение черновика';
   const current=()=>{if(generation!==identity||!canEdit()||selected?.id!==id)throw Error('Сеанс редактора изменился. Публикация не продолжена.');};
   try{
    current();await saveDraft();current();phase='Получение сохранённой версии';
    let full;if(model.config?.draftEditorVersion>=1)full=await draftRpc('get',{id});else{await load();full=model.items.find(i=>i.id===id);}
    current();if(!full||full.id!==id)throw Error('Сохранённый черновик не найден. Обновите список.');
    selected=full;
    if(publishAt){phase='Сохранение расписания';const result=await window.VocPublicationTime.schedule(client,{kind:'ai',sourceId:id,sourceRevision:full.revision,publishAt});current();if(!result?.id||result.status!=='pending')throw Error('Проверьте расписание в кабинете редакции.');draftTime?.reset();return result;}
    phase='Публикация статьи';return await selectedAction('publish');
   }catch(error){error.message=phase+': '+error.message;throw error;}
  },publishAt?'Запланировано на '+window.VocPublicationTime.format(publishAt)+'. Вкладку можно закрыть.':'Материал опубликован на сайте. Дальше его можно редактировать обычным редактором.');
 }
 $('aiPublish').onclick=()=>publishSelected();
 // Explicit preview and checks only. Nothing here saves the form or publishes.
 function previewArticle(){const body=draftBody();let p={};if(visualEditor&&!$('aiVisualEditor')?.hidden)p=visualEditor.value();const rich=Array.isArray(p.richParagraphs)&&p.richParagraphs.length?p.richParagraphs:null;
  const poll=p.poll?.enabled?{question:p.poll.question,options:p.poll.options}:null;const option=$('aiDraftImage').selectedOptions?.[0];
  return {title:body.title,lead:body.lead,paragraphs:rich||body.paragraphs.map(t=>t.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))),issuePoll:poll,pollDisabled:p.poll?.enabled===false,bannerImage:option?.dataset.url||(body.imageId?'selected':'')};}
 window.VocEditorTools?.mount({container:$('aiPublish').parentElement.parentElement,read:previewArticle,publish:$('aiPublish')});
 if(scheduleButton&&window.VocReaderModel)scheduleButton.addEventListener('click',e=>{try{const r=window.VocReaderModel.preflight(previewArticle());if(r.errors.length){e.preventDefault();e.stopImmediatePropagation();message(r.errors.join(' '),true);}}catch(error){e.preventDefault();e.stopImmediatePropagation();message(error.message,true);}},true);
 $('aiCoverCheck').onclick=async()=>{
  if(busy||!canEdit())return;
  const generation=identity,output=$('aiCoverCheckResult');
  lock(true);output.hidden=false;output.textContent='Проверяем доступ к источнику из Supabase…';
  try{
   const result=await request('/functions/v1/ai-cover-check',{},35000);
   if(generation!==identity||!canEdit())return;
   // Display only the diagnostic schema. Never render provider HTML or arbitrary data.
   const codes=['raster_ok','timeout','network_error','redirect','http_error','unexpected_content_type','over_2_mib','signature_mismatch','unsafe_url_rejected','no_image'];
   const clean=value=>{
    const r={};if(!value||typeof value!=='object')return r;
    if(codes.includes(value.result))r.result=value.result;
    if(Number.isInteger(value.http)&&value.http>=100&&value.http<=599)r.http=value.http;
    if(['image/jpeg','image/png','image/webp','text/html','application/json','application/octet-stream'].includes(value.type))r.type=value.type;
    if(Number.isInteger(value.bytes)&&value.bytes>=0&&value.bytes<=2097152)r.bytes=value.bytes;
    if(typeof value.redirectToSameAllowedCdn==='boolean')r.redirectToSameAllowedCdn=value.redirectToSameAllowedCdn;
    return r;
   };
   const report=result.diagnostic==='cover-check-v1'?{diagnostic:'cover-check-v1',apiUrl:clean(result.apiUrl),currentLoaderUrl:clean(result.currentLoaderUrl),...(result.officialCdn?{officialCdn:clean(result.officialCdn)}:{}),changesMade:false}:{stage:'wiki_api',...clean(result)};
   output.textContent='Результат проверки (материалы не изменены):\n'+JSON.stringify(report,null,2);
  }catch(error){if(generation===identity&&canEdit())output.textContent='Проверка не выполнена: '+error.message;}
  finally{if(generation===identity)lock(false);}
 };
 let catalogueRows=null,catalogueGeneration=0;
 function cataloguePreview(row){
  try{const url=new URL(row.image);if(url.protocol!=='https:'||url.hostname!=='lumiere-a.akamaihd.net'||url.username||url.password||url.hash||!url.pathname.startsWith('/v1/images/')||url.searchParams.size!==1||!url.searchParams.has('region'))return '';url.searchParams.set('width','320');return url.href;}catch(_){return '';}
 }
 function catalogueCard(row){
  const card=element('article',undefined,'ai-media-card'),preview=cataloguePreview(row);
  if(preview){const img=element('img');img.src=preview;img.alt=row.title||'Иллюстрация';img.loading='lazy';img.referrerPolicy='no-referrer';img.addEventListener('error',()=>{img.hidden=true;},{once:true});card.append(img);}
  card.append(element('strong',row.title),element('small','Иллюстрация · право на использование не подтверждено'));
  if(/^https:\/\/www\.starwars\.com\//.test(row.source||'')){const link=element('a','Источник и условия использования');link.href=row.source;link.target='_blank';link.rel='noopener noreferrer';card.append(link);}
  if(permissions().settings)card.append(button('Проверить и добавить',()=>void action(async()=>{
   // The already deployed search endpoint prepares bounded server copies only
   // after an editor chooses a card (the endpoint may prepare up to four results).
   // Never trust a URL from this JSON directly.
   const session=identity;if(!permissions().settings)throw Error('Только владелец или помощник может добавить иллюстрацию.');
   const query=row.place?row.title:row.title.split(/\s+/)[0];
   const result=await edge({action:'search',query,offset:0});
   if(session!==identity||!canEdit()||!permissions().settings)throw Error('Сеанс редактора изменился. Повторите выбор.');
   const image=(result.images||[]).find(m=>m.title===row.title&&m.source===row.source);
   if(!image||image.mirrorError||image.upstreamUrl!==row.image+'&width=1280'||!/^https:\/\//.test(image.url||''))throw Error('Не удалось подготовить эту копию. Проверьте источник или попробуйте поиск по названию.');
   const form=$('aiMediaForm');['title','url','source','credit','license','tags'].forEach(k=>form.elements[k].value=image[k]||'');form.elements.rights.checked=false;form.scrollIntoView({behavior:'smooth'});
  },'Проверьте права и подтвердите добавление в форму ниже.')));
  return card;
 }
 async function showCatalog(){
  if(!canEdit())return;const session=identity,generation=++catalogueGeneration,status=$('aiCatalogStatus');status.textContent='Загружаем каталог…';
  try{
   if(!catalogueRows){const response=await fetch('supabase/functions/ai-editor/databank-catalog.json?v='+encodeURIComponent(build),{cache:'force-cache'});if(!response.ok)throw Error('Каталог недоступен');const data=await response.json();if(!Array.isArray(data))throw Error('Каталог недоступен');catalogueRows=data.filter(row=>row&&!row.legacyOnly&&typeof row.title==='string'&&typeof row.source==='string'&&cataloguePreview(row));}
   if(session!==identity||generation!==catalogueGeneration||!canEdit())return;
   $('aiCatalog').replaceChildren(...catalogueRows.map(catalogueCard));status.textContent='Показаны все иллюстрации: '+catalogueRows.length+'.';
  }catch(_){if(session===identity&&generation===catalogueGeneration)status.textContent='Каталог не загрузился. Повторно откройте вкладку или используйте поиск.';}
 }
 let imageQuery='',imageOffset=null;
 async function searchImages(query,offset,append){
  const generation=identity,result=await edge({action:'search',query,offset});
  if(generation!==identity||!canEdit())return;
  if(!append)$('aiImageResults').replaceChildren();
  result.images.forEach(image=>$('aiImageResults').append(mediaCard(image,true)));
  imageQuery=query;imageOffset=Number.isInteger(result.nextOffset)?result.nextOffset:null;
  $('aiImageMore').hidden=imageOffset===null;
  $('aiImageStatus').textContent=result.images.length?(result.images.some(i=>i.url)?'Проверьте содержание и разрешение на странице источника. Это архивные иллюстрации, не фото вымышленного события.':'Материалы найдены, но сервер не смог подготовить копии. Причина указана на карточках.'):'Подходящих изображений больше нет.';
 }
 $('aiImageSearch').onsubmit=event=>{event.preventDefault();const query=$('aiImageQuery').value.trim();void action(()=>searchImages(query,0,false),'Поиск завершён. Картинки не добавлены в медиатеку автоматически.');};
 $('aiImageMore').onclick=()=>{if(imageOffset===null)return;void action(()=>searchImages(imageQuery,imageOffset,true),'Следующие иллюстрации показаны.');};
 $('aiMediaForm').onsubmit=event=>{event.preventDefault();const data=Object.fromEntries(new FormData(event.target));delete data.rights;void action(()=>rpc('media',data),'Иллюстрация одобрена и добавлена.');};
 $('aiBudgetForm').onsubmit=event=>{event.preventDefault();const dailyLimit=Number(event.target.elements.dailyLimit.value);if(!Number.isInteger(dailyLimit)||dailyLimit<2||dailyLimit>50){message('Бюджет — целое число от 2 до 50.',true);return;}if(!confirm('Изменить внутренний бюджет на '+dailyLimit+'? Это не повышает бесплатную квоту Cloudflare и не включает платные услуги.'))return;void action(()=>rpc('budget',{dailyLimit}),'Внутренний бюджет сохранён. Квота внешнего ИИ не изменилась.');};
 $('aiSettingsForm').onsubmit=event=>{event.preventDefault();const form=event.target,data={canon:form.elements.canon.value,timezone:form.elements.timezone.value,publishHour:Number(form.elements.publishHour.value),enabled:false,autoPublish:false};if((data.enabled||data.autoPublish)&&!model.config?.schedulerReady){message('Облачный планировщик не установлен. Выполните блок SCHEDULER в cloud/ai-editor.sql; ручная генерация доступна отдельно.',true);return;}if(data.enabled&&!providerReady){message('ИИ пока не подключён или статус не подтверждён. Сначала выполните инструкцию cloud/AI.md.',true);return;}if(data.autoPublish&&!confirm('RP-материалы будут выходить автоматически в свой день, даже без вашей отметки «Устраивает». Снятые материалы не выходят. Включить?'))return;void action(()=>rpc('settings',data),'Правила сохранены. Изменение канона или часового пояса отправляет будущие RP-материалы на перепроверку.');};
 const refresh=button('Обновить список',()=>void action(load,'Список обновлён. Несохранённые правки формы заменены серверной версией.'));
 
 // «Одновременно для КНС»: галочка видна только теневым редакторам. КНС-версию пишет функция shadow-ai
 // по готовому тексту этой публикации; ошибка здесь никогда не мешает основной публикации.
 async function shadowAccess(generation){
  shadowCan=false;
  try{const me=await request('/rest/v1/rpc/voc_shadow',{p_action:'me',p_data:{}},15000);if(generation!==identity)return;shadowCan=me?.canEdit===true;}
  catch(_){if(generation!==identity)return;shadowCan=false;}
  $('aiShadowTwinBox').hidden=!shadowCan;$('aiTopicBriefFor').hidden=!shadowCan;
  if(selected&&!$('aiDraftEditor').hidden&&shadowCan)shadowBlock?.open(selected);else if(!shadowCan)shadowBlock?.close();
 }
 // Блок «Что увидят в Конфедерации» под черновиком (ai-shadow.js).
 shadowBlock=window.VocShadowTwin?.create({container:$('aiShadowBlock'),signal:()=>identity,
  call:(action,data)=>request('/rest/v1/rpc/voc_shadow',{p_action:action,p_data:data},20000),
  readImage:file=>window.VocImageTools.read(file)})||null;
 $('aiShadowTwin').addEventListener('change',()=>{$('aiTopicBriefShadowLabel').hidden=!$('aiShadowTwin').checked;});
 async function shadowTwin(data,published){
  try{await request('/rest/v1/rpc/voc_shadow',{p_action:'twin',p_data:data},20000);if(selected?.id===data.itemId)shadowBlock?.refresh();return ' КНС-версия будет сохранена в черновиках для решения редакции.';}
  catch(error){return ' КНС-версию создать не удалось: '+error.message+' Её можно написать в пульте теневого редактора.';}
 }
 // Visible refresh is explicit: background polling must not erase a typed draft.
 const refreshRow=element('div',undefined,'ai-actions');refreshRow.append(refresh);$('aiWorkspace').prepend(refreshRow);
 if(!config?.url||!config?.publishableKey||!window.VocCloudSync){message('Облачная конфигурация сайта не найдена.',true);$('aiLocked').hidden=false;return;}
 client=window.VocCloudSync(config,{status(text,ok){if(!ok&&text.includes('Облако:'))message(text,true);},snapshot(value){site=value?.state||value||{};workflowUI?.update();},user(value){
  identity++;weeklyWidget?.clear();weeklyWidget=null;catalogueGeneration++;$('aiCatalog').replaceChildren();$('aiCatalogStatus').textContent='';topicTime?.reset();draftTime?.reset();scheduleDraftId=null;user=value;workflowUI?.update();lock(false);$('aiCoverCheckResult').textContent='';$('aiCoverCheckResult').hidden=true;user=value;selected=null;providerReady=false;editorTopicsReady=false;backgroundReady=false;recoveryReady=false;calendarSupport=null;generationMemos.clear();topicDraft=null;$('aiShadowTwinBox').hidden=true;$('aiShadowTwin').checked=false;$('aiTopic').value='';$('aiTopicBrief').value='';$('aiTopicStatus').textContent='Проверяем поддержку заданных тем на сервере…';const allowed=canEdit();$('aiLocked').hidden=allowed;$('aiWorkspace').hidden=!allowed;
  $('aiDraftEditor').hidden=true;if(!allowed){$('aiIdentity').textContent=value?.username||'Вход на основном сайте';message('Для доступа нужна роль редактора, помощника или владельца.');return;}
  if(!$('aiTab-media').hidden)void showCatalog();
  const generation=identity;void shadowAccess(generation);void load().then(()=>{if(generation===identity)message(model.config?.lastError?'Последняя ошибка подготовки (не статус сегодняшнего выпуска): '+(translations[model.config.lastError]||model.config.lastError):'Редакция загружена. Неопубликованные материалы видит только редакция.');}).catch(error=>message(error.message,true));
  void edge({action:'status'}).then(status=>{if(generation!==identity)return;providerReady=status.configured===true;editorTopicsReady=status.editorialTopics===true;backgroundReady=status.backgroundJobs===true;recoveryReady=status.recoveryVersion>=1;calendarSupport=status.calendarVersion>=1;renderDailyPublication();$('aiTopicStatus').textContent=editorTopicsReady&&!backgroundReady?translations.AI_BACKGROUND_REQUIRED:editorTopicsReady?'Можно задать свою тему. Публикация на сайте — только по выбранному вами действию.':'Для этой формы требуется обновление «Темы редактора»: cloud/AI-EDITOR-TOPICS.md. Обычный помощник и план работают отдельно.';const imageInfo=$('aiImageProviderInfo');imageInfo.textContent=['starwars-databank-storage-v3','starwars-databank-variety-v4'].includes(status.images)?databankInfo:'Сервер ещё использует предыдущий источник изображений. Для перехода на официальный Databank требуется установка нового SQL и ai-editor; показанный тест CDN сам источник не переключает. Без земных фото на замену и генерации картинок.';imageInfo.hidden=false;const bank=$('aiTopicBank');bank.replaceChildren();(status.topics||[]).forEach(t=>{const li=element('li');li.append(element('strong',t.label),element('p',t.seed));bank.append(li);});if(!bank.childElementCount)bank.append(element('li','Банк направлений появится после обновления серверной функции.'));$('aiProvider').textContent=providerReady?(status.provider||'ИИ')+' · сервер настроен (доступ к модели ещё требует проверки)':'ИИ · не подключён';}).catch(error=>{if(generation===identity){$('aiProvider').textContent='ИИ · не подключён';message(error.message,true);}});
 }});
 workflowUI=window.VocWorkflowUI?.create({getClient:()=>client,getUser:()=>user,getState:()=>site});
 // Draft photos go to the photo bucket (links only); without it they stay small embedded JPEGs.
 if(window.VocMediaStorage&&window.VocImageTools?.configure)try{const media=window.VocMediaStorage(config,{user:()=>user,token:()=>client.accessToken()});
  window.VocImageTools.configure({upload:blob=>media.uploadPhoto(blob),fallback:error=>message('Фото сохранено внутри черновика (хранилище недоступно: '+error.message+')',true)});}catch(_){}
 void client.start().then(()=>{if(!user){$('aiLocked').hidden=false;$('aiIdentity').textContent='Вход на основном сайте';message('Войдите на основном сайте в аккаунт редактора.');}});
 setInterval(()=>{if(!document.hidden&&!busy){void client.sync();if(canEdit()&&model.dailyPublication?.version===1)void refreshDailyPublication().catch(()=>{});if(canEdit()&&(model.config?.enabled||model.config?.batchUntil)&&!selected&&!$('aiTab-plan').hidden)void load(true).catch(error=>message(error.message,true));}},15000);
 window.addEventListener('focus',()=>{if(!busy)void client.sync();});
})();
