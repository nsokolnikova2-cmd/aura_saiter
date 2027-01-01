const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync('cloud/new-year-greeting-2027.sql','utf8');
async function setup(){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;");
 await db.exec(fs.readFileSync('cloud/schema.sql','utf8'));
 await db.exec("insert into auth.users values('a1111111-1111-4111-8111-111111111111'); insert into public.voc_profiles(id,username,is_admin) values('a1111111-1111-4111-8111-111111111111','Dofri Sanders',true)");
 await db.exec(fs.readFileSync('cloud/roles.sql','utf8'));
 await db.exec(fs.readFileSync('cloud/shadow.sql','utf8').split('-- SCHEDULER-BEGIN')[0]);
 const state=JSON.parse(fs.readFileSync('state.json','utf8'));await db.query('update public.voc_room set state=$1::jsonb where id=1',[JSON.stringify(state)]);
 await db.exec(fs.readFileSync('cloud/news-bot.sql','utf8').split('-- SCHEDULER-BEGIN')[0]+'\ncommit;');
 await db.exec(fs.readFileSync('cloud/shadow-bot.sql','utf8').split('-- SCHEDULER-BEGIN')[0]+'\ncommit;');
 await db.exec("create schema cron;create table cron.job(jobname text,active boolean);insert into cron.job values('voc-news-bot',true),('voc-shadow-bot',true)");
 return db;
}
test('both greeting posts queue once with the same image and full personal greeting in bot-visible lead',async()=>{
 const db=await setup();try{
  await db.exec(sql);await db.exec(sql);
  const a=(await db.query("select state->'articles'->'editorial-new-year-2027' a from public.voc_room where id=1")).rows[0].a;
  const b=(await db.query("select * from public.voc_shadow_posts where id='sh-editorial-new-year-2027'")).rows[0];
  assert.equal(a.bannerImage,b.image);assert.match(a.lead,/температура совсем не спадает/);assert.equal(a.lead,b.lead);assert.ok([...a.lead].length<=700);assert.equal(b.status,'published');
  assert.equal((await db.query("select count(*)::int n from voc_private.news_bot_queue where article_id='editorial-new-year-2027'")).rows[0].n,1);
  assert.equal((await db.query("select count(*)::int n from voc_private.shadow_bot_queue where post_id='sh-editorial-new-year-2027'")).rows[0].n,1);
 }finally{await db.close();}
});
test('bot disabled or ID conflict aborts without publishing the other post',async()=>{
 const db=await setup();try{
  await db.exec("update voc_private.shadow_bot_config set enabled=false");await assert.rejects(db.exec(sql),/NEW_YEAR_BOTS_NOT_READY/);await db.exec('rollback');
  assert.equal((await db.query("select state->'articles' ? 'editorial-new-year-2027' a from public.voc_room")).rows[0].a,false);
  await db.exec("update voc_private.shadow_bot_config set enabled=true;insert into public.voc_shadow_posts(id,rubric,title) values('sh-editorial-new-year-2027','win','existing')");
  await assert.rejects(db.exec(sql),/NEW_YEAR_PARTIAL_CONFLICT/);await db.exec('rollback');
  assert.equal((await db.query("select state->'articles' ? 'editorial-new-year-2027' a from public.voc_room")).rows[0].a,false);
 }finally{await db.close();}
});
