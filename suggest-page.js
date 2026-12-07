/* Private proposals use a dedicated authenticated RPC, never the shared public room. */
(function(){
 'use strict';
 const build='20261204-post-suggestions-29';window.VocBuildGuard?.loaded(build);
 if(window.VocBuildGuard&&window.VocBuildGuard.build!==build)return;
 const $=id=>document.getElementById(id),config=window.VOC_SYNC_CONFIG?.supabase;
 const labels={pending:'На проверке',ready:'Проверено модератором',rejected:'Отклонено',published:'Опубликовано'};
 let client,user=null,site={},selected=null,scope='mine',offset=0,items=[],busy=false,identity=0,loading=0,requestId=null;
 const rights=()=>window.VocAccess.permissions(user),staff=()=>Boolean(user&&(rights().edit||rights().moderate));
 const message=(text,error=false)=>{$('suggestStatus').textContent=text;$('suggestStatus').classList.toggle('error',error);};
 function lock(value){busy=value;document.querySelectorAll('#suggestWorkspace button,#suggestWorkspace input,#suggestWorkspace textarea,#suggestWorkspace select').forEach(b=>b.disabled=value);if(!value&&selected)$('reviewSection').disabled=!(rights().edit&&['pending','ready'].includes(selected.status));}
 function clearDetail(){selected=null;$('suggestDetail').hidden=true;['reviewTitle','reviewLead','reviewBody','reviewComment'].forEach(id=>$(id).value='');$('reviewStatus').textContent='';$('reviewPostLink').hidden=true;}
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
  if(b.title.length<3||b.title.length>180||b.lead.length>800||!b.sectionId||b.paragraphs.length<1||b.paragraphs.length>12||b.paragraphs.some(p=>p.length>2500))throw Error('Укажите заголовок от 3 до 180 символов, раздел и 1–12 абзацев текста, каждый до 2500 символов.');
  return b;
 }
 function detail(item){
  selected=item;$('suggestDetail').hidden=false;
  const editable=rights().edit&&['pending','ready'].includes(item.status),reviewable=staff()&&item.status!=='published';
  $('suggestDetailHeading').textContent=item.payload.title;
  $('suggestDetailMeta').textContent=(item.author_name||'Участник')+' · '+(labels[item.status]||item.status);
  $('reviewTitle').value=item.payload.title;$('reviewLead').value=item.payload.lead||'';$('reviewBody').value=item.payload.paragraphs.join('\n\n');$('reviewComment').value=item.comment||'';sections($('reviewSection'),item.payload.sectionId);
  ['reviewTitle','reviewLead','reviewBody'].forEach(id=>$(id).readOnly=!editable);$('reviewSection').disabled=!editable;$('reviewComment').readOnly=!reviewable;
  $('reviewSave').hidden=!editable;$('reviewPublish').hidden=!editable;
  $('reviewReady').hidden=!reviewable||item.status==='ready';$('reviewReject').hidden=!reviewable||item.status==='rejected';
  $('reviewStatus').textContent=item.status==='ready'?'Проверка модератором завершена. Для размещения нужен редактор.':item.status==='published'?'Пост опубликован. Дальнейшие изменения доступны в обычном редакторе сайта.':'';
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
   button.append(row('strong',item.payload.title),row('span',(labels[item.status]||item.status)+' · '+(item.author_name||'Участник')+' · '+new Date(item.created_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК'));
   button.onclick=()=>void action(async()=>{detail(await call('get',{id:item.id}));message('Предложение открыто.');$('suggestDetail').scrollIntoView({behavior:'smooth',block:'start'});});$('suggestList').append(button);
  });
  $('suggestPage').textContent='Страница '+(offset/20+1);$('suggestPrev').hidden=offset===0;$('suggestNext').hidden=items.length<20;
 }
 function switchScope(next){
  if(busy||!user||next==='all'&&!staff())return;
  scope=next;offset=0;clearDetail();$('suggestForm').hidden=scope==='all';
  $('suggestMineTab').classList.toggle('active',scope==='mine');$('suggestReviewTab').classList.toggle('active',scope==='all');$('suggestListTitle').textContent=scope==='all'?'Предложения участников':'Мои предложения';
  void action(async()=>{await load();message('Список обновлён.');});
 }
 $('suggestForm').onsubmit=event=>{
  event.preventDefault();if(busy||!user)return;
  void action(async()=>{
   const body=payload('suggest');requestId=requestId||crypto.randomUUID();
   const result=await call('submit',{id:requestId,payload:body});
   if(result.id!==requestId||!labels[result.status])throw Error('Нет подтверждения отправки. Обновите список; не создавайте вторую заявку.');
   requestId=null;['suggestTitle','suggestLead','suggestBody'].forEach(id=>$(id).value='');
   try{offset=0;await load();}catch(_){message('Предложение принято. Список временно недоступен — нажмите «Обновить список».');return;}
   message('Предложение принято на проверку. На публичном сайте оно пока не размещено.');
  });
 };
 $('suggestDetail').onsubmit=e=>e.preventDefault();
 function review(actionName){
  if(busy||!selected||!staff())return;
  void action(async()=>{
   const item=selected,data={id:item.id,revision:item.revision,comment:$('reviewComment').value.trim()};
   if(['save','publish'].includes(actionName)){if(!rights().edit)throw Error('Для публикации и правки нужен редактор.');data.payload=payload('review');}
   if(actionName==='reject'&&!data.comment)throw Error('Укажите причину отклонения для автора.');
   if(actionName==='publish'&&!confirm('Опубликовать проверенный текст «'+data.payload.title+'» на основном сайте?')){message('Публикация отменена.');return;}
   if(actionName==='reject'&&!confirm('Отклонить предложение и отправить автору комментарий?')){message('Отклонение отменено.');return;}
   const result=await call(actionName,data);
   if(!result.id||!labels[result.status])throw Error('Операция не подтверждена. Обновите список перед повтором.');
   detail(result);
   try{await load();}catch(_){message('Действие сохранено. Не удалось обновить список; нажмите «Обновить список».');return;}
   message(actionName==='publish'?'Пост опубликован на основном сайте.':actionName==='reject'?'Предложение отклонено. Автор увидит причину.':actionName==='ready'?'Предложение передано редактору. Публикации пока нет.':'Правки сохранены. Публикации пока нет.');
  });
 }
 $('reviewSave').onclick=()=>review('save');$('reviewReady').onclick=()=>review('ready');$('reviewReject').onclick=()=>review('reject');$('reviewPublish').onclick=()=>review('publish');
 $('suggestMineTab').onclick=()=>switchScope('mine');$('suggestReviewTab').onclick=()=>switchScope('all');
 $('suggestRefresh').onclick=()=>void action(async()=>{await load();message('Список обновлён. Уже открытая форма не перезаписывается; откройте предложение из списка, чтобы получить свежую версию.');});
 $('suggestFilter').onchange=()=>{offset=0;void action(async()=>{await load();message('Список обновлён.');});};
 $('suggestPrev').onclick=()=>{offset=Math.max(0,offset-20);void action(async()=>{await load();message('Список обновлён.');});};
 $('suggestNext').onclick=()=>{offset+=20;void action(async()=>{await load();message('Список обновлён.');});};
 if(!config?.url||!config?.publishableKey||!window.VocCloudSync){message('Для предложений требуется облачная база сайта.',true);$('suggestLocked').hidden=false;return;}
 client=window.VocCloudSync(config,{status(){},snapshot(packet){if(packet.state){site=packet.state;sections($('suggestSection'),$('suggestSection').value);}},user(value){
  const identityChanged=user?.key!==value?.key;
  const changed=identityChanged||window.VocAccess.role(user)!==window.VocAccess.role(value);user=value;
  $('suggestIdentity').textContent=user?.username||'Гость';$('suggestLocked').hidden=Boolean(user);$('suggestWorkspace').hidden=!user;$('suggestReviewTab').hidden=!staff();
  if(!changed){if(!user)message('Войдите в аккаунт на основном сайте.');return;}
  identity++;loading++;busy=false;lock(false);clearDetail();scope='mine';offset=0;items=[];$('suggestList').replaceChildren();if(identityChanged){requestId=null;['suggestTitle','suggestLead','suggestBody'].forEach(id=>$(id).value='');}
  $('suggestForm').hidden=false;$('suggestMineTab').classList.add('active');$('suggestReviewTab').classList.remove('active');$('suggestListTitle').textContent='Мои предложения';
  if(user)void action(async()=>{await load();message('Ваш текст попадёт в закрытую очередь, а не сразу на сайт.');});
  else message('Войдите в аккаунт на основном сайте.');
 }});
 void client.start().catch(error=>message(error.message,true));
 window.addEventListener('focus',()=>{if(!busy)void client.sync().catch(error=>message(error.message,true));});
})();
