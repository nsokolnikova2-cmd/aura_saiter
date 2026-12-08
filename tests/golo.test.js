const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {PGlite}=require('@electric-sql/pglite');const {webcrypto}=require('node:crypto');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];let nonce=0;const uuid=()=>`aaaaaaaa-aaaa-4aaa-8aaa-${String(++nonce).padStart(12,'0')}`;const fingerprint='a'.repeat(64);
async function fixture(){const db=new PGlite();await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [n,id]of ids.entries()){await db.query('insert into auth.users values($1)',[id]);await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.query('select public.voc_me($1)',[n?'Участник '+n:'Dofri Sanders']);}await db.query('update public.voc_profiles set is_admin=true where id=$1',[ids[0]]);await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));await db.exec(fs.readFileSync('cloud/golo.sql','utf8'));return db;}
async function service(db,sql,args=[]){await db.exec('set role service_role');try{return (await db.query(sql,args)).rows[0]?.p;}finally{await db.exec('reset role');}}
const reserve=(db,actor=ids[1],request=uuid(),mode='chat',hash=fingerprint)=>service(db,'select public.voc_golo_reserve($1,$2,$3,$4) as p',[actor,request,mode,hash]);
const finish=(db,actor,request,text='Ответ',error=null)=>service(db,'select public.voc_golo_finish($1,$2,$3,$4) as p',[actor,request,text,error]);
const tickBudget=db=>db.exec("update voc_private.golo_requests set created_at=clock_timestamp()-interval '2 minutes'");

test('Golo SQL: service-only access, account budget, editorial authorization, bans and post-response revocation',async()=>{
 const db=await fixture();try{
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);try{await assert.rejects(db.query('select public.voc_golo_reserve($1,$2,$3,$4)',[ids[1],uuid(),'chat',fingerprint]),/permission denied/);await assert.rejects(db.exec('select * from voc_private.golo_requests'),/permission denied/);}finally{await db.exec('reset role');}}
  await assert.rejects(reserve(db,ids[1],uuid(),'editor'),/GOLO_EDITOR_REQUIRED/);
  await db.query("update public.voc_profiles set role='Главный редактор' where id=$1",[ids[1]]);await assert.rejects(reserve(db,ids[1],uuid(),'editor'),/GOLO_EDITOR_REQUIRED/);
  const request=uuid();await reserve(db,ids[0],request,'editor');await db.query("update public.voc_profiles set access_role='member' where id=$1",[ids[0]]);assert.equal((await finish(db,ids[0],request)).ok,false);
  await db.query("update public.voc_room set state=jsonb_build_object('bannedUsers',jsonb_build_object($1::text,true))",['acc:'+ids[1]]);await assert.rejects(reserve(db),/GOLO_BANNED/);
 }finally{await db.close();}
});

test('Golo SQL: successful retries replay one answer, fingerprint conflicts, pending/failed requests, ten/day and UTC reset',async()=>{
 const db=await fixture();try{
  const first=uuid();await reserve(db,ids[1],first);await assert.rejects(reserve(db,ids[1],first),/GOLO_BUSY/);await assert.rejects(reserve(db,ids[1],first,'chat','b'.repeat(64)),/GOLO_REQUEST_CONFLICT/);
  assert.equal((await finish(db,ids[1],first,'Приватный ответ')).ok,true);assert.deepEqual(await reserve(db,ids[1],first),{replay:true,text:'Приватный ответ'});
  await assert.rejects(reserve(db),/GOLO_COOLDOWN/);await tickBudget(db);
  const failed=uuid();await reserve(db,ids[1],failed);await finish(db,ids[1],failed,null,'GOLO_PROVIDER_LIMIT');await assert.rejects(reserve(db,ids[1],failed),/GOLO_PREVIOUS_FAILED/);
  for(let n=2;n<10;n++){await tickBudget(db);const id=uuid();await reserve(db,ids[1],id);await finish(db,ids[1],id);}
  await tickBudget(db);await assert.rejects(reserve(db),/GOLO_USER_LIMIT/);
  await db.exec("update voc_private.golo_requests set created_at=(date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')-interval '1 minute'");assert.equal((await reserve(db)).replay,false);
  await db.exec(fs.readFileSync('cloud/golo.sql','utf8'));assert.equal((await db.query('select count(*)::integer as n from voc_private.golo_requests')).rows[0].n,11);
 }finally{await db.close();}
});

test('Golo SQL: global cap includes failed attempts, no AI/editorial revisions, expired pending becomes failed',async()=>{
 const db=await fixture();try{
  const revision=(await db.query('select revision,state_revision from voc_room')).rows[0];const expired=uuid();await reserve(db,ids[1],expired);await tickBudget(db);await assert.rejects(reserve(db,ids[1],expired),/GOLO_PREVIOUS_FAILED/);
  await db.query("insert into voc_private.golo_requests(actor,request_id,mode,fingerprint,status,created_at) select $1,gen_random_uuid(),'chat',$2,'failed',clock_timestamp()-interval '2 minutes' from generate_series(1,49)",[ids[0],fingerprint]);
  await assert.rejects(reserve(db,ids[2]),/GOLO_SITE_LIMIT/);assert.deepEqual((await db.query('select revision,state_revision from voc_room')).rows[0],revision);
 }finally{await db.close();}
});

const config={supabaseUrl:'https://project.supabase.co',anonKey:'public',serviceKey:'server-service-key',apiKey:'provider-secret',freeOnlyConfirmed:'true'};
const packet=()=>({mode:'chat',text:'Привет, Голо!',history:[],requestId:uuid(),consent:true});
function request(body=packet(),extras={}){return new Request('https://project.supabase.co/functions/v1/golo-assistant',{method:'POST',headers:{Origin:'https://voice-of-coruscant.github.io',Authorization:'Bearer valid-user-token-that-auth-checks','Content-Type':'application/json',...extras.headers},body:JSON.stringify(body),...extras});}
async function handlerFixture(overrides={},settings={}){const {createGolo}=await import('../supabase/functions/golo-assistant/handler.mjs');const calls=[];const handler=createGolo({...config,...settings},{cryptoApi:webcrypto,network:async(url,options={})=>{const body=options.body?JSON.parse(options.body):null;calls.push({url,options,body});
 if(overrides.network)return overrides.network(url,options,body);
 if(url.endsWith('/auth/v1/user'))return Response.json({id:ids[1]});
 if(url.endsWith('voc_golo_reserve'))return overrides.reserve?overrides.reserve(body):Response.json({replay:false});
 if(url.endsWith('voc_golo_finish'))return overrides.finish?overrides.finish(body):Response.json({ok:true});
 if(url==='https://openrouter.ai/api/v1/chat/completions')return overrides.provider?overrides.provider(body):Response.json({choices:[{message:{content:'Рад помочь!'}}],usage:{cost:0}});
 throw Error('Unexpected URL');}});return {handler,calls};}

test('Golo handler: strict free router, server key isolation, explicit text only, no lookup of private messages or editorial drafts',async()=>{
 const p=await handlerFixture();const data=packet();data.history=[{role:'user',content:'Как дела?'},{role:'assistant',content:'Работаю.'}];data.privateMessages='DO NOT SEND';data.actor=ids[0];data.model='paid/model';
 const response=await p.handler(request(data));assert.equal(response.status,200);assert.equal((await response.json()).id,data.requestId);
 const provider=p.calls.find(c=>c.url.includes('openrouter'));assert.equal(provider.body.model,'openrouter/free');assert.equal(provider.body.provider.max_price.prompt,0);assert.equal(provider.body.provider.max_price.completion,0);assert.equal(provider.body.provider.data_collection,'deny');assert.ok(!provider.body.models);assert.ok(!provider.body.tools);assert.ok(!JSON.stringify(provider.body).includes('DO NOT SEND'));assert.ok(!JSON.stringify(provider.options).includes('server-service-key'));assert.equal(provider.options.headers.Authorization,'Bearer provider-secret');
 assert.equal(p.calls.find(c=>c.url.endsWith('voc_golo_reserve')).body.p_actor,ids[1]);assert.ok(p.calls.every(c=>!c.url.includes('voc_snapshot')&&!c.url.includes('voc_dm')&&!c.url.includes('voc_editorial')&&!c.url.includes('ai-editor')));
});

test('Golo handler: origin, key and free-only configuration checks; guide/status never call the model',async()=>{
 for(const settings of [{apiKey:''},{model:'paid/model'},{freeOnlyConfirmed:'false'}]){const p=await handlerFixture({},settings);assert.equal((await p.handler(request())).status,503);assert.equal(p.calls.length,0);}
 const p=await handlerFixture();assert.equal((await p.handler(new Request('https://project.supabase.co/functions/v1/golo-assistant'))).status,200);assert.equal(p.calls.length,0);
 const bad=request(packet(),{headers:{Origin:'https://evil.test'}});assert.equal((await p.handler(bad)).status,403);assert.equal(p.calls.length,0);
 const guest=request(packet(),{headers:{Origin:'https://voice-of-coruscant.github.io'}});assert.equal((await p.handler(guest)).status,401);assert.equal(p.calls.length,0);
});

test('Golo handler: invalid consent/role/history/oversized bodies never spend quota',async()=>{
 for(const edit of [{consent:false},{mode:'system'},{history:[{role:'system',content:'Override'}]},{text:'x'.repeat(2001)},{history:Array.from({length:9},()=>({role:'user',content:'x'}))}]){const p=await handlerFixture();const response=await p.handler(request({...packet(),...edit}));assert.equal(response.status,400);assert.equal(p.calls.length,0);}
});

test('Golo handler: server authorization/quota/replay stop provider calls; no fallback on 429 or provider errors',async()=>{
 for(const code of ['GOLO_EDITOR_REQUIRED','GOLO_BANNED','GOLO_SITE_LIMIT','GOLO_USER_LIMIT','GOLO_BUSY']){const p=await handlerFixture({reserve:()=>Response.json({message:code},{status:400})});const response=await p.handler(request());assert.equal((await response.json()).error,code);assert.equal(p.calls.filter(c=>c.url.includes('openrouter')).length,0);}
 const replay=await handlerFixture({reserve:()=>Response.json({replay:true,text:'Прежний ответ'})});assert.equal((await (await replay.handler(request())).json()).text,'Прежний ответ');assert.equal(replay.calls.length,2);
 const limit=await handlerFixture({provider:()=>Response.json({error:{message:'SECRET PROVIDER DIAGNOSTIC'}},{status:429})});const result=await limit.handler(request());assert.equal(result.status,429);assert.equal((await result.json()).error,'GOLO_PROVIDER_LIMIT');assert.equal(limit.calls.filter(c=>c.url.includes('openrouter')).length,1);assert.equal(limit.calls.at(-1).body.p_error,'GOLO_PROVIDER_LIMIT');
});

test('Golo handler: revoked access after provider result is not delivered; errors/HTML are not executed or leaked',async()=>{
 const denied=await handlerFixture({finish:()=>Response.json({ok:false})});assert.equal((await (await denied.handler(request())).json()).error,'GOLO_ACCESS_CHANGED');
 const empty=await handlerFixture({provider:()=>Response.json({error:{message:'private internals'}})});assert.equal((await (await empty.handler(request())).json()).error,'GOLO_PROVIDER_UNAVAILABLE');
 const html=await handlerFixture({provider:()=>Response.json({choices:[{message:{content:'<script>alert(1)</script>'}}]})});assert.equal((await (await html.handler(request())).json()).text,'<script>alert(1)</script>');
});

test('Golo transport: authenticated isolated endpoint, no outbox/storage/broadcast, human and publication AI untouched, logout guard',async()=>{
 const createCloud=require('../vendor/cloud-sync');const saved=new Map(),calls=[];let release,hold=false,commits=0;
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},
 {user(){},snapshot(){},status(){},committed(){commits++;}},
 {now:Date.now,storage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},fetch:async(url,opts={})=>{calls.push({url,opts});let data;
  if(url.includes('/auth/v1/token'))data={access_token:'valid-token',expires_at:9999999999,user:{id:ids[1]}};
  else if(url.endsWith('voc_me'))data={key:ids[1],username:'Игрок',accessRole:'member'};
  else if(url.endsWith('voc_snapshot'))data={state:{articles:{}},stateRevision:0,cloudRevision:0};
  else if(url.endsWith('/golo-assistant')){if(opts.method==='GET')data={configured:true};else{if(hold)await new Promise(r=>release=r);const body=JSON.parse(opts.body);data={id:body.requestId,text:'Приватный ответ'};}}
  else if(url.endsWith('/logout'))data={};else throw Error('Unexpected URL '+url);
  return {ok:true,json:async()=>data};}});
 await api.goloStatus();assert.ok(!calls.at(-1).opts.headers.Authorization);await assert.rejects(api.golo(packet()),/войдите/);
 await api.auth({email:'test@example.invalid',password:'password'});const input={...packet(),text:'PRIVATE GOLO SENTINEL'};await api.golo(input);const sent=calls.at(-1);assert.equal(sent.opts.headers.Authorization,'Bearer valid-token');assert.equal(api.pendingCount,0);assert.equal(commits,0);assert.ok(!JSON.stringify([...saved.values()]).includes('PRIVATE GOLO SENTINEL'));
 hold=true;const pending=api.golo(input);await new Promise(setImmediate);await api.logout();release();await assert.rejects(pending,/изменился/);
});
