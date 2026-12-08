const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');const createCloud=require('../vendor/cloud-sync');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
let nonce=0;const uuid=()=>`aaaaaaaa-aaaa-4aaa-8aaa-${String(++nonce).padStart(12,'0')}`;
async function as(db,uid,query,args=[]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);await db.exec('set role '+(uid?'authenticated':'anon'));try{return (await db.query(query,args)).rows;}finally{await db.exec('reset role');}}
async function fixture(){
 const db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));for(const [n,id]of ids.entries()){await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',[n?'Игрок '+n:'Dofri Sanders']);}
 await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);for(const name of ['roles','characters','achievements','social'])await db.exec(fs.readFileSync('cloud/'+name+'.sql','utf8'));
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify({version:4,articles:{one:{title:'Оцените'}},postOrder:['one'],discussionTopics:[{id:'topic-main'}],bannedUsers:{}})]);return db;
}
const dm=async(db,uid,action,data={})=>(await as(db,uid,'select public.voc_dm($1,$2::jsonb) as p',[action,JSON.stringify({character:uid,...data})]))[0].p;
const rate=async(db,uid,action='get',data={post:'one'})=>(await as(db,uid,'select public.voc_ratings($1,$2::jsonb) as p',[action,JSON.stringify(data)]))[0].p;
const badges=async(db,uid)=>(await as(db,uid,'select public.voc_achievements() as p'))[0].p;

test('DM SQL: private character conversations, no IDOR/impersonation, unread history, paging, request replay and rate limits',async()=>{
 const db=await fixture();try{
  await assert.rejects(dm(db,null,'inbox',{character:ids[1]}),/permission denied/);
  for(const table of ['dm_threads','dm_messages','dm_blocks'])await assert.rejects(as(db,ids[0],'select * from voc_private.'+table),/permission denied/);
  const first=await dm(db,ids[1],'open',{peer:ids[2]});assert.equal(first.peer.id,ids[2]);
  assert.equal((await dm(db,ids[2],'open',{peer:ids[1]})).id,first.id,'canonical thread pair');
  await assert.rejects(dm(db,ids[1],'open',{character:ids[0],peer:ids[2]}),/DM_FORBIDDEN/);
  await assert.rejects(dm(db,ids[1],'open',{peer:ids[1]}),/DM_UNAVAILABLE/);
  const packet={thread:first.id,text:'<img src=x onerror=alert(1)> — это обычный текст',requestId:uuid(),sender_account:ids[0],sender_character:ids[0]};
  const sent=await dm(db,ids[1],'send',packet);assert.equal(sent.ok,true);
  assert.equal((await dm(db,ids[1],'send',packet)).seq,sent.seq,'lost ACK must not duplicate');
  await assert.rejects(dm(db,ids[1],'send',{...packet,text:'changed'}),/DM_REQUEST_CONFLICT/);
  await assert.rejects(dm(db,ids[1],'send',{...packet,requestId:uuid()}),/DM_RATE_LIMIT/);
  const inbox=await dm(db,ids[2],'inbox');assert.equal(inbox.threads[0].unread,1);assert.ok(!JSON.stringify(inbox).includes('owner_'));
  await assert.rejects(dm(db,ids[0],'history',{thread:first.id}),/DM_FORBIDDEN/);
  await assert.rejects(dm(db,ids[0],'send',{thread:first.id,text:'Взлом',requestId:uuid()}),/DM_FORBIDDEN/);
  assert.equal((await dm(db,ids[0],'inbox')).threads.length,0);
  const history=await dm(db,ids[2],'history',{thread:first.id});assert.equal(history.messages[0].mine,false);assert.equal(history.messages[0].text,packet.text);assert.equal(history.peer.id,ids[1]);
  assert.equal((await dm(db,ids[2],'inbox')).threads[0].unread,0);
  const stored=(await db.query('select * from voc_private.dm_messages')).rows[0];assert.equal(stored.sender_account,ids[1]);assert.equal(stored.sender_character,ids[1]);
  const snapshot=(await as(db,null,'select public.voc_snapshot() as p'))[0].p;assert.ok(!JSON.stringify(snapshot).includes('onerror'));
  assert.equal((await badges(db,ids[1])).progress.chat,0,'private messages give no achievements');
  // Seed enough server rows to exercise chronological 50-message pages.
  for(let i=0;i<54;i++)await db.query('insert into voc_private.dm_messages(thread_id,sender_account,sender_character,request_id,text) values($1,$2,$2,$3,$4)',[first.id,ids[1],uuid(),'История '+i]);
  const last=await dm(db,ids[2],'history',{thread:first.id});assert.equal(last.messages.length,50);assert.equal(last.hasOlder,true);
  const older=await dm(db,ids[2],'history',{thread:first.id,before:last.messages[0].seq});assert.equal(older.messages.length,5);assert.equal(older.hasOlder,false);
  assert.ok(BigInt(older.messages.at(-1).seq)<BigInt(last.messages[0].seq));
  await db.exec(fs.readFileSync('cloud/social.sql','utf8'));assert.equal((await dm(db,ids[2],'history',{thread:first.id})).messages.length,50);
  await db.query("insert into voc_private.dm_messages(thread_id,sender_account,sender_character,request_id,text,created_at) select $1,$2,$2,gen_random_uuid(),'Лимит дня',now()-interval '1 hour' from generate_series(1,200)",[first.id,ids[1]]);
  await db.exec("update voc_private.dm_messages set created_at=now()-interval '1 hour'");
  await assert.rejects(dm(db,ids[1],'send',{thread:first.id,text:'Сверх лимита дня',requestId:uuid()}),/DM_DAILY_LIMIT/);
 }finally{await db.close();}
});

test('DM SQL: account-wide blocking and bans across characters, no self-chat via alternate, independent character inboxes',async()=>{
 const db=await fixture();try{
  const alt=(await as(db,ids[1],"select public.voc_characters('create',$1::jsonb) as p",[JSON.stringify({username:'Рекс'})]))[0].p.createdId;
  const thread=await dm(db,ids[1],'open',{peer:ids[2]});
  assert.equal((await dm(db,ids[1],'inbox',{character:alt})).threads.length,0);
  await assert.rejects(dm(db,ids[1],'history',{thread:thread.id,character:alt}),/DM_FORBIDDEN/);
  await assert.rejects(dm(db,ids[1],'open',{character:alt,peer:ids[1]}),/DM_UNAVAILABLE/);
  await dm(db,ids[2],'block',{thread:thread.id});
  await assert.rejects(dm(db,ids[1],'send',{thread:thread.id,text:'Не обойти блок',requestId:uuid()}),/DM_UNAVAILABLE/);
  await assert.rejects(dm(db,ids[1],'open',{character:alt,peer:ids[2]}),/DM_UNAVAILABLE/);
  assert.equal((await dm(db,ids[2],'history',{thread:thread.id})).blockedByMe,true);
  await dm(db,ids[1],'unblock',{thread:thread.id});assert.equal((await dm(db,ids[1],'history',{thread:thread.id})).canSend,false,'cannot remove peer block');
  await dm(db,ids[2],'unblock',{thread:thread.id});assert.equal((await dm(db,ids[1],'history',{thread:thread.id})).canSend,true);
  await as(db,ids[0],'select public.voc_moderate($1,true)',[ids[1]]);
  await assert.rejects(dm(db,ids[1],'send',{thread:thread.id,text:'Забанен',requestId:uuid()}),/DM_UNAVAILABLE/);
  await assert.rejects(dm(db,ids[1],'open',{character:alt,peer:ids[2]}),/DM_UNAVAILABLE/);
  assert.ok(Array.isArray((await dm(db,ids[1],'history',{thread:thread.id})).messages),'read history survives ban');
 }finally{await db.close();}
});

test('Ratings SQL: one account one assessment, change/clear/idempotency, guest aggregates only, existence and ban checks',async()=>{
 const db=await fixture();try{
  const before=(await db.query('select state_revision from public.voc_room')).rows[0].state_revision;
  assert.deepEqual(await rate(db,null),{post:'one',likes:0,dislikes:0,mine:0});
  await assert.rejects(rate(db,null,'set',{post:'one',value:1}),/LOGIN_REQUIRED/);
  assert.equal((await rate(db,ids[1],'set',{post:'one',value:1,account_id:ids[2]})).likes,1);
  assert.equal((await rate(db,ids[1],'set',{post:'one',value:1})).likes,1);
  const changed=await rate(db,ids[1],'set',{post:'one',value:-1});assert.equal(changed.likes,0);assert.equal(changed.dislikes,1);assert.equal(changed.mine,-1);
  assert.equal((await rate(db,null)).mine,0);assert.ok(!JSON.stringify(await rate(db,null)).includes(ids[1]));
  await rate(db,ids[2],'set',{post:'one',value:1});assert.equal((await rate(db,null)).likes,1);
  assert.equal((await rate(db,ids[1],'set',{post:'one',value:0})).dislikes,0);
  await assert.rejects(rate(db,ids[1],'set',{post:'missing',value:1}),/POST_NOT_FOUND/);
  await assert.rejects(rate(db,ids[1],'set',{post:'one',value:10}),/RATING_INVALID/);
  await as(db,ids[0],'select public.voc_moderate($1,true)',[ids[1]]);await assert.rejects(rate(db,ids[1],'set',{post:'one',value:1}),/BANNED/);
  // Only moderation, not ratings, changed editorial revision.
  assert.equal(Number((await db.query('select state_revision from public.voc_room')).rows[0].state_revision),Number(before)+1);
  await assert.rejects(as(db,ids[1],'select * from voc_private.post_ratings'),/permission denied/);
 }finally{await db.close();}
});

test('Activity SQL: credited public chat/comments only, length/repetition/minute/day caps, character-wrapper dedup, permanent thresholds',async()=>{
 const db=await fixture();try{
  let n=0;const send=async(text,kind='chat',extra={})=>as(db,ids[1],'select public.voc_apply($1::jsonb,0)',[JSON.stringify({type:kind==='chat'?'chat_msg':'disc_msg',msgId:'activity-'+(++n),...extra,[kind==='chat'?'message':'comment']:{id:'activity-'+n,text,topicId:'topic-main'}})]);
  const allow=()=>db.exec("update voc_private.activity_totals set last_at=now()-interval '2 minutes'");
  await send('Коротко');assert.equal((await badges(db,ids[1])).progress.chat,0);
  await send('Достаточно длинное и полезное сообщение о Республике');assert.equal((await badges(db,ids[1])).progress.chat,1);
  await send('Ещё одна реплика подряд не даст новый прогресс');assert.equal((await badges(db,ids[1])).progress.chat,1);
  await allow();await send('Достаточно длинное и полезное сообщение о Республике');assert.equal((await badges(db,ids[1])).progress.chat,1);
  for(let i=2;i<=10;i++){await allow();await send('Уникальная развёрнутая реплика номер '+i);}
  assert.ok((await badges(db,ids[1])).earned.some(b=>b.id==='chat_10'));
  for(let i=1;i<=5;i++){await allow();await send('Комментарий к событиям, содержательная запись '+i,'comments');}
  let result=await badges(db,ids[1]);assert.equal(result.progress.comments,5);assert.ok(result.earned.some(b=>b.id==='comments_5'));
  const total=result.progress.chat;
  await db.exec("update voc_private.activity_totals set daily=20,last_at=now()-interval '2 minutes' where kind='chat'");
  await send('Превышен дневной лимит зачтённых сообщений');assert.equal((await badges(db,ids[1])).progress.chat,total);
  await db.exec(fs.readFileSync('cloud/social.sql','utf8'));result=await badges(db,ids[1]);assert.ok(result.earned.some(b=>b.id==='chat_10'));assert.equal(result.progress.chat,total);
  // A new UTC day resets the daily cap, not the lifetime counter.
  await db.exec("update voc_private.activity_totals set day=current_date-1,daily=20,last_at=now()-interval '2 minutes' where kind='chat'");
  await send('Первое зачтённое сообщение нового расчётного дня');assert.equal((await badges(db,ids[1])).progress.chat,total+1);
  for(const [kind,previous,expected]of [['chat',49,'chat_50'],['chat',149,'chat_150'],['comments',24,'comments_25'],['comments',99,'comments_100']]){
   await db.query("update voc_private.activity_totals set total=$1,daily=0,last_at=now()-interval '2 minutes' where kind=$2",[previous,kind]);
   await send('Проверка следующего порога достижения '+expected,kind);assert.ok((await badges(db,ids[1])).earned.some(b=>b.id===expected));
  }
  await assert.rejects(as(db,ids[1],"update voc_private.activity_totals set total=10000"),/permission denied/);
 }finally{await db.close();}
});

test('Social transport: bound character/JWT, no private outbox/storage/broadcast, public rating reads and stale identity guard',async()=>{
 const values=new Map(),calls=[];let latest,release,hold=false,commits=0;
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},
 {user:u=>latest=u,snapshot(){},status(){},committed(){commits++;}},
 {now:Date.now,storage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},fetch:async(url,options)=>{
  const body=JSON.parse(options.body||'{}');calls.push({url,body,headers:options.headers});let result;
  if(url.includes('/auth/v1/token'))result={access_token:'valid-token',expires_at:9999999999,user:{id:ids[1]}};
  else if(url.endsWith('voc_me'))result={key:ids[1],username:'Игрок',accessRole:'member'};
  else if(url.endsWith('voc_snapshot'))result={state:{articles:{}},stateRevision:0,cloudRevision:0};
  else if(url.endsWith('voc_dm')){if(hold)await new Promise(r=>release=r);result={ok:true,id:body.p_data.requestId||'thread',messages:[]};}
  else if(url.endsWith('voc_ratings'))result={post:body.p_data.post,likes:1,dislikes:0,mine:options.headers.Authorization?1:0};
  else if(url.endsWith('/logout'))result={};else throw Error('Unexpected '+url);
  return {ok:true,json:async()=>result};
 }});
 await api.ratings('one');assert.ok(!calls.at(-1).headers.Authorization);
 await api.auth({email:'test@example.invalid',password:'password'});
 await api.dm('send',{character:ids[0],thread:'thread',text:'PRIVATE SENTINEL',requestId:uuid()});
 const sent=calls.find(c=>c.url.endsWith('voc_dm'));assert.equal(sent.body.p_data.character,ids[1]);assert.equal(sent.headers.Authorization,'Bearer valid-token');assert.equal(commits,0);assert.equal(api.pendingCount,0);assert.ok(!JSON.stringify([...values.values()]).includes('PRIVATE SENTINEL'));
 await api.ratings('one',1);assert.equal(calls.at(-1).headers.Authorization,'Bearer valid-token');
 hold=true;const pending=api.dm('history',{thread:'thread'});await new Promise(setImmediate);await api.logout();release();await assert.rejects(pending,/персонаж изменился/);assert.equal(latest,null);
});
