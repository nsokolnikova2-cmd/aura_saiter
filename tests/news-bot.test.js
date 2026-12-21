const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const sqlAll=fs.readFileSync('cloud/news-bot.sql','utf8');
const sql=sqlAll.slice(0,sqlAll.indexOf('-- SCHEDULER-BEGIN'))+'commit;';
const WEBHOOK='https://discord.com/api/webhooks/123456789012345678/'+'T'.repeat(68);
const owner='a1111111-1111-4111-8111-111111111111',editor='b2222222-2222-4222-8222-222222222222';
let handlerModule;const load=async()=>handlerModule||=await import('../supabase/functions/news-bot/handler.mjs');

async function database(){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const [id,name,admin] of [[owner,'Dofri Sanders',true],[editor,'Редактор',false]]){await db.query('insert into auth.users values($1)',[id]);await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,$3)',[id,name,admin]);}
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 const state=JSON.parse(fs.readFileSync('state.json','utf8'));state.discussionTopicsInitialized=true;
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);
 await db.exec("create schema net;create table net.calls(url text,body jsonb);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.calls values(url,body) returning 1::bigint$$;");
 await db.exec(sql);
 return db;
}
const room=async db=>(await db.query('select state from public.voc_room where id=1')).rows[0].state;
async function save(db,change){const state=await room(db);change(state);await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);}
const due=db=>db.exec("update voc_private.news_bot_queue set not_before=now()-interval '1 second'");
const token=async db=>(await db.query('select token from voc_private.news_bot_config')).rows[0].token;
// Fake Discord channel: messages by id, with request log.
function discord(){
 const messages=new Map(),log=[];let next=900000000000000001n;let fail=null;
 return {messages,log,rejectV2:false,failNext(value){fail=value;},async fetch(url,options){
  const u=new URL(url),method=options.method,body=options.body?JSON.parse(options.body):null;log.push({method,path:u.pathname,wait:u.searchParams.get('wait'),body});
  const json=(status,data,headers={})=>({ok:status<300,status,headers:{get:k=>headers[k.toLowerCase()]??null},json:async()=>data});
  if(fail){const f=fail;fail=null;return json(f.status,f.data||{},f.headers||{});}
  if(body&&body.flags&32768){
   if(this.rejectV2||u.searchParams.get('with_components')!=='true'||'content' in body||'embeds' in body)return json(400,{code:50035,message:'Invalid Form Body'});
   const texts=JSON.stringify(body.components).match(/"content":"/g)||[];if(texts.length>40)return json(400,{code:50035});
  }
  const id=u.pathname.split('/messages/')[1];
  if(method==='POST'){const mid=String(next++);messages.set(mid,body);return json(200,{id:mid});}
  if(!messages.has(id))return json(404,{code:10008,message:'Unknown Message'});
  if(method==='PATCH'){messages.set(id,body);return json(200,{id});}
  if(method==='DELETE'){messages.delete(id);return {ok:true,status:204,headers:{get:()=>null},json:async()=>null};}
 }};
}
function bot(db,channel,webhook=WEBHOOK){
 return load().then(({createHandler})=>createHandler({supabaseUrl:'https://project.supabase.co',serviceKey:'service-key',webhook,fetch:async(url,options)=>{
  if(url.startsWith('https://project.supabase.co/rest/v1/rpc/voc_news_bot')){
   const body=JSON.parse(options.body);
   await db.exec('set role service_role');
   try{const row=(await db.query('select public.voc_news_bot($1,$2::jsonb) r',[body.p_action,JSON.stringify(body.p_data)])).rows[0].r;return {ok:true,status:200,text:async()=>JSON.stringify(row)};}
   catch(error){return {ok:false,status:400,text:async()=>JSON.stringify({message:error.message})};}
   finally{await db.exec('reset role');}
  }
  return channel.fetch(url,options);
 }}));
}
// Reads either message form into the same fields.
function view(m){
 if(m.flags&32768){const [head,box]=m.components;const items=box.components;const t=items.filter(c=>c.type===10).map(c=>c.content);
  return {v2:true,header:head.content,color:box.accent_color,kicker:t.find(x=>x.startsWith('-# **')),title:t.find(x=>x.startsWith('## '))?.slice(3),
   lead:t.find(x=>!x.startsWith('-# ')&&!x.startsWith('## ')),image:items.find(c=>c.type===12)?.items[0].media.url,divider:items.some(c=>c.type===14),
   signature:t.filter(x=>x.startsWith('-# ')&&!x.startsWith('-# **'))[0],button:items.find(c=>c.type===1)?.components[0]};}
 const e=m.embeds[0];return {v2:false,header:m.content,color:e.color,title:e.title,lead:e.description,image:e.image?.url,author:e.author?.name,url:e.url};
}
const run=async(handler,db)=>{const response=await handler(new Request('https://x/functions/v1/news-bot',{method:'POST',body:JSON.stringify({token:await token(db)})}));return {status:response.status,data:await response.json()};};

test('News bot SQL: only new/changed card fields are queued, old posts ignored, saves never blocked, private RPC',async()=>{
 const db=await database();try{
  assert.equal((await db.query('select count(*)::int n from voc_private.news_bot_queue')).rows[0].n,0,'existing posts are not announced');
  assert.equal((await db.query('select count(*)::int n from voc_private.news_bot_messages where message_id is null')).rows[0].n,8,'existing posts marked as before-the-bot');
  await save(db,s=>{s.articles.fresh={id:'fresh',title:'Свежая новость',lead:'Лид',createdAt:Date.now(),paragraphs:['Текст']};s.postOrder.unshift('fresh');});
  let q=(await db.query('select * from voc_private.news_bot_queue')).rows;
  assert.deepEqual(q.map(r=>[r.article_id,r.action]),[['fresh','upsert']]);assert.ok(new Date(q[0].not_before)>new Date(),'short delay for quick typo fixes');
  await db.exec('delete from voc_private.news_bot_queue');
  await save(db,s=>{s.articles.fresh.paragraphs=['Исправленный текст статьи'];s.articles['post-1'].paragraphs.push('ещё абзац');});
  assert.equal((await db.query('select count(*)::int n from voc_private.news_bot_queue')).rows[0].n,0,'body edits do not touch Discord');
  await save(db,s=>{s.articles.fresh.title='Свежая новость (уточнено)';});
  await save(db,s=>{delete s.articles['post-2'];s.postOrder=s.postOrder.filter(id=>id!=='post-2');});
  q=(await db.query('select article_id,action,version from voc_private.news_bot_queue order by article_id')).rows;
  assert.deepEqual(q.map(r=>[r.article_id,r.action]),[['fresh','upsert'],['post-2','delete']]);
  await save(db,s=>{s.articles.fresh.lead='Новый лид';});
  assert.equal(Number((await db.query("select version from voc_private.news_bot_queue where article_id='fresh'")).rows[0].version),2,'one row per post, newest version');
  // Broken data must not block a site save.
  await db.query(`update public.voc_room set state=jsonb_set(state,'{articles}','[]'::jsonb) where id=1`);
  // Disabled: nothing queued.
  await db.exec("update voc_private.news_bot_config set enabled=false;delete from voc_private.news_bot_queue;");
  await db.query(`update public.voc_room set state=jsonb_set(state,'{articles}','{"x":{"title":"x"}}'::jsonb) where id=1`);
  assert.equal((await db.query('select count(*)::int n from voc_private.news_bot_queue')).rows[0].n,0);
  // The tick wakes the function only when work is due.
  await db.exec("update voc_private.news_bot_config set enabled=true;select voc_private.news_bot_tick();");
  assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n,0);
  await db.exec("select voc_private.news_bot_ping();select voc_private.news_bot_tick();");
  const call=(await db.query('select * from net.calls')).rows[0];assert.match(call.url,/\/functions\/v1\/news-bot$/);assert.equal(call.body.token,await token(db));
  // RPC is private: wrong token, visitors and site users are refused.
  await db.exec('set role service_role');await assert.rejects(db.query("select public.voc_news_bot('claim','{\"token\":\"wrong-token-wrong-token-wrong-token-xx\"}')"),/FORBIDDEN/);await db.exec('reset role');
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(db.query("select public.voc_news_bot('claim','{}')"),/permission denied/);await db.exec('reset role');}
  assert.equal((await db.query('select voc_private.news_bot_status() s')).rows[0].s['включён'],true);
  // Repeatable install keeps queue/links and does not mark queued posts as old.
  await db.exec(sql);assert.ok((await db.query("select 1 from voc_private.news_bot_queue where article_id='__ping__'")).rows.length);
 }finally{await db.close();}
});

test('News bot end-to-end: publish → message, edit → same message edited, unchanged → no call, delete → removed, no pings',async()=>{
 const db=await database();const channel=discord();const handler=await bot(db,channel);try{
  await save(db,s=>{s.articles.hot={id:'hot',title:'Прорыв у <b>Fort-Anaxes</b>',lead:'Силы САД атаковали &laquo;форпост&raquo; @everyone',createdAt:Date.UTC(2026,11,13,15,33),
   sectionId:'army',newsPriority:'urgent',bannerImage:'https://project.supabase.co/storage/v1/object/public/voc-images/u/1.webp',bylineMode:'named',author:'Repl Ika',paragraphs:['x']};
   s.articles.calm={id:'calm',title:'Музыка ветра',lead:'',createdAt:Date.now(),sectionId:'society',bannerImage:'assets/banner-coruscant.jpg',bylineMode:'editorial',paragraphs:['x']};
   s.articles.pic={id:'pic',title:'Встроенная картинка',lead:'Лид',createdAt:Date.now(),bannerImage:'data:image/jpeg;base64,AAAA',paragraphs:['x']};s.postOrder.unshift('hot','calm','pic');});
  assert.equal((await run(handler,db)).data.processed,0,'nothing before the short delay');
  await due(db);let result=await run(handler,db);assert.equal(result.status,200);assert.equal(result.data.processed,3);
  assert.equal(channel.messages.size,3);
  const links=Object.fromEntries((await db.query('select article_id,message_id from voc_private.news_bot_messages where message_id is not null')).rows.map(r=>[r.article_id,r.message_id]));
  const hotMsg=channel.messages.get(links.hot),hot=view(hotMsg);
  assert.equal(hot.v2,true,'newspaper layout');assert.ok(channel.log.every(x=>x.method!=='POST'||new URL('https://d'+x.path).pathname));
  assert.equal(hot.header,'# <a:Earthblurple:1309582911938232362>ОЧЕРЕДНОЙ ВЫПУСК ГОЛОСА КОРУСАНТА<a:Earthblurple:1309582911938232362>\n\nГлавные новости Галактики каждый день!','big header, no badge, no colon, no @here');
  assert.deepEqual(hotMsg.allowed_mentions.parse,[],'never pings, even urgent');assert.doesNotMatch(JSON.stringify(hotMsg),/@here|announcement_badge/);assert.equal(hotMsg.username,'Голос Корусанта');assert.equal(hot.color,0xe0473c);
  assert.equal(hot.kicker,'-# **🔴 ГОРЯЧАЯ НОВОСТЬ · ⚔️ АРМИЯ**');
  assert.equal(hot.title,'Прорыв у Fort-Anaxes');assert.equal(hot.lead,'Силы САД атаковали «форпост» @\u200beveryone');
  assert.equal(hot.image,'https://project.supabase.co/storage/v1/object/public/voc-images/u/1.webp');assert.equal(hot.divider,true);
  assert.equal(hot.signature,'-# ✍️ Repl Ika · 🕒 18:33 по Корусанту');
  assert.deepEqual(hot.button,{type:2,style:5,label:'Читать на сайте',url:'https://voice-of-coruscant.github.io/?post=hot',emoji:{name:'📰'}});
  const calmMsg=channel.messages.get(links.calm),calm=view(calmMsg);
  assert.match(calm.header,/^# <a:Earthblurple:\d+>ОЧЕРЕДНОЙ ВЫПУСК ГОЛОСА КОРУСАНТА<a:Earthblurple:\d+>\n\nГлавные новости Галактики каждый день!$/);assert.deepEqual(calmMsg.allowed_mentions.parse,[]);
  assert.equal(calm.kicker,'-# **🔵 НОВОСТИ · 👥 ОБЩЕСТВО**');assert.equal(calm.lead,undefined,'no empty lead block');
  assert.equal(calm.image,'https://voice-of-coruscant.github.io/assets/banner-coruscant.jpg');assert.match(calm.signature,/^-# ✍️ Редакция «Голос Корусанта» · 🕒 \d\d:\d\d по Корусанту$/);
  assert.equal(view(channel.messages.get(links.pic)).image,undefined,'embedded data photo cannot be shown by Discord');
  assert.equal((await db.query('select count(*)::int n from voc_private.news_bot_queue')).rows[0].n,0);
  // Edit title → PATCH of the same message, no new message.
  channel.log.length=0;await save(db,s=>{s.articles.hot.title='Прорыв у Fort-Anaxes: уточнение';});await due(db);await run(handler,db);
  assert.deepEqual(channel.log.map(x=>x.method),['PATCH']);assert.equal(channel.messages.size,3);assert.equal(view(channel.messages.get(links.hot)).title,'Прорыв у Fort-Anaxes: уточнение');assert.match(channel.log[0].path+'',/\/messages\/\d+$/);
  // A change that does not alter the card (e.g. createdAt identical value rewrite) → no Discord call.
  channel.log.length=0;await db.exec("insert into voc_private.news_bot_queue(article_id,action) values('hot','upsert')");await run(handler,db);assert.equal(channel.log.length,0);
  // Delete post → message deleted.
  await save(db,s=>{delete s.articles.calm;s.postOrder=s.postOrder.filter(id=>id!=='calm');});await due(db);await run(handler,db);
  assert.equal(channel.messages.has(links.calm),false);assert.equal((await db.query("select 1 from voc_private.news_bot_messages where article_id='calm'")).rows.length,0);
  // Old post (before the bot) edited or deleted → Discord untouched.
  channel.log.length=0;await save(db,s=>{s.articles['post-1'].title='Старый пост, новый заголовок';delete s.articles['post-3'];});await due(db);await run(handler,db);assert.equal(channel.log.length,0);
  // Message deleted by a moderator in Discord → edit 404 → forgotten, never re-posted.
  channel.messages.delete(links.pic);await save(db,s=>{s.articles.pic.title='Встроенная картинка 2';});await due(db);await run(handler,db);
  assert.equal(channel.messages.size,1);assert.equal((await db.query("select message_id from voc_private.news_bot_messages where article_id='pic'")).rows[0].message_id,null);
  // Guide snippet: send an old post on purpose.
  await db.exec("delete from voc_private.news_bot_messages where article_id='post-1';insert into voc_private.news_bot_queue(article_id,action) values('post-1','upsert') on conflict (article_id) do nothing;");
  await run(handler,db);assert.equal(channel.messages.size,2);assert.equal(view([...channel.messages.values()].at(-1)).title,'Старый пост, новый заголовок');
  // Test message.
  await db.exec('select voc_private.news_bot_ping()');await run(handler,db);assert.match([...channel.messages.values()].at(-1).content,/подключён/);
 }finally{await db.close();}
});

test('News bot failures: rate limit waits, broken webhook keeps the queue, missing secret is reported, typo-fix race keeps the newest version',async()=>{
 const db=await database();const channel=discord();try{
  await save(db,s=>{s.articles.n1={id:'n1',title:'Первая',createdAt:Date.now()};s.articles.n2={id:'n2',title:'Вторая',createdAt:Date.now()};});await due(db);
  const missing=await bot(db,channel,'');let result=await run(missing,db);
  assert.equal(result.status,500);assert.match((await db.query('select last_error from voc_private.news_bot_config')).rows[0].last_error,/DISCORD_NEWS_WEBHOOK/);
  assert.equal((await db.query('select count(*)::int n from voc_private.news_bot_queue')).rows[0].n,2,'posts wait for the secret');
  const handler=await bot(db,channel);await due(db);
  channel.failNext({status:429,data:{retry_after:7.2,message:'You are being rate limited.'}});result=await run(handler,db);
  const waits=(await db.query("select article_id,attempts,not_before>now()+interval '5 seconds' later from voc_private.news_bot_queue order by article_id")).rows;
  assert.ok(waits.every(r=>r.later),'both wait (second one not even tried after 429)');assert.equal(channel.messages.size,0);
  await due(db);channel.failNext({status:404,data:{code:10015,message:'Unknown Webhook'}});await run(handler,db);
  assert.match(JSON.stringify((await db.query('select voc_private.news_bot_status() s')).rows[0].s),/Вебхук Discord удалён/);
  await due(db);await run(handler,db);assert.equal(channel.messages.size,2,'delivered after recovery');
  // Post changed again while the message was being sent: row stays and the edit follows.
  const tok=await token(db);await save(db,s=>{s.articles.n1.title='Первая (правка)';});await due(db);
  await db.exec('set role service_role');
  const claim=(await db.query("select public.voc_news_bot('claim',$1::jsonb) r",[JSON.stringify({token:tok})])).rows[0].r;
  await db.exec('reset role');
  await save(db,s=>{s.articles.n1.title='Первая (вторая правка)';});
  await db.exec('set role service_role');
  await db.query("select public.voc_news_bot('done',$1::jsonb)",[JSON.stringify({token:tok,articleId:'n1',version:claim.jobs[0].version,result:'edited',hash:'x'})]);
  await db.exec('reset role');
  assert.equal((await db.query("select count(*)::int n from voc_private.news_bot_queue where article_id='n1'")).rows[0].n,1,'newest version still queued');
  await due(db);await run(handler,db);
  const id=(await db.query("select message_id from voc_private.news_bot_messages where article_id='n1'")).rows[0].message_id;
  assert.equal(view(channel.messages.get(id)).title,'Первая (вторая правка)');
 }finally{await db.close();}
});

test('News bot bundle for the Supabase editor is up to date and dependency-free',()=>{
 const {execFileSync}=require('node:child_process');const before=fs.readFileSync('cloud/news-bot.ts','utf8');
 execFileSync('python3',['scripts/build-news-bot.py']);assert.equal(fs.readFileSync('cloud/news-bot.ts','utf8'),before,'run python3 scripts/build-news-bot.py');
 assert.doesNotMatch(before,/^\s*(import|export)\s/m);assert.match(before,/Deno\.serve\(handler\)/);assert.doesNotMatch(before,/service_role_key\s*[:=]\s*['"]/i);
 // The site itself is not touched by the bot.
 for(const file of ['app.js','index.html','vendor/cloud-sync.js'])assert.doesNotMatch(fs.readFileSync(file,'utf8'),/news-bot|news_bot|DISCORD_NEWS/);
});

test('News bot: if Discord refuses the newspaper layout the classic card is sent; post text cannot inject Discord markup',async()=>{
 const {buildMessage,escapeMarkdown}=await load();
 assert.equal(escapeMarkdown('# **Жирно** [ссылка](https://x) <@123> `код` ~~x~~ ||спойлер||'),'\\# \\*\\*Жирно\\*\\* \\[ссылка\\](https://x) \\<@123\\> \\`код\\` \\~\\~x\\~\\~ \\|\\|спойлер\\|\\|');
 const m=await buildMessage('p',{title:'**Взрыв** на <#1> # уровне',lead:'- список',createdAt:Date.UTC(2026,0,1,21,5)},{});
 const texts=JSON.stringify(m.body);assert.match(texts,/## \\\\\*\\\\\*Взрыв/);assert.match(texts,/🕒 00:05 по Корусанту/,'CRS = UTC+3');
 assert.doesNotMatch(texts,/✍️/,'no byline chosen → no author line');
 const db=await database();const channel=discord();channel.rejectV2=true;const handler=await bot(db,channel);try{
  await save(db,s=>{s.articles.fb={id:'fb',title:'Запасной вид',lead:'Лид',createdAt:Date.now(),bannerImage:'https://example.org/a.jpg',sectionId:'army'};});await due(db);await run(handler,db);
  const posts=channel.log.filter(x=>x.method==='POST');assert.equal(posts.length,2,'one try in new layout, then classic');
  assert.ok(posts.every(x=>x.path.endsWith('/'+'T'.repeat(68))));
  const msg=[...channel.messages.values()][0];const v=view(msg);assert.equal(v.v2,false);assert.equal(v.title,'Запасной вид');assert.equal(v.image,'https://example.org/a.jpg');
  assert.match(v.header,/^# <a:Earthblurple/);assert.deepEqual(msg.allowed_mentions.parse,[]);
  // Edit with classic fallback too.
  channel.log.length=0;await save(db,s=>{s.articles.fb.title='Запасной вид 2';});await due(db);await run(handler,db);
  assert.deepEqual(channel.log.map(x=>x.method),['PATCH','PATCH']);assert.equal(view([...channel.messages.values()][0]).title,'Запасной вид 2');
 }finally{await db.close();}
});

test('News bot update 94: every card has a map button — the post planet from the Galaxy map or the whole map; a new planet later edits the same message',async()=>{
 const db=await database();const channel=discord();const handler=await bot(db,channel);try{
  // Без карты в базе — общая ссылка на карту Республики.
  const {buildMessage}=await load();
  const bare=await buildMessage('x',{title:'Тест',createdAt:Date.now()},{siteUrl:'https://voice-of-coruscant.github.io/'});
  const row=m=>m.body.components[1].components.find(c=>c.type===1).components;
  assert.deepEqual(row(bare).map(b=>[b.label,b.url]),[['Читать на сайте','https://voice-of-coruscant.github.io/?post=x'],['Карта Галактики','https://voice-of-coruscant.github.io/map.html']]);
  assert.match(bare.classic.embeds[0].description,/\[🗺️ Карта Галактики →\]\(https:\/\/voice-of-coruscant\.github\.io\/map\.html\)$/);
  const off=await buildMessage('x',{title:'Тест',createdAt:Date.now()},{map:{off:true}});
  assert.equal(row(off).length,1,'map closed by the owner — no button');
  const bad=await buildMessage('x',{title:'Тест',createdAt:Date.now()},{map:{url:'javascript:alert(1)',name:'Набу'}});
  assert.equal(row(bad).length,1,'unsafe link — no button');
  // С картой: планета новости.
  const galaxy=fs.readFileSync('cloud/galaxy.sql','utf8');await db.exec(galaxy.slice(0,galaxy.indexOf('-- SCHEDULER-BEGIN')));
  await save(db,s=>{s.articles.nab={id:'nab',title:'Королева в Сенате',lead:'Лид',createdAt:Date.now(),categoryLine:'ПОЛИТИКА | НАБУ',paragraphs:['x']};
   s.articles.calm={id:'calm',title:'Музыка ветра',lead:'',createdAt:Date.now(),categoryLine:'КУЛЬТУРА',paragraphs:['Концерт прошёл тихо.']};s.postOrder.unshift('nab','calm');});
  await due(db);assert.equal((await run(handler,db)).data.processed,2);
  const buttons=async id=>{const mid=(await db.query('select message_id from voc_private.news_bot_messages where article_id=$1',[id])).rows[0].message_id;
   return channel.messages.get(mid).components[1].components.find(c=>c.type===1).components.map(b=>[b.label,b.url,b.emoji.name]);};
  assert.deepEqual((await buttons('nab'))[1],['Набу на карте','https://voice-of-coruscant.github.io/map.html#naboo','🪐']);
  assert.deepEqual((await buttons('calm'))[1],['Карта Галактики','https://voice-of-coruscant.github.io/map.html','🗺️']);
  // Текст правят (Discord такие правки обычно не трогает), но теперь у новости есть планета — сообщение обновляется само.
  const before=channel.log.length;
  await save(db,s=>{s.articles.calm.paragraphs=['Концерт на Камино. На Камино аплодировали клоны.'];});
  await db.exec('update public.voc_room set state_revision=state_revision+1 where id=1');
  await run(handler,db);
  assert.deepEqual(channel.log.slice(before).map(r=>r.method),['PATCH'],'the same message is edited');
  assert.deepEqual((await buttons('calm'))[1],['Камино на карте','https://voice-of-coruscant.github.io/map.html#kamino','🪐']);
  // Ничего не поменялось — Discord не трогаем.
  const after=channel.log.length;await run(handler,db);assert.equal(channel.log.length,after);
 }finally{await db.close();}
});
