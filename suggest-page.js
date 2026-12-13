/* Private proposals use a dedicated authenticated RPC, never the shared public room. */
(function(){
 'use strict';
 const build='20261213-fast-photos-64';window.VocBuildGuard?.loaded(build);
 if(window.VocBuildGuard&&window.VocBuildGuard.build!==build)return;
 const $=id=>document.getElementById(id),config=window.VOC_SYNC_CONFIG?.supabase;
 const labels={withdrawn:'Отозвано автором',deleted:'Удалено',draft:'Личный черновик',returned:'На доработке',pending:'На проверке',ready:'Проверено модератором',rejected:'Отклонено',published:'Опубликовано'};
 let client,user=null,site={},selected=null,scope='mine',offset=0,items=[],busy=false,identity=0,loading=0,requestId=null,workflowReady=false,workflowError='',draftMeta=null,draftPromise=null,draftSerial=0,formEpoch=0,autosaveTimer=null,resubmitId=null,workflowUI=null,savedDraftSignature='';
 const reviewTime=window.VocPublicationTime?.create({container:$('suggestDetail'),before:$('reviewPublish').parentElement,id:'reviewPublishAt',button:$('reviewPublish')});
 let reviewTimeId=null;
 // Optional links to already published articles (two-way storyline after publication).
 const authorLinks=window.VocLinkPicker?.create({container:$('suggestForm'),before:$('suggestForm').querySelector('.ai-actions'),getState:()=>site,onChange:()=>{draftSerial++;if(user&&workflowReady)scheduleAutosave();}});
 const reviewLinks=window.VocLinkPicker?.create({container:$('suggestDetail'),before:$('reviewSave').parentElement,getState:()=>site});
 const rights=()=>window.VocAccess.permissions(user),staff=()=>Boolean(user&&(rights().edit||rights().moderate));
 const message=(text,error=false)=>{$('suggestStatus').textContent=text;$('suggestStatus').classList.toggle('error',error);};
 function lock(value){busy=value;document.querySelectorAll('#suggestWorkspace button,#suggestWorkspace input,#suggestWorkspace textarea,#suggestWorkspace select').forEach(b=>b.disabled=value);if(!value&&selected){$('reviewSection').disabled=!((rights().edit&&['pending','ready'].includes(selected.status))||(selected.author_id===user?.key&&selected.status==='returned'));$('reviewByline').disabled=!(selected.author_id===user?.key&&selected.status==='returned');}}
 function clearDetail(){reviewTime?.reset();reviewTimeId=null;selected=null;$('suggestDetail').hidden=true;['reviewTitle','reviewLead','reviewBody','reviewComment'].forEach(id=>$(id).value='');$('reviewStatus').textContent='';$('reviewPostLink').hidden=true;}
 const row=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
 async function call(action,data={}){
  const generation=identity;if(!user)throw Error('Сначала войдите в аккаунт.');
  const result=await client.suggestions(action,data);
  if(generation!==identity||!user)throw Error('Сеанс изменился. Обновите страницу перед следующим действием.');
  return result;
 }
 async function action(task){
  if(busy||!user)return;const generation=identity;lock(true);message('Выполняем…');
  try{await task();}catch(error){if(generation===identity)message(error.name==='AbortError'?'Не удалось подтвердить операцию. Обновите список перед повторной отправкой; текст оставлен в форме.':error.message,true);}
  finally{if(generation===identity)lock(false);}
 }
 function sections(select,value){
  const list=window.VocPortal.sections(site);select.replaceChildren();
  list.forEach(s=>{const option=row('option',s.label);option.value=s.id;select.append(option);});
  if(value&&!list.some(s=>s.id===value)){const option=row('option','Раздел недоступен — выберите другой');option.value=value;option.disabled=true;select.append(option);}
  if(value)select.value=value;
 }
 function payload(prefix){
  const b={title:$(prefix+'Title').value.trim(),lead:$(prefix+'Lead').value.trim(),sectionId:$(prefix+'Section').value,paragraphs:$(prefix+'Body').value.trim().split(/\n\s*\n/).map(p=>p.trim()).filter(Boolean)};
  const links=(prefix==='suggest'?authorLinks:reviewLinks)?.get()||[];if(links.length)b.relatedPosts=links;
  if(b.title.length<3||b.title.length>180||b.lead.length>800||!b.sectionId||b.paragraphs.length<1||b.paragraphs.length>12||b.paragraphs.some(p=>p.length>2500))throw Error('Укажите заголовок от 3 до 180 символов, раздел и 1–12 абзацев текста, каждый до 2500 символов.');
  return b;
 }
 function detail(item){
  if(!item)throw Error('Предложение не найдено или недоступно.');
  if(item.status==='draft'){
   if(item.author_id!==user?.key)return;
   if(draftMeta?.id!==item.id&&$('suggestBody').value&&!confirm('Открыть сохранённый черновик? Неотправленные изменения текущей формы не будут перенесены.'))return;
   clearDetail();clearTimeout(autosaveTimer);formEpoch++;draftMeta={id:item.id,revision:item.revision};requestId=item.id;
   const d=item.draft||{};['Title','Lead','Body'].forEach(name=>$('suggest'+name).value=d[name.toLowerCase()]||'');authorLinks?.set(d.relatedPosts);sections($('suggestSection'),d.sectionId);$('suggestByline').value=item.byline_mode||'editorial';$('suggestForm').hidden=false;$('suggestDetail').hidden=true;$('suggestDeleteDraft').hidden=false;$('suggestDraftStatus').textContent='Личный черновик загружен из аккаунта.';savedDraftSignature=draftSignature();return;
  }
  if(reviewTimeId!==item.id){reviewTime?.reset();reviewTimeId=item.id;}
  selected=item;$('suggestDetail').hidden=false;
  const authorFix=item.author_id===user?.key&&item.status==='returned';
  const editable=(rights().edit&&['pending','ready'].includes(item.status))||authorFix,reviewable=staff()&&['pending','ready'].includes(item.status);
  $('suggestDetailHeading').textContent=item.payload.title;
  $('suggestDetailMeta').textContent=(item.author_name||'Участник')+' · '+(labels[item.status]||item.status);
  $('reviewTitle').value=item.payload.title;$('reviewLead').value=item.payload.lead||'';$('reviewBody').value=item.payload.paragraphs.join('\n\n');$('reviewComment').value=item.comment||'';sections($('reviewSection'),item.payload.sectionId);
  reviewLinks?.set(item.payload.relatedPosts);reviewLinks?.disable(!editable);['reviewTitle','reviewLead','reviewBody'].forEach(id=>$(id).readOnly=!editable);$('reviewSection').disabled=!editable;$('reviewComment').readOnly=!reviewable;
  $('reviewSave').hidden=!editable||authorFix;$('reviewPublish').hidden=!editable||authorFix;if(reviewTime)reviewTime.input.parentElement.parentElement.hidden=!editable||authorFix;
  $('reviewWithdraw').hidden=!(item.author_id===user?.key&&['pending','ready','returned'].includes(item.status));
  $('reviewDelete').hidden=!(item.author_id===user?.key||staff());
  $('reviewReturn').hidden=!reviewable;$('reviewResubmit').hidden=!authorFix;resubmitId=null;
  $('reviewByline').value=item.byline_mode||'editorial';$('reviewByline').disabled=!authorFix;
  $('reviewReady').hidden=!reviewable||item.status==='ready';$('reviewReject').hidden=!reviewable||item.status==='rejected';
  $('reviewStatus').textContent=authorFix?'Исправьте текст по комментарию редакции и отправьте эту же заявку повторно.':item.status==='ready'?'Проверка модератором завершена. Для размещения нужен редактор.':item.status==='published'?'Пост опубликован. Дальнейшие изменения доступны в обычном редакторе сайта.':'';
  $('reviewPostLink').hidden=!(item.status==='published'&&/^suggested-[0-9a-f-]+$/i.test(item.post_id||''));
  if(!$('reviewPostLink').hidden)$('reviewPostLink').href='index.html?post='+encodeURIComponent(item.post_id);
 }
 async function load(){
  const request=++loading,generation=identity;
  const result=await call('list',{scope,offset,status:$('suggestFilter').value});
  if(request!==loading||generation!==identity)return;
  if(!Array.isArray(result.items))throw Error('Сервер не подтвердил список предложений.');
  items=result.items;$('suggestList').replaceChildren();
  if(!items.length)$('suggestList').append(row('p','Предложений пока нет.'));
  items.forEach(item=>{
   const button=document.createElement('button');button.type='button';button.className='suggest-item';
   button.append(row('strong',item.payload.title||item.draft?.title||'Без заголовка'),row('span',(labels[item.status]||item.status)+' · '+(item.author_name||'Участник')+' · '+new Date(item.created_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' CRS'));
   button.onclick=()=>void action(async()=>{clearTimeout(autosaveTimer);if(draftPromise)await draftPromise;detail(await call('get',{id:item.id}));message('Предложение открыто.');$('suggestDetail').scrollIntoView({behavior:'smooth',block:'start'});});$('suggestList').append(button);
  });
  $('suggestPage').textContent='Страница '+(offset/20+1);$('suggestPrev').hidden=offset===0;$('suggestNext').hidden=items.length<20;
 }
 function switchScope(next){
  if(busy||!user||next==='all'&&!staff())return;
  scope=next;offset=0;clearDetail();$('suggestForm').hidden=scope==='all';
  $('suggestMineTab').classList.toggle('active',scope==='mine');$('suggestReviewTab').classList.toggle('active',scope==='all');$('suggestListTitle').textContent=scope==='all'?'Предложения участников':'Мои предложения';
  void action(async()=>{await load();message('Список обновлён.');});
 }
 function resetAuthorForm(){
  clearTimeout(autosaveTimer);formEpoch++;draftMeta=null;requestId=null;draftSerial++;savedDraftSignature='';
  ['suggestTitle','suggestLead','suggestBody'].forEach(id=>$(id).value='');authorLinks?.set([]);$('suggestByline').value='editorial';$('suggestDeleteDraft').hidden=true;
  $('suggestDraftStatus').textContent='Новый личный черновик. Начните писать — изменения сохранятся в аккаунте.';
 }
 function rawDraft(){const d={title:$('suggestTitle').value,lead:$('suggestLead').value,body:$('suggestBody').value,sectionId:$('suggestSection').value},links=authorLinks?.get()||[];if(links.length)d.relatedPosts=links;return d;}
 function draftSignature(){return JSON.stringify({draft:rawDraft(),byline:$('suggestByline').value});}
 async function saveDraft(){
  if(!user||!workflowReady||scope==='all')return null;
  if(draftPromise)return draftPromise;
  const d=rawDraft();if(!draftMeta&&![d.title,d.lead,d.body].some(s=>s.trim()))return null;
  const epoch=formEpoch,generation=identity,serial=draftSerial;
  draftMeta=draftMeta||{id:requestId||crypto.randomUUID(),revision:null};requestId=draftMeta.id;
  const meta={...draftMeta},byline=$('suggestByline').value;$('suggestDraftStatus').textContent='Сохраняем личный черновик…';
  draftPromise=(async()=>{
   const result=await call('draft_save',{id:meta.id,revision:meta.revision,draft:d,byline_mode:byline});
   if(generation!==identity||epoch!==formEpoch)return null;
   if(result.status!=='draft'||result.id!==meta.id)throw Error('Сервер не подтвердил личный черновик. Не закрывайте страницу.');
   draftMeta={id:result.id,revision:result.revision};savedDraftSignature=JSON.stringify({draft:d,byline});$('suggestDeleteDraft').hidden=false;
   $('suggestDraftStatus').textContent=serial===draftSerial?'Черновик сохранён в аккаунте. Его видите только вы.':'Сохраняем новые изменения…';
   if(serial!==draftSerial)scheduleAutosave(1500);
   return result;
  })();
  try{return await draftPromise;}catch(error){if(generation===identity&&epoch===formEpoch)$('suggestDraftStatus').textContent='Нет подтверждения сохранения. Текст оставлен в форме — сохраните ещё раз перед закрытием.';throw error;}
  finally{if(generation===identity)draftPromise=null;}
 }
 function scheduleAutosave(delay=3000){$('suggestDraftStatus').textContent='Есть несохранённые изменения. Сохраняем через несколько секунд…';const context=identity;clearTimeout(autosaveTimer);autosaveTimer=setTimeout(()=>{if(context===identity&&!busy)void saveDraft().catch(error=>{if(context===identity)message(error.message,true);});},delay);}
 $('suggestForm').addEventListener('input',()=>{draftSerial++;if(user&&workflowReady)scheduleAutosave();});
 $('suggestForm').addEventListener('change',()=>{draftSerial++;if(user&&workflowReady)scheduleAutosave();});
 $('suggestSaveDraft').onclick=()=>void action(async()=>{clearTimeout(autosaveTimer);if(!workflowReady)throw Error('Установите обновление editorial-workflow.sql.');if(!await saveDraft())throw Error('Введите заголовок или текст, чтобы сохранить черновик.');await load();message('Личный черновик сохранён. Он ещё не отправлен модерации.');});
 $('suggestNewDraft').onclick=()=>void action(async()=>{clearTimeout(autosaveTimer);if(draftPromise)await draftPromise;if($('suggestBody').value&&!confirm('Начать новый черновик? Сначала убедитесь, что текущий сохранён.'))return;resetAuthorForm();});
 $('suggestDeleteDraft').onclick=()=>void action(async()=>{clearTimeout(autosaveTimer);if(draftPromise)await draftPromise;if(!draftMeta||!confirm('Удалить этот личный черновик?'))return;await call('draft_delete',{id:draftMeta.id,revision:draftMeta.revision});resetAuthorForm();await load();message('Личный черновик удалён.');});
 // Explicit preview only: it does not save, submit or change the existing draft flow.
 const plainArticle=prefix=>{const text=v=>String(v).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));const title=$(prefix+'Title').value.trim(),lead=$(prefix+'Lead').value.trim(),paragraphs=$(prefix+'Body').value.trim().split(/\n\s*\n/).map(p=>p.trim()).filter(Boolean).map(text);return {title,lead,paragraphs,bannerImage:'none'};};
 window.VocEditorTools?.mount({container:$('suggestForm').querySelector('.ai-actions').parentElement,read:()=>plainArticle('suggest')});
 if($('reviewTitle'))window.VocEditorTools?.mount({container:$('reviewTitle').closest('form')||$('suggestDetail'),read:()=>plainArticle('review')});
 $('suggestForm').onsubmit=event=>{
  event.preventDefault();if(busy||!user)return;
  void action(async()=>{
   if(!workflowReady)throw Error(workflowError||'Нужно обновление editorial-workflow.sql: черновики, подпись и уведомления ещё не подключены.');
   clearTimeout(autosaveTimer);if(draftPromise)await draftPromise;
   const body=payload('suggest');requestId=requestId||draftMeta?.id||crypto.randomUUID();
   const result=await call('submit',{id:requestId,revision:draftMeta?.revision,payload:body,byline_mode:$('suggestByline').value});
   if(result.id!==requestId||!labels[result.status])throw Error('Нет подтверждения отправки. Обновите список; не создавайте вторую заявку.');
   resetAuthorForm();workflowUI?.refresh();
   try{offset=0;await load();}catch(_){message('Предложение принято. Список временно недоступен — нажмите «Обновить список».');return;}
   message('Предложение принято на проверку. На публичном сайте оно пока не размещено.');
  });
 };
 $('suggestDetail').onsubmit=e=>e.preventDefault();
 function review(actionName){
  if(busy||!selected||!(staff()||(actionName==='resubmit'&&selected.author_id===user?.key&&selected.status==='returned')))return;
  void action(async()=>{
   if(!workflowReady)throw Error('Установите обновление editorial-workflow.sql.');
   const item=selected,data={id:item.id,revision:item.revision,comment:$('reviewComment').value.trim()};
   if(['save','publish','resubmit'].includes(actionName)){if(actionName!=='resubmit'&&!rights().edit)throw Error('Для публикации и правки нужен редактор.');data.payload=payload('review');}
   if(actionName==='resubmit'){resubmitId=resubmitId||crypto.randomUUID();data.requestId=resubmitId;data.byline_mode=$('reviewByline').value;}
   if(['reject','return'].includes(actionName)&&!data.comment)throw Error('Укажите замечания для автора.');
   const publishAt=actionName==='publish'?reviewTime?.read():null;
   if(publishAt){
    if(!confirm('Сохранить текст и запланировать на '+window.VocPublicationTime.format(publishAt)+'?'))return;
    const saved=await call('save',data);
    const generation=identity;const queued=await window.VocPublicationTime.schedule(client,{kind:'suggestion',sourceId:saved.id,sourceRevision:saved.revision,publishAt});
    if(generation!==identity)return;if(!queued?.id||queued.status!=='pending')throw Error('Проверьте расписание в кабинете редакции.');
    detail(saved);reviewTime.reset();message('Запланировано на '+window.VocPublicationTime.format(publishAt)+'. Вкладку можно закрыть.');return;
   }
   if(actionName==='publish'&&!confirm('Опубликовать проверенный текст «'+data.payload.title+'» на основном сайте?')){message('Публикация отменена.');return;}
   if(actionName==='reject'&&!confirm('Отклонить предложение и отправить автору комментарий?')){message('Отклонение отменено.');return;}
   const result=await call(actionName,data);
   if(!result.id||!labels[result.status])throw Error('Операция не подтверждена. Обновите список перед повтором.');
   detail(result);workflowUI?.refresh();
   try{await load();}catch(_){message('Действие сохранено. Не удалось обновить список; нажмите «Обновить список».');return;}
   message(actionName==='return'?'Материал возвращён автору на доработку.':actionName==='resubmit'?'Исправления отправлены на повторную проверку без новой заявки.':actionName==='publish'?'Пост опубликован на основном сайте.':actionName==='reject'?'Предложение отклонено. Автор увидит причину.':actionName==='ready'?'Предложение передано редактору. Публикации пока нет.':'Правки сохранены. Публикации пока нет.');
  });
 }
 function lifecycle(actionName){
  if(busy||!selected)return;
  void action(async()=>{
   const item=selected;
   const prompt=actionName==='withdraw'?'Отозвать своё предложение? Оно останется в списке, но редакция больше не сможет его опубликовать.':'Удалить предложение из списков автора и редакции? Это действие нельзя отменить. Если статья уже опубликована, она останется на сайте.';
   if(!confirm(prompt))return;
   const result=await call(actionName,{id:item.id,revision:item.revision});
   if(result.id!==item.id||result.status!==(actionName==='withdraw'?'withdrawn':'deleted'))throw Error('Сервер не подтвердил действие. Обновите список.');
   clearDetail();offset=0;workflowUI?.refresh();
   try{await load();}catch(_){message('Действие сохранено. Обновите список, чтобы увидеть изменения.');return;}
   message(actionName==='withdraw'?'Предложение отозвано. Оно больше не находится на проверке.':'Предложение удалено из очереди. Опубликованные статьи не изменены.');
  });
 }
 $('reviewWithdraw').onclick=()=>lifecycle('withdraw');$('reviewDelete').onclick=()=>lifecycle('delete');
 $('reviewReturn').onclick=()=>review('return');$('reviewResubmit').onclick=()=>review('resubmit');
 $('reviewSave').onclick=()=>review('save');$('reviewReady').onclick=()=>review('ready');$('reviewReject').onclick=()=>review('reject');$('reviewPublish').onclick=()=>review('publish');
 $('suggestMineTab').onclick=()=>switchScope('mine');$('suggestReviewTab').onclick=()=>switchScope('all');
 $('suggestRefresh').onclick=()=>void action(async()=>{await load();message('Список обновлён. Уже открытая форма не перезаписывается; откройте предложение из списка, чтобы получить свежую версию.');});
 $('suggestFilter').onchange=()=>{offset=0;void action(async()=>{await load();message('Список обновлён.');});};
 $('suggestPrev').onclick=()=>{offset=Math.max(0,offset-20);void action(async()=>{await load();message('Список обновлён.');});};
 $('suggestNext').onclick=()=>{offset+=20;void action(async()=>{await load();message('Список обновлён.');});};
 if(!config?.url||!config?.publishableKey||!window.VocCloudSync){message('Для предложений требуется облачная база сайта.',true);$('suggestLocked').hidden=false;return;}
 client=window.VocCloudSync(config,{status(){},snapshot(packet){if(packet.state){site=packet.state;workflowUI?.update();sections($('suggestSection'),$('suggestSection').value);}},user(value){
  const identityChanged=user?.key!==value?.key;
  const changed=identityChanged||window.VocAccess.role(user)!==window.VocAccess.role(value);user=value;
  $('suggestIdentity').textContent=user?.username||'Гость';$('suggestLocked').hidden=Boolean(user);$('suggestWorkspace').hidden=!user;$('suggestReviewTab').hidden=!staff();
  if(!changed){if(!user)message('Войдите в аккаунт на основном сайте.');return;}
  identity++;loading++;workflowReady=false;workflowError='';clearTimeout(autosaveTimer);if(identityChanged){draftPromise=null;formEpoch++;draftMeta=null;}busy=false;lock(false);clearDetail();scope='mine';offset=0;items=[];$('suggestList').replaceChildren();if(identityChanged)resetAuthorForm();workflowUI?.update();
  $('suggestForm').hidden=false;$('suggestMineTab').classList.add('active');$('suggestReviewTab').classList.remove('active');$('suggestListTitle').textContent='Мои предложения';
  if(user)void action(async()=>{
   try{workflowReady=(await call('version')).version>=2;}catch(error){workflowError=error.message;await load();message(error.message,true);return;}
   if(staff()&&new URLSearchParams(location.search).get('scope')==='all'){scope='all';$('suggestForm').hidden=true;$('suggestMineTab').classList.remove('active');$('suggestReviewTab').classList.add('active');$('suggestListTitle').textContent='Предложения участников';}
   await load();
   const target=new URLSearchParams(location.search).get('proposal');
   if(target&&/^[0-9a-f-]{36}$/i.test(target))detail(await call('get',{id:target}));
   message(workflowReady?'Ваш текст попадёт в закрытую очередь, а не сразу на сайт.':'Для новых функций требуется editorial-workflow.sql.');
  });
  else message('Войдите в аккаунт на основном сайте.');
 }});
 workflowUI=window.VocWorkflowUI?.create({getClient:()=>client,getUser:()=>user,getState:()=>site});
 void client.start().catch(error=>message(error.message,true));
 window.addEventListener('beforeunload',event=>{if(user&&[rawDraft().title,rawDraft().lead,rawDraft().body].some(s=>s.trim())&&savedDraftSignature!==draftSignature()){event.preventDefault();event.returnValue='';}});
 window.addEventListener('focus',()=>{if(!busy)void client.sync().catch(error=>message(error.message,true));});
})();
