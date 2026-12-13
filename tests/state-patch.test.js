const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');
const createCloud=require('../vendor/cloud-sync');
const ids=Array.from({length:5},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`),roles=['owner','deputy','editor','moderator','member'];
async function setup(){
 const db=new PGlite();await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(let i=0;i<ids.length;i++){await db.query('insert into auth.users values($1)',[ids[i]]);await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,$3)',[ids[i],i?'Участник '+i:'Dofri Sanders',i===0]);}
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));for(let i=1;i<ids.length;i++)await db.query('update public.voc_profiles set access_role=$1 where id=$2',[roles[i],ids[i]]);
 // A site bigger than the 2.5 MB packet limit.
 const s=JSON.parse(fs.readFileSync('state.json','utf8'));
 for(let i=0;i<180;i++){s.articles['big-'+i]={id:'big-'+i,createdAt:i,sectionId:'army',title:'Статья '+i,paragraphs:Array.from({length:8},()=>'Длинный текст статьи. '.repeat(50))};s.postOrder.push('big-'+i);}
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(s)]);
 await db.exec(fs.readFileSync('cloud/state-patch-upgrade.sql','utf8'));
 return db;
}
async function as(db,index,sql,args){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[index]]);await db.exec('set role authenticated');
 try{return (await db.query(sql,args)).rows[0].r;}finally{await db.exec('reset role');}
}
const room=async db=>(await db.query('select state,state_revision from public.voc_room where id=1')).rows[0];
const patch=(db,index,msgId,statePatch,expected,type='state_commit')=>as(db,index,'select public.voc_state_patch($1::jsonb,$2) r',[JSON.stringify({type,msgId,statePatch}),expected]);

test('State patch SQL: big site saves only changes; same rules as full saves (roles, editor allowlist, conflicts, receipts, bans)',async()=>{
 const db=await setup();try{
  let r=await room(db);
  assert.ok(Buffer.byteLength(JSON.stringify(r.state))>2500000,'fixture is larger than the packet limit');
  const fullState=JSON.parse(JSON.stringify(r.state));fullState.articles.newpost={id:'newpost',title:'Новый пост',paragraphs:['Абзац']};fullState.postOrder.unshift('newpost');
  await assert.rejects(as(db,0,'select public.voc_apply($1::jsonb,$2) r',[JSON.stringify({type:'state_commit',msgId:'full',state:fullState}),r.state_revision]),/PACKET_TOO_LARGE/,'old full save fails on a big site');
  const add={top:{postOrder:fullState.postOrder,activeArticleId:'newpost'},drop:[],articles:{newpost:fullState.articles.newpost},removed:[]};
  const ok=await patch(db,0,'p1',add,r.state_revision);assert.equal(ok.ok,true);assert.equal(ok.stateRevision,r.state_revision+1);
  r=await room(db);assert.equal(r.state.articles.newpost.title,'Новый пост');assert.equal(r.state.postOrder[0],'newpost');assert.equal(Object.keys(r.state.articles).length,Object.keys(fullState.articles).length);
  assert.equal(r.state.articles['big-7'].title,'Статья 7','untouched articles kept from the server');
  assert.equal(r.state.allowGuestEdit,false);assert.ok(r.state.updatedAt>0);
  // Same msgId again: idempotent, no second revision.
  assert.equal((await patch(db,0,'p1',add,r.state_revision-1)).stateRevision,r.state_revision);
  // Stale base revision.
  await assert.rejects(patch(db,0,'p2',{articles:{newpost:{id:'newpost',title:'Старое'}}},r.state_revision-1),/STATE_CONFLICT/);
  // Roles.
  await assert.rejects(patch(db,3,'m1',{articles:{x:{id:'x'}}},r.state_revision),/EDITOR_REQUIRED/);
  await assert.rejects(patch(db,4,'m2',{articles:{x:{id:'x'}}},r.state_revision),/EDITOR_REQUIRED/);
  await assert.rejects(patch(db,2,'e1',{top:{navItems:[]}},r.state_revision),/SETTINGS_FORBIDDEN/,'editors cannot change site settings');
  const edited=await patch(db,2,'e2',{articles:{newpost:{id:'newpost',title:'Правка редактора',paragraphs:['Абзац']}}},r.state_revision);
  r=await room(db);assert.equal(edited.stateRevision,r.state_revision);assert.equal(r.state.articles.newpost.title,'Правка редактора');
  // Removing an article and a top-level key (owner).
  await patch(db,0,'d1',{top:{postOrder:r.state.postOrder.filter(id=>id!=='big-3'),diag:1},removed:['big-3']},r.state_revision);
  r=await room(db);assert.equal(r.state.articles['big-3'],undefined);assert.ok(!r.state.postOrder.includes('big-3'));assert.equal(r.state.diag,1);
  await patch(db,1,'d2',{drop:['diag']},r.state_revision);r=await room(db);assert.equal(r.state.diag,undefined);
  // Invalid patches.
  for(const bad of [null,[],{top:[]},{articles:[]},{removed:'big-1'},{drop:[1]},{top:{articles:{}}},{top:{postOrder:{}}}])
   await assert.rejects(patch(db,0,'bad-'+JSON.stringify(bad).length+Math.random(),bad,r.state_revision),/INVALID_STATE/);
  await assert.rejects(as(db,0,'select public.voc_state_patch($1::jsonb,$2) r',[JSON.stringify({type:'chat_msg',msgId:'c',statePatch:{}}),r.state_revision]),/UNSUPPORTED_EVENT/);
  // Bans (not for admins).
  await db.query(`update public.voc_room set state=jsonb_set(state,'{bannedUsers}',jsonb_build_object('acc:'||$1::text,true)) where id=1`,[ids[2]]);
  r=await room(db);await assert.rejects(patch(db,2,'e3',{articles:{newpost:{id:'newpost'}}},r.state_revision),/BANNED/);
  // Not callable by anonymous visitors.
  await db.exec('set role anon');await assert.rejects(db.query("select public.voc_state_patch('{}'::jsonb,0)"),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}
});

function cloudClient(db,options={}){
 const values=new Map(),calls=[];
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{user(){},snapshot(){},status(){}},{
  patchThreshold:options.patchThreshold,storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},now:()=>Date.now(),
  fetch:async(url,request)=>{
   const body=JSON.parse(request.body),name=url.split('/').pop();calls.push({name,body});
   const reply=(status,data)=>({ok:status<300,status,json:async()=>data});
   if(url.includes('/auth/v1/token'))return reply(200,{access_token:'t',refresh_token:'r',expires_at:9999999999,user:{id:ids[0],user_metadata:{username:'Dofri Sanders'}}});
   if(name==='voc_me')return reply(200,{key:ids[0],username:'Dofri Sanders',accessRole:'owner',isAdmin:true});
   if(name==='voc_access_me')return reply(200,{accessRole:'owner',isAdmin:true,accessRevision:0});
   if(name==='voc_state_patch'&&options.noPatch)return reply(404,{code:'PGRST202',message:'Could not find the function public.voc_state_patch'});
   try{
    if(['voc_state_patch','voc_apply'].includes(name)){
     await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[0]]);await db.exec('set role authenticated');
     try{return reply(200,(await db.query(`select public.${name}($1::jsonb,$2) r`,[JSON.stringify(body.p_event),body.p_expected])).rows[0].r);}finally{await db.exec('reset role');}
    }
    return reply(200,(await db.query('select public.voc_snapshot($1) r',[body.p_since??-1])).rows[0].r);
   }catch(error){return reply(400,{message:error.message});}
  }});
 return {api,calls};
}
const settle=async api=>{for(let i=0;i<60&&api.pendingCount;i++)await new Promise(r=>setTimeout(r,10));await api.sync();};

test('Client: editorial saves send only the changes; undo after a save is sent correctly; falls back to full saves before the SQL is installed',async()=>{
 const db=await setup();try{
  await db.query(`update public.voc_room set state=jsonb_set(state,'{discussionTopicsInitialized}','true') where id=1`);
  const {api,calls}=cloudClient(db);
  await api.auth({email:'owner@example.test',password:'not-real',register:false});
  const base=(await room(db)).state;
  const next=JSON.parse(JSON.stringify(base));next.articles.fresh={id:'fresh',title:'Свежий пост',paragraphs:['Абзац']};next.postOrder.unshift('fresh');
  api.send({type:'state_commit',state:next,msgId:'c1'});await settle(api);
  const sent=calls.find(c=>c.name==='voc_state_patch');assert.ok(sent,'patch endpoint used: '+calls.map(c=>c.name+(c.name==='voc_apply'?':'+JSON.stringify(c.body).slice(0,80):'')).join(','));
  assert.deepEqual(Object.keys(sent.body.p_event.statePatch.articles),['fresh']);assert.ok(JSON.stringify(sent.body).length<20000,'tiny packet instead of the whole site');
  assert.equal((await room(db)).state.articles.fresh.title,'Свежий пост');assert.equal(api.pendingCount,0);
  // Edit, then revert to the pre-edit text: the revert must reach the server too.
  const edit=JSON.parse(JSON.stringify(next));edit.articles['big-1'].title='Временная правка';
  api.send({type:'state_commit',state:edit,msgId:'c2'});await settle(api);
  assert.equal((await room(db)).state.articles['big-1'].title,'Временная правка');
  const undo=JSON.parse(JSON.stringify(next));
  api.send({type:'state_commit',state:undo,msgId:'c3'});await settle(api);
  assert.equal((await room(db)).state.articles['big-1'].title,'Статья 1');
  assert.equal(calls.filter(c=>c.name==='voc_apply').length,0);
 }finally{await db.close();}
 const small=await setup();try{
  // Old server without voc_state_patch: one 404, then the original full-snapshot path.
  await small.query(`update public.voc_room set state=jsonb_set(jsonb_set(state,'{articles}',(select jsonb_object_agg(key,value) from jsonb_each(state->'articles') where key not like 'big-%')),'{discussionTopicsInitialized}','true') where id=1`);
  await small.query(`update public.voc_room set state=jsonb_set(state,'{postOrder}',(select jsonb_agg(x) from jsonb_array_elements(state->'postOrder') x where x#>>'{}' not like 'big-%')) where id=1`);
  const {api,calls}=cloudClient(small,{noPatch:true,patchThreshold:1000});
  await api.auth({email:'owner@example.test',password:'not-real',register:false});
  const next=JSON.parse(JSON.stringify((await room(small)).state));next.articles.fresh={id:'fresh',title:'Через старый путь'};next.postOrder.unshift('fresh');
  api.send({type:'state_commit',state:next,msgId:'f1'});await settle(api);
  assert.equal(calls.filter(c=>c.name==='voc_state_patch').length,1);assert.ok(calls.some(c=>c.name==='voc_apply'));
  assert.equal((await room(small)).state.articles.fresh.title,'Через старый путь');assert.equal(api.pendingCount,0);
 }finally{await small.close();}
});

test('Client: a stuck full-site save from an old outbox goes through as a small patch; a stale one reports STATE_CONFLICT, not PACKET_TOO_LARGE',async()=>{
 const db=await setup();try{
  await db.query(`update public.voc_room set state=jsonb_set(state,'{discussionTopicsInitialized}','true') where id=1`);
  const {api,calls}=cloudClient(db);
  await api.auth({email:'owner@example.test',password:'not-real',register:false});
  const r=await room(db);
  const stuck=JSON.parse(JSON.stringify(r.state));stuck.articles.stuck={id:'stuck',title:'Застрявший пост'};stuck.postOrder.unshift('stuck');
  // Somebody else's save moved the server on; then the server copy is reverted to the save's base revision
  // but the client still remembers another base: it must re-read instead of trusting its stale copy.
  await db.query(`update public.voc_room set state=jsonb_set(state,'{articles,big-2,title}','"Чужая правка"'),state_revision=state_revision+1 where id=1`);
  api.send({type:'state_commit',state:stuck,msgId:'stuck-1'});await settle(api);
  assert.ok(api.pendingIssues.some(e=>/STATE_CONFLICT/.test(e.error)),'conflict reported: '+JSON.stringify(api.pendingIssues.map(e=>e.error)));
  assert.ok(calls.some(c=>c.name==='voc_state_patch'));assert.ok(!api.pendingIssues.some(e=>/PACKET_TOO_LARGE/.test(e.error)));
  assert.equal(api.pendingCount,1,'the post stays safely in the outbox');
  assert.equal(calls.filter(c=>c.name==='voc_apply').length,0,'never sends the whole site');
  assert.equal((await room(db)).state.articles.stuck,undefined,'conflicting save not applied blindly');
 }finally{await db.close();}
});
