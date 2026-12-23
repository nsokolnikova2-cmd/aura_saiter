const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const id='11111111-1111-4111-8111-111111111111';
const sql=fs.readFileSync('docs/ai-one-retry-25.txt','utf8').replaceAll("date '2026-12-25'",'(current_date + 2)');
async function setup(){
 const db=new PGlite();
 await db.exec(`create schema voc_private;
 create table public.voc_room(id int primary key);insert into public.voc_room values(1);
 create table voc_private.ai_config(id int primary key,enabled boolean,batch_until date,timezone text,lease_until timestamptz,cooldown_until timestamptz);
 insert into voc_private.ai_config values(1,true,current_date+13,'UTC',null,null);
 create table voc_private.ai_items(id uuid primary key,kind text,target_date date,deleted_at timestamptz,status text,failure_code text,failures int,failure_day date,failure_count_today int,text_retry_at timestamptz,body jsonb);
 create table voc_private.ai_calendar_jobs(state text);create table voc_private.ai_manual_jobs(state text);
 create table voc_private.ai_audit(action text,item_id uuid);
 insert into voc_private.ai_items values('${id}','rp',current_date+2,null,'stale','AI_PROVIDER_FAILED',3,current_date,6,now()+interval '1 day','{"title":"Сохранённый текст"}');`);
 return db;
}
test('One extra retry changes only a single eligible date, preserves content and is not repeatable',async()=>{
 const db=await setup();try{
  const before=(await db.query('select * from voc_private.ai_items')).rows[0];
  await db.exec(sql);const after=(await db.query('select * from voc_private.ai_items')).rows[0];
  assert.equal(after.failure_count_today,5);assert.equal(after.text_retry_at,null);
  for(const key of Object.keys(before).filter(key=>!['failure_count_today','text_retry_at'].includes(key)))assert.deepEqual(after[key],before[key]);
  assert.equal((await db.query('select count(*)::int n from voc_private.ai_audit')).rows[0].n,1);
  await db.exec("update voc_private.ai_items set failure_count_today=6,text_retry_at=now()+interval '1 day'");
  await db.exec(sql);const again=(await db.query('select * from voc_private.ai_items')).rows[0];
  assert.equal(again.failure_count_today,6);assert.ok(again.text_retry_at);
  assert.equal((await db.query('select count(*)::int n from voc_private.ai_audit')).rows[0].n,1);
 }finally{await db.close();}
});
test('One extra retry is blocked by live jobs or cooldown, and ignores other errors or attempts',async()=>{
 const db=await setup();try{
  await db.exec("update voc_private.ai_config set cooldown_until=now()+interval '1 hour'");
  await assert.rejects(db.exec(sql),/AI_BUSY_OR_PAUSED/);await db.exec('rollback');
  await db.exec('update voc_private.ai_config set cooldown_until=null;insert into voc_private.ai_calendar_jobs values(\'queued\')');
  await assert.rejects(db.exec(sql),/AI_BUSY_OR_PAUSED/);await db.exec('rollback');
  await db.exec("delete from voc_private.ai_calendar_jobs;update voc_private.ai_items set failure_code='AI_CONTINUITY_FAILED'");
  await db.exec(sql);assert.equal((await db.query('select failure_count_today from voc_private.ai_items')).rows[0].failure_count_today,6);
  await db.exec("update voc_private.ai_items set failure_code='AI_PROVIDER_LIMIT'");await db.exec(sql);
  assert.equal((await db.query('select count(*)::int n from voc_private.ai_audit')).rows[0].n,0);
 }finally{await db.close();}
});
