const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {JSDOM}=require('jsdom');
const tick=()=>new Promise(setImmediate);
async function setup(overrides={}){
 const dom=new JSDOM('<div class="voc-header-right"></div><section id="articleRatings"></section>',{url:'https://site.test',runScripts:'outside-only'}),w=dom.window;
 let user={key:'account',characterId:'character',username:'Рекс'},post='post-one',logins=0,seq=0,blocked=false;
 const thread={id:'thread-one',peer:{id:'peer',username:'Сенатор <script>test</script>'}},messages=[],requests=[];
 const client={async dm(action,data){requests.push({action,...data});
  if(action==='inbox')return {threads:[{...thread,lastText:'Личный текст',unread:1}]};
  if(action==='open')return thread;
  if(action==='history')return {messages:[...messages],peer:thread.peer,canSend:!blocked,blockedByMe:blocked,hasOlder:false};
  if(action==='block'||action==='unblock'){blocked=action==='block';return {ok:true};}
  if(action==='send'){messages.push({seq:String(++seq),text:data.text,mine:true,createdAt:Date.now()});return {ok:true,id:data.requestId};}
 },async ratings(post,value){return {post,likes:value===1?1:0,dislikes:value===-1?1:0,mine:value||0};},...overrides};
 w.confirm=()=>true;w.eval(fs.readFileSync('vendor/social-ui.js','utf8'));
 const ui=w.VocSocialUI.create({getClient:()=>client,getUser:()=>user,getArticle:()=>post,onLogin:()=>logins++});ui.update();await tick();
 return {w,doc:w.document,ui,client,requests,messages,thread,setUser:u=>user=u,setPost:p=>post=p,get logins(){return logins;},close:()=>w.close()};
}
test('DM UI: safe text, confirmed send, polling preserves draft, block/unblock and logout clears private DOM/storage',async()=>{
 const p=await setup();try{
  await p.ui.openPeer('peer');await tick();
  const input=p.doc.getElementById('dmText'),form=p.doc.querySelector('.dm-compose');
  input.value='<img src=x onerror=alert(1)> секретное сообщение';form.dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();await tick();
  assert.equal(input.value,'');assert.match(p.doc.getElementById('dmMessages').textContent,/секретное сообщение/);assert.equal(p.doc.querySelector('#dmMessages img'),null);assert.equal(p.doc.querySelector('#dmPeer script'),null);
  input.value='Неотправленный черновик';p.doc.getElementById('dmRefresh').click();await tick();assert.equal(input.value,'Неотправленный черновик');
  p.doc.getElementById('dmBlock').click();await tick();assert.equal(form.hidden,true);assert.equal(p.doc.getElementById('dmBlock').textContent,'Разблокировать');
  p.doc.getElementById('dmBlock').click();await tick();assert.equal(form.hidden,false);
  assert.equal(p.w.localStorage.length,0);p.setUser(null);p.ui.update();await tick();
  assert.equal(p.doc.getElementById('privateMessagesModal').hidden,true);assert.equal(p.doc.getElementById('dmMessages').children.length,0);assert.equal(input.value,'');
  p.doc.getElementById('privateMessagesBtn').click();assert.equal(p.logins,1);
 }finally{p.close();}
});

test('DM UI: uncertain send keeps text and request ID, no optimistic messages, late response cannot cross identity',async()=>{
 let calls=[],fail=true,release;
 const p=await setup({async dm(action,data){
  if(action==='inbox')return {threads:[]};if(action==='open')return {id:'thread-one',peer:{id:'peer',username:'Другой'}};
  if(action==='history')return {messages:[],peer:{id:'peer',username:'Другой'},canSend:true,blockedByMe:false};
  if(action==='send'){calls.push(data);if(fail)throw Error('offline');return new Promise(r=>release=r);}
 }});
 try{
  await p.ui.openPeer('peer');await tick();const input=p.doc.getElementById('dmText'),form=p.doc.querySelector('.dm-compose');
  input.value='Нужен подтверждённый ответ';form.dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();assert.equal(input.value,'Нужен подтверждённый ответ');assert.ok(!p.doc.getElementById('dmMessages').textContent.includes('Нужен подтверждённый ответ'));
  fail=false;form.dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();assert.equal(calls[0].requestId,calls[1].requestId);
  p.setUser({key:'other-account',characterId:'other-character',username:'Другой игрок'});p.ui.update();release({ok:true,id:calls[1].requestId});await tick();
  assert.equal(input.value,'');assert.equal(p.doc.getElementById('dmMessages').children.length,0);assert.equal(p.doc.getElementById('privateMessagesModal').hidden,true);
 }finally{p.close();}
});

test('Ratings UI: server-confirmed set/change/clear, unauthenticated gate and old post responses are ignored',async()=>{
 const values=[];let release,delay=false;const p=await setup({async ratings(post,value){if(value!==undefined){values.push(value);if(delay)return new Promise(r=>release=r);}return {post,likes:value===1?1:0,dislikes:value===-1?1:0,mine:value||0};}});
 try{
  const like=p.doc.getElementById('articleLike'),dislike=p.doc.getElementById('articleDislike');
  like.click();await tick();assert.equal(like.getAttribute('aria-pressed'),'true');
  dislike.click();await tick();assert.equal(dislike.getAttribute('aria-pressed'),'true');assert.equal(like.getAttribute('aria-pressed'),'false');
  dislike.click();await tick();assert.deepEqual(values,[1,-1,0]);
  delay=true;like.click();await tick();assert.equal(like.getAttribute('aria-pressed'),'false','no optimistic change');
  p.setPost('post-two');p.ui.update();await tick();release({post:'post-one',likes:99,dislikes:0,mine:1});await tick();assert.equal(like.textContent,'👍 0');
  p.setUser(null);p.ui.update();await tick();like.click();assert.equal(p.logins,1);
 }finally{p.close();}
});

test('DM UI: missing migration is actionable and stale history never appears in a different character inbox',async()=>{
 let release,fail=true;const p=await setup({async dm(action){if(action==='inbox')return {threads:[]};if(action==='open'){if(fail)throw Error('Установите cloud/social.sql');return {id:'thread',peer:{username:'Собеседник'}};}if(action==='history')return new Promise(r=>release=r);}});
 try{
  await p.ui.openPeer('peer');assert.match(p.doc.getElementById('dmStatus').textContent,/social.sql/);
  fail=false;await p.ui.openPeer('peer');await tick();p.setUser({key:'account',characterId:'other-character',username:'Сенатор'});p.ui.update();
  release({messages:[{seq:'1',text:'Приватный ответ прошлого персонажа',mine:false,createdAt:Date.now()}],peer:{username:'Собеседник'},canSend:true});await tick();
  assert.equal(p.doc.getElementById('dmMessages').children.length,0);assert.equal(p.doc.getElementById('privateMessagesModal').hidden,true);
 }finally{p.close();}
});

test('DM UI: a delayed peer-open result cannot replace a newer chosen conversation',async()=>{
 const waiting=new Map();const p=await setup({async dm(action,data){
  if(action==='inbox')return {threads:[]};if(action==='open')return new Promise(r=>waiting.set(data.peer,r));
  if(action==='history')return {messages:[],peer:{username:data.thread},canSend:true,blockedByMe:false};
 }});
 try{
  const first=p.ui.openPeer('first'),second=p.ui.openPeer('second');
  waiting.get('second')({id:'second',peer:{username:'Второй'}});await second;await tick();
  waiting.get('first')({id:'first',peer:{username:'Первый'}});await first;await tick();
  assert.equal(p.doc.getElementById('dmPeer').textContent,'second');
 }finally{p.close();}
});

test('Messenger UI: prominent create button, find a person and start writing without a public profile',async()=>{
 const p=await setup({async dm(action,data){
  if(action==='inbox')return {threads:[]};if(action==='search')return {people:[{id:'rex',username:'Рекс <script>x</script>',role:'Капитан'}]};
  if(action==='open')return {id:'personal-rex',peer:{id:'rex',username:'Рекс'}};
  if(action==='history')return {peer:{id:'rex',username:'Рекс'},messages:[],canSend:true};
 }});try{
  p.doc.getElementById('createChatBtn').click();assert.equal(p.doc.getElementById('dmCreatePanel').hidden,false);
  p.doc.getElementById('dmPeopleQuery').value='Ре';p.doc.querySelector('.dm-search-form').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();
  assert.match(p.doc.getElementById('dmPeopleResults').textContent,/Рекс/);assert.equal(p.doc.querySelector('#dmPeopleResults script'),null);
  p.doc.querySelector('#dmPeopleResults button').click();await tick();await tick();
  assert.equal(p.doc.getElementById('dmCreatePanel').hidden,true);assert.equal(p.doc.querySelector('.dm-compose').hidden,false);assert.equal(p.doc.getElementById('dmSend').textContent,'Отправить');
 }finally{p.close();}
});

test('Messenger UI: choose multiple people, create a group with replay-safe request, group authors/send/invite/leave',async()=>{
 let groupExists=false,fail=true,created=[],sendPacket,added=[];const group={id:'group-one',kind:'group',peer:{username:'Наш Сенат'}};
 const people=[{id:'one',username:'Бейл',role:'Сенатор'},{id:'two',username:'Рекс',role:'Капитан'},{id:'three',username:'Падме',role:'Сенатор'}];
 const p=await setup({async dm(action,data){
  if(action==='inbox')return {threads:groupExists?[group]:[]};if(action==='search')return {people};
  if(action==='group_create'){created.push(data);if(fail)throw Error('Нет связи');groupExists=true;return group;}
  if(action==='group_history')return {peer:group.peer,messages:[{seq:'1',text:'Обсудим новости',mine:false,sender:{username:'Бейл <img src=x>'},createdAt:Date.now()}],members:people.slice(0,2),isOwner:true,canSend:true};
  if(action==='group_send'){sendPacket=data;return {ok:true,id:data.requestId};}
  if(action==='group_add'){added.push(data);return group;}if(action==='group_leave')return {ok:true};
 }});try{
  const find=async()=>{p.doc.getElementById('dmPeopleQuery').value='ер';p.doc.querySelector('.dm-search-form').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();};
  p.doc.getElementById('createChatBtn').click();p.doc.getElementById('dmModeGroup').click();await find();
  p.doc.querySelectorAll('#dmPeopleResults button')[0].click();p.doc.querySelectorAll('#dmPeopleResults button')[1].click();
  const name=p.doc.getElementById('dmGroupName');name.value='Наш Сенат';name.dispatchEvent(new p.w.Event('input'));
  const create=p.doc.getElementById('dmCreateGroup');assert.equal(create.disabled,false);create.click();await tick();assert.match(p.doc.getElementById('dmStatus').textContent,/Нет связи/);assert.equal(name.value,'Наш Сенат');
  fail=false;create.click();await tick();await tick();assert.equal(created[0].requestId,created[1].requestId);assert.deepEqual(Array.from(created[0].members),['one','two']);
  assert.equal(p.doc.querySelector('.dm-compose').hidden,false);assert.equal(p.doc.getElementById('dmBlock').hidden,true);assert.equal(p.doc.getElementById('dmInvite').hidden,false);assert.match(p.doc.getElementById('dmMessages').textContent,/Бейл <img/);assert.equal(p.doc.querySelector('#dmMessages img'),null);
  p.doc.getElementById('dmText').value='Сообщение всем участникам';p.doc.querySelector('.dm-compose').dispatchEvent(new p.w.Event('submit',{cancelable:true}));await tick();assert.equal(sendPacket.thread,'group-one');
  p.doc.getElementById('dmInvite').click();await find();assert.equal(p.doc.querySelectorAll('#dmPeopleResults button').length,1);p.doc.querySelector('#dmPeopleResults button').click();p.doc.getElementById('dmCreateGroup').click();await tick();await tick();assert.deepEqual(Array.from(added[0].members),['three']);
  p.doc.getElementById('dmLeave').click();await tick();assert.equal(p.doc.querySelector('.dm-compose').hidden,true);assert.equal(p.doc.getElementById('dmMessages').children.length,0);
 }finally{p.close();}
});

test('Messenger UI: delayed search results cannot repopulate a logged-out or newer search',async()=>{
 const pending=new Map();const p=await setup({async dm(action,data){if(action==='inbox')return {threads:[]};if(action==='search')return new Promise(r=>pending.set(data.query,r));}});
 try{
  p.doc.getElementById('createChatBtn').click();const input=p.doc.getElementById('dmPeopleQuery'),form=p.doc.querySelector('.dm-search-form');
  input.value='Ре';form.dispatchEvent(new p.w.Event('submit',{cancelable:true}));input.value='Ба';form.dispatchEvent(new p.w.Event('submit',{cancelable:true}));
  pending.get('Ба')({people:[{id:'b',username:'База'}]});await tick();pending.get('Ре')({people:[{id:'r',username:'Рекс'}]});await tick();assert.match(p.doc.getElementById('dmPeopleResults').textContent,/База/);assert.ok(!p.doc.getElementById('dmPeopleResults').textContent.includes('Рекс'));
  input.value='Па';form.dispatchEvent(new p.w.Event('submit',{cancelable:true}));p.setUser(null);p.ui.update();pending.get('Па')({people:[{id:'p',username:'Падме'}]});await tick();assert.equal(p.doc.getElementById('dmPeopleResults').children.length,0);assert.equal(input.value,'');
 }finally{p.close();}
});
