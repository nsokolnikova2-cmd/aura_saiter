const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const patch=fs.readFileSync('cloud/ai-provider-retry-recovery.sql','utf8');
const quota='Квота ИИ на сегодня исчерпана или слишком много запросов';
async function setup(){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 const id='a1111111-1111-4111-8111-111111111111';
 await db.query('insert into auth.users values($1)',[id]);
 await db.query('insert into public.voc_profiles(id,username,is_admin) values($1,$2,true)',[id,'Dofri Sanders']);
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 await db.exec(fs.readFileSync('cloud/ai-editor.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
 await db.exec(fs.readFileSync('cloud/shadow.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
 return db;
}
async function shadow(db,action,data){return (await db.query('select public.voc_shadow($1,$2::jsonb) as r',[action,JSON.stringify(data)])).rows[0].r;}
const token=async db=>(await db.query('select token from voc_private.shadow_config where id=1')).rows[0].token;

test('quota retry patch preserves data, changes only the intended cooldown and is idempotent',async()=>{
 const db=await setup();try{
  await db.exec("update voc_private.ai_config set used=8,last_error='AI_PROVIDER_LIMIT',cooldown_until=now()+interval '20 hours',batch_until=current_date+13");
  await db.exec("insert into voc_private.shadow_tasks(kind,topic,status,attempts) values('topic','keep this','queued',3),('topic','failed already','failed',4)");
  await db.exec("insert into voc_private.shadow_queue(article_id,force,attempts) values('article-1',true,4)");
  const snap=async()=>(await db.query("select (select jsonb_agg(to_jsonb(x) order by topic) from voc_private.shadow_tasks x) as tasks,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_queue x) as queue,(select jsonb_agg(to_jsonb(x)) from voc_private.ai_items x) as items")).rows[0];
  const before=await snap(); await db.exec(patch); assert.deepEqual(await snap(),before);
  const cfg=(await db.query("select used,batch_until,extract(epoch from cooldown_until-now())::float8 as seconds from voc_private.ai_config where id=1")).rows[0];
  assert.equal(cfg.used,8);assert.ok(cfg.batch_until);assert.ok(cfg.seconds>7100&&cfg.seconds<=7200);
  await db.exec(patch);assert.deepEqual(await snap(),before);
  await db.exec("update voc_private.ai_config set last_error='OTHER',cooldown_until=now()+interval '9 hours'");
  await db.exec(patch);
  const untouched=(await db.query('select extract(epoch from cooldown_until-now())::float8 as seconds from voc_private.ai_config')).rows[0].seconds;
  assert.ok(untouched>32000,'other errors are not shortened');
 }finally{await db.close();}
});

test('quota errors preserve CIS tasks and intercept queue beyond normal retry limit, while unrelated errors stay bounded',async()=>{
 const db=await setup();try{
  await db.exec(patch); const t=await token(db);
  const id=(await db.query("insert into voc_private.shadow_tasks(kind,topic,status,attempts) values('topic','Provider retry','queued',4) returning id")).rows[0].id;
  await db.exec("insert into voc_private.shadow_queue(article_id,force,attempts) values('source',true,5)");
  for(let i=0;i<6;i++){
   const a=await shadow(db,'task_done',{token:t,taskId:id,result:'retry',reason:quota,retryAfter:1800}); assert.equal(a.retryIn,1800);
   const b=await shadow(db,'ai_done',{token:t,articleId:'source',result:'retry',reason:quota,retryAfter:1800}); assert.ok(b.retryIn>=1800);
  }
  const task=(await db.query('select status,attempts from voc_private.shadow_tasks where id=$1',[id])).rows[0];assert.deepEqual(task,{status:'queued',attempts:4});
  assert.equal((await db.query("select attempts from voc_private.shadow_queue where article_id='source'")).rows[0].attempts,5);
  await shadow(db,'task_done',{token:t,taskId:id,result:'retry',reason:'other error',retryAfter:0});
  assert.equal((await db.query('select status from voc_private.shadow_tasks where id=$1',[id])).rows[0].status,'failed');
  const r=await shadow(db,'ai_done',{token:t,articleId:'source',result:'retry',reason:'other error',retryAfter:0});assert.equal(r.dropped,true);
 }finally{await db.close();}
});

test('patch rejects active work and incompatible versions without changing cooldown or functions',async()=>{
 const db=await setup();try{
  await db.exec("update voc_private.ai_config set last_error='AI_PROVIDER_LIMIT',cooldown_until=now()+interval '10 hours',lease_until=now()+interval '1 minute'");
  await assert.rejects(db.exec(patch),/AI_RETRY_BUSY/);await db.exec('rollback');
  let c=(await db.query('select extract(epoch from cooldown_until-now())::float8 s from voc_private.ai_config')).rows[0];assert.ok(c.s>35000);
  await db.exec('update voc_private.ai_config set lease_until=null');
  const definition=(await db.query("select pg_get_functiondef('public.voc_shadow(text,jsonb)'::regprocedure) as d")).rows[0].d;
  await db.exec(definition.replace('if t.attempts>=4 then','if t.attempts>=8 then'));
  await assert.rejects(db.exec(patch),/AI_RETRY_VERSION_TASK/);await db.exec('rollback');
  c=(await db.query('select extract(epoch from cooldown_until-now())::float8 s from voc_private.ai_config')).rows[0];assert.ok(c.s>35000);
  const w=(await db.query("select pg_get_functiondef('public.voc_ai_worker(text,jsonb)'::regprocedure) as d")).rows[0].d;
  assert.doesNotMatch(w,/interval '2 hours'/);
 }finally{await db.close();}
});

test('editor fail schedules a bounded retry without consuming budget or clearing the draft',async()=>{
 const db=await setup();try{
  await db.exec(patch);
  const item=(await db.query("insert into voc_private.ai_items(kind,body,notes) values('assistant',$1::jsonb,'keep notes') returning id,revision",[JSON.stringify({title:'Keep me'})])).rows[0];
  const lease='c3333333-3333-4333-8333-333333333333';
  await db.query("update voc_private.ai_config set used=8,lease=$1,lease_until=now()+interval '3 minutes'",[lease]);
  const result=(await db.query("select public.voc_ai_worker('fail',$1::jsonb) r",[JSON.stringify({id:item.id,revision:item.revision,lease,error:'AI_PROVIDER_LIMIT'})])).rows[0].r;assert.equal(result.ok,true);
  const cfg=(await db.query("select used,last_error,lease,extract(epoch from cooldown_until-now())::float8 as delay from voc_private.ai_config")).rows[0];
  assert.equal(cfg.used,8);assert.equal(cfg.last_error,'AI_PROVIDER_LIMIT');assert.equal(cfg.lease,null);assert.ok(cfg.delay>0&&cfg.delay<=7200);
  const saved=(await db.query('select body,notes,failures from voc_private.ai_items where id=$1',[item.id])).rows[0];
  assert.deepEqual(saved.body,{title:'Keep me'});assert.equal(saved.notes,'keep notes');assert.equal(saved.failures,0);
 }finally{await db.close();}
});

test('30-minute upgrade shortens only provider delay, preserves data and is idempotent',async()=>{
 const db=await setup();try{
  await db.exec(patch);
  await db.exec("update voc_private.ai_config set used=8,last_error='AI_PROVIDER_LIMIT',cooldown_until=now()+interval '2 hours',batch_until=current_date+13");
  await db.exec("insert into voc_private.shadow_tasks(kind,topic,status,attempts) values('topic','keep this','queued',3),('topic','failed already','failed',4)");
  await db.exec("insert into voc_private.shadow_queue(article_id,force,attempts) values('article-1',true,4)");
  await db.exec("insert into voc_private.ai_items(kind,body,notes) values('assistant','{\"title\":\"Draft\"}'::jsonb,'keep')");
  const snap=async()=>(await db.query("select (select jsonb_agg(to_jsonb(x) order by topic) from voc_private.shadow_tasks x) as tasks,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_queue x) as queue,(select jsonb_agg(to_jsonb(x)) from voc_private.ai_items x) as items")).rows[0];
  const before=await snap();const sql=fs.readFileSync('cloud/ai-provider-retry-30m.sql','utf8');await db.exec(sql);assert.deepEqual(await snap(),before);
  let c=(await db.query("select used,batch_until,extract(epoch from cooldown_until-now())::float8 as seconds from voc_private.ai_config")).rows[0];
  assert.equal(c.used,8);assert.ok(c.batch_until);assert.ok(c.seconds>1700&&c.seconds<=1800);
  await db.exec(sql);assert.deepEqual(await snap(),before);
  await db.exec("update voc_private.ai_config set cooldown_until=now()+interval '5 minutes'");await db.exec(sql);
  c=(await db.query("select extract(epoch from cooldown_until-now())::float8 seconds from voc_private.ai_config")).rows[0];assert.ok(c.seconds>250&&c.seconds<=300);
  await db.exec("update voc_private.ai_config set last_error='OTHER',cooldown_until=now()+interval '2 hours'");await db.exec(sql);
  c=(await db.query("select extract(epoch from cooldown_until-now())::float8 seconds from voc_private.ai_config")).rows[0];assert.ok(c.seconds>7100);
  const t=await token(db);const id=(await db.query("select id from voc_private.shadow_tasks where topic='keep this'")).rows[0].id;
  await shadow(db,'task_done',{token:t,taskId:id,result:'retry',reason:quota,retryAfter:1800});
  assert.deepEqual((await db.query('select status,attempts from voc_private.shadow_tasks where id=$1',[id])).rows[0],{status:'queued',attempts:3});
 }finally{await db.close();}
});

test('30-minute upgrade rejects older worker and active work without changing cooldown',async()=>{
 const db=await setup();try{
  const sql=fs.readFileSync('cloud/ai-provider-retry-30m.sql','utf8');
  await db.exec("update voc_private.ai_config set last_error='AI_PROVIDER_LIMIT',cooldown_until=now()+interval '2 hours'");
  await assert.rejects(db.exec(sql),/AI_RETRY_30M_VERSION/);await db.exec('rollback');
  let c=(await db.query('select extract(epoch from cooldown_until-now())::float8 s from voc_private.ai_config')).rows[0];assert.ok(c.s>7100);
  await db.exec(patch);await db.exec("update voc_private.ai_config set lease_until=now()+interval '1 minute'");
  await assert.rejects(db.exec(sql),/AI_RETRY_BUSY/);await db.exec('rollback');
  c=(await db.query('select extract(epoch from cooldown_until-now())::float8 s from voc_private.ai_config')).rows[0];assert.ok(c.s>7100);
 }finally{await db.close();}
});

test('30-minute upgrade schedules future quota retry within 30 minutes without touching text',async()=>{
 const db=await setup();try{
  await db.exec(patch);await db.exec(fs.readFileSync('cloud/ai-provider-retry-30m.sql','utf8'));
  const item=(await db.query("insert into voc_private.ai_items(kind,body,notes) values('assistant',$1::jsonb,'keep notes') returning id,revision",[JSON.stringify({title:'Keep me'})])).rows[0];
  const lease='c3333333-3333-4333-8333-333333333333';
  await db.query("update voc_private.ai_config set used=8,lease=$1,lease_until=now()+interval '3 minutes'",[lease]);
  await db.query("select public.voc_ai_worker('fail',$1::jsonb)",[JSON.stringify({id:item.id,revision:item.revision,lease,error:'AI_PROVIDER_LIMIT'})]);
  const cfg=(await db.query("select used,last_error,lease,extract(epoch from cooldown_until-now())::float8 as delay from voc_private.ai_config")).rows[0];
  assert.equal(cfg.used,8);assert.equal(cfg.last_error,'AI_PROVIDER_LIMIT');assert.equal(cfg.lease,null);assert.ok(cfg.delay>0&&cfg.delay<=1800);
  const saved=(await db.query('select body,notes,failures from voc_private.ai_items where id=$1',[item.id])).rows[0];assert.deepEqual(saved.body,{title:'Keep me'});assert.equal(saved.notes,'keep notes');assert.equal(saved.failures,0);
 }finally{await db.close();}
});

test('30-second upgrade accepts either prior installed version, shortens only provider cooldown, and preserves all work',async()=>{
 for(const version of ['2h','30m']){
  const db=await setup();try{
   await db.exec(patch);if(version==='30m')await db.exec(fs.readFileSync('cloud/ai-provider-retry-30m.sql','utf8'));
   await db.exec("update voc_private.ai_config set used=8,last_error='AI_PROVIDER_LIMIT',cooldown_until=now()+interval '3 hours',batch_until=current_date+13");
   await db.exec("insert into voc_private.shadow_tasks(kind,topic,status,attempts) values('topic','keep task','queued',3),('topic','failed already','failed',4)");
   await db.exec("insert into voc_private.shadow_queue(article_id,force,attempts) values('source',true,4)");
   await db.exec("insert into voc_private.ai_items(kind,body,notes) values('assistant','{\"title\":\"Draft\"}'::jsonb,'keep notes')");
   const snap=async()=>(await db.query("select (select jsonb_agg(to_jsonb(x) order by topic) from voc_private.shadow_tasks x) tasks,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_queue x) queue,(select jsonb_agg(to_jsonb(x)) from voc_private.ai_items x) items")).rows[0];
   const before=await snap(),sql=fs.readFileSync('cloud/ai-provider-retry-30s.sql','utf8');
   await db.exec(sql);assert.deepEqual(await snap(),before);
   let c=(await db.query("select used,batch_until,extract(epoch from cooldown_until-now())::float8 seconds from voc_private.ai_config")).rows[0];
   assert.equal(c.used,8);assert.ok(c.batch_until);assert.ok(c.seconds>25&&c.seconds<=30);
   await db.exec(sql);assert.deepEqual(await snap(),before);
   await db.exec("update voc_private.ai_config set cooldown_until=now()+interval '5 seconds'");await db.exec(sql);
   c=(await db.query('select extract(epoch from cooldown_until-now())::float8 seconds from voc_private.ai_config')).rows[0];assert.ok(c.seconds>0&&c.seconds<=5);
   await db.exec("update voc_private.ai_config set last_error='OTHER',cooldown_until=now()+interval '2 hours'");await db.exec(sql);
   c=(await db.query('select extract(epoch from cooldown_until-now())::float8 seconds from voc_private.ai_config')).rows[0];assert.ok(c.seconds>7100);
   const t=await token(db),id=(await db.query("select id from voc_private.shadow_tasks where topic='keep task'")).rows[0].id;
   await shadow(db,'task_done',{token:t,taskId:id,result:'retry',reason:quota,retryAfter:1800});
   assert.deepEqual((await db.query('select status,attempts from voc_private.shadow_tasks where id=$1',[id])).rows[0],{status:'queued',attempts:3});
  }finally{await db.close();}
 }
});

test('30-second upgrade fails closed on incompatible version or active lease',async()=>{
 const db=await setup();try{
  const sql=fs.readFileSync('cloud/ai-provider-retry-30s.sql','utf8');
  await db.exec("update voc_private.ai_config set last_error='AI_PROVIDER_LIMIT',cooldown_until=now()+interval '2 hours'");
  await assert.rejects(db.exec(sql),/AI_RETRY_30S_VERSION/);await db.exec('rollback');
  let c=(await db.query('select extract(epoch from cooldown_until-now())::float8 s from voc_private.ai_config')).rows[0];assert.ok(c.s>7100);
  await db.exec(patch);await db.exec("update voc_private.ai_config set lease_until=now()+interval '1 minute'");
  await assert.rejects(db.exec(sql),/AI_RETRY_BUSY/);await db.exec('rollback');
  c=(await db.query('select extract(epoch from cooldown_until-now())::float8 s from voc_private.ai_config')).rows[0];assert.ok(c.s>7100);
 }finally{await db.close();}
});

test('future provider refusal uses 30-second cooldown, counts the error and preserves saved text',async()=>{
 const db=await setup();try{
  await db.exec(patch);await db.exec(fs.readFileSync('cloud/ai-provider-retry-30s.sql','utf8'));
  const item=(await db.query("insert into voc_private.ai_items(kind,body,notes) values('assistant',$1::jsonb,'keep notes') returning id,revision",[JSON.stringify({title:'Keep me'})])).rows[0];
  const lease='c3333333-3333-4333-8333-333333333333';
  await db.query("update voc_private.ai_config set used=8,lease=$1,lease_until=now()+interval '3 minutes'",[lease]);
  await db.query("select public.voc_ai_worker('fail',$1::jsonb)",[JSON.stringify({id:item.id,revision:item.revision,lease,error:'AI_PROVIDER_LIMIT'})]);
  const cfg=(await db.query("select used,last_error,lease,extract(epoch from cooldown_until-now())::float8 as delay from voc_private.ai_config")).rows[0];
  assert.equal(cfg.used,8);assert.equal(cfg.last_error,'AI_PROVIDER_LIMIT');assert.equal(cfg.lease,null);assert.ok(cfg.delay>25&&cfg.delay<=30);
  const saved=(await db.query('select body,notes,failures,failure_count_today from voc_private.ai_items where id=$1',[item.id])).rows[0];
  assert.deepEqual(saved.body,{title:'Keep me'});assert.equal(saved.notes,'keep notes');assert.equal(saved.failures,0);assert.equal(saved.failure_count_today,1);
 }finally{await db.close();}
});

test('full Supabase diagnostic is read-only, reports statuses and redacts arbitrary secrets and content',async()=>{
 const db=await setup();try{
  await db.exec('create schema cron;create table cron.job(jobname text,active boolean,schedule text)');
  await db.exec("insert into cron.job values('voc-ai-editor',true,'* * * * *'),('voc-ai-publish',true,'* * * * *'),('voc-shadow-ai',false,'30 seconds'),('SECRET-CRON',true,'* * * * *')");
  await db.exec(patch);await db.exec(fs.readFileSync('cloud/ai-provider-retry-30s.sql','utf8'));
  await db.exec("update voc_private.ai_config set scheduler_token='SECRET_CONFIG_TOKEN',endpoint='https://private.example/SECRET',last_error='SECRET_FREEFORM' where id=1");
  await db.exec("update voc_private.shadow_config set token='SECRET_SHADOW_TOKEN',last_error='SECRET_SHADOW_ERROR' where id=1");
  await db.exec("insert into voc_private.ai_items(kind,target_date,body,notes,failures,failure_day,failure_count_today) values('rp',current_date,'{\"title\":\"SECRET_TITLE\",\"lead\":\"SECRET_BODY\"}'::jsonb,'SECRET_NOTES',2,current_date,3)");
  await db.exec("insert into voc_private.shadow_tasks(kind,topic,brief,status,error) values('topic','SECRET_TOPIC','SECRET_BRIEF','failed','SECRET_ERROR')");
  await db.exec("insert into voc_private.shadow_queue(article_id,force,last_error) values('SECRET_ID',true,'SECRET_QUEUE_ERROR')");
  await db.exec("alter table voc_private.ai_calendar_jobs drop constraint ai_calendar_jobs_phase_check");
  await db.exec("insert into voc_private.ai_calendar_jobs(item_id,state,phase,context,error) select id,'failed','SECRET_PHASE','{\"token\":\"SECRET_JOB\"}'::jsonb,'SECRET_ERROR' from voc_private.ai_items where kind='rp'");
  const snap=async()=>(await db.query("select (select jsonb_agg(to_jsonb(x)) from voc_private.ai_config x) a,(select jsonb_agg(to_jsonb(x)) from voc_private.ai_items x) i,(select jsonb_agg(to_jsonb(x)) from voc_private.ai_calendar_jobs x) j,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_tasks x) t,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_queue x) q,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_config x) s")).rows[0];
  const before=await snap();const sql=fs.readFileSync('docs/site-ai-full-diagnostic.sql','utf8');
  assert.doesNotMatch(sql.replace(/^\s*--.*$/gm,''),/\b(insert|update|delete|truncate|alter|drop|create|do)\b/i);
  const result=(await db.query(sql)).rows[0].diagnostic;assert.deepEqual(await snap(),before);
  assert.equal(result.installed.provider_retry_30s,true);assert.equal(result.ai.last_error,'OTHER');assert.equal(result.kns.config.last_error,'OTHER');
  assert.equal(result.kns.queue_total,1);assert.equal(result.schedulers.length,3);assert.equal(result.calendar[0].errors_that_day,3);assert.equal(result.calendar_jobs[0].phase,'OTHER');
  assert.doesNotMatch(JSON.stringify(result),/SECRET|private\.example/);
 }finally{await db.close();}
});

test('30-second upgrade schedules KNS provider-limit retries without losing work or changing other delays',async()=>{
 const db=await setup();try{
  await db.exec(patch);
  await db.query("insert into voc_private.shadow_tasks(kind,topic,status,attempts,error,not_before) values('topic','limited','queued',4,$1,now()+interval '30 minutes'),('topic','other','queued',2,'other error',now()+interval '30 minutes'),('topic','failed','failed',4,$1,now()+interval '30 minutes')",[quota]);
  await db.query("insert into voc_private.shadow_queue(article_id,attempts,last_error,not_before) values('limited',5,$1,now()+interval '30 minutes'),('other',2,'other error',now()+interval '30 minutes')",[quota]);
  const sql=fs.readFileSync('cloud/ai-provider-retry-30s.sql','utf8');await db.exec(sql);
  const tasks=(await db.query("select topic,status,attempts,extract(epoch from not_before-now())::float8 delay from voc_private.shadow_tasks order by topic")).rows;
  assert.ok(tasks.find(t=>t.topic==='limited').delay<=30);assert.ok(tasks.find(t=>t.topic==='other').delay>1700);assert.ok(tasks.find(t=>t.topic==='failed').delay>1700);
  const queue=(await db.query("select article_id,attempts,extract(epoch from not_before-now())::float8 delay from voc_private.shadow_queue order by article_id")).rows;
  assert.ok(queue.find(q=>q.article_id==='limited').delay<=30);assert.ok(queue.find(q=>q.article_id==='other').delay>1700);
  const t=await token(db),id=(await db.query("select id from voc_private.shadow_tasks where topic='limited'")).rows[0].id;
  for(let i=0;i<6;i++){
   assert.equal((await shadow(db,'task_done',{token:t,taskId:id,result:'retry',reason:quota,retryAfter:1800})).retryIn,30);
   assert.equal((await shadow(db,'ai_done',{token:t,articleId:'limited',result:'retry',reason:quota,retryAfter:1800})).retryIn,30);
  }
  assert.deepEqual((await db.query('select status,attempts from voc_private.shadow_tasks where id=$1',[id])).rows[0],{status:'queued',attempts:4});
  assert.equal((await db.query("select attempts from voc_private.shadow_queue where article_id='limited'")).rows[0].attempts,5);
  assert.equal((await shadow(db,'task_done',{token:t,taskId:id,result:'retry',reason:'other error',retryAfter:0})).failed,true);
  assert.equal((await shadow(db,'ai_done',{token:t,articleId:'limited',result:'retry',reason:'other error',retryAfter:0})).dropped,true);
 }finally{await db.close();}
});

test('follow-up scheduler diagnostic is read-only, filters cron history and never exposes secret text',async()=>{
 const db=await setup();try{
  await db.exec("create schema cron; create table cron.job(jobid bigint,jobname text,active boolean,schedule text,command text);create table cron.job_run_details(jobid bigint,runid bigint,start_time timestamptz,end_time timestamptz,status text,return_message text)");
  await db.exec("insert into cron.job values(1,'voc-ai-editor',true,'* * * * *','SECRET_COMMAND'),(2,'voc-ai-publish',true,'* * * * *','SECRET_COMMAND'),(3,'voc-shadow-ai',true,'30 seconds','SECRET_COMMAND'),(4,'SECRET_JOB',true,'* * * * *','SECRET_COMMAND')");
  await db.exec("insert into cron.job_run_details values(1,1,now()-interval '5 minutes',now(),'failed','SECRET_ERROR'),(1,2,now()-interval '2 days',now(),'failed','SECRET_ERROR'),(4,3,now(),now(),'failed','SECRET_ERROR')");
  await db.exec("update voc_private.ai_config set endpoint='SECRET_URL',scheduler_token='SECRET_TOKEN',last_error='SECRET_ERROR',batch_until=current_date+13");
  await db.exec("insert into voc_private.shadow_queue(article_id,force,not_before) values('SECRET_ID',false,now()-interval '1 minute')");
  const before=(await db.query('select to_jsonb(c) x from voc_private.ai_config c')).rows[0];
  const sql=fs.readFileSync('docs/ai-scheduler-followup.sql','utf8');assert.doesNotMatch(sql.replace(/^\s*--.*$/gm,''),/\b(insert|update|delete|truncate|alter|drop|create|do)\b/i);
  const result=(await db.query(sql)).rows[0].diagnostic;assert.deepEqual((await db.query('select to_jsonb(c) x from voc_private.ai_config c')).rows[0],before);
  assert.equal(result.cron.find(x=>x.jobname==='voc-ai-editor').runs_last_hour,1);assert.equal(result.cron.find(x=>x.jobname==='voc-ai-editor').failures_last_hour,1);
  assert.equal(result.kns_queue.ready_not_forced,1);assert.equal(result.kns_queue.ready_forced,0);assert.equal(result.ai.last_error,'OTHER');assert.doesNotMatch(JSON.stringify(result),/SECRET/);
 }finally{await db.close();}
});

test('one complete site diagnostic safely aggregates AI, cron, optional modules, storage and queue status',async()=>{
 const db=await setup();try{
  await db.exec("create schema cron; create table cron.job(jobid bigint,jobname text,active boolean,schedule text,command text);create table cron.job_run_details(jobid bigint,runid bigint,start_time timestamptz,end_time timestamptz,status text,return_message text)");
  await db.exec("insert into cron.job values(1,'voc-ai-editor',true,'* * * * *','SECRET_COMMAND'),(2,'voc-ai-publish',true,'* * * * *','SECRET_COMMAND'),(3,'voc-shadow-ai',true,'30 seconds','SECRET_COMMAND'),(4,'voc-bv',true,'*/3 * * * *','SECRET_COMMAND'),(5,'SECRET_JOB',true,'* * * * *','SECRET_COMMAND')");
  await db.exec("insert into cron.job_run_details values(1,1,now()-interval '5 minutes',now(),'failed','SECRET_ERROR'),(4,2,now(),now(),'succeeded','SECRET_ERROR'),(5,3,now(),now(),'failed','SECRET_ERROR')");
  await db.exec("create schema storage; create table storage.buckets(id text,public boolean,file_size_limit bigint); insert into storage.buckets values('voc-images',true,123),('SECRET_BUCKET',false,12)");
  await db.exec("create table voc_private.news_bot_queue(id text, status text,last_error text);insert into voc_private.news_bot_queue values('SECRET_ID','failed','SECRET_ERROR')");
  await db.exec("update voc_private.ai_config set endpoint='SECRET_URL',scheduler_token='SECRET_TOKEN',last_error='SECRET_ERROR',batch_until=current_date+13");
  await db.exec("update voc_private.shadow_config set token='SECRET_SHADOW',last_error='SECRET_SHADOW_ERROR'");
  await db.exec("insert into voc_private.ai_items(kind,target_date,body,notes) values('rp',current_date,'{\"title\":\"SECRET_TITLE\"}'::jsonb,'SECRET_NOTES')");
  await db.exec("insert into voc_private.shadow_tasks(kind,topic,brief,status,error) values('topic','SECRET_TOPIC','SECRET_BRIEF','failed','SECRET_ERROR')");
  await db.exec("insert into voc_private.shadow_queue(article_id,force,not_before) values('SECRET_ID',false,now()-interval '1 minute')");
  const before=(await db.query("select (select jsonb_agg(to_jsonb(x)) from voc_private.ai_config x) a,(select jsonb_agg(to_jsonb(x)) from voc_private.ai_items x) i,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_queue x) q,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_tasks x) t,(select jsonb_agg(to_jsonb(x)) from voc_private.news_bot_queue x) n")).rows[0];
  const sql=fs.readFileSync('docs/site-complete-readonly-diagnostic.sql','utf8');
  await db.exec('begin read only');
  const result=(await db.query(sql)).rows[0].diagnostic;
  await db.exec('rollback');
  const after=(await db.query("select (select jsonb_agg(to_jsonb(x)) from voc_private.ai_config x) a,(select jsonb_agg(to_jsonb(x)) from voc_private.ai_items x) i,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_queue x) q,(select jsonb_agg(to_jsonb(x)) from voc_private.shadow_tasks x) t,(select jsonb_agg(to_jsonb(x)) from voc_private.news_bot_queue x) n")).rows[0];
  assert.deepEqual(after,before);assert.equal(result.tables.ai_settings.present,true);assert.equal(result.tables.galaxy_maps.present,false);
  assert.equal(result.queues.news_bot.failed,1);assert.equal(result.queues.kns_bot.unavailable,true);assert.equal(result.storage.length,1);
  assert.equal(result.ai_and_kns.ai.last_error,'OTHER');assert.equal(result.scheduler_history.kns_queue.ready_not_forced,1);
  assert.equal(result.all_schedulers.find(x=>x.name==='voc-ai-editor').failures_last_hour,1);assert.equal(result.all_schedulers.find(x=>x.name==='voc-bv').runs_last_hour,1);
  assert.doesNotMatch(JSON.stringify(result),/SECRET/);
 }finally{await db.close();}
});

test('one complete site diagnostic returns partial results when optional modules and cron are missing',async()=>{
 const db=new PGlite();try{
  const result=(await db.query(fs.readFileSync('docs/site-complete-readonly-diagnostic.sql','utf8'))).rows[0].diagnostic;
  assert.equal(result.ai_and_kns.unavailable,true);assert.equal(result.scheduler_history.unavailable,true);assert.equal(result.all_schedulers.unavailable,true);
  assert.equal(result.storage.unavailable,true);assert.equal(result.queues.news_bot.unavailable,true);assert.equal(result.tables.core.present,false);
 }finally{await db.close();}
});

test('forced KNS queue wakeup patch preserves queued data and wakes only eligible work',async()=>{
 const db=await setup();try{
  await db.exec("create schema net;create table public.test_kns_wakeups(id int);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language plpgsql as $$begin insert into public.test_kns_wakeups values(1);return 1;end$$;");
  const file=fs.readFileSync('cloud/shadow.sql','utf8'),start=file.indexOf('create or replace function voc_private.shadow_tick()'),end=file.indexOf('end $$;',start)+7;
  const source=file.slice(start,end),newClause="and not exists(select 1 from voc_private.shadow_queue where not_before<=now() and (locked_until is null or locked_until<now())\n      and (force or (c.ai_enabled and (select count(*) from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start())<c.daily_limit))) then /* SHADOW_FORCE_WAKEUP_V1 */";
  const oldClause="and not (c.ai_enabled and exists(select 1 from voc_private.shadow_queue where not_before<=now() and (locked_until is null or locked_until<now()))\n      and (select count(*) from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start())<c.daily_limit) then";
  assert.ok(source.includes(newClause));await db.exec(source.replace(newClause,oldClause));
  await db.exec("update voc_private.shadow_config set ai_enabled=false,daily_enabled=false");
  await db.exec("insert into voc_private.shadow_queue(article_id,force,attempts,last_error,not_before) values('keep-me',true,3,'keep error',now()-interval '1 minute')");
  const row=async()=>(await db.query('select to_jsonb(q) q from voc_private.shadow_queue q')).rows[0].q;
  const before=await row(),patch=fs.readFileSync('cloud/shadow-forced-queue-wakeup.sql','utf8');
  await db.exec('select voc_private.shadow_tick()');assert.equal((await db.query('select count(*)::int n from public.test_kns_wakeups')).rows[0].n,0);
  await db.exec(patch);await db.exec(patch);assert.deepEqual(await row(),before);
  await db.exec('select voc_private.shadow_tick()');assert.equal((await db.query('select count(*)::int n from public.test_kns_wakeups')).rows[0].n,1);
  assert.deepEqual(await row(),before);assert.equal((await db.query('select ai_enabled from voc_private.shadow_config')).rows[0].ai_enabled,false);
  await db.exec("update voc_private.shadow_queue set force=false;select voc_private.shadow_tick()");assert.equal((await db.query('select count(*)::int n from public.test_kns_wakeups')).rows[0].n,1);
  await db.exec("update voc_private.shadow_queue set force=true,not_before=now()+interval '1 hour';select voc_private.shadow_tick()");assert.equal((await db.query('select count(*)::int n from public.test_kns_wakeups')).rows[0].n,1);
  await db.exec("update voc_private.shadow_queue set not_before=now()-interval '1 hour',locked_until=now()+interval '1 minute';select voc_private.shadow_tick()");assert.equal((await db.query('select count(*)::int n from public.test_kns_wakeups')).rows[0].n,1);
  await db.exec("update voc_private.shadow_queue set force=false,locked_until=null;update voc_private.shadow_config set ai_enabled=true;select voc_private.shadow_tick()");assert.equal((await db.query('select count(*)::int n from public.test_kns_wakeups')).rows[0].n,2);
  await db.exec(source.replace(newClause,'and false then'));
  await assert.rejects(db.exec(patch),/SHADOW_FORCE_WAKEUP_VERSION/);await db.exec('rollback');
 }finally{await db.close();}
});
