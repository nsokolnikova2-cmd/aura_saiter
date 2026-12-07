const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const Access=require('../vendor/access-model');
const {JSDOM}=require('jsdom');
const createCloud=require('../vendor/cloud-sync');
const ids=Array.from({length:6},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`);
const roles=['owner','deputy','editor','moderator','member','deputy'];
async function as(db,uid,sql,args=[]){
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);
  await db.exec('set role '+(uid?'authenticated':'anon'));
  try{return (await db.query(sql,args)).rows;}finally{await db.exec('reset role');}
}
async function setup(install=true){
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
  await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
  for(let i=0;i<ids.length;i++){
    await db.query('insert into auth.users values($1)',[ids[i]]);
    await as(db,ids[i],"select public.voc_me($1)",[i===0?'Dofri Sanders':'Member '+i]);
  }
  await db.query('update public.voc_profiles set is_admin=true where id=any($1::uuid[])',[[ids[0],ids[2]]]);
  if(install){
    await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
    for(let i=1;i<roles.length;i++)if(roles[i]!=='editor')await as(db,ids[0],'select public.voc_set_access($1,$2,$3)',[ids[i],roles[i],'member']);
  }
  return db;
}
async function apply(db,actor,event){
  const revision=(await db.query('select state_revision from public.voc_room where id=1')).rows[0].state_revision;
  return as(db,ids[actor],'select public.voc_apply($1::jsonb,$2)',[{msgId:crypto.randomUUID(),...event},revision]);
}
const state={version:4,articles:{post:{id:'post',title:'One'}},postOrder:['post'],siteTitle:'Site',discord:{inviteUrl:''},bannedUsers:{},sectionsVersion:1};

test('RBAC SQL: trusted bootstrap, hierarchy, anti-escalation, privacy, repeatable migration and audit',async()=>{
  const db=await setup();
  try{
    assert.equal((await as(db,ids[2],'select public.voc_access_me() as a'))[0].a.accessRole,'editor');
    const fresh='77777777-1111-4111-8111-111111111111';await db.query('insert into auth.users values($1)',[fresh]);
    const freshProfile=(await as(db,fresh,"select public.voc_me('New account','owner') as a"))[0].a;
    assert.equal(freshProfile.accessRole,'member');assert.equal(freshProfile.isAdmin,false);
    for(let i=0;i<roles.length;i++)assert.equal((await as(db,ids[i],'select public.voc_access_me() as a'))[0].a.accessRole,roles[i]);
    for(const actor of [2,3,4])await assert.rejects(as(db,ids[actor],"select public.voc_set_access($1,'deputy','member')",[ids[4]]),/ROLE_MANAGER_REQUIRED/);
    await assert.rejects(as(db,ids[1],"select public.voc_set_access($1,'deputy','member')",[ids[4]]),/OWNER_REQUIRED/);
    await assert.rejects(as(db,ids[1],"select public.voc_set_access($1,'member','deputy')",[ids[5]]),/OWNER_REQUIRED/);
    await assert.rejects(as(db,ids[0],"select public.voc_set_access($1,'member','owner')",[ids[0]]),/OWNER_PROTECTED/);
    await assert.rejects(as(db,ids[1],"select public.voc_set_access($1,'member','deputy')",[ids[1]]),/OWNER_PROTECTED/);
    await assert.rejects(as(db,ids[0],"select public.voc_set_access($1,'owner','member')",[ids[4]]),/INVALID_ACCESS_ROLE/);
    await assert.rejects(as(db,ids[0],"select public.voc_set_access($1,'editor','editor')",[ids[4]]),/ROLE_CONFLICT/);
    await as(db,ids[1],"select public.voc_set_access($1,'editor','member')",[ids[4]]);
    await assert.rejects(as(db,ids[4],"update public.voc_profiles set access_role='owner',is_admin=true where id=$1",[ids[4]]),/permission denied/);
    await as(db,ids[4],"select public.voc_profile_update('New Name','','','','Главный редактор · Владелец')");
    assert.equal((await as(db,ids[4],'select public.voc_access_me() as a'))[0].a.accessRole,'editor');
    await as(db,ids[0],"select public.voc_set_access($1,'deputy','editor')",[ids[4]]);
    assert.equal((await db.query('select count(*) as n from public.voc_access_audit')).rows[0].n,5);
    await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
    assert.equal((await as(db,ids[4],'select public.voc_access_me() as a'))[0].a.accessRole,'deputy');
    await as(db,ids[0],"select public.voc_profile_update('Renamed Owner')");
    await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
    assert.equal((await as(db,ids[0],'select public.voc_access_me() as a'))[0].a.accessRole,'owner','bootstrap pins UUID, not mutable name');
    await assert.rejects(as(db,null,'select public.voc_access_me()'),/permission denied/);
    await assert.rejects(as(db,ids[4],'select * from public.voc_access_config'),/permission denied/);
    await assert.rejects(as(db,ids[2],'select public.voc_staff_members()'),/ROLE_MANAGER_REQUIRED/);
    const members=(await as(db,ids[1],"select public.voc_staff_members('Member',0) as a"))[0].a;
    assert.ok(members.length>0);assert.deepEqual(Object.keys(members[0]).sort(),['accessRole','banned','key','username']);
    const profiles=(await as(db,null,'select public.voc_public_profiles($1::uuid[]) as a',[ids]))[0].a;
    assert.equal(profiles.find(p=>p.key===ids[0]).accessRole,'owner');
    for(const p of profiles)for(const privateField of ['email','isAdmin','is_admin','password','token'])assert.ok(!(privateField in p));
  }finally{await db.close();}
});

test('RBAC SQL: editors publish and upload, settings/restore denied, moderators delete and ban without state writes',async()=>{
  const db=await setup();
  try{
    await apply(db,0,{type:'state_commit',state});
    await assert.rejects(as(db,ids[0],'select public.voc_apply($1::jsonb,null)',[{type:'state_commit',msgId:'null-expected',state}]),/STATE_CONFLICT/);
    const helper=fs.readFileSync('cloud/storage.sql','utf8').split('begin;')[1].split('insert into storage.buckets')[0];
    await db.exec(helper);
    const edited=structuredClone(state);edited.articles.post.title='Edited';
    await apply(db,2,{type:'state_commit',state:edited});
    for(const key of ['siteTitle','discord','navItems','bannedUsers','sectionsVersion','unknownSetting']){
      const bad=structuredClone(edited);bad[key]=key==='bannedUsers'?{['acc:'+ids[0]]:{name:'Owner'}}:'Changed';
      await assert.rejects(apply(db,2,{type:'state_commit',state:bad}),/SETTINGS_FORBIDDEN/,key);
    }
    for(const actor of [3,4])await assert.rejects(apply(db,actor,{type:'state_commit',state}),/EDITOR_REQUIRED/);
    for(let i=0;i<roles.length;i++)assert.equal((await as(db,ids[i],'select public.voc_is_admin() as a'))[0].a,['owner','deputy','editor'].includes(roles[i]));
    await apply(db,4,{type:'chat_msg',message:{id:'message1',text:'Hello'}});
    await assert.rejects(apply(db,2,{type:'chat_delete',id:'message1'}),/FORBIDDEN/);
    await apply(db,3,{type:'chat_delete',id:'message1'});
    await as(db,ids[3],'select public.voc_moderate($1,true)',[ids[4]]);
    await assert.rejects(apply(db,4,{type:'chat_msg',message:{id:'message2',text:'No'}}),/BANNED/);
    for(const actor of [2,4])await assert.rejects(as(db,ids[actor],'select public.voc_moderate($1,true)',[ids[3]]),/MODERATOR_REQUIRED/);
    for(const target of [0,1,2,3])await assert.rejects(as(db,ids[3],'select public.voc_moderate($1,true)',[ids[target]]),/PROTECTED_MEMBER/);
    await as(db,ids[3],'select public.voc_moderate($1,false)',[ids[4]]);
    await apply(db,4,{type:'chat_msg',message:{id:'message3',text:'Back'}});
    const settings=structuredClone(state);settings.siteTitle='Deputy settings';settings.discord={inviteUrl:'https://discord.gg/example'};
    await apply(db,1,{type:'state_commit',state:settings});
    await as(db,ids[0],"select public.voc_set_access($1,'member','editor')",[ids[2]]);
    await assert.rejects(apply(db,2,{type:'state_commit',state:edited}),/EDITOR_REQUIRED/);
    assert.equal((await as(db,ids[2],'select public.voc_is_admin() as a'))[0].a,false);
  }finally{await db.close();}
});

test('RBAC SQL: unprivileged matching username cannot bootstrap owner',async()=>{
  const db=await setup(false);
  try{
    await db.exec('update public.voc_profiles set is_admin=false');
    await assert.rejects(db.exec(fs.readFileSync('cloud/roles.sql','utf8')),/OWNER_NOT_FOUND/);
    await db.exec('rollback');
    assert.equal((await db.query("select count(*) as n from information_schema.columns where table_name='voc_profiles' and column_name='access_role'")).rows[0].n,0);
  }finally{await db.close();}
});

test('access model: independent rights, cosmetic status ignored, hierarchy and explicit roles override old flag',()=>{
  assert.equal(Access.role({role:'owner'}),'member');
  assert.equal(Access.permissions({accessRole:'editor',isAdmin:true}).settings,false);
  assert.equal(Access.permissions({accessRole:'moderator'}).edit,false);
  assert.equal(Access.permissions({accessRole:'editor'}).moderate,false);
  assert.equal(Access.permissions({accessRole:'deputy'}).owner,false);
  assert.equal(Access.role({accessRole:'unknown',isAdmin:true}),'member');
  assert.deepEqual(Access.assignable({key:'one',accessRole:'deputy'},{key:'two',accessRole:'editor'}),['member','moderator','editor']);
  assert.deepEqual(Access.assignable({key:'one',accessRole:'deputy'},{key:'two',accessRole:'deputy'}),[]);
  assert.deepEqual(Access.assignable({key:'one',accessRole:'owner'},{key:'one',accessRole:'owner'}),[]);
});

test('staff manager DOM: safe names, search, hierarchy, confirmed role RPC and errors without false success',async()=>{
  const dom=new JSDOM('<main id="body"></main>',{runScripts:'outside-only'}),w=dom.window;
  const actor={key:ids[0],accessRole:'owner'};
  let members=[{key:ids[2],username:'<img src=x onerror=alert(1)>',accessRole:'editor',banned:false}],calls=[],fail=false;
  w.VocAccess=Access;w.eval(fs.readFileSync('vendor/staff-manager.js','utf8'));
  const client={staffMembers:async(search,offset)=>{calls.push(['search',search,offset]);return members;},setAccessRole:async(...args)=>{
    calls.push(['set',...args]);if(fail)throw Error('Сервер отказал');members[0].accessRole=args[1];return {ok:true};
  }};
  const open=w.VocStaffManager({client:()=>client,user:()=>actor,confirmAction:()=>true,openModal:(_title,html,bind)=>{const body=w.document.getElementById('body');body.innerHTML=html;bind(body);}});
  const settle=async()=>{await new Promise(setImmediate);await new Promise(setImmediate);};
  try{
    open();await settle();
    const doc=w.document;
    assert.equal(doc.querySelector('#staffList img'),null);
    assert.match(doc.querySelector('#staffList strong').textContent,/<img/);
    const select=doc.querySelector('#staffList select');assert.ok([...select.options].some(option=>option.value==='deputy'));
    select.value='deputy';[...doc.querySelectorAll('button')].find(b=>b.textContent==='Сохранить роль').click();await settle();
    assert.deepEqual(calls.find(c=>c[0]==='set'),['set',ids[2],'deputy','editor']);
    assert.match(doc.getElementById('staffStatus').textContent,/подтверждено/);
    fail=true;doc.querySelector('#staffList select').value='member';[...doc.querySelectorAll('button')].find(b=>b.textContent==='Сохранить роль').click();await settle();
    assert.equal(doc.getElementById('staffStatus').textContent,'Сервер отказал');
    actor.accessRole='deputy';members=[{key:ids[5],username:'Other deputy',accessRole:'deputy'}];open();await settle();assert.equal(doc.querySelector('#staffList select'),null);
    actor.accessRole='moderator';members=[{key:ids[4],username:'Member',accessRole:'member'}];open();await settle();assert.equal(doc.querySelector('#staffList select'),null);assert.match(doc.getElementById('staffList').textContent,/Заблокировать/);
  }finally{w.close();}
});

test('role transport: live role changes without logout; rejected old outbox does not prevent refresh or lose draft',async()=>{
  let role='editor',accessRevision=1,revision=1,profileCalls=0,deny=true;
  const values=new Map(),users=[],statuses=[];
  const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
  const prefix='voc_cloud_project.supabase.co';
  storage.setItem(prefix+'_session',JSON.stringify({access_token:'test-token',refresh_token:'refresh',expires_at:9999999999,user:{id:ids[2]}}));
  const snapshots=[];
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},
    {snapshot:value=>snapshots.push(value),user:value=>users.push(value),status:message=>statuses.push(message)},
    {storage,now:()=>Date.now(),fetch:async(url,options)=>{
      const body=JSON.parse(options.body||'{}');let data;
      if(url.endsWith('voc_me')){profileCalls++;data={key:ids[2],username:'Editor',accessRole:role,isAdmin:false};}
      else if(url.endsWith('voc_snapshot'))data=body.p_since===revision?{unchanged:true,cloudRevision:revision}:{cloudRevision:revision,stateRevision:1,accessRevision,state,chat:[],discussions:[],votes:{}};
      else if(url.endsWith('voc_access_me'))data={accessRole:role,isAdmin:['owner','deputy'].includes(role),accessRevision};
      else if(url.endsWith('voc_apply')){
        if(deny)return {ok:false,status:400,json:async()=>({message:'EDITOR_REQUIRED'})};
        data={ok:true,msgId:body.p_event.msgId,stateRevision:2};
      }else throw Error('Unexpected endpoint '+url);
      return {ok:true,json:async()=>data};
    }});
  await api.start();assert.equal(users.at(-1).accessRole,'editor');
  api.send({type:'state_commit',msgId:'draft',state});
  await new Promise(setImmediate);await api.sync();assert.equal(api.pendingCount,1);
  role='member';accessRevision++;revision++;await api.sync();
  assert.equal(users.at(-1).accessRole,'member');assert.equal(api.pendingCount,1);assert.equal(profileCalls,1);
  assert.equal(JSON.parse(api.exportPending())[0].packet.msgId,'draft');
  role='editor';accessRevision++;revision++;await api.sync();assert.equal(users.at(-1).accessRole,'editor');
  deny=false;await api.sync();assert.equal(api.pendingCount,0);assert.equal(profileCalls,1);
  assert.ok(statuses.some(message=>message.includes('редактора')));
});

test('role transport: editorial projection preserves canonical settings despite UI defaults in old snapshots',async()=>{
  const sent=[],storage={getItem:()=>null,setItem(){}};
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},
    {snapshot(){},user(){},status(){}},
    {storage,now:()=>0,fetch:async(url,options)=>{
      const body=JSON.parse(options.body);let result;
      if(url.includes('/auth/v1/token'))result={access_token:'token',expires_at:9999999999,user:{id:ids[2]}};
      else if(url.endsWith('voc_me'))result={key:ids[2],username:'Editor',accessRole:'editor'};
      else if(url.endsWith('voc_snapshot'))result={cloudRevision:1,stateRevision:1,state};
      else if(url.endsWith('voc_apply')){sent.push(body.p_event);result={ok:true,msgId:body.p_event.msgId,stateRevision:2};}
      else throw Error('Unexpected endpoint');
      return {ok:true,json:async()=>result};
    }});
  await api.auth({email:'editor@example.test',password:'test'});
  const normalized=structuredClone(state);normalized.navItems=[{id:'default'}];normalized.articles.post.title='New';normalized.siteTitle='Not allowed';
  api.send({type:'state_commit',msgId:'content',state:normalized});await new Promise(setImmediate);await api.sync();
  assert.equal(sent[0].state.articles.post.title,'New');assert.equal(sent[0].state.siteTitle,'Site');assert.ok(!('navItems' in sent[0].state));assert.equal(api.pendingCount,0);
});

test('RBAC SQL: editor can sync a dated ticker through existing allowed field, readers cannot; article content stays intact',async()=>{
 const db=await setup();try{
  await apply(db,0,{type:'state_commit',state});
  const next={...state,tickerItems:{mode:'daily',day:'2026-12-04',items:['Новость редактора на день']}};
  await apply(db,2,{type:'state_commit',state:next});
  const room=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  assert.deepEqual(room.tickerItems,next.tickerItems);assert.deepEqual(room.articles,state.articles);
  await assert.rejects(apply(db,4,{type:'state_commit',state:{...next,tickerItems:{mode:'daily',day:'2026-12-05',items:['Нельзя']}}}),/EDITOR_REQUIRED/);
 }finally{await db.close();}
});
