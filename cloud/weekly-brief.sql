-- Еженедельные сводки для редакторов обоих сайтов.
-- Не возобновляет ежедневные выпуски и не публикует материалы. Новая
-- техническая задача будит только ИИ-сводку; редакторы решают, что выпускать.
-- По умолчанию: воскресенье, 12:00 CRS (Москва), предыдущие 7 суток.
-- Ставьте после Edge Function weekly-ai; старые функции ИИ не заменяются.
begin;
lock table voc_private.shadow_tasks,voc_private.shadow_queue,public.voc_shadow_posts in share row exclusive mode;
do $guard$
begin
 if to_regclass('voc_private.weekly_transition_audit') is null
    or not exists(select 1 from voc_private.weekly_transition_audit where id='weekly-transition-v1')
    or to_regprocedure('voc_private.shadow_can_edit(uuid)') is null
    or to_regclass('cron.job') is null or to_regprocedure('cron.schedule(text,text,text)') is null
    or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
  raise exception 'WEEKLY_BRIEF_PREREQUISITES: no changes made';
 end if;
 if (to_regclass('voc_private.weekly_jobs') is not null or to_regclass('voc_private.weekly_config') is not null
   or to_regprocedure('public.voc_weekly_worker(text,jsonb)') is not null
   or to_regprocedure('public.voc_weekly(text)') is not null
   or to_regprocedure('voc_private.weekly_enqueue(timestamptz)') is not null
   or to_regprocedure('voc_private.weekly_sources(text,timestamptz,timestamptz)') is not null
   or to_regprocedure('voc_private.weekly_dispatch()') is not null) and not (
    to_regclass('voc_private.weekly_jobs') is not null and to_regclass('voc_private.weekly_config') is not null
    and (select count(*) from pg_catalog.pg_proc where oid in (
      to_regprocedure('public.voc_weekly_worker(text,jsonb)'),to_regprocedure('public.voc_weekly(text)'),
      to_regprocedure('voc_private.weekly_enqueue(timestamptz)'),to_regprocedure('voc_private.weekly_sources(text,timestamptz,timestamptz)'),
      to_regprocedure('voc_private.weekly_dispatch()')) and position('WEEKLY_BRIEF_V1' in prosrc)>0)=5
   ) then raise exception 'WEEKLY_BRIEF_VERSION: no changes made';end if;
 if not exists(select 1 from cron.job where jobname='voc-shadow-ai' and active) then
  raise exception 'WEEKLY_BRIEF_SHADOW_SCHEDULER: no changes made';
 end if;
 if exists(select 1 from voc_private.shadow_tasks where status='running' and locked_until>now())
    or exists(select 1 from voc_private.shadow_queue where locked_until>now()) then
  raise exception 'WEEKLY_BRIEF_BUSY: no changes made';
 end if;
 if to_regprocedure('voc_private.weekly_shadow_draft_guard()') is not null and not exists(
   select 1 from pg_catalog.pg_proc where oid=to_regprocedure('voc_private.weekly_shadow_draft_guard()')
    and position('WEEKLY_FORCE_DRAFT_V1' in prosrc)>0) then
  raise exception 'WEEKLY_BRIEF_SHADOW_VERSION: no changes made';
 end if;
 if exists(select 1 from cron.job where jobname='voc-weekly-brief' and command<>'select voc_private.weekly_dispatch();') then
  raise exception 'WEEKLY_BRIEF_SCHEDULER_CONFLICT: no changes made';
 end if;
end $guard$;
-- Every AI-created KNS post is a draft, including previously forced intercepts
-- and work from old clients. An authenticated editor can publish it normally.
create or replace function voc_private.weekly_shadow_draft_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 /* WEEKLY_FORCE_DRAFT_V1 */
 if new.ai and auth.uid() is null then
  new.status:='draft';new.created_at:=least(new.created_at,now());
 end if;
 return new;
end $$;
revoke all on function voc_private.weekly_shadow_draft_guard() from public,anon,authenticated;
drop trigger if exists voc_weekly_ai_draft on public.voc_shadow_posts;
create trigger voc_weekly_ai_draft before insert on public.voc_shadow_posts
 for each row execute function voc_private.weekly_shadow_draft_guard();
-- The old intercept worker must record the actual draft status, not say that
-- the draft was published. Replace only the one matching logging clause.
do $shadow_log$
declare f text;old text;new text;nold int;nnew int;
begin
 if to_regprocedure('public.voc_shadow(text,jsonb)') is null then raise exception 'WEEKLY_BRIEF_SHADOW_VERSION: no changes made';end if;
 select pg_get_functiondef('public.voc_shadow(text,jsonb)'::regprocedure) into f;
 old:=$s$values(v_id,left(coalesce(v_art->>'title',''),300),p_data->>'result',left(coalesce(p_data->>'reason',''),500));$s$;
 new:=$s$values(v_id,left(coalesce(v_art->>'title',''),300),case when p.id is not null and p.status='draft' then 'draft' else p_data->>'result' end,left(coalesce(p_data->>'reason',''),500)); /* WEEKLY_SHADOW_LOG_V1 */$s$;
 nold:=(length(f)-length(replace(f,old,'')))/length(old);
 nnew:=(length(f)-length(replace(f,new,'')))/length(new);
 if nold+nnew<>1 then raise exception 'WEEKLY_BRIEF_SHADOW_VERSION: no changes made';end if;
 if nold=1 then execute replace(f,old,new);end if;
end $shadow_log$;

create table if not exists voc_private.weekly_config(
 id int primary key default 1 check(id=1),
 created_at timestamptz not null default now(),
 scheduler_token text not null default gen_random_uuid()::text||gen_random_uuid()::text,
 hour_crs int not null default 12 check(hour_crs between 0 and 23),
 enabled boolean not null default true
);
-- Restore automatic intercept preparation once; all AI-created results are
-- draft-only. Subsequent installs do not override the owner's choice.
with installed as (insert into voc_private.weekly_config(id) values(1) on conflict(id) do nothing returning id)
update voc_private.shadow_config set ai_enabled=true where id=1 and exists(select 1 from installed);
create table if not exists voc_private.weekly_jobs(
 id uuid primary key default gen_random_uuid(),
 side text not null check(side in ('voc','cis')),
 period_start timestamptz not null, period_end timestamptz not null,
 state text not null default 'queued' check(state in ('queued','running','done','empty','failed')),
 sources jsonb, source_total int, result jsonb,
 attempts int not null default 0, retry_at timestamptz not null default now(),
 lease uuid, lease_until timestamptz, error text not null default '',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(side,period_end)
);
alter table voc_private.weekly_config enable row level security;
alter table voc_private.weekly_jobs enable row level security;
revoke all on voc_private.weekly_config,voc_private.weekly_jobs from public,anon,authenticated;

-- Only published news from this site's own archive; never drafts or future posts.
-- The original source list is frozen at first claim, and shown beside the summary.
create or replace function voc_private.weekly_sources(p_side text,p_start timestamptz,p_end timestamptz)
returns jsonb language sql stable security definer set search_path='' as $$
 /* WEEKLY_BRIEF_V1 */
 with candidates as (
  select e.key id,e.value->>'title' title,coalesce(e.value->>'lead','') lead,
   left(coalesce((e.value->'paragraphs')::text,''),1200) body,
   case when coalesce(e.value->>'createdAt','') ~ '^[0-9]{10,15}$'
    then (e.value->>'createdAt')::numeric else null end stamp
  from public.voc_room r cross join lateral jsonb_each(case when jsonb_typeof(r.state->'articles')='object' then r.state->'articles' else '{}'::jsonb end) e
  where p_side='voc' and r.id=1 and e.key<>'editorial-weekly-transition'
  union all
  select s.id,s.title,s.lead,left(s.body,1200),floor(extract(epoch from s.created_at)*1000)
  from public.voc_shadow_posts s where p_side='cis' and s.status='published' and s.id<>'sh-editorial-weekly-transition'
 ), bounded as (
  select * from candidates where stamp>=extract(epoch from p_start)*1000 and stamp<extract(epoch from p_end)*1000
    and coalesce(title,'')<>''
 ), numbered as (
  select *,row_number() over(order by stamp desc,id) num,count(*) over() total from bounded
 ), chosen as (select * from numbered where num<=40)
 select jsonb_build_object('total',coalesce(max(total),0),'sources',coalesce(jsonb_agg(
  jsonb_build_object('key',num::text,'id',id,'title',left(title,300),'lead',left(lead,800),'body',body,'at',stamp)
  order by num) filter(where num is not null),'[]'::jsonb)) from chosen
$$;
revoke all on function voc_private.weekly_sources(text,timestamptz,timestamptz) from public,anon,authenticated;

-- A distinct weekly boundary is enqueued once per side. Do not backfill weeks
-- preceding installation or revive past daily jobs.
create or replace function voc_private.weekly_enqueue(p_now timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.weekly_config;local_now timestamp;end_local timestamp;boundary timestamptz;
begin
 /* WEEKLY_BRIEF_V1 */
 select * into c from voc_private.weekly_config where id=1;
 if not found or not c.enabled then return;end if;
 local_now:=p_now at time zone 'Europe/Moscow';
 end_local:=date_trunc('week',local_now)+interval '6 days'+make_interval(hours=>c.hour_crs);
 if local_now<end_local then end_local:=end_local-interval '7 days';end if;
 boundary:=end_local at time zone 'Europe/Moscow';
 if boundary<=c.created_at then return;end if;
 insert into voc_private.weekly_jobs(side,period_start,period_end)
 select side,boundary-interval '7 days',boundary from (values('voc'),('cis')) x(side)
 on conflict(side,period_end) do nothing;
end $$;
revoke all on function voc_private.weekly_enqueue(timestamptz) from public,anon,authenticated;

-- Only the private Edge service role can claim/complete work. The tick token
-- merely authorises a wake-up, not direct data access or publication.
create or replace function public.voc_weekly_worker(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare j voc_private.weekly_jobs;src jsonb;v_lease uuid;ev jsonb;quota boolean;
begin
 /* WEEKLY_BRIEF_V1 */
 if p_action='auth' then
  return jsonb_build_object('ok',length(coalesce(p_data->>'token',''))>=32 and
    coalesce(p_data->>'token','')=(select scheduler_token from voc_private.weekly_config where id=1));
 elsif p_action='claim' then
  select * into j from voc_private.weekly_jobs
   where (state='queued' and retry_at<=now()) or (state='running' and lease_until<now())
   order by period_end,created_at,side limit 1 for update skip locked;
  if not found then return jsonb_build_object('idle',true);end if;
  if j.sources is null then
   src:=voc_private.weekly_sources(j.side,j.period_start,j.period_end);
   update voc_private.weekly_jobs set sources=src->'sources',source_total=(src->>'total')::int where id=j.id returning * into j;
  end if;
  if jsonb_array_length(j.sources)=0 then
   update voc_private.weekly_jobs set state='empty',lease=null,lease_until=null,error='',updated_at=now() where id=j.id;
   return jsonb_build_object('idle',true,'empty',true);
  end if;
  v_lease:=gen_random_uuid();
  update voc_private.weekly_jobs set state='running',lease=v_lease,lease_until=now()+interval '3 minutes',attempts=attempts+1,updated_at=now() where id=j.id;
  return jsonb_build_object('id',j.id,'lease',v_lease,'side',j.side,'periodStart',j.period_start,'periodEnd',j.period_end,
    'sources',j.sources,'total',j.source_total);
 elsif p_action in ('complete','fail') then
  select * into j from voc_private.weekly_jobs where id=(p_data->>'id')::uuid for update;
  if not found or j.state<>'running' or j.lease is distinct from (p_data->>'lease')::uuid or j.lease_until<=now() then
   return jsonb_build_object('ok',false,'stale',true);
  end if;
  if p_action='fail' then
   quota:=p_data->>'error'='AI_PROVIDER_LIMIT';
   update voc_private.weekly_jobs set state=case when quota or attempts<4 then 'queued' else 'failed' end,
    retry_at=now()+case when quota then interval '30 seconds' else interval '5 minutes' end,
    error=case when quota then 'AI_PROVIDER_LIMIT' else 'AI_PROVIDER_FAILED' end,
    lease=null,lease_until=null,updated_at=now() where id=j.id;
   return jsonb_build_object('ok',true);
  end if;
  if jsonb_typeof(p_data->'events') is distinct from 'array' or jsonb_array_length(p_data->'events') not between 1 and 40 then
   raise exception 'WEEKLY_INVALID_RESULT';
  end if;
  for ev in select value from jsonb_array_elements(p_data->'events') loop
   if jsonb_typeof(ev) is distinct from 'object' or jsonb_typeof(ev->'source') is distinct from 'string'
      or jsonb_typeof(ev->'summary') is distinct from 'string' or char_length(btrim(ev->>'summary')) not between 5 and 1000
      or not exists(select 1 from jsonb_array_elements(j.sources) s where s->>'key'=ev->>'source') then
    raise exception 'WEEKLY_INVALID_RESULT';
   end if;
  end loop;
  update voc_private.weekly_jobs set state='done',result=p_data->'events',error='',lease=null,lease_until=null,updated_at=now() where id=j.id;
  return jsonb_build_object('ok',true);
 else raise exception 'WEEKLY_INVALID_ACTION';end if;
end $$;
revoke all on function public.voc_weekly_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_weekly_worker(text,jsonb) to service_role;

-- Separate, explicitly authorised editorial views. The result is never a post.
create or replace function public.voc_weekly(p_side text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor public.voc_profiles;allowed boolean:=false;
begin
 /* WEEKLY_BRIEF_V1 */
 if auth.uid() is null or p_side not in ('voc','cis') then raise exception 'EDITOR_REQUIRED';end if;
 if p_side='cis' then allowed:=voc_private.shadow_can_edit(auth.uid());
 else
  select * into actor from public.voc_profiles where id=auth.uid();
  allowed:=coalesce(actor.access_role in ('owner','deputy','editor'),false)
   and not (actor.access_role='editor' and exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||actor.id::text)));
 end if;
 if not allowed then raise exception 'EDITOR_REQUIRED';end if;
 return jsonb_build_object('version',1,'hourCRS',(select hour_crs from voc_private.weekly_config where id=1),
  'schedulerReady',(select coalesce((select enabled from voc_private.weekly_config where id=1),false) and exists(select 1 from cron.job where jobname='voc-weekly-brief' and active)),
  'items',coalesce((select jsonb_agg(to_jsonb(q) order by q.period_end desc) from (
   select period_start,period_end,state,source_total,sources,result,attempts,retry_at,error,updated_at
   from voc_private.weekly_jobs where side=p_side order by period_end desc limit 4) q),'[]'::jsonb));
end $$;
revoke all on function public.voc_weekly(text) from public,anon;
grant execute on function public.voc_weekly(text) to authenticated;

create or replace function voc_private.weekly_dispatch() returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.ai_config;weekly_token text;
begin
 /* WEEKLY_BRIEF_V1 */
 perform voc_private.weekly_enqueue(now());
 if not exists(select 1 from voc_private.weekly_jobs where state='queued' and retry_at<=now() or state='running' and lease_until<now()) then return;end if;
 select * into c from voc_private.ai_config where id=1;
 select scheduler_token into weekly_token from voc_private.weekly_config where id=1;
 if length(coalesce(weekly_token,''))<32 then return;end if;
 if c.endpoint !~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/ai-editor/?$' then return;end if;
 -- Derive only the project endpoint; the private token never enters browser code.
 perform net.http_post(url:=regexp_replace(c.endpoint,'/ai-editor/?$','/weekly-ai'),
  body:=jsonb_build_object('token',weekly_token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
end $$;
revoke all on function voc_private.weekly_dispatch() from public,anon,authenticated;
do $schedule$
begin
 if not exists(select 1 from cron.job where jobname='voc-weekly-brief') then
  perform cron.schedule('voc-weekly-brief','* * * * *','select voc_private.weekly_dispatch();');
 end if;
end $schedule$;
commit;
select 'weekly-brief-installed-no-auto-publication' as result;
