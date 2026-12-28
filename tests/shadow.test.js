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
 await db.query("insert into public.voc_shadow_posts(id,rubric,title,author,ai) values('sh-v1','win','Старая v1','ИИ-перехват КНС',true)");
 await db.exec(sql); // rerunnable; v1 author is renamed
 assert.deepEqual((await db.query("select author,origin from public.voc_shadow_posts where id='sh-v1'")).rows[0],{author:'Служба перехвата КНС',origin:'intercept'});
 await db.query("delete from public.voc_shadow_posts where id='sh-v1'");
 await db.exec('update voc_private.shadow_config set daily_enabled=false'); // the daily issue has its own test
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
const live=db=>db.exec("update public.voc_shadow_posts set created_at=now()-interval '1 second' where created_at>now() and status='published'");
const due=db=>db.exec("update voc_private.shadow_queue set not_before=now()-interval '1 second'");

// The AI editorial tables the shadow page reads (only the columns it uses).
async function aiEditorial(db){
 await db.exec("create table if not exists voc_private.ai_media(id uuid primary key default gen_random_uuid(),url text not null,title text not null,tags text not null,source text not null default '',approved boolean not null default false,created_at timestamptz not null default now());"+
  "create table if not exists voc_private.ai_items(id uuid primary key default gen_random_uuid(),body jsonb,post_id text);");
 const media=(await db.query("insert into voc_private.ai_media(url,title,tags,approved) values('https://lumiere.example/venator.jpg','Venator','венатор флот корабль верфь куат',true),('https://lumiere.example/droids.jpg','Droid army','дроиды армия кнс',true),('https://lumiere.example/hidden.jpg','Not approved','венатор',false) returning id,url")).rows;
 return media;
}
const tomorrowMs=()=>Date.now()+3600e3;

test('Shadow SQL v2: public feed, editors, rubrics, site, front, pin/urgent/draft/schedule, claim; originals untouched',async()=>{
 const db=await database();try{
  const before=JSON.stringify(await room(db));
  let feed=await as(db,null,'feed');assert.deepEqual(feed.posts,[]);assert.equal(feed.canEdit,false);assert.equal(feed.version,3);
  assert.deepEqual(feed.rubrics.map(r=>[r.id,r.kind,r.block]),[['win','feed','summary'],['shame','lies','events'],['tx','feed','events'],
   ['front','feed','events'],['council','feed','summary'],['systems','feed','events'],['fleet','feed','events']]);
  assert.equal(feed.site.summaryTitle,'Новости редакции');assert.equal(feed.site.eventsTitle,'Хроника фронта');assert.equal(feed.site.interceptTitle,'Перехвачено у Республики');
  assert.equal(feed.site.brandNew,'Вестник Независимых Систем');assert.equal(feed.site.brandOldNote,'там вам лгут');
  assert.equal(feed.site.author,'Информагентство КНС');assert.equal(feed.site.interceptAuthor,'Служба перехвата КНС');assert.ok(!/ИИ/.test(JSON.stringify(feed.site)),'no AI wording in the default look');
  assert.equal(feed.urgent,null);assert.deepEqual(feed.front,[]);
  await fails(as(db,null,'save',{rubric:'win',title:'Победа'}),'SHADOW_EDITOR_REQUIRED');
  await fails(as(db,helper,'rubric_save',{name:'Новая'}),'SHADOW_EDITOR_REQUIRED');
  await fails(as(db,helper,'site_save',{brandNew:'Взлом'}),'SHADOW_EDITOR_REQUIRED');
  await fails(as(db,helper,'ai_topic',{topic:'Тема'}),'SHADOW_EDITOR_REQUIRED');
  // Owner: validation and a "lie vs truth" intercept of a Republic post.
  feed=await as(db,owner,'feed');assert.equal(feed.canEdit,true);assert.equal(feed.isOwner,true);
  await fails(as(db,owner,'save',{rubric:'bad',title:'Победа'}),'SHADOW_INVALID_RUBRIC');
  await fails(as(db,owner,'save',{rubric:'win',title:'ab'}),'SHADOW_INVALID_TEXT');
  await fails(as(db,owner,'save',{rubric:'win',title:'Победа',claim:'x'.repeat(601)}),'SHADOW_INVALID_TEXT');
  await fails(as(db,owner,'save',{rubric:'win',title:'Победа',image:'javascript:alert(1)'}),'SHADOW_INVALID_IMAGE');
  const src=(await as(db,owner,'republic')).items[0];const orig=await as(db,owner,'republic_get',{id:src.id});
  const lie=(await as(db,owner,'save',{rubric:'shame',title:'Правда о том, что скрыли',claim:orig.title,lead:'Лид',body:'Абзац 1\n\nАбзац 2',sourceId:src.id})).post;
  assert.match(lie.id,/^sh-[0-9a-f]{32}$/);assert.equal(lie.claim,orig.title);assert.equal(lie.sourceTitle,orig.title);assert.equal(lie.author,'Служба перехвата КНС');
  assert.equal(lie.ai,undefined,'no AI flag in the post data');
  assert.equal(JSON.stringify(await room(db)),before,'the Republic site is not changed');
  // Drafts and scheduled posts are hidden from readers but visible in the console.
  const draft=(await as(db,owner,'save',{rubric:'tx',title:'Черновик передачи',status:'draft'})).post;
  const later=(await as(db,owner,'save',{rubric:'tx',title:'Передача на завтра',publishAt:tomorrowMs()})).post;
  assert.equal(draft.status,'draft');assert.equal(later.scheduled,true);
  feed=await as(db,null,'feed');assert.deepEqual(feed.posts.map(p=>p.id),[lie.id]);
  await fails(as(db,null,'get',{id:draft.id}),'SHADOW_NOT_FOUND');await fails(as(db,null,'get',{id:later.id}),'SHADOW_NOT_FOUND');
  assert.equal((await as(db,owner,'get',{id:draft.id})).post.status,'draft');
  assert.deepEqual((await as(db,owner,'posts')).posts.map(p=>p.id).slice(0,1),[draft.id],'drafts first in the console');
  const pub=(await as(db,owner,'save',{id:draft.id,revision:1,rubric:'tx',title:'Черновик вышел',status:'published'})).post;
  assert.equal(pub.status,'published');assert.equal(pub.revision,2);assert.equal(pub.urgent,false,'not urgent unless asked');
  // Pin (only one), important, urgent banner until midnight CRS.
  const a=(await as(db,owner,'save',{rubric:'win',title:'Закреплённая А',pinned:true,important:true})).post;
  const b=(await as(db,owner,'save',{rubric:'win',title:'Срочная Б',pinned:true,urgent:true})).post;
  feed=await as(db,null,'feed');assert.equal(feed.posts[0].id,b.id);assert.equal(feed.posts.filter(p=>p.pinned).length,1);
  assert.deepEqual(feed.urgent,{id:b.id,title:'Срочная Б'});assert.equal(feed.important[0].id,a.id);assert.ok(feed.important.length<=5);
  const until=(await db.query('select extract(epoch from urgent_until-now()) s from public.voc_shadow_posts where id=$1',[b.id])).rows[0].s;assert.ok(until>0&&until<=86400);
  await as(db,owner,'save',{id:b.id,revision:1,rubric:'win',title:'Срочная Б',urgent:false});assert.equal((await as(db,null,'feed')).urgent,null);
  // Rubrics: create, rename, reorder, delete with moving posts; the last one cannot be deleted.
  let rubrics=(await as(db,owner,'rubric_save',{name:'Сводки флота',icon:'🚀',color:'#35f59a',kind:'feed'})).rubrics;
  const fleet=rubrics.find(r=>r.name==='Сводки флота');assert.match(fleet.id,/^r-/);assert.equal(fleet.icon,'🚀');assert.equal(fleet.block,'events');
  await fails(as(db,owner,'rubric_save',{name:'Блок',block:'sidebar'}),'SHADOW_INVALID_RUBRIC');
  assert.equal((await as(db,owner,'rubric_save',{id:fleet.id,name:'Сводки флота',block:'summary'})).rubrics.find(r=>r.id===fleet.id).block,'summary');
  assert.equal((await as(db,owner,'site_save',{summaryTitle:'Главное за день',eventsTitle:'Хроника'})).site.summaryTitle,'Главное за день');
  await fails(as(db,owner,'rubric_save',{name:'X',color:'#35f59a'}),'SHADOW_INVALID_RUBRIC');
  await fails(as(db,owner,'rubric_save',{name:'Цвет',color:'red'}),'SHADOW_INVALID_RUBRIC');
  rubrics=(await as(db,owner,'rubric_order',{ids:[fleet.id,'win','shame','tx']})).rubrics;assert.equal(rubrics[0].id,fleet.id);
  await fails(as(db,owner,'rubric_delete',{id:'win'}),'SHADOW_RUBRIC_IN_USE');
  rubrics=(await as(db,owner,'rubric_delete',{id:'win',moveTo:fleet.id})).rubrics;assert.ok(!rubrics.some(r=>r.id==='win'));
  assert.equal((await as(db,null,'get',{id:a.id})).post.rubric,fleet.id);
  assert.equal((await as(db,owner,'save',{rubric:fleet.id,title:'В новой рубрике'})).post.rubric,fleet.id);
  for(const id of ['shame','tx','front','council','systems','fleet'])await as(db,owner,'rubric_delete',{id,moveTo:fleet.id});
  await fails(as(db,owner,'rubric_delete',{id:fleet.id,moveTo:fleet.id}),'SHADOW_LAST_RUBRIC');
  // Site look and the front summary.
  let site=(await as(db,owner,'site_save',{brandNew:'Голос Свободы',tickerText:'Строка 1\nСтрока 2',stamp:'',unknown:'x'})).site;
  assert.equal(site.brandNew,'Голос Свободы');assert.equal(site.stamp,'');assert.equal(site.unknown,undefined);assert.equal(site.kicker.length>0,true);
  await fails(as(db,owner,'site_save',{brandNew:'Я'}),'SHADOW_INVALID_TEXT');
  await fails(as(db,owner,'site_save',{tickerText:'x'.repeat(2001)}),'SHADOW_INVALID_TEXT');
  await as(db,owner,'front_add',{text:'Абрегадо: флот Республики отходит'});await fails(as(db,owner,'front_add',{text:'ab'}),'SHADOW_INVALID_TEXT');
  for(let i=0;i<9;i++)await as(db,owner,'front_add',{text:'Строка сводки '+i});
  feed=await as(db,null,'feed');assert.equal(feed.site.brandNew,'Голос Свободы');assert.equal(feed.front.length,8);assert.equal(feed.front[0].text,'Строка сводки 8');
  await as(db,owner,'front_delete',{id:feed.front[0].id});assert.equal((await as(db,null,'feed')).front[0].text,'Строка сводки 7');
  // Editors: owner grants; the helper edits; stale revisions are rejected; owner-only settings.
  await fails(as(db,owner,'editor_add',{username:'Нет такого'}),'SHADOW_USER_NOT_FOUND');
  await as(db,owner,'editor_add',{username:'mofi blodle'});
  const rev=(await as(db,helper,'get',{id:lie.id})).post.revision;assert.equal(rev,2,'moving to another rubric bumps the revision');
  const edited=(await as(db,helper,'save',{id:lie.id,revision:rev,rubric:fleet.id,title:'Мар-Сара устояла'})).post;assert.equal(edited.revision,3);
  await fails(as(db,owner,'save',{id:lie.id,revision:rev,rubric:fleet.id,title:'Старая версия'}),'SHADOW_CONFLICT');
  await as(db,helper,'rubric_save',{name:'Помощник',color:'#ffb020'});await as(db,helper,'site_save',{subtitle:'Новый подзаголовок'});
  await fails(as(db,helper,'editors'),'SHADOW_OWNER_REQUIRED');await fails(as(db,helper,'ai_config',{enabled:false}),'SHADOW_OWNER_REQUIRED');
  assert.deepEqual((await as(db,null,'me')),{canEdit:false,isOwner:false});assert.deepEqual((await as(db,helper,'me')),{canEdit:true,isOwner:false});
  // Paging by 24.
  for(let i=0;i<25;i++)await as(db,helper,'save',{rubric:fleet.id,title:'Передача номер '+i});
  feed=await as(db,null,'feed');assert.equal(feed.posts.length,24);assert.equal(feed.more,true);
  assert.equal((await as(db,null,'feed',{offset:24})).site,undefined,'only the first page carries the look');
  await as(db,owner,'editor_remove',{userId:helper});await fails(as(db,helper,'delete',{id:lie.id}),'SHADOW_EDITOR_REQUIRED');
  await as(db,owner,'delete',{id:lie.id});await fails(as(db,null,'get',{id:lie.id}),'SHADOW_NOT_FOUND');
  await db.exec('set role anon');await assert.rejects(db.query('select * from public.voc_shadow_posts'));await db.exec('reset role');
  await fails(as(db,null,'ai_claim',{token:'x'.repeat(40)}),'SHADOW_FORBIDDEN');
  await fails(as(db,null,'task_done',{token:'x'.repeat(40)}),'SHADOW_FORBIDDEN');
 }finally{await db.close();}
});

test('Shadow SQL (update 84): «Вестник Независимых Систем» — old default look replaced once, own look and rubrics kept, news vs intercepts, «Читайте также»',async()=>{
 const db=await database();try{
  // An install from before update 84: old defaults, own changes, an own rubric named like a new one.
  await db.exec("update voc_private.shadow_config set site_84=false,site=jsonb_build_object('brandNew','Перехваченные данные','kicker','Своя строка','tickerLabel','ПОЗОР РЕСПУБЛИКИ','author','Служба перехвата КНС','summaryTitle','Главное за день')");
  await db.exec("delete from voc_private.shadow_rubrics where id in ('front','council','systems','fleet')");
  await db.exec("insert into voc_private.shadow_rubrics(id,name,icon,color,kind,position,block) values('r-own','фронт','🔥','#ff0000','lies',9,'summary')");
  await db.query("insert into public.voc_shadow_posts(id,rubric,title,author,origin,created_at) values('sh-old','win','Старая новость','Служба перехвата КНС','manual',now()-interval '9 minutes'),('sh-oldint','win','Старый перехват','Служба перехвата КНС','intercept',now()-interval '8 minutes'),('sh-own','win','Своя подпись','Агент Ринн','manual',now()-interval '7 minutes')");
  await db.exec(sql);
  let feed=await as(db,null,'feed');
  assert.equal(feed.site.brandNew,'Вестник Невависимых Систем'.replace('Невависимых','Независимых'),'old default name replaced');
  assert.equal(feed.site.kicker,'Своя строка');assert.equal(feed.site.summaryTitle,'Главное за день','own look kept');
  assert.equal(feed.site.tickerLabel,'В ЭФИРЕ');assert.equal(feed.site.author,'Информагентство КНС');
  let ids=feed.rubrics.map(x=>x.id);
  assert.ok(ids.includes('r-own')&&!ids.includes('front'),'own rubric kept, no duplicate by name');
  assert.ok(['win','shame','tx','council','systems','fleet'].every(id=>ids.includes(id)));
  assert.deepEqual(feed.rubrics.find(x=>x.id==='r-own'),{...feed.rubrics.find(x=>x.id==='r-own'),name:'фронт',icon:'🔥',kind:'lies',block:'summary'},'own rubric untouched');
  const authors=Object.fromEntries((await db.query("select id,author from public.voc_shadow_posts where id like 'sh-o%'")).rows.map(r=>[r.id,r.author]));
  assert.deepEqual(authors,{'sh-old':'Информагентство КНС','sh-oldint':'Служба перехвата КНС','sh-own':'Агент Ринн'});
  // Runs once: a deleted new rubric and an own name equal to an old default survive a reinstall.
  await as(db,owner,'rubric_delete',{id:'systems',moveTo:'win'});await as(db,owner,'site_save',{brandNew:'Перехваченные данные'});
  await db.exec(sql);feed=await as(db,null,'feed');
  assert.ok(!feed.rubrics.some(x=>x.id==='systems'),'not seeded again');assert.equal(feed.site.brandNew,'Перехваченные данные');
  await fails(as(db,owner,'site_save',{interceptTitle:'x'}),'SHADOW_INVALID_TEXT');
  assert.equal((await as(db,owner,'site_save',{brandOldNote:'',interceptTitle:'Вскрыто'})).site.interceptTitle,'Вскрыто');
  // News (written by the editors) vs intercepts (made from a Republic post).
  await db.exec("delete from public.voc_shadow_posts");
  const src=(await as(db,owner,'republic')).items[0];
  const news=(await as(db,owner,'save',{rubric:'council',title:'Совет КНС заседает'})).post;
  const manual=(await as(db,owner,'save',{rubric:'win',title:'Ручной перехват',sourceId:src.id})).post;
  await db.query("insert into public.voc_shadow_posts(id,rubric,title,author,origin,ai,created_at) values('sh-auto','win','Автоперехват','Служба перехвата КНС','intercept',true,now()-interval '1 minute'),('sh-twin','fleet','КНС-версия','Служба перехвата КНС','twin',true,now()-interval '2 minutes'),('sh-daily','fleet','Ежедневный выпуск','Информагентство КНС','daily',true,now()-interval '3 minutes')");
  assert.deepEqual([news.intercepted,news.origin,news.author],[false,'manual','Информагентство КНС']);
  assert.deepEqual([manual.intercepted,manual.author],[true,'Служба перехвата КНС']);
  feed=await as(db,null,'feed',{kind:'news'});
  assert.deepEqual(feed.posts.map(p=>p.id).sort(),[news.id,'sh-daily'].sort(),'only news in the main list');
  assert.deepEqual(feed.intercepts.map(p=>p.id),[manual.id,'sh-auto','sh-twin'],'intercepts in their own block, newest first');
  assert.ok(feed.intercepts.every(p=>p.intercepted===true));
  assert.deepEqual((await as(db,null,'feed',{kind:'intercept'})).posts.map(p=>p.id),[manual.id,'sh-auto','sh-twin']);
  assert.equal((await as(db,null,'feed',{kind:'intercept'})).intercepts,undefined);
  assert.equal((await as(db,null,'feed')).posts.length,5,'no kind — everything (rubric tabs)');
  // A pinned intercept heads the front page and leaves the intercept block.
  await db.exec("update public.voc_shadow_posts set pinned=true where id='sh-auto'");
  feed=await as(db,null,'feed',{kind:'news'});assert.equal(feed.posts[0].id,'sh-auto');assert.ok(!feed.intercepts.some(p=>p.id==='sh-auto'));
  // «Читайте также»: 3 others — same rubric first, never the post itself, never hidden posts.
  await as(db,owner,'save',{rubric:'fleet',title:'Черновик флота',status:'draft'});
  const got=await as(db,null,'get',{id:'sh-twin'});
  assert.equal(got.related.length,3);assert.ok(!got.related.some(p=>p.id==='sh-twin'||p.status!=='published'));
  assert.equal(got.related[0].id,'sh-daily','same rubric first');assert.equal(got.related[1].intercepted,true,'then the same kind');
  assert.equal(got.related[0].body,undefined,'short form only');
 }finally{await db.close();}
});

test('Shadow SQL: new site posts are queued for the intercept, claimed once, published with the original photo, retries and limits',async()=>{
 const db=await database();try{
  assert.equal((await db.query('select count(*)::int n from voc_private.shadow_queue')).rows[0].n,0,'existing posts are not rewritten');
  // Update 83: no rewrite without a request — the auto-intercept is off after install.
  assert.equal((await as(db,owner,'ai_status')).enabled,false);
  await save(db,s=>{s.articles.calm={id:'calm',title:'Битва за Мар-Сару',lead:'Армия',createdAt:Date.now(),categoryLine:'АРМИЯ',paragraphs:['Текст']};});
  assert.equal((await db.query('select count(*)::int n from voc_private.shadow_queue')).rows[0].n,0,'no checkbox / «Для КНС» field — nothing is rewritten');
  await db.exec(sql);
  assert.equal((await as(db,owner,'ai_status')).enabled,false);
  // The owner may still opt in explicitly; rerunning the file keeps that choice.
  await as(db,owner,'ai_config',{enabled:true,topics:['war','politics','aftermath'],dailyLimit:10});
  await db.exec(sql);
  assert.equal((await as(db,owner,'ai_status')).enabled,true,'an explicit opt-in survives reinstall');
  await save(db,s=>{s.articles.war1={id:'war1',title:'Отступление с Мар-Сары',lead:'<b>Бригада</b> отступила',createdAt:Date.now(),bannerImage:'assets/thumb-clones.jpg',categoryLine:'АРМИЯ | МАР-САРА',paragraphs:['Текст']};
   s.articles.art1={id:'art1',title:'Премьера спектакля',lead:'Театр',createdAt:Date.now(),bannerImage:'data:image/png;base64,AAA',paragraphs:['Текст']};});
  assert.deepEqual((await db.query('select article_id from voc_private.shadow_queue order by 1')).rows.map(r=>r.article_id),['art1','war1']);
  const t=await token(db);
  let claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.jobs.length,0,'4 min delay for typo fixes');assert.deepEqual(claim.tasks,[]);
  await due(db);
  claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.jobs.length,1);assert.deepEqual(claim.topics,['war','politics','aftermath']);
  assert.deepEqual(claim.rubrics.map(r=>r.id),['win','shame','tx','front','council','systems','fleet']);
  assert.equal((await as(db,null,'ai_claim',{token:t})).jobs.length,1,'second job; the first is locked');
  assert.equal((await as(db,null,'ai_claim',{token:t})).jobs.length,0,'both locked');
  await fails(as(db,null,'ai_done',{token:t,articleId:'war1',result:'published',post:{title:'',lead:'',body:'x'}}),'SHADOW_AI_INVALID');
  await as(db,null,'ai_done',{token:t,articleId:'war1',result:'published',reason:'война и армия',post:{rubric:'nope',title:'Каньоны Мар-Сары стали ловушкой',lead:'Лид',claim:'Республика: «плановый отход»',body:'А\n\nБ'}});
  await as(db,null,'ai_done',{token:t,articleId:'art1',result:'skipped',reason:'культура'});
  // The intercept goes out 5 minutes after the original.
  assert.equal((await as(db,null,'feed')).posts.length,0,'not yet: 5 minutes after the original');
  const wait=(await as(db,owner,'posts')).posts.find(x=>x.sourceId==='war1');assert.equal(wait.scheduled,true);
  const war1At=(await room(db)).articles.war1.createdAt;assert.ok(Math.abs(wait.createdAt-(war1At+300e3))<2000,'original + 5 min');
  assert.equal(wait.claimOn,true,'a «lie» rubric with a claim shows the lie-vs-truth card');
  await live(db);
  const feed=await as(db,null,'feed');assert.equal(feed.posts.length,1);const p=feed.posts[0];
  assert.equal(p.rubric,'shame','unknown rubric → the first «lie vs truth» rubric');assert.equal(p.claim,'Республика: «плановый отход»');
  assert.equal(p.author,'Служба перехвата КНС');assert.equal(p.ai,undefined);
  assert.equal(p.sourceId,'war1');assert.equal(p.image,'https://voice-of-coruscant.github.io/assets/thumb-clones.jpg');
  assert.equal((await as(db,null,'get',{id:p.id})).post.sourceLead,'Бригада отступила');
  // Intercepted posts are editable like any other.
  await as(db,owner,'save',{id:p.id,revision:p.revision,rubric:'win',title:'Исправлено вручную',body:'Текст'});
  let st=await as(db,owner,'ai_status');assert.equal(st.today,1);assert.deepEqual(st.log.map(x=>x.result),['skipped','published']);assert.deepEqual(st.tasks,[]);
  // Manual posts do not count against the intercept limit.
  for(let i=0;i<3;i++)await as(db,owner,'save',{rubric:'tx',title:'Ручная передача '+i});assert.equal((await as(db,owner,'ai_status')).today,1);
  // Retry with backoff and give up after 5.
  await save(db,s=>{s.articles.pol={id:'pol',title:'Сенат',lead:'',createdAt:Date.now(),paragraphs:[]};});
  for(let i=0;i<6;i++){await due(db);const c=await as(db,null,'ai_claim',{token:t});assert.equal(c.jobs.length,1,'attempt '+i);await as(db,null,'ai_done',{token:t,articleId:'pol',result:'retry',reason:'ИИ ответил 500'});}
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_queue where article_id='pol'")).rows[0].n,0);
  assert.equal((await as(db,owner,'ai_status')).log[0].result,'failed');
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
  await as(db,owner,'ai_config',{enabled:false,topics:['war'],dailyLimit:5});
  await save(db,s=>{s.articles.w3={id:'w3',title:'Бой 2',lead:'',createdAt:Date.now(),paragraphs:[]};});
  assert.equal((await db.query('select count(*)::int n from voc_private.shadow_queue')).rows[0].n,0);
  st=await as(db,owner,'ai_status');assert.equal(st.enabled,false);assert.deepEqual(st.topics,['war']);
  await as(db,owner,'ai_config',{enabled:true,topics:['war'],dailyLimit:5});
  await save(db,s=>{s.articles.w4={id:'w4',title:'Бой 3',lead:'',createdAt:Date.now(),paragraphs:[]};});
  await save(db,s=>{delete s.articles.w4;});
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_queue where article_id='w4'")).rows[0].n,0);
 }finally{await db.close();}
});

test('Shadow SQL: editor AI tasks — topic with a cover from the AI library, КНС-version (twin) of an AI editorial post, drafts, schedule, retries, limit',async()=>{
 const db=await database();try{
  const media=await aiEditorial(db);const t=await token(db);
  // Topic: queued even when the auto-intercept is off; the tick wakes the function for it.
  await as(db,owner,'ai_config',{enabled:false,topics:['war'],dailyLimit:5});
  await fails(as(db,owner,'ai_topic',{topic:'ab'}),'SHADOW_INVALID_TEXT');
  await fails(as(db,owner,'ai_topic',{topic:'Диверсия на верфях',rubric:'nope'}),'SHADOW_INVALID_RUBRIC');
  const topic=await as(db,owner,'ai_topic',{topic:'Диверсия на верфях Куата сорвала спуск «Венатора»',brief:'Без жертв',mode:'publish'});
  assert.equal(topic.status,'queued');
  await db.exec('select voc_private.shadow_tick()');assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n,1);
  let claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.tasks.length,1);assert.deepEqual(claim.jobs,[]);
  const task=claim.tasks[0];assert.equal(task.kind,'topic');assert.equal(task.brief,'Без жертв');assert.equal(task.article,null);
  assert.equal((await as(db,owner,'ai_task',{id:topic.id})).status,'running');
  assert.equal((await as(db,null,'ai_claim',{token:t})).tasks.length,0,'locked while running');
  await fails(as(db,null,'task_done',{token:t,taskId:task.taskId,result:'done',post:{title:'x'}}),'SHADOW_AI_INVALID');
  const done=await as(db,null,'task_done',{token:t,taskId:task.taskId,result:'done',post:{rubric:'win',title:'Куат горит: «Венатор» не взлетит',lead:'Лид',claim:'Верфи работают штатно',body:'А\n\nБ'}});
  let state=await as(db,owner,'ai_task',{id:topic.id});assert.equal(state.status,'done');assert.equal(state.post,done.post);
  let post=(await as(db,null,'get',{id:done.post})).post;
  assert.equal(post.image,media[0].url,'cover picked from the approved AI library by topic words');assert.equal(post.rubric,'win');assert.equal(post.author,'Информагентство КНС','a topic post is news — the editors byline');
  assert.equal((await as(db,owner,'ai_status')).today,0,'topics do not use the intercept limit');
  // Draft mode and scheduled publication.
  const draftTask=await as(db,owner,'ai_topic',{topic:'Дроиды КНС берут Кристофсис',mode:'draft',rubric:'tx'});
  claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.tasks[0].rubric,'tx');
  const d=await as(db,null,'task_done',{token:t,taskId:draftTask.id,result:'done',post:{rubric:'win',title:'Кристофсис наш',lead:'',body:'Текст'}});
  post=(await as(db,owner,'get',{id:d.post})).post;assert.equal(post.status,'draft');assert.equal(post.rubric,'tx','the editor\'s rubric wins');
  await fails(as(db,null,'get',{id:d.post}),'SHADOW_NOT_FOUND');
  const at=tomorrowMs();const sched=await as(db,owner,'ai_topic',{topic:'Завтрашняя передача',mode:'publish',publishAt:at});
  await as(db,null,'ai_claim',{token:t});const s=await as(db,null,'task_done',{token:t,taskId:sched.id,result:'done',post:{title:'Передача завтра',body:'Текст'}});
  post=(await as(db,owner,'get',{id:s.post})).post;assert.equal(post.scheduled,true);assert.ok(Math.abs(post.createdAt-at)<1000);
  // Retries with backoff, then failed after 5 attempts; the error is visible.
  const bad=await as(db,owner,'ai_topic',{topic:'Тема с ошибкой ИИ'});
  for(let i=0;i<5;i++){await db.exec("update voc_private.shadow_tasks set not_before=now()-interval '1 second'");const c=await as(db,null,'ai_claim',{token:t});assert.equal(c.tasks[0]?.taskId,bad.id,'attempt '+i);
   await as(db,null,'task_done',{token:t,taskId:bad.id,result:'retry',reason:'Квота ИИ',retryAfter:i===0?1800:0});
   if(i===0)assert.ok(Number((await db.query('select extract(epoch from not_before-now()) s from voc_private.shadow_tasks where id=$1',[bad.id])).rows[0].s)>1700);}
  state=await as(db,owner,'ai_task',{id:bad.id});assert.equal(state.status,'failed');assert.equal(state.error,'Квота ИИ');
  assert.equal((await as(db,owner,'ai_status')).tasks[0].status,'failed');
  // КНС-version of an AI editorial post: text and planet from ai_items, photo from the published post (or the item cover).
  const item=(await db.query("insert into voc_private.ai_items(body) values($1::jsonb) returning id",[JSON.stringify({title:'Республика удержала Рилот',lead:'Флот отбил атаку',paragraphs:['Абзац'],planet:'Рилот',imageId:media[1].id})])).rows[0].id;
  await fails(as(db,owner,'twin',{itemId:'00000000-0000-4000-8000-000000000000'}),'SHADOW_NOT_FOUND');
  await save(db,s=>{s.articles['ai-1']={id:'ai-1',title:'Республика удержала Рилот',lead:'Флот отбил атаку',createdAt:Date.now(),bannerImage:'https://example.org/ryloth.jpg',categoryLine:'АРМИЯ',paragraphs:['Абзац']};});
  await db.exec("update voc_private.ai_items set post_id='ai-1'");
  const twin=await as(db,owner,'twin',{itemId:item,postId:'ai-1',mode:'publish'});
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_queue where article_id='ai-1'")).rows[0].n,0,'the twin replaces the auto-intercept');
  claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.tasks[0].kind,'twin');assert.equal(claim.tasks[0].article.title,'Республика удержала Рилот');
  const tw=await as(db,null,'task_done',{token:t,taskId:twin.id,result:'done',post:{rubric:'shame',title:'Рилот: победа ценой клонов',claim:'Республика удержала Рилот',body:'Текст'}});
  post=(await as(db,null,'get',{id:tw.post})).post;assert.equal(post.sourceId,'ai-1');assert.equal(post.image,'https://example.org/ryloth.jpg');assert.equal(post.sourceTitle,'Республика удержала Рилот');
  // A twin of a scheduled (not yet published) AI post uses the AI cover and is linked once the post appears.
  const item2=(await db.query("insert into voc_private.ai_items(body) values($1::jsonb) returning id",[JSON.stringify({title:'Сенат принял бюджет флота',lead:'',paragraphs:['А'],imageId:media[1].id})])).rows[0].id;
  const twin2=await as(db,owner,'twin',{itemId:item2,mode:'publish',publishAt:tomorrowMs()});
  await as(db,null,'ai_claim',{token:t});const tw2=await as(db,null,'task_done',{token:t,taskId:twin2.id,result:'done',post:{title:'Бюджет войны',body:'Текст'}});
  post=(await as(db,owner,'get',{id:tw2.post})).post;assert.equal(post.image,media[1].url);assert.equal(post.sourceId,null);assert.equal(post.scheduled,true);
  await save(db,s=>{s.articles['ai-2']={id:'ai-2',title:'Сенат принял бюджет флота',lead:'',createdAt:Date.now(),paragraphs:['А']};});
  await db.exec("update voc_private.ai_items set post_id='ai-2' where id='"+item2+"'");await due(db);
  claim=await as(db,null,'ai_claim',{token:t});assert.deepEqual(claim.jobs,[],'no duplicate intercept of the AI post');
  assert.equal((await as(db,owner,'get',{id:tw2.post})).post.sourceId,'ai-2');
  // 40 tasks per day.
  await db.exec("insert into voc_private.shadow_tasks(kind,topic,status,created_by) select 'topic','Тема '||g,'done','"+owner+"' from generate_series(1,40) g");
  await fails(as(db,owner,'ai_topic',{topic:'Ещё одна тема'}),'SHADOW_TASK_LIMIT');
  // Deleting a rubric used by a queued task is safe.
  const r=(await as(db,owner,'rubric_save',{name:'Временная',color:'#123456'})).rubrics.find(x=>x.name==='Временная');
  await db.exec("update voc_private.shadow_tasks set rubric='"+r.id+"' where id='"+bad.id+"'");await as(db,owner,'rubric_delete',{id:r.id});
 }finally{await db.close();}
});

test('Shadow AI function: prefilter, intercept, topic and КНС-version tasks; prompts never mention AI to readers',async()=>{
 const {createShadowHandler,prefilter,shadowPost,PROMPTS}=await load();
 const topics=['war','politics','aftermath'];
 assert.equal(prefilter({title:'Тень раздора: Поровон на пороге гражданского конфликта'},'ПОЛИТИКА',topics).related,true);
 assert.equal(prefilter({title:'Кровавый разлом: столкновение картелей'},'КРИМИНАЛ',topics).related,false);
 assert.equal(prefilter({title:'«Эхо Внешнего Кольца»: новая постановка',lead:'Премьера в театре'},'СВОДКА РЕДАКЦИИ',topics).related,false);
 assert.equal(prefilter({title:'Беженцы с Форулона'},'ОБЩЕСТВО',topics).related,true);
 assert.equal(prefilter({title:'Беженцы с Форулона'},'ОБЩЕСТВО',['war']).related,false);
 assert.throws(()=>shadowPost({related:true,title:'x'}));
 assert.deepEqual(shadowPost({related:false,reason:'спорт'}),{related:false,reason:'спорт'});
 assert.equal(shadowPost({related:true,rubric:'??',title:'«Заголовок новости»',lead:'<b>Лид</b>',paragraphs:['A','','B']}).post.rubric,'');
 const sp=shadowPost({related:true,rubric:'win',title:'Заголовок новости',lead:'Лид',claim:'<i>Всё</i> по плану',paragraphs:['A','B']}).post;assert.equal(sp.body,'A\n\nB');assert.equal(sp.claim,'Всё по плану');
 for(const [name,prompt] of Object.entries(PROMPTS)){assert.match(prompt,/НИКОГДА не упоминай ИИ/,name);assert.match(prompt,/"claim"/,name);assert.match(prompt,/КНС/,name);}

 const db=await database();try{
  const media=await aiEditorial(db);
  await as(db,owner,'ai_config',{enabled:true,topics,dailyLimit:10}); // explicit opt-in (off by default since update 83)
  await save(db,s=>{s.articles.war1={id:'war1',title:'Провал операции «Ответный огонь»',lead:'Силы БСО отступают с Мар-Сары',createdAt:Date.now(),categoryLine:'АРМИЯ | МАР-САРА',bannerImage:'https://example.org/war.jpg',paragraphs:['<span class="hl-prefix">МАР-САРА —</span> Бригада отступила.']};});
  await due(db);
  const ai=[];let answer={related:true,rubric:'shame',title:'Каньоны Мар-Сары стали ловушкой',lead:'Республика бежит.',claim:'Отход по плану',paragraphs:['Абзац один.','Абзац два.']};
  const env={supabaseUrl:'https://project.supabase.co',serviceKey:'service-key',workerUrl:'https://voc-ai.someone.workers.dev',workerSecret:'s'.repeat(40),freeTierConfirmed:'true'};
  const handler=createShadowHandler({...env,fetch:async(url,options)=>{
   if(url.startsWith('https://project.supabase.co/rest/v1/rpc/voc_shadow'))return handlerFetch(db,url,options);
   assert.equal(url,'https://voc-ai.someone.workers.dev/generate');assert.equal(options.headers.Authorization,'Bearer '+'s'.repeat(40));
   ai.push(JSON.parse(options.body));return {ok:true,status:200,json:async()=>({text:'```json\n'+JSON.stringify(answer)+'\n```'})};
  }});
  const run=async()=>{const r=await handler(new Request('https://x/functions/v1/shadow-ai',{method:'POST',body:JSON.stringify({token:await token(db)})}));return {status:r.status,data:await r.json()};};
  assert.equal((await handler(new Request('https://x',{method:'POST',body:'{}'}))).status,401);
  let r=await run();assert.equal(r.status,200);assert.equal(r.data.results[0].result,'published');
  assert.equal(ai[0].system,PROMPTS.intercept);const input=JSON.parse(ai[0].prompt);assert.equal(input.label,'АРМИЯ');assert.ok(!input.text.includes('<span'));
  assert.deepEqual(input.rubrics.map(x=>x.id),['win','shame','tx','front','council','systems','fleet']);
  await live(db);
  let feed=await as(db,null,'feed');assert.equal(feed.posts[0].title,'Каньоны Мар-Сары стали ловушкой');assert.equal(feed.posts[0].claim,'Отход по плану');assert.equal(feed.posts[0].image,'https://example.org/war.jpg');
  // Culture: skipped by the prefilter, no AI call. The AI itself may reject sport.
  await save(db,s=>{s.articles.art={id:'art',title:'Премьера голоспектакля',lead:'Театр',createdAt:Date.now(),categoryLine:'КУЛЬТУРА',paragraphs:['Сцена']};});await due(db);
  r=await run();assert.equal(r.data.results[0].result,'skipped');assert.equal(ai.length,1);
  await save(db,s=>{s.articles.sport={id:'sport',title:'Битва за сектор: «Скрапперы» победили',lead:'Гравбол',createdAt:Date.now(),paragraphs:[]};});await due(db);
  answer={related:false,reason:'спорт'};r=await run();assert.equal(r.data.results[0].result,'skipped');assert.match(r.data.results[0].reason,/спорт/);
  await as(db,owner,'ai_run',{id:'art'});answer={related:true,rubric:'tx',title:'Даже театр служит пропаганде Сената',lead:'Лид',paragraphs:['Текст.']};
  r=await run();assert.equal(r.data.results[0].result,'published');assert.equal(ai.at(-1).system,PROMPTS.force);
  // Editor topic with a fixed rubric: only that rubric is offered; the cover comes from the library.
  const task=await as(db,owner,'ai_topic',{topic:'Флот КНС разгромил конвой у Куата',brief:'Венатор подбит',rubric:'win'});
  answer={related:true,rubric:'win',title:'Конвой у Куата уничтожен',lead:'Лид',claim:'Конвой дошёл',paragraphs:['Текст.']};
  r=await run();assert.equal(r.data.results[0].result,'done');assert.equal(ai.at(-1).system,PROMPTS.topic);
  const tin=JSON.parse(ai.at(-1).prompt);assert.equal(tin.topic,'Флот КНС разгромил конвой у Куата');assert.equal(tin.brief,'Венатор подбит');assert.deepEqual(tin.rubrics.map(x=>x.id),['win']);
  const st=await as(db,owner,'ai_task',{id:task.id});const post=(await as(db,null,'get',{id:st.post})).post;assert.equal(post.image,media[0].url);
  // КНС-version from the AI editorial draft.
  const item=(await db.query("insert into voc_private.ai_items(body) values($1::jsonb) returning id",[JSON.stringify({title:'Республика удержала Рилот',lead:'Флот отбил атаку',paragraphs:['<b>Абзац</b>'],imageId:media[1].id})])).rows[0].id;
  await as(db,owner,'twin',{itemId:item,mode:'draft'});
  answer={related:true,rubric:'shame',title:'Рилот: победа ценой клонов',lead:'',claim:'Республика удержала Рилот',paragraphs:['Текст.']};
  r=await run();assert.equal(r.data.results[0].result,'done');assert.equal(ai.at(-1).system,PROMPTS.twin);
  assert.equal(JSON.parse(ai.at(-1).prompt).text,'Абзац');
  // Rewrite and the daily issue, with the editors' canon.
  await as(db,owner,'ai_settings',{canon:'Канцлер — тайный ситх.'});
  const rw=await as(db,owner,'ai_rewrite',{id:post.id,notes:'Злее'});
  answer={related:true,rubric:'win',title:'Конвой у Куата: позор Сената',lead:'Лид',claim:'Конвой дошёл',paragraphs:['Злее.']};
  r=await run();assert.equal(r.data.results[0].result,'done');assert.equal(ai.at(-1).system,PROMPTS.rewrite);
  let rin=JSON.parse(ai.at(-1).prompt);assert.equal(rin.notes,'Злее');assert.equal(rin.post.title,'Конвой у Куата уничтожен');assert.equal(rin.canon,'Канцлер — тайный ситх.');
  assert.equal((await as(db,null,'get',{id:post.id})).post.title,'Конвой у Куата: позор Сената');assert.equal((await as(db,owner,'ai_task',{id:rw.id})).status,'done');
  await as(db,owner,'ai_daily_now');answer={related:true,rubric:'win',title:'Раксус встречает новых союзников',lead:'',paragraphs:['Текст.']};
  r=await run();assert.equal(ai.at(-1).system,PROMPTS.daily);rin=JSON.parse(ai.at(-1).prompt);assert.ok(rin.direction);assert.ok(rin.recent.includes('Конвой у Куата: позор Сената'));
  // Quota exhausted: the task waits 30 min, the error is visible to editors, nothing else is spent.
  const quotaTask=await as(db,owner,'ai_topic',{topic:'Тема при исчерпанной квоте'});
  const calls=[];const quota=createShadowHandler({...env,fetch:async(url,options)=>{if(url.includes('workers.dev')){calls.push(url);return {ok:false,status:429};}return handlerFetch(db,url,options);}});
  r=await quota(new Request('https://x',{method:'POST',body:JSON.stringify({token:await token(db)})}));
  assert.equal((await r.json()).results[0].result,'retry');assert.equal(calls.length,1);
  assert.match((await as(db,owner,'ai_status')).lastError,/Квота/);
  assert.ok(Number((await db.query('select extract(epoch from not_before-now()) s from voc_private.shadow_tasks where id=$1',[quotaTask.id])).rows[0].s)>1700);
  // Not configured: clear message, nothing published.
  await db.exec("update voc_private.shadow_tasks set not_before=now()-interval '1 second'");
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

test('Shadow SQL v3: КНС-version waits for the Голос Корусанта post (+5 min), same photo, lie card per post, rewrite/replace, daily issue, own media, settings',async()=>{
 const db=await database();try{
  const media=await aiEditorial(db);const t=await token(db);
  await as(db,owner,'ai_config',{enabled:false,topics:['war'],dailyLimit:5});
  // «Ложь Республики»: on/off and own label per publication, also in a normal rubric.
  await fails(as(db,owner,'save',{rubric:'win',title:'Победа',claimLabel:'x'.repeat(41)}),'SHADOW_INVALID_TEXT');
  let p=(await as(db,owner,'save',{rubric:'win',title:'Победа при Рилоте',claim:'Республика: «мы победили»',claimOn:true,claimLabel:'Брехня Сената'})).post;
  assert.equal(p.claimOn,true);assert.equal(p.claimLabel,'Брехня Сената');
  p=(await as(db,owner,'save',{id:p.id,revision:p.revision,rubric:'win',title:'Победа при Рилоте',claim:'Республика: «мы победили»',claimOn:false,claimLabel:''})).post;
  assert.equal(p.claimOn,false);assert.equal(p.claim,'Республика: «мы победили»','the text is kept when the card is hidden');
  // КНС-version from the AI editorial block: waits for the main post, then goes out 5 minutes after it.
  const item=(await db.query("insert into voc_private.ai_items(body) values($1::jsonb) returning id",[JSON.stringify({title:'Республика удержала Рилот',lead:'Флот отбил атаку',paragraphs:['Абзац'],imageId:media[1].id})])).rows[0].id;
  assert.deepEqual(JSON.parse(JSON.stringify(await as(db,owner,'twin_get',{itemId:item}))).post,null);
  const tw=await as(db,owner,'twin',{itemId:item,mode:'wait',brief:'Злее про клонов'});
  assert.equal((await as(db,owner,'twin',{itemId:item,mode:'wait'})).id,tw.id,'no duplicate while it is being written');
  let claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.tasks[0].brief,'Злее про клонов');assert.equal(claim.tasks[0].article.title,'Республика удержала Рилот');
  await as(db,null,'task_done',{token:t,taskId:tw.id,result:'done',post:{rubric:'shame',title:'Рилот: победа ценой клонов',claim:'Республика удержала Рилот',body:'Текст'}});
  let g=await as(db,owner,'twin_get',{itemId:item});assert.equal(g.post.status,'waiting');assert.equal(g.post.imageSame,true);assert.equal(g.post.image,media[1].url);assert.equal(g.task.status,'done');
  assert.equal(g.post.claimOn,true);assert.equal(g.post.body,'Текст');
  assert.equal((await as(db,null,'feed')).posts.length,1,'waiting posts are hidden');await fails(as(db,null,'get',{id:g.post.id}),'SHADOW_NOT_FOUND');
  // The editor fixes the КНС text before the main post goes out; status stays «waiting».
  let w=(await as(db,owner,'save',{id:g.post.id,revision:g.post.revision,rubric:'shame',title:'Рилот: правда о победе',body:'Новый текст',claim:'Удержали',claimOn:true,claimLabel:'',status:'waiting',image:g.post.image})).post;
  assert.equal(w.status,'waiting');assert.equal(w.imageSame,true);
  await db.exec('select voc_private.shadow_tick()');assert.equal((await as(db,owner,'twin_get',{itemId:item})).post.status,'waiting','main post not out yet');
  const at=Date.now()-60e3;
  await save(db,s=>{s.articles['ai-1']={id:'ai-1',title:'Республика удержала Рилот',lead:'Флот отбил атаку',createdAt:at,bannerImage:'https://example.org/ryloth.jpg',categoryLine:'АРМИЯ',paragraphs:['Абзац']};});
  await db.exec("update voc_private.ai_items set post_id='ai-1' where id='"+item+"'");
  await db.exec('select voc_private.shadow_tick()');
  g=await as(db,owner,'twin_get',{itemId:item});assert.equal(g.post.status,'published');assert.equal(g.post.sourceId,'ai-1');
  assert.equal(g.post.image,'https://example.org/ryloth.jpg','same photo as the published post');assert.equal(g.post.title,'Рилот: правда о победе');
  assert.ok(Math.abs(g.post.createdAt-(at+300e3))<2000,'5 minutes after the main post');assert.equal(g.post.scheduled,true);
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_queue where article_id='ai-1'")).rows[0].n,0,'no auto-intercept on top');
  // An own photo is kept (not replaced by the main photo).
  const item2=(await db.query("insert into voc_private.ai_items(body,post_id) values($1::jsonb,null) returning id",[JSON.stringify({title:'Сенат принял бюджет',lead:'',paragraphs:['А']})])).rows[0].id;
  const tw2=await as(db,owner,'twin',{itemId:item2,mode:'wait'});await as(db,null,'ai_claim',{token:t});
  await as(db,null,'task_done',{token:t,taskId:tw2.id,result:'done',post:{title:'Бюджет войны',body:'Текст'}});
  g=await as(db,owner,'twin_get',{itemId:item2});
  await as(db,owner,'save',{id:g.post.id,revision:g.post.revision,rubric:g.post.rubric,title:g.post.title,body:'Текст',status:'waiting',image:'https://example.org/own.jpg'});
  await save(db,s=>{s.articles['ai-2']={id:'ai-2',title:'Сенат принял бюджет',lead:'',createdAt:Date.now(),bannerImage:'https://example.org/senate.jpg',paragraphs:['А']};});
  await db.exec("update voc_private.ai_items set post_id='ai-2' where id='"+item2+"'");await db.exec('select voc_private.shadow_tick()');
  g=await as(db,owner,'twin_get',{itemId:item2});assert.equal(g.post.image,'https://example.org/own.jpg');assert.equal(g.post.status,'published');
  // Asking again rewrites the same КНС-version (no second post).
  const again=await as(db,owner,'twin',{itemId:item2,mode:'wait',brief:'Короче'});claim=await as(db,null,'ai_claim',{token:t});
  assert.equal(claim.tasks[0].post.title,'Бюджет войны');
  await as(db,null,'task_done',{token:t,taskId:again.id,result:'done',post:{title:'Бюджет войны: коротко',body:'Коротко'}});
  assert.equal((await db.query("select count(*)::int n from public.voc_shadow_posts where source_item=$1",[item2])).rows[0].n,1);
  assert.equal((await as(db,owner,'twin_get',{itemId:item2})).post.title,'Бюджет войны: коротко');
  // «Переработать с ИИ» keeps id, photo and status; new revision.
  await fails(as(db,owner,'ai_rewrite',{id:p.id,notes:'x'}),'SHADOW_INVALID_TEXT');
  const rw=await as(db,owner,'ai_rewrite',{id:p.id,notes:'Добавь про дроидов'});claim=await as(db,null,'ai_claim',{token:t});
  assert.equal(claim.tasks[0].kind,'rewrite');assert.equal(claim.tasks[0].brief,'Добавь про дроидов');assert.equal(claim.tasks[0].post.title,'Победа при Рилоте');
  await as(db,null,'task_done',{token:t,taskId:rw.id,result:'done',post:{title:'Победа при Рилоте: дроиды',body:'Про дроидов'}});
  let q=(await as(db,owner,'get',{id:p.id})).post;assert.equal(q.title,'Победа при Рилоте: дроиды');assert.equal(q.revision,p.revision+1);assert.equal(q.rubric,'win');assert.equal(q.claimOn,false);
  // Daily issue: settings, the tick creates one task per day after the hour, «Заменить» gives a new topic for the same post.
  await fails(as(db,owner,'ai_settings',{dailyHour:24}),'SHADOW_INVALID_TEXT');
  await as(db,owner,'ai_settings',{dailyEnabled:true,dailyHour:0,dailyMode:'draft',canon:'Граф Дуку жив.'});
  let st=await as(db,owner,'ai_status');assert.equal(st.daily.enabled,true);assert.equal(st.daily.hour,0);assert.equal(st.daily.canon,'Граф Дуку жив.');assert.equal(st.daily.today,null);
  await db.exec('select voc_private.shadow_tick()');await db.exec('select voc_private.shadow_tick()');
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_tasks where kind='daily'")).rows[0].n,1,'once a day');
  claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.tasks[0].kind,'daily');assert.equal(claim.canon,'Граф Дуку жив.');assert.ok(claim.recent.includes('Победа при Рилоте: дроиды'));
  const daily=await as(db,null,'task_done',{token:t,taskId:claim.tasks[0].taskId,result:'done',post:{rubric:'win',title:'Верфи Джеонозиса спустили новый флот',body:'Текст'}});
  q=(await as(db,owner,'get',{id:daily.post})).post;assert.equal(q.status,'draft','daily mode «draft»');assert.equal(q.image,media[0].url,'cover from the library');
  st=await as(db,owner,'ai_status');assert.equal(st.daily.today.post,daily.post);assert.equal(st.daily.today.status,'done');
  const rep=await as(db,owner,'ai_replace',{id:daily.post});claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.tasks[0].replace,true);
  await as(db,null,'task_done',{token:t,taskId:rep.id,result:'done',post:{title:'Раксус принял новых союзников',body:'Текст'}});
  q=(await as(db,owner,'get',{id:daily.post})).post;assert.equal(q.title,'Раксус принял новых союзников');assert.equal(q.image,media[0].url);
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_tasks where kind='daily' and post_id is null")).rows[0].n,1);
  const now=await as(db,owner,'ai_daily_now');assert.equal(now.status,'queued');
  // Own illustrations: add, search together with the AI library, delete.
  await fails(as(db,helper,'media_add',{url:'https://example.org/x.jpg',title:'Дроид'}),'SHADOW_EDITOR_REQUIRED');
  await fails(as(db,owner,'media_add',{url:'data:image/png;base64,AA',title:'Дроид'}),'SHADOW_INVALID_IMAGE');
  await as(db,owner,'media_add',{url:'https://example.org/b2.jpg',title:'Боевой дроид B2',tags:'дроид армия'});
  let m=await as(db,owner,'media',{q:'дроид'});assert.deepEqual(m.items.map(x=>x.url),['https://example.org/b2.jpg','https://lumiere.example/droids.jpg']);assert.equal(m.items[0].own,true);
  assert.ok(!(await as(db,owner,'media')).items.some(x=>x.url.includes('hidden')),'only approved AI media');
  await as(db,owner,'media_delete',{id:m.items[0].id});assert.equal((await as(db,owner,'media',{q:'дроид'})).items.length,1);
  // Main-site publication with a «lie»: stored privately, intercepted even with the auto-intercept off, the editor's claim wins.
  await as(db,owner,'ai_config',{enabled:false,topics:['war'],dailyLimit:5});
  await fails(as(db,owner,'claim_set',{title:'Парад',claim:'x'.repeat(601)}),'SHADOW_INVALID_TEXT');
  await as(db,owner,'claim_set',{title:'  Парад  на Корусанте ',claim:'Все системы ликуют',label:'Сказки Сената'});
  await save(db,s=>{s.articles.parade={id:'parade',title:'Парад на Корусанте',lead:'Праздник',createdAt:Date.now(),paragraphs:['Текст']};
   s.articles.other={id:'other',title:'Другая новость',lead:'',createdAt:Date.now(),paragraphs:['Текст']};});
  assert.deepEqual((await db.query('select article_id,force from voc_private.shadow_queue order by 1')).rows,[{article_id:'parade',force:true}]);
  assert.ok(!JSON.stringify(await room(db)).includes('Все системы ликуют'),'the claim is not in the public site state');
  await db.exec("update voc_private.shadow_tasks set status='done' where status='queued'");
  await due(db);claim=await as(db,null,'ai_claim',{token:t});assert.equal(claim.jobs[0].officialClaim,'Все системы ликуют');
  await as(db,null,'ai_done',{token:t,articleId:'parade',result:'published',post:{rubric:'tx',title:'Парад на костях',claim:'другое',body:'Текст'}});
  q=(await as(db,owner,'posts')).posts.find(x=>x.sourceId==='parade');assert.equal(q.claim,'Все системы ликуют');assert.equal(q.claimOn,true);assert.equal(q.claimLabel,'Сказки Сената');
  // Set after publishing: queued right away.
  await save(db,s=>{s.articles.late={id:'late',title:'Поздняя новость',lead:'',createdAt:Date.now(),paragraphs:['Текст']};});
  await as(db,owner,'claim_set',{title:'Поздняя новость',claim:'Всё хорошо'});
  assert.equal((await db.query("select force from voc_private.shadow_queue where article_id='late'")).rows[0].force,true);
  // Uploads: shadow editors may write into voc-images/shadow/<uid>.
  await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  assert.equal((await db.query('select public.voc_shadow_storage() ok')).rows[0].ok,true);await db.exec('reset role');
 }finally{await db.close();}
});

test('Shadow bundle for the Supabase editor matches the sources',()=>{
 const before=fs.readFileSync('cloud/shadow-ai.ts','utf8');
 require('node:child_process').execFileSync('python3',['scripts/build-news-bot.py']);
 assert.equal(fs.readFileSync('cloud/shadow-ai.ts','utf8'),before,'run python3 scripts/build-news-bot.py');
 assert.ok(!/^import /m.test(before)&&before.includes('Deno.serve(handler)'));
 assert.ok(!/^export /m.test(before));
});

test('Easter egg (update 79): no 5-click or «кнс» typing shortcut — only the logo glitch and the ticker «news»',()=>{
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM('<!doctype html><body><span id="siteTitle">VOICE OF CORUSCANT</span><input id="f"></body>',{runScripts:'outside-only',url:'https://x.test/',pretendToBeVisual:true});
 const w=dom.window;w.eval(fs.readFileSync('vendor/signal-egg.js','utf8'));try{
 const logo=w.document.getElementById('siteTitle');const click=()=>logo.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true}));
 const egg=()=>w.document.querySelector('.voc-egg');
 for(let i=0;i<10;i++)click();assert.equal(egg(),null,'quick clicks do nothing');
 const key=k=>w.document.body.dispatchEvent(new w.KeyboardEvent('keydown',{key:k,bubbles:true}));
 for(const k of 'кнсcisryc')key(k);assert.equal(egg(),null,'typing does nothing');
 w.VocSignalEgg.flicker();click();assert.ok(egg(),'a click during the logo glitch');assert.equal(egg().querySelector('a').getAttribute('href'),'breach.html');
 }finally{w.close();}
});

// Mock of VocCloudSync.shadow for the page (v2 API).
function shadowMock(opts){
 const calls=[];const now=Date.now();
 const rubrics=[{id:'win',name:'Победы Конфедерации',icon:'⚔',color:'#4a6cf7',kind:'feed',block:'summary'},{id:'shame',name:'Позор Республики',icon:'✖',color:'#ff2a3d',kind:'lies',block:'events'},{id:'r-fleet',name:'Сводки флота',icon:'🚀',color:'#35f59a',kind:'feed',block:'events'}];
 const posts=[{id:'sh-1',rubric:'win',title:'Мар-Сара устояла',lead:'Лид <img src=x onerror=alert(1)>',image:'https://example.org/a.jpg',author:'Служба перехвата КНС',claim:'',sourceId:'war1',sourceTitle:'Провал операции',createdAt:now-60e3,updatedAt:now,revision:1,status:'published',pinned:true,important:true,urgent:false,scheduled:false,intercepted:true},
  {id:'sh-2',rubric:'shame',title:'Флот бежал с Абрегадо',lead:'Правда о бегстве',image:'',author:'Служба перехвата КНС',claim:'Флот планово перегруппировался',claimOn:true,claimLabel:'',sourceId:'war2',sourceTitle:'Перегруппировка флота',createdAt:now-120e3,updatedAt:now,revision:3,status:'published',pinned:false,important:false,urgent:true,scheduled:false,intercepted:true},
  {id:'sh-4',rubric:'win',title:'Дроиды взяли Кашиик',lead:'Плацдарм наш',image:'https://example.org/c.jpg',author:'Информагентство КНС',claim:'',createdAt:now-180e3,updatedAt:now,revision:1,status:'published',intercepted:false},
  {id:'sh-5',rubric:'r-fleet',title:'Верфи Джеонозиса работают',lead:'Новые дроиды',image:'',author:'Информагентство КНС',claim:'',createdAt:now-240e3,updatedAt:now,revision:1,status:'published',intercepted:false},
  {id:'sh-6',rubric:'shame',title:'Сенат прячет потери',lead:'Цифры с фронта',image:'',author:'Информагентство КНС',claim:'Потерь нет',claimOn:true,claimLabel:'',createdAt:now-300e3,updatedAt:now,revision:1,status:'published',intercepted:false}];
 const site={summaryTitle:'Сводка редакций',eventsTitle:'Хроника фронта',brandOld:'Голос Корусанта',brandOldNote:'там вам лгут',brandNew:'Голос Свободы',kicker:'ПРЕСС-СЛУЖБА',subtitle:'Правда без цензуры.',alert:'⚠ ПЕРЕХВАТ',stamp:'',tickerLabel:'ПРАВДА',tickerText:'Сенат лжёт\nФлот бежит',author:'Служба перехвата КНС'};
 let taskPolls=0;
 const pingRoles=[{id:'1562842147747659897',name:'Гражданин Конфедерации'},{id:'1234567890123456789',name:'Флот КНС'}];
 const shadowPing=opts.pings?async(action,data)=>{calls.push(['ping:'+action,data]);
  if(opts.pings==='missing')throw Object.assign(Error('Выбор пинга ещё не подключён'),{pingMissing:true});
  if(action==='roles')return {enabled:true,roles:pingRoles,defaultRole:'',isOwner:true};
  if(action==='publish')return {post:{...posts[0],...data.post,id:'sh-new',revision:1},ping:data.ping};
  if(action==='roles_save')return {enabled:true,roles:data.roles,defaultRole:data.defaultRole,isOwner:true};
 }:undefined;
 const VocCloudSync=(config,hooks)=>({shadowPing,start:async()=>{if(opts.canEdit)hooks.user({key:owner});},shadow:async(action,data)=>{calls.push([action,data]);
  if(action==='feed')return {posts:data.rubric?posts.filter(p=>p.rubric===data.rubric):data.kind==='news'?posts.filter(p=>!p.intercepted||p.pinned):data.kind==='intercept'?posts.filter(p=>p.intercepted):posts,
   ...(data.kind==='news'?{intercepts:posts.filter(p=>p.intercepted&&!p.pinned)}:{}),more:false,canEdit:opts.canEdit,isOwner:opts.canEdit,version:2,site,rubrics,urgent:{id:'sh-2',title:'Флот бежал с Абрегадо'},important:[{id:'sh-1',title:'Мар-Сара устояла'}],front:[{id:1,text:'Абрегадо: флот Республики отходит',at:now}]};
  if(action==='get'){const p=posts.find(x=>x.id===data.id);return {post:{...p,body:'Первый абзац.\n\nВторой абзац.',sourceLead:'Силы БСО отступают',...(opts.extra||{})},canEdit:opts.canEdit,rubrics,
   related:posts.filter(x=>x.id!==data.id).slice(0,3)};}
  if(action==='republic_get'&&opts.republicGet)return opts.republicGet;
  if(action==='posts')return {posts:[{...posts[0]},{id:'sh-3',rubric:'win',title:'Черновик о Куате',lead:'',image:'',status:'draft',createdAt:now,revision:1}],more:false};
  if(action==='republic')return {items:[{id:'war1',title:'Провал операции',label:'АРМИЯ',createdAt:1,image:'',intercepted:true,queued:false}]};
  if(action==='ai_status')return {enabled:true,topics:['war'],dailyLimit:10,today:1,queue:0,lastError:null,log:[],isOwner:true,
   daily:{enabled:true,hour:8,mode:'publish',canon:'Дуку жив.',today:{id:'t-d',status:'done',post:'sh-1'}},tasks:[{id:'t-9',kind:'daily',topic:'Верфи Джеонозиса',status:'done',mode:'publish',post:'sh-1',at:now},{id:'t-0',kind:'twin',topic:'Республика удержала Рилот',status:'done',mode:'publish',post:'sh-1',at:now}]};
  if(action==='ai_topic')return {id:'t-1',status:'queued'};
  if(action==='ai_task'){taskPolls++;return taskPolls<2?{id:'t-1',status:'running'}:{id:'t-1',status:'done',post:'sh-1'};}
  if(action==='save')return {post:{...posts[0],...data,revision:2}};
  if(action==='media')return {items:[{url:'https://lumiere.example/venator.jpg',title:'Venator',own:false},{id:7,url:'https://example.org/b2.jpg',title:'Дроид B2',tags:'дроид',own:true}]};
  if(action==='ai_rewrite'||action==='ai_daily_now')return {id:'t-2',status:'queued'};
  if(action.startsWith('rubric_'))return {rubrics};
  if(action==='site_save')return {site:{...site,...data}};
  if(action==='editors')return {editors:[],owner:'Dofri Sanders'};
  return {ok:true};}});
 return {calls,VocCloudSync};
}
function shadowPage(hash,opts){
 const {JSDOM}=require('jsdom');const html=fs.readFileSync('signal.html','utf8');
 const dom=new JSDOM(html.replace(/<script[^>]*src=[^>]*><\/script>/g,''),{runScripts:'outside-only',url:'https://x.test/signal.html'+hash,pretendToBeVisual:true});
 const w=dom.window;w.scrollTo=()=>{};w.confirm=()=>true;w.sessionStorage.setItem('voc_shadow_boot','1');if(opts.fetch)w.fetch=opts.fetch;
 const mock=shadowMock(opts);w.VOC_SYNC_CONFIG={supabase:{url:'https://p.supabase.co',publishableKey:'k'}};w.VocCloudSync=mock.VocCloudSync;
 if(!opts.noRich)w.eval(fs.readFileSync('vendor/shadow-rich.js','utf8'));
 w.eval(fs.readFileSync('signal-page.js','utf8'));
 return {w,d:w.document,calls:mock.calls};
}
const tick=ms=>new Promise(r=>setTimeout(r,ms));
const click=(d,text)=>{const b=[...d.querySelectorAll('button')].find(x=>x.textContent.trim()===text);assert.ok(b,'button '+text);b.click();};

test('Shadow page: guests see a live CIS channel — look from settings, dynamic rubrics, lie-vs-truth, urgent banner, sidebar; no AI labels; noindex',async()=>{
 const html=fs.readFileSync('signal.html','utf8');
 assert.match(html,/<meta name="robots" content="noindex,nofollow,noarchive">/);
 assert.ok(!fs.readFileSync('index.html','utf8').includes('href="signal.html"'),'no visible link on the main site');
 for(const file of ['signal.html','signal-page.js','signal.css'])assert.ok(!/b-ai|ИИ-перехват|🤖/.test(fs.readFileSync(file,'utf8')),file+': no AI badge or author');
 const {w,d,calls}=shadowPage('',{canEdit:false});await tick(30);
 try{
  assert.equal(d.getElementById('siteBrandNew').textContent,'Голос Свободы');assert.equal(d.getElementById('siteStamp').hidden,true);
  assert.equal(d.getElementById('tickerLabel').textContent,'ПРАВДА');assert.match(d.getElementById('ticker').textContent,/Сенат лжёт.*Флот бежит/);
  assert.equal(d.getElementById('siteBrandOld').textContent,'Голос Корусанта');assert.equal(d.getElementById('siteBrandNote').textContent,'там вам лгут');
  assert.equal(d.getElementById('siteBrandNote').hidden,false);assert.match(d.querySelector('.alert').textContent,/ПЕРЕХВАТ/);
  assert.ok(d.getElementById('siteBrandNew').classList.contains('glitch'),'the glitch stays');
  // Small «взлом» link, prominent «Кантина КНС».
  assert.ok(d.getElementById('hackMain').classList.contains('hack-mini'));assert.ok(d.getElementById('cantinaLink').classList.contains('hack-strip'));
  assert.deepEqual([...d.querySelectorAll('.tabs .tab')].map(b=>b.textContent),['◆ Главная','⚡ Перехвачено','⚔ Победы Конфедерации','✖ Позор Республики','🚀 Сводки флота']);
  assert.equal(calls.find(c=>c[0]==='feed')[1].kind,'news','the front page asks for news; intercepts come as their own block');
  // Front page of «Вестник»: the main story full width → editors' news → intercepts («досье») → chronicle. No carousels.
  assert.equal(d.querySelector('.car'),null);assert.equal(d.querySelector('.lead-card'),null);
  const hero=d.querySelector('.hero');assert.equal(hero.querySelector('h2').textContent,'Мар-Сара устояла');assert.match(hero.textContent,/ГЛАВНОЕ.*ПЕРЕХВАТ У РЕСПУБЛИКИ/);
  assert.equal(d.querySelector('img[src=x]'),null,'text is never parsed as HTML');
  assert.deepEqual([...d.querySelectorAll('.sec-h')].map(x=>x.textContent),['◆ СВОДКА РЕДАКЦИЙ','⚡ ПЕРЕХВАЧЕНО У РЕСПУБЛИКИ','▸ ХРОНИКА ФРОНТА']);
  assert.deepEqual([...d.querySelectorAll('#secNews h3')].map(x=>x.textContent),['Дроиды взяли Кашиик']);
  assert.equal(d.querySelector('#secNews .b-int'),null,'news never carry the ПЕРЕХВАЧЕНО badge');
  assert.deepEqual([...d.querySelectorAll('#secIntercepts .file h3')].map(x=>x.textContent),['Флот бежал с Абрегадо']);
  const file=d.querySelector('#secIntercepts .file');assert.equal(file.querySelector('.file-was s').textContent,'Флот планово перегруппировался');
  assert.equal(file.querySelector('.file-was .x').textContent,'ЛОЖЬ');assert.match(file.querySelector('.file-bar').textContent,/ПЕРЕХВАТ #2/);
  assert.deepEqual([...d.querySelectorAll('#secChron .chron-row h3')].map(x=>x.textContent),['Верфи Джеонозиса работают','Сенат прячет потери']);
  assert.match(d.querySelectorAll('#secChron .chron-row')[1].querySelector('.lead-lie').textContent,/РЕСПУБЛИКА ЗАЯВЛЯЕТ: Потерь нет — ЛОЖЬ/);
  // «Все перехваты» — the intercept tab.
  click(d,'Все перехваты →');await tick(30);assert.equal(calls.filter(c=>c[0]==='feed').pop()[1].kind,'intercept');
  assert.deepEqual([...d.querySelectorAll('.file h3')].map(x=>x.textContent),['Мар-Сара устояла','Флот бежал с Абрегадо']);assert.equal(d.querySelector('.hero'),null);
  d.querySelector('.tabs .tab:nth-child(4)').click();await tick(30);
  const lies=[...d.querySelectorAll('.lie')];assert.equal(lies.length,2);const lie=lies[0];assert.equal(lie.querySelector('.said p').textContent,'Флот планово перегруппировался');
  assert.match(lie.querySelector('.said').textContent,/РЕСПУБЛИКА ЗАЯВЛЯЕТ.*ЛОЖЬ/);assert.match(lie.querySelector('.truth').textContent,/ПЕРЕХВАЧЕНО.*Флот бежал с Абрегадо/);
  assert.match(lies[1].querySelector('.truth').textContent,/^ПРАВДА.*Сенат прячет потери/,'news with a lie block: «ПРАВДА», not «ПЕРЕХВАЧЕНО»');
  assert.match(d.querySelector('.urgent').textContent,/СРОЧНАЯ ПЕРЕДАЧА.*Флот бежал с Абрегадо/);
  assert.match(d.getElementById('side').textContent,/САМОЕ ВАЖНОЕ.*Мар-Сара устояла.*СВОДКА С ФРОНТА.*Абрегадо/);
  assert.ok(!/Позорный столб/i.test(d.body.textContent));
  assert.ok(!d.querySelector('.tab.ed'),'no editor tab for guests');
  assert.ok(!/(^|[^А-Яа-яЁё])ИИ([^А-Яа-яЁё]|$)|нейросет|\bAI\b/.test(d.body.textContent),'readers never see AI wording');
  d.querySelector('.urgent').click();await tick(30);
  assert.equal(d.querySelector('.article h1').textContent,'Флот бежал с Абрегадо');
  assert.match(d.querySelector('.article .kind').textContent,/ПЕРЕХВАЧЕНО У РЕСПУБЛИКИ/);assert.ok(d.querySelector('.kind.k-int'));
  assert.equal(d.querySelector('.lie-head .said p').textContent,'Флот планово перегруппировался');
  assert.equal(d.querySelectorAll('.article .body p').length,2);assert.match(d.querySelector('.byline').textContent,/^📡 Служба перехвата КНС · перехвачено /);
  assert.equal(d.querySelector('.cmp h3').textContent,'Перегруппировка флота');assert.equal(d.querySelector('.cmp a').getAttribute('href'),'index.html?post=war2');
  assert.equal(d.querySelector('.also .sec-h').textContent,'ЧИТАЙТЕ ТАКЖЕ');
  assert.deepEqual([...d.querySelectorAll('.also-card h3')].map(x=>x.textContent),['Мар-Сара устояла','Дроиды взяли Кашиик','Верфи Джеонозиса работают']);
  d.querySelectorAll('.also-card')[1].click();await tick(30);
  assert.equal(d.querySelector('.article h1').textContent,'Дроиды взяли Кашиик');assert.ok(d.querySelector('.kind.k-news'));assert.match(d.querySelector('.kind').textContent,/НОВОСТИ РЕДАКЦИИ/);
  assert.equal(d.querySelector('.article > .meta .b-int'),null,'no ПЕРЕХВАЧЕНО on the editors\' news');assert.ok(d.querySelector('.also .b-int'),'related intercepts keep their badge');assert.match(d.querySelector('.byline').textContent,/^✍ Информагентство КНС · /);
  assert.equal(d.querySelector('.cmp'),null);
  assert.ok(!d.querySelector('.art-tools'),'guests cannot edit');
  assert.ok(!/(^|[^А-Яа-яЁё])ИИ([^А-Яа-яЁё]|$)|нейросет/.test(d.body.textContent),'no AI wording on the post either');
 }finally{w.close();}
});

test('Shadow page: editor console — edit with revision, pin/urgent, cover library, AI topic with progress, rubrics, look',async()=>{
 const {w,d,calls}=shadowPage('#editor',{canEdit:true});await tick(40);
 try{
  assert.ok(d.querySelector('.tab.ed'));const view=()=>d.getElementById('view').textContent;
  assert.match(view(),/Публикации Республики/);assert.match(view(),/уже перехвачено/);assert.match(view(),/ЧЕРНОВИК/);
  assert.deepEqual([...d.querySelectorAll('.subtabs .tab')].map(b=>b.textContent),['✎ Публикации','✦ ИИ-редакция','▦ Рубрики','◧ Оформление','📡 Автоперехват','🔑 Доступ']);
  // Edit an intercepted post: flags, cover from the library, save with its revision.
  click(d,'Править');await tick(30);
  const title=d.querySelector('.pane input[maxlength="180"]');assert.equal(title.value,'Мар-Сара устояла');
  title.value='Исправленный заголовок';title.dispatchEvent(new w.Event('input'));
  const flags=[...d.querySelectorAll('.flags input')];assert.deepEqual(flags.map(f=>f.checked),[true,true,false]);flags[2].checked=true;
  click(d,'🖼 Databank и библиотека');await tick(30);assert.equal(calls.filter(c=>c[0]==='media').pop()[1].q,'');d.querySelector('.gallery button').click();
  assert.equal(d.querySelector('.pane input[type=url]').value,'https://lumiere.example/venator.jpg');
  click(d,'Сохранить');await tick(30);
  const saved=calls.filter(c=>c[0]==='save').pop()[1];
  assert.deepEqual([saved.id,saved.revision,saved.title,saved.urgent,saved.pinned,saved.status,saved.image,saved.claimOn,saved.claimLabel],['sh-1',1,'Исправленный заголовок',true,true,'published','https://lumiere.example/venator.jpg',false,'']);
  // «Ложь Республики» on any post, with its own label; «Переработать с ИИ».
  click(d,'Править');await tick(30);
  const lieOn=[...d.querySelectorAll('.flag-line input')][0];assert.equal(d.querySelector('.lie-edit').hidden,true);
  lieOn.checked=true;lieOn.dispatchEvent(new w.Event('change'));assert.equal(d.querySelector('.lie-edit').hidden,false);
  d.querySelector('.lie-edit input').value='Брехня Сената';d.querySelector('.lie-edit textarea').value='Всё по плану';
  click(d,'Сохранить');await tick(30);
  const lie=calls.filter(c=>c[0]==='save').pop()[1];assert.deepEqual([lie.claimOn,lie.claimLabel,lie.claim],[true,'Брехня Сената','Всё по плану']);
  click(d,'Править');await tick(30);d.querySelector('.ai-tools textarea').value='Злее';click(d,'✦ Переработать');await tick(20);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c=>c[0]==='ai_rewrite')[1])),{id:'sh-1',notes:'Злее'});
  // A "lie" rubric shows the claim field.
  click(d,'＋ Новая публикация');await tick(10);const rub=d.querySelector('.pane select');rub.value='shame';rub.dispatchEvent(new w.Event('change'));
  assert.equal(d.querySelector('.pane textarea[maxlength="600"]').closest('div').hidden,false);
  // AI topic: sent, then progress, then the published post opens.
  click(d,'✦ ИИ-редакция');await tick(30);assert.match(view(),/Республика удержала Рилот/);assert.match(view(),/КНС-версия/);
  assert.doesNotMatch(view(),/Ежедневный выпуск.*включён · в 08:00 CRS/);assert.match(view(),/События недели/);assert.match(view(),/Верфи Джеонозиса/);assert.ok(!/14 дней/.test(view()),'no 14-day plan');
  assert.equal(d.querySelector('.pane textarea[maxlength="6000"]').value,'Дуку жив.');
  d.querySelector('.pane textarea[maxlength="6000"]').value='Гривус командует флотом.';click(d,'Сохранить');await tick(30);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c=>c[0]==='ai_settings')[1])),{canon:'Гривус командует флотом.',dailyEnabled:false,dailyHour:8,dailyMode:'publish'});
  await tick(20);assert.match(view(),/Дроид B2/,'own library');assert.ok(d.querySelector('.lib-item'));
  d.querySelector('.pane input[maxlength="300"]').value='Диверсия на верфях Куата';click(d,'Подготовить черновик');await tick(30);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c=>c[0]==='ai_topic')[1])),{topic:'Диверсия на верфях Куата',brief:'',rubric:'',mode:'draft'});
  await tick(2200);assert.match(d.querySelector('.task-st').textContent,/пишет/);
  await tick(3200);assert.notEqual(w.location.hash,'#post=sh-1','draft does not open a public post');
  // Rubrics and the look.
  w.location.hash='#editor';await tick(20);click(d,'▦ Рубрики');await tick(10);
  assert.equal(d.querySelectorAll('.rub-row').length,4,'3 rubrics + the new-rubric row');
  assert.equal(d.querySelectorAll('.rub-row')[0].querySelectorAll('select')[1].value,'summary','block per rubric');
  const row=d.querySelectorAll('.rub-row')[3];row.querySelector('input[maxlength="40"]').value='Новая рубрика';row.querySelectorAll('select')[1].value='summary';click(d,'Добавить');await tick(20);
  assert.equal(calls.find(c=>c[0]==='rubric_save')[1].name,'Новая рубрика');assert.equal(calls.find(c=>c[0]==='rubric_save')[1].block,'summary');
  click(d,'◧ Оформление');await tick(10);assert.equal(d.querySelector('.pane input').value,'Голос Свободы');
  const titles=[...d.querySelectorAll('.pane input')].find(x=>x.value==='Хроника фронта');assert.ok(titles,'feed titles are editable');titles.value='Лента событий';
  click(d,'Сохранить');await tick(20);assert.equal(calls.find(c=>c[0]==='site_save')[1].brandNew,'Голос Свободы');assert.equal(calls.find(c=>c[0]==='site_save')[1].eventsTitle,'Лента событий');
 }finally{w.close();}
});

test('Shadow SQL (update 80): formatted text, videos and documents — validated, returned to the page, stale formatting dropped after an AI rewrite, copied from the original',async()=>{
 const db=await database();try{
  await save(db,s=>{s.articles.rich={id:'rich',title:'Оригинал с видео',lead:'Лид',createdAt:Date.now(),paragraphs:['<span class="hl-gold">Золото</span> и <strong>жирный</strong>','Второй'],
   videos:[{id:'v1',url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',title:'Ролик'},{id:'v2',url:'data:video/mp4;base64,AAAA',title:'локальный'}],
   docs:[{id:'d1',url:'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit',title:'Указ',tall:true},{id:'d2',url:'https://evil.example/doc',title:'чужой'}]};s.postOrder.unshift('rich');});
  const orig=await as(db,owner,'republic_get',{id:'rich'});
  assert.deepEqual(orig.paragraphs,['<span class="hl-gold">Золото</span> и <strong>жирный</strong>','Второй'],'formatted paragraphs for the page to clean');
  assert.deepEqual(orig.videos,[{url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',title:'Ролик'}],'only https videos');
  assert.deepEqual(orig.docs,[{url:'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit',title:'Указ',tall:true}],'only Google documents');
  const html='<p><span class="hl-blood text-xl">Алый</span> текст</p><p>Второй</p>';
  const videos=[{url:'https://rutube.ru/video/0123456789abcdef0123456789abcdef/',title:'Рутуб'}],docs=[{url:'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUv/edit',title:'Таблица',tall:'true'}];
  let post=(await as(db,owner,'save',{rubric:'win',title:'Оформленная передача',body:'Алый текст\n\nВторой',bodyHtml:html,videos,docs})).post;
  assert.equal(post.bodyHtml,html);assert.deepEqual(post.videos,videos);assert.deepEqual(post.docs,[{...docs[0],tall:true}]);
  const feed=await as(db,null,'feed');const card=feed.posts.find(x=>x.id===post.id);
  assert.equal(card.media,true,'feed card knows about the video');assert.equal(card.bodyHtml,undefined,'feed stays light');
  const got=(await as(db,null,'get',{id:post.id})).post;assert.equal(got.bodyHtml,html);assert.deepEqual(got.videos,videos);
  for(const bad of [{videos:[{url:'javascript:alert(1)'}]},{videos:Array.from({length:11},()=>({url:'https://youtu.be/dQw4w9WgXcQ'}))},{docs:[{url:'https://evil.example/x'}]},{videos:'x'},{videos:[{url:'https://youtu.be/x',title:'x'.repeat(121)}]}])
   await fails(as(db,owner,'save',{rubric:'win',title:'Плохие вложения',...bad}),'SHADOW_INVALID_MEDIA');
  await fails(as(db,owner,'save',{rubric:'win',title:'Слишком длинно',bodyHtml:'x'.repeat(60001)}),'SHADOW_INVALID_TEXT');
  // An older tab without these fields keeps the formatting and attachments.
  post=(await as(db,owner,'save',{id:post.id,revision:post.revision,rubric:'win',title:'Новый заголовок',body:'Алый текст\n\nВторой'})).post;
  assert.equal(post.bodyHtml,html);assert.deepEqual(post.videos,videos);
  // An AI rewrite changes the plain text only: the stale formatted copy is dropped (readers see the new text).
  await db.query("update public.voc_shadow_posts set body='Переписанный текст' where id=$1",[post.id]);
  post=(await as(db,owner,'get',{id:post.id})).post;assert.equal(post.bodyHtml,'');assert.equal(post.body,'Переписанный текст');assert.deepEqual(post.videos,videos);
  // Clearing attachments.
  post=(await as(db,owner,'save',{id:post.id,revision:post.revision,rubric:'win',title:'Без вложений',body:'Текст',bodyHtml:'<p>Текст</p>',videos:[],docs:[]})).post;
  assert.deepEqual([post.videos,post.docs,post.bodyHtml],[[],[],'<p>Текст</p>']);
  assert.match(fs.readFileSync('cloud/shadow.sql','utf8'),/voc_shadow_video_insert on storage\.objects[\s\S]*bucket_id='voc-videos' and public\.voc_shadow_storage\(\)[\s\S]*='shadow'/,'shadow editors may upload videos into shadow/<uid>');
 }finally{await db.close();}
});

test('Shadow rich text: whitelist sanitizer, plain-text fallback, video/document embeds only from known hosts',()=>{
 const {JSDOM}=require('jsdom');const w=new JSDOM('<!doctype html><body></body>',{runScripts:'outside-only'}).window;
 w.eval(fs.readFileSync('vendor/shadow-rich.js','utf8'));const R=w.VocShadowRich;
 const dirty='<p onclick="x()">Раз <script>alert(1)</script><img src=x onerror=alert(1)><span class="hl-gold evil" style="color:red">золото</span> <b>жир</b> <i>кур</i> <a href="javascript:1">ссылка</a></p><div>Два<br>строка</div>голый текст<iframe src="https://evil"></iframe><span class="text-2xl hl-blood">крупно</span>';
 const clean=R.sanitize(dirty);
 assert.equal(clean,'<p>Раз <span class="hl-gold">золото</span> <strong>жир</strong> <em>кур</em> ссылка</p><p>Два<br>строка</p><p>голый текст<span class="text-2xl hl-blood">крупно</span></p>');
 assert.equal(R.toText(clean),'Раз золото жир кур ссылка\n\nДва\nстрока\n\nголый текст крупно'.replace(' крупно','крупно'));
 assert.equal(R.fromText('А <b>\n\nБ\nВ'),'<p>А &lt;b&gt;</p><p>Б<br>В</p>');
 const nodes=R.render('<p><span class="hl-red">Красный</span></p>','Красный');assert.equal(nodes.length,1);assert.equal(nodes[0].querySelector('span').className,'hl-red');
 assert.equal(R.render('<p>старый</p>','Новый текст\n\nабзац').map(n=>n.textContent).join('|'),'Новый текст|абзац','stale formatting → plain text');
 assert.equal(R.render('','x <img src=y>')[0].querySelector('img'),null);
 const v=u=>R.parseVideo(u);
 assert.deepEqual({...v('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1')},{kind:'iframe',src:'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0',label:'YouTube'});
 assert.equal(v('https://youtu.be/dQw4w9WgXcQ').src,'https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0');
 assert.equal(v('https://vk.com/video-22822305_456242110').src,'https://vk.com/video_ext.php?oid=-22822305&id=456242110&hd=2');
 assert.equal(v('https://vkvideo.ru/video-1_2').src,'https://vk.com/video_ext.php?oid=-1&id=2&hd=2');
 assert.equal(v('https://rutube.ru/video/0123456789abcdef0123456789abcdef/').src,'https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef');
 assert.equal(v('https://p.supabase.co/storage/v1/object/public/voc-videos/shadow/u/1.mp4').kind,'native');
 assert.equal(v('https://evil.example/player').kind,'link','unknown sites are never embedded');
 assert.equal(v('https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ').kind,'link');
 assert.equal(v('javascript:alert(1)'),null);assert.equal(v('http://youtu.be/dQw4w9WgXcQ'),null);
 const d=u=>R.parseDoc(u);
 assert.equal(d('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit?usp=sharing').embed,'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/preview');
 assert.equal(d('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUv/edit').kind,'ТАБЛИЦА');
 assert.equal(d('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/edit').kind,'ПРЕЗЕНТАЦИЯ');
 assert.equal(d('https://docs.google.com/forms/d/e/1FAIpQLSfAbCdEfGhIjKl/viewform').kind,'ФОРМА');
 assert.equal(d('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view').embed,'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/preview');
 assert.equal(d('https://evil.example/document/d/1AbCdEfGhIjKlMnOpQrStUv'),null);assert.equal(d('https://docs.google.com.evil.example/document/d/1AbCdEfGhIjKlMnOpQrStUv'),null);
 const link=R.videoBlock({url:'https://evil.example/v',title:'x'});assert.equal(link.querySelector('iframe'),null);assert.equal(link.querySelector('a').getAttribute('rel'),'noopener noreferrer');
 // Editor: selected words get a color / size (across paragraphs); «без оформления» returns plain text.
 const ed=R.editor({html:'',text:'Первый абзац\n\nВторой абзац',onChange:()=>{}});w.document.body.append(ed.node);
 const ps=ed.area.querySelectorAll('p');const r=w.document.createRange();r.setStart(ps[0].firstChild,7);r.setEnd(ps[1].firstChild,6);
 const sel=w.document.getSelection();sel.removeAllRanges();sel.addRange(r);w.document.dispatchEvent(new w.Event('selectionchange'));
 assert.equal(ed.wrap('hl-blood'),true);
 assert.equal(ed.html(),'<p>Первый <span class="hl-blood">абзац</span></p><p><span class="hl-blood">Второй</span> абзац</p>');assert.equal(ed.text(),'Первый абзац\n\nВторой абзац');
 const r2=w.document.createRange();r2.selectNodeContents(ed.area.querySelector('p span'));sel.removeAllRanges();sel.addRange(r2);w.document.dispatchEvent(new w.Event('selectionchange'));
 assert.equal(ed.wrap('text-2xl'),true);assert.match(ed.html(),/<span class="hl-blood"><span class="text-2xl">абзац<\/span><\/span>/);
 assert.equal([...ed.node.querySelectorAll('.rt-colors button')].length,R.COLORS.length);assert.equal(ed.node.querySelectorAll('.rt-size option').length,R.SIZES.length+1);
 const r3=w.document.createRange();r3.setStart(ed.area.querySelector('p').firstChild,0);r3.collapse(true);sel.removeAllRanges();sel.addRange(r3);w.document.dispatchEvent(new w.Event('selectionchange'));
 assert.equal(ed.plainSelection(),true);assert.equal(ed.html(),'<p>Первый абзац</p><p><span class="hl-blood">Второй</span> абзац</p>');
 for(const cls of R.COLORS.map(c=>c[0]).concat(R.SIZES.map(s=>s[0])))assert.ok(fs.readFileSync('signal.css','utf8').includes('.'+cls),'css for '+cls);
 w.close();
});

test('Shadow page (update 80): formatted body, video and document embeds for readers; editor toolbar, attachments and intercept copy',async()=>{
 const extra={bodyHtml:'<p><span class="hl-blood text-xl">Первый</span> абзац.</p><p>Второй <strong>абзац</strong>.</p>',
  videos:[{url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',title:'Запись с фронта'},{url:'https://evil.example/v',title:'Чужое'}],
  docs:[{url:'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit',title:'Приказ',tall:true}]};
 let {w,d}=shadowPage('#post=sh-1',{canEdit:false,extra});await tick(40);
 try{
  const body=d.querySelector('.article .body');assert.equal(body.querySelector('span.hl-blood.text-xl').textContent,'Первый');assert.equal(body.querySelector('strong').textContent,'абзац');
  const frames=[...d.querySelectorAll('.article .vid iframe')];assert.deepEqual(frames.map(f=>f.getAttribute('src')),['https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0']);
  assert.match(d.querySelector('.article .vid .vid-link').textContent,/Смотреть видео/);assert.match(d.querySelector('.article .vid figcaption').textContent,/Запись с фронта/);
  const doc=d.querySelector('.article .doc.tall');assert.equal(doc.querySelector('iframe').getAttribute('src'),'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/preview');
  assert.match(doc.textContent,/ДОКУМЕНТ.*Приказ.*Оригинал/);
 }finally{w.close();}
 // Old cached page without the module: plain text still works.
 ({w,d}=shadowPage('#post=sh-1',{canEdit:false,extra,noRich:true}));await tick(40);
 try{assert.equal(d.querySelectorAll('.article .body p').length,2);assert.equal(d.querySelector('.article .vid'),null);}finally{w.close();}
 // Editor: toolbar, colors, attachments; save sends text + formatting + videos + documents.
 const page=shadowPage('#editor',{canEdit:true,extra,republicGet:{id:'war1',title:'Провал операции',lead:'Лид',body:'Золото\n\nВторой',image:'',
  paragraphs:['<span class="hl-gold">Золото</span><script>x</script>','Второй'],videos:[{url:'https://youtu.be/dQw4w9WgXcQ',title:'Оригинальный ролик'}],docs:[]}});
 ({w,d}=page);await tick(40);
 try{
  click(d,'Править');await tick(30);
  const bar=d.querySelector('.rich-bar');assert.ok(bar,'formatting toolbar');assert.deepEqual([...bar.querySelectorAll('.rt-btn.b,.rt-btn.i,.rt-btn.u,.rt-btn.s')].map(b=>b.textContent),['Ж','К','Ч','З']);
  assert.equal(d.querySelector('.rich-area span.hl-blood').textContent,'Первый','existing formatting is editable');
  assert.equal(d.querySelectorAll('.media-edit').length,2);assert.match(d.querySelectorAll('.media-edit')[0].textContent,/Запись с фронта.*YouTube/);
  const [vbox,dbox]=d.querySelectorAll('.media-edit');
  const vin=vbox.querySelectorAll('.add input');vin[0].value='https://rutube.ru/video/0123456789abcdef0123456789abcdef/';vin[1].value='Рутуб';
  [...vbox.querySelectorAll('button')].find(b=>b.textContent==='＋ Добавить').click();
  vbox.querySelectorAll('.btn.warn')[1].click(); // remove the non-embeddable one
  const din=dbox.querySelectorAll('.add input');din[0].value='https://evil.example/doc';[...dbox.querySelectorAll('button')].find(b=>b.textContent==='＋ Добавить').click();
  assert.equal(dbox.querySelectorAll('.mi').length,1,'foreign document links are refused');
  din[0].value='https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/edit';din[1].value='Брифинг';[...dbox.querySelectorAll('button')].find(b=>b.textContent==='＋ Добавить').click();
  click(d,'Сохранить');await tick(30);
  const saved=page.calls.filter(c=>c[0]==='save').pop()[1];
  assert.equal(saved.body,'Первый абзац.\n\nВторой абзац.');assert.equal(saved.bodyHtml,extra.bodyHtml);
  assert.deepEqual(JSON.parse(JSON.stringify(saved.videos)),[{url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',title:'Запись с фронта'},{url:'https://rutube.ru/video/0123456789abcdef0123456789abcdef/',title:'Рутуб'}]);
  assert.deepEqual(JSON.parse(JSON.stringify(saved.docs)),[{url:'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit',title:'Приказ',tall:true},{url:'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/edit',title:'Брифинг',tall:false}]);
  // «Перехватить» copies the original's formatting (cleaned) and its videos.
  click(d,'Перехватить');await tick(30);
  assert.equal(d.querySelector('.rich-area span.hl-gold').textContent,'Золото');assert.equal(d.querySelector('.rich-area script'),null);
  assert.match(d.querySelectorAll('.media-edit')[0].textContent,/Оригинальный ролик/);
  assert.match(fs.readFileSync('signal.html','utf8'),/vendor\/weekly-brief\.js\?v=[^"]+"><\/script>\n<script src="signal-page\.js/);
 }finally{w.close();}
});

test('Shadow page update 86: before a first publication the editor picks whom to ping; edits and drafts never ask; owner edits the role list',async()=>{
 const {w,d,calls}=shadowPage('#editor',{canEdit:true,pings:true});await tick(40);
 try{
  const fill=title=>{click(d,'＋ Новая публикация');const t=d.querySelector('.pane input[maxlength="180"]');t.value=title;t.dispatchEvent(new w.Event('input'));};
  const dialog=()=>d.querySelector('.ping-dlg');
  fill('Победа у Кашиика');click(d,'Опубликовать');await tick(20);
  assert.ok(dialog(),'the question appears');assert.equal(dialog().getAttribute('role'),'dialog');
  assert.deepEqual([...dialog().querySelectorAll('.ping-opts button')].map(b=>b.textContent),['🔔 @Гражданин Конфедерации','🔔 @Флот КНС','🔕 Без пинга']);
  assert.equal(d.activeElement,dialog().querySelector('.ping-opts button'),'focus moves into the dialog');
  // Cancel and Escape: nothing is published, the text stays in the form.
  click(d,'Отмена');await tick(10);assert.equal(dialog(),null);
  assert.equal(calls.filter(c=>c[0]==='save'||c[0]==='ping:publish').length,0);assert.equal(d.querySelector('.pane input[maxlength="180"]').value,'Победа у Кашиика');
  click(d,'Опубликовать');await tick(10);d.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await tick(10);assert.equal(dialog(),null);
  assert.equal(calls.filter(c=>c[0]==='ping:publish').length,0);
  // Choose a role → one atomic call with the post and the role, no separate save.
  click(d,'Опубликовать');await tick(10);click(d,'🔔 @Флот КНС');await tick(40);
  const pub=calls.filter(c=>c[0]==='ping:publish').pop()[1];
  assert.equal(pub.ping,'1234567890123456789');assert.equal(pub.post.title,'Победа у Кашиика');assert.equal(pub.post.status,'published');
  assert.equal(calls.filter(c=>c[0]==='save').length,0);assert.match(d.body.textContent,/пинг: @Флот КНС/);
  assert.equal(calls.filter(c=>c[0]==='ping:roles').length,1,'roles are loaded once');
  // «Без пинга».
  w.location.hash='#editor';await tick(20);fill('Тихая заметка');click(d,'Опубликовать');await tick(10);click(d,'🔕 Без пинга');await tick(40);
  assert.equal(calls.filter(c=>c[0]==='ping:publish').pop()[1].ping,'');
  // Drafts and edits of published posts never ask.
  w.location.hash='#editor';await tick(20);fill('Черновик');click(d,'В черновики');await tick(30);assert.equal(dialog(),null);assert.equal(calls.filter(c=>c[0]==='save').pop()[1].status,'draft');
  click(d,'Править');await tick(30);click(d,'Сохранить');await tick(30);assert.equal(dialog(),null);assert.equal(calls.filter(c=>c[0]==='save').pop()[1].id,'sh-1');
  // Owner: the role list in «Доступ».
  click(d,'🔑 Доступ');await tick(30);
  assert.match(d.getElementById('view').textContent,/Пинги в Discord/);assert.match(d.getElementById('view').textContent,/Перехваты у Республики и КНС-версии никого не пингуют/);
  click(d,'＋ Добавить роль');const rows=[...d.querySelectorAll('.ping-row')];assert.equal(rows.length,3);
  const [name,id]=rows[2].querySelectorAll('input');name.value='Дроиды';name.dispatchEvent(new w.Event('input'));
  click(d,'Сохранить роли');await tick(20);assert.equal(calls.filter(c=>c[0]==='ping:roles_save').length,0,'an empty ID is refused before sending');
  id.value='1111111111111111111';id.dispatchEvent(new w.Event('input'));
  // Обновление 90: автопингов нет — выбора «кого пингуют автопубликации» больше нет.
  assert.equal(d.querySelectorAll('.pane select').length,0);assert.doesNotMatch(d.getElementById('view').textContent,/ПИНГУЮТ/);
  assert.match(d.getElementById('view').textContent,/Автопубликации \(ежедневный выпуск ИИ и др\.\) и перехваты никого не пингуют/);
  rows[1].querySelector('button').click();
  click(d,'Сохранить роли');await tick(30);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(c=>c[0]==='ping:roles_save').pop()[1])),{roles:[{name:'Гражданин Конфедерации',id:'1562842147747659897'},{name:'Дроиды',id:'1111111111111111111'}],defaultRole:''});
 }finally{w.close();}
});

test('Shadow page update 86: without the updated bot SQL publishing works as before, without the question',async()=>{
 const {w,d,calls}=shadowPage('#editor',{canEdit:true,pings:'missing'});await tick(40);
 try{
  click(d,'＋ Новая публикация');const t=d.querySelector('.pane input[maxlength="180"]');t.value='Обычная публикация';t.dispatchEvent(new w.Event('input'));
  click(d,'Опубликовать');await tick(40);
  assert.equal(d.querySelector('.ping-dlg'),null);assert.equal(calls.filter(c=>c[0]==='save').pop()[1].title,'Обычная публикация');
  w.location.hash='#editor';await tick(20);click(d,'🔑 Доступ');await tick(30);assert.match(d.getElementById('view').textContent,/выполните обновлённый cloud\/shadow-bot\.sql/);
 }finally{w.close();}
});


test('Shadow picker: tagged shared catalogue is searchable for CIS and can page through every result',async()=>{
 const catalogue=JSON.parse(fs.readFileSync('supabase/functions/ai-editor/databank-catalog.json','utf8'));const eligible=catalogue.filter(row=>!row.legacyOnly);assert.ok(eligible.length<catalogue.length);let requests=0;
 const {w,d}=shadowPage('#editor',{canEdit:true,fetch:async(url)=>{requests++;assert.match(url,/databank-catalog\.json\?v=/);return {ok:true,json:async()=>catalogue};}});await tick(40);
 try{
  click(d,'Править');await tick(20);click(d,'🖼 Databank и библиотека');await tick(20);
  const galleries=()=>[...d.querySelectorAll('.picker .gallery')];assert.equal(galleries()[1].querySelectorAll('button').length,eligible.length);
  assert.equal(galleries()[1].querySelectorAll('img[loading=lazy]').length,eligible.length);
  assert.ok([...galleries()[1].querySelectorAll('img')].every(img=>new URL(img.src).searchParams.get('width')==='320'));
  assert.ok([...galleries()[1].querySelectorAll('button')].every(button=>!catalogue.filter(row=>row.legacyOnly).some(row=>button.title.includes(row.title))));
  const q=d.querySelector('.picker input');q.value='Раксус переговоры';click(d,'Найти');await tick(20);
  const focused=[...galleries()[1].querySelectorAll('button')];assert.ok(focused.length>0);assert.ok(focused.every(button=>catalogue.some(row=>row.place==='Raxus'&&button.title===row.title+' · '+row.source)));
  q.value='Раксус мармелад';click(d,'Найти');await tick(20);assert.match(d.querySelector('.picker').textContent,/Ничего не найдено/);
  q.value='КНС';click(d,'Найти');await tick(20);
  const buttons=[...galleries()[1].querySelectorAll('button')];assert.ok(buttons.length>=3);assert.ok(buttons.some(b=>b.title.includes('Раксус')));
  assert.ok(buttons.every(b=>b.title.includes('starwars.com/')));assert.equal(requests,1);
  const sourceLink=galleries()[1].querySelector('.bank-tile a');assert.match(sourceLink.href,/^https:\/\/www\.starwars\.com\//);assert.equal(sourceLink.textContent,'Источник ↗');assert.equal(sourceLink.target,'_blank');
  const imageInput=d.querySelector('.pane input[type=url]');const before=imageInput.value;
  w.confirm=()=>false;buttons[0].click();assert.equal(imageInput.value,before);assert.ok(d.querySelector('.picker'));
  w.confirm=()=>true;buttons[0].click();assert.match(imageInput.value,/^https:\/\/lumiere-a\.akamaihd\.net\//);
 }finally{w.close();}
});


test('Shadow auto cover: no matching words means no random unrelated image',async()=>{
 const db=await database();try{
  await aiEditorial(db);
  const pick=async text=>(await db.query('select voc_private.shadow_pick_cover($1) as url',[text])).rows[0].url;
  assert.equal(await pick('Венатор у верфи Куата'),'https://lumiere.example/venator.jpg');
  assert.equal(await pick('Выставка экзотических растений'),'');
  const official='https://www.starwars.com/series/clone-wars/heroes-on-both-sides-episode-gallery';
  const mirrored='https://project.example/raxus.jpg';
  await db.query('insert into voc_private.ai_media(url,title,tags,source,approved) values($1,$2,$3,$4,true)',[mirrored,'Уникальный переговорный архив','уникальный переговорный',official]);
  await db.query('insert into voc_private.shadow_media(url,title,tags) values($1,$2,$3),($4,$2,$3)',[mirrored,'Уникальный переговорный архив','уникальный переговорный','https://lumiere-a.akamaihd.net/v1/images/open-uri20150608-photo.jpeg?region=0']);
  assert.equal(await pick('Уникальный переговорный архив'),'');
  assert.equal(await pick(''),'');
 }finally{await db.close();}
});
