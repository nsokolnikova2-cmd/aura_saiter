(function(){
 'use strict';
 const build='20261204-reader-tools-59';window.VocBuildGuard?.loaded(build);
 if(window.VocBuildGuard&&window.VocBuildGuard.build!==build)return;
 const $=id=>document.getElementById(id),config=window.VOC_SYNC_CONFIG?.supabase;
 let user=null,client,identity=0,loading=0,busy=false,model=null,dirty=false,revision=0,requestMemo=null,workflowUI,goloUI,scheduleUI,hubEditor,siteLoaded=false,publishedLimit=20;
 const labels={pending:'На проверке',ready:'Готово редактору',returned:'На доработке',rejected:'Отклонено',published:'Опубликовано',draft:'Черновик',approved:'Одобрено',paused:'Снято',stale:'Нужна переработка'};
 const errors={AI_PROVIDER_TIMEOUT:'ИИ не успел ответить. Уже опубликованные материалы не затронуты.',AI_PROVIDER_LIMIT:'Достигнута квота ИИ. Платный резерв не подключается.',AI_DAILY_LIMIT:'Достигнут внутренний дневной бюджет.',AI_PROVIDER_ACCESS:'Провайдер отказал в доступе. Проверьте серверные настройки.',AI_JOB_INTERRUPTED:'Прервано фоновое задание. Продолжить можно в ИИ-редакции.',AI_CONTINUITY_FAILED:'Нужна перепроверка хронологии.'};
 const permissions=()=>window.VocAccess.permissions(user),allowed=()=>Boolean(user&&(permissions().edit||permissions().moderate));
 const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
 const message=(text,error=false)=>{$('editorialStatus').textContent=text;$('editorialStatus').classList.toggle('error',error);};
 const format=stamp=>new Date(stamp).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' CRS';
 function localDate(value){const date=new Date(value);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);}
 function lock(value){busy=value;document.querySelectorAll('#editorialWorkspace button,#announcementForm input,#announcementForm textarea').forEach(e=>e.disabled=value);}
 function fillAnnouncement(force=false){
  if(dirty&&!force)return;const a=model?.announcement||{};revision=Number(a.revision)||0;
  $('announcementTitle').value=a.title||'';$('announcementText').value=a.text||'';$('announcementExpiry').value=localDate(Number(a.expiresAt)>Date.now()?a.expiresAt:Date.now()+86400000);
  $('announcementStatus').textContent=a.expiresAt>Date.now()?'Закреплено до '+format(a.expiresAt):'Активного объявления нет.';dirty=false;requestMemo=null;timing();
 }
 function timing(){const stamp=Date.parse($('announcementExpiry').value);$('announcementTiming').textContent=Number.isFinite(stamp)?'Время снятия: '+format(stamp):'Выберите дату и время снятия.';}
 function renderPublications(){
  if(!allowed())return;
  const posts=Object.entries(site.articles||{}).filter(([,a])=>a&&typeof a==='object').sort((a,b)=>(Number(b[1].createdAt)||0)-(Number(a[1].createdAt)||0));
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
  const valid=stamp=>stamp!=null&&stamp!==''&&Number.isFinite(Number(stamp))&&Number.isFinite(new Date(Number(stamp)).getTime());
  const sameDay=stamp=>valid(stamp)&&today.format(new Date(Number(stamp)))===today.format(new Date());
  const overview=$('editorialOverview');overview.replaceChildren();
  for(const [key,value,label] of [['site',siteLoaded?posts.length:'…','Опубликовано на сайте'],['today',siteLoaded?posts.filter(([,a])=>sameDay(a.createdAt)).length:'…','Опубликовано сегодня · CRS']]){
   const card=el('div',undefined,'editorial-stat');card.dataset.editorialCount=key;card.append(el('strong',String(value)),el('span',label));overview.append(card);
  }
  const list=$('editorialPublications');list.replaceChildren();
  posts.slice(0,publishedLimit).forEach(([id,a])=>{
   const link=el('a',undefined,'editorial-item');link.href='index.html?post='+encodeURIComponent(id);
   const time=el('time',valid(a.createdAt)?'Опубликовано: '+format(Number(a.createdAt)):'Дата публикации не указана');
   if(valid(a.createdAt))time.dateTime=new Date(Number(a.createdAt)).toISOString();
   link.append(el('strong',a.title||'Без заголовка'),time);list.append(link);
  });
  if(!posts.length)list.append(el('p',siteLoaded?'На сайте пока нет опубликованных статей.':'Загружаем публикации сайта…','ai-note'));
  $('editorialMorePublications').hidden=posts.length<=publishedLimit;
 }
 function render(){
  renderPublications();
  const counts=$('editorialCounts');counts.replaceChildren();['pending','ready','returned','published'].forEach(key=>{const card=el('div',undefined,'editorial-stat');card.append(el('strong',String(model.counts?.[key]||0)),el('span','Заявки: '+labels[key].toLowerCase()));counts.append(card);});
  const proposals=$('editorialProposals');proposals.replaceChildren();(model.proposals||[]).forEach(item=>{
   if(!/^[0-9a-f-]{36}$/i.test(item.id||''))return;const link=el('a',undefined,'editorial-item');link.href='suggest.html?scope=all&proposal='+encodeURIComponent(item.id);
   link.append(el('strong',item.title||'Без заголовка'),el('span',(labels[item.status]||item.status)+' · '+item.author_name),el('small',item.byline_mode==='named'?'Подпись: имя автора и профиль':'Подпись: от имени редакции'));proposals.append(link);
  });if(!proposals.children.length)proposals.append(el('p','Нет заявок участников, ожидающих работы. Опубликованные статьи сайта показаны выше, ИИ-план — в отдельном блоке.','ai-note'));
  $('editorialAiBox').hidden=!permissions().edit;$('editorialAiLink').hidden=!permissions().edit;$('announcementBox').hidden=!permissions().edit;
  if(permissions().edit){
   const c=model.aiConfig||{};$('editorialAiHealth').textContent=model.aiAvailable?[(c.enabled?'Планировщик включён':'Планировщик выключен'),(c.autoPublish?'Автовыпуск включён':'Ручная публикация'),'Бюджет: '+(c.used||0)+' / '+(c.dailyLimit||'—')].join(' · '):'ИИ-очередь пока не установлена. Этот кабинет не создаёт и не сбрасывает её.';
   $('editorialAiError').hidden=!c.lastError;$('editorialAiError').textContent=c.lastError?'Последняя ошибка: '+(errors[c.lastError]||c.lastError):'';
   const list=$('editorialAiItems');list.replaceChildren();(model.ai||[]).forEach(item=>{const link=el('a',undefined,'editorial-item');link.href='ai.html';link.append(el('strong',item.title||(item.kind==='rp'?'Запланированный RP-выпуск':'ИИ-черновик')),el('span',(item.target_date||'Без даты')+' · '+(labels[item.status]||item.status)));if(item.notes)link.append(el('small',item.notes));list.append(link);});if(!list.children.length)list.append(el('p','Нет доступных черновиков или ближайших выпусков.','ai-note'));
   fillAnnouncement();
  }
 }
 async function load(){
  if(!allowed())return;const context=identity,request=++loading;
  const result=await client.editorial('dashboard');if(context!==identity||request!==loading||!allowed())return;
  model=result;render();message('Сводка обновлена. Рабочие правки и очередь ИИ не изменялись.');
 }
 async function save(action){
  if(busy||!permissions().edit)return;const context=identity;lock(true);
  try{
   const data=action==='announcement_clear'?{}:{title:$('announcementTitle').value.trim(),text:$('announcementText').value.trim(),expiresAt:Date.parse($('announcementExpiry').value)};
   if(action==='announcement_save'&&(!data.title||!data.text||!Number.isFinite(data.expiresAt)||data.expiresAt<=Date.now()))throw Error('Заполните заголовок, текст и будущую дату снятия.');
   if(!confirm(action==='announcement_clear'?'Снять закреплённое объявление?':'Показать объявление всем читателям до '+format(data.expiresAt)+'?'))return;
   const signature=JSON.stringify({action,...data,revision});if(requestMemo?.signature!==signature)requestMemo={signature,id:crypto.randomUUID()};
   const result=await client.editorial(action,{...data,revision,requestId:requestMemo.id});if(context!==identity)return;
   model.announcement=result;dirty=false;fillAnnouncement(true);workflowUI?.refresh();await load();message(action==='announcement_clear'?'Объявление снято.':'Объявление закреплено и автоматически скроется по сроку.');
  }catch(error){if(context===identity){$('announcementStatus').textContent=error.message;message(error.message,true);}}
  finally{if(context===identity)lock(false);}
 }
 $('announcementForm').onsubmit=event=>{event.preventDefault();void save('announcement_save');};
 $('announcementForm').addEventListener('input',()=>{dirty=true;timing();});
 $('announcementClear').onclick=()=>void save('announcement_clear');
 $('announcementReload').onclick=()=>{if(dirty&&!confirm('Заменить несохранённый текст текущим объявлением?'))return;fillAnnouncement(true);};
 $('editorialRefresh').onclick=()=>{if(busy)return;const context=identity;lock(true);void Promise.all([client.sync(),load()]).catch(error=>{if(context===identity)message(error.message,true);}).finally(()=>{if(context===identity)lock(false);});};
 $('editorialMorePublications').onclick=()=>{publishedLimit+=20;renderPublications();};
 if(!config?.url||!config?.publishableKey||!window.VocCloudSync){message('Облачная конфигурация не найдена.',true);return;}
 let site={};
 client=window.VocCloudSync(config,{snapshot(value){site=value?.state||value||{};siteLoaded=true;renderPublications();workflowUI?.update();},user(value){
  identity++;loading++;lock(false);user=value;model=null;dirty=false;revision=0;requestMemo=null;
  ['editorialCounts','editorialProposals','editorialAiItems','editorialOverview','editorialPublications'].forEach(id=>$(id).replaceChildren());['announcementTitle','announcementText','announcementExpiry'].forEach(id=>$(id).value='');
  $('editorialAiError').textContent='';$('announcementStatus').textContent='';$('editorialIdentity').textContent=value?.username||'Гость';$('editorialWorkspace').hidden=!allowed();$('editorialLocked').hidden=allowed();workflowUI?.update();goloUI?.update();void scheduleUI?.update();
  hubEditor?.identity();
  if(!allowed()){message('Войдите в аккаунт сотрудника редакции.');return;}
  publishedLimit=20;renderPublications();const context=identity;void load().catch(error=>{if(context===identity)message(error.message,true);});
 }});
 workflowUI=window.VocWorkflowUI?.create({getClient:()=>client,getUser:()=>user,getState:()=>site});
 goloUI=window.VocGolo?.create();
 scheduleUI=window.VocPublicationTime?.manager({container:$('editorialWorkspace'),getClient:()=>client,getUser:()=>user});
 void scheduleUI?.update();
 hubEditor=window.VocHubEditor?.create({container:$('editorialWorkspace'),getClient:()=>client,getUser:()=>user,canEdit:()=>Boolean(user&&permissions().edit)});
 void client.start().catch(error=>message(error.message,true));
 setInterval(()=>{if(!document.hidden&&!busy)void client.sync().catch(()=>{});},30000);
})();
