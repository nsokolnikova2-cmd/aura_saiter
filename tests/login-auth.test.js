const {test}=require('node:test');const assert=require('node:assert/strict');const createCloud=require('../vendor/cloud-sync');
const id='11111111-1111-4111-8111-111111111111';
function fixture(options={}){
 const calls=[],saved=new Map(),users=[],snapshots=[];let email=options.email||'',collision=options.collision||'',display=options.display||'';
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},{user:value=>users.push(value),snapshot:value=>snapshots.push(value),status(){}},{now:Date.now,storage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},fetch:async(url,opts)=>{
  const body=JSON.parse(opts.body||'{}');calls.push({url,body,opts});let value;
  if(url.endsWith('/settings'))value={mailer_autoconfirm:options.confirmation!==true};
  else if(url.includes('/signup')||url.includes('/token')){
   if(url.includes('/signup')&&options.signupError)return {ok:false,status:422,json:async()=>({code:'user_already_exists',message:'User already registered'})};
   if(url.includes('/signup')&&options.noToken)return {ok:true,status:200,json:async()=>({user:{id}})};
   email=body.email;value={access_token:'valid-user-token',refresh_token:'refresh-token',expires_at:9999999999,user:{id,email,user_metadata:{username:display||body.data?.username||'Старый персонаж'}}};
  }
  else if(url.endsWith('voc_me')){if(collision)return {ok:false,status:409,json:async()=>({code:'23505',message:'duplicate key violates '+collision})};value={key:id,username:display||body.p_username,accessRole:options.accessRole||'member',role:'Гражданин'};}
  else if(url.endsWith('voc_access_me'))value={key:id,accessRole:options.accessRole||'member',isAdmin:options.accessRole==='owner'};
  else if(url.endsWith('voc_snapshot'))value={state:{articles:{}},cloudRevision:0,stateRevision:0,chat:[],discussions:[]};
  else if(url.endsWith('/logout')||url.endsWith('/resend'))value={};
  else throw Error('Unexpected '+url);
  return {ok:true,status:200,json:async()=>value};
 }});
 return {api,calls,saved,users,snapshots,repair(){collision='';},rename(value){display=value;}};
}

test('Login-only signup: reserved alias stays internal, Supabase handles password/session, initial callsign uses login',async()=>{
 const f=fixture(),password='Exact Password 123!';const result=await f.api.auth({login:'CT-7567.Rex',password,register:true});
 const signup=f.calls.find(c=>c.url.endsWith('/signup'));assert.equal(signup.body.email,'ct-7567.rex@login.voice-of-coruscant.invalid');assert.equal(signup.body.password,password);assert.equal(signup.body.data.username,'CT-7567.Rex');assert.equal(result.user.key,id);assert.equal(result.user.accessRole,'member');assert.equal(f.api.loginIdentifier,'ct-7567.rex');
 assert.equal(f.calls[0].url,'https://project.supabase.co/auth/v1/settings');assert.ok(!f.calls.some(c=>c.url.endsWith('/resend')));assert.ok(!JSON.stringify([...f.saved.values()]).includes(password));assert.ok(!JSON.stringify(f.users).includes('@'));assert.ok(!JSON.stringify(f.snapshots).includes('@'));assert.equal(f.api.pendingCount,0);
});

test('Login-only signin: canonical casing is stable and changing a character callsign cannot change login',async()=>{
 const f=fixture();await f.api.auth({login:'Captain_Rex',password:'password',register:true});f.rename('Совсем другой персонаж');await f.api.logout();assert.equal(f.api.loginIdentifier,'');
 const result=await f.api.auth({login:'CAPTAIN_REX',password:'password',register:false});const token=f.calls.findLast(c=>c.url.includes('/token'));
 assert.equal(token.body.email,'captain_rex@login.voice-of-coruscant.invalid');assert.equal(result.user.username,'Совсем другой персонаж');assert.equal(result.user.key,id);assert.equal(f.api.loginIdentifier,'captain_rex');assert.equal(f.calls.filter(c=>c.url.endsWith('/signup')).length,1);
});

test('Existing email account signs in unchanged: no signup, alias or settings migration, UUID and role survive',async()=>{
 const f=fixture({display:'Старый персонаж',accessRole:'owner'});const result=await f.api.auth({login:'old@example.test',password:'Old Password!',register:false});
 const token=f.calls.find(c=>c.url.includes('/token'));assert.deepEqual(token.body,{email:'old@example.test',password:'Old Password!'});assert.ok(!f.calls.some(c=>c.url.endsWith('/settings')||c.url.endsWith('/signup')));assert.equal(result.user.key,id);assert.equal(result.user.username,'Старый персонаж');assert.equal(result.user.accessRole,'owner');assert.equal(f.api.loginIdentifier,'old@example.test');
});

test('Login validation fails before networking; no invalid dotted aliases or email registration in new UI contract',async()=>{
 const f=fixture();for(const login of ['', 'ab','Рекс','name with spaces','_Rex','a..b','Rex.','old@example.test'])await assert.rejects(f.api.auth({login,password:'password',register:true}));assert.equal(f.calls.length,0);
});

test('Confirm email enabled: registration stops before signup, no unusable fake-mail account and no email sending',async()=>{
 const f=fixture({confirmation:true});await assert.rejects(f.api.auth({login:'NewReader',password:'password',register:true}),e=>e.code==='LOGIN_SETUP_REQUIRED');assert.deepEqual(f.calls.map(c=>c.url),['https://project.supabase.co/auth/v1/settings']);assert.equal(f.users.length,0);assert.equal(f.saved.size,0);
});

test('Missing session and duplicate login are honest errors, not a successful login or a request to wait for email',async()=>{
 const f=fixture({noToken:true});await assert.rejects(f.api.auth({login:'NewReader',password:'password',register:true}),e=>e.code==='LOGIN_CONFIRMATION_BLOCKED');assert.equal(f.users.length,0);assert.equal(f.saved.size,0);
 const duplicate=fixture({signupError:true});await assert.rejects(duplicate.api.auth({login:'NewReader',password:'password',register:true}),/логин или email уже зарегистрирован/);assert.equal(duplicate.users.length,0);
});

test('Initial callsign collision is repairable without changing login or creating a second Auth account',async()=>{
 for(const collision of ['voc_username_unique','voc_character_username_unique']){
  const f=fixture({collision});await assert.rejects(f.api.auth({login:'Captain_Rex',password:'password',register:true}),e=>e.needsNickname===true);f.repair();
  const result=await f.api.auth({login:'Captain_Rex',username:'Рекс 7567',password:'password',register:true});assert.equal(result.user.username,'Рекс 7567');assert.equal(f.api.loginIdentifier,'captain_rex');assert.equal(f.calls.filter(c=>c.url.endsWith('/signup')).length,1);assert.equal(f.calls.findLast(c=>c.url.includes('/token')).body.email,'captain_rex@login.voice-of-coruscant.invalid');
 }
});

test('Mail resend is retained only for real legacy addresses, never for login aliases',async()=>{
 const f=fixture();await assert.rejects(f.api.resendConfirmation('NewReader'),/письма не отправляются/);await assert.rejects(f.api.resendConfirmation('newreader@login.voice-of-coruscant.invalid'),/письма не отправляются/);assert.equal(f.calls.length,0);await f.api.resendConfirmation('old@example.test');assert.equal(f.calls[0].body.email,'old@example.test');
});
