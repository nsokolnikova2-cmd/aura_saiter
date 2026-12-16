const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const sqlAll=fs.readFileSync('cloud/shadow.sql','utf8');
const sql=sqlAll.slice(0,sqlAll.indexOf('-- SCHEDULER-BEGIN'));
const owner='a1111111-1111-4111-8111-111111111111',helper='b2222222-2222-4222-8222-222222222222',reader='c3333333-3333-4333-8333-333333333333';
let mod;const load=async()=>mod||=await import('../supabase/functions/shadow-ai/handler.mjs');

async function database(){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [id,name,admin] of [[owner,'Dofri Sanders',true],[helper,'Mofi Blodle',false],[reader,'Читатель',false]]){await db.query('insert into auth.users values($1)',[id]);await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,$3)',[id,name,admin]);}
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 const state=JSON.parse(fs.readFileSync('state.json','utf8'));state.discussionTopicsInitialized=true;
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);
 await db.exec("create schema net;create table net.calls(url text,body jsonb);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.calls values(url,body) returning 1::bigint$$;");
 await db.exec(sql);
 await db.exec(sql); // rerunnable
 return db;
}
// Calls voc_shadow as a given user (null = guest) the way PostgREST does.
async function as(db,user,action,data={}){
 await db.exec(user?'set role authenticated':'set role anon');
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user||'']);
 try{return (await db.query('select public.voc_shadow($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;}
 finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");}
}
const fails=async(promise,code)=>{await assert.rejects(promise,error=>String(error.message).includes(code),code);};
const room=async db=>(await db.query('select state from public.voc_room where id=1')).rows[0].state;
async function save(db,change){const state=await room(db);change(state);await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);}
const token=async db=>(await db.query('select token from voc_private.shadow_config')).rows[0].token;
const due=db=>db.exec("update voc_private.shadow_queue set not_before=now()-interval '1 second'");

test('Shadow SQL: public feed, editors only for writing, owner grants access, revisions, originals untouched',async()=>{
 const db=await database();try{
  const before=JSON.stringify(await room(db));
  let feed=await as(db,null,'feed');assert.deepEqual(feed.posts,[]);assert.equal(feed.canEdit,false);
  await fails(as(db,null,'save',{rubric:'win',title:'Победа'}),'SHADOW_EDITOR_REQUIRED');
  await fails(as(db,helper,'save',{rubric:'win',title:'Победа'}),'SHADOW_EDITOR_REQUIRED');
  await fails(as(db,helper,'editor_add',{username:'Mofi Blodle'}),'SHADOW_EDITOR_REQUIRED');
  // Owner: create, validation, intercept a copy of a Republic post.
  feed=await as(db,owner,'feed');assert.equal(feed.canEdit,true);assert.equal(feed.isOwner,true);
  await fails(as(db,owner,'save',{rubric:'bad',title:'Победа'}),'SHADOW_INVALID_RUBRIC');
  await fails(as(db,owner,'save',{title:'Победа'}),'SHADOW_INVALID_RUBRIC');
  await fails(as(db,owner,'save',{rubric:'win',title:'ab'}),'SHADOW_INVALID_TEXT');
  await fails(as(db,owner,'save',{rubric:'win',title:'Победа',image:'javascript:alert(1)'}),'SHADOW_INVALID_IMAGE');
  const rep=await as(db,owner,'republic');assert.ok(rep.items.length>=5);const src=rep.items[0];
  assert.ok(src.label&&src.title);
  const orig=await as(db,owner,'republic_get',{id:src.id});assert.ok(!/<[a-z]/i.test(orig.body),'plain text without HTML');
  const made=(await as(db,owner,'save',{rubric:'shame',title:'Позор: '+orig.title.slice(0,100),lead:'Лид',body:'Абзац 1\n\nАбзац 2',image:'https://example.org/a.jpg',sourceId:src.id,author:'Теневой редактор'})).post;
  assert.match(made.id,/^sh-[0-9a-f]{32}$/);assert.equal(made.revision,1);assert.equal(made.sourceTitle,orig.title);
  assert.equal(JSON.stringify(await room(db)),before,'the Republic site is not changed');
  assert.equal((await as(db,owner,'republic')).items.find(x=>x.id===src.id).intercepted,true);
  // Guests read the feed and the post.
  feed=await as(db,null,'feed');assert.equal(feed.posts.length,1);assert.equal(feed.posts[0].body,undefined,'feed has no full text');
  const got=await as(db,null,'get',{id:made.id});assert.equal(got.post.body,'Абзац 1\n\nАбзац 2');assert.equal(got.canEdit,false);
  assert.equal((await as(db,null,'feed',{rubric:'win'})).posts.length,0);
  // Grant access by character/account name; the helper edits; stale revisions are rejected.
  await fails(as(db,owner,'editor_add',{username:'Нет такого'}),'SHADOW_USER_NOT_FOUND');
  await as(db,owner,'editor_add',{username:'mofi blodle'});
  assert.deepEqual((await as(db,owner,'editors')).editors.map(e=>e.username),['Mofi Blodle']);
  const edited=(await as(db,helper,'save',{id:made.id,revision:1,rubric:'win',title:'Мар-Сара устояла',lead:'',body:'Текст',image:''})).post;
  assert.equal(edited.revision,2);assert.equal(edited.rubric,'win');
  await fails(as(db,owner,'save',{id:made.id,revision:1,rubric:'win',title:'Старая версия'}),'SHADOW_CONFLICT');
  await fails(as(db,helper,'editors'),'SHADOW_OWNER_REQUIRED');
  await fails(as(db,helper,'ai_config',{enabled:false}),'SHADOW_OWNER_REQUIRED');
  // Paging by 24.
  for(let i=0;i<25;i++)await as(db,helper,'save',{rubric:'tx',title:'Передача номер '+i});
  feed=await as(db,null,'feed');assert.equal(feed.posts.length,24);assert.equal(feed.more,true);
  assert.equal((await as(db,null,'feed',{offset:24})).posts.length,2);
  // Revoke: the helper can no longer write; deletion by an editor.
  await as(db,owner,'editor_remove',{userId:helper});
  await fails(as(db,helper,'delete',{id:made.id}),'SHADOW_EDITOR_REQUIRED');
  await as(db,owner,'delete',{id:made.id});await fails(as(db,null,'get',{id:made.id}),'SHADOW_NOT_FOUND');
  // No direct table access for guests/users.
  await db.exec('set role anon');await assert.rejects(db.query('select * from public.voc_shadow_posts'));await db.exec('reset role');
  await fails(as(db,null,'ai_claim',{token:'x'.repeat(40)}),'SHADOW_FORBIDDEN');
 }finally{await db.close();}
});

test('Shadow SQL: new site posts are queued for the AI, claimed once, published with the original photo, retries and limits',async()=>{
 const db=await database();try{
  assert.equal((await db.query('select count(*)::int n from voc_private.shadow_queue')).rows[0].n,0,'existing posts are not rewritten');
  await save(db,s=>{s.articles.war1={id:'war1',title:'Отступление с Мар-Сары',lead:'<b>Бригада</b> отступила',createdAt:Date.now(),bannerImage:'assets/thumb-clones.jpg',categoryLine:'АРМИЯ | МАР-САРА',paragraphs:['Текст']};
   s.articles.art1={id:'art1',title:'Премьера спектакля',lead:'Театр',createdAt:Date.now(),bannerImage:'data:image/png;base64,AAA',paragraphs:['Текст']};});
  assert.deepEqual((await db.query('select article_id from voc_private.shadow_queue order by 1')).rows.map(r=>r.article_id),['art1','war1']);
  const t=await token(db);
  let claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.jobs.length,0,'30 s delay for typo fixes');
  await due(db);
  claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.jobs.length,1);assert.deepEqual(claim.topics,['war','politics','aftermath']);
  const first=claim.jobs[0];
  assert.equal((await as(db,null,'ai_claim',{token:t})).jobs.length,1,'second job; the first is locked');
  assert.equal((await as(db,null,'ai_claim',{token:t})).jobs.length,0,'both locked');
  const war=first.articleId==='war1'?first:null;
  // Publish war1, skip art1.
  await fails(as(db,null,'ai_done',{token:t,articleId:'war1',result:'published',post:{title:'Без рубрики',lead:'',body:'x'}}),'SHADOW_AI_INVALID');
  await as(db,null,'ai_done',{token:t,articleId:'war1',result:'published',reason:'война и армия',post:{rubric:'win',title:'Каньоны Мар-Сары стали ловушкой',lead:'Лид',body:'А\n\nБ'}});
  await as(db,null,'ai_done',{token:t,articleId:'art1',result:'skipped',reason:'культура'});
  assert.ok(war===null||war.label==='АРМИЯ');
  const feed=await as(db,null,'feed');assert.equal(feed.posts.length,1);const p=feed.posts[0];
  assert.equal(p.ai,true);assert.equal(p.sourceId,'war1');assert.equal(p.image,'https://voice-of-coruscant.github.io/assets/thumb-clones.jpg');
  assert.equal((await as(db,null,'get',{id:p.id})).post.sourceLead,'Бригада отступила');
  // AI posts are editable and deletable like any other.
  await as(db,owner,'save',{id:p.id,revision:p.revision,rubric:'shame',title:'Исправлено вручную',body:'Текст'});
  assert.equal((await as(db,null,'get',{id:p.id})).post.ai,true);
  // Status log.
  let st=await as(db,owner,'ai_status');assert.equal(st.today,1);assert.deepEqual(st.log.map(x=>x.result),['skipped','published']);
  // Retry with backoff and give up after 5.
  await save(db,s=>{s.articles.pol={id:'pol',title:'Сенат',lead:'',createdAt:Date.now(),paragraphs:[]};});
  for(let i=0;i<6;i++){await due(db);const c=await as(db,null,'ai_claim',{token:t});assert.equal(c.jobs.length,1,'attempt '+i);await as(db,null,'ai_done',{token:t,articleId:'pol',result:'retry',reason:'ИИ ответил 500'});}
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_queue where article_id='pol'")).rows[0].n,0);
  assert.equal((await as(db,owner,'ai_status')).log[0].result,'failed');
  // Manual «🤖» re-run works even for already-skipped posts; force flag is passed.
  await as(db,owner,'ai_run',{id:'art1'});claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.jobs[0].force,true);
  await as(db,null,'ai_done',{token:t,articleId:'art1',result:'skipped',reason:'x'});
  // Daily limit stops claiming and the scheduler.
  await as(db,owner,'ai_config',{enabled:true,topics:['war'],dailyLimit:1});
  await save(db,s=>{s.articles.w2={id:'w2',title:'Бой',lead:'',createdAt:Date.now(),paragraphs:[]};});await due(db);
  assert.equal((await as(db,null,'ai_claim',{token:t})).limitReached,true);
  await db.exec('select voc_private.shadow_tick()');assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n,0);
  await as(db,owner,'ai_config',{enabled:true,topics:['war'],dailyLimit:5});
  await db.exec('select voc_private.shadow_tick()');const calls=(await db.query('select * from net.calls')).rows;
  assert.equal(calls.length,1);assert.equal(calls[0].body.token,t);assert.match(calls[0].url,/functions\/v1\/shadow-ai$/);
  // Turning the AI off clears the waiting queue and stops new posts from being queued.
  await as(db,owner,'ai_config',{enabled:false,topics:['war'],dailyLimit:5});
  await save(db,s=>{s.articles.w3={id:'w3',title:'Бой 2',lead:'',createdAt:Date.now(),paragraphs:[]};});
  assert.equal((await db.query('select count(*)::int n from voc_private.shadow_queue')).rows[0].n,0);
  st=await as(db,owner,'ai_status');assert.equal(st.enabled,false);assert.deepEqual(st.topics,['war']);
  // A deleted site post leaves the queue.
  await as(db,owner,'ai_config',{enabled:true,topics:['war'],dailyLimit:5});
  await save(db,s=>{s.articles.w4={id:'w4',title:'Бой 3',lead:'',createdAt:Date.now(),paragraphs:[]};});
  await save(db,s=>{delete s.articles.w4;});
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_queue where article_id='w4'")).rows[0].n,0);
 }finally{await db.close();}
});

test('Shadow AI function: prefilter, AI rewrite, published via the database; culture skipped without spending AI',async()=>{
 const {createShadowHandler,prefilter,shadowPost}=await load();
 const topics=['war','politics','aftermath'];
 assert.equal(prefilter({title:'Тень раздора: Поровон на пороге гражданского конфликта'},'ПОЛИТИКА',topics).related,true);
 assert.equal(prefilter({title:'Кровавый разлом: столкновение картелей'},'КРИМИНАЛ',topics).related,false);
 assert.equal(prefilter({title:'«Эхо Внешнего Кольца»: новая постановка',lead:'Премьера в театре'},'СВОДКА РЕДАКЦИИ',topics).related,false);
 assert.equal(prefilter({title:'Беженцы с Форулона'},'ОБЩЕСТВО',topics).related,true);
 assert.equal(prefilter({title:'Беженцы с Форулона'},'ОБЩЕСТВО',['war']).related,false);
 assert.equal(prefilter({title:'Отступление'},'АРМИЯ',[]).related,false);
 assert.throws(()=>shadowPost({related:true,title:'x'}));
 assert.deepEqual(shadowPost({related:false,reason:'спорт'}),{related:false,reason:'спорт'});
 assert.equal(shadowPost({related:true,rubric:'??',title:'«Заголовок новости»',lead:'<b>Лид</b>',paragraphs:['A','','B']}).post.rubric,'shame');
 assert.equal(shadowPost({related:true,rubric:'win',title:'Заголовок новости',lead:'Лид',paragraphs:['A','B']}).post.body,'A\n\nB');

 const db=await database();try{
  await save(db,s=>{
   s.articles.war1={id:'war1',title:'Провал операции «Ответный огонь»',lead:'Силы БСО отступают с Мар-Сары',createdAt:Date.now(),categoryLine:'АРМИЯ | МАР-САРА',bannerImage:'https://example.org/war.jpg',paragraphs:['<span class="hl-prefix">МАР-САРА —</span> Бригада отступила.']};
  });
  await due(db);
  const ai=[];let answer={related:true,rubric:'win',title:'Каньоны Мар-Сары стали ловушкой',lead:'Республика бежит.',paragraphs:['Абзац один.','Абзац два.']};
  const handler=createShadowHandler({supabaseUrl:'https://project.supabase.co',serviceKey:'service-key',workerUrl:'https://voc-ai.someone.workers.dev',workerSecret:'s'.repeat(40),freeTierConfirmed:'true',fetch:async(url,options)=>{
   if(url.startsWith('https://project.supabase.co/rest/v1/rpc/voc_shadow')){
    const body=JSON.parse(options.body);await db.exec('set role service_role');
    try{const row=(await db.query('select public.voc_shadow($1,$2::jsonb) r',[body.p_action,JSON.stringify(body.p_data)])).rows[0].r;return {ok:true,status:200,text:async()=>JSON.stringify(row)};}
    catch(error){return {ok:false,status:400,text:async()=>JSON.stringify({message:error.message})};}
    finally{await db.exec('reset role');}
   }
   assert.equal(url,'https://voc-ai.someone.workers.dev/generate');assert.equal(options.headers.Authorization,'Bearer '+'s'.repeat(40));
   const body=JSON.parse(options.body);ai.push(body);
   return {ok:true,status:200,json:async()=>({text:'```json\n'+JSON.stringify(answer)+'\n```'})};
  }});
  const run=async()=>{const r=await handler(new Request('https://x/functions/v1/shadow-ai',{method:'POST',body:JSON.stringify({token:await token(db)})}));return {status:r.status,data:await r.json()};};
  assert.equal((await handler(new Request('https://x',{method:'POST',body:'{}'}))).status,401);
  let r=await run();assert.equal(r.status,200);assert.equal(r.data.results[0].result,'published');
  assert.equal(ai.length,1);assert.match(ai[0].system,/КНС/);const input=JSON.parse(ai[0].prompt);assert.equal(input.label,'АРМИЯ');assert.ok(!input.text.includes('<span'));
  let feed=await as(db,null,'feed');assert.equal(feed.posts[0].title,'Каньоны Мар-Сары стали ловушкой');assert.equal(feed.posts[0].image,'https://example.org/war.jpg');
  // Culture: skipped by the prefilter, no AI call.
  await save(db,s=>{s.articles.art={id:'art',title:'Премьера голоспектакля',lead:'Театр',createdAt:Date.now(),categoryLine:'КУЛЬТУРА',paragraphs:['Сцена']};});await due(db);
  r=await run();assert.equal(r.data.results[0].result,'skipped');assert.equal(ai.length,1);
  // The AI itself may reject (sport that matched a keyword).
  await save(db,s=>{s.articles.sport={id:'sport',title:'Битва за сектор: «Скрапперы» победили',lead:'Гравбол',createdAt:Date.now(),paragraphs:[]};});await due(db);
  answer={related:false,reason:'спорт'};r=await run();assert.equal(r.data.results[0].result,'skipped');assert.match(r.data.results[0].reason,/спорт/);assert.equal(ai.length,2);
  // Editor's «🤖» forces the rewrite of the culture post.
  await as(db,owner,'ai_run',{id:'art'});answer={related:true,rubric:'tx',title:'Даже театр служит пропаганде Сената',lead:'Лид',paragraphs:['Текст.']};
  r=await run();assert.equal(r.data.results[0].result,'published');assert.match(ai[2].system,/сам выбрал/);
  feed=await as(db,null,'feed');assert.equal(feed.posts.length,2);
  // Quota exhausted: retry later, the error is visible to editors.
  await save(db,s=>{s.articles.war2={id:'war2',title:'Осада крепости',lead:'',createdAt:Date.now(),categoryLine:'АРМИЯ',paragraphs:[]};});await due(db);
  const quota=createShadowHandler({supabaseUrl:'https://project.supabase.co',serviceKey:'k',workerUrl:'https://voc-ai.someone.workers.dev',workerSecret:'s'.repeat(40),freeTierConfirmed:'true',fetch:async(url,options)=>url.includes('workers.dev')?{ok:false,status:429}:handlerFetch(db,url,options)});
  r=await quota(new Request('https://x',{method:'POST',body:JSON.stringify({token:await token(db)})}));
  assert.equal((await r.json()).results[0].result,'retry');
  const st=await as(db,owner,'ai_status');assert.match(st.lastError,/Квота/);
  assert.ok(Number((await db.query("select extract(epoch from not_before-now()) s from voc_private.shadow_queue where article_id='war2'")).rows[0].s)>1700);
  // Not configured: clear message, nothing published.
  await due(db);
  const bare=createShadowHandler({supabaseUrl:'https://project.supabase.co',serviceKey:'k',workerUrl:'',workerSecret:'',freeTierConfirmed:'',fetch:(url,options)=>handlerFetch(db,url,options)});
  r=await bare(new Request('https://x',{method:'POST',body:JSON.stringify({token:await token(db)})}));assert.equal(r.status,500);
  assert.match((await as(db,owner,'ai_status')).lastError,/CLOUDFLARE_AI_URL/);
 }finally{await db.close();}
});
async function handlerFetch(db,url,options){
 const body=JSON.parse(options.body);await db.exec('set role service_role');
 try{const row=(await db.query('select public.voc_shadow($1,$2::jsonb) r',[body.p_action,JSON.stringify(body.p_data)])).rows[0].r;return {ok:true,status:200,text:async()=>JSON.stringify(row)};}
 catch(error){return {ok:false,status:400,text:async()=>JSON.stringify({message:error.message})};}
 finally{await db.exec('reset role');}
}

test('Shadow bundle for the Supabase editor matches the sources',()=>{
 const before=fs.readFileSync('cloud/shadow-ai.ts','utf8');
 require('node:child_process').execFileSync('python3',['scripts/build-news-bot.py']);
 assert.equal(fs.readFileSync('cloud/shadow-ai.ts','utf8'),before,'run python3 scripts/build-news-bot.py');
 assert.ok(!/^import /m.test(before)&&before.includes('Deno.serve(handler)'));
 assert.ok(!/^export /m.test(before));
});

test('Easter egg: 5 quick clicks on the logo or typing «кнс» shows a link to signal.html; not while editing or typing',()=>{
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM('<!doctype html><body><span id="siteTitle">VOICE OF CORUSCANT</span><input id="f"></body>',{runScripts:'outside-only',url:'https://x.test/'});
 const w=dom.window;w.eval(fs.readFileSync('vendor/signal-egg.js','utf8'));
 const logo=w.document.getElementById('siteTitle');const click=()=>logo.dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
 const egg=()=>w.document.querySelector('.voc-egg');
 for(let i=0;i<4;i++)click();assert.equal(egg(),null);click();
 assert.ok(egg());assert.equal(egg().querySelector('a').getAttribute('href'),'signal.html');
 egg().querySelector('button').click();assert.equal(egg(),null);
 const key=(k,target=w.document.body)=>target.dispatchEvent(new w.KeyboardEvent('keydown',{key:k,bubbles:true}));
 const field=w.document.getElementById('f');for(const k of 'кнс')key(k,field);assert.equal(egg(),null,'not while typing in a field');
 for(const k of 'кнс')key(k);assert.ok(egg());egg().remove();
 for(const k of 'cis')key(k);assert.ok(egg());egg().remove();
 logo.contentEditable='true';Object.defineProperty(logo,'isContentEditable',{value:true});for(let i=0;i<6;i++)click();assert.equal(egg(),null,'not while editing the masthead');
});

test('Shadow page: guests see the feed and the post with the original; editors get the console; noindex',async()=>{
 const html=fs.readFileSync('signal.html','utf8');
 assert.match(html,/<meta name="robots" content="noindex,nofollow,noarchive">/);
 assert.ok(!fs.readFileSync('index.html','utf8').includes('href="signal.html"'),'no visible link on the main site');
 const {JSDOM}=require('jsdom');
 const posts=[{id:'sh-1',rubric:'win',title:'Мар-Сара устояла',lead:'Лид <img src=x onerror=alert(1)>',image:'https://example.org/a.jpg',author:'ИИ-перехват КНС',ai:true,sourceId:'war1',createdAt:Date.UTC(2026,11,15,20,40),updatedAt:Date.UTC(2026,11,15,20,40),revision:1}];
 const calls=[];let canEdit=false;
 const dom=new JSDOM(html.replace(/<script[^>]*src=[^>]*><\/script>/g,''),{runScripts:'outside-only',url:'https://x.test/signal.html',pretendToBeVisual:true});
 const w=dom.window;w.scrollTo=()=>{};w.confirm=()=>true;
 w.VOC_SYNC_CONFIG={supabase:{url:'https://p.supabase.co',publishableKey:'k'}};
 w.VocCloudSync=(config,hooks)=>({start:async()=>{if(canEdit)hooks.user({key:owner});},shadow:async(action,data)=>{calls.push([action,data]);
  if(action==='feed')return {posts,more:false,canEdit,isOwner:canEdit};
  if(action==='get')return {post:{...posts[0],body:'Первый абзац.\n\nВторой абзац.',sourceTitle:'Провал операции',sourceLead:'Силы БСО отступают'},canEdit};
  if(action==='republic')return {items:[{id:'war1',title:'Провал операции',label:'АРМИЯ',createdAt:1,image:'',intercepted:true,queued:false}]};
  if(action==='ai_status')return {enabled:true,topics:['war'],dailyLimit:10,today:1,queue:0,lastError:null,log:[],isOwner:true};
  if(action==='save')return {post:{...posts[0],...data,revision:2}};
  return {ok:true};}});
 w.eval(fs.readFileSync('signal-page.js','utf8'));
 await new Promise(r=>setTimeout(r,20));
 const d=w.document;
 assert.equal(d.querySelector('.lead-card h2').textContent,'Мар-Сара устояла');
 assert.equal(d.querySelector('img[src=x]'),null,'text is never parsed as HTML');
 assert.ok(d.querySelector('.b-ai'));assert.ok(!d.querySelector('.tab.ed'),'no editor tab for guests');
 assert.match(d.getElementById('ticker').textContent,/Мар-Сара устояла/);
 w.location.hash='#post=sh-1';await new Promise(r=>setTimeout(r,30));
 assert.equal(d.querySelector('.article h1').textContent,'Мар-Сара устояла');
 assert.equal(d.querySelectorAll('.article .body p').length,2);
 assert.equal(d.querySelector('.cmp h3').textContent,'Провал операции');assert.equal(d.querySelector('.cmp a').getAttribute('href'),'index.html?post=war1');
 assert.ok(!d.querySelector('.art-tools'),'guests cannot edit');
 // Editor
 canEdit=true;w.location.hash='';
 const dom2=new JSDOM(html.replace(/<script[^>]*src=[^>]*><\/script>/g,''),{runScripts:'outside-only',url:'https://x.test/signal.html#editor',pretendToBeVisual:true});
 const w2=dom2.window;w2.scrollTo=()=>{};w2.confirm=()=>true;w2.VOC_SYNC_CONFIG=w.VOC_SYNC_CONFIG;w2.VocCloudSync=w.VocCloudSync;
 w2.eval(fs.readFileSync('signal-page.js','utf8'));await new Promise(r=>setTimeout(r,40));
 const d2=w2.document;
 assert.ok(d2.querySelector('.tab.ed'));assert.match(d2.getElementById('view').textContent,/Публикации Республики/);
 assert.match(d2.getElementById('view').textContent,/уже перехвачено/);
 assert.ok([...d2.querySelectorAll('.tabs .tab')].some(b=>/Доступ/.test(b.textContent)),'owner sees the access tab');
 // Edit an AI post and save with its revision.
 [...d2.querySelectorAll('button')].find(b=>b.textContent==='Править').click();await new Promise(r=>setTimeout(r,30));
 assert.match(d2.getElementById('view').textContent,/написал ИИ-перехват/);
 const title=d2.querySelector('.pane input[maxlength="180"]');title.value='Исправленный заголовок';title.dispatchEvent(new w2.Event('input'));
 [...d2.querySelectorAll('button')].find(b=>b.textContent==='Сохранить').click();await new Promise(r=>setTimeout(r,30));
 const saved=calls.filter(c=>c[0]==='save').pop()[1];assert.equal(saved.id,'sh-1');assert.equal(saved.revision,1);assert.equal(saved.title,'Исправленный заголовок');
});
