'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync('cloud/weekly-transition.sql','utf8');
const owner='a1111111-1111-4111-8111-111111111111';
async function setup(){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 await db.query('insert into auth.users values($1)',[owner]);
 await db.query("insert into public.voc_profiles(id,username,is_admin) values($1,'Dofri Sanders',true)",[owner]);
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 await db.exec(fs.readFileSync('cloud/ai-editor.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
 await db.exec(fs.readFileSync('cloud/shadow.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
 await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(require('../state.json'))]);
 await db.exec(`create schema cron;create table cron.job(jobid bigint,jobname text,active boolean,schedule text);
   create function cron.alter_job(job_id bigint,schedule text default null,command text default null,database text default null,username text default null,active boolean default null) returns void language sql as $$ update cron.job set active=coalesce($6,cron.job.active) where jobid=$1 $$;
   insert into cron.job values(1,'voc-ai-editor',true,'* * * * *'),(2,'voc-ai-publish',true,'* * * * *'),(3,'voc-publications-second',true,'1 second'),(4,'voc-shadow-ai',true,'30 seconds');
   create table voc_private.scheduled_publications(id uuid primary key default gen_random_uuid(),status text,revision bigint default 1,updated_at timestamptz default now(),payload jsonb);
   update voc_private.ai_config set enabled=true,auto_publish=true,batch_until=current_date+13,used=6;
   update voc_private.shadow_config set daily_enabled=true,ai_enabled=true;
   insert into voc_private.scheduled_publications(status,payload) values('pending','{"text":"keep pending"}'),('failed','{"text":"keep failed"}'),('published','{"text":"keep published"}');
   insert into voc_private.shadow_tasks(kind,topic,status,mode,publish_at) values('daily','daily','queued','publish',null),('topic','scheduled','queued','publish',now()+interval '1 day'),('topic','editor draft','queued','draft',null);
   insert into public.voc_shadow_posts(id,rubric,title,status,created_at) values('future','win','keep future','published',now()+interval '1 day'),('waiting','win','keep waiting','waiting',now());
   insert into voc_private.ai_items(kind,target_date,body) values('rp',current_date+1,'{"title":"keep draft"}');`);
 return db;
}
test('transition cancels planned publications while keeping drafts and publishes two notices exactly once',async()=>{
 const db=await setup();try{
  const result=(await db.exec(sql)).at(-1).rows[0].result;
  assert.equal(result.cancelled_scheduled,2);assert.equal(result.shadow_posts_to_draft,2);assert.equal(result.shadow_tasks_to_draft,2);
  assert.equal(result.announcements_published,2);assert.equal(result.weekly_ai_automation_installed,false);
  assert.deepEqual((await db.query('select enabled,auto_publish,batch_until,used from voc_private.ai_config')).rows[0],{enabled:false,auto_publish:false,batch_until:null,used:6});
  assert.deepEqual((await db.query('select daily_enabled,ai_enabled from voc_private.shadow_config')).rows[0],{daily_enabled:false,ai_enabled:false});
  assert.equal((await db.query("select count(*)::int n from voc_private.scheduled_publications where status='cancelled' and payload->>'text' like 'keep %'")).rows[0].n,2);
  assert.equal((await db.query("select count(*)::int n from public.voc_shadow_posts where id in ('future','waiting') and status='draft'")).rows[0].n,2);
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_tasks where topic in ('daily','scheduled') and mode='draft'")).rows[0].n,2);
  assert.equal((await db.query("select count(*)::int n from voc_private.ai_items where body->>'title'='keep draft'")).rows[0].n,1);
  assert.equal((await db.query("select count(*)::int n from cron.job where jobname='voc-shadow-ai' and active")).rows[0].n,1);
  assert.equal((await db.query("select count(*)::int n from cron.job where jobname<>'voc-shadow-ai' and not active")).rows[0].n,3);
  let room=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  assert.ok(room.articles['editorial-weekly-transition']);assert.equal(room.postOrder[0],'editorial-weekly-transition');
  assert.equal((await db.query("select status from public.voc_shadow_posts where id='sh-editorial-weekly-transition'")).rows[0].status,'published');
  await db.exec("update public.voc_shadow_posts set status='published' where id='waiting'");
  assert.equal((await db.query("select status from public.voc_shadow_posts where id='waiting'")).rows[0].status,'draft','late background work cannot revive a cancelled post');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  await db.exec("update public.voc_shadow_posts set status='published' where id='waiting'");
  assert.equal((await db.query("select status from public.voc_shadow_posts where id='waiting'")).rows[0].status,'published','explicit editor publication remains possible');
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  await assert.rejects(db.exec("insert into voc_private.shadow_tasks(kind,topic,mode) values('daily','late','publish')"),/DAILY_RELEASE_DISABLED/);
  await db.exec("insert into voc_private.scheduled_publications(status,payload) values('pending','{\"text\":\"created later\"}')");
  await db.exec(sql);
  assert.equal((await db.query("select count(*)::int n from voc_private.scheduled_publications where status='pending'")).rows[0].n,1,'never cancels later work on repeated install');
  room=(await db.query('select state from public.voc_room where id=1')).rows[0].state;
  assert.equal(room.postOrder.filter(x=>x==='editorial-weekly-transition').length,1);
  assert.equal((await db.query("select public.voc_ai_calendar_worker('take','{}') r")).rows[0].r.reason,'preparation_off');
 }finally{await db.close();}
});

test('transition is atomic when AI work is active or the target post already exists',async()=>{
 const db=await setup();try{
  await db.exec("update voc_private.ai_config set lease_until=now()+interval '1 minute'");
  await assert.rejects(db.exec(sql),/WEEKLY_TRANSITION_BUSY/);await db.exec('rollback');
  assert.deepEqual((await db.query('select enabled,auto_publish from voc_private.ai_config')).rows[0],{enabled:true,auto_publish:true});
  assert.equal((await db.query("select count(*)::int n from voc_private.scheduled_publications where status='pending'")).rows[0].n,1);
  assert.equal((await db.query("select count(*)::int n from public.voc_shadow_posts where id='sh-editorial-weekly-transition'")).rows[0].n,0);
  await db.exec("update voc_private.ai_config set lease_until=null;insert into public.voc_shadow_posts(id,rubric,title) values('sh-editorial-weekly-transition','win','existing')");
  await assert.rejects(db.exec(sql),/WEEKLY_TRANSITION_SITE_CONFLICT/);await db.exec('rollback');
  assert.equal((await db.query('select enabled from voc_private.ai_config')).rows[0].enabled,true);
 }finally{await db.close();}
});
