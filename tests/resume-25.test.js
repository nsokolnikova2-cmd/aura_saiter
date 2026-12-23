const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync('docs/ai-resume-25.txt','utf8').replaceAll("date '2026-12-25'",'(current_date + 2)');
const job='11111111-1111-4111-8111-111111111111',old='22222222-2222-4222-8222-222222222222',target='33333333-3333-4333-8333-333333333333';
async function setup(){
 const db=new PGlite();await db.exec(`create schema voc_private;
 create table public.voc_room(id int primary key);insert into public.voc_room values(1);
 create table voc_private.ai_config(id int primary key,enabled boolean,batch_until date,timezone text,lease_until timestamptz,cooldown_until timestamptz);
 insert into voc_private.ai_config values(1,true,current_date+13,'UTC',null,now()-interval '1 hour');
 create table voc_private.ai_items(id uuid primary key,kind text,target_date date,deleted_at timestamptz,status text,failure_code text,failures int,failure_day date,failure_count_today int,text_retry_at timestamptz,body jsonb);
 insert into voc_private.ai_items values('${old}','assistant',null,null,'draft','',0,current_date,0,null,'{"title":"Черновик редактора"}');
 insert into voc_private.ai_items values('${target}','rp',current_date+2,null,'stale','AI_PROVIDER_FAILED',3,current_date,6,now()+interval '1 day','{"title":"Текст выпуска"}');
 create table voc_private.ai_manual_jobs(id uuid primary key,item_id uuid,state text,phase text,error text,candidate jsonb,updated_at timestamptz,step_token uuid,step_until timestamptz,context jsonb);
 insert into voc_private.ai_manual_jobs values('${job}','${old}','queued','write','AI_PROVIDER_FAILED',null,timestamp '2026-12-22 17:01:30.505801' at time zone 'Asia/Yekaterinburg',null,null,'{"request":"old request"}');
 create table voc_private.ai_calendar_jobs(state text);create table voc_private.ai_audit(action text,item_id uuid);`);return db;
}
async function snapshot(db){return (await db.query(`select (select jsonb_agg(to_jsonb(i) order by id) from voc_private.ai_items i) items,(select jsonb_agg(to_jsonb(j) order by id) from voc_private.ai_manual_jobs j) jobs,(select to_jsonb(c) from voc_private.ai_config c) config,(select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) from voc_private.ai_audit a) audit`)).rows[0];}
test('Close precisely the observed orphan and permit one retry without deleting drafts or altering config',async()=>{
 const db=await setup();try{
  const before=await snapshot(db);await db.exec(sql);const after=await snapshot(db);
  assert.deepEqual(after.config,before.config);assert.equal(after.audit.length,2);
  const bOld=before.items.find(x=>x.id===old),aOld=after.items.find(x=>x.id===old);assert.deepEqual(aOld,bOld);
  const bTarget=before.items.find(x=>x.id===target),aTarget=after.items.find(x=>x.id===target);
  assert.equal(aTarget.failure_count_today,5);assert.equal(aTarget.text_retry_at,null);
  for(const key of Object.keys(bTarget).filter(k=>!['failure_count_today','text_retry_at'].includes(k)))assert.deepEqual(aTarget[key],bTarget[key]);
  assert.equal(after.jobs[0].state,'failed');assert.equal(after.jobs[0].error,'AI_JOB_INTERRUPTED');assert.deepEqual(after.jobs[0].context,before.jobs[0].context);
  await assert.rejects(db.exec(sql),/AI_STATE_CHANGED/);await db.exec('rollback');assert.deepEqual(await snapshot(db),after);
 }finally{await db.close();}
});
test('Changed manual candidate, target count or live lease makes the entire operation a no-op',async()=>{
 const db=await setup();try{
  for(const [change,reset] of [
   ["update voc_private.ai_manual_jobs set candidate='{}'",'update voc_private.ai_manual_jobs set candidate=null'],
   ['update voc_private.ai_items set failure_count_today=7 where id=\''+target+'\'','update voc_private.ai_items set failure_count_today=6 where id=\''+target+'\''],
   ["update voc_private.ai_config set lease_until=now()+interval '3 minutes'",'update voc_private.ai_config set lease_until=null'],
   ["update voc_private.ai_manual_jobs set updated_at=now()","update voc_private.ai_manual_jobs set updated_at=timestamp '2026-12-22 17:01:30.505801' at time zone 'Asia/Yekaterinburg'"]
  ]){
   await db.exec(change);const before=await snapshot(db);await assert.rejects(db.exec(sql),/AI_STATE_CHANGED/);await db.exec('rollback');assert.deepEqual(await snapshot(db),before);await db.exec(reset);
  }
 }finally{await db.close();}
});
