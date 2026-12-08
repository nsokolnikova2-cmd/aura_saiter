(function(){
 'use strict';
 const build='20261204-notification-controls-33';window.VocBuildGuard?.loaded(build);
 if(window.VocBuildGuard&&window.VocBuildGuard.build!==build)return;
 const $=id=>document.getElementById(id),config=window.VOC_SYNC_CONFIG?.supabase;
 let user=null,client,identity=0,loading=0,busy=false,model=null,dirty=false,revision=0,requestMemo=null,workflowUI;
 const labels={pending:'На проверке',ready:'Готово редактору',returned:'На доработке',rejected:'Отклонено',published:'Опубликовано',draft:'Черновик',approved:'Одобрено',paused:'Снято',stale:'Нужна переработка'};
 const errors={AI_PROVIDER_TIMEOUT:'ИИ не успел ответить. Уже опубликованные материалы не затронуты.',AI_PROVIDER_LIMIT:'Достигнута квота ИИ. Платный резерв не подключается.',AI_DAILY_LIMIT:'Достигнут внутренний дневной бюджет.',AI_PROVIDER_ACCESS:'Провайдер отказал в доступе. Проверьте серверные настройки.',AI_JOB_INTERRUPTED:'Прервано фоновое задание. Продолжить можно в ИИ-редакции.',AI_CONTINUITY_FAILED:'Нужна перепроверка хронологии.'};
 const permissions=()=>window.VocAccess.permissions(user),allowed=()=>Boolean(user&&(permissions().edit||permissions().moderate));
 const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
 const message=(text,error=false)=>{$('editorialStatus').textContent=text;$('editorialStatus').classList.toggle('error',error);};
 const format=stamp=>new Date(stamp).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 function localDate(value){const date=new Date(value);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);}
 function lock(value){busy=value;document.querySelectorAll('#editorialWorkspace button,#announcementForm input,#announcementForm textarea').forEach(e=>e.disabled=value);}
 function fillAnnouncement(force=false){
  if(dirty&&!force)return;const a=model?.announcement||{};revision=Number(a.revision)||0;
  $('announcementTitle').value=a.title||'';$('announcementText').value=a.text||'';$('announcementExpiry').value=localDate(Number(a.expiresAt)>Date.now()?a.expiresAt:Date.now()+86400000);
  $('announcementStatus').textContent=a.expiresAt>Date.now()?'Закреплено до '+format(a.expiresAt):'Активного объявления нет.';dirty=false;requestMemo=null;timing();
 }
 function timing(){const stamp=Date.parse($('announcementExpiry').value);$('announcementTiming').textContent=Number.isFinite(stamp)?'Время снятия: '+format(stamp):'Выберите дату и время снятия.';}
 function render(){
  const counts=$('editorialCounts');counts.replaceChildren();['pending','ready','returned','published'].forEach(key=>{const card=el('div',undefined,'editorial-stat');card.append(el('strong',String(model.counts?.[key]||0)),el('span',labels[key]));counts.append(card);});
  const proposals=$('editorialProposals');proposals.replaceChildren();(model.proposals||[]).forEach(item=>{
   if(!/^[0-9a-f-]{36}$/i.test(item.id||''))return;const link=el('a',undefined,'editorial-item');link.href='suggest.html?scope=all&proposal='+encodeURIComponent(item.id);
   link.append(el('strong',item.title||'Без заголовка'),el('span',(labels[item.status]||item.status)+' · '+item.author_name),el('small',item.byline_mode==='named'?'Подпись: имя автора и профиль':'Подпись: от имени редакции'));proposals.append(link);
  });if(!proposals.children.length)proposals.append(el('p','Нет материалов, ожидающих работы.','ai-note'));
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
 $('editorialRefresh').onclick=()=>{if(busy)return;const context=identity;lock(true);void load().catch(error=>{if(context===identity)message(error.message,true);}).finally(()=>{if(context===identity)lock(false);});};
 if(!config?.url||!config?.publishableKey||!window.VocCloudSync){message('Облачная конфигурация не найдена.',true);return;}
 let site={};
 client=window.VocCloudSync(config,{snapshot(value){site=value?.state||value||{};workflowUI?.update();},user(value){
  identity++;loading++;lock(false);user=value;model=null;dirty=false;revision=0;requestMemo=null;
  ['editorialCounts','editorialProposals','editorialAiItems'].forEach(id=>$(id).replaceChildren());['announcementTitle','announcementText','announcementExpiry'].forEach(id=>$(id).value='');
  $('editorialAiError').textContent='';$('announcementStatus').textContent='';$('editorialIdentity').textContent=value?.username||'Гость';$('editorialWorkspace').hidden=!allowed();$('editorialLocked').hidden=allowed();workflowUI?.update();
  if(!allowed()){message('Войдите в аккаунт сотрудника редакции.');return;}
  const context=identity;void load().catch(error=>{if(context===identity)message(error.message,true);});
 }});
 workflowUI=window.VocWorkflowUI?.create({getClient:()=>client,getUser:()=>user,getState:()=>site});
 void client.start().catch(error=>message(error.message,true));
 setInterval(()=>{if(!document.hidden&&!busy)void client.sync().catch(()=>{});},30000);
})();
