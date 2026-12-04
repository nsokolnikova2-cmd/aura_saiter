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
