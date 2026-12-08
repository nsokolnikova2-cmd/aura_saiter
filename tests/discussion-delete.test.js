const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const createCloud=require('../vendor/cloud-sync');
const sql=fs.readFileSync('cloud/discussion-delete.sql','utf8');
const ids=Array.from({length:5},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`);
async function as(db,uid,query,args=[]){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);await db.exec('set role '+(uid?'authenticated':'anon'));
 try{return (await db.query(query,args)).rows;}finally{await db.exec('reset role');}
}
async function fixture(characters){
 const db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [n,id]of ids.entries()){await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',[n?'Игрок '+n:'Dofri Sanders']);}
 await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 for(const [n,role]of ['owner','deputy','editor','moderator','member'].entries())await db.query('update public.voc_profiles set access_role=$1,is_admin=$2 where id=$3',[role,n<2,ids[n]]);
 if(characters)await db.exec(fs.readFileSync('cloud/characters.sql','utf8'));
 await db.exec(sql);
 const state={version:4,articles:{one:{title:'Keep'}},postOrder:['one'],discussionTopics:[{id:'one',title:'Удалить'},{id:'two',title:'Оставить'}]};
 await db.query('update public.voc_room set state=$1::jsonb,discussions=$2::jsonb,chat=$3::jsonb,votes=$4::jsonb where id=1',[
  JSON.stringify(state),JSON.stringify([{id:'a',topicId:'one',text:'Удалить',accountKey:ids[4]},{id:'b',topicId:'two',text:'Оставить',accountKey:ids[4]},{id:'c',topicId:'one',text:'Тоже удалить',accountKey:ids[1]}]),JSON.stringify([{id:'chat',text:'Keep'}]),JSON.stringify({poll:{[ids[4]]:'left'}})]);
 return {db,state};
}
const remove=async(db,uid,id,expected=0)=>(await as(db,uid,'select public.voc_discussion_delete($1,$2) as p',[id,expected]))[0].p;
for(const characters of [false,true])test(`Delete topic SQL: atomic comments/tombstones, permissions, conflicts, no resurrection and repeatability; characters=${characters}`,async()=>{
 const {db,state}=await fixture(characters);try{
  const before=(await db.query('select * from public.voc_room')).rows[0];
  await assert.rejects(remove(db,null,'one'),/permission denied/);
  for(const uid of ids.slice(2))await assert.rejects(remove(db,uid,'one'),/SETTINGS_FORBIDDEN/);
  await assert.rejects(remove(db,ids[0],'one',123),/STATE_CONFLICT/);
  assert.equal((await db.query('select discussions from public.voc_room')).rows[0].discussions.length,3);
  const result=await remove(db,ids[0],'one');assert.equal(result.removedComments,2);
  let room=(await db.query('select * from public.voc_room')).rows[0];
  assert.deepEqual(room.state.discussionTopics,[state.discussionTopics[1]]);assert.deepEqual(room.state.articles,state.articles);
  assert.deepEqual(room.discussions,[before.discussions[1]]);assert.deepEqual(room.chat,before.chat);assert.deepEqual(room.votes,before.votes);
  assert.ok(room.deleted_disc.a);assert.ok(room.deleted_disc.c);assert.ok(room.deleted_topics.one);
  assert.equal(Number(room.state_revision),Number(before.state_revision)+1);assert.equal(Number(room.revision),Number(before.revision)+1);
  const duplicate=await remove(db,ids[0],'one',0);assert.equal(duplicate.alreadyDeleted,true);
  assert.equal((await db.query('select revision from public.voc_room')).rows[0].revision,room.revision);
  const apply=(uid,event,expected=room.state_revision)=>as(db,uid,'select public.voc_apply($1::jsonb,$2)',[JSON.stringify(event),expected]);
  await assert.rejects(apply(ids[4],{type:'disc_msg',msgId:'late',comment:{id:'late',topicId:'one',text:'Too late'}}),/TOPIC_NOT_FOUND/);
  await apply(ids[0],{type:'state_commit',msgId:'restore-old-topics',state},room.state_revision);
  room=(await db.query('select * from public.voc_room')).rows[0];assert.deepEqual(room.state.discussionTopics,[state.discussionTopics[1]]);
  await remove(db,ids[1],'two',room.state_revision);
  room=(await db.query('select * from public.voc_room')).rows[0];assert.deepEqual(room.state.discussionTopics,[]);assert.equal(room.state.discussionTopicsInitialized,true);assert.deepEqual(room.discussions,[]);
  const oldRepair={...state,discussionTopics:[{id:'topic-main',title:'Автовосстановление'}]};
  await apply(ids[0],{type:'state_commit',msgId:'old-client-repair',state:oldRepair},room.state_revision);
  room=(await db.query('select * from public.voc_room')).rows[0];assert.deepEqual(room.state.discussionTopics,[]);assert.equal(room.state.discussionTopicsInitialized,true);
  await apply(ids[0],{type:'state_commit',msgId:'new-topic',state:{...state,discussionTopics:[{id:'fresh',title:'Новое обсуждение'}]}},room.state_revision);
  assert.equal((await db.query('select state from public.voc_room')).rows[0].state.discussionTopics[0].id,'fresh');
  await db.exec(sql);assert.ok((await db.query('select deleted_topics from public.voc_room')).rows[0].deleted_topics.one);
 }finally{await db.close();}
});

function transport({missing=false,late=false,failRefresh=false,empty=false}={}){
 let user,deleted=0,committed=0,release,snapshot;
 const state={version:4,articles:{},postOrder:[],discussionTopics:empty?[]:[{id:'one',title:'Тема'}],...(empty?{discussionTopicsInitialized:true}:{})};
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},
 {user:u=>user=u,snapshot:s=>snapshot=s,committed:()=>committed++,status(){}},
 {now:Date.now,storage:{getItem(){},setItem(){}},fetch:async(url,options)=>{
  const body=JSON.parse(options.body||'{}');let result;
  if(url.includes('/auth/v1/token'))result={access_token:'valid-token',expires_at:9999999999,user:{id:ids[0]}};
  else if(url.endsWith('voc_me'))result={key:ids[0],username:'Owner',accessRole:'owner',isAdmin:true};
  else if(url.endsWith('voc_snapshot')){
   if(deleted&&failRefresh)throw Error('offline');
   result={state:deleted?{...state,discussionTopics:[],discussionTopicsInitialized:true}:state,cloudRevision:deleted,stateRevision:deleted};
  }else if(url.endsWith('voc_discussion_delete')){
   assert.equal(body.p_id,'one');assert.equal(body.p_expected,0);
   if(missing)return {ok:false,status:404,json:async()=>({code:'PGRST202',message:'Could not find voc_discussion_delete'})};
   if(late)await new Promise(r=>release=r);
   deleted++;result={ok:true,id:'one',stateRevision:1};
  }else if(url.endsWith('/logout'))result={};
  else throw Error('Unexpected '+url);
  return {ok:true,json:async()=>result};
 }});
 return {api,get user(){return user;},get committed(){return committed;},get snapshot(){return snapshot;},release:()=>release()};
}
test('Delete topic transport: confirmed snapshots, missing migration, late logout, refresh failure is not failed deletion, empty list stays empty',async()=>{
 for(const opts of [{},{missing:true},{failRefresh:true},{empty:true}]){
  const t=transport(opts);await t.api.auth({email:'test@example.invalid',password:'password'});
  if(opts.empty){await t.api.sync();assert.deepEqual(t.snapshot.state.discussionTopics,[]);continue;}
  if(opts.missing){await assert.rejects(t.api.deleteDiscussionTopic('one'),/discussion-delete.sql/);assert.equal(t.snapshot.state.discussionTopics.length,1);}
  else{const result=await t.api.deleteDiscussionTopic('one');assert.equal(result.ok,true);assert.equal(t.committed,1);if(!opts.failRefresh)assert.deepEqual(t.snapshot.state.discussionTopics,[]);}
 }
 const late=transport({late:true});await late.api.auth({email:'test@example.invalid',password:'password'});
 const pending=late.api.deleteDiscussionTopic('one');await new Promise(setImmediate);await late.api.logout();late.release();
 await assert.rejects(pending,/Аккаунт изменился/);assert.equal(late.user,null);assert.equal(late.committed,0);
});
