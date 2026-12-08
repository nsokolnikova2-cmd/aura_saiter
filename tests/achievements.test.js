const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const {JSDOM}=require('jsdom');
const Badges=require('../vendor/achievements');
const createCloud=require('../vendor/cloud-sync');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
const sql=fs.readFileSync('cloud/achievements.sql','utf8');
async function as(db,uid,query,args=[]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);await db.exec('set role '+(uid?'authenticated':'anon'));try{return (await db.query(query,args)).rows;}finally{await db.exec('reset role');}}
async function fixture(){
 const db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [n,id]of ids.slice(0,2).entries()){await db.query('insert into auth.users values($1)',[id]);await as(db,id,'select public.voc_me($1)',[n?'Игрок':'Dofri Sanders']);}
 await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));await db.exec(fs.readFileSync('cloud/characters.sql','utf8'));await db.exec(fs.readFileSync('cloud/discussion-delete.sql','utf8'));
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify({version:4,articles:{},postOrder:[],discussionTopics:[{id:'topic-main'}]})]);await db.exec(sql);return db;
}
const get=async(db,uid,profile=null)=>(await as(db,uid,'select public.voc_achievements($1) as p',[profile]))[0].p;
const earned=data=>data.earned.map(a=>a.id).sort();

test('Achievements SQL: server-only awards, three shared character badges, role safety, guest privacy and automatic registration',async()=>{
 const db=await fixture();try{
  assert.deepEqual(earned(await get(db,ids[1])),['citizen']);
  await assert.rejects(get(db,null),/LOGIN_REQUIRED/);
  await assert.rejects(as(db,ids[1],"insert into voc_private.achievements(account_id,badge_id) values($1,'chronicler')",[ids[1]]),/permission denied/);
  await assert.rejects(as(db,ids[1],'select voc_private.award_achievements($1)',[ids[1]]),/permission denied/);
  await assert.rejects(as(db,ids[1],"select public.voc_achievements(p_account=>$1,p_badge=>'chronicler')",[ids[1]]),/does not exist/);
  const create=async name=>(await as(db,ids[1],"select public.voc_characters('create',$1::jsonb) as p",[JSON.stringify({username:name,achievements:['chronicler'],is_admin:true})]))[0].p;
  const second=(await create('Рекс')).createdId;
  await create('Сенатор');
  assert.deepEqual(earned(await get(db,ids[1])),['citizen','three_faces']);
  await as(db,ids[1],"select public.voc_character_update($1,'Рекс','Клон','Камино','','ВАР')",[second]);
  const mine=await get(db,ids[1]);assert.deepEqual(earned(mine),['citizen','dossier','three_faces']);assert.equal(mine.progress.three_faces,3);
  const publicAlt=await get(db,null,second);assert.deepEqual(publicAlt.earned,mine.earned);assert.ok(!('progress'in publicAlt));assert.ok(!JSON.stringify(publicAlt).match(/account|email|username|location|characters/));
  assert.deepEqual(earned(await get(db,null,ids[1])),earned(publicAlt));
  assert.ok(!('progress'in await get(db,ids[0],second)));
  assert.deepEqual(await get(db,null,'44444444-4444-4444-8444-444444444444'),{earned:[]});
  await db.query('insert into auth.users values($1)',[ids[2]]);await as(db,ids[2],"select public.voc_me('Новый игрок')");assert.deepEqual(earned(await get(db,ids[2])),['citizen']);
  const profile=(await as(db,ids[1],'select public.voc_me() as p'))[0].p;assert.equal(profile.accessRole,'member');assert.equal(profile.isAdmin,false);
 }finally{await db.close();}
});

test('Achievements SQL: named published articles only, thresholds 1/5/10, no editorial/private credit, permanent and idempotent awards',async()=>{
 const db=await fixture();try{
  const publish=async(count,mode='named')=>{
   const state={version:4,articles:Object.fromEntries(Array.from({length:count},(_,n)=>['article-'+n,{title:'Материал '+n,bylineMode:mode,suggestionAuthorId:ids[1]}])),postOrder:[]};
   const revision=(await db.query('select state_revision from public.voc_room')).rows[0].state_revision;
   await as(db,ids[0],'select public.voc_apply($1::jsonb,$2)',[JSON.stringify({type:'state_commit',msgId:'publish-'+count+'-'+mode,state}),revision]);
  };
  await publish(10,'editorial');assert.deepEqual(earned(await get(db,ids[1])),['citizen']);
  await publish(1);assert.deepEqual(earned(await get(db,ids[1])),['citizen','first_signal']);
  await publish(4);assert.ok(!earned(await get(db,ids[1])).includes('correspondent'));
  await publish(5);assert.ok(earned(await get(db,ids[1])).includes('correspondent'));
  await publish(10);const full=await get(db,ids[1]);assert.ok(earned(full).includes('chronicler'));assert.equal(full.progress.publications,10);
  await publish(0);assert.deepEqual((await get(db,ids[1])).earned,full.earned);
  const revision=(await db.query('select state_revision from public.voc_room')).rows[0].state_revision;
  await db.exec(sql);assert.deepEqual((await get(db,ids[1])).earned,full.earned);assert.equal((await db.query('select state_revision from public.voc_room')).rows[0].state_revision,revision);
  const before=await get(db,ids[1]);await as(db,ids[1],"select public.voc_apply($1::jsonb,0)",[JSON.stringify({type:'chat_msg',msgId:'chat-no-badge',message:{id:'chat-no-badge',text:'Нет награды за спам'}})]);assert.deepEqual((await get(db,ids[1])).earned,before.earned);
 }finally{await db.close();}
});

test('Achievement cards: twelve known badges, safe text, capped progress, earned-only public view and no unknown forged rewards',()=>{
 const dom=new JSDOM('<div id="host"></div>'),host=dom.window.document.getElementById('host');try{
  const data={earned:[{id:'citizen',earnedAt:Date.now()},{id:'<img src=x onerror=alert(1)>',earnedAt:Date.now()}],progress:{publications:999,three_faces:-10,dossier:'<script>x</script>'}};
  assert.equal(Badges.render(host,data,{own:true}),1);assert.equal(host.querySelectorAll('.achievement-card').length,12);assert.equal(host.querySelectorAll('.is-earned').length,1);assert.equal(host.querySelector('img'),null);assert.equal(host.querySelector('script'),null);assert.match(host.textContent,/5 \/ 5/);assert.match(host.textContent,/0 \/ 3/);
  Badges.render(host,data);assert.equal(host.querySelectorAll('.achievement-card').length,1);assert.equal(host.querySelector('.achievement-progress'),null);
  Badges.render(host,{earned:[]});assert.match(host.textContent,/впереди/);
  assert.throws(()=>Badges.render(host,{}),/не подтвердило/);
 }finally{dom.window.close();}
});

test('Achievement transport: own request authenticated, public request anonymous, migration hint and late logout guard',async()=>{
 let user,late=false,release,missing=false;
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},
 {user:u=>user=u,snapshot(){},status(){}},{storage:{getItem(){},setItem(){}},now:Date.now,fetch:async(url,options)=>{
  const body=JSON.parse(options.body||'{}');let result;
  if(url.includes('/auth/v1/token'))result={access_token:'valid-user-token',expires_at:9999999999,user:{id:ids[1]}};
  else if(url.endsWith('voc_me'))result={key:ids[1],username:'Игрок',accessRole:'member'};
  else if(url.endsWith('voc_snapshot'))result={state:{articles:{}},stateRevision:0,cloudRevision:0};
  else if(url.endsWith('voc_achievements')){
   if(body.p_profile===null)assert.equal(options.headers.Authorization,'Bearer valid-user-token');else assert.ok(!options.headers.Authorization);
   if(missing)return {ok:false,status:404,json:async()=>({code:'PGRST202',message:'voc_achievements missing'})};
   if(late)await new Promise(r=>release=r);
   result={earned:[{id:'citizen',earnedAt:1000}]};
  }else if(url.endsWith('/logout'))result={};else throw Error('Unexpected '+url);
  return {ok:true,json:async()=>result};
 }});
 await assert.rejects(api.achievements(),/войдите/);await api.auth({email:'test@example.invalid',password:'password'});
 assert.equal((await api.achievements()).earned.length,1);await api.achievements(ids[0]);
 missing=true;await assert.rejects(api.achievements(),/achievements.sql/);missing=false;
 late=true;const pending=api.achievements();await new Promise(setImmediate);await api.logout();release();await assert.rejects(pending,/Аккаунт изменился/);assert.equal(user,null);
});
