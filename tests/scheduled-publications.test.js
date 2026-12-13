const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {randomUUID}=require('node:crypto');const {PGlite}=require('@electric-sql/pglite');const {JSDOM}=require('jsdom');
const Portal=require('../vendor/portal-model'),Time=require('../vendor/publication-time');
const ids=Array.from({length:5},(_,i)=>`${i+1}1111111-1111-4111-8111-111111111111`),roles=['owner','editor','member','moderator','editor'];
const article={title:'Будущая новость',lead:'Скрытый лид',sectionId:'society',newsPriority:'normal',paragraphs:['Закрытый текст'],bannerImage:'assets/banner-coruscant.jpg'};
const body={title:'Новость помощника',lead:'Подробности события в Галактике.',paragraphs:['Текст публикации помощника.'],planet:'Корусант',tags:'новости'};
const migration=fs.readFileSync('cloud/scheduled-publications.sql','utf8').split('-- SCHEDULER-BEGIN')[0]+'\ncommit;';
async function setup(){const db=new PGlite();await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(let n=0;n<ids.length;n++){await db.query('insert into auth.users values($1)',[ids[n]]);await db.query('insert into voc_profiles(id,username,is_admin) values($1,$2,$3)',[ids[n],n?'Участник '+n:'Dofri Sanders',n===0]);}await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));for(let n=1;n<ids.length;n++)await db.query('update voc_profiles set access_role=$1 where id=$2',[roles[n],ids[n]]);
 await db.exec(fs.readFileSync('cloud/ai-editor.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);await db.exec(fs.readFileSync('cloud/post-suggestions.sql','utf8'));await db.query('update voc_room set state=$1 where id=1',[require('../state.json')]);
 await db.exec("create schema cron;create table cron.job(jobname text,active boolean,schedule text);insert into cron.job values('voc-publications-second',true,'1 second');");await db.exec(migration);return db;}
async function call(db,user,action,data={},rpc='voc_publications'){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user===null?'':ids[user]]);await db.exec('set role '+(user===null?'anon':'authenticated'));try{return (await db.query(`select public.${rpc}($1,$2::jsonb) r`,[action,JSON.stringify(data)])).rows[0].r;}finally{await db.exec('reset role');}}
const future=()=>new Date(Math.floor(Date.now()/1000)*1000+3600000).toISOString();
const packet=(extra={})=>({requestId:randomUUID(),kind:'manual',article,publishAt:future(),...extra});
const due=(db,id)=>db.query("update voc_private.scheduled_publications set publish_at=now()-interval '1 second' where id=$1",[id]);
const run=async db=>(await db.query('select voc_private.publish_scheduled() n')).rows[0].n;

test('sections: dates only, including subsections; expired homepage labels no longer override dates',()=>{
 const s={sectionsVersion:1,navItems:[{id:'army'},{id:'child',parentId:'army'}],postOrder:['old','new','newer'],articles:{old:{id:'old',createdAt:1,newsPriority:'urgent',sectionId:'army'},new:{id:'new',createdAt:2,newsPriority:'normal',sectionId:'army'},newer:{id:'newer',createdAt:3,aiGenerated:true,newsPriority:'bulletin',sectionId:'child'}}};
 assert.deepEqual(Portal.sectionFeed(s,'army'),['newer','new','old']);assert.deepEqual(Portal.feed(s),['new','old','newer']);assert.deepEqual(Portal.feed(s,'army'),['new','old','newer']);assert.deepEqual(Portal.sectionFeed(s,'child'),['newer']);
});
test('publication time: seconds and Moscow timezone independent of browser locale, no invalid or expired dates',()=>{
 const now=Date.parse('2026-01-01T00:00:00Z');assert.equal(Time.parse('2026-01-02T15:04:37',now),'2026-01-02T12:04:37.000Z');assert.equal(Time.parse('',now),null);assert.throws(()=>Time.parse('2026-02-30T15:00:00',now));assert.throws(()=>Time.parse('2025-12-31T23:59:59',now));assert.throws(()=>Time.parse('2026-01-02T15:04:37Z',now));
});
test('schedule SQL: role checks, private queue, atomic late publication, idempotent retry and repeat migration',async()=>{const db=await setup();try{
 for(const u of [null,2,3])await assert.rejects(call(db,u,'schedule',packet()),/permission denied|EDITOR_REQUIRED/);
 const input=packet(),before=(await db.query('select state,state_revision from voc_room')).rows[0];const q=await call(db,1,'schedule',input);assert.equal(q.status,'pending');assert.equal(q.payload,undefined);
 assert.deepEqual((await db.query('select state,state_revision from voc_room')).rows[0],before);assert.equal((await call(db,1,'schedule',input)).id,q.id);await assert.rejects(call(db,1,'schedule',{...input,article:{...article,title:'Другой текст'}}),/PUBLICATION_CONFLICT/);
 assert.equal((await call(db,4,'list')).items.length,0);assert.equal((await call(db,0,'list')).items.length,1);await db.exec('set role authenticated');await assert.rejects(db.exec('select * from voc_private.scheduled_publications'),/permission denied/);await assert.rejects(db.exec('select voc_private.publish_scheduled()'),/permission denied/);await db.exec('reset role');
 assert.equal(await run(db),0);await db.exec(migration);await due(db,q.id);assert.equal(await run(db),1);assert.equal(await run(db),0);
 const state=(await db.query('select state from voc_room')).rows[0].state,pid='scheduled-'+q.id;assert.equal(state.articles[pid].title,article.title);assert.equal(state.postOrder.filter(id=>id===pid).length,1);assert.ok(state.articles[pid].createdAt>Date.now()-30000);
 }finally{await db.close();}});
test('schedule SQL: conflicts, cancellation, missing scheduler, role loss and failed job isolation',async()=>{const db=await setup();try{
 await db.exec('update cron.job set active=false');await assert.rejects(call(db,1,'schedule',packet()),/PUBLICATION_SCHEDULER_REQUIRED/);await db.exec('update cron.job set active=true');
 await assert.rejects(call(db,1,'schedule',packet({publishAt:'2020-01-01T00:00:00Z'})),/PUBLICATION_TIME_INVALID/);
 const a=await call(db,1,'schedule',packet()),b=await call(db,0,'schedule',packet());await assert.rejects(call(db,4,'cancel',{id:a.id,revision:a.revision}),/PUBLICATION_NOT_FOUND/);await assert.rejects(call(db,1,'reschedule',{id:a.id,revision:999,publishAt:future()}),/PUBLICATION_CONFLICT/);
 const changed=await call(db,1,'reschedule',{id:a.id,revision:a.revision,publishAt:future()});const cancelled=await call(db,1,'cancel',{id:a.id,revision:changed.revision});assert.equal(cancelled.status,'cancelled');
 const c=await call(db,1,'schedule',packet());await db.query("update voc_profiles set access_role='member' where id=$1",[ids[1]]);await due(db,b.id);await due(db,c.id);assert.equal(await run(db),1);
 const failed=(await db.query('select status,error from voc_private.scheduled_publications where id=$1',[c.id])).rows[0];assert.equal(failed.status,'failed');assert.equal(failed.error,'PUBLICATION_ACCESS_CHANGED');
 }finally{await db.close();}});
test('schedule SQL: AI drafts and participant submissions cannot publish early, edited sources fail closed',async()=>{const db=await setup();try{
 const ai=randomUUID();await db.query("insert into voc_private.ai_items(id,kind,owner_id,body) values($1,'assistant',$2,$3)",[ai,ids[1],body]);
 await assert.rejects(call(db,4,'schedule',packet({kind:'ai',article:undefined,sourceId:ai,sourceRevision:1})),/PUBLICATION_NOT_FOUND/);
 const q=await call(db,1,'schedule',packet({kind:'ai',article:undefined,sourceId:ai,sourceRevision:1}));await assert.rejects(db.query('select voc_private.ai_publish($1)',[ai]),/PUBLICATION_SCHEDULED/);await db.exec("select set_config('request.jwt.claim.sub','',false)");assert.equal((await db.query('select voc_private.ai_publish($1) p',[ai])).rows[0].p,null);await due(db,q.id);assert.equal(await run(db),1);assert.equal((await db.query('select status from voc_private.ai_items where id=$1',[ai])).rows[0].status,'published');
 const ai2=randomUUID();await db.query("insert into voc_private.ai_items(id,kind,owner_id,body) values($1,'assistant',$2,$3)",[ai2,ids[1],body]);const q2=await call(db,1,'schedule',packet({kind:'ai',article:undefined,sourceId:ai2,sourceRevision:1}));await db.query('update voc_private.ai_items set revision=revision+1 where id=$1',[ai2]);await due(db,q2.id);assert.equal(await run(db),0);assert.equal((await db.query('select error from voc_private.scheduled_publications where id=$1',[q2.id])).rows[0].error,'PUBLICATION_SOURCE_CHANGED');
 const suggestion=await call(db,2,'submit',{id:randomUUID(),payload:{title:'Новость участника',lead:'Вступление',sectionId:'society',paragraphs:['Текст статьи участника.']}},'voc_post_suggestions');const sq=await call(db,1,'schedule',packet({kind:'suggestion',article:undefined,sourceId:suggestion.id,sourceRevision:suggestion.revision}));
 await assert.rejects(call(db,1,'publish',{id:suggestion.id,revision:suggestion.revision,payload:suggestion.payload},'voc_post_suggestions'),/PUBLICATION_SCHEDULED/);await due(db,sq.id);assert.equal(await run(db),1);assert.equal((await db.query('select status from voc_private.post_suggestions where id=$1',[suggestion.id])).rows[0].status,'published');
 }finally{await db.close();}});
test('schedule SQL: RP explicit clock overrides default hour/date but preserves archive checks; cancellation pauses daily release',async()=>{const db=await setup();try{
 const id=randomUUID();await db.query("insert into voc_private.ai_items(id,kind,target_date,body,verified_news) select $1,'rp',current_date+1,$2,md5((state->'articles')::text) from voc_room where id=1",[id,body]);const q=await call(db,0,'schedule',packet({kind:'ai',article:undefined,sourceId:id,sourceRevision:1}));await due(db,q.id);assert.equal(await run(db),1);
 const id2=randomUUID();await db.query("insert into voc_private.ai_items(id,kind,target_date,body) values($1,'rp',current_date+2,$2)",[id2,body]);const q2=await call(db,0,'schedule',packet({kind:'ai',article:undefined,sourceId:id2,sourceRevision:1}));await call(db,0,'cancel',{id:q2.id,revision:q2.revision});assert.equal((await db.query('select status from voc_private.ai_items where id=$1',[id2])).rows[0].status,'paused');
 }finally{await db.close();}});

test('schedule UI: second-precision optional field changes label without network or public mutation',()=>{const dom=new JSDOM('<form><button type="button">Опубликовать</button></form>',{runScripts:'outside-only'});try{const w=dom.window;w.eval(fs.readFileSync('vendor/publication-time.js','utf8'));const form=w.document.querySelector('form'),button=form.querySelector('button'),field=w.VocPublicationTime.create({container:form,before:button,id:'when',button});assert.equal(field.input.step,'1');assert.equal(field.read(),null);field.input.value='2099-01-01T12:30:45';field.input.dispatchEvent(new w.Event('input'));assert.equal(button.textContent,'Запланировать публикацию');field.reset();assert.equal(button.textContent,'Опубликовать');}finally{dom.window.close();}});

test('schedule manager: safe titles, second-precision reschedule, cancel and stale-account response discard',async()=>{
 const dom=new JSDOM('<main></main>',{url:'https://site.test',runScripts:'outside-only'}),w=dom.window;const flush=async()=>{for(let n=0;n<5;n++)await new Promise(setImmediate);};
 try{w.confirm=()=>true;w.eval(fs.readFileSync('vendor/publication-time.js','utf8'));let user={key:ids[1],accessRole:'editor'},hold=false,release;
 let item={id:randomUUID(),revision:1,title:'<img src=x onerror=alert(1)>',status:'pending',kind:'manual',publish_at:future()};const calls=[];
 const client={async publications(action,data){calls.push({action,data});if(action==='list'){if(hold)await new Promise(r=>release=r);return {schedulerReady:true,items:[item]};}item={...item,revision:item.revision+1,publish_at:data.publishAt||item.publish_at,status:action==='cancel'?'cancelled':'pending'};return item;}};
 const ui=w.VocPublicationTime.manager({container:w.document.querySelector('main'),getClient:()=>client,getUser:()=>user});await ui.update();assert.equal(w.document.querySelector('main img'),null);assert.match(w.document.querySelector('strong').textContent,/<img/);
 const input=w.document.querySelector('input');input.value=new Date(Date.now()+86400000+10800000).toISOString().slice(0,19);[...w.document.querySelectorAll('button')].find(b=>b.textContent==='Перенести').click();await flush();const changed=calls.find(c=>c.action==='reschedule');assert.equal(changed.data.revision,1);assert.match(changed.data.publishAt,/\.000Z$/);
 [...w.document.querySelectorAll('button')].find(b=>b.textContent==='Отменить').click();await flush();assert.equal(calls.find(c=>c.action==='cancel').data.revision,2);assert.match(w.document.querySelector('article').textContent,/Отменено/);
 hold=true;const pending=ui.update();await flush();user={key:ids[2],accessRole:'member'};await ui.update();release();await pending;assert.equal(w.document.querySelectorAll('article').length,0);assert.equal(w.document.getElementById('scheduledPublications').hidden,true);
 }finally{w.close();}
});

test('schedule transport: authenticated RPC only, no shared outbox/storage and stale logout response ignored',async()=>{
 const createCloud=require('../vendor/cloud-sync'),saved=new Map(),calls=[];let hold=false,release;
 const api=createCloud({url:'https://project.supabase.co',publishableKey:'public'},{user(){},snapshot(){},status(){}},{now:Date.now,storage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},fetch:async(url,options)=>{
  const data=JSON.parse(options.body||'{}');calls.push({url,options,data});let out;
  if(url.includes('/auth/v1/token'))out={access_token:'valid-token',expires_at:9999999999,user:{id:ids[1]}};
  else if(url.endsWith('voc_me'))out={key:ids[1],username:'Редактор',accessRole:'editor'};
  else if(url.endsWith('voc_snapshot'))out={state:{articles:{}},stateRevision:0,cloudRevision:0};
  else if(url.endsWith('voc_publications')){if(hold)await new Promise(r=>release=r);out={id:data.p_data.requestId||'queue',status:'pending',items:[]};}
  else if(url.endsWith('/logout'))out={};else throw Error('Unexpected '+url);
  return {ok:true,json:async()=>out};
 }});
 await assert.rejects(api.publications('list'),/войдите/);await api.auth({email:'test@example.invalid',password:'password'});await api.publications('schedule',packet({article:{...article,title:'PRIVATE SCHEDULE SENTINEL'}}));
 const sent=calls.find(c=>c.url.endsWith('voc_publications'));assert.equal(sent.options.headers.Authorization,'Bearer valid-token');assert.equal(api.pendingCount,0);assert.ok(!JSON.stringify([...saved.values()]).includes('PRIVATE SCHEDULE SENTINEL'));
 hold=true;const pending=api.publications('list');await new Promise(setImmediate);await api.logout();release();await assert.rejects(pending,/Аккаунт или персонаж изменился/);
});

test('CRS branding changes only labels: Moscow UTC+3 parsing, dates and publication instants stay unchanged',()=>{
 const now=Date.parse('2026-01-01T00:00:00Z');const stamp=Time.parse('2026-01-02T15:04:37',now);
 assert.equal(stamp,'2026-01-02T12:04:37.000Z');assert.match(Time.format(stamp),/15:04:37 CRS$/);
 for(const file of ['index.html','editorial.html','ai.html','suggest.html','app.js','ai-page.js','editorial-page.js','suggest-page.js','vendor/publication-time.js','vendor/workflow-ui.js','vendor/cloud-sync.js'])assert.doesNotMatch(fs.readFileSync(file,'utf8'),/МСК|[Мм]осковск|по Москве/,file);
 assert.match(fs.readFileSync('index.html','utf8'),/aria-label="Корусантское время \(CRS \/ Corusant\)"/);
 assert.match(fs.readFileSync('ai-page.js','utf8'),/zone==='Europe\/Moscow'\?'CRS \(Corusant\)'/);
});

test('AI formatting v2 scheduler: RP and assistant publish with saved poll and typography, guards/clock remain intact',async()=>{
 const db=await setup();try{
  const before=(await db.query('select * from cron.job')).rows;
  await db.exec(fs.readFileSync('cloud/polls-upgrade.sql','utf8'));await db.exec(fs.readFileSync('cloud/ai-formatting-upgrade.sql','utf8'));
  assert.deepEqual((await db.query('select * from cron.job')).rows,before);
  for(const kind of ['assistant','rp']){
   let item=await call(db,1,'new',{},'voc_ai');
   if(kind==='rp'){await db.query("update voc_private.ai_items set kind='rp',target_date=current_date+1 where id=$1",[item.id]);}
   const presentation={sectionId:'society',richParagraphs:[[{text:body.paragraphs[0],tone:'pink',size:'xl',bold:true}]],poll:{enabled:true,question:'Оценка?',options:[{id:'left',label:'Да'},{id:'right',label:'Нет'},{id:'option-3',label:'Не знаю'}]}};
   await call(db,1,'save',{id:item.id,revision:item.revision,body,presentation},'voc_ai_draft');item=await call(db,1,'get',{id:item.id},'voc_ai_draft');
   const q=await call(db,1,'schedule',packet({kind:'ai',article:undefined,sourceId:item.id,sourceRevision:item.revision}));
   if(kind==='rp'){
    await assert.rejects(call(db,1,'publish',{id:item.id,revision:item.revision},'voc_ai'),/PUBLICATION_SCHEDULED|AI_RP_REQUIRES_DATE_AND_CHECK/);
    await db.query("update voc_private.ai_items set verified_news=md5((select coalesce(state->'articles','{}') from public.voc_room where id=1)::text) where id=$1",[item.id]);
   }
   await due(db,q.id);assert.equal(await run(db),1);assert.equal(await run(db),0);
   const article=(await db.query('select state from public.voc_room')).rows[0].state.articles['ai-'+item.id];assert.match(article.paragraphs[0],/text-xl/);assert.match(article.paragraphs[0],/hl-pink/);assert.deepEqual(article.issuePoll.options,presentation.poll.options);
  }
 }finally{await db.close();}
});

test('Unified reader/editor installer: one paste, repeatable, preserves site data, AI v2 + reader RPCs live',async()=>{
 const db=await setup();try{
  await db.exec(fs.readFileSync('cloud/characters.sql','utf8'));
  const before=JSON.stringify((await db.query('select state,votes,discussions,state_revision from public.voc_room')).rows),jobs=(await db.query('select * from cron.job')).rows;
  const text=fs.readFileSync('docs/reader-editor-install.txt','utf8');
  for(const source of ['cloud/polls-upgrade.sql','cloud/reader-editor-upgrade.sql','cloud/post-links-upgrade.sql','cloud/editorial-appeals.sql','cloud/state-patch-upgrade.sql','cloud/photo-storage-upgrade.sql','cloud/ai-formatting-upgrade.sql'])assert.ok(text.includes(fs.readFileSync(source,'utf8').trim()),source);
  assert.ok(text.indexOf('reader-editor-upgrade.sql')<text.indexOf('post-links-upgrade.sql')&&text.indexOf('post-links-upgrade.sql')<text.indexOf('editorial-appeals.sql')&&text.indexOf('editorial-appeals.sql')<text.indexOf('state-patch-upgrade.sql')&&text.indexOf('state-patch-upgrade.sql')<text.indexOf('photo-storage-upgrade.sql')&&text.indexOf('photo-storage-upgrade.sql')<text.indexOf('ai-formatting-upgrade.sql'));
  await db.exec(text);await db.exec(text);
  assert.equal(JSON.stringify((await db.query('select state,votes,discussions,state_revision from public.voc_room')).rows),before);
  assert.deepEqual((await db.query('select * from cron.job')).rows,jobs);
  assert.equal((await call(db,1,'version',{},'voc_ai_draft')).version,2);
  assert.deepEqual((await call(db,null,'hub',{},'voc_reader')).items,[]);
  assert.equal((await call(db,null,'version',{},'voc_editorial_appeals')).version,1);
  const posts=Object.keys((await db.query('select state from public.voc_room')).rows[0].state.articles||{});
  assert.equal(Number((await db.query('select count(distinct post_id) n from voc_private.article_history')).rows[0].n),posts.length);
 }finally{await db.close();}
});

test('Post links SQL: AI draft, scheduled manual post and direct edits carry cleaned two-way links into the article',async()=>{
 const db=await setup();try{
  const sql=fs.readFileSync('cloud/post-links-upgrade.sql','utf8');await db.exec(sql);await db.exec(sql);
  await db.exec(fs.readFileSync('cloud/polls-upgrade.sql','utf8'));await db.exec(fs.readFileSync('cloud/ai-formatting-upgrade.sql','utf8'));
  const posts=Object.keys((await db.query('select state from public.voc_room')).rows[0].state.articles);assert.ok(posts.length>=2);
  const [a,b]=posts;
  // AI draft: links are stored with the presentation and land in the published article.
  let item=await call(db,1,'new',{},'voc_ai');
  await call(db,1,'save',{id:item.id,revision:item.revision,body,presentation:{sectionId:'society',relatedPosts:[a,'missing',a,b]}},'voc_ai_draft');
  item=await call(db,1,'get',{id:item.id},'voc_ai_draft');assert.deepEqual(item.presentation.relatedPosts,[a,'missing',a,b]);
  const q=await call(db,1,'schedule',packet({kind:'ai',article:undefined,sourceId:item.id,sourceRevision:item.revision}));await due(db,q.id);assert.equal(await run(db),1);
  let state=(await db.query('select state from public.voc_room')).rows[0].state;
  assert.deepEqual(state.articles['ai-'+item.id].relatedPosts,[a,b]);
  // Manual scheduled publication keeps links from its payload.
  const m=await call(db,1,'schedule',packet({article:{...article,relatedPosts:[b,'nope']}}));await due(db,m.id);assert.equal(await run(db),1);
  state=(await db.query('select state from public.voc_room')).rows[0].state;
  assert.deepEqual(state.articles['scheduled-'+m.id].relatedPosts,[b]);
  // Direct edits: self/missing/non-string removed; empty list removed entirely; other articles untouched.
  await db.query(`update public.voc_room set state=jsonb_set(state,array['articles',$1,'relatedPosts'],$2::jsonb) where id=1`,[a,JSON.stringify([a,'x',5,b,b])]);
  state=(await db.query('select state from public.voc_room')).rows[0].state;assert.deepEqual(state.articles[a].relatedPosts,[b]);
  await db.query(`update public.voc_room set state=jsonb_set(state,array['articles',$1,'relatedPosts'],'["zzz"]'::jsonb) where id=1`,[a]);
  state=(await db.query('select state from public.voc_room')).rows[0].state;assert.equal(state.articles[a].relatedPosts,undefined);
  assert.deepEqual(state.articles['ai-'+item.id].relatedPosts,[a,b]);
 }finally{await db.close();}
});
