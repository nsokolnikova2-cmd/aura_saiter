'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const owner='a1111111-1111-4111-8111-111111111111',member='b2222222-2222-4222-8222-222222222222';
const sql=fs.readFileSync('cloud/weekly-brief.sql','utf8');
async function setup(){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 for(const id of [owner,member])await db.query('insert into auth.users values($1)',[id]);
 await db.query("insert into public.voc_profiles(id,username,is_admin) values($1,'Dofri Sanders',true),($2,'Reader',false)",[owner,member]);
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 await db.exec(fs.readFileSync('cloud/ai-editor.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
 await db.exec(fs.readFileSync('cloud/shadow.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
 await db.exec(`create schema cron;create table cron.job(jobid bigint generated always as identity,jobname text,schedule text,command text,active boolean default true);
 create function cron.schedule(text,text,text) returns bigint language sql as $$ insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid $$;
 insert into cron.job(jobname,schedule,command) values('voc-shadow-ai','30 seconds','select voc_private.shadow_tick();');
 create schema net;create table net.calls(url text,body jsonb);create function net.http_post(url text,body jsonb default '{}'::jsonb,params jsonb default '{}'::jsonb,headers jsonb default '{}'::jsonb,timeout_milliseconds int default 1000) returns bigint language sql as $$insert into net.calls values(url,body) returning 1::bigint$$;
 create table voc_private.weekly_transition_audit(id text primary key);insert into voc_private.weekly_transition_audit values('weekly-transition-v1');`);
 const state=JSON.parse(fs.readFileSync('state.json','utf8'));state.articles={
  current:{title:'Подтверждённое событие',lead:'Краткое описание',paragraphs:['Важный подтверждённый факт'],createdAt:Date.parse('2026-12-17T10:00:00Z')},
  old:{title:'Старое',createdAt:Date.parse('2026-12-01T10:00:00Z')},
  future:{title:'Будущее',createdAt:Date.parse('2026-12-21T10:00:00Z')},
  'editorial-weekly-transition':{title:'Техническое объявление',createdAt:Date.parse('2026-12-18T10:00:00Z')}
 };
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);
 await db.exec("insert into public.voc_shadow_posts(id,rubric,title,body,status,created_at) values('cis-live','win','РП-событие КНС','Факты КНС','published','2026-12-19 12:00Z'),('cis-draft','win','Приватный черновик','Тайна','draft','2026-12-19 13:00Z')");
 return db;
}
const call=async(db,action,data={})=>(await db.query('select public.voc_weekly_worker($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;
test('weekly brief uses published site-specific news, guards access, validates citations, and never publishes',async()=>{
 const db=await setup();try{
  await db.exec(sql);assert.equal((await db.query('select ai_enabled from voc_private.shadow_config')).rows[0].ai_enabled,true);
  await db.exec('update voc_private.shadow_config set ai_enabled=false');await db.exec(sql);
  assert.equal((await db.query('select ai_enabled from voc_private.shadow_config')).rows[0].ai_enabled,false,'repeat install respects owner choice');
  await db.exec('update voc_private.shadow_config set ai_enabled=true');
  assert.equal((await db.query('select hour_crs from voc_private.weekly_config')).rows[0].hour_crs,12);assert.equal((await db.query("select count(*)::int n from cron.job where jobname='voc-weekly-brief'")).rows[0].n,1);
  await db.exec("update voc_private.weekly_config set created_at='2026-12-01 00:00Z'; select voc_private.weekly_enqueue('2026-12-20 17:00:00Z'); select voc_private.weekly_enqueue('2026-12-20 17:00:00Z')");
  assert.equal((await db.query('select count(*)::int n from voc_private.weekly_jobs')).rows[0].n,2);
  assert.equal((await db.query("select to_char(period_end at time zone 'Europe/Moscow','HH24:MI') as t from voc_private.weekly_jobs limit 1")).rows[0].t,'12:00');
  assert.deepEqual(await call(db,'auth',{token:'bad'}),{ok:false});
  const key=(await db.query('select scheduler_token from voc_private.weekly_config')).rows[0].scheduler_token;assert.equal((await call(db,'auth',{token:key})).ok,true);
  await db.exec("update voc_private.ai_config set endpoint='https://evil.example/functions/v1/ai-editor'; select voc_private.weekly_dispatch()");
  assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n,0,'never send cron token to non-Supabase hosts');
  await db.exec("update voc_private.ai_config set endpoint='https://project.supabase.co/functions/v1/ai-editor'; select voc_private.weekly_dispatch()");
  assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n,1);
  assert.equal((await db.query('select ai_enabled from voc_private.shadow_config')).rows[0].ai_enabled,true);
  const before=(await db.query("select state->'articles' a from public.voc_room where id=1")).rows[0].a;
  const one=await call(db,'claim');assert.equal(one.side,'cis');assert.equal(one.sources.length,1);assert.equal(one.sources[0].id,'cis-live');
  await assert.rejects(call(db,'complete',{id:one.id,lease:one.lease,events:[{source:'999',summary:'Выдуманный факт'}]}),/WEEKLY_INVALID_RESULT/);
  assert.equal((await call(db,'complete',{id:one.id,lease:one.lease,events:[{source:'1',summary:'Подтверждённый факт КНС.'}]})).ok,true);
  assert.equal((await call(db,'complete',{id:one.id,lease:one.lease,events:[{source:'1',summary:'Повтор'}]})).stale,true);
  const two=await call(db,'claim');assert.equal(two.side,'voc');assert.deepEqual(two.sources.map(s=>s.id),['current']);
  await call(db,'fail',{id:two.id,lease:two.lease,error:'AI_PROVIDER_LIMIT'});
  const retry=(await db.query("select state,error,extract(epoch from retry_at-now())::float8 delay from voc_private.weekly_jobs where id=$1",[two.id])).rows[0];
  assert.equal(retry.state,'queued');assert.equal(retry.error,'AI_PROVIDER_LIMIT');assert.ok(retry.delay>0&&retry.delay<=30);
  await db.query("update voc_private.weekly_jobs set retry_at=now() where id=$1",[two.id]);const again=await call(db,'claim');
  await call(db,'complete',{id:again.id,lease:again.lease,events:[{source:'1',summary:'Факт из республиканской публикации.'}]});
  assert.deepEqual((await db.query("select state->'articles' a from public.voc_room where id=1")).rows[0].a,before,'no publication');
  await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[member]);
  await assert.rejects(db.query("select public.voc_weekly('voc')"),/EDITOR_REQUIRED/);
  await assert.rejects(db.query("select public.voc_weekly('cis')"),/EDITOR_REQUIRED/);
  await assert.rejects(db.query("select public.voc_weekly_worker('claim','{}')"),/permission denied/);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  const result=(await db.query("select public.voc_weekly('voc') r")).rows[0].r;
  const completed=result.items.find(x=>x.state==='done');assert.ok(completed);assert.equal(completed.result[0].source,'1');
  assert.ok(!JSON.stringify(result).includes('Приватный черновик'));await db.exec('reset role');
  await db.exec("create or replace function voc_private.weekly_enqueue(p_now timestamptz) returns void language plpgsql as $$ begin null;end $$");
  await assert.rejects(db.exec(sql),/WEEKLY_BRIEF_VERSION/);await db.exec('rollback');
 }finally{await db.close();}
});

test('weekly empty week creates no invented output and installation does not backfill',async()=>{
 const db=await setup();try{
  await db.exec(sql);await db.exec("select voc_private.weekly_enqueue(now()-interval '14 days')");
  assert.equal((await db.query('select count(*)::int n from voc_private.weekly_jobs')).rows[0].n,0);
  await db.exec("insert into voc_private.weekly_jobs(side,period_start,period_end) values('voc','2026-01-01','2026-01-08')");
  assert.equal((await call(db,'claim')).empty,true);
  const j=(await db.query('select state,result,source_total from voc_private.weekly_jobs')).rows[0];assert.deepEqual(j,{state:'empty',result:null,source_total:0});
 }finally{await db.close();}
});

test('weekly Edge accepts only valid private wake-ups and never publishes',async()=>{
 const {createWeeklyHandler,normalizeEvents}=await import('../supabase/functions/weekly-ai/handler.mjs');
 assert.throws(()=>normalizeEvents({events:[{source:'bad',summary:'Недопустимо'}]},[{key:'1'}]),/INVALID_RESULT/);
 let calls=[],tasks=[],allowed=false;
 const send=async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});
  if(url.includes('voc_weekly_worker')){
   const {p_action}=JSON.parse(options.body);
   if(p_action==='auth')return Response.json({ok:allowed});
   if(p_action==='claim')return Response.json({id:'job',lease:'lease',side:'voc',sources:[{key:'1',title:'Новость',lead:'Лид',body:'Факт',id:'private-id'}]});
   if(p_action==='complete')return Response.json({ok:true});
  }
  if(url.endsWith('/generate'))return Response.json({text:JSON.stringify({events:[{source:'1',summary:'Проверенное событие.'}]})});
  throw Error('unexpected');
 };
 const handler=createWeeklyHandler({supabaseUrl:'https://project.supabase.co',serviceKey:'private',workerUrl:'https://example.example.workers.dev/',workerSecret:'x'.repeat(40),freeTierConfirmed:'true',fetch:send});
 const req=()=>new Request('https://example.test',{method:'POST',body:JSON.stringify({token:'a'.repeat(72)})});
 assert.equal((await handler(req(),{waitUntil:p=>tasks.push(p)})).status,401);assert.equal(calls.length,1);
 allowed=true;assert.equal((await handler(req(),{waitUntil:p=>tasks.push(p)})).status,202);await Promise.all(tasks);
 assert.deepEqual(calls.filter(c=>c.body.p_action).map(c=>c.body.p_action),['auth','auth','claim','complete']);
 const sent=calls.find(c=>c.url.endsWith('/generate')).body;assert.ok(!sent.prompt.includes('private-id'));
 assert.equal(calls.some(c=>/publish/.test(c.url)),false);
});

test('KNS AI topics and forced intercepts become drafts; editors can explicitly publish',async()=>{
 const db=await setup();try{
  await db.exec(sql);
  const token=(await db.query('select token from voc_private.shadow_config where id=1')).rows[0].token;
  const shadow=async(user,action,data={})=>{
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user||'']);
   return (await db.query('select public.voc_shadow($1,$2::jsonb) r',[action,JSON.stringify(data)])).rows[0].r;
  };
  const topic=await shadow(owner,'ai_topic',{topic:'Подготовка редакционного текста КНС',mode:'publish'});
  await shadow(null,'ai_claim',{token});
  const done=await shadow(null,'task_done',{token,taskId:topic.id,result:'done',post:{title:'Новость для редактора',body:'Текст черновика'}});
  assert.equal((await db.query('select status from public.voc_shadow_posts where id=$1',[done.post])).rows[0].status,'draft');
  const post=(await shadow(owner,'get',{id:done.post})).post;
  await shadow(owner,'save',{...post,status:'published'});
  assert.equal((await db.query('select status from public.voc_shadow_posts where id=$1',[done.post])).rows[0].status,'published');
  // A queue item is eligible even if the author forces it with a legacy client.
  const state=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  state.articles.newest={title:'Действие на фронте',lead:'Республика сообщает',paragraphs:['Текст'],createdAt:Date.now()-600000};
  await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);
  await db.exec("insert into voc_private.shadow_queue(article_id,force,not_before) values('newest',true,now()-interval '1 minute') on conflict(article_id) do update set force=true,not_before=now()-interval '1 minute'");
  const claim=await shadow(null,'ai_claim',{token});assert.equal(claim.jobs[0].articleId,'newest');
  await shadow(null,'ai_done',{token,articleId:'newest',result:'published',post:{title:'Версия Конфедерации',body:'Перехват'}});
  assert.equal((await db.query("select status from public.voc_shadow_posts where source_id='newest'")).rows[0].status,'draft');
  assert.equal((await db.query("select result from voc_private.shadow_ai_log where article_id='newest' order by id desc limit 1")).rows[0].result,'draft');
 }finally{await db.close();}
});
