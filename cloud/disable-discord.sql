-- Optional: run in Supabase SQL Editor ONLY if Discord was installed previously.
-- Retires Discord without deleting site data, accounts, votes or private archives.
-- Re-running is safe; pg_cron and Discord tables are not required.
begin;

do $$
declare job record;
begin
  if to_regclass('cron.job') is not null then
    for job in execute 'select jobid from cron.job where jobname = ''voc-discord-delivery''' loop
      execute 'select cron.unschedule($1)' using job.jobid;
    end loop;
  end if;
  if to_regclass('voc_private.discord_config') is not null then
    execute 'update voc_private.discord_config set enabled=false';
  end if;
  if to_regclass('voc_private.discord_outbox') is not null then
    execute 'update voc_private.discord_outbox set status=''cancelled'' where status in (''pending'',''sending'')';
  end if;
end $$;

-- Only the retired Discord trigger and functions are removed. No CASCADE.
drop trigger if exists voc_discord_new_posts on public.voc_room;
drop function if exists public.voc_discord_code();
drop function if exists public.voc_discord_unlink();
drop function if exists public.voc_discord_action(text,text,text,text);
drop function if exists voc_private.enqueue_discord_posts();
drop function if exists voc_private.dispatch_discord();
drop function if exists voc_private.configure_discord(text,text);
commit;

-- Separately delete the deployed discord-interactions Edge Function, remove its
-- Discord-only secrets, and revoke the bot/webhook in Discord if no longer used.
-- Existing HTTP requests queued before this transaction may still complete.
-- Private Discord tables are deliberately retained; no site content is erased.
