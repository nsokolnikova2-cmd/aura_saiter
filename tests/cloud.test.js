const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const createCloud = require('../vendor/cloud-sync');
const root = path.join(__dirname, '..');
const admin = '11111111-1111-4111-8111-111111111111';
const reader = '22222222-2222-4222-8222-222222222222';
const third = '33333333-3333-4333-8333-333333333333';

async function database() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    insert into auth.users values ('${admin}'),('${reader}'),('${third}');`);
  await db.exec(fs.readFileSync(path.join(root, 'cloud/schema.sql'), 'utf8'));
  return db;
}
async function as(db, uid, sql, args = []) {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [uid || '']);
  await db.exec('set role ' + (uid ? 'authenticated' : 'anon'));
  try { return (await db.query(sql, args)).rows; }
  finally { await db.exec('reset role'); }
}
const initial = JSON.parse(fs.readFileSync(path.join(root, 'state.json')));

test('Supabase SQL: RLS, ownership, admin-only publication, atomic revisions, retry, late join', async () => {
  const db = await database();
  try {
    await assert.rejects(as(db, null, 'select * from public.voc_room'), /permission denied/);
    await assert.rejects(as(db, reader, 'update public.voc_profiles set is_admin=true'), /permission denied/);
    await as(db, admin, "select public.voc_me('Редакция','Сенат')");
    await as(db, reader, "select public.voc_me('Читатель','Гвардия')");
    await assert.rejects(as(db, third, "select public.voc_me('ЧИТАТЕЛЬ','Сенат')"), /unique/);
    // Only the project owner can run this in SQL Editor, never the browser.
    await db.query('update public.voc_profiles set is_admin=true where id=$1', [admin]);
    const apply = async (uid, ev, expected = 0) => (await as(db, uid, 'select public.voc_apply($1::jsonb,$2) as result', [JSON.stringify(ev), expected]))[0].result;
    await assert.rejects(apply(reader, { type:'state_commit', msgId:'bad', state:initial }), /ADMIN_REQUIRED/);
    const published = await apply(admin, { type:'state_commit', msgId:'pub-1', state:initial });
    assert.equal(published.stateRevision, 1);
    await assert.rejects(apply(admin, { type:'state_commit', msgId:'stale', state:initial }), /STATE_CONFLICT/);
    await apply(reader, { type:'chat_msg', msgId:'m1', message:{ id:'hello',text:'Привет',author:'Поддельный админ',isEditor:true,accountKey:admin } });
    await apply(reader, { type:'chat_msg', msgId:'m1', message:{ id:'hello',text:'Повтор' } });
    let snap = (await as(db, null, 'select public.voc_snapshot() as result'))[0].result;
    assert.equal(snap.chat.length, 1);
    assert.equal(snap.chat[0].author, 'Читатель');
    assert.equal(snap.chat[0].accountKey, reader);
    assert.equal(snap.chat[0].isEditor, false);
    assert.ok(!snap.state.pinHash);
    assert.ok(!JSON.stringify(snap).includes('passHash'));
    await as(db, third, "select public.voc_me('Третий','Гражданин')");
    await assert.rejects(apply(third, {type:'chat_delete',msgId:'steal',id:'hello'}), /FORBIDDEN/);
    await apply(reader, {type:'chat_delete',msgId:'delete',id:'hello'});
    await apply(reader, {type:'chat_msg',msgId:'resurrect',message:{id:'hello',text:'Я вернулся'}});
    snap = (await as(db, null, 'select public.voc_snapshot() as result'))[0].result;
    assert.equal(snap.chat.length, 0);
    assert.ok(snap.deletedChatIds.hello);
    assert.equal(snap.state.postOrder.length, 8);
    const unchanged = (await as(db, null, 'select public.voc_snapshot($1) as result', [snap.cloudRevision]))[0].result;
    assert.deepEqual(unchanged, { unchanged: true, cloudRevision: snap.cloudRevision });
    await assert.rejects(apply(admin, {type:'state_commit',msgId:'invalid-state',state:{articles:{},postOrder:[]}}, 1), /INVALID_STATE/);
    await assert.rejects(as(db, null, 'select public.voc_apply($1::jsonb,0)', [JSON.stringify({})]), /permission denied/);
  } finally { await db.close(); }
});

test('cloud transport: two clients share actual SQL, durable retry, role validation and conflict handling', async () => {
  const db = await database();
  try {
    const storage = () => { const data = new Map(); return { getItem:k=>data.get(k), setItem:(k,v)=>data.set(k,v) }; };
    let offline = false, dropAck = false;
    const fakeFetch = async (url, opts) => {
      if (offline) throw new Error('offline');
      const body = JSON.parse(opts.body);
      const uid = opts.headers.Authorization === 'Bearer admin-token' ? admin : opts.headers.Authorization === 'Bearer reader-token' ? reader : null;
      try {
        let result;
        if (url.includes('/auth/v1/token')) result = { access_token:body.email==='admin@example.test'?'admin-token':'reader-token',refresh_token:'refresh', expires_at:9999999999,user:{user_metadata:{username:body.email.startsWith('admin')?'Редакция':'Читатель'}} };
        else if (url.endsWith('voc_me')) result = (await as(db,uid,'select public.voc_me($1,$2) as value',[body.p_username,body.p_role]))[0].value;
        else if (url.endsWith('voc_snapshot')) result = (await as(db,null,'select public.voc_snapshot($1) as value',[body.p_since ?? -1]))[0].value;
        else if (url.endsWith('voc_apply')) result = (await as(db,uid,'select public.voc_apply($1::jsonb,$2) as value',[JSON.stringify(body.p_event),body.p_expected]))[0].value;
        else result = {};
        if (url.endsWith('voc_apply') && dropAck) { dropAck=false; throw new Error('ack-lost'); }
        return {ok:true,json:async()=>result};
      } catch (err) { return {ok:false,status:400,json:async()=>({message:err.message})}; }
    };
    function client(store = storage()) {
      const snapshots = [], statuses = [];
      let user;
      const api = createCloud({ url:'https://project.supabase.co',publishableKey:'public-test' }, {
        snapshot:s=>snapshots.push(s),status:s=>statuses.push(s),user:u=>{user=u;}
      }, { fetch:fakeFetch,storage:store,now:()=>Date.now() });
      return {api,snapshots,statuses,store,get user(){return user;}};
    }
    const a=client(), b=client();
    await a.api.auth({email:'admin@example.test',password:'not-real',username:'Редакция',register:false});
    await db.query('update public.voc_profiles set is_admin=true where id=$1',[admin]);
    await b.api.auth({email:'reader@example.test',password:'not-real',username:'Читатель',register:false});
    // send schedules sync; explicit wait until its acknowledgement reaches durable SQL
    async function wait(c, check) { for(let i=0;i<100;i++){await c.api.sync();if(check()) return;await new Promise(r=>setTimeout(r,5));}assert.fail(c.statuses.at(-1)); }
    a.api.send({type:'state_commit',msgId:'publish',state:initial});
    await wait(a,()=>a.snapshots.at(-1)?.stateRevision===1);
    await b.api.sync();
    assert.equal(b.snapshots.at(-1).state.postOrder.length,8);
    offline=true;
    b.api.send({type:'chat_msg',msgId:'offline',message:{id:'b-message',text:'Доставка после сбоя'}});
    await wait(b,()=>b.statuses.some(s=>s.includes('offline')));
    assert.ok(b.api.exportPending().includes('b-message'));
    offline=false;
    const reloaded=client(b.store);
    await reloaded.api.start();
    await a.api.sync();
    assert.equal(a.snapshots.at(-1).chat[0].text,'Доставка после сбоя');
    assert.equal(JSON.parse(reloaded.api.exportPending()).length,0);
    const staleEditor = client();
    await staleEditor.api.auth({email:'admin@example.test',password:'not-real',username:'Редакция',register:false});
    dropAck=true;
    reloaded.api.send({type:'chat_msg',msgId:'lost-ack',message:{id:'one-copy',text:'Одно сообщение, две попытки'}});
    await wait(reloaded,()=>reloaded.statuses.some(s=>s.includes('ack-lost')));
    await reloaded.api.sync();
    await a.api.sync();
    assert.equal(a.snapshots.at(-1).chat.filter(m=>m.id==='one-copy').length,1);
    // Client A publishes again while B still has old base. B's stale copy MUST NOT replace it.
    a.api.send({type:'state_commit',msgId:'second',state:{...initial,siteTitle:'Новая редакция'}});
    await wait(a,()=>a.snapshots.at(-1)?.stateRevision===2);
    staleEditor.api.send({type:'state_commit',msgId:'conflicting-editor',state:{...initial,siteTitle:'Затирание'}});
    await wait(staleEditor,()=>staleEditor.statuses.some(s=>s.includes('Конфликт')));
    assert.ok(staleEditor.api.exportPending().includes('conflicting-editor'));
    await staleEditor.api.discardPending();
    assert.equal(staleEditor.snapshots.at(-1).state.siteTitle,'Новая редакция');
    reloaded.api.send({type:'state_commit',msgId:'unauthorized',state:initial});
    await wait(reloaded,()=>reloaded.statuses.some(s=>s.includes('ADMIN_REQUIRED')));
    assert.ok(reloaded.api.exportPending().includes('unauthorized'));
  } finally { await db.close(); }
});

test('reject secret keys before any network call', () => {
  assert.throws(()=>createCloud({url:'https://project.supabase.co',publishableKey:'sb_secret_bad'},{}),/Секретный/);
  const jwt='a.'+Buffer.from(JSON.stringify({role:'service_role'})).toString('base64')+'.b';
  assert.throws(()=>createCloud({url:'https://project.supabase.co',publishableKey:jwt},{}),/service_role/);
});

test('publishable-key requests use apikey only until a user session is available', async () => {
  const values = new Map(), calls = [];
  const api = createCloud({url:'https://project.supabase.co/rest/v1/',publishableKey:'sb_publishable_test'}, {
    snapshot() {}, status() {}, user() {}
  }, {
    storage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},now:()=>Date.now(),
    fetch:async(url,options)=>{
      calls.push({url,headers:options.headers});
      let result;
      if (url.includes('/auth/v1/token')) result={access_token:'user-jwt',refresh_token:'refresh',expires_at:9999999999,user:{user_metadata:{username:'Читатель'}}};
      else if(url.endsWith('voc_me')) result={key:reader,username:'Читатель',isAdmin:false};
      else result={cloudRevision:0,stateRevision:0,chat:[]};
      return {ok:true,status:200,json:async()=>result};
    }
  });
  await api.start();
  assert.ok(calls.length);
  assert.equal(calls[0].url,'https://project.supabase.co/rest/v1/rpc/voc_snapshot');
  assert.ok(calls.every(c=>c.headers.apikey==='sb_publishable_test' && !c.headers.Authorization));
  await api.auth({email:'reader@example.test',password:'not-real',register:false});
  const authenticated=calls.find(c=>c.url.endsWith('voc_me'));
  assert.equal(authenticated.headers.Authorization,'Bearer user-jwt');
});

test('published cloud configuration contains only a project origin and publishable key', () => {
  const vm=require('node:vm');
  const context={window:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'sync-config.js'),'utf8'),context);
  const config=context.window.VOC_SYNC_CONFIG;
  assert.equal(new URL(config.supabase.url).pathname,'/');
  assert.ok(config.supabase.publishableKey.startsWith('sb_publishable_'));
  assert.equal(config.relayUrl,'');
});

test('new message during an in-flight poll is flushed without waiting for next polling tick', async () => {
  const store=new Map(); let release, hold=false, committed;
  const applied=[];
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'}, {
    user(){},snapshot(){},status(){},committed(){committed?.();}
  },{
    storage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},now:()=>Date.now(),
    fetch:async(url,options)=>{
      const body=JSON.parse(options.body);
      let result;
      if (url.includes('/auth/v1/token')) result={access_token:'user-token',refresh_token:'r',expires_at:9999999999,user:{id:reader,user_metadata:{username:'Читатель'}}};
      else if(url.endsWith('voc_me')) result={key:reader,username:'Читатель'};
      else if(url.endsWith('voc_apply')) {applied.push(body.p_event);result={ok:true,msgId:body.p_event.msgId,stateRevision:0};}
      else {if(hold){hold=false;await new Promise(r=>{release=r;});} result={cloudRevision:0,stateRevision:0,chat:[]};}
      return {ok:true,status:200,json:async()=>result};
    }
  });
  await api.auth({email:'reader@example.test',password:'not-real',register:false});
  hold=true;
  const polling=api.sync();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(typeof release,'function');
  const delivered=new Promise(resolve=>{committed=resolve;});
  api.send({type:'chat_msg',msgId:'while-polling',message:{id:'live',text:'Не ждать таймер'}});
  release();
  await polling;
  await delivered;
  assert.equal(applied.length,1);
  assert.equal(applied[0].msgId,'while-polling');
});

test('registration: confirmation state is not faked and public settings/resend do not need secrets', async () => {
  const storage=new Map(), calls=[]; let currentUser=null;
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'}, {
    user(u){currentUser=u;},snapshot(){},status(){}
  },{
    storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},now:()=>Date.now(),
    fetch:async(url,opts)=>{
      calls.push({url,opts});
      const result=url.endsWith('/settings')?{mailer_autoconfirm:false}:{};
      return {ok:true,status:200,json:async()=>result};
    }
  });
  assert.equal((await api.registrationInfo()).mailer_autoconfirm,false);
  assert.equal(calls[0].opts.method,'GET');
  assert.equal(calls[0].opts.body,undefined);
  const result=await api.auth({email:'new@example.test',password:'not-real',username:'Новый',register:true});
  assert.equal(result.confirmationRequired,true);
  assert.equal(currentUser,null,'do not pretend a confirmation-required registration has logged in');
  await api.resendConfirmation('new@example.test');
  assert.equal(calls.at(-1).url,'https://project.supabase.co/auth/v1/resend');
  assert.deepEqual(JSON.parse(calls.at(-1).opts.body),{type:'signup',email:'new@example.test'});
});

test('nickname collision can be repaired without creating a second Auth account', async () => {
  let collision=true, signups=0;
  const storage=new Map();
  const session={access_token:'user-token',refresh_token:'r',expires_at:9999999999,user:{id:reader,email:'new@example.test',user_metadata:{username:'Занято'}}};
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'}, {
    user(){},snapshot(){},status(){}
  },{
    storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},now:()=>Date.now(),
    fetch:async(url,opts)=>{
      let result;
      if(url.includes('/signup')){signups++;result=session;}
      else if(url.includes('/token')) result=session;
      else if(url.endsWith('voc_me')){
        if(collision) return {ok:false,status:409,json:async()=>({message:'duplicate key value violates unique constraint voc_username_unique'})};
        result={key:reader,username:JSON.parse(opts.body).p_username};
      } else result={cloudRevision:0,stateRevision:0,chat:[]};
      return {ok:true,status:200,json:async()=>result};
    }
  });
  const form={email:'new@example.test',password:'not-real',username:'Занято',register:true};
  await assert.rejects(api.auth(form),e=>e.needsNickname===true);
  collision=false;
  const result=await api.auth({...form,username:'Свободно'});
  assert.equal(signups,1);
  assert.equal(result.user.username,'Свободно');
});

test('polls SQL: account identity, two independent voters, replace/retract, dedup, admin-only reset and late join', async () => {
  const db=await database();
  try {
    for (const [uid,name] of [[admin,'Редактор'],[reader,'Первый'],[third,'Второй']]) {
      await as(db,uid,'select public.voc_me($1,$2)',[name,'Гражданин']);
    }
    await db.query('update public.voc_profiles set is_admin=true where id=$1',[admin]);
    const apply=async(uid,event,expected=0)=>(await as(db,uid,'select public.voc_apply($1::jsonb,$2) as result',[JSON.stringify(event),expected]))[0].result;
    await apply(admin,{type:'state_commit',msgId:'poll-publish',state:initial});
    const pollId=initial.articles['post-1'].issuePoll.id;
    await apply(reader,{type:'vote',msgId:'v1',pollId,voterId:admin,choice:'left'});
    await apply(reader,{type:'vote',msgId:'v1',pollId,voterId:admin,choice:'left'});
    await apply(third,{type:'vote',msgId:'v2',pollId,choice:'right'});
    const snapshot=async()=>(await as(db,null,'select public.voc_snapshot() as result'))[0].result;
    let snap=await snapshot();
    assert.deepEqual(snap.votes[pollId],{[reader]:'left',[third]:'right'});
    await apply(reader,{type:'vote',msgId:'v3',pollId,choice:'right'});
    snap=await snapshot();
    assert.equal(Object.keys(snap.votes[pollId]).length,2);
    assert.equal(snap.votes[pollId][reader],'right');
    await apply(reader,{type:'vote',msgId:'v4',pollId,choice:null});
    snap=await snapshot();
    assert.deepEqual(snap.votes[pollId],{[third]:'right'});
    await assert.rejects(apply(reader,{type:'votes_reset',msgId:'unauthorized-reset',pollId}),/ADMIN_REQUIRED/);
    await apply(admin,{type:'votes_reset',msgId:'reset',pollId});
    assert.equal((await snapshot()).votes[pollId],undefined);
    await assert.rejects(as(db,null,'select public.voc_apply($1::jsonb,0)',[JSON.stringify({type:'vote',pollId,choice:'left'})]),/permission denied/);
  } finally {await db.close();}
});

test('Storage SQL: public bucket limits, authenticated editor-only uploads and immutable objects', async () => {
  const db=await database();
  try {
    await db.exec(`create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text,name text);
      create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
      grant insert,select on storage.objects to authenticated;`);
    await db.exec(fs.readFileSync(path.join(root,'cloud/storage.sql'),'utf8'));
    for(const uid of [admin,reader]) await as(db,uid,'select public.voc_me($1,$2)',[uid===admin?'Редактор':'Читатель','Гражданин']);
    await db.query('update public.voc_profiles set is_admin=true where id=$1',[admin]);
    const bucket=(await db.query('select * from storage.buckets')).rows[0];
    assert.equal(Number(bucket.file_size_limit),50*1024*1024);
    assert.ok(bucket.public);
    assert.deepEqual(bucket.allowed_mime_types,['video/mp4','video/webm','video/ogg']);
    await assert.rejects(as(db,reader,'insert into storage.objects values($1,$2)',['voc-videos',reader+'/file.mp4']),/row-level security/);
    await assert.rejects(as(db,admin,'insert into storage.objects values($1,$2)',['voc-videos',reader+'/file.mp4']),/row-level security/);
    await as(db,admin,'insert into storage.objects values($1,$2)',['voc-videos',admin+'/file.mp4']);
    await assert.rejects(as(db,admin,'delete from storage.objects'),/permission denied/);
    await assert.rejects(as(db,null,'insert into storage.objects values($1,$2)',['voc-videos','anonymous/file.mp4']),/permission denied/);
  } finally {await db.close();}
});


test('Cloud: installed SQL accepts recovered persisted comment-before-topic outbox exactly once, preserving snapshots and other messages',async()=>{
 const db=await database();try{
  await as(db,admin,"select public.voc_me('Dofri Sanders','Сенат')");await db.query("update public.voc_profiles set is_admin=true where id=$1",[admin]);await db.exec(fs.readFileSync(path.join(root,'cloud/roles.sql'),'utf8'));await db.query("update public.voc_profiles set access_role='owner',is_admin=true where id=$1",[admin]);
  await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(initial)]);
  const topic={id:'topic-recovered',title:'Сохранённая тема',author:'Редакция',createdAt:Date.now()},state={...structuredClone(initial),discussionTopics:[topic,...initial.discussionTopics]};
  const entries=[
   {packet:{type:'disc_msg',msgId:'first-comment',comment:{id:'comment-recovered',topicId:topic.id,text:'Не терять сообщение'}},base:0},
   {packet:{type:'chat_msg',msgId:'other-chat',message:{id:'chat-recovered',text:'Чат тоже должен дойти'}},base:0},
   {packet:{type:'state_commit',msgId:'create-topic',state},base:0},
   {packet:{type:'state_commit',msgId:'later-edit',state:{...state,siteTitle:'Поздняя правка'}},base:0}
  ];
  const storage=new Map([['voc_cloud_project.supabase.co_outbox_'+admin,JSON.stringify(entries)]]),applied=[],statuses=[];
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{snapshot(){},user(){},status(text){statuses.push(text);}},{storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},now:()=>0,fetch:async(url,options)=>{
   const body=JSON.parse(options.body||'{}');let result;
   if(url.includes('/auth/v1/token'))result={access_token:'jwt',expires_at:9999999999,user:{id:admin}};
   else try{
    if(url.endsWith('voc_me'))result=(await as(db,admin,'select public.voc_me() r'))[0].r;
    else if(url.endsWith('voc_access_me'))result=(await as(db,admin,'select public.voc_access_me() r'))[0].r;
    else if(url.endsWith('voc_snapshot'))result=(await as(db,null,'select public.voc_snapshot($1) r',[body.p_since]))[0].r;
    else if(url.endsWith('voc_apply')){applied.push(body.p_event.msgId);result=(await as(db,admin,'select public.voc_apply($1::jsonb,$2) r',[JSON.stringify(body.p_event),body.p_expected]))[0].r;}
    else throw Error('Unexpected endpoint '+url);
   }catch(error){return {ok:false,status:400,json:async()=>({message:error.message})};}
   return {ok:true,status:200,json:async()=>result};
  }});
  await api.auth({email:'test@example.test',password:'example'});await api.sync();
  assert.equal(api.pendingCount,0);assert.deepEqual(applied,['first-comment','create-topic','first-comment','other-chat','later-edit']);
  const room=(await db.query('select state,discussions,chat,state_revision from public.voc_room')).rows[0];assert.equal(room.state.siteTitle,'Поздняя правка');assert.equal(room.state_revision,2);assert.equal(room.discussions.length,1);assert.equal(room.discussions[0].text,'Не терять сообщение');assert.equal(room.chat.length,1);assert.deepEqual(JSON.parse(storage.get('voc_cloud_project.supabase.co_outbox_'+admin)),[]);
 }finally{await db.close();}
});

test('Cloud: missing topics preserve queued text; independent snapshots keep their order and revision conflicts never force overwrite',async()=>{
 for(const mode of ['missing','unrelated','live','conflict']){
  const topic={id:'topic-new'},draft={...structuredClone(initial),discussionTopics:[topic]},packets=[{packet:{type:'disc_msg',msgId:'comment',comment:{id:'c',topicId:topic.id,text:'Сохранить'}},base:0}];
  if(mode==='unrelated')packets.push({packet:{type:'state_commit',msgId:'unrelated',state:initial},base:0});
  if(mode==='live')packets.push({packet:{type:'state_live',msgId:'live',state:draft},base:0});
  if(mode==='conflict')packets.push({packet:{type:'state_commit',msgId:'create',state:draft},base:0});
  const storage=new Map([['voc_cloud_project.supabase.co_outbox_'+admin,JSON.stringify(packets)]]),calls=[],statuses=[];
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{snapshot(){},user(){},status(text){statuses.push(text);}},{storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},now:()=>0,fetch:async(url,options)=>{
   const body=JSON.parse(options.body||'{}');let result;
   if(url.includes('/auth/v1/token'))result={access_token:'jwt',expires_at:9999999999,user:{id:admin}};
   else if(url.endsWith('voc_me'))result={key:admin,username:'Владелец',accessRole:'owner'};
   else if(url.endsWith('voc_snapshot'))result={cloudRevision:1,stateRevision:1,state:initial};
   else if(url.endsWith('voc_apply')){calls.push(body);return {ok:false,status:400,json:async()=>({message:body.p_event.type==='disc_msg'?'TOPIC_NOT_FOUND':'STATE_CONFLICT'})};}
   else throw Error('Unexpected endpoint '+url);
   return {ok:true,status:200,json:async()=>result};
  }});
  await api.auth({email:'test@example.test',password:'example'});await api.sync();assert.equal(api.pendingCount,packets.length,mode);
  const kept=JSON.parse(api.exportPending());assert.ok(kept.some(e=>e.packet.comment?.text==='Сохранить'));assert.ok(kept.every(e=>e.base===0),'never rewrite expected revision');
  if(mode==='missing'){assert.equal(calls.length,2);assert.ok(calls.every(c=>c.p_event.type==='disc_msg'));assert.match(statuses.at(-1),/Сообщение сохранено на устройстве/);}else{assert.ok(calls.length>=2);assert.equal(calls[0].p_event.msgId,'comment');assert.equal(calls[1].p_event.msgId,mode==='conflict'?'create':mode);assert.ok(calls.slice(2).every(c=>c.p_event.type==='disc_msg'));assert.match(statuses.at(-1),/Конфликт/);}
 }
});

async function communityFixture({empty=false}={}){
 const db=await database();
 await as(db,admin,"select public.voc_me('Dofri Sanders','Сенат')");await as(db,reader,"select public.voc_me('Читатель','Гражданин')");await db.query('update public.voc_profiles set is_admin=true where id=$1',[admin]);await db.exec(fs.readFileSync(path.join(root,'cloud/roles.sql'),'utf8'));
 const state=structuredClone(initial);if(empty)delete state.discussionTopics;
 state.announcement={title:'Не менять объявление',expiresAt:9999999999999};await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);
 async function makeClient(who,entries=[]){
  const storage=new Map([['voc_cloud_project.supabase.co_outbox_'+who,JSON.stringify(entries)]]),calls=[],statuses=[],snapshots=[];
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{snapshot(s){snapshots.push(s);},user(){},status(s){statuses.push(s);}},{storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},now:()=>Date.now(),fetch:async(url,options)=>{
   const body=JSON.parse(options.body||'{}');let result;
   if(url.includes('/auth/v1/token'))result={access_token:'jwt',expires_at:9999999999,user:{id:who}};
   else try{
    if(url.endsWith('voc_me'))result=(await as(db,who,'select public.voc_me() r'))[0].r;
    else if(url.endsWith('voc_access_me'))result=(await as(db,who,'select public.voc_access_me() r'))[0].r;
    else if(url.endsWith('voc_snapshot'))result=(await as(db,null,'select public.voc_snapshot($1) r',[body.p_since]))[0].r;
    else if(url.endsWith('voc_apply')){calls.push(body);result=(await as(db,who,'select public.voc_apply($1::jsonb,$2) r',[JSON.stringify(body.p_event),body.p_expected]))[0].r;}
    else throw Error('Unexpected endpoint '+url);
   }catch(error){return {ok:false,status:400,json:async()=>({message:error.message})};}
   return {ok:true,status:200,json:async()=>result};
  }});
  await api.auth({email:'test@example.test',password:'example'});await api.sync();return {api,calls,statuses,snapshots,storage};
 }
 return {db,state,makeClient,async apply(who,event,rev=0){return (await as(db,who,'select public.voc_apply($1::jsonb,$2) r',[JSON.stringify(event),rev]))[0].r;},close:()=>db.close()};
}
test('Community recovery: absent default topic and stale publication cannot block actual chat deletion or discussion; original orphan text remains recoverable',async()=>{
 const f=await communityFixture({empty:true});try{
  await f.apply(reader,{type:'chat_msg',msgId:'seed-chat',message:{id:'delete-me',text:'Удалить'}});
  const entries=[
   {packet:{type:'disc_msg',msgId:'orphan',comment:{id:'orphan-comment',topicId:'topic-gone',text:'Сохранённый комментарий'}},base:0},
   {packet:{type:'state_commit',msgId:'stale',state:{...f.state,siteTitle:'Не перезаписывать'}},base:-1},
   {packet:{type:'chat_delete',msgId:'delete',id:'delete-me'},base:0},
   {packet:{type:'disc_msg',msgId:'valid-comment',comment:{id:'valid',topicId:'topic-main',text:'Обсуждения работают'}},base:0}
  ];
  const c=await f.makeClient(admin,entries);const room=(await f.db.query('select * from public.voc_room')).rows[0];
  assert.equal(room.chat.length,0,'deletion went past orphan and stale publication');assert.ok(room.deleted_chat['delete-me']);assert.equal(room.discussions[0].text,'Обсуждения работают');assert.equal(room.state.siteTitle,f.state.siteTitle);assert.equal(room.state.discussionTopics[0].id,'topic-main');assert.deepEqual(room.state.articles,f.state.articles);assert.deepEqual(room.state.announcement,f.state.announcement);
  assert.equal(c.api.pendingCount,2);assert.equal(c.api.pendingIssues.length,2);assert.equal(JSON.parse(c.api.exportPending()).find(e=>e.packet.msgId==='stale').base,-1);
  const orphan=c.api.pendingIssues.find(e=>e.packet.msgId==='orphan');assert.equal(orphan.packet.comment.text,'Сохранённый комментарий');assert.equal(orphan.packet.comment.topicId,'topic-gone');
  await assert.rejects(async()=>c.api.recoverDiscussion('orphan','missing'),/существующую/);
  await c.api.recoverDiscussion('orphan','topic-main');assert.equal(c.api.pendingCount,1);assert.equal((await f.db.query('select discussions from public.voc_room')).rows[0].discussions.length,2);
  await c.api.sync();assert.equal((await f.db.query('select discussions from public.voc_room')).rows[0].discussions.length,2,'retry does not duplicate recovered comment');
 }finally{await f.close();}
});
test('Community: member can delete own chat and comments despite unrelated failures; forbidden deletion restores authoritative snapshot and never escalates privileges',async()=>{
 const f=await communityFixture();try{
  await f.apply(reader,{type:'chat_msg',msgId:'own',message:{id:'own-chat',text:'Моё'}});await f.apply(admin,{type:'chat_msg',msgId:'foreign',message:{id:'foreign-chat',text:'Чужое'}});
  await f.apply(reader,{type:'disc_msg',msgId:'own-disc',comment:{id:'own-comment',topicId:'topic-main',text:'Мой комментарий'}});
  const entries=[
   {packet:{type:'disc_msg',msgId:'invalid',comment:{id:'invalid',topicId:'topic-main',text:'x'.repeat(801)}},base:0},
   {packet:{type:'chat_delete',msgId:'forbidden',id:'foreign-chat'},base:0},
   {packet:{type:'chat_delete',msgId:'own-delete',id:'own-chat'},base:0},
   {packet:{type:'disc_delete',msgId:'own-disc-delete',id:'own-comment'},base:0},
   {packet:{type:'disc_msg',msgId:'new-disc',comment:{id:'new-comment',topicId:'topic-main',text:'Новое обсуждение'}},base:0}
  ];
  const c=await f.makeClient(reader,entries);const room=(await f.db.query('select * from public.voc_room')).rows[0];assert.deepEqual(room.chat.map(m=>m.id),['foreign-chat']);assert.ok(room.deleted_chat['own-chat']);assert.ok(!room.deleted_chat['foreign-chat']);assert.ok(room.deleted_disc['own-comment']);assert.deepEqual(room.discussions.map(m=>m.id),['new-comment']);assert.equal(c.api.pendingCount,2);
  assert.equal(c.snapshots.at(-1).chat[0].id,'foreign-chat');assert.ok(c.api.pendingIssues.find(e=>e.error==='FORBIDDEN'));assert.ok(c.api.pendingIssues.find(e=>e.error==='INVALID_MESSAGE'));
 }finally{await f.close();}
});
test('Community: default initialization adds only a topic and rebases only exact own revision, not older publication drafts',async()=>{
 const f=await communityFixture({empty:true});try{
  const state={...f.state,siteTitle:'Собственная ожидающая правка'};
  const c=await f.makeClient(admin,[{packet:{type:'state_commit',msgId:'own-publication',state},base:0},{packet:{type:'disc_msg',msgId:'first-default',comment:{id:'first-default',topicId:'topic-main',text:'Первое сообщение'}},base:0}]);
  assert.equal(c.api.pendingCount,0);const room=(await f.db.query('select * from public.voc_room')).rows[0];assert.equal(room.state.siteTitle,state.siteTitle);assert.equal(room.state.discussionTopics[0].id,'topic-main');assert.equal(room.discussions[0].text,'Первое сообщение');assert.equal(room.state_revision,2);assert.deepEqual(room.state.articles,f.state.articles);
  const creation=c.calls.find(c=>c.p_event.msgId==='own-publication');assert.equal(creation.p_expected,1);assert.ok(creation.p_event.state.discussionTopics.some(t=>t.id==='topic-main'));
 }finally{await f.close();}
});

test('full browser storage never blocks a publication: frees local history, otherwise sends from memory', async () => {
  for (const canFree of [true, false]) {
    const values = new Map([['voc_revisions_v4_2026', 'x'.repeat(900)]]), applied = [], statuses = [];
    const size = () => [...values].reduce((n, [k, v]) => n + k.length + String(v).length, 0);
    const storage = { getItem: k => values.get(k) ?? null, removeItem: k => values.delete(k),
      setItem: (k, v) => { const old = values.get(k); values.set(k, String(v)); if (size() > 1500) { if (old === undefined) values.delete(k); else values.set(k, old); const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } } };
    let freed = 0;
    const api = createCloud({ url:'https://project.supabase.co', publishableKey:'sb_publishable_test' }, {
      user(){}, snapshot(){}, status(text){ statuses.push(text); }, ...(canFree ? { storageFull(){ freed++; values.delete('voc_revisions_v4_2026'); } } : {})
    }, { storage, now:()=>Date.now(), fetch:async(url,options)=>{
      const body = JSON.parse(options.body); let result;
      if (url.includes('/auth/v1/token')) result = { access_token:'t', refresh_token:'r', expires_at:9999999999, user:{ id:admin, user_metadata:{ username:'Редакция' } } };
      else if (url.endsWith('voc_me')) result = { key:admin, username:'Редакция', accessRole:'owner', isAdmin:true };
      else if (url.endsWith('voc_access_me')) result = { accessRole:'owner', isAdmin:true, accessRevision:1 };
      else if (url.endsWith('voc_apply')) { applied.push(body.p_event); result = { ok:true, msgId:body.p_event.msgId, stateRevision:1 }; }
      else result = { cloudRevision:applied.length, stateRevision:applied.length, state:{ version:4, articles:{}, postOrder:[], discussionTopicsInitialized:true }, chat:[] };
      return { ok:true, status:200, json:async()=>result };
    } });
    await api.auth({ email:'owner@example.test', password:'not-real', register:false });
    const big = 'Текст новой статьи. '.repeat(40);
    api.send({ type:'state_commit', msgId:'new-post', state:{ version:4, articles:{ p1:{ id:'p1', title:'Новая', paragraphs:[big] } }, postOrder:['p1'] } });
    for (let i = 0; i < 20 && !applied.length; i++) await new Promise(r => setTimeout(r, 5));
    await api.sync();
    assert.equal(applied.length, 1, 'the post reached the server');
    assert.equal(applied[0].state.articles.p1.title, 'Новая');
    assert.equal(api.pendingCount, 0);
    if (canFree) assert.ok(freed >= 1 && !values.has('voc_revisions_v4_2026'), 'local history copy dropped first');
    assert.match(statuses.at(-1), /сохранение подтверждено/);
  }
});

test('queued unsent snapshots are superseded by the newest commit (one full copy in the outbox)', async () => {
  const values = new Map(); let release; const applied = [];
  const api = createCloud({ url:'https://project.supabase.co', publishableKey:'sb_publishable_test' }, { user(){}, snapshot(){}, status(){} }, {
    storage:{ getItem:k=>values.get(k) ?? null, setItem:(k,v)=>values.set(k,v), removeItem:k=>values.delete(k) }, now:()=>Date.now(),
    fetch:async(url,options)=>{ const body = JSON.parse(options.body); let result;
      if (url.includes('/auth/v1/token')) result = { access_token:'t', refresh_token:'r', expires_at:9999999999, user:{ id:admin, user_metadata:{ username:'Редакция' } } };
      else if (url.endsWith('voc_me')) result = { key:admin, username:'Редакция', accessRole:'owner', isAdmin:true };
      else if (url.endsWith('voc_apply')) { if (!applied.length) await new Promise(r => { release = r; }); applied.push(body.p_event.msgId); result = { ok:true, msgId:body.p_event.msgId, stateRevision:applied.length }; }
      else result = { cloudRevision:applied.length, stateRevision:applied.length, state:{ version:4, articles:{}, postOrder:[], discussionTopicsInitialized:true }, chat:[] };
      return { ok:true, status:200, json:async()=>result }; } });
  await api.auth({ email:'owner@example.test', password:'not-real', register:false });
  const commit = id => api.send({ type:'state_commit', msgId:id, state:{ version:4, articles:{ [id]:{ id } }, postOrder:[id] } });
  commit('a'); for (let i = 0; i < 20 && !release; i++) await new Promise(r => setTimeout(r, 5));
  commit('b'); commit('c');
  assert.equal(api.pendingCount, 2, 'in-flight a + newest c; b superseded');
  assert.equal(JSON.parse(values.get([...values.keys()].find(k => k.includes('_outbox_')))).length, 2);
  release(); for (let i = 0; i < 40 && applied.length < 2; i++) await new Promise(r => setTimeout(r, 5));
  await api.sync();
  assert.deepEqual(applied, ['a', 'c']);
});

test('fast start: a signed-in visitor gets the news snapshot without waiting for the account round trips',async()=>{
  const values=new Map();let release;const gate=new Promise(r=>{release=r;});const order=[];let snapshots=0;
  const make=()=>createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{user(){},snapshot(){snapshots++;},status(){}},{
    storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},now:()=>Date.now(),
    fetch:async(url)=>{const name=url.split('/').pop().split('?')[0];order.push(name);let result;
      if(url.includes('/auth/v1/token'))result={access_token:'t',refresh_token:'r',expires_at:9999999999,user:{id:admin,user_metadata:{username:'Редакция'}}};
      else if(name==='voc_me'){if(order.filter(x=>x==='voc_me').length>1)await gate;result={key:admin,username:'Редакция',accessRole:'owner',isAdmin:true};}
      else if(name==='voc_access_me')result={accessRole:'owner',isAdmin:true,accessRevision:1};
      else result={cloudRevision:1,stateRevision:1,accessRevision:1,state:{version:4,articles:{},postOrder:[],discussionTopicsInitialized:true},chat:[]};
      return {ok:true,status:200,json:async()=>result};}});
  const first=make();await first.auth({email:'owner@example.test',password:'not-real',register:false});
  order.length=0;order.push('voc_me');snapshots=0;
  const reloaded=make();const started=reloaded.start();
  for(let i=0;i<20&&!snapshots;i++)await new Promise(r=>setTimeout(r,5));
  assert.equal(snapshots,1,'news delivered while the account is still loading');
  release();await started;
  assert.ok(order.includes('voc_access_me'),'access re-checked after the parallel start');
  assert.equal(reloaded.ready,true);
});
