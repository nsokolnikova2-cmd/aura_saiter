const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');const {JSDOM}=require('jsdom');
const ids=Array.from({length:6},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`),roles=['owner','deputy','editor','moderator','member','member'];
const requestId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',payload={title:'Новость участника',lead:'Вступление',sectionId:'society',paragraphs:['Текст <img src=x onerror=alert(1)> & детали.']};
async function setup(){
 const db=new PGlite();await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(let i=0;i<ids.length;i++){await db.query('insert into auth.users values($1)',[ids[i]]);await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,$3)',[ids[i],i===0?'Dofri Sanders':'Участник '+i,i===0]);}
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));for(let i=1;i<ids.length;i++)await db.query('update public.voc_profiles set access_role=$1,is_admin=$2 where id=$3',[roles[i],i===1,ids[i]]);
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(require('../state.json'))]);await db.exec(fs.readFileSync('cloud/post-suggestions.sql','utf8'));return db;
}
async function call(db,index,action,data={}){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[index===null?'':ids[index]]);await db.exec('set role '+(index===null?'anon':'authenticated'));
 try{return (await db.query('select public.voc_post_suggestions($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}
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
  const state=(await db.query('select state from public.voc_room')).rows[0].state,article=state.articles[result.post_id];assert.equal(state.siteTitle,'Сохранённая настройка');assert.equal(article.title,'Проверенный заголовок');assert.match(article.paragraphs[0],/&lt;img/);assert.ok(!article.paragraphs[0].includes('<img'));assert.equal(article.suggestionAuthorId,ids[4]);assert.equal(state.postOrder.filter(id=>id===result.post_id).length,1);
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
 w.VocCloudSync=(_config,h)=>(hooks=h,{async start(){h.snapshot({state:require('../state.json')});h.user(currentUser);},async sync(){},async suggestions(action,data){
  calls.push({action,data});if(fail==='missing')throw Error('Предложения постов ещё не подключены. Владельцу нужно установить SQL post-suggestions.sql.');
  if(action==='list')return {items:items.filter(i=>!data.status||i.status===data.status)};
  if(action==='get')return items.find(i=>i.id===data.id);
  if(action==='submit'){
   if(fail==='revoke'){hooks.user(null);return {id:data.id,status:'pending'};}
   if(fail==='network'){if(!items.some(i=>i.id===data.id))items.push({id:data.id,payload:data.payload,status:'pending',author_name:'Автор',revision:1,created_at:new Date().toISOString()});throw Error('Потеряно подтверждение');}
   const item=items.find(i=>i.id===data.id)||{id:data.id,payload:data.payload,status:'pending',author_name:'Автор',revision:1,created_at:new Date().toISOString()};if(!items.includes(item))items.push(item);return item;
  }
  if(fail==='conflict')throw Error('Предложение уже изменилось. Обновите список; введённый текст оставлен в форме.');
  const i=items.find(i=>i.id===data.id),next={...i,payload:data.payload||i.payload,revision:i.revision+1,status:action==='publish'?'published':action==='reject'?'rejected':action==='ready'?'ready':i.status,comment:data.comment||'',post_id:action==='publish'?'suggested-'+i.id:null};items=items.map(item=>item.id===next.id?next:item);return next;
 }});
 w.eval(fs.readFileSync('suggest-page.js','utf8'));await flush();
 return {w,d:w.document,calls,items:()=>items,hooks:()=>hooks,fail:v=>{fail=v;},close:()=>w.close(),fill(){w.document.getElementById('suggestTitle').value=payload.title;w.document.getElementById('suggestBody').value=payload.paragraphs.join('\n\n');w.document.getElementById('suggestSection').value='society';},submit(){w.document.getElementById('suggestForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));}};
}
test('Suggestions UI: top-right entry, guest login, private submit, loss retry keeps UUID and no duplicate, safe display',async()=>{
 const html=fs.readFileSync('index.html','utf8');assert.match(html,/<div class="voc-header-right">\s*<a href="suggest.html" id="suggestPostBtn"/);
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
   await db.exec("update voc_private.post_suggestions set created_at=now()-interval '31 seconds'");
  }
  await assert.rejects(call(db,4,'submit',{id:ids[3],payload}),/SUGGESTION_LIMIT/);
  for(const item of created)await call(db,3,'reject',{id:item.id,revision:item.revision,comment:'Проверено'});
  for(let i=3;i<5;i++){
   const item=await call(db,4,'submit',{id:ids[i],payload});await call(db,3,'reject',{id:item.id,revision:item.revision,comment:'Проверено'});await db.exec("update voc_private.post_suggestions set created_at=now()-interval '31 seconds'");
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
  else if(url.endsWith('voc_post_suggestions')){
   assert.equal(options.headers.Authorization,'Bearer session-token');
   if(missing)return {ok:false,status:404,json:async()=>({code:'PGRST202',message:'Could not find function public.voc_post_suggestions'})};
   if(hold)await new Promise(resolve=>{release=resolve;});result={id:requestId,status:'pending'};
  }else if(url.includes('/auth/v1/logout'))return {ok:true,status:204};else throw Error('Unexpected endpoint '+url);
  return {ok:true,json:async()=>result};
 }});
 await api.auth({email:'reader@example.test',password:'example'});
 await api.suggestions('submit',{id:requestId,payload});assert.ok(!calls.some(c=>c.url.endsWith('voc_apply')));
 missing=true;await assert.rejects(api.suggestions('list'),/post-suggestions.sql/);missing=false;
 hold=true;const pending=api.suggestions('submit',{id:requestId,payload});await flush();await api.logout();release();await assert.rejects(pending,/Аккаунт изменился/);
});

test('Suggestions page assets follow one build and setup is additive with no AI, cron or role changes',()=>{
 const build=JSON.parse(fs.readFileSync('build.json')).build,html=fs.readFileSync('suggest.html','utf8');assert.ok(html.includes('data-build="'+build+'"'));assert.ok(fs.readFileSync('suggest-page.js','utf8').includes("const build='"+build+"'"));
 for(const m of html.matchAll(/(?:src|href)="([^"?]+\.(?:css|js))\?v=([^"]+)"/g))assert.equal(m[2],build);
 const sql=fs.readFileSync('cloud/post-suggestions.sql','utf8');assert.ok(!/update public.voc_profiles|alter table public.voc_room|cron\.|ai_items|scheduler_token/i.test(sql.replace(/^--.*$/gm,'')));assert.match(sql,/grant execute on function public.voc_post_suggestions\(text,jsonb\) to authenticated/);
});
