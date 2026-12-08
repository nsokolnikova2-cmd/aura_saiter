const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const createCloud=require('../vendor/cloud-sync');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
const sql=fs.readFileSync('cloud/characters.sql','utf8');
async function as(db,uid,query,args=[]){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);
 await db.exec('set role '+(uid?'authenticated':'anon'));
 try{return (await db.query(query,args)).rows;}finally{await db.exec('reset role');}
}
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [n,id]of ids.entries()){
  await db.query('insert into auth.users values($1)',[id]);
  await as(db,id,'select public.voc_me($1)',[n?'Игрок '+n:'Dofri Sanders']);
 }
 await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify({version:4,articles:{one:{title:'Keep'}},postOrder:['one'],discussionTopics:[{id:'topic'}],bannedUsers:{}})]);
 await db.exec(sql);
 return db;
}
const characters=async(db,uid,action='list',data={})=>(await as(db,uid,'select public.voc_characters($1,$2::jsonb) as p',[action,JSON.stringify(data)]))[0].p;
const update=async(db,uid,id,name,role='Гражданин')=>(await as(db,uid,'select public.voc_character_update($1,$2,$3,$4,$5,$6) as p',[id,name,'Описание','Корусант','',role]))[0].p;
const apply=async(db,uid,event)=>(await as(db,uid,'select public.voc_apply($1::jsonb,0) as p',[JSON.stringify(event)]))[0].p;

test('Characters SQL: three total, atomic ownership, unique names, private directory, original profile and migration retained',async()=>{
 const db=await fixture();try{
  assert.equal((await characters(db,ids[1])).characters.length,1);
  assert.equal((await characters(db,ids[1])).characters[0].key,ids[1]);
  await assert.rejects(characters(db,null),/permission denied/);
  await assert.rejects(as(db,ids[1],'select * from voc_private.voc_characters'),/permission denied/);
  for(const name of ['A','Name\nNew','x'.repeat(25)])await assert.rejects(characters(db,ids[1],'create',{username:name}),/INVALID_USERNAME/);
  const second=await characters(db,ids[1],'create',{username:'СТ-7567 Рекс',account_id:ids[0],isAdmin:true,accessRole:'owner'});
  assert.equal(second.characters.length,2);const rex=second.createdId;
  const third=await characters(db,ids[1],'create',{username:'Сенатор'});
  assert.equal(third.characters.length,3);
  await assert.rejects(characters(db,ids[1],'create',{username:'Четвёртый'}),/CHARACTER_LIMIT/);
  await assert.rejects(characters(db,ids[2],'create',{username:'ст-7567 рекс'}),/unique/);
  await assert.rejects(update(db,ids[2],rex,'Захват'),/CHARACTER_NOT_FOUND/);
  const saved=await update(db,ids[1],rex,'Рекс','Администратор');
  assert.equal(saved.key,ids[1]);assert.equal(saved.characterId,rex);assert.equal(saved.accessRole,'member');assert.equal(saved.isAdmin,false);
  const main=(await as(db,ids[1],'select public.voc_me() as p'))[0].p;
  assert.equal(main.username,'Игрок 1');
  await as(db,ids[1],"select public.voc_profile_update('Основной новый','','','')");
  assert.equal((await characters(db,ids[1])).characters.find(c=>c.key===ids[1]).username,'Основной новый');
  const publicRows=(await as(db,null,'select public.voc_public_profiles($1::uuid[]) as p',[[rex,ids[1]]]))[0].p;
  assert.equal(publicRows.length,2);
  assert.ok(!JSON.stringify(publicRows).match(/account_id|accountKey|email|password|isAdmin|characters/));
  assert.equal(publicRows.find(c=>c.key===rex).username,'Рекс');
  const known=Object.fromEntries(publicRows.map(c=>[c.key,String(c.updatedAt)]));
  assert.deepEqual((await as(db,null,'select public.voc_public_profiles($1::uuid[],$2::jsonb) as p',[[rex,ids[1]],JSON.stringify(known)]))[0].p,[]);
  await db.exec(sql);
  assert.equal((await characters(db,ids[1])).characters.length,3);
  assert.equal((await db.query('select state from public.voc_room')).rows[0].state.articles.one.title,'Keep');
  await db.query('insert into auth.users values($1)',['44444444-4444-4444-8444-444444444444']);
  const fresh='44444444-4444-4444-8444-444444444444';
  await assert.rejects(as(db,fresh,"select public.voc_me('Рекс')"),/unique/);
  assert.equal((await db.query('select count(*)::int as n from public.voc_profiles where id=$1',[fresh])).rows[0].n,0);
  await as(db,fresh,"select public.voc_me('Новый игрок')");
  assert.equal((await characters(db,fresh)).characters.length,1);
 }finally{await db.close();}
});

test('Characters SQL: server-derived authors, stable bans/votes/permissions, legacy tabs, deletion and ACK replay',async()=>{
 const db=await fixture();try{
  const rex=(await characters(db,ids[1],'create',{username:'Рекс'})).createdId;
  const send=(mid,char=rex)=>apply(db,ids[1],{type:'chat_msg',msgId:mid,characterId:char,message:{id:mid,text:'Привет',author:'Forged',isEditor:true,accountKey:ids[0],characterId:ids[0]}});
  await send('one');
  let room=(await db.query('select * from public.voc_room')).rows[0];
  assert.equal(room.chat[0].author,'Рекс');assert.equal(room.chat[0].characterId,rex);
  assert.equal(room.chat[0].accountKey,ids[1]);assert.equal(room.chat[0].senderId,ids[1]);assert.equal(room.chat[0].isEditor,false);
  await send('one',ids[0]); // duplicate ACK cannot reattribute delivered text
  assert.equal((await db.query('select chat from public.voc_room')).rows[0].chat[0].author,'Рекс');
  await assert.rejects(send('spoof',ids[0]),/CHARACTER_NOT_FOUND/);
  await assert.rejects(as(db,ids[1],"select public.voc_apply_account('{}')"),/permission denied/);
  await assert.rejects(as(db,ids[1],"select public.voc_me_account()"),/permission denied/);
  await apply(db,ids[1],{type:'chat_msg',msgId:'legacy',message:{id:'legacy',text:'Старая вкладка'}});
  await apply(db,ids[1],{type:'disc_msg',msgId:'disc',characterId:rex,comment:{id:'disc',topicId:'topic',text:'Обсуждение'}});
  room=(await db.query('select * from public.voc_room')).rows[0];
  assert.equal(room.chat[1].author,'Игрок 1');assert.equal(room.chat[1].characterId,ids[1]);assert.equal(room.discussions[0].author,'Рекс');
  await apply(db,ids[1],{type:'vote',msgId:'vote-a',pollId:'poll',choice:'left',characterId:rex});
  await apply(db,ids[1],{type:'vote',msgId:'vote-b',pollId:'poll',choice:'right',characterId:ids[1]});
  assert.deepEqual((await db.query('select votes from public.voc_room')).rows[0].votes.poll,{[ids[1]]:'right'});
  await update(db,ids[1],rex,'Рекс','Главный редактор');
  await assert.rejects(apply(db,ids[1],{type:'votes_reset',msgId:'escalate',pollId:'poll',characterId:rex}),/EDITOR_REQUIRED/);
  await assert.rejects(apply(db,ids[2],{type:'chat_delete',msgId:'bad-delete',id:'one'}),/FORBIDDEN/);
  await apply(db,ids[1],{type:'chat_delete',msgId:'own-delete',id:'one',characterId:ids[1]});
  await as(db,ids[0],'select public.voc_moderate($1,true)',[ids[1]]);
  await assert.rejects(send('banned-alt'),/BANNED/);
  await assert.rejects(send('banned-main',ids[1]),/BANNED/);
  await assert.rejects(update(db,ids[1],rex,'Новое имя'),/BANNED/);
  await assert.rejects(characters(db,ids[1],'create',{username:'Обход'}),/BANNED/);
  assert.equal((await characters(db,ids[1])).characters.length,2);
 }finally{await db.close();}
});

const storage=()=>{const map=new Map();return {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};};
test('Characters transport + SQL: selection survives login, outbox freezes identity, profile saves target character, account stays stable',async()=>{
 const db=await fixture();let offline=false,latest;const store=storage();
 const fetch=async(url,options)=>{
  if(offline)throw Error('offline');
  const body=JSON.parse(options.body||'{}');
  try{
   let p;
   if(url.includes('/auth/v1/token'))p={access_token:'player',refresh_token:'refresh',expires_at:9999999999,user:{id:ids[1],user_metadata:{username:'Игрок 1'}}};
   else if(url.endsWith('voc_me'))p=(await as(db,ids[1],'select public.voc_me($1,$2) as p',[body.p_username,body.p_role]))[0].p;
   else if(url.endsWith('voc_characters'))p=await characters(db,ids[1],body.p_action,body.p_data);
   else if(url.endsWith('voc_character_update'))p=(await as(db,ids[1],'select public.voc_character_update($1,$2,$3,$4,$5,$6) as p',[body.p_id,body.p_username,body.p_bio,body.p_location,body.p_avatar_data,body.p_role]))[0].p;
   else if(url.endsWith('voc_access_me'))p=(await as(db,ids[1],'select public.voc_access_me() as p'))[0].p;
   else if(url.endsWith('voc_snapshot'))p=(await as(db,null,'select public.voc_snapshot($1) as p',[body.p_since]))[0].p;
   else if(url.endsWith('voc_apply'))p=await apply(db,ids[1],body.p_event);
   else if(url.endsWith('/logout'))p={};
   else throw Error('Unexpected '+url);
   return {ok:true,json:async()=>p};
  }catch(error){return {ok:false,status:400,json:async()=>({message:error.message})};}
 };
 const make=()=>createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{user:u=>latest=u,snapshot(){},status(){}},{fetch,storage:store,now:Date.now});
 try{
  const api=make();await api.auth({email:'one@test.invalid',password:'password'});
  const original=latest.key;await api.createCharacter('Рекс');const rex=latest.characterId;
  assert.equal(latest.key,original);assert.equal(latest.accessRole,'member');
  offline=true;api.send({type:'chat_msg',msgId:'queued',message:{id:'queued',text:'От Рекса'}});await new Promise(r=>setImmediate(r));
  assert.equal(api.pendingCount,1);assert.match(api.exportPending(),new RegExp(rex));
  offline=false;await api.selectCharacter(original);assert.equal(api.pendingCount,1);
  await api.sync();assert.equal(api.pendingCount,0);
  assert.equal((await db.query('select chat from public.voc_room')).rows[0].chat[0].characterId,rex);
  await api.selectCharacter(rex);
  await api.saveProfile({username:'Капитан Рекс',role:'ВАР',bio:'Клон',location:'Камино',avatarData:''});
  assert.equal(latest.key,original);assert.equal(latest.characterId,rex);assert.equal(latest.username,'Капитан Рекс');
  const restored=make();await restored.start();assert.equal(latest.characterId,rex);assert.equal(latest.username,'Капитан Рекс');
  await restored.logout();assert.equal(latest,null);
 }finally{await db.close();}
});

test('Characters transport: late selection/save cannot replace a newer character or logged-out user',async()=>{
 const original={key:ids[1],username:'Игрок',role:'Гражданин',accessRole:'member',isAdmin:false};
 const altId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const rows=[original,{...original,key:altId,username:'Рекс'}];
 let latest,releaseSave,releaseList,holdList=false;
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},
 {user:u=>latest=u,snapshot(){},status(){}},{storage:storage(),now:Date.now,fetch:async(url)=>{
  let result;
  if(url.includes('/auth/v1/token'))result={access_token:'player',expires_at:9999999999,user:{id:ids[1]}};
  else if(url.endsWith('voc_me'))result=original;
  else if(url.endsWith('voc_characters')){
   if(holdList)await new Promise(r=>releaseList=r);
   result={characters:rows,limit:3};
  }else if(url.endsWith('voc_character_update')){
   await new Promise(r=>releaseSave=r);result={...original,characterId:altId,username:'Поздний Рекс'};
  }else if(url.endsWith('voc_snapshot'))result={state:{version:4,articles:{},postOrder:[]},stateRevision:0,cloudRevision:1};
  else if(url.endsWith('/logout'))result={};
  else throw Error('Unexpected '+url);
  return {ok:true,json:async()=>result};
 }});
 await api.auth({email:'one@test.invalid',password:'password'});await api.selectCharacter(altId);
 const save=api.saveProfile({username:'Поздний Рекс',bio:'',location:'',avatarData:''});
 await new Promise(r=>setImmediate(r));await api.selectCharacter(ids[1]);
 releaseSave();await assert.rejects(save,/персонаж/);assert.equal(latest.characterId,ids[1]);
 holdList=true;const switchPending=api.selectCharacter(altId);await new Promise(r=>setImmediate(r));
 await api.logout();releaseList();await assert.rejects(switchPending,/Аккаунт изменился/);assert.equal(latest,null);
});
