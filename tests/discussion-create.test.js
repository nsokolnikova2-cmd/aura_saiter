const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const createCloud=require('../vendor/cloud-sync');
const sql=fs.readFileSync('cloud/discussion-create.sql','utf8');
const ids=Array.from({length:5},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`);
async function as(db,uid,query,args=[]){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);await db.exec('set role '+(uid?'authenticated':'anon'));
 try{return (await db.query(query,args)).rows;}finally{await db.exec('reset role');}
}
async function fixture({characters=false,withDelete=false}={}){
 const db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [n,id]of ids.entries()){await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',[n?'Игрок '+n:'Dofri Sanders']);}
 await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 for(const [n,role]of ['owner','deputy','editor','moderator','member'].entries())await db.query('update public.voc_profiles set access_role=$1,is_admin=$2 where id=$3',[role,n<2,ids[n]]);
 if(characters)await db.exec(fs.readFileSync('cloud/characters.sql','utf8'));
 if(withDelete)await db.exec(fs.readFileSync('cloud/discussion-delete.sql','utf8'));
 await db.exec(sql);
 const state={version:4,articles:{one:{title:'Keep'}},postOrder:['one'],discussionTopics:[{id:'old',title:'Старая тема'}]};
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);
 return {db,state};
}
const create=async(db,uid,id,title)=>(await as(db,uid,'select public.voc_discussion_create($1,$2) as p',[id,title]))[0].p;
const room=async db=>(await db.query('select * from public.voc_room')).rows[0];

for(const opts of [{},{characters:true,withDelete:true}])test(`Create topic SQL: any registered member, never guests; server author, limits, idempotent, no editor conflict, stale snapshots keep it; ${JSON.stringify(opts)}`,async()=>{
 const {db,state}=await fixture(opts);try{
  await assert.rejects(create(db,null,'topic_guest','Гость'),/permission denied/);
  const before=await room(db);
  const topic=(await create(db,ids[4],'topic_a','  Тема   участника  ')).topic;
  assert.equal(topic.title,'Тема участника');assert.equal(topic.author,'Игрок 4');assert.equal(topic.accountKey,ids[4]);assert.equal(topic.isEditor,false);
  let r=await room(db);
  assert.deepEqual(r.state.discussionTopics.map(t=>t.id),['topic_a','old']);assert.equal(r.state.discussionTopicsInitialized,true);
  assert.deepEqual(r.state.articles,state.articles);
  assert.equal(Number(r.state_revision),Number(before.state_revision),'editor saves must not conflict');assert.equal(Number(r.revision),Number(before.revision)+1);
  // Retry after a lost answer is harmless; another account cannot reuse the id.
  assert.equal((await create(db,ids[4],'topic_a','Тема участника')).already,true);
  await assert.rejects(create(db,ids[3],'topic_a','Чужая'),/TOPIC_EXISTS/);
  await assert.rejects(create(db,ids[3],'old','Старая'),/INVALID_TOPIC/);
  await assert.rejects(create(db,ids[3],'topic_x','x'),/TOPIC_TITLE_INVALID/);
  await assert.rejects(create(db,ids[3],'topic_x','a'.repeat(111)),/TOPIC_TITLE_INVALID/);
  await assert.rejects(create(db,ids[3],'topic_x','Плохая\u0007тема'),/TOPIC_TITLE_INVALID/);
  // Comments into the new topic are accepted by the regular message path.
  const apply=(uid,event,expected)=>as(db,uid,'select public.voc_apply($1::jsonb,$2)',[JSON.stringify(event),expected]);
  await apply(ids[3],{type:'disc_msg',msgId:'m1',comment:{id:'m1',topicId:'topic_a',text:'Первое'}},0);
  assert.equal((await room(db)).discussions[0].topicId,'topic_a');
  // An editor tab opened before the topic saves its old full snapshot: the topic survives.
  r=await room(db);
  await apply(ids[0],{type:'state_commit',msgId:'stale-owner',state},r.state_revision);
  r=await room(db);assert.deepEqual(r.state.discussionTopics.map(t=>t.id),['topic_a','old']);
  // Editors may not touch topics: the server refuses a stale copy, the client resends with the fresh one.
  await assert.rejects(apply(ids[2],{type:'state_commit',msgId:'stale-editor',state:{...r.state,discussionTopics:state.discussionTopics,articles:{one:{title:'Edited'}}}},r.state_revision),/SETTINGS_FORBIDDEN/);
  await apply(ids[2],{type:'state_commit',msgId:'fresh-editor',state:{...r.state,articles:{one:{title:'Edited'}}}},r.state_revision);
  r=await room(db);assert.equal(r.state.articles.one.title,'Edited');assert.deepEqual(r.state.discussionTopics.map(t=>t.id),['topic_a','old']);
  // Rate limit for members, not for owner/deputy.
  await create(db,ids[4],'topic_b','Вторая тема');await create(db,ids[4],'topic_c','Третья тема');
  await assert.rejects(create(db,ids[4],'topic_d','Четвёртая тема'),/TOPIC_RATE_LIMIT/);
  for(const n of [1,2,3,4])await create(db,ids[1],'topic_dep'+n,'Тема помощника '+n);
  // Banned members cannot create topics.
  r=await room(db);
  await db.query('update public.voc_room set state=jsonb_set(state,\'{bannedUsers}\',$1::jsonb)',[JSON.stringify({['acc:'+ids[3]]:true})]);
  await assert.rejects(create(db,ids[3],'topic_ban','Тема нарушителя'),/BANNED/);
  if(opts.withDelete){
   r=await room(db);
   await as(db,ids[0],'select public.voc_discussion_delete($1,$2)',['topic_a',r.state_revision]);
   r=await room(db);assert.ok(!r.state.discussionTopics.some(t=>t.id==='topic_a'));
   await apply(ids[0],{type:'state_commit',msgId:'stale-after-delete',state},r.state_revision);
   r=await room(db);assert.ok(!r.state.discussionTopics.some(t=>t.id==='topic_a'),'deleted topic stays deleted');
   assert.ok(r.state.discussionTopics.some(t=>t.id==='topic_b'));
   await assert.rejects(create(db,ids[4],'topic_a','Тема участника'),/TOPIC_DELETED/);
  }
  await db.exec(sql);assert.ok((await room(db)).created_topics.topic_b);
 }finally{await db.close();}
});

test('Create topic SQL: limit of 300 topics',async()=>{
 const {db,state}=await fixture();try{
  const many={...state,discussionTopics:Array.from({length:300},(_,i)=>({id:'t'+i,title:'T'+i}))};
  await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(many)]);
  await assert.rejects(create(db,ids[4],'topic_over','Лишняя тема'),/TOPIC_LIMIT/);
 }finally{await db.close();}
});

function transport({missing=false,code=null}={}){
 let snapshot,calls=0,created=false;
 const state={version:4,articles:{},postOrder:[],discussionTopics:[{id:'old',title:'Старая'}]};
 const topic={id:'topic_new',title:'Новая',author:'Member',accountKey:ids[4],createdAt:1};
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},
 {user(){},snapshot:s=>snapshot=s,committed(){},status(){}},
 {now:Date.now,storage:{getItem(){},setItem(){}},fetch:async(url,options)=>{
  const body=JSON.parse(options.body||'{}');let result;
  if(url.includes('/auth/v1/token'))result={access_token:'valid-token',expires_at:9999999999,user:{id:ids[4]}};
  else if(url.endsWith('voc_me'))result={key:ids[4],username:'Member',accessRole:'member',isAdmin:false};
  else if(url.endsWith('voc_snapshot'))result={state:created?{...state,discussionTopics:[topic,...state.discussionTopics]}:state,cloudRevision:created?1:0,stateRevision:0};
  else if(url.endsWith('voc_discussion_create')){
   calls++;assert.deepEqual(body,{p_id:'topic_new',p_title:'Новая'});
   if(missing)return {ok:false,status:404,json:async()=>({code:'PGRST202',message:'Could not find the function public.voc_discussion_create'})};
   if(code)return {ok:false,status:400,json:async()=>({code:'P0001',message:code})};
   created=true;result={ok:true,id:'topic_new',topic};
  }else if(url.endsWith('/logout'))result={};
  else throw Error('Unexpected '+url);
  return {ok:true,json:async()=>result};
 }});
 return {api,get snapshot(){return snapshot;},get calls(){return calls;}};
}
test('Create topic transport: guests refused locally, confirmed topic refreshed, missing SQL and server codes explained',async()=>{
 const guest=transport();
 await assert.rejects(guest.api.createDiscussionTopic('topic_new','Новая'),/зарегистрированные/);assert.equal(guest.calls,0);
 for(const opts of [{},{missing:true},{code:'TOPIC_RATE_LIMIT'}]){
  const t=transport(opts);await t.api.auth({email:'member@example.invalid',password:'password'});
  if(opts.missing)await assert.rejects(t.api.createDiscussionTopic('topic_new','Новая'),/discussion-create\.sql/);
  else if(opts.code)await assert.rejects(t.api.createDiscussionTopic('topic_new','Новая'),/Подождите несколько минут/);
  else{
   const topic=await t.api.createDiscussionTopic('topic_new','Новая');assert.equal(topic.id,'topic_new');
   assert.deepEqual(t.snapshot.state.discussionTopics.map(x=>x.id),['topic_new','old']);
   assert.deepEqual(t.api.discussionTopics.map(x=>x.id),['topic_new','old']);
  }
 }
});

test('Editor saves carry topics created meanwhile by members instead of failing with SETTINGS_FORBIDDEN',async()=>{
 let topicCreated=false,applies=[],statuses=[];
 const base={version:4,articles:{one:{title:'Old'}},postOrder:['one'],discussionTopics:[{id:'old',title:'Старая'}]};
 const serverState=()=>topicCreated?{...base,discussionTopics:[{id:'topic_m',title:'От участника'},...base.discussionTopics]}:base;
 let stateRevision=0,cloudRevision=0;
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},
 {user(){},snapshot(){},committed(){},status:t=>statuses.push(t)},
 {now:Date.now,storage:{getItem(){},setItem(){}},fetch:async(url,options)=>{
  const body=JSON.parse(options.body||'{}');let result;
  if(url.includes('/auth/v1/token'))result={access_token:'valid-token',expires_at:9999999999,user:{id:ids[2]}};
  else if(url.endsWith('voc_me'))result={key:ids[2],username:'Editor',accessRole:'editor',isAdmin:false};
  else if(url.endsWith('voc_access_me'))result={accessRole:'editor',accessRevision:0};
  else if(url.endsWith('voc_snapshot'))result={state:serverState(),cloudRevision,stateRevision,accessRevision:0};
  else if(url.endsWith('voc_apply')){
   applies.push(body.p_event.state);
   if(JSON.stringify(body.p_event.state.discussionTopics)!==JSON.stringify(serverState().discussionTopics))return {ok:false,status:400,json:async()=>({code:'P0001',message:'SETTINGS_FORBIDDEN'})};
   stateRevision++;cloudRevision++;result={ok:true,msgId:body.p_event.msgId,stateRevision};
  }else throw Error('Unexpected '+url);
  return {ok:true,json:async()=>result};
 }});
 await api.auth({email:'editor@example.invalid',password:'password'});await api.sync();
 topicCreated=true;cloudRevision++; // a member created a topic; editorial revision unchanged
 api.send({type:'state_commit',msgId:'save-1',state:{...base,articles:{one:{title:'New'}}}});
 for(let i=0;i<50&&api.pendingCount;i++){await api.sync();await new Promise(setImmediate);}
 const last=applies.at(-1);
assert.equal(last.articles.one.title,'New');assert.deepEqual(last.discussionTopics.map(t=>t.id),['topic_m','old']);
 assert.equal(api.pendingCount,0);assert.equal(applies.length,2,'one refused stale copy, one confirmed retry');
});
