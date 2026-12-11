const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');const {JSDOM}=require('jsdom');
const ids=Array.from({length:6},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`),roles=['owner','deputy','editor','moderator','member','member'];
const requestId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',payload={title:'Новость участника',lead:'Вступление',sectionId:'society',paragraphs:['Текст <img src=x onerror=alert(1)> & детали.']};
async function setup(){
 const db=new PGlite();await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(let i=0;i<ids.length;i++){await db.query('insert into auth.users values($1)',[ids[i]]);await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,$3)',[ids[i],i===0?'Dofri Sanders':'Участник '+i,i===0]);}
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));for(let i=1;i<ids.length;i++)await db.query('update public.voc_profiles set access_role=$1,is_admin=$2 where id=$3',[roles[i],i===1,ids[i]]);
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(require('../state.json'))]);await db.exec(fs.readFileSync('cloud/post-suggestions.sql','utf8'));await db.exec(fs.readFileSync('cloud/editorial-workflow.sql','utf8'));return db;
}
async function call(db,index,action,data={}){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[index===null?'':ids[index]]);await db.exec('set role '+(index===null?'anon':'authenticated'));
 try{return (await db.query('select public.'+(['list','get','withdraw','delete'].includes(action)?'voc_suggestion_lifecycle':'voc_post_suggestions')+'($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}
}
test('Suggestions SQL: authenticated private queue, idempotent submit, own list only, staff list, limits, no public write',async()=>{
 const db=await setup();try{
  const before=(await db.query('select state,state_revision from public.voc_room')).rows[0];
  await assert.rejects(call(db,null,'list'),/permission denied/);
  const first=await call(db,4,'submit',{id:requestId,payload});assert.equal(first.status,'pending');assert.equal(first.author_id,ids[4]);
  assert.equal((await call(db,4,'submit',{id:requestId,payload})).id,first.id);assert.equal((await call(db,4,'list')).items.length,1);
  assert.equal((await call(db,5,'list')).items.length,0);await assert.rejects(call(db,5,'get',{id:requestId}),/SUGGESTION_NOT_FOUND/);
  await assert.rejects(call(db,4,'list',{scope:'all'}),/SUGGESTION_REVIEW_REQUIRED/);
  assert.equal((await call(db,3,'list',{scope:'all'})).items.length,1);
  await db.exec('set role authenticated');await assert.rejects(db.query('select * from voc_private.post_suggestions'),/permission denied/);await db.exec('reset role');
  await assert.rejects(call(db,4,'submit',{id:ids[0],payload}),/SUGGESTION_COOLDOWN/);
  await assert.rejects(call(db,4,'submit',{id:requestId,payload:{...payload,title:'Изменение'}}),/SUGGESTION_CONFLICT/);
  assert.deepEqual((await db.query('select state,state_revision from public.voc_room')).rows[0],before);
  await db.exec(fs.readFileSync('cloud/post-suggestions.sql','utf8'));assert.equal((await call(db,4,'list')).items.length,1,'reinstall preserves submissions');
 }finally{await db.close();}
});
test('Suggestions SQL: moderator checks but cannot publish, editor atomic publish escapes text, stale review conflicts, replay publishes once',async()=>{
 const db=await setup();try{
  const first=await call(db,4,'submit',{id:requestId,payload});
  await assert.rejects(call(db,4,'ready',{id:first.id,revision:1}),/SUGGESTION_REVIEW_REQUIRED/);
  const ready=await call(db,3,'ready',{id:first.id,revision:1,comment:'Передаю редактору'});assert.equal(ready.status,'ready');
  await assert.rejects(call(db,3,'publish',{id:first.id,revision:ready.revision,payload}),/EDITOR_REQUIRED/);
  await assert.rejects(call(db,2,'save',{id:first.id,revision:1,payload}),/SUGGESTION_CONFLICT/);
  await db.query("update public.voc_room set state=jsonb_set(state,'{siteTitle}', '\"Сохранённая настройка\"'::jsonb)");
  const result=await call(db,2,'publish',{id:first.id,revision:ready.revision,payload:{...payload,title:'Проверенный заголовок'}});assert.equal(result.status,'published');assert.equal(result.post_id,'suggested-'+first.id);
  const repeat=await call(db,1,'publish',{id:first.id,revision:ready.revision,payload});assert.equal(repeat.post_id,result.post_id);
  const state=(await db.query('select state from public.voc_room')).rows[0].state,article=state.articles[result.post_id];assert.equal(state.siteTitle,'Сохранённая настройка');assert.equal(article.title,'Проверенный заголовок');assert.match(article.paragraphs[0],/&lt;img/);assert.ok(!article.paragraphs[0].includes('<img'));assert.equal(article.suggestionAuthorId,undefined);assert.equal(article.author,'Редакция Голоса Корусанта');assert.equal(state.postOrder.filter(id=>id===result.post_id).length,1);
  assert.equal((await call(db,4,'get',{id:first.id})).post_id,result.post_id);
  assert.equal((await db.query("select count(*)::int n from voc_private.post_suggestion_audit where action='publish'")).rows[0].n,1);
 }finally{await db.close();}
});
test('Suggestions SQL: validation, rejection reason, revoked access, bans, section removal and rate limits',async()=>{
 const db=await setup();try{
  for(const change of [{title:'x'},{paragraphs:[]},{paragraphs:['x'.repeat(2501)]},{sectionId:'main'},{sectionId:'missing'}])await assert.rejects(call(db,4,'submit',{id:requestId,payload:{...payload,...change}}),/SUGGESTION_/);
  let first=await call(db,4,'submit',{id:requestId,payload});await assert.rejects(call(db,3,'reject',{id:first.id,revision:1}),/SUGGESTION_REASON_REQUIRED/);
  first=await call(db,3,'reject',{id:first.id,revision:1,comment:'Нужно уточнить эпоху'});assert.equal(first.status,'rejected');assert.equal((await call(db,4,'get',{id:first.id})).comment,'Нужно уточнить эпоху');
  await assert.rejects(call(db,2,'publish',{id:first.id,revision:first.revision,payload}),/SUGGESTION_FINAL/);
  await db.query("update public.voc_profiles set access_role='member' where id=$1",[ids[2]]);await assert.rejects(call(db,2,'ready',{id:first.id,revision:first.revision}),/SUGGESTION_NOT_FOUND/);
  await db.query("update public.voc_room set state=jsonb_set(state,'{bannedUsers}',$1::jsonb)",[JSON.stringify({['acc:'+ids[4]]:{name:'ban'}})]);await assert.rejects(call(db,4,'list'),/BANNED/);
 }finally{await db.close();}
});

const flush=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate);};
async function page(role='member',options={}){
 const dom=new JSDOM(fs.readFileSync('suggest.html','utf8'),{url:'https://site.test/suggest.html',runScripts:'outside-only'}),w=dom.window;let hooks,fail=options.fail||'',currentUser=role?{key:ids[4],username:'Автор',accessRole:role}:null,items=options.items||[],busyGate=null;const calls=[];
 w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};w.VocAccess=require('../vendor/access-model');w.VocPortal=require('../vendor/portal-model');w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>options.confirm!==false;
 w.VocCloudSync=(_config,h)=>(hooks=h,{async start(){h.snapshot({state:require('../state.json')});h.user(currentUser);},async sync(){},async publications(action,data){calls.push({action:'schedule-'+action,data});return {id:data.requestId,status:'pending',publish_at:data.publishAt};},async suggestions(action,data){
  calls.push({action,data});if(fail==='missing')throw Error('Предложения постов ещё не подключены. Владельцу нужно установить SQL post-suggestions.sql.');
  if(action==='version')return {version:2};
  if(action==='list')return {items:items.filter(i=>i.status!=='deleted'&&(!data.status||i.status===data.status))};
  if(action==='get')return items.find(i=>i.id===data.id);
  if(action==='draft_save'){
   const old=items.find(i=>i.id===data.id);const item={...old,id:data.id,payload:{},draft:data.draft,byline_mode:data.byline_mode,status:'draft',author_id:ids[4],author_name:'Автор',revision:(old?.revision||0)+1,created_at:new Date().toISOString()};items=items.filter(i=>i.id!==data.id);items.push(item);return item;
  }
  if(action==='draft_delete'){items=items.filter(i=>i.id!==data.id);return {ok:true};}
  if(action==='submit'){
   if(fail==='revoke'){hooks.user(null);return {id:data.id,status:'pending'};}
   if(fail==='network'){if(!items.some(i=>i.id===data.id))items.push({id:data.id,payload:data.payload,status:'pending',author_name:'Автор',revision:1,created_at:new Date().toISOString()});throw Error('Потеряно подтверждение');}
   const item=items.find(i=>i.id===data.id)||{id:data.id,payload:data.payload,status:'pending',author_name:'Автор',revision:1,created_at:new Date().toISOString()};if(!items.includes(item))items.push(item);return item;
  }
  if(fail==='conflict')throw Error('Предложение уже изменилось. Обновите список; введённый текст оставлен в форме.');
  const i=items.find(i=>i.id===data.id),next={...i,payload:data.payload||i.payload,revision:i.revision+1,status:action==='delete'?'deleted':action==='withdraw'?'withdrawn':action==='publish'?'published':action==='reject'?'rejected':action==='ready'?'ready':action==='return'?'returned':action==='resubmit'?'pending':i.status,comment:data.comment||'',post_id:action==='publish'?'suggested-'+i.id:null};items=items.map(item=>item.id===next.id?next:item);return next;
 }});
 for(const file of ['vendor/reader-model.js','vendor/editor-tools.js','vendor/link-picker.js'])w.eval(fs.readFileSync(file,'utf8'));
 w.eval(fs.readFileSync('vendor/publication-time.js','utf8'));
 w.eval(fs.readFileSync('suggest-page.js','utf8'));await flush();
 return {w,d:w.document,calls,items:()=>items,hooks:()=>hooks,fail:v=>{fail=v;},close:()=>w.close(),fill(){w.document.getElementById('suggestTitle').value=payload.title;w.document.getElementById('suggestBody').value=payload.paragraphs.join('\n\n');w.document.getElementById('suggestSection').value='society';},submit(){w.document.getElementById('suggestForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));}};
}
test('Suggestions UI: top-right entry, guest login, private submit, loss retry keeps UUID and no duplicate, safe display',async()=>{
 const html=fs.readFileSync('index.html','utf8');assert.match(html,/<div class="voc-header-left">\s*<a href="suggest.html" id="suggestPostBtn"/);
 const guest=await page(null);try{assert.equal(guest.d.getElementById('suggestLocked').hidden,false);assert.equal(guest.d.getElementById('suggestWorkspace').hidden,true);assert.equal(guest.calls.length,0);}finally{guest.close();}
 const f=await page('member',{fail:'network'});try{
  f.fill();f.submit();f.submit();await flush();assert.equal(f.calls.filter(c=>c.action==='submit').length,1);assert.ok(f.d.getElementById('suggestBody').value);assert.equal(f.items().length,1);
  const id=f.calls.find(c=>c.action==='submit').data.id;f.fail('');f.submit();await flush();assert.equal(f.calls.filter(c=>c.action==='submit')[1].data.id,id);assert.equal(f.items().length,1);assert.equal(f.d.getElementById('suggestBody').value,'');
  assert.equal(f.d.getElementById('suggestReviewTab').hidden,true);assert.match(f.d.getElementById('suggestStatus').textContent,/принято на проверку/);assert.ok(!f.calls.some(c=>c.action==='publish'));
 }finally{f.close();}
});
test('Suggestions UI: moderator cannot edit/publish; editor confirms, conflicts preserve text; access loss clears private state',async()=>{
 const item={id:requestId,payload,status:'pending',author_name:'<script>Автор</script>',revision:1,created_at:new Date().toISOString()};
 const mod=await page('moderator',{items:[item]});try{
  mod.d.getElementById('suggestReviewTab').click();await flush();mod.d.querySelector('.suggest-item').click();await flush();
  assert.equal(mod.d.getElementById('reviewPublish').hidden,true);assert.equal(mod.d.getElementById('reviewTitle').readOnly,true);assert.equal(mod.d.querySelector('#suggestList script'),null);
  mod.d.getElementById('reviewReady').click();await flush();assert.equal(mod.items()[0].status,'ready');assert.ok(!mod.calls.some(c=>c.action==='publish'));
 }finally{mod.close();}
 const edit=await page('editor',{items:[item],fail:'conflict'});try{
  edit.d.querySelector('.suggest-item').click();await flush();edit.d.getElementById('reviewTitle').value='Правки редактора';edit.d.getElementById('reviewPublish').click();await flush();assert.equal(edit.d.getElementById('reviewTitle').value,'Правки редактора');assert.match(edit.d.getElementById('suggestStatus').textContent,/уже изменилось/);
  edit.fail('');edit.d.getElementById('reviewPublish').click();await flush();assert.equal(edit.items()[0].status,'published');assert.equal(edit.d.getElementById('reviewPostLink').hidden,false);
  edit.hooks().user({key:ids[5],username:'Другой',accessRole:'member'});assert.equal(edit.d.getElementById('suggestDetail').hidden,true);assert.equal(edit.d.getElementById('reviewTitle').value,'');assert.equal(edit.d.getElementById('suggestReviewTab').hidden,true);
 }finally{edit.close();}
 const cancel=await page('editor',{items:[item],confirm:false});try{cancel.d.querySelector('.suggest-item').click();await flush();cancel.d.getElementById('reviewPublish').click();await flush();assert.ok(!cancel.calls.some(c=>c.action==='publish'));}finally{cancel.close();}
});
test('Suggestions UI: missing SQL preserves draft and gives installation message; revoked submit does not show another user data',async()=>{
 const f=await page('member',{fail:'missing'});try{f.fill();f.submit();await flush();assert.match(f.d.getElementById('suggestStatus').textContent,/post-suggestions.sql/);assert.ok(f.d.getElementById('suggestBody').value);}finally{f.close();}
 const revoked=await page('member',{fail:'revoke'});try{revoked.fill();revoked.submit();await flush();assert.equal(revoked.d.getElementById('suggestWorkspace').hidden,true);assert.equal(revoked.d.getElementById('suggestBody').value,'');}finally{revoked.close();}
});

test('Suggestions SQL: pending/daily caps survive cooldowns and cannot be bypassed with another request UUID',async()=>{
 const db=await setup();try{
  const created=[];
  for(let i=0;i<3;i++){
   const item=await call(db,4,'submit',{id:ids[i],payload});created.push(item);
   await db.exec("update voc_private.post_suggestions set created_at=now()-interval '31 seconds',submitted_at=now()-interval '31 seconds',last_submitted_at=now()-interval '31 seconds'");
  }
  await assert.rejects(call(db,4,'submit',{id:ids[3],payload}),/SUGGESTION_LIMIT/);
  for(const item of created)await call(db,3,'reject',{id:item.id,revision:item.revision,comment:'Проверено'});
  for(let i=3;i<5;i++){
   const item=await call(db,4,'submit',{id:ids[i],payload});await call(db,3,'reject',{id:item.id,revision:item.revision,comment:'Проверено'});await db.exec("update voc_private.post_suggestions set created_at=now()-interval '31 seconds',submitted_at=now()-interval '31 seconds',last_submitted_at=now()-interval '31 seconds'");
  }
  await assert.rejects(call(db,4,'submit',{id:ids[5],payload}),/SUGGESTION_LIMIT/);
 }finally{await db.close();}
});

test('Suggestions transport: authenticated RPC, missing-install message, no public state packets and no stale account result',async()=>{
 const createCloud=require('../vendor/cloud-sync'),calls=[];let missing=false,release,hold=false;const data=new Map();const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{snapshot(){},user(){},status(){}},{storage,now:()=>0,fetch:async(url,options)=>{
  const b=JSON.parse(options.body||'{}');calls.push({url,options,b});let result;
  if(url.includes('/auth/v1/token'))result={access_token:'session-token',expires_at:9999999999,user:{id:ids[4]}};
  else if(url.endsWith('voc_me'))result={key:ids[4],username:'Автор',accessRole:'member'};
  else if(url.endsWith('voc_snapshot'))result={cloudRevision:1,stateRevision:1,state:require('../state.json')};
  else if(url.endsWith('voc_suggestion_lifecycle')||url.endsWith('voc_post_suggestions')||url.endsWith('voc_editorial')||url.endsWith('voc_notification_delete')){
   assert.equal(options.headers.Authorization,'Bearer session-token');
   if(missing)return {ok:false,status:404,json:async()=>({code:'PGRST202',message:'Could not find function public.'+(url.endsWith('voc_suggestion_lifecycle')?'voc_suggestion_lifecycle':url.endsWith('voc_notification_delete')?'voc_notification_delete':url.endsWith('voc_editorial')?'voc_editorial':'voc_post_suggestions')})};
   if(hold)await new Promise(resolve=>{release=resolve;});result={id:requestId,status:'pending'};
  }else if(url.includes('/auth/v1/logout'))return {ok:true,status:204};else throw Error('Unexpected endpoint '+url);
  return {ok:true,json:async()=>result};
 }});
 await api.auth({email:'reader@example.test',password:'example'});
 await api.suggestions('submit',{id:requestId,payload});assert.ok(!calls.some(c=>c.url.endsWith('voc_apply')));
 await api.editorial('notification_delete',{id:requestId});assert.deepEqual(calls.find(c=>c.url.endsWith('voc_notification_delete')).b,{p_id:requestId,p_all:false});
 await api.editorial('notifications',{preview:true});assert.ok(calls.some(c=>c.url.endsWith('voc_editorial')));
 missing=true;await assert.rejects(api.suggestions('withdraw',{id:requestId,revision:1}),/suggestion-lifecycle.sql/);await assert.rejects(api.editorial('dashboard'),/editorial-workflow.sql/);await assert.rejects(api.editorial('notification_delete',{all:true}),/notification-delete.sql/);missing=false;
 hold=true;const pending=api.editorial('notifications');await flush();await api.logout();release();await assert.rejects(pending,/Аккаунт изменился/);
});

test('Suggestions page assets follow one build and setup is additive with no AI, cron or role changes',()=>{
 const build=JSON.parse(fs.readFileSync('build.json')).build,html=fs.readFileSync('suggest.html','utf8');assert.ok(html.includes('data-build="'+build+'"'));assert.ok(fs.readFileSync('suggest-page.js','utf8').includes("const build='"+build+"'"));
 for(const m of html.matchAll(/(?:src|href)="([^"?]+\.(?:css|js))\?v=([^"]+)"/g))assert.equal(m[2],build);
 const sql=fs.readFileSync('cloud/post-suggestions.sql','utf8');assert.ok(!/update public.voc_profiles|alter table public.voc_room|cron\.|ai_items|scheduler_token/i.test(sql.replace(/^--.*$/gm,'')));assert.match(sql,/grant execute on function public.voc_post_suggestions\(text,jsonb\) to authenticated/);
});

async function editorial(db,index,action,data={}){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[index===null?'':ids[index]]);await db.exec('set role '+(index===null?'anon':'authenticated'));
 try{return (await db.query('select public.voc_editorial($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}
}
test('Workflow SQL: cloud drafts are strictly personal, autosave is versioned/idempotent and draft submission notifies exactly once',async()=>{
 const db=await setup();try{
  const d={title:'Неоконченный текст',body:'Первый абзац',lead:'',sectionId:'society'};
  const first=await call(db,4,'draft_save',{id:requestId,draft:d});assert.equal(first.status,'draft');
  assert.equal((await editorial(db,4,'notifications')).unread,0);assert.equal((await call(db,3,'list',{scope:'all'})).items.length,0);await assert.rejects(call(db,0,'get',{id:requestId}),/SUGGESTION_NOT_FOUND/);
  const again=await call(db,4,'draft_save',{id:requestId,revision:1,draft:d});assert.equal(again.revision,1);
  const next=await call(db,4,'draft_save',{id:requestId,revision:1,draft:{...d,body:'Второй абзац'}});assert.equal(next.revision,2);
  await assert.rejects(call(db,4,'draft_save',{id:requestId,revision:1,draft:d}),/SUGGESTION_CONFLICT/);
  await assert.rejects(call(db,4,'submit',{id:requestId,revision:1,payload}),/SUGGESTION_CONFLICT/);
  const sent=await call(db,4,'submit',{id:requestId,revision:2,payload});assert.equal(sent.status,'pending');assert.equal(sent.draft,null);
  await call(db,4,'submit',{id:requestId,payload});
  const notices=await editorial(db,4,'notifications',{preview:true});assert.equal(notices.unread,1);assert.equal(notices.items[0].kind,'submitted');assert.equal((await editorial(db,3,'notifications')).unread,1);
  assert.equal((await editorial(db,5,'notifications')).unread,0);
  await editorial(db,5,'notification_read',{id:notices.items[0].id});assert.equal((await editorial(db,4,'notifications')).unread,1);
  await editorial(db,4,'notification_read',{id:notices.items[0].id});assert.equal((await editorial(db,4,'notifications')).unread,0);
  const before=(await db.query('select state from public.voc_room')).rows[0].state;assert.ok(!JSON.stringify(before).includes('Неоконченный текст'));
  await db.exec(fs.readFileSync('cloud/editorial-workflow.sql','utf8'));assert.equal((await call(db,4,'get',{id:requestId})).status,'pending');
 }finally{await db.close();}
});
test('Workflow SQL: return/resubmit uses one proposal, required notes and version guards; revoked staff cannot read notifications',async()=>{
 const db=await setup();try{
  const item=await call(db,4,'submit',{id:requestId,payload});await assert.rejects(call(db,3,'return',{id:item.id,revision:1}),/SUGGESTION_REASON_REQUIRED/);
  const returned=await call(db,3,'return',{id:item.id,revision:1,comment:'Уточните эпоху'});assert.equal(returned.status,'returned');
  await assert.rejects(call(db,2,'publish',{id:item.id,revision:returned.revision,payload}),/SUGGESTION_FINAL/);
  await db.exec("update voc_private.post_suggestions set last_submitted_at=now()-interval '31 seconds'");
  const sent=await call(db,4,'resubmit',{id:item.id,revision:returned.revision,requestId:ids[0],payload});assert.equal(sent.id,item.id);assert.equal(sent.status,'pending');
  const retry=await call(db,4,'resubmit',{id:item.id,revision:returned.revision,requestId:ids[0],payload});assert.equal(retry.revision,sent.revision);
  assert.equal((await call(db,4,'list')).items.length,1);assert.equal((await editorial(db,4,'notifications')).unread,3);assert.equal((await editorial(db,4,'notifications',{preview:true})).items.find(n=>n.kind==='returned').comment,'Уточните эпоху');
  await db.query("update public.voc_profiles set access_role='member' where id=$1",[ids[3]]);const hidden=await editorial(db,3,'notifications',{preview:true});assert.equal(hidden.unread,0);assert.equal(hidden.items.length,0);
 }finally{await db.close();}
});
test('Workflow SQL: attribution is author-controlled; newsroom/private AI and announcements obey RBAC without overwriting posts',async()=>{
 const db=await setup();try{
  await assert.rejects(editorial(db,4,'dashboard'),/EDITORIAL_REQUIRED/);await assert.rejects(editorial(db,3,'announcement_save',{}),/EDITOR_REQUIRED/);
  const first=await call(db,4,'submit',{id:requestId,payload,byline_mode:'editorial'});
  const pub=await call(db,2,'publish',{id:first.id,revision:1,payload,byline_mode:'named'});const state=(await db.query('select state from public.voc_room')).rows[0].state;assert.equal(state.articles[pub.post_id].bylineMode,'editorial');assert.ok(!('suggestionAuthorId' in state.articles[pub.post_id]));
  const named=await call(db,5,'submit',{id:ids[0],payload,byline_mode:'named'});await call(db,2,'publish',{id:named.id,revision:1,payload,byline_mode:'editorial'});
  const article=(await db.query('select state from public.voc_room')).rows[0].state.articles['suggested-'+named.id];assert.equal(article.suggestionAuthorId,ids[5]);assert.equal(article.bylineMode,'named');
  const before=(await db.query('select state from public.voc_room')).rows[0].state.articles;
  const a=await editorial(db,2,'announcement_save',{requestId:ids[1],revision:0,title:'Набор в редакцию',text:'Ждём корреспондентов',expiresAt:Date.now()+3600000});assert.equal(a.revision,1);
  assert.equal((await editorial(db,2,'announcement_save',{requestId:ids[1],revision:0})).revision,1,'lost response replay');
  await assert.rejects(editorial(db,1,'announcement_clear',{requestId:ids[2],revision:0}),/ANNOUNCEMENT_CONFLICT/);
  await editorial(db,1,'announcement_clear',{requestId:ids[2],revision:1});assert.deepEqual((await db.query('select state from public.voc_room')).rows[0].state.articles,before);
  assert.equal((await editorial(db,3,'dashboard')).aiAvailable,false);
  await db.exec("create table voc_private.ai_config(enabled boolean,auto_publish boolean,last_error text,used int,daily_limit int,id int,secret text);insert into voc_private.ai_config values(true,true,'AI_PROVIDER_TIMEOUT',2,20,1,'NEVER_EXPOSE');create table voc_private.ai_items(id uuid,kind text,status text,target_date date,body jsonb,notes text,updated_at timestamptz,owner_id uuid);");
  await db.query("insert into voc_private.ai_items values($1,'assistant','draft',null,'{\"title\":\"Чужой личный черновик\"}','notes',now(),$2)",[ids[0],ids[1]]);
  assert.equal((await editorial(db,2,'dashboard')).ai.length,0);assert.equal((await editorial(db,0,'dashboard')).ai.length,1);assert.equal((await editorial(db,3,'dashboard')).ai.length,0);assert.ok(!JSON.stringify(await editorial(db,0,'dashboard')).includes('NEVER_EXPOSE'));
 }finally{await db.close();}
});

test('Workflow UI: draft save/reopen/delete uses private RPC; default editorial and named choice are explicit',async()=>{
 const f=await page('member');try{
  assert.equal(f.d.getElementById('suggestByline').value,'editorial');f.fill();f.d.getElementById('suggestByline').value='named';f.d.getElementById('suggestSaveDraft').click();await flush();
  const saved=f.calls.find(c=>c.action==='draft_save');assert.equal(saved.data.byline_mode,'named');assert.equal(f.items()[0].status,'draft');assert.ok(!f.calls.some(c=>c.action==='submit'));assert.match(f.d.getElementById('suggestDraftStatus').textContent,/сохранён в аккаунте/);
  f.d.getElementById('suggestNewDraft').click();await flush();assert.equal(f.d.getElementById('suggestBody').value,'');
  f.d.querySelector('.suggest-item').click();await flush();assert.equal(f.d.getElementById('suggestBody').value,payload.paragraphs[0]);assert.equal(f.d.getElementById('suggestByline').value,'named');assert.equal(f.d.getElementById('suggestDetail').hidden,true);
  f.d.getElementById('suggestDeleteDraft').click();await flush();assert.equal(f.items().length,0);assert.equal(f.d.getElementById('suggestBody').value,'');
 }finally{f.close();}
});
test('Workflow UI: returned author can edit and resubmit same proposal and signature; reviewers cannot override byline',async()=>{
 const item={id:requestId,payload,status:'returned',author_id:ids[4],author_name:'Автор',byline_mode:'editorial',revision:2,comment:'Уточните дату',created_at:new Date().toISOString()};
 const f=await page('member',{items:[item]});try{
  f.d.querySelector('.suggest-item').click();await flush();assert.equal(f.d.getElementById('reviewTitle').readOnly,false);assert.equal(f.d.getElementById('reviewByline').disabled,false);assert.equal(f.d.getElementById('reviewComment').readOnly,true);assert.equal(f.d.getElementById('reviewPublish').hidden,true);
  f.d.getElementById('reviewTitle').value='Уточнённая новость';f.d.getElementById('reviewByline').value='named';f.d.getElementById('reviewResubmit').click();await flush();
  const sent=f.calls.find(c=>c.action==='resubmit');assert.equal(sent.data.id,item.id);assert.equal(sent.data.revision,2);assert.equal(sent.data.byline_mode,'named');assert.ok(sent.data.requestId);assert.equal(f.items().length,1);assert.ok(!f.calls.some(c=>c.action==='submit'));
 }finally{f.close();}
 const reviewer=await page('editor',{items:[{...item,status:'pending'}]});try{reviewer.d.querySelector('.suggest-item').click();await flush();assert.equal(reviewer.d.getElementById('reviewByline').disabled,true);assert.equal(reviewer.d.getElementById('reviewReturn').hidden,false);}finally{reviewer.close();}
});

test('Workflow upgrade preserves installed real AI queue/config/leases and reads its existing schema without secrets',async()=>{
 const db=await setup();try{
  await db.exec('create role service_role');await db.exec(fs.readFileSync('cloud/ai-editor.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
  await db.query("insert into voc_private.ai_items(kind,target_date,body,notes) values('rp',(now() at time zone 'Europe/Moscow')::date,'{\"title\":\"Существующий выпуск\"}','Без изменений')");
  const beforeAI=(await db.query('select * from voc_private.ai_items order by id')).rows,beforeConfig=(await db.query('select * from voc_private.ai_config')).rows;
  await db.exec(fs.readFileSync('cloud/editorial-workflow.sql','utf8'));
  assert.deepEqual((await db.query('select * from voc_private.ai_items order by id')).rows,beforeAI);assert.deepEqual((await db.query('select * from voc_private.ai_config')).rows,beforeConfig);
  const dash=await editorial(db,2,'dashboard');assert.equal(dash.ai[0].title,'Существующий выпуск');assert.equal(dash.aiConfig.dailyLimit,20);assert.ok(!JSON.stringify(dash).includes('scheduler_token'));assert.equal((await editorial(db,3,'dashboard')).ai.length,0);
 }finally{await db.close();}
});

test('Notification deletion SQL: private recipient-only, one/all, replay safe; leaves proposals/articles and others notifications untouched',async()=>{
 const db=await setup();try{
  await call(db,4,'submit',{id:requestId,payload});
  const query=async(index,id=null,all=false)=>{
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[index===null?'':ids[index]]);await db.exec('set role '+(index===null?'anon':'authenticated'));
   try{return (await db.query('select public.voc_notification_delete($1,$2) r',[id,all])).rows[0].r;}finally{await db.exec('reset role');}
  };
  await assert.rejects(query(null),/permission denied/);await assert.rejects(query(4),/EDITORIAL_INVALID/);
  const notices=await editorial(db,4,'notifications',{preview:true});const staffBefore=await editorial(db,3,'notifications',{preview:true});const before=(await db.query('select state from public.voc_room')).rows[0].state;
  assert.equal((await query(5,notices.items[0].id)).removed,0);assert.equal((await query(0,notices.items[0].id)).removed,0,'even owner cannot delete another recipients notice');
  assert.equal((await query(4,notices.items[0].id)).removed,1);assert.equal((await query(4,notices.items[0].id)).removed,0);assert.equal((await editorial(db,4,'notifications')).unread,0);assert.equal((await query(3,null,true)).removed,1);
  assert.equal((await call(db,4,'get',{id:requestId})).status,'pending');assert.deepEqual((await db.query('select state from public.voc_room')).rows[0].state,before);
  await db.exec(fs.readFileSync('cloud/notification-delete.sql','utf8'));assert.equal((await query(4,null,true)).removed,0);assert.equal(staffBefore.items.length,1);
 }finally{await db.close();}
});

test('Proposal lifecycle SQL: author withdraws own pending proposal; final status blocks staff publish and notifications/replays do not duplicate',async()=>{
 const db=await setup();try{
  const item=await call(db,4,'submit',{id:requestId,payload});await assert.rejects(call(db,5,'withdraw',{id:item.id,revision:1}),/SUGGESTION_NOT_FOUND/);await assert.rejects(call(db,3,'withdraw',{id:item.id,revision:1}),/SUGGESTION_NOT_FOUND/);
  const before=(await db.query('select state,state_revision from public.voc_room')).rows[0];const result=await call(db,4,'withdraw',{id:item.id,revision:1});assert.equal(result.status,'withdrawn');assert.equal(result.revision,2);
  assert.equal((await call(db,4,'list',{status:'withdrawn'})).items.length,1);assert.equal((await call(db,3,'list',{scope:'all',status:'withdrawn'})).items.length,1);
  const count=(await db.query("select count(*)::int n from voc_private.editorial_notifications where kind='withdrawn'")).rows[0].n;assert.equal(count,5);
  await call(db,4,'withdraw',{id:item.id,revision:1});assert.equal((await db.query("select count(*)::int n from voc_private.editorial_notifications where kind='withdrawn'")).rows[0].n,count);
  for(const action of ['publish','save','ready','reject','return'])await assert.rejects(call(db,2,action,{id:item.id,revision:2,payload,comment:'Комментарий'}),/SUGGESTION_FINAL/);
  assert.deepEqual((await db.query('select state,state_revision from public.voc_room')).rows[0],before);
 }finally{await db.close();}
});
test('Proposal lifecycle SQL: delete is author/staff-only, private drafts remain private; tombstones preserve rate limits, audit and published articles',async()=>{
 const db=await setup();try{
  const item=await call(db,4,'submit',{id:requestId,payload});await assert.rejects(call(db,5,'delete',{id:item.id,revision:1}),/SUGGESTION_NOT_FOUND/);await assert.rejects(call(db,3,'delete',{id:item.id,revision:0}),/SUGGESTION_CONFLICT/);
  const published=await call(db,2,'publish',{id:item.id,revision:1,payload});await assert.rejects(call(db,4,'withdraw',{id:item.id,revision:published.revision}),/SUGGESTION_FINAL/);
  const before=(await db.query('select state,state_revision from public.voc_room')).rows[0];
  await call(db,4,'delete',{id:item.id,revision:published.revision});await call(db,4,'delete',{id:item.id,revision:published.revision});
  assert.equal((await call(db,4,'list')).items.length,0);assert.equal((await call(db,3,'list',{scope:'all'})).items.length,0);await assert.rejects(call(db,4,'get',{id:item.id}),/SUGGESTION_NOT_FOUND/);assert.equal((await editorial(db,4,'notifications')).unread,0);
  assert.deepEqual((await db.query('select state,state_revision from public.voc_room')).rows[0],before);assert.ok(before.state.articles[published.post_id]);assert.equal((await db.query("select count(*)::int n from voc_private.post_suggestion_audit where action='delete'")).rows[0].n,1);
  await assert.rejects(call(db,4,'submit',{id:ids[0],payload}),/SUGGESTION_COOLDOWN/);
  const draft=await call(db,5,'draft_save',{id:ids[1],draft:{title:'Личный'}});await assert.rejects(call(db,0,'delete',{id:draft.id,revision:1}),/SUGGESTION_NOT_FOUND/);await call(db,5,'delete',{id:draft.id,revision:1});
  await db.exec(fs.readFileSync('cloud/suggestion-lifecycle.sql','utf8'));assert.equal((await call(db,4,'list')).items.length,0);
  await db.query("update public.voc_profiles set access_role='member' where id=$1",[ids[3]]);await assert.rejects(call(db,3,'delete',{id:item.id,revision:2}),/SUGGESTION_NOT_FOUND/);
 }finally{await db.close();}
});
test('Proposal lifecycle SQL: staff can remove submitted proposals; withdrawal loses race to newer revisions without overwriting and deleted submissions still consume daily quota',async()=>{
 const db=await setup();try{
  for(let i=0;i<5;i++){
   const item=await call(db,4,'submit',{id:ids[i],payload});
   if(i===0){const ready=await call(db,3,'ready',{id:item.id,revision:1});await assert.rejects(call(db,4,'withdraw',{id:item.id,revision:1}),/SUGGESTION_CONFLICT/);await call(db,3,'delete',{id:item.id,revision:ready.revision});}
   else await call(db,4,'delete',{id:item.id,revision:1});
   await db.exec("update voc_private.post_suggestions set last_submitted_at=now()-interval '31 seconds'");
  }
  await assert.rejects(call(db,4,'submit',{id:ids[5],payload}),/SUGGESTION_LIMIT/);assert.equal((await call(db,4,'list')).items.length,0);
 }finally{await db.close();}
});

test('Proposal lifecycle UI: own proposals have withdraw/delete, foreign ones only staff delete, confirmations and stale errors preserve form',async()=>{
 const item={id:requestId,payload,status:'pending',author_id:ids[4],author_name:'Автор',byline_mode:'editorial',revision:1,created_at:new Date().toISOString()};
 const f=await page('member',{items:[item],confirm:false});try{
  f.d.querySelector('.suggest-item').click();await flush();assert.equal(f.d.getElementById('reviewWithdraw').hidden,false);assert.equal(f.d.getElementById('reviewDelete').hidden,false);f.d.getElementById('reviewDelete').click();await flush();assert.ok(!f.calls.some(c=>c.action==='delete'));
 }finally{f.close();}
 const g=await page('editor',{items:[{...item,author_id:ids[5]}],fail:'conflict'});try{
  g.d.querySelector('.suggest-item').click();await flush();assert.equal(g.d.getElementById('reviewWithdraw').hidden,true);assert.equal(g.d.getElementById('reviewDelete').hidden,false);g.d.getElementById('reviewTitle').value='Сохранить правки';g.d.getElementById('reviewDelete').click();await flush();assert.equal(g.d.getElementById('reviewTitle').value,'Сохранить правки');assert.match(g.d.getElementById('suggestStatus').textContent,/уже изменилось/);
 }finally{g.close();}
});
test('Proposal lifecycle UI: successful withdrawal and deletion clear detail, refresh lists and retain the same request target',async()=>{
 const item={id:requestId,payload,status:'pending',author_id:ids[4],author_name:'Автор',revision:1,created_at:new Date().toISOString()};
 const f=await page('member',{items:[item]});try{
  f.d.querySelector('.suggest-item').click();await flush();f.d.getElementById('reviewWithdraw').click();await flush();assert.equal(f.items()[0].status,'withdrawn');assert.equal(f.d.getElementById('suggestDetail').hidden,true);assert.match(f.d.getElementById('suggestStatus').textContent,/отозвано/);
  f.d.querySelector('.suggest-item').click();await flush();assert.equal(f.d.getElementById('reviewWithdraw').hidden,true);f.d.getElementById('reviewDelete').click();await flush();assert.equal(f.d.querySelector('.suggest-item'),null);assert.equal(f.d.getElementById('suggestDetail').hidden,true);assert.equal(f.calls.find(c=>c.action==='delete').data.id,item.id);
 }finally{f.close();}
});

test('Suggestions UI: editor saves latest review text before scheduling, without public publication',async()=>{
 const item={id:requestId,payload,status:'pending',author_name:'Автор',revision:1,created_at:new Date().toISOString()};const f=await page('editor',{items:[item]});try{
 f.d.querySelector('.suggest-item').click();await flush();f.d.getElementById('reviewTitle').value='Запланированные правки';f.d.getElementById('reviewPublishAt').value=new Date(Math.floor((Date.now()+86400000)/1000)*1000+10800000).toISOString().slice(0,19);f.d.getElementById('reviewPublish').click();await flush();
 const save=f.calls.find(c=>c.action==='save'),queued=f.calls.find(c=>c.action==='schedule-schedule');assert.equal(save.data.payload.title,'Запланированные правки');assert.equal(queued.data.kind,'suggestion');assert.equal(queued.data.sourceRevision,2);assert.ok(!f.calls.some(c=>c.action==='publish'));assert.match(f.d.getElementById('suggestStatus').textContent,/Запланировано/);
 }finally{f.close();}
});
test('Post links: proposal drafts, submissions and moderator edits keep cleaned links; published article gets them',async()=>{
 const db=await setup();try{
  const sql=fs.readFileSync('cloud/post-links-upgrade.sql','utf8');await db.exec(sql);await db.exec(sql);
  const posts=Object.keys((await db.query('select state from public.voc_room')).rows[0].state.articles);const [a,b]=posts;
  const d={title:'Черновик',body:'Абзац',lead:'',sectionId:'society'};
  const first=await call(db,4,'draft_save',{id:requestId,draft:{...d,relatedPosts:[a,'missing',a]}});
  assert.deepEqual(first.draft.relatedPosts,[a]);
  assert.deepEqual((await call(db,4,'get',{id:requestId})).draft.relatedPosts,[a]);
  const same=await call(db,4,'draft_save',{id:requestId,revision:first.revision,draft:{...d,relatedPosts:[a]}});assert.deepEqual(same.draft.relatedPosts,[a]);
  const cleared=await call(db,4,'draft_save',{id:requestId,revision:same.revision,draft:d});assert.equal(cleared.draft.relatedPosts,undefined);
  await assert.rejects(call(db,4,'draft_save',{id:requestId,revision:cleared.revision,draft:{...d,relatedPosts:'x'}}),/SUGGESTION_INVALID/);
  await assert.rejects(call(db,4,'submit',{id:requestId,revision:cleared.revision,payload:{...payload,relatedPosts:{a:1}}}),/SUGGESTION_INVALID/);
  const sent=await call(db,4,'submit',{id:requestId,revision:cleared.revision,payload:{...payload,relatedPosts:[b,'gone']}});
  assert.deepEqual(sent.payload.relatedPosts,[b]);
  const pub=await call(db,2,'publish',{id:requestId,revision:sent.revision,payload:{...payload,relatedPosts:[a,b]}});
  const article=(await db.query('select state from public.voc_room')).rows[0].state.articles[pub.post_id];
  assert.deepEqual(article.relatedPosts,[a,b]);assert.equal(article.suggestionId,requestId);
 }finally{await db.close();}
});

test('Suggest page: author links go into draft and submission; moderator sees and edits them; read-only when not editable',async()=>{
 const state=require('../state.json'),[a,b]=Object.keys(state.articles);
 const f=await page('member');try{
  f.fill();const field=f.d.querySelector('#suggestForm .link-picker-field');assert.ok(field);
  field.querySelector('[data-link-picker]').click();f.d.querySelector(`.link-picker [data-post="${a}"]`).click();[...f.d.querySelectorAll('.link-picker button')].find(x=>x.textContent==='Готово').click();
  f.d.getElementById('suggestSaveDraft').click();await flush();
  assert.deepEqual(f.calls.find(c=>c.action==='draft_save').data.draft.relatedPosts,[a]);
  f.submit();await flush();assert.deepEqual(f.calls.find(c=>c.action==='submit').data.payload.relatedPosts,[a]);
  assert.match(field.textContent,/Связать с публикациями$/,'form reset after submission');
 }finally{f.close();}
 const item={id:requestId,payload:{...payload,relatedPosts:[b]},status:'pending',author_id:ids[3],author_name:'Автор',revision:1,created_at:new Date().toISOString()};
 const mod=await page('moderator',{items:[item]});try{
  mod.d.getElementById('suggestReviewTab').click();await flush();mod.d.querySelector('.suggest-item').click();await flush();
  const field=mod.d.querySelector('#suggestDetail .link-picker-field');assert.match(field.textContent,new RegExp(state.articles[b].title.slice(0,10)));
  assert.equal(field.querySelector('[data-link-picker]').hidden,true,'moderator cannot change publication text or links');
 }finally{mod.close();}
 const ed=await page('editor',{items:[item]});try{
  ed.d.querySelector('.suggest-item').click();await flush();const field=ed.d.querySelector('#suggestDetail .link-picker-field');
  assert.equal(field.querySelector('[data-link-picker]').hidden,false);
  field.querySelector('[data-link-picker]').click();ed.d.querySelector(`.link-picker [data-post="${a}"]`).click();[...ed.d.querySelectorAll('.link-picker button')].find(x=>x.textContent==='Готово').click();
  ed.d.getElementById('reviewPublish').click();await flush();
  assert.deepEqual([...ed.calls.find(c=>c.action==='publish').data.payload.relatedPosts].sort(),[a,b].sort());
 }finally{ed.close();}
});
