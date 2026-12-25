const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const {JSDOM}=require('jsdom');
const ids=Array.from({length:5},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`);
const roles=['owner','deputy','editor','moderator','member'];
const body={title:'Матч на Чандриле',lead:'Команда столицы одержала победу в товарищеской встрече.',paragraphs:['На Чандриле завершился местный турнир.'],planet:'Чандрила',tags:'спорт, Чандрила'};
async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;`);
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(let i=0;i<ids.length;i++)await db.query('insert into auth.users values($1)',[ids[i]]);
 for(let i=0;i<ids.length;i++)await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,$3)',[ids[i],i===0?'Dofri Sanders':'Test '+i,i===0]);
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 for(let i=1;i<roles.length;i++)await db.query('update public.voc_profiles set access_role=$1,is_admin=$2 where id=$3',[roles[i],i===1,ids[i]]);
 await db.exec(fs.readFileSync('cloud/ai-editor.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(require('../state.json'))]);
 return db;
}
async function call(db,index,action,data={}){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[index===null?'':ids[index]]);await db.exec('set role '+(index===null?'anon':'authenticated'));
 try{return (await db.query('select public.voc_ai($1,$2::jsonb) as r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}
}
async function worker(db,action,data={}){if(action==='claim')data={protocol:2,...data};await db.exec('set role service_role');try{return (await db.query('select public.voc_ai_worker($1,$2::jsonb) as r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}}
const complete=(job,extra={})=>({id:job.item.id,lease:job.lease,revision:job.item.revision,contextRevision:job.contextRevision,roomRevision:job.roomRevision,checked:true,body,...extra});
async function configure(db,extra={}){return call(db,0,'settings',{timezone:'Europe/Moscow',publishHour:0,canon:'Республика. Чандрила — планета. События RP вымышлены.',enabled:true,autoPublish:false,...extra});}

test('AI SQL: editorial access, private data, owner settings, quota/lease and assistant ownership',async()=>{
 const db=await setup();try{
  for(const actor of [null,3,4])await assert.rejects(call(db,actor,'list'),/permission denied|EDITOR_REQUIRED/);
  for(const table of ['ai_config','ai_items','ai_media']){await db.exec('set role authenticated');await assert.rejects(db.query('select * from voc_private.'+table),/permission denied/);await db.exec('reset role');}
  await assert.rejects(call(db,2,'settings',{}),/SETTINGS_FORBIDDEN/);
  await assert.rejects(call(db,2,'media',{}),/SETTINGS_FORBIDDEN/);
  const mine=await call(db,2,'new'),others=await call(db,0,'new');
  assert.equal((await call(db,2,'list')).items.some(i=>i.id===others.id),false);
  await assert.rejects(call(db,2,'save',{id:others.id,revision:others.revision,body}),/AI_DRAFT_NOT_FOUND/);
  const state=await call(db,0,'list');assert.equal(state.config.enabled,false);assert.ok(!JSON.stringify(state).includes('scheduler_token'));assert.ok(!JSON.stringify(state).includes('lease'));
  const job=await worker(db,'claim',{actor:ids[2],id:mine.id,notes:'Точные факты редактора'});
  assert.equal(job.notes,'Точные факты редактора');assert.ok(job.archive.length);
  assert.equal((await worker(db,'claim',{actor:ids[2],id:mine.id})).reason,'busy');
  await worker(db,'complete',complete(job,{actor:ids[2]}));
  const saved=(await call(db,2,'list')).items.find(i=>i.id===mine.id);assert.equal(saved.body.title,body.title);
  await assert.rejects(call(db,2,'save',{id:saved.id,revision:1,body}),/AI_REVISION_CONFLICT/);
  const published=await call(db,2,'publish',{id:saved.id,revision:saved.revision});assert.ok(published.result.startsWith('ai-'));
  await assert.rejects(call(db,2,'publish',{id:saved.id,revision:saved.revision}),/AI_REVISION_CONFLICT/);
  await db.exec('update voc_private.ai_config set used=20');
  await assert.rejects(worker(db,'claim',{actor:ids[0],id:others.id}),/AI_DAILY_LIMIT/);
  await db.exec('set role authenticated');await assert.rejects(db.query("select public.voc_ai_worker('claim','{}')"),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}
});

test('AI SQL: rolling 14 dates, unapproved daily publication, paused exclusion, stale contexts and downstream invalidation',async()=>{
 const db=await setup();try{
  await configure(db,{autoPublish:true});await call(db,2,'seed');await call(db,2,'seed');
  let list=await call(db,0,'list');assert.equal(list.items.length,14);assert.equal(list.items[0].target_date,list.today);
  const today=list.items[0],tomorrow=list.items[1];
  await assert.rejects(call(db,2,'publish',{id:today.id,revision:today.revision}),/AI_RP_REQUIRES_DATE_AND_CHECK/);
  const job=await worker(db,'claim',{});assert.equal(job.item.id,today.id);
  const result=await worker(db,'complete',complete(job));assert.ok(result.postId,'draft without approval publishes on its day');
  list=await call(db,0,'list');assert.equal(list.items[0].status,'published');
  const article=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[result.postId];
  assert.equal(article.paragraphs[0],body.paragraphs[0]);assert.equal(article.badge,'РЕДАКЦИЯ');assert.equal(article.newsPriority,'bulletin');assert.equal(article.aiTargetDate,list.today);
  assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null,'no duplicate publication');
  const second=await worker(db,'claim',{});assert.equal(second.item.id,tomorrow.id);
  await worker(db,'complete',complete(second));
  list=await call(db,0,'list');const next=list.items[1];assert.equal(next.status,'draft');assert.equal(next.post_id,null,'future date not published');
  await call(db,2,'pause',{id:next.id,revision:next.revision});
  const third=await worker(db,'claim',{});assert.notEqual(third.item.id,next.id);
  await db.exec('update public.voc_room set state_revision=state_revision+1');
  await assert.rejects(worker(db,'complete',complete(third)),/AI_CONTEXT_CHANGED/);
  await worker(db,'fail',{lease:third.lease,error:'AI_CONTEXT_CHANGED'});
  await db.exec('update voc_private.ai_config set cooldown_until=null');
  const fourth=await worker(db,'claim',{});await worker(db,'complete',complete(fourth));
  list=await call(db,0,'list');const prepared=list.items.find(i=>i.id===fourth.item.id);
  const later=list.items.find(i=>i.target_date>prepared.target_date);const future=await worker(db,'claim',{actor:ids[2],id:later.id});await worker(db,'complete',complete(future));
  await call(db,2,'save',{id:prepared.id,revision:prepared.revision,body:{...body,title:'Результат матча изменён'}});
  list=await call(db,0,'list');assert.equal(list.items.find(i=>i.id===later.id).status,'stale');assert.equal(list.items.find(i=>i.id===next.id).status,'paused');
 }finally{await db.close();}
});

test('AI SQL: human edit/revocation during generation wins; safe publication escapes text and uses approved media only',async()=>{
 const db=await setup();try{
  const item=await call(db,2,'new');const job=await worker(db,'claim',{actor:ids[2],id:item.id});
  await call(db,2,'save',{id:item.id,revision:item.revision,body});
  await assert.rejects(worker(db,'complete',complete(job,{actor:ids[2]})),/AI_CONTEXT_CHANGED/);
  await worker(db,'fail',{lease:job.lease,error:'AI_CONTEXT_CHANGED'});await db.exec('update voc_private.ai_config set cooldown_until=null');
  const next=await worker(db,'claim',{actor:ids[2],id:item.id});
  await db.query("update public.voc_profiles set access_role='member' where id=$1",[ids[2]]);
  await assert.rejects(worker(db,'complete',complete(next,{actor:ids[2]})),/EDITOR_REQUIRED/);
  await worker(db,'fail',{lease:next.lease,error:'EDITOR_REQUIRED'});await db.exec('update voc_private.ai_config set cooldown_until=null');
  await call(db,0,'media',{url:'https://images.example/approved.jpg',source:'https://source.example/work',title:'Стадион',credit:'Автор',license:'CC BY-SA 4.0',tags:'спорт'});
  const owned=await call(db,0,'new');const unsafe={...body,paragraphs:['<img src=x onerror=alert(1)>']};await call(db,0,'save',{id:owned.id,revision:owned.revision,body:unsafe});
  const saved=(await call(db,0,'list')).items.find(i=>i.id===owned.id);const result=await call(db,0,'publish',{id:saved.id,revision:saved.revision});
  const a=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[result.result];
  assert.ok(a.paragraphs[0].startsWith('&lt;img'));assert.equal(a.bannerImage,'https://images.example/approved.jpg');assert.match(a.paragraphs.at(-1),/CC BY-SA/);
  await db.exec(fs.readFileSync('cloud/ai-editor.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);assert.ok((await call(db,0,'list')).items.length>=2);
 }finally{await db.close();}
});

async function handlerModule(){return import('../supabase/functions/ai-editor/handler.mjs');}
const settings={supabaseUrl:'https://project.supabase.co',anonKey:'anon',serviceKey:'SECRET-SERVICE',apiKey:'SECRET-GEMINI',model:'test-free-model',freeTierConfirmed:'true',siteUrl:'https://site.test'};
function post(value,token='user-token-valid'){return new Request('https://project.supabase.co/functions/v1/ai-editor',{method:'POST',headers:{authorization:'Bearer '+token,origin:'https://site.test','Content-Type':'application/json'},body:JSON.stringify(value)});}
function transport({check=true,status=200}={}){
 const calls=[];const job={item:{id:ids[2],kind:'assistant',revision:1,status:'draft'},lease:ids[0],canon:'Республика',notes:'Матч прошёл на Чандриле',archive:[],plan:[],contextRevision:1,roomRevision:1};
 const network=async(url,opts={})=>{
  const path=String(url),data=opts.body?JSON.parse(opts.body):{};calls.push({url:path,opts,data});
  if(path.endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
  if(path.endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
  if(path.endsWith('/voc_ai_worker'))return Response.json(data.p_action==='claim'?job:{ok:true});
  if(path.startsWith('https://generativelanguage.googleapis.com/')){
   if(status!==200)return Response.json({error:'do not leak SECRET-GEMINI'},{status});
   const review=data.systemInstruction.parts[0].text.includes('проверяющий');
   return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(review?{consistent:check,problems:check?[]:['Неверный результат матча']}:body)}]}}]});
  }throw Error('Unexpected network host '+path);
 };return {network,calls};
}
test('AI Edge: validates editor token, two independent calls, fixed hosts, redacted failures, no keys in browser/result',async()=>{
 const {createHandler}=await handlerModule();const mock=transport();const handler=createHandler(settings,mock);
 const response=await handler(post({action:'generate',id:ids[2]}));assert.equal(response.status,200);
 assert.equal(mock.calls.filter(c=>c.url.startsWith('https://generativelanguage')).length,2);
 const generation=mock.calls.find(c=>c.url.startsWith('https://generativelanguage'));assert.equal(generation.opts.headers['x-goog-api-key'],'SECRET-GEMINI');assert.ok(!generation.url.includes('SECRET'));
 assert.ok(!generation.data.contents[0].parts[0].text.includes('lease'));assert.ok(!generation.data.contents[0].parts[0].text.includes('owner_id'));
 assert.ok(!JSON.stringify(await response.json()).includes('SECRET'));
 const bad=transport({check:false});const failure=await createHandler(settings,bad)(post({action:'generate',id:ids[2]}));assert.equal((await failure.json()).code,'AI_CONTINUITY_FAILED');assert.ok(!bad.calls.some(c=>c.data.p_action==='complete'));assert.ok(bad.calls.some(c=>c.data.p_action==='fail'));
 const quota=transport({status:429});const limited=await createHandler(settings,quota)(post({action:'generate',id:ids[2]}));const text=await limited.text();assert.match(text,/AI_PROVIDER_LIMIT/);assert.ok(!text.includes('SECRET'));assert.equal(quota.calls.filter(c=>c.url.startsWith('https://generativelanguage')).length,1,'no retry/paid fallback');
 const unauthorized=await handler(post({action:'status'},'short'));assert.equal(unauthorized.status,403);
 const unconfigured=await createHandler({...settings,apiKey:''},transport())(post({action:'status'}));assert.equal((await unconfigured.json()).configured,false);
 const blocked=await createHandler({...settings,freeTierConfirmed:'false'},transport())(post({action:'generate',id:ids[2]}));assert.equal(blocked.status,503);
 const wrongOrigin=await handler(new Request('https://project.supabase.co/functions/v1/ai-editor',{method:'POST',headers:{origin:'https://evil.test'},body:'{}'}));assert.equal(wrongOrigin.status,403);
});

test('AI Edge: cron needs private token; Commons search preserves attribution and excludes unsupported licenses',async()=>{
 const {createHandler}=await handlerModule();let auth=false,background=[];
 const mock=transport();const network=async(url,opts={})=>{
  const data=opts.body?JSON.parse(opts.body):{};
  if(data.p_action==='tick_auth')return Response.json({ok:auth});
  if(data.p_action==='claim'&&!data.p_data.actor)return Response.json({idle:true});
  if(String(url).startsWith('https://commons.wikimedia.org/'))return Response.json({query:{pages:{one:{title:'File:Stadium.jpg',imageinfo:[{url:'https://upload.wikimedia.org/wikipedia/commons/a/ab/Stadium.jpg',extmetadata:{LicenseShortName:{value:'CC BY-SA 4.0'},Artist:{value:'<b>Photographer</b>'}}}]},two:{title:'File:Copyright.jpg',imageinfo:[{url:'https://upload.wikimedia.org/wikipedia/commons/b/bc/Copyright.jpg',extmetadata:{LicenseShortName:{value:'All rights reserved'}}}]}}}});
  return mock.network(url,opts);
 };
 const handler=createHandler(settings,{network});assert.equal((await handler(post({action:'tick',token:'no'}))).status,401);auth=true;
 assert.equal((await handler(post({action:'tick',token:'a'.repeat(72)}),{waitUntil:task=>background.push(task)})).status,202);await Promise.all(background);
 const response=await handler(post({action:'search',query:'stadium'}));const result=await response.json();assert.equal(result.images.length,1);assert.equal(result.images[0].credit,'Photographer');assert.match(result.images[0].source,/commons.wikimedia/);
 assert.ok(!mock.calls.some(c=>c.url.startsWith('https://generativelanguage'))&&background.length===1);
});

test('AI page DOM: role gate, safe draft rendering, no false provider-ready state, 14 day plan and permissions',async()=>{
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;let hooks;
 w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};
 const item={id:ids[2],kind:'rp',target_date:'2026-12-04',status:'draft',revision:1,body:{...body,title:'<img src=x onerror=alert(1)>'}};
 w.fetch=async(url)=>Response.json(String(url).includes('/functions/')?{configured:false}:{items:[item],today:'2026-12-04',media:[],config:{enabled:false,autoPublish:false,used:0,dailyLimit:20}});
 w.VocCloudSync=(_config,h)=>(hooks=h,{accessToken:async()=> 'user-token-valid',start:async()=>{h.user({key:ids[2],username:'Editor',accessRole:'editor'});},sync:async()=>{}});
 w.HTMLElement.prototype.scrollIntoView=function(){};w.AbortSignal=AbortSignal;w.confirm=()=>true;
 try{
  w.eval(fs.readFileSync('ai-page.js','utf8'));await new Promise(setImmediate);await new Promise(setImmediate);
  const d=w.document;assert.equal(d.getElementById('aiWorkspace').hidden,false);assert.equal(d.getElementById('aiSettingsTab').hidden,true);assert.equal(d.querySelector('#aiCalendar img'),null);assert.match(d.getElementById('aiProvider').textContent,/не подключён/);
  d.querySelector('#aiCalendar button').click();assert.equal(d.getElementById('aiTitle').value,item.body.title);assert.equal(d.getElementById('aiPublish').hidden,true);
  hooks.user({key:ids[2],username:'Editor',accessRole:'member'});assert.equal(d.getElementById('aiWorkspace').hidden,true);assert.equal(d.getElementById('aiDraftEditor').hidden,true);
 }finally{w.close();}
});

test('AI SQL: a prepared, current, unapproved item can publish without provider quota; changed archive blocks it',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');
  const job=await worker(db,'claim',{actor:ids[2]});await worker(db,'complete',complete(job,{actor:ids[2]}));
  await configure(db,{autoPublish:true});await db.exec('update voc_private.ai_config set used=20');
  await db.exec('update public.voc_room set state_revision=state_revision+1');
  assert.equal((await db.query('select voc_private.ai_publish_due() as id')).rows[0].id,null,'changed archive requires review');
  await db.exec('update public.voc_room set state_revision=state_revision-1');
  const published=(await db.query('select voc_private.ai_publish_due() as id')).rows[0].id;assert.ok(published.startsWith('ai-'));
  assert.equal((await db.query('select voc_private.ai_publish_due() as id')).rows[0].id,null);
  assert.equal((await db.query('select count(*) as n from voc_private.ai_items where status=\'published\'')).rows[0].n,1);
 }finally{await db.close();}
});

test('AI integration: actual SQL + Edge + mocked Google generate, review, save and publish exactly once',async()=>{
 const db=await setup();try{
  const {createHandler}=await handlerModule();let modelCalls=0;
  const network=async(url,options={})=>{
   const data=options.body?JSON.parse(options.body):{};
   if(String(url).endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
   if(String(url).endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
   if(String(url).endsWith('/voc_ai_worker'))try{return Response.json(await worker(db,data.p_action,data.p_data));}catch(error){return Response.json({message:error.message},{status:400});}
   if(String(url).startsWith('https://generativelanguage.googleapis.com/')){modelCalls++;const review=data.systemInstruction.parts[0].text.includes('проверяющий');return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(review?{consistent:true,problems:[]}:body)}]}}]});}
   throw Error('Unexpected host');
  };
  const handler=createHandler(settings,{network});
  const draft=await call(db,2,'new');const response=await handler(post({action:'generate',id:draft.id,notes:'Только переданные факты'}));assert.equal(response.status,200);assert.equal(modelCalls,2);
  const mine=(await call(db,2,'list')).items.find(i=>i.id===draft.id);assert.equal(mine.body.title,body.title);assert.equal(mine.notes,'Только переданные факты');assert.equal(mine.status,'draft');
  await call(db,2,'publish',{id:mine.id,revision:mine.revision});
  await configure(db,{autoPublish:true});
  const rp=await handler(post({action:'generate'}));assert.equal(rp.status,200);assert.ok((await rp.json()).postId);
  const rpItems=(await call(db,2,'list')).items.filter(i=>i.kind==='rp');assert.equal(rpItems.length,14);assert.equal(rpItems.filter(i=>i.status==='published').length,1);
 }finally{await db.close();}
});

test('AI deployment artifacts: standalone bundle, cache consistency, private scheduler and no browser provider credentials',()=>{
 const build=JSON.parse(fs.readFileSync('build.json')).build;
 const html=fs.readFileSync('ai.html','utf8');assert.ok(html.includes('data-build="'+build+'"'));assert.ok(fs.readFileSync('ai-page.js','utf8').includes("const build='"+build+"'"));
 for(const asset of html.matchAll(/(?:src|href)="((?:vendor\/[^\"]+\.js|ai-page\.js|sync-config\.js|styles\.css|ai\.css))([^\"]*)"/g))assert.equal(asset[2],'?v='+build);
 const bundle=require('esbuild').buildSync({entryPoints:['supabase/functions/ai-editor/index.ts'],bundle:true,format:'esm',platform:'neutral',target:'es2022',charset:'utf8',banner:{js:'// GENERATED. Paste into ai-editor/index.ts. Keys belong ONLY in Edge Secrets.'},write:false}).outputFiles[0].text;
 assert.equal(fs.readFileSync('cloud/ai-editor.ts','utf8'),bundle);
 const sql=fs.readFileSync('cloud/ai-editor.sql','utf8');assert.match(sql,/revoke all on net\.http_request_queue/);assert.match(sql,/cron\.schedule\('voc-ai-editor','\* \* \* \* \*'/);assert.match(sql,/perform voc_private\.ai_publish_due\(\)/);
 const browser=html+fs.readFileSync('ai-page.js','utf8')+fs.readFileSync('sync-config.js','utf8');assert.ok(!browser.includes('generativelanguage.googleapis.com'));assert.ok(!browser.includes('GEMINI_API_KEY'));assert.ok(!browser.includes('SUPABASE_SERVICE_ROLE_KEY'));
});

test('AI page DOM: anonymous restoration shows login rather than an endless loading state',async()=>{
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;
 w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};
 w.VocCloudSync=()=>({start:async()=>{},sync:async()=>{}});
 try{w.eval(fs.readFileSync('ai-page.js','utf8'));await new Promise(setImmediate);assert.equal(w.document.getElementById('aiLocked').hidden,false);assert.match(w.document.getElementById('aiStatus').textContent,/Войдите/);}finally{w.close();}
});

test('AI SQL: 30-second error cooldown and idempotent migration preserve quota and shorten existing wait',async()=>{
 const db=await setup();try{
  const draft=await call(db,2,'new');
  const job=await worker(db,'claim',{actor:ids[2],id:draft.id});
  await worker(db,'fail',{lease:job.lease,error:'AI_PROVIDER_FAILED'});
  const state=async()=>(await db.query('select used,extract(epoch from cooldown_until-now())::float8 as seconds from voc_private.ai_config where id=1')).rows[0];
  let value=await state();assert.equal(value.used,0);assert.ok(value.seconds>25&&value.seconds<=30);
  await assert.rejects(worker(db,'claim',{actor:ids[2],id:draft.id}),/AI_COOLDOWN/);
  const old=(await db.query("select pg_get_functiondef('public.voc_ai_worker(text,jsonb)'::regprocedure) as definition")).rows[0].definition.replace("interval '30 seconds'","interval '10 minutes'");
  await db.exec(old);
  await db.exec("update voc_private.ai_config set cooldown_until=now()+interval '10 minutes'");
  const patch=fs.readFileSync('cloud/ai-cooldown-30s.sql','utf8');await db.exec(patch);
  value=await state();assert.equal(value.used,0);assert.ok(value.seconds>25&&value.seconds<=30);
  await db.exec("update voc_private.ai_config set cooldown_until=now()+interval '5 seconds'");
  await db.exec(patch);value=await state();assert.ok(value.seconds>0&&value.seconds<=5,'reapplying never extends a shorter wait');
  await db.exec("update voc_private.ai_config set cooldown_until=now()-interval '1 second'");
  const next=await worker(db,'claim',{actor:ids[2],id:draft.id});assert.ok(next.lease);assert.equal((await state()).used,0);
 }finally{await db.close();}
});

test('AI SQL: charge only saved results; failures, expired work, replay and midnight do not leak budget',async()=>{
 const db=await setup();try{
  const usage=async()=>(await db.query('select used from voc_private.ai_config where id=1')).rows[0].used;
  const draft=await call(db,2,'new');
  let job=await worker(db,'claim',{actor:ids[2],id:draft.id});assert.equal(await usage(),0);
  await worker(db,'fail',{lease:job.lease,error:'AI_PROVIDER_FAILED'});assert.equal(await usage(),0);
  await assert.rejects(worker(db,'fail',{lease:job.lease,error:'AI_PROVIDER_FAILED'}),/AI_LEASE_EXPIRED/);assert.equal(await usage(),0);
  await db.exec('update voc_private.ai_config set cooldown_until=null');
  job=await worker(db,'claim',{actor:ids[2],id:draft.id});
  await db.exec("update voc_private.ai_config set lease_until=now()-interval '1 second'");
  await assert.rejects(worker(db,'complete',complete(job,{actor:ids[2]})),/AI_LEASE_EXPIRED/);assert.equal(await usage(),0);
  job=await worker(db,'claim',{actor:ids[2],id:draft.id});
  await worker(db,'complete',complete(job,{actor:ids[2]}));assert.equal(await usage(),2);
  await assert.rejects(worker(db,'complete',complete(job,{actor:ids[2]})),/AI_LEASE_EXPIRED/);assert.equal(await usage(),2);
  job=await worker(db,'claim',{actor:ids[2],id:draft.id});
  await db.exec('update public.voc_room set state_revision=state_revision+1');
  await assert.rejects(worker(db,'complete',complete(job,{actor:ids[2]})),/AI_CONTEXT_CHANGED/);
  await worker(db,'fail',{lease:job.lease,error:'AI_CONTEXT_CHANGED'});assert.equal(await usage(),2);
  await db.exec('update voc_private.ai_config set cooldown_until=null,used=18');
  job=await worker(db,'claim',{actor:ids[2],id:draft.id});
  await db.exec('update voc_private.ai_config set budget_day=current_date-1');
  await worker(db,'complete',complete(job,{actor:ids[2]}));assert.equal(await usage(),2,'completion charges current day only');
 }finally{await db.close();}
});

test('AI SQL: success-only patch handles formatted legacy function, recovers failed usage, is idempotent, blocks active work',async()=>{
 const db=await setup();try{
  const patch=fs.readFileSync('cloud/ai-success-only-budget.sql','utf8');
  const draft=await call(db,2,'new');let job=await worker(db,'claim',{actor:ids[2],id:draft.id});
  await assert.rejects(db.exec(patch),/AI_BUSY/);await db.exec('rollback');
  await worker(db,'complete',complete(job,{actor:ids[2]}));
  let definition=(await db.query("select pg_get_functiondef('public.voc_ai_worker(text,jsonb)'::regprocedure) as d")).rows[0].d;
  definition=definition.replace('/* SUCCESS_ONLY_BUDGET */ used=case when budget_day=current_date then used else 0 end+2,budget_day=current_date,','').replace('used=c.used where id=1;','used = c.used + 2 where id=1;').replace("set lease=null,lease_until=null,last_error='',cooldown_until=null", "set lease = null,\nlease_until = null,\nlast_error = '',\ncooldown_until = null");
  await db.exec(definition);await db.exec('update voc_private.ai_config set used=20');
  await db.exec(patch);
  assert.equal((await db.query('select used from voc_private.ai_config')).rows[0].used,2);
  await db.exec(patch);assert.equal((await db.query('select used from voc_private.ai_config')).rows[0].used,2);
  job=await worker(db,'claim',{actor:ids[2],id:draft.id});
  assert.equal((await db.query('select used from voc_private.ai_config')).rows[0].used,2);
  await worker(db,'fail',{lease:job.lease,error:'AI_PROVIDER_FAILED'});
  assert.equal((await db.query('select used from voc_private.ai_config')).rows[0].used,2);
 }finally{await db.close();}
});

test('AI cloud batch: one click persists 14 dates, preserves ready/paused, starts dispatch, retries with feedback and bounds failures',async()=>{
 const db=await setup();try{
  await db.exec(`create or replace function voc_private.ai_scheduler_ready() returns boolean language sql as $$select true$$;
   create table public.dispatch_calls(id int);
   create or replace function voc_private.ai_dispatch() returns void language sql as $$insert into public.dispatch_calls values(1)$$;`);
  await db.exec('update voc_private.ai_config set auto_publish=true,publish_hour=0');
  await call(db,2,'batch_start');
  let list=await call(db,2,'list');assert.equal(list.items.length,14);assert.ok(list.config.batchUntil);assert.equal(list.config.enabled,false);
  assert.equal((await db.query('select count(*)::int as n from public.dispatch_calls')).rows[0].n,1);
  const token=(await db.query('select scheduler_token from voc_private.ai_config')).rows[0].scheduler_token;
  assert.equal((await worker(db,'tick_auth',{token})).ok,true,'one-shot queue runs even with regular automation off');
  let job=await worker(db,'claim');await worker(db,'complete',complete(job));
  const saved=(await call(db,2,'list')).items[0];
  await call(db,2,'batch_start');list=await call(db,2,'list');assert.deepEqual(list.items[0].body,saved.body);assert.equal(list.items[0].revision,saved.revision);
  await call(db,2,'pause',{id:list.items[2].id,revision:list.items[2].revision});
  for(let n=1;n<=3;n++){
   job=await worker(db,'claim');assert.equal(job.item.id,list.items[1].id);
   if(n>1)assert.deepEqual(job.item.problems,['Конкретное противоречие в дате']);
   await worker(db,'fail',{id:job.item.id,lease:job.lease,revision:job.item.revision,error:'AI_CONTINUITY_FAILED',problems:['Конкретное противоречие в дате']});
   await db.exec('update voc_private.ai_config set cooldown_until=null');
  }
  assert.equal((await worker(db,'claim')).reason,'needs_attention','does not skip broken chronology or loop forever');
  assert.equal((await call(db,2,'list')).config.used,2,'only successful material consumed quota');
  await call(db,2,'batch_start');job=await worker(db,'claim');assert.equal(job.item.failures,0);
  await worker(db,'fail',{id:job.item.id,lease:job.lease,revision:job.item.revision,error:'AI_PROVIDER_LIMIT'});
  const cfg=(await db.query('select * from voc_private.ai_config')).rows[0];assert.ok(new Date(cfg.cooldown_until)>new Date(Date.now()+60000));
  assert.equal((await db.query('select failures from voc_private.ai_items where id=$1',[job.item.id])).rows[0].failures,0,'provider quota waits for next day without exhausting retries');
  await call(db,2,'batch_stop');assert.equal((await worker(db,'tick_auth',{token})).ok,false);
  assert.equal((await worker(db,'claim')).idle,true);
 }finally{await db.close();}
});

test('AI batch dispatch: persists over local quota, finishes once, respects lease and disabled automation',async()=>{
 const db=await setup();try{
  await db.exec(`create or replace function voc_private.ai_scheduler_ready() returns boolean language sql as $$select true$$;
   create schema net; create table public.dispatched(body jsonb);
   create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language plpgsql as $$begin insert into public.dispatched values(body);return 1;end$$;`);
  const sql=fs.readFileSync('cloud/ai-editor.sql','utf8');
  await db.exec(sql.slice(sql.indexOf('create or replace function voc_private.ai_dispatch()'),sql.indexOf('revoke all on function voc_private.ai_dispatch()')));
  await call(db,2,'batch_start');assert.equal((await db.query('select count(*)::int as n from public.dispatched')).rows[0].n,1);
  await db.exec('update voc_private.ai_config set used=20');
  await db.exec('select voc_private.ai_dispatch()');assert.ok((await call(db,2,'list')).config.batchUntil);
  assert.equal((await db.query('select count(*)::int as n from public.dispatched')).rows[0].n,1);
  await db.exec("update voc_private.ai_config set budget_day=current_date-1; select voc_private.ai_dispatch()");
  assert.equal((await db.query('select count(*)::int as n from public.dispatched')).rows[0].n,2,'resumes after daily reset');
  await db.exec("update voc_private.ai_config set lease_until=now()+interval '3 minutes'; select voc_private.ai_dispatch()");
  assert.equal((await db.query('select count(*)::int as n from public.dispatched')).rows[0].n,2);
  await db.query("update voc_private.ai_items set body=$1::jsonb,status='draft',image_attempted=true,image_attempts=4,verified_news=(select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1)",[JSON.stringify(body)]);
  await db.exec('update voc_private.ai_config set lease_until=null; select voc_private.ai_dispatch()');
  assert.equal((await call(db,2,'list')).config.batchUntil,null);
  assert.equal((await db.query('select count(*)::int as n from public.dispatched')).rows[0].n,2,'completed queue does not generate duplicates');
 }finally{await db.close();}
});

test('AI Edge: continuity problems reach fail storage and next prompt; RP inventions are not rejected only for being new',async()=>{
 const {createHandler}=await handlerModule();const mock=transport({check:false});let prompt;
 const network=async(url,opts={})=>{
  const data=opts.body?JSON.parse(opts.body):{};
  const response=await mock.network(url,opts);
  if(data.p_action==='claim'){const job=await response.json();job.item.kind='rp';job.item.problems=['Исправить дату матча'];return Response.json(job);}
  if(String(url).startsWith('https://generativelanguage')&&!data.systemInstruction.parts[0].text.includes('проверяющий'))prompt=JSON.parse(data.contents[0].parts[0].text);
  return response;
 };
 const result=await createHandler(settings,{network})(post({action:'generate'}));assert.equal((await result.json()).code,'AI_CONTINUITY_FAILED');
 assert.deepEqual(prompt.previousProblems,['Исправить дату матча']);
 assert.deepEqual(mock.calls.find(c=>c.data.p_action==='fail').data.p_data.problems,['Неверный результат матча']);
 assert.match(mock.calls.find(c=>c.data.systemInstruction?.parts[0].text.includes('проверяющий')).data.systemInstruction.parts[0].text,/отсутствие в архиве само по себе НЕ противоречие/);
});

test('AI batch upgrade: migrates live pre-batch release, preserves settings/budget and is idempotent with active-work guard',async()=>{
 const db=await setup();try{
  const {execFileSync}=require('node:child_process');
  const old=execFileSync('git',['show','bfaea7e:cloud/ai-editor.sql'],{encoding:'utf8'});
  // A deployed function may differ in whitespace/comments or local patches.
  await db.exec(old.split('-- SCHEDULER-BEGIN')[0].replaceAll("if i.kind='rp' then","if  i.kind = 'rp' then").replaceAll("'RP · ИИ'","'РЕДАКЦИЯ'"));
  await db.exec(`create schema net;create schema cron;create table cron.job(jobid int,jobname text,active boolean);
   create function cron.unschedule(int) returns boolean language sql as $$select true$$;
   create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
   create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$select 1::bigint$$;`);
  const patch=fs.readFileSync('cloud/ai-batch-upgrade.sql','utf8');
  assert.ok(!patch.includes('pg_get_functiondef'));
  const saved=await call(db,2,'new');
  await call(db,2,'save',{id:saved.id,revision:saved.revision,body,notes:'Сохранить задачу'});
  const roomBefore=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  await db.exec('update voc_private.ai_config set used=6,enabled=true,auto_publish=true');
  await db.exec(patch);await db.exec(patch);
  let cfg=(await db.query('select * from voc_private.ai_config')).rows[0];assert.equal(cfg.used,6);assert.equal(cfg.enabled,true);assert.equal(cfg.auto_publish,true);
  assert.deepEqual((await db.query('select state from public.voc_room where id=1')).rows[0].state,roomBefore);
  const preserved=(await call(db,2,'list')).items.find(i=>i.id===saved.id);assert.deepEqual(preserved.body,body);assert.equal(preserved.notes,'Сохранить задачу');
  await assert.rejects(call(db,null,'list'),/permission denied/);
  await db.exec("insert into cron.job values(1,'voc-ai-editor',true)");
  await call(db,2,'batch_start');assert.equal((await call(db,2,'list')).items.filter(i=>i.kind==='rp').length,14);
  const job=await worker(db,'claim');await worker(db,'fail',{id:job.item.id,revision:job.item.revision,lease:job.lease,error:'AI_CONTINUITY_FAILED',problems:['Исправить дату']});
  assert.equal((await call(db,2,'list')).items[0].failures,1);
  await db.exec("update voc_private.ai_config set lease_until=now()+interval '2 minutes'");
  await assert.rejects(db.exec(patch),/AI_BUSY/);await db.exec('rollback');
 }finally{await db.close();}
});

test('AI batch page: single RPC queues all dates, safe progress and no polling over an open draft',async()=>{
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;const actions=[],timers=[];
 w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};
 let queued=false;
 const item={id:ids[2],kind:'rp',target_date:'2026-12-04',status:'stale',revision:1,failures:3,problems:['<script>not executable</script>'],body};
 w.fetch=async(url,options)=>{
  const data=JSON.parse(options.body||'{}');if(data.p_action){actions.push(data.p_action);if(data.p_action==='batch_start')queued=true;}
  return Response.json(String(url).includes('/functions/')?{configured:true}:{items:[item],today:'2026-12-04',media:[],config:{batchUntil:queued?'2026-12-17':null,schedulerReady:true,used:2,dailyLimit:20}});
 };
 w.setInterval=(fn)=>{timers.push(fn);return timers.length;};w.HTMLElement.prototype.scrollIntoView=function(){};w.AbortSignal=AbortSignal;
 w.VocCloudSync=(_cfg,h)=>({accessToken:async()=> 'user-token-valid',start:async()=>h.user({key:ids[2],username:'Editor',accessRole:'editor'}),sync:async()=>{}});
 const flush=async()=>{await new Promise(setImmediate);await new Promise(setImmediate);};
 try{
  w.eval(fs.readFileSync('ai-page.js','utf8'));await flush();
  const d=w.document;d.getElementById('aiBatch').click();d.getElementById('aiBatch').click();await flush();
  assert.equal(actions.filter(a=>a==='batch_start').length,1);assert.match(d.getElementById('aiBatchProgress').textContent,/после 3 ошибок/);assert.equal(d.querySelector('#aiCalendar script'),null);
  d.querySelector('#aiCalendar button').click();d.getElementById('aiTitle').value='Несохранённая правка';const before=actions.length;
  timers.at(-1)();await flush();assert.equal(actions.length,before);assert.equal(d.getElementById('aiTitle').value,'Несохранённая правка');
 }finally{w.close();}
});

const commonsImage={url:'https://upload.wikimedia.org/wikipedia/commons/a/ab/Garden.jpg',source:'https://commons.wikimedia.org/wiki/File%3AGarden.jpg',title:'File:Garden.jpg',credit:'Example Photographer',license:'CC BY-SA 4.0',tags:'botanical garden greenhouse'};

test('AI news context: chat/poll traffic no longer discards generation, actual article changes still reject stale work',async()=>{
 const db=await setup();try{
  const item=await call(db,2,'new');let job=await worker(db,'claim',{actor:ids[2],id:item.id});assert.ok(job.newsContext);
  await db.exec("update public.voc_room set state=state||'{\"chat\":[\"new message\"],\"pollVotes\":{}}'::jsonb,state_revision=state_revision+1");
  await worker(db,'complete',complete(job,{actor:ids[2],newsContext:job.newsContext}));
  assert.equal((await call(db,2,'list')).config.used,2);
  job=await worker(db,'claim',{actor:ids[2],id:item.id});
  await db.exec("update public.voc_room set state=jsonb_set(state,'{articles}',state->'articles'||'{\"changed\":{\"title\":\"New event\",\"createdAt\":1}}'::jsonb),state_revision=state_revision+1");
  await assert.rejects(worker(db,'complete',complete(job,{actor:ids[2],newsContext:job.newsContext})),/AI_CONTEXT_CHANGED/);
  await worker(db,'fail',{lease:job.lease,error:'AI_CONTEXT_CHANGED'});
 }finally{await db.close();}
});

test('AI images: safe Commons cover backfills a ready RP draft at zero budget, preserves text and publishes with attribution despite chat',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');let job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  const id=job.item.id;
  await db.exec('update voc_private.ai_config set used=20');
  await db.query('update voc_private.ai_items set image_attempted=false,image_retry_at=null where id=$1',[id]);
  job=await worker(db,'claim');assert.equal(job.imageOnly,true);assert.equal(job.item.id,id);
  await worker(db,'complete_image',{...complete(job),newsContext:job.newsContext,image:commonsImage});
  let list=await call(db,0,'list');const draft=list.items.find(i=>i.id===id);assert.equal(draft.body.title,body.title);assert.deepEqual(draft.body.paragraphs,body.paragraphs);assert.equal(draft.image_attempted,true);assert.ok(draft.body.imageId);assert.equal(list.config.used,20);
  await db.exec("update voc_private.ai_config set auto_publish=true; update public.voc_room set state=state||'{\"chat\":[1]}'::jsonb,state_revision=state_revision+1");
  const postId=(await db.query('select voc_private.ai_publish_due() as p')).rows[0].p;assert.ok(postId);
  const post=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[postId];assert.equal(post.bannerImage,commonsImage.url);assert.match(post.paragraphs.at(-1),/Example Photographer.*CC BY-SA 4.0/);assert.ok(post.paragraphs.at(-1).includes(commonsImage.source));
  for(const image of [{...commonsImage,url:'https://evil.test/a.jpg'},{...commonsImage,license:'All rights reserved'},{...commonsImage,credit:''},{...commonsImage,url:'https://upload.wikimedia.org.evil.test/a.jpg'},{...commonsImage,url:'https://upload.wikimedia.org/a.svg'}])assert.equal((await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(image)])).rows[0].id,null);
  await db.exec('set role authenticated');await assert.rejects(db.query('select voc_private.ai_store_image($1::jsonb)',[JSON.stringify(commonsImage)]),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}
});

test('AI full plan: owner-approved 28-unit internal budget prepares all 14 dates, never changes provider billing or saved usage',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'budget',{dailyLimit:28});
  await assert.rejects(call(db,2,'budget',{dailyLimit:50}),/SETTINGS_FORBIDDEN/);await assert.rejects(call(db,0,'budget',{dailyLimit:51}),/AI_INVALID_SETTINGS/);
  for(let day=0;day<14;day++){
   const job=await worker(db,'claim');assert.ok(job.item);assert.equal(job.imageOnly,false);
   await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  }
  const list=await call(db,0,'list');assert.equal(list.items.filter(i=>i.kind==='rp'&&i.body&&i.status==='draft').length,14);assert.equal(list.config.used,28);assert.equal((await worker(db,'claim')).idle,true);
  await call(db,0,'budget',{dailyLimit:30});assert.equal((await call(db,0,'list')).config.used,28);
 }finally{await db.close();}
});

test('AI Edge illustrations: imports landscape raster metadata, includes news fingerprint, tolerates unavailable/misattributed images',async()=>{
 const {createHandler,imageQuery}=await handlerModule();assert.equal(imageQuery({title:'Новые биолюминесцентные сады'}),'botanical garden greenhouse');
 for(const mode of ['ok','missing-credit','timeout','image-only']){
  const mock=transport();let saved;
  const network=async(url,opts={})=>{
   const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).startsWith('https://commons.wikimedia.org/')){
    if(mode==='timeout')throw Error('network timeout');
    return Response.json({query:{pages:{one:{title:'File:Garden.jpg',imageinfo:[{url:commonsImage.url,width:1800,height:1000,mime:'image/jpeg',extmetadata:{LicenseShortName:{value:commonsImage.license},Artist:{value:mode==='missing-credit'?'':'<b>Example Photographer</b>'}}}]}}}});
   }
   if(data.p_action==='complete'||data.p_action==='complete_image')saved=data;
   const res=await mock.network(url,opts);
   if(data.p_action==='claim'){const job=await res.json();job.newsContext='articles-only-hash';job.imageOnly=mode==='image-only';if(job.imageOnly)job.item.body=body;return Response.json(job);}
   return res;
  };
  const response=await createHandler(settings,{network})(post({action:'generate'}));assert.equal(response.status,200);assert.equal(saved.p_data.newsContext,'articles-only-hash');
  if(mode==='ok'||mode==='image-only'){assert.equal(saved.p_data.image.url,commonsImage.url);assert.equal(saved.p_data.image.credit,'Example Photographer');}else assert.equal(saved.p_data.image,undefined,'missing image does not fail article');
  assert.equal(saved.p_action,mode==='image-only'?'complete_image':'complete');
  if(mode==='image-only')assert.equal(mock.calls.filter(c=>c.url.startsWith('https://generativelanguage')).length,0,'backfill consumes no LLM calls');
 }
});

test('AI topic bank: exactly 20 varied starters, image hints, stable rotation, free invention and editorial briefs',async()=>{
 const {TOPICS,selectTopic}=await import('../supabase/functions/ai-editor/topics.mjs');
 assert.equal(TOPICS.length,20);assert.equal(new Set(TOPICS.map(t=>t.id)).size,20);assert.equal(new Set(TOPICS.map(t=>t.imageQuery)).size,20);
 for(const topic of TOPICS){assert.ok(topic.seed.length>50);assert.ok(topic.label.length>5);assert.match(topic.imageQuery,/^[a-z ]+$/);}
 const plan=[];let originals=0;
 for(let n=0;n<14;n++){
  const date=new Date(Date.UTC(2026,11,4+n)).toISOString().slice(0,10);
  const job={date,notes:'',item:{failures:0},archive:[],plan};const topic=selectTopic(job);assert.deepEqual(selectTopic(job),topic);
  if(topic.mode==='original')originals++;else assert.ok(!plan.some(row=>row.body.topicId===topic.id),'unused baseline direction preferred');
  plan.push({date,body:{topicId:topic.id}});
 }
 assert.ok(originals>=2&&originals<=3,'free invention remains part of every fortnight');
 assert.equal(selectTopic({date:'2026-12-04',notes:'Матч по моим фактам'}).mode,'brief');
 const bankDate=plan.find(r=>r.body.topicId!=='original').date;
 const first=selectTopic({date:bankDate});const alternative=selectTopic({date:bankDate,archive:[{topicId:first.id}]});assert.notEqual(first.id,alternative.id);
 assert.notEqual(selectTopic({date:bankDate,item:{failures:1}}).id,first.id,'failed idea can switch direction on next attempt');
});

test('AI Edge uses topic starter as inspiration, stamps trusted topic metadata, leaves assistant briefs outside automatic topic bank',async()=>{
 const {createHandler}=await handlerModule();
 for(const kind of ['rp','assistant']){
  const mock=transport();let saved,generation;
  const network=async(url,opts={})=>{
   const data=opts.body?JSON.parse(opts.body):{};
   if(data.p_action==='complete')saved=data.p_data;
   if(data.systemInstruction&&!data.systemInstruction.parts[0].text.includes('проверяющий'))generation=JSON.parse(data.contents[0].parts[0].text);
   const response=await mock.network(url,opts);
   if(data.p_action==='claim'){const job=await response.json();job.item.kind=kind;job.notes='';job.date='2026-12-04';return Response.json(job);}
   return response;
  };
  assert.equal((await createHandler(settings,{network})(post({action:'generate'}))).status,200);
  if(kind==='rp'){assert.ok(generation.topic);assert.equal(generation.topicBank.length,20);assert.equal(saved.body.topicId,generation.topic.id);assert.equal(saved.body.topicLabel,generation.topic.label);}
  else{assert.equal(generation.topic,undefined);assert.equal(saved.body.topicId,undefined);}
 }
});

test('AI cover retries: legacy attempted drafts retry with backoff, zero budget, no text failures or downstream invalidation',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');let job=await worker(db,'claim');
  await worker(db,'complete',complete(job,{newsContext:job.newsContext,imageError:'search_unavailable'}));
  const id=job.item.id;
  // Simulate existing deployed metadata: previously attempted, but new counters default to zero.
  await db.query('update voc_private.ai_items set image_attempts=0,image_retry_at=null where id=$1',[id]);
  const before=(await call(db,0,'list')).items.find(i=>i.id===id);
  const contextBefore=(await db.query('select context_revision from voc_private.ai_config')).rows[0].context_revision;
  await db.exec('update voc_private.ai_config set used=20');
  for(let attempt=1;attempt<=4;attempt++){
   job=await worker(db,'claim');assert.equal(job.item.id,id);assert.equal(job.imageOnly,true);
   await worker(db,'complete_image',{...complete(job),newsContext:job.newsContext,imageError:attempt===1?'rate_limit':'no_match'});
   const after=(await call(db,0,'list')).items.find(i=>i.id===id);
   assert.deepEqual(after.body,before.body);assert.equal(after.target_date,before.target_date);assert.equal(after.failures,0);assert.equal(after.image_attempts,attempt);
   const wait=(await db.query('select extract(epoch from image_retry_at-now())::int as seconds from voc_private.ai_items where id=$1',[id])).rows[0].seconds;
   assert.ok(wait>=(attempt===1?1790:attempt*300-10));
   // Not due yet: exhausted text budget is not consumed by futile photo loops.
   await assert.rejects(worker(db,'claim'),/AI_DAILY_LIMIT/);
   await db.query("update voc_private.ai_items set image_retry_at=now()-interval '1 second' where id=$1",[id]);
  }
  assert.equal((await db.query('select voc_private.ai_image_needed(i) as needed from voc_private.ai_items i where id=$1',[id])).rows[0].needed,false);
  assert.equal((await call(db,0,'list')).config.used,20);
  assert.equal((await db.query('select context_revision from voc_private.ai_config')).rows[0].context_revision,contextBefore);
 }finally{await db.close();}
});

test('AI photo backoff: one-shot batch survives future retry, image-only success preserves approvals and publication checks',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');let job=await worker(db,'claim');
  await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  const id=job.item.id;
  await db.query("update voc_private.ai_items set status='paused' where id<>$1",[id]);
  await db.exec('update voc_private.ai_config set enabled=false,batch_until=current_date+13');
  assert.equal((await worker(db,'claim')).idle,true);
  assert.ok((await call(db,0,'list')).config.batchUntil,'backoff must not silently cancel one-shot queue');
  await db.query("update voc_private.ai_items set image_retry_at=now()-interval '1 second',status='approved' where id=$1",[id]);
  job=await worker(db,'claim');assert.equal(job.imageOnly,true);
  await worker(db,'complete_image',{...complete(job),newsContext:job.newsContext,image:commonsImage});
  const row=(await call(db,0,'list')).items.find(i=>i.id===id);
  assert.equal(row.status,'approved');assert.equal(row.verified_news,job.newsContext);assert.equal(row.image_error,'');assert.equal(row.image_retry_at,null);assert.equal(row.body.title,body.title);
  assert.equal((await worker(db,'claim')).idle,true);assert.equal((await call(db,0,'list')).config.batchUntil,null);
 }finally{await db.close();}
});

test('AI photo retry button RPC: RBAC, optimistic revision, no text regeneration, no archive or settings changes',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');const job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  await db.exec(`create or replace function voc_private.ai_scheduler_ready() returns boolean language sql as $$select true$$;
   create or replace function voc_private.ai_dispatch() returns void language plpgsql as $$begin return;end$$;`);
  await db.query("update voc_private.ai_items set image_attempts=4,image_error='no_match' where id=$1",[job.item.id]);
  let before=(await call(db,2,'list')).items.find(i=>i.id===job.item.id);
  const configBefore=(await call(db,0,'list')).config;
  for(const actor of [null,3,4])await assert.rejects(call(db,actor,'image_retry',{id:before.id,revision:before.revision}),/permission denied|EDITOR_REQUIRED/);
  await assert.rejects(call(db,2,'image_retry',{id:before.id,revision:before.revision-1}),/AI_REVISION_CONFLICT/);
  await call(db,2,'image_retry',{id:before.id,revision:before.revision});
  const after=(await call(db,2,'list')).items.find(i=>i.id===before.id);
  assert.deepEqual(after.body,before.body);assert.equal(after.status,before.status);assert.equal(after.verified_news,before.verified_news);assert.equal(after.image_attempts,0);assert.equal(after.image_attempted,false);
  const cfg=(await call(db,0,'list')).config;for(const key of ['canon','timezone','enabled','autoPublish','used'])assert.equal(cfg[key],configBefore[key]);
  await db.query("update voc_private.ai_items set status='published' where id=$1",[before.id]);
  await assert.rejects(call(db,2,'image_retry',{id:after.id,revision:after.revision}),/AI_ALREADY_PUBLISHED/);
 }finally{await db.close();}
});

test('AI Commons fallback: broadens empty search, keeps license/credit, classifies throttling and stops immediate retry',async()=>{
 const {createHandler}=await handlerModule();
 for(const mode of ['fallback','rate_limit','unavailable','no_match']){
  const mock=transport();let saved;const queries=[];
  const network=async(url,opts={})=>{
   const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).startsWith('https://commons.wikimedia.org/')){
    const query=new URL(url).searchParams.get('gsrsearch');queries.push(query);
    assert.match(query,/filetype:bitmap/);assert.ok(opts.headers['User-Agent']);
    if(mode==='rate_limit')return new Response('slow down',{status:429});
    if(mode==='unavailable')throw Error('unavailable');
    if(mode==='no_match'||queries.length===1)return Response.json({batchcomplete:''});
    return Response.json({query:{pages:{one:{title:'File:Garden.jpg',imageinfo:[{url:commonsImage.url,thumburl:commonsImage.url,width:800,height:600,mime:'image/jpeg',extmetadata:{LicenseShortName:{value:'CC BY-SA 4.0'},Artist:{value:'Example Photographer'}}}]}}}});
   }
   if(data.p_action==='complete_image')saved=data.p_data;
   const res=await mock.network(url,opts);
   if(data.p_action==='claim'){const job=await res.json();job.imageOnly=true;job.item.body={...body,title:'Сады города'};return Response.json(job);}
   return res;
  };
  assert.equal((await createHandler(settings,{network})(post({action:'generate'}))).status,200);
  if(mode==='fallback'){assert.ok(queries.length>=2);assert.notEqual(queries[0],queries[1]);assert.ok(saved.image);assert.equal(saved.imageError,'');}
  else{assert.equal(saved.image,undefined);assert.equal(saved.imageError,{rate_limit:'rate_limit',unavailable:'search_unavailable',no_match:'no_match'}[mode]);}
  if(mode==='rate_limit')assert.equal(queries.length,1);
  assert.equal(mock.calls.filter(c=>c.url.startsWith('https://generativelanguage')).length,0);
 }
});

test('AI image-only save failure does not poison text generation retries or quota',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');let job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  await db.query('update voc_private.ai_items set image_retry_at=null where id=$1',[job.item.id]);
  job=await worker(db,'claim');assert.equal(job.imageOnly,true);
  await worker(db,'fail',{lease:job.lease,id:job.item.id,revision:job.item.revision,imageOnly:true,error:'AI_CONTEXT_CHANGED'});
  const row=(await call(db,2,'list')).items.find(i=>i.id===job.item.id);
  assert.equal(row.failures,0);assert.equal(row.status,'draft');assert.equal(row.image_error,'context_changed');assert.equal((await call(db,0,'list')).config.used,2);
 }finally{await db.close();}
});

test('AI photo page: actionable error and retry button queue only photo RPC, never save or generate article',async()=>{
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;const calls=[];
 w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};
 const item={id:ids[2],kind:'rp',target_date:'2026-12-04',status:'draft',revision:7,body,image_attempted:true,image_attempts:4,image_error:'rate_limit',failures:2,failure_count_today:5,failure_day:'2026-12-04'};
 const older={id:ids[3],kind:'rp',target_date:'2026-12-05',status:'draft',revision:1,body,image_attempted:true};
 w.fetch=async(url,opts)=>{const data=JSON.parse(opts.body);calls.push(data);return Response.json(String(url).includes('/functions/')?{configured:true}:{items:[item,older],today:'2026-12-04',media:[],config:{enabled:false,used:20,dailyLimit:20}});};
 w.VocCloudSync=(_cfg,h)=>({accessToken:async()=> 'user-token-valid',start:async()=>h.user({key:ids[2],username:'Editor',accessRole:'editor'}),sync:async()=>{}});
 w.AbortSignal=AbortSignal;
 const flush=async()=>{await new Promise(setImmediate);await new Promise(setImmediate);};
 try{
  w.eval(fs.readFileSync('ai-page.js','utf8'));await flush();
  const calendar=w.document.getElementById('aiCalendar');assert.match(calendar.textContent,/Источник временно ограничил поиск/);assert.match(calendar.textContent,/автоповторы завершены/);
  assert.match(calendar.textContent,/попыток подбора фото: 4 из 4/);
  assert.match(calendar.textContent,/Ошибок текста с последнего сброса \(без отказов по лимиту провайдера\): 2/);
  assert.match(calendar.textContent,/Ошибок текста за 2026-12-04 \(включая отказы провайдера\): 5/);
  assert.match(calendar.textContent,/число попыток подбора фото недоступно/);
  [...calendar.querySelectorAll('button')].find(b=>b.textContent==='Повторить подбор фото').click();await flush();
  assert.deepEqual(calls.find(c=>c.p_action==='image_retry'),{p_action:'image_retry',p_data:{id:item.id,revision:7}});
  assert.ok(!calls.some(c=>c.action==='generate'||c.p_action==='save'||c.p_action==='replace'));
 }finally{w.close();}
});

test('AI photo deployment guide contains exact full SQL and Edge artifacts, not stale hand-edited snippets',()=>{
 const guide=fs.readFileSync('cloud/AI-UPDATE.md','utf8');
 for(const [language,path] of [['sql','cloud/ai-batch-upgrade.sql'],['typescript','cloud/ai-editor.ts']])assert.ok(guide.includes('```'+language+'\n'+fs.readFileSync(path,'utf8').trimEnd()+'\n```'));
});

test('Commons URL normalization: current tracking queries and thumbnail CDN do not fail raster checks; untrusted URLs stay blocked',async()=>{
 const {commonsRasterUrl}=await handlerModule();
 const path='/wikipedia/commons/thumb/2/2a/Botanical_Garden%2C_Moscow.jpg/1280px-Botanical_Garden%2C_Moscow.jpg';
 assert.equal(commonsRasterUrl('https://thumb.wikimedia.org'+path+'?utm_source=commons.wikimedia.org&utm_content=thumbnail#preview'),'https://upload.wikimedia.org'+path);
 assert.equal(commonsRasterUrl(commonsImage.url+'?utm_source=commons.wikimedia.org&utm_content=original'),commonsImage.url);
 for(const url of ['https://upload.wikimedia.org.evil.test'+path,'https://evil.test'+path,'http://upload.wikimedia.org'+path,'https://user:pass@upload.wikimedia.org'+path,'https://upload.wikimedia.org:8443'+path,'https://upload.wikimedia.org/wikipedia/commons/a/ab/Bad.svg?name=good.jpg','https://upload.wikimedia.org/wikipedia/commons/a/ab/Bad.jpg%0a','https://upload.wikimedia.org/other/path.jpg','not a URL'])assert.equal(commonsRasterUrl(url),'',url);
});

test('Commons current API response: tracked original and thumb domain save a real backfill with attribution at zero text cost',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');let job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  const id=job.item.id;await db.query('update voc_private.ai_items set image_retry_at=null where id=$1',[id]);await db.exec('update voc_private.ai_config set used=20');
  const {createHandler}=await handlerModule();let llmCalls=0;
  const network=async(url,opts={})=>{
   const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
   if(String(url).endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
   if(String(url).endsWith('/voc_ai_worker'))try{return Response.json(await worker(db,data.p_action,data.p_data));}catch(e){return Response.json({message:e.message},{status:400});}
   if(String(url).startsWith('https://commons.wikimedia.org/'))return Response.json({batchcomplete:'',query:{pages:{46833107:{pageid:46833107,ns:6,title:'File:Botanical Garden, Moscow.jpg',imageinfo:[{size:4719780,width:3200,height:2133,mime:'image/jpeg',url:'https://upload.wikimedia.org/wikipedia/commons/2/2a/Botanical_Garden%2C_Moscow.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original',thumburl:'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2a/Botanical_Garden%2C_Moscow.jpg/1280px-Botanical_Garden%2C_Moscow.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail',thumbwidth:1280,thumbheight:853,extmetadata:{Artist:{value:'AlixSaz'},LicenseShortName:{value:'CC BY-SA 4.0'}}}]}}}});
   llmCalls++;throw Error('Must not call language model');
  };
  const res=await createHandler(settings,{network})(post({action:'generate'}));assert.equal(res.status,200);assert.equal((await res.json()).imageFound,true);assert.equal(llmCalls,0);
  const list=await call(db,0,'list');const row=list.items.find(i=>i.id===id);assert.deepEqual(row.body.paragraphs,body.paragraphs);assert.ok(row.body.imageId);assert.equal(row.image_error,'');assert.equal(list.config.used,20);
  const media=list.media.find(m=>m.id===row.body.imageId);assert.equal(media.url,'https://upload.wikimedia.org/wikipedia/commons/thumb/2/2a/Botanical_Garden%2C_Moscow.jpg/1280px-Botanical_Garden%2C_Moscow.jpg');assert.equal(media.credit,'AlixSaz');assert.equal(media.license,'CC BY-SA 4.0');
 }finally{await db.close();}
});

const swImage={title:'File:Insider34-Coruscant.png',url:'https://static.wikia.nocookie.net/starwars/images/1/1b/Insider34-Coruscant.png/revision/latest/scale-to-width-down/1280',source:'https://starwars.fandom.com/wiki/File%3AInsider34-Coruscant.png',credit:'Автор и правообладатель: см. страницу источника',license:'Несвободное изображение; разрешение не подтверждено',tags:'starwars Coruscant city'};
const swPages=()=>({batchcomplete:'',query:{pages:{920799:{pageid:920799,ns:6,title:'File:Insider34-Coruscant.png',index:3,imageinfo:[{width:942,height:620,size:1127003,mime:'image/png',url:'https://static.wikia.nocookie.net/starwars/images/1/1b/Insider34-Coruscant.png/revision/latest?cb=20260418222447',thumburl:'https://static.wikia.nocookie.net/starwars/images/1/1b/Insider34-Coruscant.png/revision/latest?cb=20260418222447',extmetadata:{ObjectName:{value:'Insider34-Coruscant'},LicenseShortName:{value:'CC BY-SA 4.0'}}}]}}}});

test('Star Wars: fixed wiki/CDN paths, planet/topic queries, no invented CC license or author, no real-world fallback',async()=>{
 const {starWarsImageUrl,starWarsQueries,searchStarWars,isStarWarsMedia,STARWARS_RIGHTS}=await import('../supabase/functions/ai-editor/starwars-images.mjs');
 const {boundedText}=await handlerModule();
 assert.equal(starWarsImageUrl(swImage.url+'?cb=1'),swImage.url);assert.equal(isStarWarsMedia(swImage),true);
 for(const url of [swImage.url.replace('/starwars/','/otherwiki/'),swImage.url.replace('static.wikia.nocookie.net','static.wikia.nocookie.net.evil.test'),swImage.url.replace('https://','https://user:pass@'),swImage.url.replace('.png/','.svg/'),swImage.url.replace('https://','http://'),swImage.url.replace('/1/1b/','/1/1b/%2f')])assert.equal(starWarsImageUrl(url),'',url);
 assert.equal(isStarWarsMedia({...swImage,source:'https://evil.test/wiki/File:a.png'}),false);
 assert.deepEqual(starWarsQueries({planet:'Корусант',topicId:'urban-gardens'}),['Coruscant garden','Coruscant','garden']);
 assert.equal(starWarsQueries({planet:'Маластар',topicId:'speeder-racing'})[0],'Malastare podrace');
 assert.ok(!starWarsQueries({planet:'Неизвестная планета'}).some(q=>q.includes('botanical')||q.includes('Wikimedia')));
 const results=await searchStarWars(async(url,options)=>{assert.equal(new URL(url).origin,'https://starwars.fandom.com');assert.equal(options.redirect,'error');return Response.json(swPages());},'Coruscant',{},boundedText);
 assert.equal(results.length,1);assert.equal(results[0].license,STARWARS_RIGHTS,'wiki text license is NOT image license');assert.equal(results[0].credit,swImage.credit);assert.equal(results[0].url,swImage.url);
 const pages=swPages();pages.query.pages[920799].title='File:Coruscant cosplay.png';
 assert.deepEqual(await searchStarWars(async()=>Response.json(pages),'Coruscant',{},boundedText),[]);
});

test('Star Wars SQL migration: preserve text/date/approval/budget/archive, remove Earth cover references once, reject unsafe or mislabeled imports',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');const job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext,image:commonsImage}));
  await db.query("update voc_private.ai_items set status='approved',image_attempts=4 where id=$1",[job.item.id]);
  const before=(await call(db,0,'list')).items.find(i=>i.id===job.item.id);const archiveBefore=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  const used=(await call(db,0,'list')).config.used;
  assert.equal((await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(swImage)])).rows[0].id,null,'nonfree import must be opted into by SQL configuration');
  const migration=fs.readFileSync('cloud/ai-starwars-upgrade.sql','utf8');await db.exec(migration);
  const after=(await call(db,0,'list')).items.find(i=>i.id===job.item.id);assert.equal(after.status,before.status);assert.equal(after.target_date,before.target_date);assert.equal(after.verified_news,before.verified_news);assert.deepEqual(after.body,Object.fromEntries(Object.entries(before.body).filter(([k])=>k!=='imageId')));assert.equal(after.image_attempts,0);
  await db.exec(migration);assert.equal((await call(db,0,'list')).items.find(i=>i.id===job.item.id).revision,after.revision,'idempotent activation must not restart counters or invalidate live edits');
  assert.deepEqual((await db.query('select state from public.voc_room where id=1')).rows[0].state,archiveBefore);assert.equal((await call(db,0,'list')).config.used,used);assert.equal((await call(db,0,'list')).media.length,1,'old library is preserved');
  assert.ok((await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(swImage)])).rows[0].id);
  for(const image of [{...swImage,url:swImage.url.replace('/starwars/','/otherwiki/')},{...swImage,url:swImage.url.replace('static.wikia.nocookie.net','evil.test')},{...swImage,source:'https://evil.test/wiki/File:a.png'},{...swImage,license:'CC BY-SA 4.0'},{...swImage,license:null},{...swImage,credit:''}])assert.equal((await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(image)])).rows[0].id,null);
  await db.exec('set role authenticated');await assert.rejects(db.query('select voc_private.ai_store_image($1::jsonb)',[JSON.stringify(swImage)]),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}
});

test('Star Wars Edge + SQL: image-only backfill never falls back to Earth, costs zero text budget, source link is last publication paragraph',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');const textJob=await worker(db,'claim');await worker(db,'complete',complete(textJob,{newsContext:textJob.newsContext}));
  await db.exec(fs.readFileSync('cloud/ai-starwars-upgrade.sql','utf8'));await db.exec('update voc_private.ai_config set used=20');
  const {createHandler}=await handlerModule();const hosts=[];
  const network=async(url,opts={})=>{
   hosts.push(new URL(url).hostname);const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
   if(String(url).endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
   if(String(url).endsWith('/voc_ai_worker'))try{return Response.json(await worker(db,data.p_action,data.p_data));}catch(e){return Response.json({message:e.message},{status:400});}
   if(new URL(url).hostname==='starwars.fandom.com')return Response.json(swPages());
   throw Error('Unexpected host: '+new URL(url).hostname);
  };
  const handler=createHandler({...settings,imageSource:'starwars'},{network});
  const result=await handler(post({action:'generate'}));assert.equal(result.status,200);assert.equal((await result.json()).imageFound,true);
  const list=await call(db,0,'list');const draft=list.items.find(i=>i.id===textJob.item.id);assert.deepEqual(draft.body.paragraphs,body.paragraphs);assert.equal(list.config.used,20);assert.ok(draft.body.imageId);assert.ok(!hosts.some(h=>/wikimedia|googleapis|workers/.test(h)));
  const media=list.media.find(m=>m.id===draft.body.imageId);assert.equal(media.license,swImage.license);
  await db.exec('update voc_private.ai_config set auto_publish=true');
  const postId=(await db.query('select voc_private.ai_publish_due() as id')).rows[0].id;assert.ok(postId);
  const published=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[postId];assert.equal(published.bannerImage,swImage.url);assert.equal(published.paragraphs.length,body.paragraphs.length+1);
  const credit=published.paragraphs.at(-1);assert.ok(credit.startsWith('Иллюстрация:'));assert.ok(credit.includes('href="'+swImage.source+'"'));assert.ok(credit.includes('разрешение не подтверждено'));assert.ok(!credit.includes('Лицензия: CC'));
  // No eligible Star Wars result: do not attach an already-approved Earth image.
  const mock=transport();let saved;
  const noImages=async(url,opts={})=>{const data=opts.body?JSON.parse(opts.body):{};if(new URL(url).hostname==='starwars.fandom.com')return Response.json({batchcomplete:''});if(new URL(url).hostname==='commons.wikimedia.org')throw Error('Earth fallback is forbidden');if(data.p_action==='complete_image')saved=data.p_data;const r=await mock.network(url,opts);if(data.p_action==='claim'){const j=await r.json();j.imageOnly=true;j.item.body={...body,imageId:ids[0]};j.media=[{...commonsImage,id:ids[0],approved:true}];return Response.json(j);}return r;};
  assert.equal((await createHandler({...settings,imageSource:'starwars'},{network:noImages})(postRequest())).status,200);
  function postRequest(){return new Request('https://project.supabase.co/functions/v1/ai-editor',{method:'POST',headers:{Authorization:'Bearer user-token-valid','Content-Type':'application/json'},body:JSON.stringify({action:'generate'})});}
  assert.equal(saved.imageId,undefined);assert.equal(saved.image,undefined);assert.equal(saved.imageError,'no_match');
 }finally{await db.close();}
});

test('Source credit: quiet readable endnote style, source-only safe links survive the actual paragraph sanitizer',()=>{
 const app=fs.readFileSync('app.js','utf8');const start=app.indexOf('function sanitizeRichParagraph('),end=app.indexOf('  const mskFullFormatter',start);
 const dom=new JSDOM('');try{
  const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const sanitize=new Function('document','Node','escapeHtml','URL','return '+app.slice(start,end).trim())(dom.window.document,dom.window.Node,escape,URL);
  const credit=sanitize('Иллюстрация: <a href="'+swImage.source+'" onclick="alert(1)">Источник изображения</a> · Автор');
  const el=dom.window.document.createElement('div');el.innerHTML=credit;const link=el.querySelector('a');assert.ok(link);assert.equal(link.href,swImage.source);assert.equal(link.getAttribute('onclick'),null);assert.equal(link.rel,'noopener noreferrer');
  for(const href of ['javascript:alert(1)','https://evil.test/wiki/File:a.png','https://starwars.fandom.com.evil.test/wiki/File:a.png','https://user:pass@starwars.fandom.com/wiki/File:a.png'])assert.ok(!sanitize('<a href="'+href+'">Source</a>').includes('<a'));
  const css=fs.readFileSync('styles.css','utf8');assert.match(css,/editorial-credit \.voc-paragraph\{[^}]*font-size:11px/);assert.match(css,/editorial-credit a:focus-visible/);assert.ok(!/editorial-credit[^}]*\{[^}]*(?:display:none|visibility:hidden|opacity:0\b)/.test(css));
 }finally{dom.window.close();}
});

test('Star Wars deployment: one-file Edge includes source adapter; short migration and full installation blocks are synchronized',()=>{
 const guide=fs.readFileSync('cloud/AI-STARWARS.md','utf8');
 assert.ok(guide.includes('```sql\n'+fs.readFileSync('cloud/ai-starwars-upgrade.sql','utf8').trimEnd()+'\n```'));
 assert.ok(guide.includes('```typescript\n'+fs.readFileSync('cloud/ai-editor.ts','utf8').trimEnd()+'\n```'));
 const bundle=fs.readFileSync('cloud/ai-editor.ts','utf8');assert.match(bundle,/imageSource: "starwars"/);assert.match(bundle,/starwars-wookieepedia-v1/);assert.match(bundle,/Несвободное изображение; разрешение не подтверждено/);
 const html=fs.readFileSync('ai.html','utf8');assert.ok(html.includes('без земных фото на замену'));assert.ok(html.includes('разрешение на перепубликацию не подтверждено'));
});

async function coverCacheWorker(db,action,data){await db.exec('set role service_role');try{return (await db.query('select public.voc_ai_cover_cache($1,$2::jsonb) as r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}}

test('Star Wars storage migration + Edge: replace only pending direct covers, mirror before attachment, preserve text quota/date/approval and final source credit',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');const textJob=await worker(db,'claim');await worker(db,'complete',complete(textJob,{newsContext:textJob.newsContext}));
  await db.exec(fs.readFileSync('cloud/ai-starwars-upgrade.sql','utf8'));
  const direct=(await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(swImage)])).rows[0].id;assert.ok(direct);
  await db.query("update voc_private.ai_items set body=jsonb_set(body,'{imageId}',to_jsonb($1::text)),image_attempts=4,status='approved' where id=$2",[direct,textJob.item.id]);
  await db.exec("update voc_private.ai_config set used=20,endpoint='https://project.supabase.co/functions/v1/ai-editor';create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[])");
  const migration=fs.readFileSync('cloud/ai-cover-storage.sql','utf8');await db.exec(migration);
  let row=(await call(db,0,'list')).items.find(i=>i.id===textJob.item.id);const revision=row.revision;assert.equal(row.body.imageId,undefined);assert.equal(row.image_attempts,0);assert.equal(row.status,'approved');
  await db.exec(migration);assert.equal((await call(db,0,'list')).items.find(i=>i.id===row.id).revision,revision);
  assert.equal((await db.query("select public from storage.buckets where id='voc-ai-covers'")).rows[0].public,true);
  assert.equal((await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(swImage)])).rows[0].id,null,'direct CDN attachments are no longer accepted in storage mode');
  const {createHandler}=await handlerModule();let upstreamCalls=0,uploads=0,modelCalls=0;
  const network=async(url,options={})=>{
   const host=new URL(url).hostname;
   if(host==='static.wikia.nocookie.net'){upstreamCalls++;assert.equal(options.headers.Authorization,undefined);return new Response(Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0]),{headers:{'Content-Type':'image/png'}});}
   if(String(url).includes('/storage/v1/object/')){uploads++;assert.equal(options.headers.Authorization,'Bearer SECRET-SERVICE');return Response.json({ok:true});}
   if(host==='starwars.fandom.com')return Response.json(swPages());
   const data=options.body?JSON.parse(options.body):{};
   if(String(url).endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
   if(String(url).endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
   if(String(url).endsWith('/voc_ai_worker'))try{return Response.json(await worker(db,data.p_action,data.p_data));}catch(e){return Response.json({message:e.message},{status:400});}
   if(String(url).endsWith('/voc_ai_cover_cache'))try{return Response.json(await coverCacheWorker(db,data.p_action,data.p_data));}catch(e){return Response.json({message:e.message},{status:400});}
   modelCalls++;throw Error('Unexpected request');
  };
  const handler=createHandler({...settings,imageSource:'starwars',mirrorCovers:true},{network});
  const result=await handler(post({action:'generate'}));assert.equal(result.status,200);assert.equal((await result.json()).imageFound,true);assert.equal(uploads,1);assert.equal(upstreamCalls,1);assert.equal(modelCalls,0);
  const list=await call(db,0,'list');row=list.items.find(i=>i.id===textJob.item.id);const media=list.media.find(m=>m.id===row.body.imageId);assert.match(media.url,/^https:\/\/project\.supabase\.co\/storage\/v1\/object\/public\/voc-ai-covers\/[a-f0-9]{64}\.png$/);assert.equal(media.source,swImage.source);assert.equal(media.license,swImage.license);assert.equal(row.status,'approved');assert.deepEqual(row.body.paragraphs,body.paragraphs);assert.equal(list.config.used,20);
  for(const image of [{...media,url:media.url.replace('project.supabase.co','evil.test')},{...media,url:media.url.replace(/[a-f0-9]{64}\.png$/,'b'.repeat(64)+'.png')},{...media,license:'CC BY-SA 4.0'}])assert.equal((await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(image)])).rows[0].id,null);
  await db.exec('update voc_private.ai_config set auto_publish=true');const id=(await db.query('select voc_private.ai_publish_due() as id')).rows[0].id;assert.ok(id);
  const published=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[id];assert.equal(published.bannerImage,media.url);assert.ok(published.paragraphs.at(-1).includes(swImage.source));assert.ok(published.paragraphs.at(-1).includes('разрешение не подтверждено'));
 }finally{await db.close();}
});

test('Star Wars manual previews: upstream failure has a diagnostic and no browser hotlink; no result is silently approved',async()=>{
 const {createHandler}=await handlerModule();const mock=transport();let requests=0;
 const network=async(url,options={})=>{
  const host=new URL(url).hostname;if(host==='starwars.fandom.com')return Response.json(swPages());
  if(host==='static.wikia.nocookie.net'){requests++;throw Error('timeout');}
  const data=options.body?JSON.parse(options.body):{};
  if(String(url).endsWith('/voc_ai_cover_cache'))return Response.json({ready:false});
  assert.notEqual(data.p_action,'complete');assert.notEqual(data.p_action,'media');return mock.network(url,options);
 };
 const response=await createHandler({...settings,imageSource:'starwars',mirrorCovers:true},{network})(post({action:'search',query:'Coruscant'}));assert.equal(response.status,200);
 const {images}=await response.json();assert.equal(images.length,1);assert.equal(images[0].url,'');assert.equal(images[0].thumbnail,'');assert.equal(images[0].mirrorError,'download_failed');assert.equal(images[0].source,swImage.source);assert.equal(requests,1);
});

test('Cover storage diagnostics survive completion at zero text cost, not mislabeled as no_match',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');let job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext}));const id=job.item.id;
  for(const error of ['download_failed','storage_failed','storage_full','cache_busy']){
   await db.query('update voc_private.ai_items set image_retry_at=null,image_attempts=0 where id=$1',[id]);job=await worker(db,'claim');assert.equal(job.imageOnly,true);
   await worker(db,'complete_image',{...complete(job),newsContext:job.newsContext,imageError:error});
   const list=await call(db,0,'list');assert.equal(list.items.find(i=>i.id===id).image_error,error);assert.equal(list.config.used,2);
  }
 }finally{await db.close();}
});

test('Cover storage deployment: full guide, bundle, private manifest and quota-bounded bucket setup stay synchronized',()=>{
 const guide=fs.readFileSync('cloud/AI-COVER-STORAGE.md','utf8');
 for(const [language,path] of [['sql','cloud/ai-cover-storage.sql'],['typescript','cloud/ai-editor.ts']])assert.ok(guide.includes('```'+language+'\n'+fs.readFileSync(path,'utf8').trimEnd()+'\n```'));
 const bundle=fs.readFileSync('cloud/ai-editor.ts','utf8');assert.match(bundle,/mirrorCovers: true/);
 const sql=fs.readFileSync('cloud/ai-cover-storage.sql','utf8');assert.match(sql,/67108864/);assert.match(sql,/2097152/);assert.match(sql,/n>=256/);assert.ok(!/create policy.*(?:insert|update|delete)/i.test(sql));
 assert.ok(fs.readFileSync('cloud/ai-editor.sql','utf8').includes(fs.readFileSync('cloud/ai-cover-cache.sql','utf8')));
});

test('Databank SQL + Edge: provider switch is idempotent, image-only attachment costs zero, publication has local cover and official final credit',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');const job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  await db.exec(fs.readFileSync('cloud/ai-starwars-upgrade.sql','utf8'));
  await db.exec("create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);update voc_private.ai_config set endpoint='https://project.supabase.co/functions/v1/ai-editor',used=20");
  await db.exec(fs.readFileSync('cloud/ai-cover-storage.sql','utf8'));
  await db.query("update voc_private.ai_items set status='approved',image_attempts=4,image_error='download_failed' where id=$1",[job.item.id]);
  const before=(await call(db,0,'list')).items.find(i=>i.id===job.item.id),archive=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  const migration=fs.readFileSync('cloud/ai-databank-upgrade.sql','utf8');await db.exec(migration);const activated=(await call(db,0,'list')).items.find(i=>i.id===job.item.id);assert.deepEqual(activated.body,before.body);assert.equal(activated.status,'approved');assert.equal(activated.target_date,before.target_date);assert.equal(activated.verified_news,before.verified_news);assert.equal(activated.image_attempts,0);assert.equal(activated.image_error,'');
  await db.exec(migration);assert.equal((await call(db,0,'list')).items.find(i=>i.id===job.item.id).revision,activated.revision);assert.deepEqual((await db.query('select state from public.voc_room where id=1')).rows[0].state,archive);
  assert.equal((await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(swImage)])).rows[0].id,null);
  const {createHandler}=await handlerModule();let downloads=0,uploads=0;
  const network=async(url,opts={})=>{
   const host=new URL(url).hostname;
   assert.ok(!/wikia|fandom|googleapis|workers\.dev/.test(host));
   if(host==='lumiere-a.akamaihd.net'){downloads++;assert.equal(opts.headers.Authorization,undefined);assert.match(url,/chandrilla-main/);return new Response(Uint8Array.from([255,216,255,0]),{headers:{'content-type':'image/jpeg'}});}
   if(String(url).includes('/storage/v1/object/')){uploads++;assert.equal(opts.headers.Authorization,'Bearer SECRET-SERVICE');return Response.json({ok:true});}
   const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
   if(String(url).endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
   if(String(url).endsWith('/voc_ai_worker'))return Response.json(await worker(db,data.p_action,data.p_data));
   if(String(url).endsWith('/voc_ai_cover_cache'))return Response.json(await coverCacheWorker(db,data.p_action,data.p_data));
   throw Error('Unexpected host');
  };
  const response=await createHandler({...settings,imageSource:'starwars',imageProvider:'databank',mirrorCovers:true},{network})(post({action:'generate'}));assert.equal(response.status,200);assert.equal((await response.json()).imageFound,true);assert.equal(downloads,1);assert.equal(uploads,1);
  const list=await call(db,0,'list'),row=list.items.find(i=>i.id===job.item.id),media=list.media.find(m=>m.id===row.body.imageId);assert.equal(list.config.used,20);assert.equal(row.status,'approved');assert.deepEqual(row.body.paragraphs,body.paragraphs);assert.equal(media.source,'https://www.starwars.com/databank/chandrila');assert.match(media.url,/^https:\/\/project\.supabase\.co\/storage\/v1\/object\/public\/voc-ai-covers\/[a-f0-9]{64}\.jpg$/);
  for(const bad of [{...media,source:swImage.source},{...media,source:'https://www.starwars.com/databank/nonexistent'},{...media,source:media.source+'?redirect=https://evil.test'},{...media,license:'CC BY-SA 4.0'},{...media,url:media.url.replace('project.supabase.co','evil.test')},{...media,url:'https://lumiere-a.akamaihd.net/v1/images/chandrilla-main_be2b5f47.jpeg'}])assert.equal((await db.query('select voc_private.ai_store_image($1::jsonb) as id',[JSON.stringify(bad)])).rows[0].id,null);
  await db.exec('update voc_private.ai_config set auto_publish=true');const id=(await db.query('select voc_private.ai_publish_due() as id')).rows[0].id;assert.ok(id);
  const published=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[id];assert.equal(published.bannerImage,media.url);assert.ok(published.paragraphs.at(-1).includes('href="'+media.source+'"'));assert.ok(published.paragraphs.at(-1).includes('разрешение не подтверждено'));
 }finally{await db.close();}
});

test('Databank publication does not attach another planet via a matching generic tag when no eligible cover exists',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');const job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  await db.exec("update voc_private.ai_config set image_source='starwars',image_delivery='storage',image_provider='databank',endpoint='https://project.supabase.co/functions/v1/ai-editor',auto_publish=true");
  const path='a'.repeat(64)+'.jpg';await db.query('insert into voc_private.ai_cover_cache(path,bytes,ready) values($1,4,true)',[path]);
  const url='https://project.supabase.co/storage/v1/object/public/voc-ai-covers/'+path;await db.query("insert into voc_private.ai_media(url,source,title,credit,license,tags,approved) values($1,'https://www.starwars.com/databank/mos-espa-grand-arena','Арена Татуина','См. источник','Несвободное изображение; разрешение не подтверждено','спорт',true)",[url]);
  const id=(await db.query('select voc_private.ai_publish_due() as id')).rows[0].id;assert.ok(id);const published=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[id];assert.equal(published.bannerImage,'');assert.equal(published.paragraphs.length,body.paragraphs.length);
 }finally{await db.close();}
});

test('Official Databank source is retained by paragraph sanitizer; external and credential-bearing links are not',()=>{
 const app=fs.readFileSync('app.js','utf8'),start=app.indexOf('function sanitizeRichParagraph('),end=app.indexOf('  const mskFullFormatter',start);const dom=new JSDOM('');
 try{const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');const sanitize=new Function('document','Node','escapeHtml','URL','return '+app.slice(start,end).trim())(dom.window.document,dom.window.Node,escape,URL);
  assert.match(sanitize('Иллюстрация: <a href="https://www.starwars.com/databank/coruscant" onclick="bad()">Источник изображения</a>'),/href="https:\/\/www.starwars.com\/databank\/coruscant"/);
  for(const path of ['/series/clone-wars/evil-plans-episode-gallery','/series/clone-wars/heroes-on-both-sides-concept-art-gallery'])assert.ok(sanitize('<a href="https://www.starwars.com'+path+'">Источник</a>').includes('<a'));
  for(const url of ['https://www.starwars.com/series/clone-wars/unapproved-episode-gallery','https://www.starwars.com/series/clone-wars/evil-plans-episode-gallery?redirect=evil','https://www.starwars.com.evil.test/databank/coruscant','https://user:pass@www.starwars.com/databank/coruscant','https://www.starwars.com/news/promo','https://www.starwars.com/databank/coruscant?next=https://evil.test'])assert.ok(!sanitize('<a href="'+url+'">Источник</a>').includes('<a'));
 }finally{dom.window.close();}
});

test('Databank deployment guide contains exact complete SQL/Edge and bundled curated catalogue, not a module assembly task',()=>{
 const guide=fs.readFileSync('cloud/AI-DATABANK.md','utf8');for(const [language,path] of [['sql','cloud/ai-databank-upgrade.sql'],['typescript','cloud/ai-editor.ts']])assert.ok(guide.includes('```'+language+'\n'+fs.readFileSync(path,'utf8').trimEnd()+'\n```'));
 const bundle=fs.readFileSync('cloud/ai-editor.ts','utf8');assert.match(bundle,/imageProvider: "databank"/);assert.match(bundle,/starwars-databank-variety-v4/);assert.match(bundle,/coruscant-main_d2fad5f2/);assert.ok(!/^import /m.test(bundle));
 const sql=fs.readFileSync('cloud/ai-databank-upgrade.sql','utf8');for(const row of JSON.parse(fs.readFileSync('supabase/functions/ai-editor/databank-catalog.json','utf8')))assert.ok(sql.includes(row.source));assert.ok(!sql.includes('cron.schedule'));assert.ok(!sql.includes('used='));
});

test('Variety upgrade: read-only bounded usage from plan + archive, service-only and idempotent without changing texts/settings',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');const job=await worker(db,'claim');await worker(db,'complete',complete(job));
  await db.exec("update voc_private.ai_config set image_provider='databank',image_source='starwars',image_delivery='storage',used=20");
  const source='https://www.starwars.com/databank/alderaan';
  const m=(await db.query("insert into voc_private.ai_media(url,source,title,credit,license,tags,approved) values('https://project.supabase.co/storage/v1/object/public/voc-ai-covers/test.jpg',$1,'Горы','См. источник','Несвободное изображение; разрешение не подтверждено','Альдераан',true) returning id",[source])).rows[0];
  await db.query("update voc_private.ai_items set body=jsonb_set(body,'{imageId}',to_jsonb($1::text)) where id=$2",[m.id,job.item.id]);
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,variety-test}','{"id":"variety-test","createdAt":9999999999999,"bannerImage":"https://project.supabase.co/archive.jpg"}'::jsonb) where id=1`);
  const before=(await db.query('select to_jsonb(i) as r from voc_private.ai_items i order by id')).rows,cfg=(await db.query('select to_jsonb(c) as r from voc_private.ai_config c')).rows,room=(await db.query('select state from public.voc_room')).rows;
  const sql=fs.readFileSync('cloud/ai-image-variety.sql','utf8');await db.exec(sql);await db.exec(sql);
  assert.deepEqual((await db.query('select to_jsonb(i) as r from voc_private.ai_items i order by id')).rows,before);assert.deepEqual((await db.query('select to_jsonb(c) as r from voc_private.ai_config c')).rows,cfg);assert.deepEqual((await db.query('select state from public.voc_room')).rows,room);
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(db.query("select public.voc_ai_cover_usage('usage','{}')"),/permission denied/);await db.exec('reset role');}
  await db.exec('set role service_role');let urls=(await db.query("select public.voc_ai_cover_usage('usage','{}') as r")).rows[0].r.urls;
  assert.equal(urls[0],'https://project.supabase.co/storage/v1/object/public/voc-ai-covers/test.jpg');assert.ok(urls.includes('https://project.supabase.co/archive.jpg'));assert.ok(urls.length<=60);
  urls=(await db.query("select public.voc_ai_cover_usage('usage',$1::jsonb) as r",[JSON.stringify({id:job.item.id})])).rows[0].r.urls;assert.ok(!urls.some(u=>u.endsWith('test.jpg')));await db.exec('reset role');
  const sources=JSON.parse(fs.readFileSync('supabase/functions/ai-editor/databank-catalog.json','utf8'));for(const row of sources)assert.equal((await db.query('select voc_private.ai_starwars_source_ok($1) as ok',[row.source])).rows[0].ok,true);
 }finally{await db.close();}
});

test('Variety Edge: failed download tries next distinct candidate now, reuses least-used cached frame, bounded 3 failures, keeps existing cover',async()=>{
 const {createHandler}=await handlerModule();const {orderDatabankImages}=await import('../supabase/functions/ai-editor/databank-images.mjs');
 const articleBody={...body,title:'Транспорт города',planet:'Корусант',topicId:'city-transport'};
 const candidates=await orderDatabankImages(articleBody,{random:()=>.5}),local=m=>'https://project.supabase.co/storage/v1/object/public/voc-ai-covers/'+m.cachePath;
 async function run({failAll=false,media=[],history=[],imageId}={}){
  let downloads=[],uploads=0,result;const original={...articleBody,...(imageId?{imageId}:{})};
  const network=async(url,opts={})=>{
   if(String(url).includes('/auth/v1/user'))return Response.json({id:ids[2]});
   if(String(url).endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
   if(String(url).startsWith('https://lumiere-a.akamaihd.net/')){downloads.push(url);assert.equal(opts.headers.Authorization,undefined);return downloads.length===1||failAll?new Response('',{status:403}):new Response(Uint8Array.from([255,216,255,0]),{headers:{'content-type':'image/jpeg'}});}
   if(String(url).includes('/storage/v1/object/')){uploads++;return Response.json({ok:true});}
   const data=JSON.parse(opts.body);
   if(String(url).endsWith('/voc_ai_cover_usage'))return Response.json({urls:history});
   if(String(url).endsWith('/voc_ai_cover_cache'))return Response.json(data.p_action==='get'?{ready:false}:data.p_action==='reserve'?{lease:'cache-lease'}:{ready:true});
   if(String(url).endsWith('/voc_ai_worker')){
    if(data.p_action==='claim')return Response.json({item:{id:ids[2],kind:'rp',revision:1,status:'approved',body:original},imageOnly:true,lease:ids[0],media});
    assert.equal(data.p_action,'complete_image');result=data.p_data;return Response.json({imageFound:!!(result.image||result.imageId)});
   }
   throw Error('Unexpected URL '+url);
  };
  const response=await createHandler({...settings,imageSource:'starwars',imageProvider:'databank',mirrorCovers:true},{network,random:()=>.5})(post({action:'generate'}));assert.equal(response.status,200);assert.equal(result.body,undefined);assert.equal(result.checked,undefined);return {downloads,uploads,result};
 }
 const a=await run();assert.deepEqual(a.downloads,candidates.slice(0,2).map(m=>m.url));assert.equal(a.uploads,1);assert.equal(a.result.image.url,local(candidates[1]));assert.equal(a.result.imageError,'');
 const b=await run({failAll:true});assert.equal(b.downloads.length,3);assert.equal(new Set(b.downloads).size,3);assert.equal(b.uploads,0);assert.equal(b.result.imageError,'download_failed');
 const cached=candidates.map((m,i)=>({...m,url:local(m),id:ids[i],approved:true}));
 const c=await run({media:cached,history:[local(candidates[0])]});assert.equal(c.downloads.length,0);assert.equal(c.result.imageId,cached[1].id);
 const partial=await run({media:[cached[2]]});assert.equal(partial.downloads.length,0,'cached relevant candidate avoids slow earlier CDN attempts');assert.equal(partial.result.imageId,cached[2].id);
 const d=await run({media:cached,history:[local(candidates[0])],imageId:cached[0].id});assert.equal(d.downloads.length,0);assert.equal(d.result.imageId,cached[0].id,'do not reroll an attached cover');
 const {DATABANK_CATALOG,databankImageUrl}=await import('../supabase/functions/ai-editor/databank-images.mjs');
 const {coverObjectPath}=await import('../supabase/functions/ai-editor/cover-key.mjs');
 const manual=DATABANK_CATALOG.find(row=>row.manualOnly&&row.place==='Coruscant');
 const manualMedia={id:ids[3],approved:true,source:manual.source,url:'https://project.supabase.co/storage/v1/object/public/voc-ai-covers/'+await coverObjectPath(databankImageUrl(manual.image),'jpg')};
 const chosen=await run({media:[manualMedia],imageId:manualMedia.id});assert.equal(chosen.downloads.length,0);assert.equal(chosen.result.imageId,manualMedia.id,'manual-only attached cover must be preserved');
 const rejected=await run({media:[{...manualMedia,approved:false}],imageId:manualMedia.id});assert.notEqual(rejected.result.imageId,manualMedia.id,'unapproved media must not be retained');
});

test('Variety deployment: standalone Edge, targeted non-resetting SQL, exact inline guide and v3/v4 compatible UI',()=>{
 const guide=fs.readFileSync('cloud/AI-IMAGE-VARIETY.md','utf8');
 for(const [language,path] of [['sql','cloud/ai-image-variety.sql'],['typescript','cloud/ai-editor.ts']])assert.ok(guide.includes('```'+language+'\n'+fs.readFileSync(path,'utf8').trimEnd()+'\n```'));
 const sql=fs.readFileSync('cloud/ai-image-variety.sql','utf8');assert.ok(sql.includes(fs.readFileSync('cloud/ai-cover-usage.sql','utf8')));assert.ok(fs.readFileSync('cloud/ai-editor.sql','utf8').includes(fs.readFileSync('cloud/ai-cover-usage.sql','utf8')));
 assert.ok(!/update voc_private\.ai_items|update voc_private\.ai_config|cron\.|delete from|insert into/i.test(sql.replace(/^--.*$/gm,'')));
 const ui=fs.readFileSync('ai-page.js','utf8');assert.ok(ui.includes("['starwars-databank-storage-v3','starwars-databank-variety-v4'].includes(status.images)"));
 assert.match(fs.readFileSync('cloud/ai-editor.ts','utf8'),/getRandomValues/);
});

async function topicCall(db,index,data={}){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[index===null?'':ids[index]]);await db.exec('set role '+(index===null?'anon':'authenticated'));
 try{return (await db.query('select public.voc_ai_topic($1::jsonb) as r',[JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}
}
test('Editor topics SQL: authorized independent draft, durable brief, mode isolation, validation, ownership, no plan/budget/room reset',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,2,'seed');
  const factual=await call(db,2,'new',{generation_mode:'topic'});assert.equal(factual.generation_mode,'facts');
  const configBefore=(await db.query('select to_jsonb(c) as r from voc_private.ai_config c')).rows;
  const planBefore=(await db.query("select to_jsonb(i) as r from voc_private.ai_items i where kind='rp' order by target_date")).rows;
  const roomBefore=(await db.query('select state from public.voc_room where id=1')).rows;
  const sql=fs.readFileSync('cloud/ai-editor-topics.sql','utf8');await db.exec(sql);await db.exec(sql);
  for(const index of [null,3,4])await assert.rejects(topicCall(db,index,{topic:'Фестиваль на Корусанте'}),/permission denied|EDITOR_REQUIRED/);
  for(const data of [null,[],{topic:''},{topic:'аб'},{topic:'a'.repeat(301)},{topic:[]},{topic:'Тема',brief:null},{topic:'Тема',brief:'a'.repeat(6001)}])await assert.rejects(topicCall(db,2,data),/AI_INVALID_TOPIC/);
  const topic=await topicCall(db,2,{topic:'  Ночной фестиваль на Корусанте  ',brief:'  Камерный концерт во дворе.  ',owner_id:ids[0],target_date:'2026-12-17',status:'published'});
  assert.equal(topic.owner_id,ids[2]);assert.equal(topic.kind,'assistant');assert.equal(topic.generation_mode,'topic');assert.equal(topic.status,'draft');assert.equal(topic.body,null);assert.equal(topic.target_date,null);assert.equal(topic.notes,'Тема редактора: Ночной фестиваль на Корусанте\n\nПожелания редактора: Камерный концерт во дворе.');
  assert.deepEqual((await db.query('select to_jsonb(c) as r from voc_private.ai_config c')).rows,configBefore);
  assert.deepEqual((await db.query("select to_jsonb(i) as r from voc_private.ai_items i where kind='rp' order by target_date")).rows,planBefore);assert.deepEqual((await db.query('select state from public.voc_room where id=1')).rows,roomBefore);
  assert.equal((await call(db,2,'list')).items.find(i=>i.id===topic.id).notes,topic.notes);
  await assert.rejects(call(db,2,'publish',{id:topic.id,revision:topic.revision}),/AI_DRAFT_NOT_READY/);
  const ownerTopic=await topicCall(db,0,{topic:'История мастерской'});await assert.rejects(worker(db,'claim',{actor:ids[2],id:ownerTopic.id}),/AI_DRAFT_NOT_READY/);
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{bannedUsers}',jsonb_build_object($$acc:${ids[2]}$$,true)) where id=1`);
  await assert.rejects(topicCall(db,2,{topic:'Фестиваль'}),/BANNED/);
 }finally{await db.close();}
});

test('Editor topic Edge + SQL: explicit fictional prompt, canon check, two units on saved text, publish once, fail keeps topic and no publication',async()=>{
 const db=await setup();try{
  const {createHandler}=await handlerModule();const calls=[];let consistent=true;
  const network=async(url,opts={})=>{
   const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
   if(String(url).endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
   if(String(url).endsWith('/voc_ai_worker'))return Response.json(await worker(db,data.p_action,data.p_data));
   if(String(url).startsWith('https://generativelanguage.googleapis.com/')){
    calls.push(data);const check=calls.length%2===0;
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(check?{consistent,problems:consistent?[]:['Нарушена хронология']}:{...body,title:'Ночной музыкальный фестиваль',planet:'Илум'})}]}}]});
   }
   if(String(url).endsWith('/voc_ai_cover_usage'))return Response.json({urls:[]});
   throw Error('Unexpected URL '+url);
  };
  const handler=createHandler({...settings,imageSource:'starwars',imageProvider:'databank',mirrorCovers:true},{network});
  const topic=await topicCall(db,2,{topic:'Ночной музыкальный фестиваль'});
  const response=await handler(post({action:'generate',id:topic.id}));assert.equal(response.status,200);assert.equal((await response.json()).postId,null);
  assert.match(calls[0].systemInstruction.parts[0].text,/отдельный материал по заданной редактором теме/);const prompt=JSON.parse(calls[0].contents[0].parts[0].text);
  assert.equal(prompt.notes,topic.notes);assert.equal(prompt.date,prompt.today);assert.equal(prompt.topic.mode,'brief');assert.equal(prompt.topicBank,undefined);
  assert.equal(JSON.parse(calls[1].contents[0].parts[0].text).editorTopic,true);
  let list=await call(db,2,'list'),row=list.items.find(i=>i.id===topic.id);assert.equal(list.config.used,2);assert.equal(row.generation_mode,'topic');assert.equal(row.notes,topic.notes);assert.equal(row.body.topicLabel,'Тема редактора');assert.equal(row.status,'draft');
  const published=await call(db,2,'publish',{id:row.id,revision:row.revision});assert.equal(published.result,'ai-'+row.id);
  await assert.rejects(call(db,2,'publish',{id:row.id,revision:row.revision}),/AI_ALREADY_PUBLISHED|AI_REVISION_CONFLICT/);
  const site=(await db.query('select state from public.voc_room where id=1')).rows[0].state;assert.equal(site.articles[published.result].title,'Ночной музыкальный фестиваль');assert.equal(site.articles[published.result].aiKind,'assistant');assert.equal((await call(db,2,'list')).config.used,2);
  consistent=false;const bad=await topicCall(db,2,{topic:'Новый праздник'});const failed=await handler(post({action:'generate',id:bad.id}));assert.equal(failed.status,400);assert.equal((await failed.json()).code,'AI_CONTINUITY_FAILED');
  list=await call(db,2,'list');row=list.items.find(i=>i.id===bad.id);assert.equal(row.notes,bad.notes);assert.equal(row.body,null);assert.equal(list.config.used,2);assert.deepEqual((await db.query('select state from public.voc_room where id=1')).rows[0].state,site);
 }finally{await db.close();}
});

test('Editor topic deployment: safe targeted SQL and complete one-file guide; no Worker/Secrets/JWT/scheduler setup',()=>{
 const sql=fs.readFileSync('cloud/ai-editor-topics.sql','utf8'),guide=fs.readFileSync('cloud/AI-EDITOR-TOPICS.md','utf8');
 for(const [language,path] of [['sql','cloud/ai-editor-topics.sql'],['typescript','cloud/ai-editor.ts']])assert.ok(guide.includes('~~~~'+language+'\n'+fs.readFileSync(path,'utf8').trimEnd()+'\n~~~~'));
 assert.ok(!/update voc_private\.ai_config|cron\.|delete from/i.test(sql.replace(/^--.*$/gm,'')));
 assert.match(sql,/created:=public.voc_ai\('new'/);assert.match(sql,/owner_id=auth.uid\(\)/);assert.match(fs.readFileSync('cloud/ai-editor.ts','utf8'),/editorialTopics: true/);
 const install=sql.replace('begin;\n','').replace('commit;\n','');assert.ok(fs.readFileSync('cloud/ai-editor.sql','utf8').includes(install.split('-- TOPIC-PUBLICATION-BEGIN')[0]));assert.ok(fs.readFileSync('cloud/ai-batch-upgrade.sql','utf8').includes(install));
});

test('Editor topic publication: no wrong-planet tag fallback and no unmirrored/source-forged auto cover in Databank mode',async()=>{
 const db=await setup();try{
  await db.exec(fs.readFileSync('cloud/ai-editor-topics.sql','utf8'));
  await db.exec("update voc_private.ai_config set image_source='starwars',image_provider='databank',image_delivery='storage',endpoint='https://project.supabase.co/functions/v1/ai-editor'");
  const path='a'.repeat(64)+'.jpg';await db.query('insert into voc_private.ai_cover_cache(path,bytes,ready) values($1,4,true)',[path]);
  await db.query("insert into voc_private.ai_media(url,source,title,credit,license,tags,approved) values($1,'https://www.starwars.com/databank/tatooine','Татуин','См. источник','Несвободное изображение; разрешение не подтверждено','Илум',true)",['https://project.supabase.co/storage/v1/object/public/voc-ai-covers/'+path]);
  const topic=await topicCall(db,2,{topic:'Музыка на Илуме'}),job=await worker(db,'claim',{actor:ids[2],id:topic.id});
  await worker(db,'complete',{...complete(job,{actor:ids[2],newsContext:job.newsContext}),body:{...body,title:'Музыка на Илуме',planet:'Илум',tags:'Илум'}});
  const row=(await call(db,2,'list')).items.find(i=>i.id===topic.id);const posted=await call(db,2,'publish',{id:row.id,revision:row.revision});
  const page=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[posted.result];assert.equal(page.bannerImage,'');assert.equal(page.paragraphs.length,body.paragraphs.length);
 }finally{await db.close();}
});

async function manual(db,index,action,data={}){
 await db.exec('set role service_role');
 try{return (await db.query('select public.voc_ai_manual_worker($1,$2::jsonb) r',[action,JSON.stringify({actor:ids[index],...data})])).rows[0].r;}finally{await db.exec('reset role');}
}
const manualRequest='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
async function manualFixture(){
 const db=await setup();const item=await call(db,2,'new');return {db,item,start:()=>manual(db,2,'start',{id:item.id,requestId:manualRequest,notes:'Матч на Чандриле'})};
}
test('Background SQL: service-only, idempotent start, private snapshots, exclusive steps and exactly one checked save',async()=>{
 const {db,item,start}=await manualFixture();try{
  await db.exec('set role authenticated');await assert.rejects(db.query("select public.voc_ai_manual_worker('version','{}')"),/permission denied/);await db.exec('reset role');
  const first=await start(),again=await start();assert.equal(first.jobId,again.jobId);assert.equal(first.state,'queued');assert.ok(!JSON.stringify(first).includes('lease'));assert.ok(!('context' in first));
  await assert.rejects(manual(db,3,'status',{jobId:first.jobId}),/EDITOR_REQUIRED/);
  await assert.rejects(manual(db,1,'status',{jobId:first.jobId}),/AI_DRAFT_NOT_READY/);
  await assert.rejects(manual(db,2,'start',{id:item.id,requestId:ids[0]}),/AI_JOB_BUSY/);
  await assert.rejects(manual(db,2,'start',{id:item.id,requestId:manualRequest,notes:'Другая тема'}),/AI_INVALID_REQUEST/);
  const write=await manual(db,2,'take',{jobId:first.jobId});assert.equal(write.taken,true);assert.equal(write.phase,'write');
  const duplicate=await manual(db,2,'take',{jobId:first.jobId});assert.ok(!duplicate.taken);assert.ok(!duplicate.context);
  await assert.rejects(manual(db,2,'finish',{jobId:first.jobId,stepToken:write.step_token}),/AI_INVALID_ACTION/);
  await manual(db,2,'advance',{jobId:first.jobId,stepToken:write.step_token,candidate:body});
  assert.equal((await call(db,2,'list')).items.find(i=>i.id===item.id).body,null,'unreviewed candidate is not a draft');
  const check=await manual(db,2,'take',{jobId:first.jobId});assert.deepEqual(check.candidate,body);assert.equal(check.phase,'check');
  await assert.rejects(manual(db,2,'advance',{jobId:first.jobId,stepToken:write.step_token}),/AI_CONTEXT_CHANGED/);
  await manual(db,2,'advance',{jobId:first.jobId,stepToken:check.step_token});
  const cover=await manual(db,2,'take',{jobId:first.jobId});assert.equal(cover.phase,'cover');
  const done=await manual(db,2,'finish',{jobId:first.jobId,stepToken:cover.step_token,imageError:'no_match'});assert.equal(done.state,'done');assert.equal(done.result.ok,true);assert.equal(done.result.postId,null);
  assert.equal((await start()).state,'done','lost start response reuses terminal result');
  await assert.rejects(manual(db,2,'finish',{jobId:first.jobId,stepToken:cover.step_token}),/AI_CONTEXT_CHANGED/);
  const list=await call(db,2,'list');assert.equal(list.config.used,2);assert.equal(list.items.find(i=>i.id===item.id).body.title,body.title);
  const stored=(await db.query('select context,candidate from voc_private.ai_manual_jobs')).rows[0];assert.ok(!stored.context.archive);assert.equal(stored.candidate,null,'completed snapshot is compacted');
 }finally{await db.close();}
});
test('Background SQL: interruption, chronology failure, lease replacement and access revocation fail closed',async()=>{
 const {db,item,start}=await manualFixture();try{
  const first=await start(),write=await manual(db,2,'take',{jobId:first.jobId});
  await db.query("update voc_private.ai_manual_jobs set step_until=now()-interval '1 second' where id=$1",[first.jobId]);
  const expired=await manual(db,2,'status',{jobId:first.jobId});assert.equal(expired.state,'failed');assert.equal(expired.error,'AI_JOB_INTERRUPTED');
  assert.equal((await call(db,2,'list')).config.used,0);
  await db.exec('update voc_private.ai_config set cooldown_until=null');
  const next=await manual(db,2,'start',{id:item.id,requestId:ids[0]});const w=await manual(db,2,'take',{jobId:next.jobId});
  await manual(db,2,'advance',{jobId:next.jobId,stepToken:w.step_token,candidate:body});
  const check=await manual(db,2,'take',{jobId:next.jobId});
  const failed=await manual(db,2,'fail',{jobId:next.jobId,stepToken:check.step_token,error:'AI_CONTINUITY_FAILED',problems:['Противоречие канону']});assert.equal(failed.state,'failed');
  let list=await call(db,2,'list');assert.equal(list.config.used,0);assert.equal(list.items.find(i=>i.id===item.id).status,'stale');
  await db.exec('update voc_private.ai_config set cooldown_until=null');
  const third=await manual(db,2,'start',{id:item.id,requestId:ids[1]});
  await db.query("update public.voc_profiles set access_role='member' where id=$1",[ids[2]]);
  await assert.rejects(manual(db,2,'take',{jobId:third.jobId}),/EDITOR_REQUIRED/);
  await db.query("update public.voc_profiles set access_role='editor' where id=$1",[ids[2]]);
  await db.query('update voc_private.ai_config set lease=$1',[ids[4]]);
  const replaced=await manual(db,2,'status',{jobId:third.jobId});assert.equal(replaced.error,'AI_CONTEXT_CHANGED');
  list=await call(db,2,'list');assert.equal(list.items.find(i=>i.id===item.id).body,null);
 }finally{await db.close();}
});
test('Background Edge: separate invocations persist write/check/cover; model is not tied to browser request; no duplicate call',async()=>{
 const {db,item}=await manualFixture();let modelCalls=0;const tasks=[],signals=[];
 const {createHandler}=await handlerModule();let release;
 const gate=new Promise(resolve=>{release=resolve;});
 const network=async(url,opts={})=>{
  const path=String(url),data=opts.body?JSON.parse(opts.body):{};
  if(path.endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
  if(path.endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
  if(path.endsWith('/voc_ai_manual_worker')){
   try{await db.exec('set role service_role');return Response.json((await db.query('select public.voc_ai_manual_worker($1,$2::jsonb) r',[data.p_action,JSON.stringify(data.p_data)])).rows[0].r);}catch(error){return Response.json({message:error.message},{status:400});}finally{await db.exec('reset role');}
  }
  if(path==='https://aura-ai.account.workers.dev/generate'){
   modelCalls++;signals.push(opts.signal);if(modelCalls===1)await gate;
   const review=data.system.includes('проверяющий');return Response.json({text:JSON.stringify(review?{consistent:true,problems:[]}:body)});
  }
  // Missing public image results are allowed, never a second LLM request.
  if(path.startsWith('https://commons.wikimedia.org/'))return Response.json({query:{pages:{}}});
  throw Error('Unexpected network '+path);
 };
 const invoke=async input=>createHandler({...settings,provider:'cloudflare',workerUrl:'https://aura-ai.account.workers.dev',workerSecret:'s'.repeat(40)},{network})(post(input),{waitUntil:task=>tasks.push(task)});
 try{
  const response=await invoke({action:'generate_start',id:item.id,requestId:manualRequest});assert.equal(response.status,202);const first=await response.json();assert.equal(first.state,'queued');assert.ok(!JSON.stringify(first).includes('SECRET'));assert.ok(!first.context);
  release();await tasks.shift();assert.equal(modelCalls,1);
  let next=await (await invoke({action:'generate_poll',jobId:first.jobId})).json();assert.equal(next.phase,'check');await tasks.shift();assert.equal(modelCalls,2);
  next=await (await invoke({action:'generate_poll',jobId:first.jobId})).json();assert.equal(next.phase,'cover');await tasks.shift();
  next=await (await invoke({action:'generate_poll',jobId:first.jobId})).json();assert.equal(next.state,'done');assert.equal(tasks.length,0);assert.equal(modelCalls,2);
  assert.equal((await call(db,2,'list')).config.used,2);assert.equal(signals.length,2);assert.ok(signals.every(signal=>!signal.aborted));
 }finally{release();await Promise.all(tasks);await db.close();}
});
test('Background deployment: canonical/targeted SQL and guides match, no cron, Worker, secret or quota changes',()=>{
 const sql=fs.readFileSync('cloud/ai-background.sql','utf8');const canonical=fs.readFileSync('cloud/ai-editor.sql','utf8');
 assert.ok(canonical.includes(sql.replace('begin;\n','').split('commit;')[0]));
 const guide=fs.readFileSync('cloud/AI-BACKGROUND.md','utf8');assert.ok(guide.includes(sql.trim()));assert.ok(guide.includes(fs.readFileSync('cloud/ai-editor.ts','utf8').trim()));
 assert.ok(!/cron\.(schedule|unschedule)|update voc_private.ai_items|daily_limit\s*=|scheduler_token\s*=/i.test(sql));
 assert.match(fs.readFileSync('supabase/functions/ai-editor/handler.mjs','utf8'),/writeBody\(job,job.request\|\|\{\},110000\)/);
});

test('Background SQL: resume is private, survives an expired idle lease, but never rechecks after changed canon/archive',async()=>{
 const {db,item,start}=await manualFixture();try{
  const first=await start();await db.query("update voc_private.ai_config set lease_until=now()-interval '1 second'");
  const resumed=await manual(db,2,'resume');assert.equal(resumed.jobId,first.jobId);assert.equal(resumed.state,'queued');
  assert.equal((await manual(db,1,'resume')).idle,true);
  const w=await manual(db,2,'take',{jobId:first.jobId});assert.equal(w.taken,true);
  await manual(db,2,'advance',{jobId:first.jobId,stepToken:w.step_token,candidate:body});
  await db.exec('update voc_private.ai_config set context_revision=context_revision+1');
  const changed=await manual(db,2,'take',{jobId:first.jobId});assert.equal(changed.state,'failed');assert.equal(changed.error,'AI_CONTEXT_CHANGED');assert.ok(!changed.taken);
  assert.equal((await call(db,2,'list')).items.find(i=>i.id===item.id).body,null);
 }finally{await db.close();}
});
test('Background Edge: provider timeout is explicit and saved, missing migration is actionable, no model retry or paid fallback',async()=>{
 const {createHandler}=await handlerModule();const steps=[],calls=[];
 const job={id:ids[0],item_id:ids[2],phase:'write',step_token:ids[1],taken:true,context:{item:{id:ids[2],kind:'assistant'},canon:'canon',notes:'Факты',archive:[],plan:[]}};
 const network=async(url,opts={})=>{
  const path=String(url),data=opts.body?JSON.parse(opts.body):{};calls.push({path,data});
  if(path.endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
  if(path.endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
  if(path.endsWith('/voc_ai_manual_worker')){
   if(data.p_action==='start')return Response.json({jobId:ids[0],state:'queued',phase:'write'});
   if(data.p_action==='take')return Response.json(job);
   if(data.p_action==='fail')return Response.json({state:'failed'});
   return Response.json({code:'PGRST202',message:'missing function'},{status:404});
  }
  if(path.startsWith('https://generativelanguage.googleapis.com/'))throw new DOMException('Provider delay','TimeoutError');
  throw Error('Unexpected network '+path);
 };
 const handler=createHandler(settings,{network});
 const response=await handler(post({action:'generate_start',id:ids[2],requestId:manualRequest}),{waitUntil:task=>steps.push(task)});assert.equal(response.status,202);await Promise.all(steps);
 assert.equal(calls.filter(c=>c.path.startsWith('https://generativelanguage')).length,1);
 assert.equal(calls.find(c=>c.data.p_action==='fail').data.p_data.error,'AI_PROVIDER_TIMEOUT');
 const missing=await handler(post({action:'generate_poll',jobId:ids[0]}),{waitUntil:()=>{}});assert.equal((await missing.json()).code,'AI_BACKGROUND_REQUIRED');
 const status=await (await handler(post({action:'status'}))).json();assert.equal(status.backgroundJobs,false);
 const noRuntime=await handler(post({action:'generate_start',id:ids[2],requestId:manualRequest}));assert.equal((await noRuntime.json()).code,'AI_BACKGROUND_REQUIRED');
});

test('AI reliability: transient calendar failures retry after delay, cap at six failed requests per day and resume next day; continuity never bypassed',async()=>{
 const db=await setup();try{
  await configure(db,{autoPublish:false});let firstId;
  for(let attempt=1;attempt<=6;attempt++){
   const job=await worker(db,'claim');assert.ok(job.item,'attempt '+attempt);firstId=firstId||job.item.id;assert.equal(job.item.id,firstId);
   await worker(db,'fail',{id:job.item.id,lease:job.lease,revision:job.item.revision,error:'AI_PROVIDER_TIMEOUT'});await db.exec('update voc_private.ai_config set cooldown_until=null');
   if(attempt>=3){const waiting=await worker(db,'claim');assert.equal(waiting.reason,'retry_wait');assert.ok(waiting.retryAt);}
   if(attempt<6)await db.exec("update voc_private.ai_items set text_retry_at=now()-interval '1 second'");
  }
  await db.exec("update voc_private.ai_items set text_retry_at=now()-interval '1 second'");assert.equal((await worker(db,'claim')).reason,'retry_wait','daily failure cap still applies');
  await db.exec("update voc_private.ai_items set failure_day=current_date-1");const next=await worker(db,'claim');assert.equal(next.item.id,firstId);
  await worker(db,'fail',{id:next.item.id,lease:next.lease,revision:next.item.revision,error:'AI_CONTINUITY_FAILED',problems:['Противоречие']});await db.exec('update voc_private.ai_config set cooldown_until=null');assert.equal((await worker(db,'claim')).reason,'needs_attention');
  assert.equal((await call(db,2,'list')).config.used,0);assert.equal((await db.query('select state from public.voc_room')).rows[0].state.articles['ai-'+firstId],undefined);
 }finally{await db.close();}
});
test('AI reliability manual: retry preserves check candidate and phase, observes backoff, caps retries and never retries quota or continuity',async()=>{
 for(const error of ['AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_PROVIDER_LIMIT','AI_CONTINUITY_FAILED']){
  const {db,item,start}=await manualFixture();try{
   const first=await start();const write=await manual(db,2,'take',{jobId:first.jobId});await manual(db,2,'advance',{jobId:first.jobId,stepToken:write.step_token,candidate:body});
   const check=await manual(db,2,'take',{jobId:first.jobId});let failed=await manual(db,2,'fail',{jobId:first.jobId,stepToken:check.step_token,error});
   if(['AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED'].includes(error)){
    assert.equal(failed.state,'queued');assert.equal(failed.phase,'check');assert.equal(failed.retryCount,1);assert.equal((await manual(db,2,'take',{jobId:first.jobId})).taken,false);
    assert.deepEqual((await db.query('select candidate from voc_private.ai_manual_jobs')).rows[0].candidate,body);
    for(let retry=1;retry<=2;retry++){
     await db.exec("update voc_private.ai_manual_jobs set retry_at=now()-interval '1 second'");const task=await manual(db,2,'take',{jobId:first.jobId});assert.equal(task.phase,'check');failed=await manual(db,2,'fail',{jobId:first.jobId,stepToken:task.step_token,error});
    }
    assert.equal(failed.state,'failed');assert.equal((await db.query('select lease from voc_private.ai_config')).rows[0].lease,null);
   }else assert.equal(failed.state,'failed','must not auto retry quota/continuity');
   assert.equal((await call(db,2,'list')).config.used,0);assert.equal((await call(db,2,'list')).items.find(i=>i.id===item.id).body,null);
  }finally{await db.close();}
 }
});
test('AI reliability manual: a changed canon cancels a delayed retry instead of saving stale checked text',async()=>{
 const {db,start}=await manualFixture();try{
  const first=await start(),task=await manual(db,2,'take',{jobId:first.jobId});await manual(db,2,'fail',{jobId:first.jobId,stepToken:task.step_token,error:'AI_PROVIDER_TIMEOUT'});
  await db.exec("update voc_private.ai_manual_jobs set retry_at=now()-interval '1 second';update voc_private.ai_config set context_revision=context_revision+1");
  const retry=await manual(db,2,'take',{jobId:first.jobId});assert.equal(retry.state,'failed');assert.equal(retry.error,'AI_CONTEXT_CHANGED');assert.ok(!retry.taken);
 }finally{await db.close();}
});
test('AI reliability upgrade: preserves queue/config/posts and reinstalls without resetting failures, cron or roles',async()=>{
 const db=await setup();try{
  await db.exec('create schema net;create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$select 1::bigint$$');await configure(db,{autoPublish:false});const job=await worker(db,'claim');await worker(db,'fail',{id:job.item.id,lease:job.lease,revision:job.item.revision,error:'AI_PROVIDER_TIMEOUT'});
  const snapshot=async()=>JSON.stringify({items:(await db.query('select * from voc_private.ai_items order by id')).rows,config:(await db.query('select * from voc_private.ai_config')).rows,room:(await db.query('select * from public.voc_room')).rows});const before=await snapshot();const sql=fs.readFileSync('cloud/ai-reliability-upgrade.sql','utf8');await db.exec(sql);await db.exec(sql);assert.equal(await snapshot(),before);assert.ok(!/cron\.(?:schedule|unschedule)|update public.voc_profiles|scheduler_token\s*=/i.test(sql));
  const active=await worker(db,'claim',{actor:ids[2],id:job.item.id}).catch(()=>null);if(active?.lease)await assert.rejects(db.exec(sql),/AI_BUSY/);
 }finally{await db.close();}
});

function aiDefinition(source,name){
 const start=source.indexOf('create or replace function '+name+'(');
 assert.ok(start>=0,name+' exists');
 return source.slice(start,source.indexOf('$$;',source.indexOf('as $$',start)+5)+3);
}
async function fixedPublicationClock(db,instant){
 const source=fs.readFileSync('cloud/ai-editor.sql','utf8');
 for(const name of ['voc_private.ai_publish','voc_private.ai_publish_due']){
  await db.exec(aiDefinition(source,name).replaceAll('now()',"current_setting('test.ai_now')::timestamptz"));
 }
 await db.query("select set_config('test.ai_now',$1,false)",[instant]);
}

test('AI schedule: 07:00 Moscow publishes unapproved text with preparation off, exhausted budget, cooldown and no cover',async()=>{
 const db=await setup();try{
  await configure(db,{enabled:false,autoPublish:true,publishHour:7});
  await db.exec("update voc_private.ai_config set used=daily_limit,budget_day=current_date,cooldown_until=now()+interval '1 day',lease=gen_random_uuid(),lease_until=now()+interval '3 minutes'");
  const hash=(await db.query("select md5(coalesce(state->'articles','{}')::text) as h from public.voc_room where id=1")).rows[0].h;
  const {id}=(await db.query("insert into voc_private.ai_items(kind,target_date,status,body,verified_news) values('rp','2026-12-04','draft',$1::jsonb,$2) returning id",[JSON.stringify(body),hash])).rows[0];
  await fixedPublicationClock(db,'2026-12-04T03:59:59Z'); // 06:59:59 Moscow, not UTC.
  assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null);
  await assert.rejects(db.query('select voc_private.ai_publish($1)',[id]),/AI_RP_REQUIRES_DATE_AND_CHECK/);
  await db.query("select set_config('test.ai_now','2026-12-04T04:00:00Z',false)");
  const post=(await db.query('select voc_private.ai_publish_due() as p')).rows[0].p;
  assert.equal(post,'ai-'+id);
  assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null,'no duplicate tick');
  assert.equal((await db.query('select voc_private.ai_publish($1) as p',[id])).rows[0].p,post,'idempotent publish');
  const article=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[post];
  assert.equal(article.bannerImage,'');assert.equal(article.aiTargetDate,'2026-12-04');
  assert.equal((await db.query('select used=daily_limit as unchanged from voc_private.ai_config')).rows[0].unchanged,true);
 }finally{await db.close();}
});

test('AI schedule: no approval gate, but opt-out, paused/stale/invalid/unverified text and wrong dates stay blocked',async()=>{
 const db=await setup();try{
  await configure(db,{enabled:false,autoPublish:true,publishHour:7});
  await fixedPublicationClock(db,'2026-12-04T05:15:00Z'); // Catch up at 08:15 same Moscow day.
  const hash=(await db.query("select md5(coalesce(state->'articles','{}')::text) as h from public.voc_room where id=1")).rows[0].h;
  const id=(await db.query("insert into voc_private.ai_items(kind,target_date,status,body,verified_news) values('rp','2026-12-04','draft',$1::jsonb,$2) returning id",[JSON.stringify(body),hash])).rows[0].id;
  await db.exec('update voc_private.ai_config set auto_publish=false');
  assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null);
  await db.exec('update voc_private.ai_config set auto_publish=true');
  for(const status of ['paused','stale']){
   await db.query('update voc_private.ai_items set status=$1 where id=$2',[status,id]);
   assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null,status);
   await assert.rejects(db.query('select voc_private.ai_publish($1)',[id]),/AI_DRAFT_NOT_READY/);
  }
  await db.query("update voc_private.ai_items set status='draft',body=null where id=$1",[id]);
  assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null,'empty body');
  await db.query('update voc_private.ai_items set body=$1::jsonb,verified_news=null,verified_room=null where id=$2',[JSON.stringify(body),id]);
  assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null,'unverified text');
  await db.query('update voc_private.ai_items set verified_news=$1 where id=$2',[hash,id]);
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,unrelated}', '{"title":"New archive article"}'::jsonb)`);
  assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null,'changed archive requires chronology review');
  await db.query("update voc_private.ai_items set verified_news=(select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) where id=$1",[id]);
  for(const date of ['2026-12-03','2026-12-05']){
   await db.query('update voc_private.ai_items set target_date=$1 where id=$2',[date,id]);
   assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,null,date);
   await assert.rejects(db.query('select voc_private.ai_publish($1)',[id]),/AI_RP_REQUIRES_DATE_AND_CHECK/);
  }
  await db.query("update voc_private.ai_items set target_date='2026-12-04' where id=$1",[id]);
  assert.equal((await db.query('select voc_private.ai_publish_due() as p')).rows[0].p,'ai-'+id,'same-day catch up');
 }finally{await db.close();}
});

test('AI scheduled publication upgrade: exact canonical functions, repeatable SQL-only job, no queue/config reset',async()=>{
 const db=await setup();try{
  await configure(db,{enabled:false,autoPublish:true,publishHour:7});await call(db,0,'seed');
  await db.exec(`create schema cron;
   create table cron.job(jobname text primary key,schedule text,command text,active boolean default true);
   create function cron.schedule(n text,s text,c text) returns bigint language plpgsql as $$begin
    insert into cron.job(jobname,schedule,command) values(n,s,c) on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command,active=true;
    return 1;end$$;`);
  const before=(await db.query('select to_jsonb(c) as c from voc_private.ai_config c')).rows;
  const items=(await db.query('select to_jsonb(i) as i from voc_private.ai_items i order by target_date')).rows;
  const source=fs.readFileSync('cloud/ai-editor.sql','utf8'),upgrade=fs.readFileSync('cloud/ai-autopublish-upgrade.sql','utf8');
  for(const name of ['voc_private.ai_publish','voc_private.ai_publish_due'])assert.equal(aiDefinition(upgrade,name),aiDefinition(source,name));
  await db.exec(upgrade);await db.exec(upgrade);
  assert.deepEqual((await db.query('select to_jsonb(c) as c from voc_private.ai_config c')).rows,before);
  assert.deepEqual((await db.query('select to_jsonb(i) as i from voc_private.ai_items i order by target_date')).rows,items);
  assert.deepEqual((await db.query('select jobname,schedule,command from cron.job')).rows,[{jobname:'voc-ai-publish',schedule:'* * * * *',command:'select voc_private.ai_publish_due();'}]);
  for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);await assert.rejects(db.query('select voc_private.ai_publish_due()'),/permission denied/);await db.exec('reset role');
  }
  assert.match(source,/cron.schedule\('voc-ai-publish','\* \* \* \* \*','select voc_private.ai_publish_due\(\);'\)/);
 }finally{await db.close();}
});

test('AI settings UI: autopublish remains visible and can be saved with preparation/provider off; missing scheduler is explicit',async()=>{
 for(const schedulerReady of [true,false]){
  const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;
  const settings=[];
  const cfg={enabled:false,autoPublish:true,schedulerReady,timezone:'Europe/Moscow',publishHour:7,canon:'Республика',used:20,dailyLimit:20};
  w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};
  w.VocCloudSync=(_cfg,h)=>({accessToken:async()=> 'owner-token',start:async()=>h.user({key:ids[0],username:'Owner',accessRole:'owner'}),sync:async()=>{}});
  w.AbortSignal=AbortSignal;w.confirm=()=>true;w.HTMLElement.prototype.scrollIntoView=function(){};
  w.fetch=async(url,opts)=>{
   const data=JSON.parse(opts.body);
   if(data.action==='status')return Response.json({configured:false});
   if(data.p_action==='settings'){settings.push(data.p_data);return Response.json({ok:true});}
   if(data.p_action==='list')return Response.json({items:[],media:[],today:'2026-12-04',config:cfg});
   throw Error('Unexpected request '+url);
  };
  try{
   w.eval(fs.readFileSync('ai-page.js','utf8'));for(let n=0;n<8;n++)await new Promise(setImmediate);
   const d=w.document,form=d.getElementById('aiSettingsForm');
   assert.match(d.getElementById('aiSchedule').textContent,schedulerReady?/07:00.*CRS \(Corusant\).*без одобрения/:/планировщик не установлен/);
   form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));for(let n=0;n<8;n++)await new Promise(setImmediate);
   assert.equal(settings.length,schedulerReady?1:0);
   if(schedulerReady)assert.deepEqual(JSON.parse(JSON.stringify(settings[0])),{canon:'Республика',timezone:'Europe/Moscow',publishHour:7,enabled:false,autoPublish:true});
  }finally{w.close();}
 }
});

async function calendar(db,action,data={}){
 await db.exec('set role service_role');
 try{return (await db.query('select public.voc_ai_calendar_worker($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}
}
const calendarStepData=task=>({jobId:task.id,stepToken:task.step_token});
async function calendarCron(db){
 await db.exec("create schema cron;create table cron.job(jobname text primary key,active boolean default true,schedule text,command text);insert into cron.job(jobname) values('voc-ai-editor'),('voc-ai-publish');");
}

test('Calendar stages: private exclusive steps, preserved candidate on timeout, checked save before chronological cover',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');
  for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);await assert.rejects(db.query("select public.voc_ai_calendar_worker('take')"),/permission denied/);await assert.rejects(db.query('select * from voc_private.ai_calendar_jobs'),/permission denied/);await db.exec('reset role');
  }
  const write=await calendar(db,'take');assert.equal(write.phase,'write');assert.equal(write.taken,true);
  assert.equal((await calendar(db,'take')).taken,false,'duplicate tick cannot run same stage');
  await assert.rejects(calendar(db,'finish',calendarStepData(write)),/AI_INVALID_ACTION/);
  await calendar(db,'advance',{...calendarStepData(write),candidate:body});
  assert.equal((await call(db,0,'list')).items[0].body,null,'unreviewed candidate is not exposed as ready');
  const check=await calendar(db,'take');assert.equal(check.phase,'check');assert.deepEqual(check.candidate,body);
  await assert.rejects(calendar(db,'finish',calendarStepData(write)),/AI_CONTEXT_CHANGED/);
  await calendar(db,'fail',{...calendarStepData(check),error:'AI_PROVIDER_TIMEOUT'});
  const stored=(await db.query('select * from voc_private.ai_calendar_jobs')).rows[0];assert.equal(stored.state,'queued');assert.equal(stored.retry_count,1);assert.deepEqual(stored.candidate,body);
  assert.equal((await calendar(db,'take')).taken,false,'retry delay respected');
  await db.exec("update voc_private.ai_calendar_jobs set retry_at=now()-interval '1 second'");
  const retry=await calendar(db,'take');assert.equal(retry.id,check.id);assert.equal(retry.phase,'check');assert.deepEqual(retry.candidate,body);
  await calendar(db,'finish',calendarStepData(retry));
  const list=await call(db,0,'list');assert.equal(list.config.used,2);assert.deepEqual(list.items[0].body,body);assert.equal(list.items[0].image_attempts,0);assert.equal(list.items[0].image_attempted,false);
  assert.equal(list.items[0].failure_code,'');
  const compact=(await db.query('select context,candidate,state from voc_private.ai_calendar_jobs')).rows[0];assert.deepEqual(compact,{context:{},candidate:null,state:'done'});
  const cover=await calendar(db,'take');assert.equal(cover.item_id,write.item_id,'earlier checked article gets its cover before later text');assert.equal(cover.phase,'cover');
  await calendar(db,'finish',{...calendarStepData(cover),imageError:'no_match'});
  const tomorrow=await calendar(db,'take');assert.notEqual(tomorrow.item_id,write.item_id,'cover retry backoff permits later text');assert.equal(tomorrow.phase,'write');
 }finally{await db.close();}
});

test('Calendar stages: an unapproved checked release publishes on its day before image search with no browser poll',async()=>{
 const db=await setup();try{
  await configure(db,{autoPublish:true,publishHour:0});
  const write=await calendar(db,'take');await calendar(db,'advance',{...calendarStepData(write),candidate:body});
  const check=await calendar(db,'take');const result=await calendar(db,'finish',calendarStepData(check));
  assert.equal(result.postId,'ai-'+write.item_id);
  const info=await call(db,2,'daily_status');assert.equal(info.reason,'published');assert.equal(info.postId,result.postId);
  assert.equal((await call(db,2,'list')).items.find(i=>i.id===write.item_id).text_pending,false,'published articles never request rechecking');
  assert.ok(!JSON.stringify(info).includes('candidate')&&!JSON.stringify(info).includes('lease'));
  assert.equal((await db.query('select voc_private.ai_publish_due() p')).rows[0].p,null);
  const article=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[result.postId];assert.equal(article.bannerImage,'');assert.equal(article.title,body.title);
 }finally{await db.close();}
});

test('Calendar stages: killed check invocation resumes same candidate and bounded retries do not reset provider quota',async()=>{
 const db=await setup();try{
  await configure(db);const write=await calendar(db,'take');await calendar(db,'advance',{...calendarStepData(write),candidate:body});
  let check=await calendar(db,'take');
  for(let n=1;n<=2;n++){
   await db.exec("update voc_private.ai_calendar_jobs set step_until=now()-interval '1 second';update voc_private.ai_config set lease_until=now()-interval '1 second'");
   const again=await calendar(db,'take');assert.equal(again.id,check.id);assert.equal(again.phase,'check');assert.deepEqual(again.candidate,body);assert.equal(again.retry_count,n);check=again;
  }
  await db.exec("update voc_private.ai_calendar_jobs set step_until=now()-interval '1 second';update voc_private.ai_config set lease_until=now()-interval '1 second'");
  assert.equal((await calendar(db,'take')).reason,'retry_exhausted');
  const row=(await db.query('select * from voc_private.ai_items where id=$1',[write.item_id])).rows[0];assert.equal(row.failure_code,'AI_JOB_INTERRUPTED');assert.equal(row.failures,1);
  assert.equal((await call(db,0,'list')).config.used,0);
  await db.exec('update voc_private.ai_config set cooldown_until=null');
  const next=await calendar(db,'take');await calendar(db,'fail',{...calendarStepData(next),error:'AI_PROVIDER_LIMIT'});
  const cfg=(await db.query('select * from voc_private.ai_config')).rows[0];assert.ok(new Date(cfg.cooldown_until)>new Date(Date.now()+60000));
  assert.equal((await db.query("select count(*)::int n from voc_private.ai_calendar_jobs where state in ('queued','running')")).rows[0].n,0,'quota does not hot loop');
 }finally{await db.close();}
});

test('Calendar stages: stale text gets a review, explicit replacement and continuity failure request a rewrite',async()=>{
 const db=await setup();try{
  await configure(db);await calendarCron(db);
  const w=await calendar(db,'take');await calendar(db,'advance',{...calendarStepData(w),candidate:body});await calendar(db,'finish',calendarStepData(await calendar(db,'take')));
  await db.exec("update voc_private.ai_items set status='paused' where id<>'"+w.item_id+"'");
  await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,new}', '{"title":"Изменение архива"}'::jsonb)`);
  await db.exec('update voc_private.ai_config set auto_publish=true');
  const info=await call(db,0,'daily_status');assert.equal(info.reason,'needs_recheck');
  await db.exec('update voc_private.ai_config set auto_publish=false');
  const review=await calendar(db,'take');assert.equal(review.phase,'check');assert.deepEqual(review.candidate,body);
  await calendar(db,'fail',{...calendarStepData(review),error:'AI_CONTINUITY_FAILED',problems:['Неверная дата турнира']});
  const row=(await db.query('select * from voc_private.ai_items where id=$1',[w.item_id])).rows[0];assert.equal(row.rewrite_requested,true);assert.equal(row.status,'stale');
  await db.exec('update voc_private.ai_config set cooldown_until=null');
  const rewrite=await calendar(db,'take');assert.equal(rewrite.phase,'write');
  await calendar(db,'advance',{...calendarStepData(rewrite),candidate:body});await calendar(db,'finish',calendarStepData(await calendar(db,'take')));
  let today=(await call(db,0,'list')).items.find(i=>i.id===w.item_id);assert.equal(today.rewrite_requested,false);
  await call(db,2,'replace',{id:today.id,revision:today.revision,notes:'Новое событие'});
  assert.equal((await calendar(db,'take')).phase,'write','explicit editor replacement never reuses old body');
 }finally{await db.close();}
});

test('Calendar stages: context changes, pause, manual takeover and disabled automation cannot save an old candidate',async()=>{
 for(const scenario of ['archive','pause','takeover','disabled']){
  const db=await setup();try{
   await configure(db,{autoPublish:true,publishHour:0});
   const w=await calendar(db,'take');await calendar(db,'advance',{...calendarStepData(w),candidate:body});
   const check=await calendar(db,'take');
   if(scenario==='archive')await db.exec(`update public.voc_room set state=jsonb_set(state,'{articles,new}', '{"title":"New archive fact"}'::jsonb)`);
   if(scenario==='pause'){const row=(await call(db,0,'list')).items[0];await call(db,0,'pause',{id:row.id,revision:row.revision});}
   if(scenario==='takeover')await db.exec("update voc_private.ai_config set lease=gen_random_uuid(),lease_until=now()+interval '3 minutes'");
   if(scenario==='disabled')await configure(db,{enabled:false,autoPublish:true});
   const result=await calendar(db,'finish',calendarStepData(check));assert.equal(result.reason,'context_changed');
   assert.equal((await call(db,0,'list')).items[0].body,null);assert.equal((await call(db,0,'list')).config.used,0);
   if(scenario==='takeover')assert.ok((await db.query('select lease from voc_private.ai_config')).rows[0].lease,'foreign lease preserved');
  }finally{await db.close();}
 }
});

test('Calendar dispatch: queued stages continue despite their own lease; running stage is never duplicated',async()=>{
 const db=await setup();try{
  await configure(db);await db.exec("create schema net;create table public.calendar_ticks(body jsonb);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language plpgsql as $$begin insert into public.calendar_ticks values(body);return 1;end$$;");
  await db.exec(aiDefinition(fs.readFileSync('cloud/ai-editor.sql','utf8'),'voc_private.ai_dispatch'));
  const w=await calendar(db,'take');await db.exec('select voc_private.ai_dispatch()');assert.equal((await db.query('select count(*)::int n from public.calendar_ticks')).rows[0].n,0);
  await calendar(db,'advance',{...calendarStepData(w),candidate:body});await db.exec('select voc_private.ai_dispatch()');assert.equal((await db.query('select count(*)::int n from public.calendar_ticks')).rows[0].n,1);
  await calendar(db,'take');await db.exec('select voc_private.ai_dispatch()');assert.equal((await db.query('select count(*)::int n from public.calendar_ticks')).rows[0].n,1);
 }finally{await db.close();}
});

test('Calendar Edge + SQL: autonomous ticks write once, retry the saved check, publish without searching for a cover',async()=>{
 const db=await setup();try{
  await configure(db,{autoPublish:true,publishHour:0});
  const {createHandler}=await handlerModule();let writes=0,checks=0;const promises=[];
  const network=async(url,opts={})=>{
   const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).endsWith('/voc_ai_worker'))return Response.json(await worker(db,data.p_action,data.p_data));
   if(String(url).endsWith('/voc_ai_calendar_worker'))return Response.json(await calendar(db,data.p_action,data.p_data));
   if(String(url).startsWith('https://generativelanguage.googleapis.com/')){
    const check=data.systemInstruction.parts[0].text.includes('независимый проверяющий');
    if(check){checks++;if(checks===1)throw Object.assign(Error('timeout'),{name:'TimeoutError'});}else writes++;
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(check?{consistent:true,problems:[]}:body)}]}}]});
   }
   throw Error('Unexpected network access '+url);
  };
  const handler=createHandler(settings,{network}),token=(await db.query('select scheduler_token from voc_private.ai_config')).rows[0].scheduler_token;
  async function tick(){const response=await handler(post({action:'tick',token}),{waitUntil:p=>promises.push(p)});assert.equal(response.status,202);await Promise.all(promises.splice(0));}
  await tick();assert.equal(writes,1);assert.equal(checks,0);
  await tick();assert.equal(checks,1);assert.equal((await db.query('select phase,state from voc_private.ai_calendar_jobs')).rows[0].state,'queued');
  await db.exec("update voc_private.ai_calendar_jobs set retry_at=now()-interval '1 second'");
  await tick();assert.equal(writes,1,'does not regenerate text after review timeout');assert.equal(checks,2);
  const info=await call(db,0,'daily_status');assert.equal(info.reason,'published');assert.ok(info.postId);
 }finally{await db.close();}
});

test('Calendar upgrade: exact staged SQL, repeatable safe install, old plans/config preserved and private heartbeat',async()=>{
 const db=await setup();try{
  await configure(db,{autoPublish:true});await call(db,0,'seed');await calendarCron(db);
  await db.exec(`create function cron.schedule(n text,s text,c text) returns bigint language plpgsql as $$begin insert into cron.job(jobname,schedule,command) values(n,s,c) on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command,active=true;return 1;end$$;`);
  const upgrade=fs.readFileSync('cloud/ai-calendar-upgrade.sql','utf8'),source=fs.readFileSync('cloud/ai-editor.sql','utf8');
  assert.ok(upgrade.includes(fs.readFileSync('cloud/ai-calendar.sql','utf8')));
  for(const name of ['voc_private.ai_failure_ready','voc_private.ai_text_needed','public.voc_ai_worker','public.voc_ai','voc_private.ai_dispatch'])assert.equal(aiDefinition(upgrade,name),aiDefinition(source,name));
  const before=(await db.query('select to_jsonb(c) c from voc_private.ai_config c')).rows,items=(await db.query('select to_jsonb(i) i from voc_private.ai_items i order by target_date')).rows;
  await db.exec(upgrade);await db.exec(upgrade);
  assert.deepEqual((await db.query('select to_jsonb(c) c from voc_private.ai_config c')).rows,before);assert.deepEqual((await db.query('select to_jsonb(i) i from voc_private.ai_items i order by target_date')).rows,items);
  assert.equal((await db.query('select count(*)::int n from cron.job')).rows[0].n,2);
  await worker(db,'tick_auth',{token:'invalid'});assert.equal((await db.query('select calendar_tick_at from voc_private.ai_config')).rows[0].calendar_tick_at,null);
  const token=(await db.query('select scheduler_token from voc_private.ai_config')).rows[0].scheduler_token;
  assert.equal((await worker(db,'tick_auth',{token})).calendarVersion,1);assert.ok((await call(db,0,'daily_status')).lastTickAt);
  await calendar(db,'take');await assert.rejects(db.exec(upgrade),/AI_BUSY/);await db.exec('rollback');
 }finally{await db.close();}
});

test('Calendar today UI: published status wins over historical timeout and automatic status refresh preserves typed settings',async()=>{
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;const intervals=[];let dailyCalls=0;
 const info={version:1,date:'2026-12-04',publishHour:7,timezone:'Europe/Moscow',reason:'published',ready:false,late:true,postId:'ai-post',retryAt:'2999-12-05T04:00:00Z',lastTickAt:'2000-01-01T00:00:00Z',code:'AI_PROVIDER_TIMEOUT'};
 Object.defineProperty(w.document,'hidden',{value:false});
 w.setInterval=fn=>{intervals.push(fn);return intervals.length;};
 w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};w.AbortSignal=AbortSignal;w.HTMLElement.prototype.scrollIntoView=function(){};
 w.VocCloudSync=(_c,h)=>({accessToken:async()=> 'owner-token',start:async()=>h.user({key:ids[0],username:'Owner',accessRole:'owner'}),sync:async()=>{}});
 w.fetch=async(url,opts)=>{
  const data=JSON.parse(opts.body);
  if(data.action==='status')return Response.json({configured:true,calendarVersion:1});
  if(data.p_action==='daily_status'){dailyCalls++;return Response.json({...info,reason:'stage_retry',postId:null,phase:'check',retryAt:'2026-12-05T04:00:00Z',code:'AI_PROVIDER_TIMEOUT'});}
  if(data.p_action==='list')return Response.json({dailyPublication:info,items:[],media:[],today:'2026-12-04',config:{enabled:true,autoPublish:true,canon:'Правила',timezone:'Europe/Moscow',publishHour:7,schedulerReady:true,lastError:'AI_PROVIDER_TIMEOUT'}});
  throw Error('Unexpected '+url);
 };
 try{
  w.eval(fs.readFileSync('ai-page.js','utf8'));for(let n=0;n<8;n++)await new Promise(setImmediate);
  const d=w.document;assert.match(d.getElementById('aiTodayStatus').textContent,/Опубликован/);assert.ok(!d.getElementById('aiTodayStatus').textContent.includes('Модель'));assert.equal(d.getElementById('aiTodayLink').hidden,false);
  assert.doesNotMatch(d.getElementById('aiTodayDetails').textContent,/Следующая попытка|Более 5 минут|Назначенный час|Последняя ошибка/);
  const form=d.getElementById('aiSettingsForm');form.elements.canon.value='Несохранённая правка';form.elements.publishHour.value='8';
  intervals.at(-1)();for(let n=0;n<8;n++)await new Promise(setImmediate);
  assert.equal(dailyCalls,1);assert.match(d.getElementById('aiTodayStatus').textContent,/повтор этапа.*проверка хронологии/);assert.equal(d.getElementById('aiTodayLink').hidden,true);
  assert.equal(form.elements.canon.value,'Несохранённая правка');assert.equal(form.elements.publishHour.value,'8');
 }finally{w.close();}
});

async function draft(db,index,action,data={}){
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[index===null?'':ids[index]]);await db.exec('set role '+(index===null?'anon':'authenticated'));
 try{return (await db.query('select public.voc_ai_draft($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}
}
const privatePhoto='data:image/jpeg;base64,YQ==';
test('Editorial AI drafts: private photos/format/section, safe publication in ordinary article shape, no image content sent to models',async()=>{
 const db=await setup();try{
  const item=await call(db,2,'new');
  const formatted={...body,paragraphs:['Выделенный текст <script>alert(1)</script>']};
  const presentation={sectionId:'army',priority:'important',bannerImage:privatePhoto,inlineImages:[{url:privatePhoto,caption:'Командование <img onerror=bad>',layout:'side',width:55}],richParagraphs:[[{text:'Выделенный',bold:true,tone:'gold'},{text:' текст <script>alert(1)</script>',italic:true}]]};
  await draft(db,2,'save',{id:item.id,revision:item.revision,notes:'Материал редактора',body:formatted,presentation});
  const full=await draft(db,2,'get',{id:item.id});assert.deepEqual(full.presentation,presentation);
  const list=await call(db,2,'list');assert.equal(list.config.draftEditorVersion,1);assert.ok(!JSON.stringify(list).includes(privatePhoto),'large photos are fetched only for selected draft');
  const job=await worker(db,'claim',{actor:ids[2],id:item.id});assert.ok(!JSON.stringify(job).includes(privatePhoto),'model context never contains editorial photos');
  await worker(db,'fail',{lease:job.lease,error:'AI_PROVIDER_FAILED'});
  const pub=await call(db,2,'publish',{id:full.id,revision:full.revision});
  const article=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[pub.result];
  assert.equal(article.sectionId,'army');assert.equal(article.newsPriority,'important');assert.equal(article.bannerImage,privatePhoto);assert.equal(article.inlineImages[0].layout,'side');assert.equal(article.inlineImages[0].width,55);
  assert.match(article.paragraphs[0],/<span class="hl-gold"><strong>Выделенный<\/strong><\/span>/);assert.ok(!article.paragraphs[0].includes('<script>'));assert.ok(article.paragraphs[0].includes('&lt;script&gt;'));
  await assert.rejects(draft(db,2,'delete',{id:item.id,revision:full.revision}),/AI_ALREADY_PUBLISHED/);
 }finally{await db.close();}
});

test('Editorial AI drafts: ACL, CAS and hostile presentation fail closed without changing the draft',async()=>{
 const db=await setup();try{
  const item=await call(db,0,'new');
  for(const index of [null,3,4])await assert.rejects(draft(db,index,'get',{id:item.id}),/permission denied|EDITOR_REQUIRED/);
  await assert.rejects(draft(db,2,'delete',{id:item.id,revision:item.revision}),/AI_DRAFT_NOT_FOUND/);
  for(const presentation of [{sectionId:'main'},{sectionId:'missing'},{bannerImage:'javascript:alert(1)'},{bannerImage:'data:image/svg+xml;base64,YQ=='},{inlineImages:[{url:privatePhoto,layout:'evil',width:55}]},{richParagraphs:[[{text:'Не совпадает'}]]},{richParagraphs:[[{text:body.paragraphs[0],bold:'false'}]]}]){
   await assert.rejects(draft(db,0,'save',{id:item.id,revision:item.revision,body,presentation}),/AI_INVALID_PRESENTATION/);
  }
  assert.equal((await draft(db,0,'get',{id:item.id})).body,null);
  await draft(db,0,'save',{id:item.id,revision:item.revision,body,presentation:{sectionId:'politics'}});
  await assert.rejects(draft(db,0,'save',{id:item.id,revision:item.revision,body,presentation:{}}),/AI_REVISION_CONFLICT/);
 }finally{await db.close();}
});

test('Editorial AI drafts: deletion is idempotent, cancels jobs, never recreates calendar dates or alters published posts/quota',async()=>{
 const db=await setup();try{
  await configure(db);const work=await calendar(db,'take');
  const before=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  const row=(await call(db,0,'list')).items.find(i=>i.id===work.item_id);
  await draft(db,2,'delete',{id:row.id,revision:row.revision});await draft(db,2,'delete',{id:row.id,revision:row.revision});
  assert.ok(!(await call(db,0,'list')).items.some(i=>i.id===row.id));
  await call(db,0,'seed');assert.equal((await db.query('select count(*)::int n from voc_private.ai_items where target_date=$1',[row.target_date])).rows[0].n,1);
  assert.equal((await db.query('select status from voc_private.ai_items where id=$1',[row.id])).rows[0].status,'paused');
  const tombstone=(await db.query('select revision from voc_private.ai_items where id=$1',[row.id])).rows[0];
  await assert.rejects(call(db,2,'save',{id:row.id,revision:tombstone.revision,body}),/AI_DRAFT_NOT_FOUND/);
  await assert.rejects(worker(db,'claim',{actor:ids[2],id:row.id}),/AI_DRAFT_NOT_READY/);
  assert.equal((await db.query('select state from voc_private.ai_calendar_jobs where id=$1',[work.id])).rows[0].state,'failed');
  await assert.rejects(calendar(db,'advance',{...calendarStepData(work),candidate:body}),/AI_CONTEXT_CHANGED/);
  assert.deepEqual((await db.query('select state from public.voc_room where id=1')).rows[0].state,before);assert.equal((await call(db,0,'list')).config.used,0);
  const mine=await call(db,2,'new');await draft(db,2,'delete',{id:mine.id,revision:mine.revision});await assert.rejects(draft(db,2,'get',{id:mine.id}),/AI_DRAFT_NOT_FOUND/);
 }finally{await db.close();}
});

test('Editorial AI drafts: presentation-only changes retain chronology verification; regenerated text cannot inherit obsolete formatting',async()=>{
 const db=await setup();try{
  await configure(db);const job=await worker(db,'claim');await worker(db,'complete',complete(job,{newsContext:job.newsContext}));
  let row=await draft(db,0,'get',{id:job.item.id});const verified=row.verified_news;
  await draft(db,0,'save',{id:row.id,revision:row.revision,notes:row.notes,body:row.body,presentation:{sectionId:'army',bannerImage:privatePhoto}});
  row=await draft(db,0,'get',{id:row.id});assert.equal(row.verified_news,verified);assert.equal(row.status,'draft');
  assert.deepEqual((await db.query('select voc_private.ai_draft_paragraphs($1::jsonb,$2::jsonb) p',[JSON.stringify({...body,paragraphs:['Новый текст']}),JSON.stringify({richParagraphs:[[{text:'Старый текст',bold:true}]]})])).rows[0].p,['Новый текст']);
 }finally{await db.close();}
});

test('Editorial AI draft upgrade: complete functions, no cron/settings/quota reset, repeatable and private worker snapshot',async()=>{
 const db=await setup();try{
  const item=await call(db,2,'new');const snapshot=async()=>JSON.stringify({items:(await db.query('select * from voc_private.ai_items order by id')).rows,cfg:(await db.query('select * from voc_private.ai_config')).rows,room:(await db.query('select * from public.voc_room')).rows});
  const before=await snapshot(),sql=fs.readFileSync('cloud/ai-drafts-upgrade.sql','utf8'),source=fs.readFileSync('cloud/ai-editor.sql','utf8');
  for(const name of ['voc_private.ai_publish','public.voc_ai','public.voc_ai_worker'])assert.equal(aiDefinition(sql,name),aiDefinition(source,name));
  await db.exec(sql);await db.exec(sql);assert.equal(await snapshot(),before);
  assert.ok(!/cron\.(schedule|unschedule)|daily_limit\s*=|scheduler_token\s*=/i.test(sql.replace(/create or replace function[\s\S]*?\$\$;/g,'')));assert.ok(sql.includes(fs.readFileSync('cloud/ai-drafts.sql','utf8')));
  assert.equal((await draft(db,2,'version')).version,1);
 }finally{await db.close();}
});

test('Editorial AI drafts: large real-size photo plus changed topic text never hits the 40 KB ordinary text RPC limit',async()=>{
 const db=await setup();try{
  const item=await topicCall(db,2,{topic:'Открытие медицинской станции на Корусанте'});
  const photo='data:image/jpeg;base64,'+'YWFh'.repeat(22000);
  const presentation={sectionId:'holonet',priority:'normal',bannerImage:photo,richParagraphs:body.paragraphs.map(text=>[{text}])};
  const data={id:item.id,revision:item.revision,notes:item.notes,body,presentation};
  assert.ok(Buffer.byteLength(JSON.stringify(data))>40000);
  await assert.rejects(call(db,2,'save',data),/AI_INPUT_TOO_LARGE/);
  await draft(db,2,'save',data);
  const saved=await draft(db,2,'get',{id:item.id});assert.equal(saved.presentation.bannerImage,photo);assert.deepEqual(saved.body,body);
  const pub=await call(db,2,'publish',{id:item.id,revision:saved.revision});
  const article=(await db.query('select state from public.voc_room where id=1')).rows[0].state.articles[pub.result];assert.equal(article.bannerImage,photo);assert.equal(article.title,body.title);assert.equal(article.sectionId,'holonet');
 }finally{await db.close();}
});

test('AI formatting upgrade v2: save/publish all colors, sizes and custom poll, strict input, privacy and no reset on repeat',async()=>{
 const db=await setup();try{
  const sql=fs.readFileSync('cloud/ai-formatting-upgrade.sql','utf8');
  const initialSnapshot=JSON.stringify({cfg:(await db.query('select * from voc_private.ai_config')).rows,room:(await db.query('select * from public.voc_room')).rows});
  await db.exec(sql);await db.exec(sql);
  assert.equal(JSON.stringify({cfg:(await db.query('select * from voc_private.ai_config')).rows,room:(await db.query('select * from public.voc_room')).rows}),initialSnapshot);
  assert.equal((await draft(db,2,'version')).version,2);await assert.rejects(draft(db,4,'version'),/EDITOR_REQUIRED/);
  await db.exec('set role authenticated');await assert.rejects(db.exec("select voc_private.ai_publish_before_formatting(null)"),/permission denied/);await assert.rejects(db.exec("select public.voc_ai_draft_before_formatting('version')"),/permission denied/);await db.exec('reset role');
  const tones=['prefix','gold','green','red','cyan','orange','purple','pink','white','silver','lime','teal','default'],sizes=['xs','sm','base','lg','xl','2xl'];
  for(const mode of ['assistant','topic']){
   const item=mode==='topic'?await topicCall(db,2,{topic:'Новый матч на Чандриле'}):await call(db,2,'new');
   const text=tones.map((t,i)=>'Текст '+i+' <script>').join(' '),b={...body,paragraphs:[text]};
   const segments=tones.map((tone,i)=>({text:'Текст '+i+' <script>'+(i===tones.length-1?'':' '),tone,size:sizes[i%sizes.length],bold:true,italic:true}));
   const poll={enabled:true,question:'Какой вариант?',options:[{id:'left',label:'Первый'},{id:'right',label:'Второй'},{id:'option-3',label:'Третий <img>'}]},presentation={sectionId:'army',richParagraphs:[segments],poll};
   await draft(db,2,'save',{id:item.id,revision:item.revision,body:b,presentation});
   const saved=await draft(db,2,'get',{id:item.id});assert.deepEqual(saved.presentation,presentation);
   const published=await call(db,2,'publish',{id:item.id,revision:saved.revision}),pid=published.result;
   let article=(await db.query('select state from public.voc_room')).rows[0].state.articles[pid];
   for(const size of sizes)assert.ok(article.paragraphs[0].includes('class="text-'+size+'"'));for(const tone of tones)assert.ok(article.paragraphs[0].includes('class="hl-'+tone+'"'));
   assert.ok(article.paragraphs[0].includes('&lt;script&gt;'));assert.ok(!article.paragraphs[0].includes('<script>'));assert.deepEqual(article.issuePoll.options,poll.options);assert.equal(article.issuePoll.question,poll.question);assert.equal(article.issuePoll.id,'poll-'+pid);
   await db.query("update public.voc_room set state=jsonb_set(state,array['articles',$1,'issuePoll','question'],'\"Редактор исправил после публикации\"')",[pid]);
   await db.query('select voc_private.ai_publish($1)',[item.id]);article=(await db.query('select state from public.voc_room')).rows[0].state.articles[pid];assert.equal(article.issuePoll.question,'Редактор исправил после публикации');
  }
  const item=await call(db,2,'new');
  for(const presentation of [{poll:null},{poll:{enabled:'yes'}},{poll:{enabled:true,question:'?',options:[{id:'a',label:'Один'}]}},{poll:{enabled:true,question:'?',options:[{id:'a',label:'ДА'},{id:'b',label:'да'}]}},{poll:{enabled:true,question:'?',options:[{id:'a',label:'Да'},{id:'a',label:'Нет'}]}},{richParagraphs:[[{text:body.paragraphs[0],size:'999px'}]]},{richParagraphs:[[{text:body.paragraphs[0],tone:'evil" onclick="bad'}]]}])await assert.rejects(draft(db,2,'save',{id:item.id,revision:item.revision,body,presentation}),/AI_INVALID_PRESENTATION/);
  await draft(db,2,'save',{id:item.id,revision:item.revision,body,presentation:{poll:{enabled:false}}});const saved=await draft(db,2,'get',{id:item.id});const pub=await call(db,2,'publish',{id:item.id,revision:saved.revision});const noPoll=(await db.query('select state from public.voc_room')).rows[0].state.articles[pub.result];assert.equal(noPoll.pollDisabled,true);assert.equal(noPoll.issuePoll,null);
 }finally{await db.close();}
});

test('AI Edge: catalogue search pagination is bounded and rejects invalid offsets',async()=>{
 const {createHandler}=await handlerModule();const mock=transport();
 const handler=createHandler({...settings,imageSource:'starwars',imageProvider:'databank'},mock);
 let offset=0;const all=[];
 do {const page=await (await handler(post({action:'search',query:'Корусант',offset}))).json();assert.ok(page.images.length>0&&page.images.length<=4);all.push(...page.images);if(page.nextOffset!==null)assert.equal(page.nextOffset,offset+4);offset=page.nextOffset;}while(offset!==null);
 assert.equal(all.length,38);assert.equal(new Set(all.map(x=>x.url)).size,38);
 for(const offset of [-1,1.5,'4',10001,null]){
  const response=await handler(post({action:'search',query:'Корусант',offset}));
  assert.equal(response.status,400);assert.equal((await response.json()).code,'AI_INVALID_REQUEST');
 }
});

test('AI page: load more preserves query, appends results and ends at last page',async()=>{
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;
 const calls=[];w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};
 w.fetch=async(url,opts)=>{const data=JSON.parse(opts.body);if(String(url).includes('/functions/')){
  if(data.action==='status')return Response.json({configured:true,images:'starwars-databank-variety-v4'});
  calls.push(data);return Response.json({images:[{title:'Кадр '+data.offset,url:'https://site.test/'+data.offset,source:'https://www.starwars.com/databank/coruscant',credit:'Источник',license:'Проверить'}],nextOffset:data.offset===0?4:null});
 }return Response.json({items:[],today:'2026-12-04',media:[],config:{}});};
 w.VocCloudSync=(_config,h)=>({accessToken:async()=> 'user-token-valid',start:async()=>h.user({key:ids[0],username:'Owner',accessRole:'owner'}),sync:async()=>{}});
 w.AbortSignal=AbortSignal;w.HTMLElement.prototype.scrollIntoView=function(){};
 const settle=async()=>{for(let i=0;i<5;i++)await new Promise(setImmediate);};
 try{
  w.eval(fs.readFileSync('ai-page.js','utf8'));await settle();const d=w.document;
  d.getElementById('aiImageQuery').value='Корусант';d.getElementById('aiImageSearch').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await settle();
  assert.equal(d.querySelectorAll('#aiImageResults article').length,1);assert.equal(d.getElementById('aiImageMore').hidden,false);
  d.getElementById('aiImageQuery').value='Набу';d.getElementById('aiImageMore').click();await settle();
  assert.equal(d.querySelectorAll('#aiImageResults article').length,2);assert.equal(d.getElementById('aiImageMore').hidden,true);
  assert.deepEqual(calls.map(({query,offset})=>({query,offset})),[{query:'Корусант',offset:0},{query:'Корусант',offset:4}]);
 }finally{w.close();}
});

test('AI quota after previous failures waits for cooldown, resumes without clearing history, and still enforces continuity',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');const item=(await call(db,0,'list')).items[0];
  await db.query("update voc_private.ai_items set body=$1::jsonb,status='stale',failures=4,failure_code='AI_PROVIDER_LIMIT',rewrite_requested=true where id=$2",[JSON.stringify(body),item.id]);
  await db.exec("update voc_private.ai_config set cooldown_until=now()+interval '1 hour',last_error='AI_PROVIDER_LIMIT'");
  assert.equal((await worker(db,'claim',{calendarProtocol:1})).reason,'cooldown');
  await db.exec("update voc_private.ai_config set cooldown_until=now()-interval '1 second'");
  const job=await worker(db,'claim',{calendarProtocol:1});assert.equal(job.item.id,item.id);
  assert.equal(job.item.rewrite_requested,true);
  await worker(db,'fail',{id:job.item.id,lease:job.lease,revision:job.item.revision,error:'AI_PROVIDER_LIMIT'});
  let state=(await db.query('select failures,body,rewrite_requested from voc_private.ai_items where id=$1',[item.id])).rows[0];
  assert.equal(state.failures,4);assert.deepEqual(state.body,body);assert.equal(state.rewrite_requested,true);
  assert.equal((await worker(db,'claim',{calendarProtocol:1})).reason,'cooldown');
  await db.exec("update voc_private.ai_config set cooldown_until=now()-interval '1 second'");
  const retry=await worker(db,'claim',{calendarProtocol:1});assert.equal(retry.item.id,item.id);
  await worker(db,'fail',{id:retry.item.id,lease:retry.lease,revision:retry.item.revision,error:'AI_CONTINUITY_FAILED',problems:['Проверить хронологию']});
  await db.exec('update voc_private.ai_config set cooldown_until=null');
  assert.equal((await worker(db,'claim',{calendarProtocol:1})).reason,'needs_attention');
 }finally{await db.close();}
});

test('AI quota retry SQL is a repeatable targeted function replacement and preserves queue state',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');const item=(await call(db,0,'list')).items[0];
  await db.query("update voc_private.ai_items set failures=4,failure_code='AI_PROVIDER_LIMIT',rewrite_requested=true where id=$1",[item.id]);
  await db.exec("update voc_private.ai_config set last_error='AI_PROVIDER_LIMIT',cooldown_until=now()+interval '1 hour'");
  const before=(await db.query("select (select to_jsonb(i) from voc_private.ai_items i where id=$1) as item,(select to_jsonb(c) from voc_private.ai_config c where id=1) as config",[item.id])).rows[0];
  const sql=fs.readFileSync('cloud/ai-quota-retry.sql','utf8');await db.exec(sql);await db.exec(sql);
  const after=(await db.query("select (select to_jsonb(i) from voc_private.ai_items i where id=$1) as item,(select to_jsonb(c) from voc_private.ai_config c where id=1) as config",[item.id])).rows[0];
  assert.deepEqual(after,before);
  assert.equal((await db.query('select voc_private.ai_failure_ready(i) as ready from voc_private.ai_items i where id=$1',[item.id])).rows[0].ready,true);
 }finally{await db.close();}
});

test('AI catalogue: every available image is shown lazily without search or storage, preparation is explicit and verifies exact upstream',async()=>{
 const dom=new JSDOM(fs.readFileSync('ai.html','utf8'),{url:'https://site.test/ai.html',runScripts:'outside-only'}),w=dom.window;
 const catalogue=JSON.parse(fs.readFileSync('supabase/functions/ai-editor/databank-catalog.json','utf8'));
 const target=catalogue.find(r=>r.slug==='naboo-cruiser-room-concept');const calls=[];
 w.VocAccess=require('../vendor/access-model');w.VOC_SYNC_CONFIG={supabase:{url:'https://project.supabase.co',publishableKey:'public'}};
 w.fetch=async(url,opts)=>{
  if(String(url).includes('databank-catalog.json')){calls.push({action:'catalogue'});return Response.json(catalogue);}
  const data=JSON.parse(opts.body);if(String(url).includes('/functions/')){
   if(data.action==='status')return Response.json({configured:true,images:'starwars-databank-variety-v4'});
   calls.push(data);return Response.json({images:[{title:target.title,source:target.source,upstreamUrl:target.image+'&width=1280',url:'https://project.supabase.co/storage/v1/object/public/voc-ai-covers/test.jpg',credit:'Автор на странице',license:'Несвободное изображение; разрешение не подтверждено',tags:target.terms}],nextOffset:null});
  }return Response.json({items:[],today:'2026-12-04',media:[],config:{}});
 };
 w.VocCloudSync=(_config,h)=>({accessToken:async()=> 'user-token-valid',start:async()=>h.user({key:ids[0],username:'Owner',accessRole:'owner'}),sync:async()=>{}});
 w.AbortSignal=AbortSignal;w.HTMLElement.prototype.scrollIntoView=function(){};
 const settle=async()=>{for(let i=0;i<10;i++)await new Promise(setImmediate);};
 try{
  w.eval(fs.readFileSync('ai-page.js','utf8'));await settle();const d=w.document;
  d.querySelector('[data-tab="media"]').click();await settle();
  const cards=[...d.querySelectorAll('#aiCatalog article')];assert.equal(cards.length,catalogue.filter(r=>!r.legacyOnly).length);
  assert.equal(calls.filter(x=>x.action==='search').length,0,'browsing does not search, download into Storage, or approve');
  assert.ok(cards.every(c=>c.querySelector('img').loading==='lazy'&&new URL(c.querySelector('img').src).searchParams.get('width')==='320'));
  assert.ok(!cards.some(c=>catalogue.filter(r=>r.legacyOnly).some(r=>c.querySelector('strong').textContent===r.title)));
  const chosen=cards.find(c=>c.querySelector('strong').textContent===target.title);assert.equal(chosen.querySelector('a').href,target.source);
  chosen.querySelector('button').click();await settle();assert.equal(calls.filter(x=>x.action==='search').length,1);
  assert.equal(calls.find(x=>x.action==='search').query,'Каюта');
  const form=d.getElementById('aiMediaForm');assert.equal(form.elements.title.value,target.title);assert.equal(form.elements.rights.checked,false);
  assert.equal(form.elements.url.value,'https://project.supabase.co/storage/v1/object/public/voc-ai-covers/test.jpg');
 }finally{w.close();}
});

test('AI catalogue: each direct card lookup finds its exact reviewed entry within the installed endpoint page',async()=>{
 const {DATABANK_CATALOG,searchDatabank}=await import('../supabase/functions/ai-editor/databank-images.mjs');
 for(const row of DATABANK_CATALOG.filter(r=>!r.legacyOnly)){
  const query=row.place?row.title:row.title.split(/\s+/)[0];
  assert.ok(query.length>=2&&query.length<=100);
  assert.ok(searchDatabank(query).slice(0,4).some(image=>image.url===row.image+'&width=1280'&&image.title===row.title&&image.source===row.source),row.slug);
 }
});

test('Calendar continuity checks the replacement candidate, not an obsolete draft or a newly selected topic',async()=>{
 const {createHandler}=await handlerModule();
 const old={...body,title:'Старая гидропоника',topicId:'hydroponics',planet:'Кореллия'};
 const candidate={...body,title:'Мастерская переработки',planet:'Кореллия'};
 const job={item:{id:ids[2],kind:'rp',revision:1,status:'stale',body:old,problems:['Старая тема гидропоники'],failures:2},lease:ids[0],date:'2026-12-27',today:'2026-12-24',canon:'Нельзя противоречить канону',notes:'Не менять местные правила',archive:[{title:'Архивный факт'}],plan:[{date:'2026-12-26',body:{title:'Соседний факт'}}],contextRevision:1,roomRevision:1};
 let checked,completed=false,model=0,rejectConflict=false,failed=false;
 const network=async(url,opts={})=>{
  const data=opts.body?JSON.parse(opts.body):{};
  if(String(url).endsWith('/auth/v1/user'))return Response.json({id:ids[2]});
  if(String(url).endsWith('/voc_access_me'))return Response.json({accessRole:'editor'});
  if(String(url).endsWith('/voc_ai_worker')){if(data.p_action==='claim')return Response.json(job);if(data.p_action==='complete')completed=true;if(data.p_action==='fail'&&data.p_data.error==='AI_CONTINUITY_FAILED')failed=true;return Response.json({ok:true});}
  if(String(url).startsWith('https://generativelanguage.googleapis.com/')){
   const input=JSON.parse(data.contents[0].parts[0].text);model++;
   if(model===2)checked=input;
   return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(model===1?candidate:rejectConflict?{consistent:false,problems:['Противоречие факту из архива']}:{consistent:true,problems:[]})}]}}]});
  }
  if(String(url).startsWith('https://commons.wikimedia.org/'))return Response.json({query:{pages:{}}});
  throw Error('Unexpected host '+url);
 };
 const response=await createHandler(settings,{network})(post({action:'generate',id:ids[2]}));assert.equal(response.status,200);assert.equal(completed,true);
 assert.equal(checked.candidate.title,candidate.title);assert.equal(checked.item.kind,'rp');assert.equal(checked.item.body,undefined);
 assert.equal(checked.topic,undefined);assert.equal(checked.topicBank,undefined);assert.equal(checked.previousProblems,undefined);
 assert.deepEqual(checked.archive,job.archive);assert.deepEqual(checked.plan,job.plan);assert.equal(checked.canon,job.canon);assert.equal(checked.notes,job.notes);assert.equal(checked.date,job.date);
 model=0;completed=false;rejectConflict=true;
 const conflict=await createHandler(settings,{network})(post({action:'generate',id:ids[2]}));assert.equal((await conflict.json()).code,'AI_CONTINUITY_FAILED');assert.equal(completed,false);assert.equal(failed,true,'actual contradictions still block publication');
});


test('Read-only calendar and cover diagnostic returns status without changing data',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');
  const before=await db.query('select count(*)::int n,coalesce(sum(revision),0)::int revisions from voc_private.ai_items');
  const result=await db.query(fs.readFileSync('docs/ai-calendar-photo-diagnostic.sql','utf8'));
  assert.ok(result.rows[0].diagnostic.config);assert.ok(Array.isArray(result.rows[0].diagnostic.items));assert.ok(result.rows[0].diagnostic.cover_cache);
  assert.deepEqual(await db.query('select count(*)::int n,coalesce(sum(revision),0)::int revisions from voc_private.ai_items'),before);
  assert.ok(!JSON.stringify(result.rows[0]).includes('scheduler_token'));
 }finally{await db.close();}
});

test('One exact continuity retry preserves every item and expires on change or another failure',async()=>{
 const db=await setup();try{
  await configure(db);await calendarCron(db);
  const now=(await db.query("select to_char((now() at time zone 'Europe/Moscow')::date,'YYYY-MM-DD') today")).rows[0].today;
  // This migration intentionally refuses execution after the affected date.
  if(String(now).slice(0,10)>'2026-12-27')return;
  const problem=['Подмена: hydroponics и recycling'];
  const item=(await db.query("insert into voc_private.ai_items(kind,target_date,status,body,failures,failure_code,problems) values('rp','2026-12-27','stale',$1::jsonb,3,'AI_CONTINUITY_FAILED',$2::jsonb) returning *",[JSON.stringify(body),JSON.stringify(problem)])).rows[0];
  const other=(await db.query("insert into voc_private.ai_items(kind,target_date,status,body,failures,failure_code,problems) values('rp','2026-12-26','stale',$1::jsonb,3,'AI_CONTINUITY_FAILED',$2::jsonb) returning id",[JSON.stringify(body),JSON.stringify(problem)])).rows[0];
  const sql=fs.readFileSync('docs/ai-continuity-retry-27.sql','utf8');
  assert.equal((await db.query('select voc_private.ai_failure_ready(i) ready from voc_private.ai_items i where id=$1',[item.id])).rows[0].ready,false);
  await db.exec(sql);
  assert.deepEqual((await db.query('select * from voc_private.ai_items where id=$1',[item.id])).rows[0],item);
  assert.equal((await db.query('select voc_private.ai_failure_ready(i) ready from voc_private.ai_items i where id=$1',[item.id])).rows[0].ready,true);
  assert.equal((await db.query('select voc_private.ai_failure_ready(i) ready from voc_private.ai_items i where id=$1',[other.id])).rows[0].ready,false);
  await db.query('update voc_private.ai_items set revision=revision+1 where id=$1',[item.id]);
  assert.equal((await db.query('select voc_private.ai_failure_ready(i) ready from voc_private.ai_items i where id=$1',[item.id])).rows[0].ready,false);
  await db.query('update voc_private.ai_items set revision=revision-1,failures=4 where id=$1',[item.id]);
  assert.equal((await db.query('select voc_private.ai_failure_ready(i) ready from voc_private.ai_items i where id=$1',[item.id])).rows[0].ready,false);
  await assert.rejects(db.exec(sql),/AI_RETRY_VERSION_MISMATCH/);
 }finally{await db.close();}
});

test('Calendar cover attempts belong to a story: replacement retries, same story preserves cap and backoff',async()=>{
 for(const scenario of ['changed','same','cover-only']){
  const db=await setup();try{
   await configure(db);await call(db,2,'seed');const list=await call(db,0,'list');const original={...body,planet:'Набу',title:'Прежний сюжет'};
   const next=scenario==='changed'?{...body,planet:'Корусант',title:'Новый сюжет'}:scenario==='cover-only'?{...original,imageId:ids[0]}:original;
   const id=list.items[2].id;
   await db.query("update voc_private.ai_items set body=$2::jsonb,status='stale',image_attempted=true,image_attempts=4,image_error='no_match',image_retry_at=now()+interval '1 hour' where id=$1",[id,JSON.stringify(original)]);
   const before=(await db.query('select * from voc_private.ai_items where id=$1',[id])).rows[0];
   const job=await worker(db,'claim',{actor:ids[2],id});await worker(db,'complete',complete(job,{actor:ids[2],body:next,imageDeferred:true,newsContext:job.newsContext}));
   const after=(await db.query('select * from voc_private.ai_items where id=$1',[id])).rows[0];
   assert.deepEqual(after.body,next);
   if(scenario==='changed'){assert.equal(after.image_attempts,0);assert.equal(after.image_attempted,false);assert.equal(after.image_error,'');assert.equal(after.image_retry_at,null);}
   else {assert.equal(after.image_attempts,4);assert.equal(after.image_attempted,true);assert.equal(after.image_error,'no_match');assert.deepEqual(after.image_retry_at,before.image_retry_at);}
  }finally{await db.close();}
 }
});

test('Photo-story migration rearms all exhausted no-match future stories once, preserves text and excludes unsafe cases',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');const list=await call(db,0,'list');
  await db.exec(fs.readFileSync('tests/fixtures/ai-worker-before-photo-story.sql','utf8'));
  const modes=['draft','stale','published','paused','storage','selected','continuity'];
  for(let n=0;n<modes.length;n++){
   const mode=modes[n],b=mode==='selected'?{...body,imageId:ids[0]}:body;
   await db.query("update voc_private.ai_items set body=$2::jsonb,status=$3,image_attempted=true,image_attempts=4,image_error=$4,failures=$5,failure_code=$6 where id=$1",[list.items[n].id,JSON.stringify(b),['stale','published','paused'].includes(mode)?mode:'draft',mode==='storage'?'storage_failed':'no_match',mode==='continuity'?3:0,mode==='continuity'?'AI_CONTINUITY_FAILED':'']);
  }
  const before=(await db.query('select * from voc_private.ai_items order by target_date')).rows,config=(await db.query('select * from voc_private.ai_config')).rows[0];
  const sql=fs.readFileSync('cloud/ai-photo-story-fix.sql','utf8');
  await db.exec("update voc_private.ai_config set lease_until=now()+interval '1 minute'");
  await assert.rejects(db.exec(sql),/AI_PHOTO_FIX_BUSY/);await db.exec('rollback');
  await db.exec('update voc_private.ai_config set lease_until=null');
  await db.exec(sql);
  const after=(await db.query('select * from voc_private.ai_items order by target_date')).rows;
  assert.deepEqual((await db.query('select * from voc_private.ai_config')).rows[0],config);
  for(let n=0;n<modes.length;n++){
   assert.deepEqual(after[n].body,before[n].body);assert.equal(after[n].status,before[n].status);
   assert.equal(after[n].image_attempts,n<2?0:before[n].image_attempts,modes[n]);
   assert.equal(after[n].image_error,n<2?'':before[n].image_error,modes[n]);
  }
  await assert.rejects(db.exec(sql),/AI_PHOTO_FIX_VERSION/);await db.exec('rollback');
 }finally{await db.close();}
});

test('Calendar covers continue independently of blocked text without bypassing its chronology',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');
  await db.exec("create schema net;create table public.cover_fairness_ticks(body jsonb);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language plpgsql as $$begin insert into public.cover_fairness_ticks values(body);return 1;end$$;");
  await db.exec(aiDefinition(fs.readFileSync('cloud/ai-editor.sql','utf8'),'voc_private.ai_dispatch'));
  const list=await call(db,0,'list');
  await db.query("update voc_private.ai_items set status='paused' where id=$1",[list.items[0].id]);
  await db.query("update voc_private.ai_items set status='stale',body=$2::jsonb,failures=3,failure_code='AI_CONTINUITY_FAILED' where id=$1",[list.items[1].id,JSON.stringify(body)]);
  await db.query("update voc_private.ai_items set status='draft',body=$2::jsonb,image_attempts=0,image_attempted=false where id=$1",[list.items[2].id,JSON.stringify(body)]);
  await db.exec('select voc_private.ai_dispatch()');assert.equal((await db.query('select count(*)::int n from public.cover_fairness_ticks')).rows[0].n,1,'cron dispatches the independent cover');
  const cover=await calendar(db,'take');assert.equal(cover.phase,'cover');assert.equal(cover.item_id,list.items[2].id);
  await calendar(db,'finish',{...calendarStepData(cover),imageError:'no_match'});
  const stopped=await calendar(db,'take');assert.equal(stopped.reason,'needs_attention','later text must not pass blocked earlier text');
  await db.exec('select voc_private.ai_dispatch()');assert.equal((await db.query('select count(*)::int n from public.cover_fairness_ticks')).rows[0].n,1,'no hot-loop during cover backoff');
 }finally{await db.close();}
});

test('Cover-order upgrade preserves active calendar work, contents, configuration and continuity gate',async()=>{
 const db=await setup();try{
  await configure(db);await db.exec(fs.readFileSync('tests/fixtures/ai-worker-before-cover-fairness.sql','utf8'));await db.exec(fs.readFileSync('tests/fixtures/ai-dispatch-before-cover-fairness.sql','utf8'));
  const active=await calendar(db,'take');assert.equal(active.phase,'write');
  const snapshot=async()=>JSON.stringify({items:(await db.query('select * from voc_private.ai_items order by id')).rows,cfg:(await db.query('select * from voc_private.ai_config')).rows,jobs:(await db.query('select * from voc_private.ai_calendar_jobs order by id')).rows,gate:(await db.query("select prosrc from pg_proc where oid='voc_private.ai_failure_ready(voc_private.ai_items,text)'::regprocedure")).rows});
  const before=await snapshot(),sql=fs.readFileSync('cloud/ai-cover-fairness.sql','utf8');await db.exec(sql);assert.equal(await snapshot(),before);
  await calendar(db,'advance',{...calendarStepData(active),candidate:body});const check=await calendar(db,'take');assert.equal(check.phase,'check');assert.deepEqual(check.candidate,body);
  await assert.rejects(db.exec(sql),/AI_COVER_ORDER_VERSION/);await db.exec('rollback');
 }finally{await db.close();}
});

test('Calendar cover search runs during text cooldown without any model call or cooldown/budget reset',async()=>{
 for(const error of ['AI_PROVIDER_LIMIT','']){
  const db=await setup();try{
   await configure(db);await call(db,0,'seed');
   await db.exec("create schema net;create table public.cooldown_ticks(body jsonb);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language plpgsql as $$begin insert into public.cooldown_ticks values(body);return 1;end$$;");
   await db.exec(aiDefinition(fs.readFileSync('cloud/ai-editor.sql','utf8'),'voc_private.ai_dispatch'));
   const list=await call(db,0,'list'),id=list.items[1].id;
   await db.query("update voc_private.ai_items set status='draft',body=$2::jsonb,verified_news=(select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1),image_attempts=0,image_attempted=false where id=$1",[id,JSON.stringify(body)]);
   await db.query("update voc_private.ai_config set cooldown_until=now()+interval '1 day',last_error=$1,used=10,budget_day=current_date where id=1",[error]);
   const before=(await db.query('select cooldown_until,last_error,used,scheduler_token from voc_private.ai_config')).rows[0];
   await assert.rejects(worker(db,'claim',{actor:ids[2],id}),/AI_COOLDOWN/);
   await db.exec('select voc_private.ai_dispatch()');assert.equal((await db.query('select count(*)::int n from public.cooldown_ticks')).rows[0].n,1);
   const {createHandler}=await handlerModule();let modelCalls=0;const promises=[];
   const network=async(url,opts={})=>{
    const data=opts.body?JSON.parse(opts.body):{};
    if(String(url).endsWith('/voc_ai_worker'))return Response.json(await worker(db,data.p_action,data.p_data));
    if(String(url).endsWith('/voc_ai_calendar_worker'))return Response.json(await calendar(db,data.p_action,data.p_data));
    if(String(url).startsWith('https://commons.wikimedia.org/'))return Response.json({query:{pages:{}}});
    if(String(url).startsWith('https://generativelanguage.googleapis.com/')){modelCalls++;throw Error('text model must stay paused');}
    throw Error('Unexpected network '+url);
   };
   const response=await createHandler(settings,{network})(post({action:'tick',token:before.scheduler_token}),{waitUntil:p=>promises.push(p)});
   assert.equal(response.status,202);await Promise.all(promises);assert.equal(modelCalls,0);
   const saved=(await db.query('select image_attempts,image_error from voc_private.ai_items where id=$1',[id])).rows[0];assert.equal(saved.image_attempts,1);assert.equal(saved.image_error,'no_match');
   const after=(await db.query('select cooldown_until,last_error,used,scheduler_token from voc_private.ai_config')).rows[0];assert.deepEqual(after,before);
   const blocked=await calendar(db,'take');assert.equal(blocked.reason,'cooldown');
   await db.exec('select voc_private.ai_dispatch()');assert.equal((await db.query('select count(*)::int n from public.cooldown_ticks')).rows[0].n,1,'backoff avoids hot loop');
  }finally{await db.close();}
 }
});

test('Cover-cooldown upgrade preserves jobs, items, quota, cooldown, configuration and continuity gate',async()=>{
 const db=await setup();try{
  await configure(db);await db.exec(fs.readFileSync('tests/fixtures/ai-worker-before-cover-cooldown.sql','utf8'));await db.exec(fs.readFileSync('tests/fixtures/ai-dispatch-before-cover-cooldown.sql','utf8'));
  const active=await calendar(db,'take');assert.equal(active.phase,'write');
  await db.exec("update voc_private.ai_config set cooldown_until=now()+interval '1 day',last_error='AI_PROVIDER_LIMIT'");
  const snapshot=async()=>JSON.stringify({items:(await db.query('select * from voc_private.ai_items order by id')).rows,cfg:(await db.query('select * from voc_private.ai_config')).rows,jobs:(await db.query('select * from voc_private.ai_calendar_jobs order by id')).rows,gate:(await db.query("select prosrc from pg_proc where oid='voc_private.ai_failure_ready(voc_private.ai_items,text)'::regprocedure")).rows});
  const before=await snapshot(),sql=fs.readFileSync('cloud/ai-cover-cooldown.sql','utf8');await db.exec(sql);assert.equal(await snapshot(),before);
  await calendar(db,'advance',{...calendarStepData(active),candidate:body});const check=await calendar(db,'take');assert.equal(check.phase,'check');assert.deepEqual(check.candidate,body);
  await assert.rejects(db.exec(sql),/AI_COVER_COOLDOWN_VERSION/);await db.exec('rollback');
 }finally{await db.close();}
});

test('Calendar cover stage attaches an existing approved Databank image end to end',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');
  await db.exec("update voc_private.ai_config set image_source='starwars',image_provider='databank',image_delivery='storage',endpoint='https://project.supabase.co/functions/v1/ai-editor'");
  const list=await call(db,0,'list'),id=list.items[1].id;
  await db.query("update voc_private.ai_items set status=case when id=$1 then 'draft' else 'paused' end,body=case when id=$1 then $2::jsonb else body end,verified_news=case when id=$1 then (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) else verified_news end where kind='rp'",[id,JSON.stringify(body)]);
  const {orderDatabankImages}=await import('../supabase/functions/ai-editor/databank-images.mjs');
  const [image]=await orderDatabankImages(body,{random:()=>.5});assert.ok(image);
  await db.query('insert into voc_private.ai_cover_cache(path,bytes,ready) values($1,100,true)',[image.cachePath]);
  const media=(await db.query('insert into voc_private.ai_media(url,source,title,credit,license,tags,approved) values($1,$2,$3,$4,$5,$6,true) returning id',['https://project.supabase.co/storage/v1/object/public/voc-ai-covers/'+image.cachePath,image.source,image.title,image.credit,image.license,image.tags])).rows[0];
  let modelCalls=0,downloads=0;const promises=[];const {createHandler}=await handlerModule();
  const network=async(url,opts={})=>{
   const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).endsWith('/voc_ai_worker'))return Response.json(await worker(db,data.p_action,data.p_data));
   if(String(url).endsWith('/voc_ai_calendar_worker'))return Response.json(await calendar(db,data.p_action,data.p_data));
   if(String(url).endsWith('/voc_ai_cover_usage'))return Response.json({urls:[]});
   if(String(url).startsWith('https://generativelanguage.googleapis.com/'))modelCalls++;
   if(String(url).startsWith('https://lumiere-a.akamaihd.net/'))downloads++;
   throw Error('Unexpected network '+url);
  };
  const token=(await db.query('select scheduler_token from voc_private.ai_config')).rows[0].scheduler_token;
  const response=await createHandler({...settings,imageSource:'starwars',imageProvider:'databank',mirrorCovers:true},{network,random:()=>.5})(post({action:'tick',token}),{waitUntil:p=>promises.push(p)});
  assert.equal(response.status,202);await Promise.all(promises);
  const saved=(await db.query('select body,image_attempts,image_error from voc_private.ai_items where id=$1',[id])).rows[0];
  assert.equal(saved.body.imageId,media.id,'existing approved frame must be attached, not mislabeled no_match');assert.equal(saved.image_error,'');assert.equal(saved.image_attempts,1);assert.equal(modelCalls,0);assert.equal(downloads,0);
 }finally{await db.close();}
});

test('Calendar cover stage downloads, stores and attaches a new approved image end to end',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');await db.exec("update voc_private.ai_config set image_source='starwars',image_provider='databank',image_delivery='storage',endpoint='https://project.supabase.co/functions/v1/ai-editor'");
  const list=await call(db,0,'list'),id=list.items[1].id;
  await db.query("update voc_private.ai_items set status=case when id=$1 then 'draft' else 'paused' end,body=case when id=$1 then $2::jsonb else body end,verified_news=case when id=$1 then (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) else verified_news end where kind='rp'",[id,JSON.stringify(body)]);
  let downloads=0,uploads=0,modelCalls=0;const promises=[];const {createHandler}=await handlerModule();
  const network=async(url,opts={})=>{
   if(String(url).startsWith('https://lumiere-a.akamaihd.net/')){downloads++;return new Response(Uint8Array.from([255,216,255,0]),{headers:{'content-type':'image/jpeg'}});}
   if(String(url).includes('/storage/v1/object/')){uploads++;return Response.json({ok:true});}
   const data=opts.body?JSON.parse(opts.body):{};
   if(String(url).endsWith('/voc_ai_worker'))return Response.json(await worker(db,data.p_action,data.p_data));
   if(String(url).endsWith('/voc_ai_calendar_worker'))return Response.json(await calendar(db,data.p_action,data.p_data));
   if(String(url).endsWith('/voc_ai_cover_usage'))return Response.json({urls:[]});
   if(String(url).endsWith('/voc_ai_cover_cache')){await db.exec('set role service_role');try{return Response.json((await db.query('select public.voc_ai_cover_cache($1,$2::jsonb) r',[data.p_action,JSON.stringify(data.p_data)])).rows[0].r);}finally{await db.exec('reset role');}}
   if(String(url).startsWith('https://generativelanguage.googleapis.com/'))modelCalls++;
   throw Error('Unexpected network '+url);
  };
  const token=(await db.query('select scheduler_token from voc_private.ai_config')).rows[0].scheduler_token;
  const response=await createHandler({...settings,imageSource:'starwars',imageProvider:'databank',mirrorCovers:true},{network,random:()=>.5})(post({action:'tick',token}),{waitUntil:p=>promises.push(p)});
  assert.equal(response.status,202);await Promise.all(promises);
  const saved=(await db.query('select body,image_attempts,image_error from voc_private.ai_items where id=$1',[id])).rows[0];
  assert.match(saved.body.imageId,/^[0-9a-f-]{36}$/);assert.equal(saved.image_error,'');assert.equal(saved.image_attempts,1);assert.equal(downloads,1);assert.equal(uploads,1);assert.equal(modelCalls,0);
  assert.equal((await db.query('select count(*)::int n from voc_private.ai_media where id=$1 and approved',[saved.body.imageId])).rows[0].n,1);
 }finally{await db.close();}
});

test('Calendar cover finish rejects an unapproved returned id and honours explicit null',async()=>{
 for(const returned of ['unapproved',null,'old-edge']){
  const db=await setup();try{
   await configure(db);await call(db,0,'seed');const list=await call(db,0,'list'),id=list.items[1].id;
   await db.query("update voc_private.ai_items set status=case when id=$1 then 'draft' else 'paused' end,body=case when id=$1 then $2::jsonb else body end,verified_news=case when id=$1 then (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) else verified_news end where kind='rp'",[id,JSON.stringify(body)]);
   const bad=(await db.query("insert into voc_private.ai_media(url,source,title,credit,license,tags,approved) values('https://invalid.test/image.jpg','https://invalid.test/','Тестовое','Автор','Лицензия','',$1) returning id",[returned!=='unapproved'])).rows[0].id;
   const cover=await calendar(db,'take');assert.equal(cover.phase,'cover');
   // Test explicit null also suppresses fallback to a candidate's prior image id.
   if(returned===null||returned==='old-edge')await db.query("update voc_private.ai_calendar_jobs set candidate=jsonb_set(candidate,'{imageId}',to_jsonb($2::text)) where id=$1",[cover.id,bad]);
   await calendar(db,'finish',{...calendarStepData(cover),...(returned==='old-edge'?{}:{imageId:returned===null?null:bad}),imageError:'no_match'});
   const item=(await db.query('select body,image_error from voc_private.ai_items where id=$1',[id])).rows[0];if(returned==='old-edge'){assert.equal(item.body.imageId,bad);assert.equal(item.image_error,'');}else{assert.equal(item.body.imageId,undefined);assert.equal(item.image_error,'no_match');}
  }finally{await db.close();}
 }
});

test('Cover-attachment migration preserves text and queue, retries eligible no-match covers once and guards busy work',async()=>{
 const db=await setup();try{
  await configure(db);await call(db,0,'seed');await db.exec(fs.readFileSync('tests/fixtures/ai-calendar-before-cached-cover.sql','utf8'));
  const list=await call(db,0,'list'),modes=['draft','stale','published','paused','storage','selected','continuity'];
  for(let n=0;n<modes.length;n++){
   const mode=modes[n],b=mode==='selected'?{...body,imageId:ids[0]}:body;
   await db.query("update voc_private.ai_items set body=$2::jsonb,status=$3,image_attempted=true,image_attempts=3,image_error=$4,failures=$5,failure_code=$6 where id=$1",[list.items[n].id,JSON.stringify(b),['stale','published','paused'].includes(mode)?mode:'draft',mode==='storage'?'storage_failed':'no_match',mode==='continuity'?3:0,mode==='continuity'?'AI_CONTINUITY_FAILED':'']);
  }
  const before=(await db.query('select * from voc_private.ai_items order by target_date')).rows,config=(await db.query('select * from voc_private.ai_config')).rows[0],sql=fs.readFileSync('cloud/ai-cover-attachment.sql','utf8');
  await db.exec("update voc_private.ai_config set lease_until=now()+interval '1 minute'");await assert.rejects(db.exec(sql),/AI_COVER_ATTACH_BUSY/);await db.exec('rollback');await db.exec('update voc_private.ai_config set lease_until=null');
  await db.exec(sql);
  const after=(await db.query('select * from voc_private.ai_items order by target_date')).rows;
  assert.deepEqual((await db.query('select * from voc_private.ai_config')).rows[0],config);
  for(let n=0;n<modes.length;n++){
   assert.deepEqual(after[n].body,before[n].body);assert.equal(after[n].status,before[n].status);
   assert.equal(after[n].image_attempts,n<2?0:before[n].image_attempts,modes[n]);
   assert.equal(after[n].image_error,n<2?'':before[n].image_error,modes[n]);
  }
  await assert.rejects(db.exec(sql),/AI_COVER_ATTACH_VERSION/);await db.exec('rollback');
 }finally{await db.close();}
});
