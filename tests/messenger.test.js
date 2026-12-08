const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444'];let seq=0;const uuid=()=>`bbbbbbbb-bbbb-4bbb-8bbb-${String(++seq).padStart(12,'0')}`;
async function as(db,id,sql,args=[]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);await db.exec('set role '+(id?'authenticated':'anon'));try{return (await db.query(sql,args)).rows;}finally{await db.exec('reset role');}}
async function fixture(){const db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [n,id]of ids.entries()){await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',[['Dofri Sanders','Рекс','Рейна','Бейл Органа'][n]]);}
 await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);for(const f of ['roles','characters','achievements','social','messenger'])await db.exec(fs.readFileSync('cloud/'+f+'.sql','utf8'));return db;}
const dm=async(db,id,action,data={})=>(await as(db,id,'select public.voc_dm($1,$2::jsonb) as p',[action,JSON.stringify({character:id,...data})]))[0].p;
const create=(db,id=ids[0],extra={})=>dm(db,id,'group_create',{title:'Редакция',members:[ids[1],ids[2]],requestId:uuid(),...extra});

test('Messenger SQL: literal authenticated people search, privacy, old direct chats remain accessible and upgrade is repeatable',async()=>{
 const db=await fixture();try{
  await assert.rejects(dm(db,null,'search',{query:'Ре',character:ids[0]}),/permission denied/);
  assert.deepEqual((await dm(db,ids[0],'search',{query:'Р'})).people,[]);
  const found=(await dm(db,ids[0],'search',{query:'ре'})).people;assert.equal(found.length,2);assert.ok(found.every(p=>!('account_id'in p)&&!('email'in p)&&!('bio'in p)));assert.equal((await dm(db,ids[1],'search',{query:'Рекс'})).people.length,0);
  assert.equal((await dm(db,ids[0],'search',{query:'%_'})).people.length,0);
  const direct=await dm(db,ids[0],'open',{peer:ids[1]});const msg={thread:direct.id,text:'Прежняя переписка на месте',requestId:uuid()};await dm(db,ids[0],'send',msg);
  const group=await create(db);assert.equal((await dm(db,ids[0],'inbox')).threads.length,2);
  await db.exec(fs.readFileSync('cloud/messenger.sql','utf8'));assert.equal((await dm(db,ids[1],'history',{thread:direct.id})).messages[0].text,msg.text);assert.equal((await dm(db,ids[0],'group_history',{thread:group.id})).members.length,3);
  await assert.rejects(as(db,ids[0],"select voc_private.dm_direct_base('inbox','{}')"),/permission denied/);
  for(const table of ['dm_groups','dm_group_members','dm_group_messages'])await assert.rejects(as(db,ids[0],'select * from voc_private.'+table),/permission denied/);
 }finally{await db.close();}
});

test('Messenger SQL: groups membership/authorship, no IDOR or alternate-character access, send replay, unread and leave/rejoin',async()=>{
 const db=await fixture();try{
  const request=uuid(),payload={title:'Сенат',members:[ids[1],ids[2]],requestId:request};const group=await dm(db,ids[0],'group_create',payload);assert.equal(group.kind,'group');assert.equal((await dm(db,ids[0],'group_create',payload)).id,group.id);
  await assert.rejects(dm(db,ids[3],'group_history',{thread:group.id}),/DM_FORBIDDEN/);await assert.rejects(dm(db,ids[3],'group_send',{thread:group.id,text:'Не участник',requestId:uuid()}),/DM_FORBIDDEN/);
  await assert.rejects(dm(db,ids[0],'group_history',{thread:group.id,character:ids[1]}),/DM_FORBIDDEN/);
  const alt=(await as(db,ids[1],"select public.voc_characters('create',$1::jsonb) as p",[JSON.stringify({username:'Второй Рекс'})]))[0].p.createdId;
  await assert.rejects(dm(db,ids[1],'group_history',{thread:group.id,character:alt}),/DM_FORBIDDEN/);
  assert.equal((await dm(db,ids[1],'inbox',{character:alt})).threads.length,0);
  const packet={thread:group.id,text:'<img src=x> Только участникам группы',requestId:uuid(),sender_account:ids[3]};const ack=await dm(db,ids[1],'group_send',packet);assert.equal((await dm(db,ids[1],'group_send',packet)).seq,ack.seq);
  await assert.rejects(dm(db,ids[1],'group_send',{...packet,text:'Подмена'}),/DM_REQUEST_CONFLICT/);
  assert.equal((await dm(db,ids[0],'inbox')).threads.find(t=>t.id===group.id).unread,1);
  const history=await dm(db,ids[0],'group_history',{thread:group.id});assert.equal(history.messages[0].sender.id,ids[1]);assert.equal(history.messages[0].mine,false);assert.equal(history.messages[0].text,packet.text);assert.equal(history.isOwner,true);
  assert.ok(!JSON.stringify(history).includes('sender_account'));assert.equal((await dm(db,ids[0],'inbox')).threads[0].unread,0);
  assert.ok(!JSON.stringify((await as(db,null,'select public.voc_snapshot() as p'))[0].p).includes('Только участникам'));
  await dm(db,ids[1],'group_leave',{thread:group.id});await assert.rejects(dm(db,ids[1],'group_history',{thread:group.id}),/DM_FORBIDDEN/);
  await dm(db,ids[0],'group_add',{thread:group.id,members:[ids[1]]});assert.equal((await dm(db,ids[1],'group_history',{thread:group.id})).messages.length,1);
  const own=(await as(db,ids[1],'select public.voc_achievements() as p'))[0].p;assert.equal(own.progress.chat,0);
 }finally{await db.close();}
});

test('Messenger SQL: owner-only invites, no duplicate accounts, block and ban safeguards, owner succession',async()=>{
 const db=await fixture();try{
  await assert.rejects(create(db,ids[0],{members:[ids[1]]}),/GROUP_INVALID/);
  await assert.rejects(create(db,ids[0],{members:[ids[0],ids[1]]}),/GROUP_MEMBERS/);
  const group=await create(db);await assert.rejects(dm(db,ids[1],'group_add',{thread:group.id,members:[ids[3]]}),/DM_FORBIDDEN/);
  await assert.rejects(dm(db,ids[0],'group_add',{thread:group.id,members:[ids[1]]}),/GROUP_MEMBERS/);
  const direct=await dm(db,ids[1],'open',{peer:ids[3]});await dm(db,ids[1],'block',{thread:direct.id});
  await assert.rejects(dm(db,ids[0],'group_add',{thread:group.id,members:[ids[3]]}),/DM_UNAVAILABLE/);
  assert.equal((await dm(db,ids[3],'search',{query:'Рекс'})).people.length,0);
  await dm(db,ids[1],'unblock',{thread:direct.id});await dm(db,ids[0],'group_add',{thread:group.id,members:[ids[3]]});
  await as(db,ids[0],'select public.voc_moderate($1,true)',[ids[3]]);await assert.rejects(dm(db,ids[3],'group_send',{thread:group.id,text:'Забанен',requestId:uuid()}),/DM_UNAVAILABLE/);
  assert.equal((await dm(db,ids[3],'group_history',{thread:group.id})).canSend,false);
  await dm(db,ids[0],'group_leave',{thread:group.id});await assert.rejects(dm(db,ids[0],'group_add',{thread:group.id,members:[ids[3]]}),/DM_FORBIDDEN/);
  assert.equal((await dm(db,ids[1],'group_history',{thread:group.id})).isOwner,true);
  const extras=[];for(let n=0;n<17;n++){const id=uuid();extras.push(id);await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',['Дополнительный '+n]);}
  await dm(db,ids[1],'group_add',{thread:group.id,members:extras});assert.equal((await dm(db,ids[1],'group_history',{thread:group.id})).members.length,20);
  await assert.rejects(dm(db,ids[1],'group_add',{thread:group.id,members:[ids[0]]}),/GROUP_FULL/);

 }finally{await db.close();}
});

test('Messenger SQL: shared direct/group limits, stable pagination and request namespace protection',async()=>{
 const db=await fixture();try{
  const group=await create(db);const direct=await dm(db,ids[0],'open',{peer:ids[1]});const request=uuid();await dm(db,ids[0],'group_send',{thread:group.id,text:'Первая запись группы',requestId:request});
  await assert.rejects(dm(db,ids[0],'send',{thread:direct.id,text:'Слишком быстро',requestId:uuid()}),/DM_RATE_LIMIT/);
  await assert.rejects(dm(db,ids[0],'send',{thread:direct.id,text:'Одинаковый request',requestId:request}),/DM_REQUEST_CONFLICT/);
  await db.exec("update voc_private.dm_group_messages set created_at=now()-interval '1 hour'");
  for(let n=0;n<55;n++)await db.query('insert into voc_private.dm_group_messages(group_id,sender_account,sender_character,request_id,text,created_at) values($1,$2,$2,$3,$4,now()-interval \'1 hour\')',[group.id,ids[1],uuid(),'История группы '+n]);
  const recent=await dm(db,ids[0],'group_history',{thread:group.id});assert.equal(recent.messages.length,50);assert.equal(recent.hasOlder,true);
  const older=await dm(db,ids[0],'group_history',{thread:group.id,before:recent.messages[0].seq});assert.equal(older.messages.length,6);assert.equal(older.hasOlder,false);
  await db.query("insert into voc_private.dm_group_messages(group_id,sender_account,sender_character,request_id,text,created_at) select $1,$2,$2,gen_random_uuid(),'Лимит',now()-interval '1 hour' from generate_series(1,199)",[group.id,ids[0]]);
  await assert.rejects(dm(db,ids[0],'send',{thread:direct.id,text:'Общий предел',requestId:uuid()}),/DM_DAILY_LIMIT/);
 }finally{await db.close();}
});
