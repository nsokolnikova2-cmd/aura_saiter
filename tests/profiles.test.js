const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const Profile=require('../vendor/profile-model');
const createCloud=require('../vendor/cloud-sync');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const avatar='data:image/jpeg;base64,/9j/2Q==';
async function database(){
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    insert into auth.users values('${ids[0]}'),('${ids[1]}');`);
  await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
  return db;
}
async function as(db,uid,sql,args=[]){
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid||'']);
  await db.exec('set role '+(uid?'authenticated':'anon'));
  try{return (await db.query(sql,args)).rows;}finally{await db.exec('reset role');}
}

test('profile model: initials, safe avatar sources, file limits, centered recompression and bitmap disposal',async()=>{
  assert.equal(Profile.initials('Dofri Sanders'),'DS');
  assert.equal(Profile.initials('  Алексей  '),'А');
  assert.ok(Profile.validAvatar(avatar));
  for(const data of ['https://tracker.test/avatar.jpg','data:image/svg+xml;base64,AAA','data:text/html,hi',avatar+'A'.repeat(65536)])assert.equal(Profile.validAvatar(data),false);
  let decoded=0,closed=0,drawing;
  const canvas={getContext:()=>({fillRect(){},drawImage(...args){drawing=args;}}),toDataURL:(mime,quality)=>{assert.equal(mime,'image/jpeg');assert.equal(quality,0.82);return avatar;}};
  const env={decode:async()=>{decoded++;return {width:800,height:400,close(){closed++;}};},canvas:()=>canvas};
  await assert.rejects(Profile.prepareAvatar({size:10,type:'image/svg+xml'},env),/JPG/);
  await assert.rejects(Profile.prepareAvatar({size:6*1024*1024,type:'image/jpeg'},env),/5 МБ/);
  assert.equal(decoded,0);
  assert.equal(await Profile.prepareAvatar({size:100,type:'image/png'},env),avatar);
  assert.deepEqual(drawing.slice(1),[200,0,400,400,0,0,160,160]);
  assert.equal(canvas.width,160);assert.equal(closed,1);
  const cleaned=Profile.clean({username:'Тест',avatarData:'https://external.test/a',bio:'<script>test</script>',email:'private'});
  assert.equal(cleaned.avatarData,'');assert.equal(cleaned.bio,'<script>test</script>');assert.ok(!('email'in cleaned));
});

test('profiles SQL: own edits only, no role escalation, validation, public privacy, revisions and idempotent migration',async()=>{
  const db=await database();
  try{
    assert.ok(fs.readFileSync('cloud/schema.sql','utf8').endsWith(fs.readFileSync('cloud/profiles.sql','utf8')));
    for(const [i,id]of ids.entries())await as(db,id,'select public.voc_me($1,$2)',[i?'Другой':'Первый','Гражданин']);
    const change=async(uid,name,bio='',location='',photo='')=>(await as(db,uid,'select public.voc_profile_update($1,$2,$3,$4) as p',[name,bio,location,photo]))[0].p;
    await assert.rejects(as(db,null,"select public.voc_profile_update('Гость','','','')"),/permission denied/);
    await assert.rejects(as(db,ids[0],'update public.voc_profiles set is_admin=true'),/permission denied/);
    await assert.rejects(as(db,ids[0],"select public.voc_profile_update(p_id=>$1,p_username=>'Другой')",[ids[1]]),/does not exist/);
    await assert.rejects(change(ids[0],'ДРУГОЙ'),/unique/);
    await assert.rejects(change(ids[0],'A'),/INVALID_USERNAME/);
    for(const label of ['', 'a'.repeat(81), 'Статус\nНовый'])await assert.rejects(as(db,ids[0],"select public.voc_profile_update('Первый','','','',$1)",[label]),/INVALID_STATUS/);
    const changedStatus=(await as(db,ids[0],"select public.voc_profile_update('Первый','','','','Администратор') as p"))[0].p;
    assert.equal(changedStatus.role,'Администратор');assert.equal(changedStatus.isAdmin,false);
    await assert.rejects(as(db,ids[0],"select public.voc_apply('{\"type\":\"votes_reset\",\"msgId\":\"status-cannot-elevate\",\"pollId\":\"test\"}')"),/ADMIN_REQUIRED/);
    await assert.rejects(change(ids[0],'Имя\nНовое'),/INVALID_USERNAME/);
    await assert.rejects(change(ids[0],'Первый','a'.repeat(501)),/INVALID_BIO/);
    await assert.rejects(change(ids[0],'Первый','','a'.repeat(81)),/INVALID_LOCATION/);
    for(const photo of ['https://external.test/a.jpg','data:image/svg+xml;base64,PHN2Zz4=','data:image/jpeg;base64,SGVsbG8='])await assert.rejects(change(ids[0],'Первый','','',photo),/INVALID_AVATAR/);
    const before=(await db.query('select revision,state_revision,profiles_revision from public.voc_room')).rows[0];
    const saved=await change(ids[0],'Новый позывной','<b>Это обычный текст</b>','Корусант',avatar);
    assert.equal(saved.key,ids[0]);assert.equal(saved.avatarData,avatar);assert.equal(saved.isAdmin,false);
    const after=(await db.query('select revision,state_revision,profiles_revision from public.voc_room')).rows[0];
    assert.equal(Number(after.revision),Number(before.revision)+1);assert.equal(after.state_revision,before.state_revision);assert.equal(Number(after.profiles_revision),Number(before.profiles_revision)+1);
    const other=(await as(db,ids[1],"select public.voc_me('Игнорировать','Сенат') as p"))[0].p;
    assert.equal(other.username,'Другой');assert.equal(other.role,'Гражданин');assert.equal(other.avatarData,'');
    const list=(await as(db,null,'select public.voc_public_profiles($1::uuid[],$2::jsonb) as p',[ids,'{}']))[0].p;
    assert.equal(list.length,2);assert.ok(!JSON.stringify(list).match(/email|isAdmin|password|token/i));
    const known=Object.fromEntries(list.map(p=>[p.key,String(p.updatedAt)]));
    assert.deepEqual((await as(db,null,'select public.voc_public_profiles($1::uuid[],$2::jsonb) as p',[ids,JSON.stringify(known)]))[0].p,[]);
    await change(ids[0],'Новый позывной','Описание изменено');
    const delta=(await as(db,null,'select public.voc_public_profiles($1::uuid[],$2::jsonb) as p',[ids,JSON.stringify(known)]))[0].p;
    assert.equal(delta.length,1);assert.equal(delta[0].avatarData,'');
    await assert.rejects(as(db,null,'select public.voc_public_profiles($1::uuid[])',[Array(51).fill(ids[0])]),/INVALID_PROFILE_REQUEST/);
    await db.exec(fs.readFileSync('cloud/profiles.sql','utf8'));
    const restored=(await as(db,ids[0],"select public.voc_me('Старый ник','Сенат') as p"))[0].p;
    assert.equal(restored.username,'Новый позывной');assert.equal(restored.bio,'Описание изменено');assert.equal(restored.role,'Администратор');
  }finally{await db.close();}
});

test('profile transport: save/read from independent client, confirmed state, keep editorial outbox intact and restore on login',async()=>{
  const db=await database();
  try{
    let offline=false,blockEvents=false;
    const storage=()=>{const map=new Map();return {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};};
    const fakeFetch=async(url,options)=>{
      if(offline)throw new Error('offline');
      const body=JSON.parse(options.body),uid=options.headers.Authorization==='Bearer first'?ids[0]:options.headers.Authorization==='Bearer second'?ids[1]:null;
      try{
        let result;
        if(url.includes('/auth/v1/token'))result={access_token:body.email==='one@test.invalid'?'first':'second',refresh_token:'refresh',expires_at:9999999999,user:{id:body.email==='one@test.invalid'?ids[0]:ids[1],user_metadata:{username:body.email==='one@test.invalid'?'Первый':'Второй'}}};
        else if(url.endsWith('voc_me'))result=(await as(db,uid,'select public.voc_me($1,$2) as p',[body.p_username,body.p_role]))[0].p;
        else if(url.endsWith('voc_profile_update'))result=(await as(db,uid,'select public.voc_profile_update($1,$2,$3,$4,$5) as p',[body.p_username,body.p_bio,body.p_location,body.p_avatar_data,body.p_role??null]))[0].p;
        else if(url.endsWith('voc_public_profiles'))result=(await as(db,null,'select public.voc_public_profiles($1::uuid[],$2::jsonb) as p',[body.p_ids,JSON.stringify(body.p_known)]))[0].p;
        else if(url.endsWith('voc_apply')) {if(blockEvents)throw Error('event delivery paused');result=(await as(db,uid,'select public.voc_apply($1::jsonb,$2) as p',[JSON.stringify(body.p_event),body.p_expected]))[0].p;}
        else if(url.endsWith('voc_snapshot'))result=(await as(db,null,'select public.voc_snapshot($1) as p',[body.p_since]))[0].p;
        else throw Error('unexpected request');
        return {ok:true,json:async()=>result};
      }catch(error){return {ok:false,status:400,json:async()=>({message:error.message})};}
    };
    const create=(store=storage())=>{let user;const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{user:value=>{user=value;},snapshot(){},status(){}},{storage:store,fetch:fakeFetch,now:()=>Date.now()});return {api,get user(){return user;},store};};
    const first=create(),second=create();
    await first.api.auth({email:'one@test.invalid',password:'password',register:false});
    await second.api.auth({email:'two@test.invalid',password:'password',register:false});
    offline=true;
    first.api.send({type:'chat_msg',msgId:'queued-profile-test',message:{id:'queued-profile-test',text:'Очередь'}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(first.api.pendingCount,1);offline=false;blockEvents=true;
    await first.api.saveProfile({username:'Первый новый',role:'Голонет',bio:'О себе',location:'Набу',avatarData:avatar});
    assert.equal(first.api.pendingCount,1,'profile save must never reload/reset the message outbox');
    assert.match(first.api.exportPending(),/queued-profile-test/);
    blockEvents=false;await first.api.sync();assert.equal(first.api.pendingCount,0);
    assert.equal(first.user.username,'Первый новый');assert.equal(first.user.avatarData,avatar);
    const seen=await second.api.publicProfiles([ids[0]]);assert.equal(seen[0].bio,'О себе');assert.equal(seen[0].role,'Голонет');assert.equal(seen[0].avatarData,avatar);
    offline=true;
    await assert.rejects(first.api.saveProfile({username:'Не сохранено',bio:'',location:'',avatarData:''}),/offline/);
    assert.equal(first.user.username,'Первый новый');offline=false;
    const restored=create(first.store);await restored.api.start();assert.equal(restored.user.username,'Первый новый');assert.equal(restored.user.avatarData,avatar);
    await assert.rejects(second.api.saveProfile({username:'Первый новый',bio:'',location:'',avatarData:''}),/занят/);
    assert.equal(second.user.username,'Второй');
  }finally{await db.close();}
});

test('profile transport: missing migration is actionable; late profile response cannot restore a logged-out account',async()=>{
  let release,mode='missing';
  const changed={key:ids[0],username:'Поздний ответ',role:'Гражданин'};
  let user;
  const map=new Map();
  const api=createCloud({url:'https://project.supabase.co',publishableKey:'sb_publishable_test'},{user:value=>{user=value;},snapshot(){},status(){}},{storage:{getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)},now:()=>Date.now(),fetch:async(url)=>{
    if(url.includes('/auth/v1/token'))return {ok:true,json:async()=>({access_token:'token',expires_at:9999999999,user:{id:ids[0]}})};
    if(url.endsWith('voc_me'))return {ok:true,json:async()=>({key:ids[0],username:'Первый',role:'Гражданин'})};
    if(url.endsWith('voc_snapshot'))return {ok:true,json:async()=>({stateRevision:0,cloudRevision:0})};
    if(url.endsWith('voc_profile_update')){
      if(mode==='missing')return {ok:false,status:404,json:async()=>({code:'PGRST202',message:'Could not find the function public.voc_profile_update'})};
      await new Promise(resolve=>{release=resolve;});return {ok:true,json:async()=>changed};
    }
    return {ok:true,status:204};
  }});
  await api.auth({email:'user@test.invalid',password:'password',register:false});
  const draft={username:'Новый',bio:'',location:'',avatarData:''};
  await assert.rejects(api.saveProfile(draft),/cloud\/profiles.sql/);
  assert.equal(user.username,'Первый');
  mode='delay';const saving=api.saveProfile(draft);
  await new Promise(resolve=>setImmediate(resolve));
  await api.logout();release();
  await assert.rejects(saving,/Аккаунт изменился/);
  assert.equal(user,null);
});
