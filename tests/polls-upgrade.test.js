const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');const Portal=require('../vendor/portal-model');
const sql=fs.readFileSync('cloud/polls-upgrade.sql','utf8');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
async function as(db,id,query,args=[]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);await db.exec('set role '+(id?'authenticated':'anon'));try{return (await db.query(query,args)).rows;}finally{await db.exec('reset role');}}
const apply=(db,id,event,fn='voc_apply')=>as(db,id,`select public.${fn}($1::jsonb,0) as p`,[JSON.stringify({msgId:crypto.randomUUID(),...event})]);
for(const characters of [false,true])test(`Multi-option SQL: actual votes, identity, stale polls, replay, roles and repeatability; characters=${characters}`,async()=>{
 const db=new PGlite();try{
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
  await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
  for(const [i,id]of ids.entries()){await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',[i?'Участник '+i:'Dofri Sanders']);}
  await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
  if(characters)await db.exec(fs.readFileSync('cloud/characters.sql','utf8'));
  const state={version:4,articles:{old:{issuePoll:{id:'old-poll',leftLabel:'Да',rightLabel:'Нет'}},multi:{issuePoll:{id:'new-poll',question:'Выберите',options:[{id:'left',label:'Да'},{id:'right',label:'Нет'},{id:'option-3',label:'Воздержусь'}]}}},postOrder:['multi','old'],bannedUsers:{},discussionTopics:[{id:'topic'}]};
  await db.query('update public.voc_room set state=$1::jsonb,votes=$2::jsonb',[JSON.stringify(state),JSON.stringify({'old-poll':{[ids[1]]:'left'}})]);
  await db.exec(sql);await db.exec(sql);
  assert.deepEqual((await db.query('select state from public.voc_room')).rows[0].state,state);
  assert.equal((await db.query('select count(*)::int as n from public.voc_profiles')).rows[0].n,3);
  await assert.rejects(apply(db,null,{type:'vote',pollId:'new-poll',choice:'left'}),/permission denied/);
  await assert.rejects(as(db,ids[1],"select public.voc_apply_before_polls('{}',0)"),/permission denied/);
  const event={type:'vote',msgId:'same-request',pollId:'new-poll',choice:'option-3',voterId:ids[2],characterId:ids[2]};
  await apply(db,ids[1],event,'voc_poll_vote');await apply(db,ids[1],event);
  const votes=async()=>(await db.query('select votes from public.voc_room')).rows[0].votes;
  assert.deepEqual((await votes())['new-poll'],{[ids[1]]:'option-3'});assert.equal((await votes())['old-poll'][ids[1]],'left');
  assert.equal((await db.query("select count(*)::int as n from public.voc_receipts where msg_id='same-request'")).rows[0].n,1);
  for(const choice of ['missing',17,{},''])await assert.rejects(apply(db,ids[1],{type:'vote',pollId:'new-poll',choice}),/INVALID_VOTE/);
  assert.equal((await votes())['new-poll'][ids[1]],'option-3');
  await apply(db,ids[2],{type:'vote',pollId:'new-poll',choice:'right'});await apply(db,ids[1],{type:'vote',pollId:'new-poll',choice:'left'});
  assert.deepEqual((await votes())['new-poll'],{[ids[1]]:'left',[ids[2]]:'right'});
  await apply(db,ids[1],{type:'vote',pollId:'new-poll',choice:null});assert.deepEqual((await votes())['new-poll'],{[ids[2]]:'right'});
  await apply(db,ids[2],{type:'vote',pollId:'old-poll',choice:'right'});assert.deepEqual((await votes())['old-poll'],{[ids[1]]:'left',[ids[2]]:'right'});
  await db.query("update public.voc_room set state=jsonb_set(state,'{bannedUsers}', $1::jsonb)",[JSON.stringify({['acc:'+ids[1]]:{}})]);
  await assert.rejects(apply(db,ids[1],{type:'vote',pollId:'new-poll',choice:'left'}),/BANNED/);
  await assert.rejects(apply(db,ids[2],{type:'votes_reset',pollId:'new-poll'}),/EDITOR_REQUIRED/);
  await db.query("update public.voc_room set state=jsonb_set(state,'{articles,multi,issuePoll,id}','\"replacement\"')");
  await assert.rejects(apply(db,ids[2],{type:'vote',pollId:'new-poll',choice:'left'}),/POLL_NOT_FOUND/);
  await apply(db,ids[1],event); // a committed replay is still acknowledged after editing/banning
  assert.equal((await votes())['new-poll'][ids[2]],'right');
  await apply(db,ids[2],{type:'vote',pollId:'replacement',choice:'option-3'});assert.equal((await votes()).replacement[ids[2]],'option-3');
  await apply(db,ids[0],{type:'votes_reset',pollId:'replacement'});assert.equal((await votes()).replacement,undefined);
  const before=(await db.query('select state_revision from public.voc_room')).rows[0].state_revision;
  const room=(await db.query('select state from public.voc_room')).rows[0].state;
  await as(db,ids[0],'select public.voc_apply($1::jsonb,$2)',[JSON.stringify({type:'state_commit',msgId:'keep-settings',state:{...room,eventLabels:[{id:'normal',label:'Новости'}]}}),before]);
  if(characters){const list=(await as(db,ids[2],"select public.voc_characters('create','{\"username\":\"Новый персонаж\"}') as p"))[0].p;const character=list.createdId;await apply(db,ids[2],{type:'chat_msg',characterId:character,message:{id:'message',text:'Совместимость',ts:Date.now()}});assert.equal((await db.query('select chat from public.voc_room')).rows[0].chat[0].characterId,character);}
  await db.exec(sql);assert.equal((await votes())['old-poll'][ids[1]],'left');
 }finally{await db.close();}
});

test('Poll model: 2–10 unique labels, all choices count, ignored unknown votes and stable rounded 100%',()=>{
 const options=Array.from({length:10},(_,i)=>({id:'option-'+i,label:'Ответ '+i}));Portal.validatePoll('Вопрос',options);
 for(const bad of [[],options.slice(0,1),[...options,options[0]],[{id:'a',label:'Да'},{id:'b',label:'да'}],[{id:'a',label:''},{id:'b',label:'Нет'}]])assert.throws(()=>Portal.validatePoll('Вопрос',bad));
 assert.throws(()=>Portal.validatePoll('x'.repeat(301),options));
 const votes={a:'option-0',b:'option-1',c:'option-2',invalid:'other'},result=Portal.results(votes,'c',options);
 assert.equal(result.total,3);assert.equal(result.mine,'option-2');assert.equal(Object.values(result.percentages).reduce((a,b)=>a+b,0),100);assert.equal(Portal.results({a:'missing'},'a',options).mine,null);
 assert.deepEqual(Portal.pollOptions({leftLabel:'Да',rightLabel:'Нет'}),[{id:'left',label:'Да'},{id:'right',label:'Нет'}]);
 assert.equal(fs.readFileSync('docs/polls-install.txt','utf8'),sql);
});

test('Event labels: custom ranking applies only today, deleting reassigns without deleting articles, normal remains fallback',()=>{
 const now=Date.parse('2026-12-04T12:00:00Z'),s={articles:{a:{newsPriority:'custom',createdAt:now-1000},b:{newsPriority:'important',createdAt:now},c:{newsPriority:'normal',createdAt:now+100}},postOrder:['c','b','a']};
 const labels=[{id:'custom',label:'Экстренно'},...Portal.eventLabels(s)];Portal.saveEventLabels(s,labels);assert.equal(Portal.priority(s.articles.a,s).label,'Экстренно');assert.equal(Portal.feed(s,null,now)[0],'a');assert.deepEqual(Portal.latest(s),['c','b','a']);
 assert.equal(Portal.feed(s,null,Date.parse('2026-12-04T21:00:00Z'))[0],'c');
 Portal.saveEventLabels(s,[labels[1],labels[0],...labels.slice(2)]);assert.equal(Portal.feed(s,null,now)[0],'b');
 Portal.saveEventLabels(s,labels.filter(p=>p.id!=='custom'));assert.equal(s.articles.a.newsPriority,'normal');assert.equal(Object.keys(s.articles).length,3);
 assert.throws(()=>Portal.saveEventLabels(s,[{id:'custom',label:'Only'}]));assert.throws(()=>Portal.saveEventLabels(s,[{id:'normal',label:'Новости'},{id:'normal',label:'Дубль'}]));
});

test('Cloud queue: new poll RPC required (never silent two-choice fallback); missing SQL retains vote, stale choice drops safely, unrelated votes continue',async()=>{
 const createCloud=require('../vendor/cloud-sync'),storage=new Map(),calls=[],rejected=[],statuses=[];let installed=false;
 storage.set('voc_cloud_project.supabase.co_session',JSON.stringify({access_token:'token',expires_at:9999999999,user:{id:ids[1],email:'reader@test.invalid'}}));
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},{user(){},snapshot(){},status:t=>statuses.push(t),rejected:(packet,code)=>rejected.push(code)},{now:Date.now,storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},fetch:async(url,opts)=>{
  const body=JSON.parse(opts.body||'{}');calls.push({url,body});let value;
  if(url.endsWith('voc_me'))value={key:ids[1],username:'Участник',accessRole:'member'};
  else if(url.endsWith('voc_access_me'))value={key:ids[1],accessRole:'member'};
  else if(url.endsWith('voc_snapshot'))value={state:{version:4,articles:{},postOrder:[],discussionTopics:[{id:'topic-main'}]},stateRevision:0,cloudRevision:1,votes:{},chat:[],discussions:[]};
  else if(url.endsWith('voc_poll_vote')){
   if(!installed)return {ok:false,status:404,json:async()=>({code:'PGRST202',message:'missing voc_poll_vote'})};
   if(body.p_event.pollId==='stale')return {ok:false,status:400,json:async()=>({code:'P0001',message:'POLL_NOT_FOUND'})};
   value={ok:true,msgId:body.p_event.msgId,stateRevision:0};
  }else throw Error('Unexpected or unsafe fallback '+url);
  return {ok:true,status:200,json:async()=>value};
 }});
 const wait=async predicate=>{for(let i=0;i<100&&!predicate();i++)await new Promise(r=>setTimeout(r,5));assert.ok(predicate());};
 await api.start();api.send({type:'vote',msgId:'v1',pollId:'stale',choice:'option-3',pollVersion:2});await wait(()=>statuses.some(t=>t.includes('polls-upgrade.sql')));assert.equal(api.pendingCount,1);assert.equal(calls.some(c=>c.url.endsWith('voc_apply')),false);
 installed=true;await api.sync();assert.deepEqual(rejected,['POLL_NOT_FOUND']);assert.equal(api.pendingCount,0);
 api.send({type:'vote',msgId:'v2',pollId:'actual',choice:'option-3',pollVersion:2});await wait(()=>api.pendingCount===0);assert.equal(calls.at(-2).url.endsWith('voc_poll_vote'),true);
});
