/* «Обращение в редакцию»: anyone writes; staff read; owner and deputies answer. Text is rendered with textContent only. */
(function(){
 'use strict';
 const build='20261213-small-saves-63';window.VocBuildGuard?.loaded(build);
 if(window.VocBuildGuard&&window.VocBuildGuard.build!==build)return;
 const $=id=>document.getElementById(id),config=window.VOC_SYNC_CONFIG?.supabase;
 const topics={site:'Предложение по сайту',bug:'Ошибка на сайте',question:'Вопрос редакции',complaint:'Жалоба',other:'Другое'};
 const statuses={new:'Новое',in_progress:'В работе',answered:'Отвечено',closed:'Закрыто'};
 const TOKEN_KEY='voc_appeal_token_v1';
 let client=null,user=null,known=false,view='mine',offset=0,inbox=[],selected=null,canAnswer=false,busy=false,identity=0,pending=null;
 const rights=()=>window.VocAccess.permissions(user),staff=()=>Boolean(user&&(rights().edit||rights().moderate));
 const message=(text,error=false)=>{$('appealStatus').textContent=text;$('appealStatus').classList.toggle('error',error);};
 const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
 const when=value=>value?(window.VocPublicationTime?.format(value)||new Date(value).toLocaleString('ru-RU')):'';
 // One private code per browser lets guests (and later signed-in users) see replies to what they wrote here.
 function browserToken(){
  let value='';try{value=localStorage.getItem(TOKEN_KEY)||'';}catch(_){}
  if(!/^[0-9a-f]{64}$/.test(value)){const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);value=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');try{localStorage.setItem(TOKEN_KEY,value);}catch(_){}}
  return value;
 }
 async function call(action,data={}){
  const generation=identity;const result=await client.appeals(action,data);
  if(generation!==identity)throw Error('Сеанс изменился. Повторите действие.');
  return result;
 }
 async function task(work){
  if(busy)return;busy=true;const generation=identity;document.querySelectorAll('#appealWorkspace button').forEach(b=>b.disabled=true);
  try{await work();}catch(error){if(generation===identity)message(error.message,true);}
  finally{busy=false;document.querySelectorAll('#appealWorkspace button').forEach(b=>b.disabled=false);applyRights();}
 }
 function card(item,staffView){
  const node=el(staffView?'button':'article',undefined,'suggest-item appeal-item'+(item.status==='new'?' is-new':''));
  if(staffView){node.type='button';node.onclick=()=>open(item);}
  node.append(el('span',topics[item.topic]+' · '+(statuses[item.status]||item.status)+' · '+when(item.created_at)+(staffView?' · '+(item.guest?'Гость':item.author_name):'')),el('strong',item.subject));
  if(!staffView){
   node.append(el('p',item.body,'appeal-body'));
   if(item.reply){const reply=el('div',undefined,'appeal-reply');reply.append(el('b','Ответ редакции'+(item.replied_at?' · '+when(item.replied_at):'')),el('p',item.reply));node.append(reply);}
   else node.append(el('span',item.status==='closed'?'Обращение закрыто без ответа.':'Ответа пока нет.'));
  }
  return node;
 }
 async function loadMine(){
  const result=await call('mine',{tokens:[browserToken()]});
  const list=$('appealMineList');list.replaceChildren();
  if(!result.items.length)list.append(el('p','Вы ещё не писали в редакцию из этого браузера или аккаунта.','ai-note'));
  result.items.forEach(item=>list.append(card(item,false)));
 }
 async function loadInbox(){
  const result=await call('list',{offset,status:$('appealFilterStatus').value,topic:$('appealFilterTopic').value});
  inbox=result.items;canAnswer=result.canAnswer===true;
  const counts=result.counts||{};$('appealCounts').textContent=Object.keys(statuses).map(key=>statuses[key]+': '+(counts[key]||0)).join(' · ');
  $('appealNewCount').hidden=!counts.new;$('appealNewCount').textContent=counts.new||'';
  const list=$('appealInboxList');list.replaceChildren();
  if(!inbox.length)list.append(el('p','Обращений с такими условиями нет.','ai-note'));
  inbox.forEach(item=>list.append(card(item,true)));
  $('appealPage').textContent='Стр. '+(Math.floor(offset/20)+1);$('appealPrev').disabled=offset===0;$('appealNext').disabled=inbox.length<20;
  if(selected){const fresh=inbox.find(item=>item.id===selected.id);if(fresh&&fresh.revision!==selected.revision)open(fresh);}
 }
 function applyRights(){
  const handler=Boolean(selected)&&canAnswer;
  $('appealReply').readOnly=!handler;$('appealDetailStatus').disabled=!handler;$('appealSave').hidden=!handler;$('appealDelete').hidden=!handler;$('appealHandlerNote').hidden=handler;
  if(view==='inbox'){$('appealPrev').disabled=busy||offset===0;$('appealNext').disabled=busy||inbox.length<20;}
 }
 function open(item){
  selected=item;$('appealDetail').hidden=false;$('appealDetailSubject').textContent=item.subject;
  $('appealDetailMeta').textContent=[topics[item.topic],statuses[item.status],when(item.created_at),item.guest?'Гость (без аккаунта)':'Автор: '+item.author_name,item.contact?'Связь: '+item.contact:'',item.handler_name?'Обработал: '+item.handler_name:''].filter(Boolean).join(' · ');
  $('appealDetailBody').textContent=item.body;$('appealReply').value=item.reply||'';$('appealDetailStatus').value=item.status;applyRights();
 }
 function switchView(next){
  view=next==='inbox'&&staff()?'inbox':'mine';
  $('appealMineView').hidden=view!=='mine';$('appealInboxView').hidden=view!=='inbox';
  $('appealMineTab').classList.toggle('active',view==='mine');$('appealInboxTab').classList.toggle('active',view==='inbox');
  if(view==='inbox')void task(async()=>{await loadInbox();message('Входящие обновлены.');});
 }
 function identityChanged(value){
  const before=user?.key||null;user=value||null;known=true;
  $('appealIdentity').textContent=user?.username||'Гость';$('appealGuestNote').hidden=Boolean(user);$('appealInboxTab').hidden=!staff();
  if(before===(user?.key||null)&&identity>0)return;
  identity++;busy=false;selected=null;inbox=[];offset=0;$('appealDetail').hidden=true;$('appealInboxList').replaceChildren();
  const wantsInbox=staff()&&(view==='inbox'||new URLSearchParams(location.search).get('scope')==='inbox');
  switchView(wantsInbox?'inbox':'mine');
  void task(async()=>{await loadMine();if(staff()&&view!=='inbox'){try{const r=await call('list',{});$('appealNewCount').hidden=!r.counts?.new;$('appealNewCount').textContent=r.counts?.new||'';}catch(_){}}message(user?'Пишите — обращение увидит только редакция.':'Можно писать без входа в аккаунт.');});
 }
 $('appealForm').addEventListener('submit',event=>{
  event.preventDefault();
  const data={topic:$('appealTopic').value,subject:$('appealSubject').value.trim(),body:$('appealBody').value.trim(),contact:$('appealContact').value.trim(),website:$('appealWebsite').value};
  if(!topics[data.topic]||data.subject.length<3||data.subject.length>140||data.body.length<10||data.body.length>4000||data.contact.length>120){message('Выберите тему, укажите суть (3–140 символов) и текст (10–4000 символов).',true);return;}
  const signature=JSON.stringify(data);
  // A retry after a lost response reuses the same id, so the editorial office never gets duplicates.
  if(!pending||pending.signature!==signature)pending={signature,id:crypto.randomUUID()};
  void task(async()=>{
   const result=await call('submit',{...data,id:pending.id,token:browserToken()});
   if(result?.id!==pending.id)throw Error('Редакция не подтвердила получение. Повторите отправку — дубликата не будет.');
   pending=null;$('appealForm').reset();
   try{await loadMine();}catch(_){}
   message('Спасибо! Обращение отправлено в редакцию. Ответ появится в разделе «Мои обращения».');
  });
 });
 $('appealSave').onclick=()=>{if(!selected)return;const item=selected;void task(async()=>{
  const result=await call('answer',{id:item.id,revision:item.revision,status:$('appealDetailStatus').value,reply:$('appealReply').value.trim()});
  selected=result;open(result);await loadInbox();message('Сохранено. Автор увидит ответ и статус в «Моих обращениях».');
 });};
 $('appealDelete').onclick=()=>{if(!selected||!window.confirm('Удалить обращение без возможности восстановления?'))return;const item=selected;void task(async()=>{
  await call('delete',{id:item.id});selected=null;$('appealDetail').hidden=true;await loadInbox();message('Обращение удалено.');
 });};
 $('appealMineTab').onclick=()=>switchView('mine');$('appealInboxTab').onclick=()=>switchView('inbox');
 $('appealMineRefresh').onclick=()=>void task(async()=>{await loadMine();message('Список обновлён.');});
 $('appealInboxRefresh').onclick=()=>void task(async()=>{await loadInbox();message('Входящие обновлены.');});
 $('appealFilterStatus').onchange=$('appealFilterTopic').onchange=()=>{offset=0;void task(loadInbox);};
 $('appealPrev').onclick=()=>{offset=Math.max(0,offset-20);void task(loadInbox);};
 $('appealNext').onclick=()=>{offset+=20;void task(loadInbox);};
 if(!config?.url||!config?.publishableKey||!window.VocCloudSync){message('Для обращений требуется облачная база сайта.',true);$('appealForm').hidden=true;return;}
 client=window.VocCloudSync(config,{status(){},snapshot(){},user:identityChanged});
 // Guests never receive a user event, so the page switches to guest mode once the first sync finishes.
 void client.start().then(()=>{if(!known)identityChanged(null);},error=>{if(!known)identityChanged(null);message(error.message,true);});
})();
