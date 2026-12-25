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
