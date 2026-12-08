const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync('cloud/disable-discord.sql','utf8');

test('Discord removal: no SDK, vulnerable transitive dependency or executable browser integration remains',()=>{
 const pkg=require('../package.json'),lock=require('../package-lock.json');
 assert.ok(!pkg.devDependencies['@discord/embedded-app-sdk']);
 for(const name of Object.keys(lock.packages))assert.ok(!/node_modules\/(?:@discord\/embedded-app-sdk|zod)$/.test(name));
 for(const file of ['app.js','vendor/cloud-sync.js','index.html']){
  // Build name contains "no-discord", but executable integrations must be gone.
  const source=fs.readFileSync(file,'utf8').replaceAll('20261204-no-discord-44','BUILD');
  assert.doesNotMatch(source,/discord/i,file);
 }
 for(const file of ['vendor/discord-activity.js','discord-config.js','.github/workflows/register-discord-commands.yml','supabase/functions/discord-interactions/index.ts'])assert.ok(!fs.existsSync(file));
});

for(const installed of [false,true])test(`Discord disable SQL: repeatable, optional services installed=${installed}, site and AI preserved`,async()=>{
 const db=new PGlite();try{
  await db.exec(`create schema voc_private;create table public.voc_room(id int,state jsonb);
   insert into public.voc_room values(1,'{"articles":{"one":{"title":"Keep"}}}');
   create table voc_private.ai_jobs(id int);insert into voc_private.ai_jobs values(1);`);
  if(installed)await db.exec(`
   create schema cron;create table cron.job(jobid int,jobname text);
   insert into cron.job values(1,'voc-discord-delivery'),(2,'voc-ai-editor');
   create function cron.unschedule(bigint) returns boolean language plpgsql as $$begin delete from cron.job where jobid=$1;return true;end$$;
   create table voc_private.discord_config(enabled boolean);insert into voc_private.discord_config values(true);
   create table voc_private.discord_outbox(status text);insert into voc_private.discord_outbox values('pending'),('sending'),('sent');
   create table voc_private.discord_links(id text);insert into voc_private.discord_links values('archive');
   create function public.voc_discord_code() returns jsonb language sql as $$select '{}'::jsonb$$;
   create function public.voc_discord_unlink() returns jsonb language sql as $$select '{}'::jsonb$$;
   create function public.voc_discord_action(text,text,text,text default '') returns jsonb language sql as $$select '{}'::jsonb$$;
   create function voc_private.dispatch_discord() returns integer language sql as $$select 1$$;
   create function voc_private.configure_discord(text,text) returns void language sql as $$select$$;
   create function voc_private.enqueue_discord_posts() returns trigger language plpgsql as $$begin return new;end$$;
   create trigger voc_discord_new_posts after update on public.voc_room for each row execute function voc_private.enqueue_discord_posts();`);
  await db.exec(sql);await db.exec(sql);
  assert.equal((await db.query('select count(*)::int as n from voc_private.ai_jobs')).rows[0].n,1);
  assert.equal((await db.query('select state from public.voc_room')).rows[0].state.articles.one.title,'Keep');
  assert.equal((await db.query("select to_regprocedure('public.voc_discord_action(text,text,text,text)') as f")).rows[0].f,null);
  if(installed){
   assert.deepEqual((await db.query('select jobname from cron.job')).rows,[{jobname:'voc-ai-editor'}]);
   assert.equal((await db.query('select enabled from voc_private.discord_config')).rows[0].enabled,false);
   assert.deepEqual((await db.query('select status from voc_private.discord_outbox order by status')).rows.map(r=>r.status),['cancelled','cancelled','sent']);
   assert.equal((await db.query('select count(*)::int as n from voc_private.discord_links')).rows[0].n,1);
  }
 }finally{await db.close();}
});
