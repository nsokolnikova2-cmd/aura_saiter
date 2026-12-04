-- Run AFTER cloud/schema.sql in Supabase SQL Editor.
-- Webhook secrets stay in a private, non-API schema. Never paste a webhook into
-- shared room settings, sync-config.js, GitHub, or chat.
-- EXTENSIONS-BEGIN
create extension if not exists pg_net with schema extensions;
-- EXTENSIONS-END
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public, anon, authenticated;
create table if not exists voc_private.discord_config (
  id integer primary key check(id=1),
  webhook_url text not null,
  site_url text not null,
  enabled boolean not null default true
);
create table if not exists voc_private.discord_outbox (
  post_id text primary key,
  title text not null,
  status text not null default 'pending' check(status in ('pending','sending','sent','dead','cancelled')),
  attempts integer not null default 0,
  next_attempt timestamptz not null default now(),
  request_id bigint,
  attempted_at timestamptz,
  last_status integer,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
revoke all on all tables in schema voc_private from public, anon, authenticated;
alter table voc_private.discord_config enable row level security;
alter table voc_private.discord_outbox enable row level security;

create or replace function voc_private.configure_discord(p_webhook text, p_site text)
returns void language plpgsql set search_path='' as $$
begin
  if p_webhook !~ '^https://discord\.com/api/webhooks/[0-9]+/[A-Za-z0-9._-]+$' then
    raise exception 'INVALID_DISCORD_WEBHOOK';
  end if;
  if p_site !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~/-]*)?$' then
    raise exception 'INVALID_SITE_URL';
  end if;
  insert into voc_private.discord_config(id,webhook_url,site_url)
    values(1,p_webhook,rtrim(p_site,'/'))
    on conflict(id) do update set webhook_url=excluded.webhook_url,site_url=excluded.site_url,enabled=true;
end $$;

create or replace function voc_private.enqueue_discord_posts()
returns trigger language plpgsql security definer set search_path='' as $$
declare entry record;
begin
  -- Initial room import / installation must not spam the channel with all history.
  if old.state is null then return new; end if;
  for entry in select key,value from jsonb_each(coalesce(new.state->'articles','{}')) loop
    if not (coalesce(old.state->'articles','{}') ? entry.key) then
      insert into voc_private.discord_outbox(post_id,title)
        values(entry.key,left(coalesce(entry.value->>'title','Новая публикация'),1500))
        on conflict(post_id) do nothing;
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists voc_discord_new_posts on public.voc_room;
create trigger voc_discord_new_posts after update of state on public.voc_room
for each row when (old.state is distinct from new.state)
execute function voc_private.enqueue_discord_posts();

create or replace function voc_private.dispatch_discord()
returns integer language plpgsql security definer set search_path='' as $$
declare cfg voc_private.discord_config; job voc_private.discord_outbox;
  response record; code integer; delay_seconds double precision; request bigint; sent integer:=0;
  post_link text;
begin
  if not pg_try_advisory_xact_lock(74910523) then return 0; end if;
  select * into cfg from voc_private.discord_config where id=1 and enabled;
  if not found then return 0; end if;
  -- pg_net performs HTTP after commit. Reconcile responses on the next worker run.
  for job in select * from voc_private.discord_outbox where status='sending' for update skip locked loop
    select status_code,timed_out,error_msg,content into response from net._http_response where id=job.request_id;
    if not found then
      if job.attempted_at > now()-interval '5 minutes' then continue; end if;
      code:=null;
    else code:=response.status_code; end if;
    if code between 200 and 299 then
      update voc_private.discord_outbox set status='sent',sent_at=now(),last_status=code where post_id=job.post_id;
    elsif code in (400,401,403,404) or job.attempts>=8 then
      update voc_private.discord_outbox set status='dead',last_status=code where post_id=job.post_id;
    else
      delay_seconds:=least(3600,30*power(2,job.attempts));
      if code=429 then
        begin delay_seconds:=greatest(1,least(3600,(response.content::jsonb->>'retry_after')::double precision));
        exception when others then delay_seconds:=60; end;
        delay_seconds:=coalesce(delay_seconds,60);
      end if;
      update voc_private.discord_outbox set status='pending',request_id=null,last_status=code,
        next_attempt=now()+make_interval(secs=>delay_seconds) where post_id=job.post_id;
    end if;
  end loop;
  for job in select * from voc_private.discord_outbox where status='pending' and next_attempt<=now()
      order by created_at,post_id limit 5 for update skip locked loop
    if not exists(select 1 from public.voc_room where coalesce(state->'articles','{}') ? job.post_id) then
      update voc_private.discord_outbox set status='cancelled' where post_id=job.post_id; continue;
    end if;
    post_link:=cfg.site_url || '/';
    if job.post_id ~ '^[A-Za-z0-9_-]+$' then post_link:=post_link || '?post=' || job.post_id; end if;
    request:=net.http_post(url:=cfg.webhook_url || '?wait=true',
      body:=jsonb_build_object('content',job.title || E'\n' || post_link,
        'allowed_mentions',jsonb_build_object('parse','[]'::jsonb)),
      headers:=jsonb_build_object('Content-Type','application/json'),timeout_milliseconds:=10000);
    update voc_private.discord_outbox set status='sending',attempts=attempts+1,request_id=request,attempted_at=now()
      where post_id=job.post_id;
    sent:=sent+1;
  end loop;
  return sent;
end $$;
revoke all on all functions in schema voc_private from public, anon, authenticated;
commit;
-- SCHEDULER-BEGIN
-- Supabase supports pg_cron. If enabling it needs Dashboard approval, enable it
-- in Database -> Extensions and rerun this scheduling block.
create extension if not exists pg_cron with schema pg_catalog;
select cron.unschedule(jobid) from cron.job where jobname='voc-discord-delivery';
select cron.schedule('voc-discord-delivery','* * * * *','select voc_private.dispatch_discord();');
-- SCHEDULER-END
-- NEXT: configure_discord must be called by the owner in SQL Editor (see COMMUNITY.md).
-- No delivery happens until a valid webhook is configured. Stream support is out of scope.
