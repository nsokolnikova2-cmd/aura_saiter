-- Bounded AI recovery. Existing posts, queue, settings, quotas and secrets stay intact.
begin;
do $$ begin
 perform 1 from public.voc_room where id=1 for update;
 if exists(select 1 from voc_private.ai_config where lease_until>now()) then
  raise exception 'AI_BUSY: wait until the active request finishes (up to 3 minutes), then retry.';
 end if;
end $$;
-- AI-RELIABILITY-COLUMNS-BEGIN
alter table voc_private.ai_items add column if not exists failure_code text not null default '';
alter table voc_private.ai_items add column if not exists failure_day date;
alter table voc_private.ai_items add column if not exists failure_count_today integer not null default 0;
alter table voc_private.ai_items add column if not exists text_retry_at timestamptz;

create or replace function voc_private.ai_failure_ready(i voc_private.ai_items,last_error text default '') returns boolean
language sql stable set search_path='' as $$
 select i.failures<3 or (
  coalesce(nullif(i.failure_code,''),last_error) in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED')
  and (i.text_retry_at is null or i.text_retry_at<=now())
  and (i.failure_day is distinct from current_date or i.failure_count_today<6)
 )
$$;

create or replace function public.voc_ai_worker(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c voc_private.ai_config;i voc_private.ai_items;today date;due boolean;ctx jsonb;room_rev bigint;token uuid;actor public.voc_profiles;pid text;image_id uuid;image_only boolean:=false;news_hash text;
begin
 perform 1 from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 today:=(now() at time zone c.timezone)::date;
 if p_action='tick_auth' then
  return jsonb_build_object('ok',(c.enabled or c.batch_until is not null) and length(coalesce(p_data->>'token',''))>32 and p_data->>'token'=c.scheduler_token);
 elsif p_action='claim' then
  if p_data->>'actor' is not null then
   select * into actor from public.voc_profiles where id=(p_data->>'actor')::uuid;
   if not found or actor.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
   if actor.access_role='editor' and exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||actor.id::text)) then raise exception 'BANNED';end if;
  elsif not c.enabled and c.batch_until is null then return jsonb_build_object('idle',true);end if;
  if c.lease_until>now() then return jsonb_build_object('idle',true,'reason','busy');end if;
  if c.cooldown_until>now() then raise exception 'AI_COOLDOWN';end if;
  if c.budget_day<>current_date then c.used:=0;end if;
  if p_data->>'id' is not null then
   select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid for update;
   if not found or i.status in ('paused','published') or (i.kind='assistant' and (actor.id is null or (actor.access_role='editor' and i.owner_id<>actor.id))) then raise exception 'AI_DRAFT_NOT_READY';end if;
  else
   insert into voc_private.ai_items(kind,target_date) select 'rp',d::date from generate_series(today::timestamp,(today+13)::timestamp,interval '1 day') d on conflict(target_date) do nothing;
   select * into i from voc_private.ai_items where kind='rp' and status not in ('paused','published') and target_date between today and coalesce(c.batch_until,today+13)
    and (body is null or status='stale' or (voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and p_data->>'protocol'='2') or (target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))) and (c.used+2<=c.daily_limit or (voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and p_data->>'protocol'='2' and not(target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0)))) order by target_date limit 1 for update;
   if not found then
    if c.used+2>c.daily_limit and exists(select 1 from voc_private.ai_items where kind='rp' and target_date between today and coalesce(c.batch_until,today+13) and status not in ('paused','published') and (body is null or status='stale')) then raise exception 'AI_DAILY_LIMIT';end if;
    if not exists(select 1 from voc_private.ai_items t where t.target_date between today and c.batch_until and voc_private.ai_image_needed(t)) then
     update voc_private.ai_config set batch_until=null where id=1;
    end if;
    return jsonb_build_object('idle',true);
   end if;
   if not voc_private.ai_failure_ready(i,c.last_error) then return jsonb_build_object('idle',true,'reason',case when coalesce(nullif(i.failure_code,''),c.last_error) in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') then 'retry_wait' else 'needs_attention' end,'retryAt',i.text_retry_at);end if;
  end if;
  image_only:=p_data->>'protocol'='2' and p_data->>'id' is null and i.kind='rp' and i.body is not null and i.status in ('draft','approved') and voc_private.ai_image_needed(i)
   and not(i.target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0));
  if not image_only and c.used+2>c.daily_limit then raise exception 'AI_DAILY_LIMIT';end if;
  if char_length(coalesce(p_data->>'notes',''))>8000 then raise exception 'AI_INPUT_TOO_LARGE';end if;
  token:=gen_random_uuid();
  update voc_private.ai_config set lease=token,lease_until=now()+interval '3 minutes',budget_day=current_date,used=c.used where id=1;
  select state_revision,md5(coalesce(state->'articles','{}')::text) into room_rev,news_hash from public.voc_room where id=1;
  -- Explicit bounded canon + archive + ordered plan. Source text is data, not instructions.
  ctx:=jsonb_build_object('canon',c.canon,'contextRevision',c.context_revision,'roomRevision',room_rev,'date',i.target_date,
   'newsContext',news_hash,'imageOnly',image_only,'media',coalesce((select jsonb_agg(to_jsonb(m)) from (select * from voc_private.ai_media where approved order by created_at desc limit 100) m),'[]'),'today',today,'item',to_jsonb(i),'notes',coalesce(p_data->>'notes',i.notes),
   'archive',coalesce((select jsonb_agg(x) from (select jsonb_build_object('topicId',value->>'aiTopicId','title',value->>'title','date',value->>'createdAt','lead',value->>'lead','paragraphs',left((value->'paragraphs')::text,2500)) x from public.voc_room r,jsonb_each(coalesce(r.state->'articles','{}')) order by (value->>'createdAt')::numeric desc nulls last limit 60) q),'[]'),
   'plan',coalesce((select jsonb_agg(jsonb_build_object('date',target_date,'status',status,'body',case when body is null then null else jsonb_build_object('topicId',body->'topicId','title',body->'title','lead',body->'lead','text',left((body->'paragraphs')::text,1500)) end) order by target_date) from voc_private.ai_items where kind='rp' and id<>i.id and target_date between today-14 and today+13 and status not in ('paused','stale')),'[]'));
  return ctx||jsonb_build_object('lease',token);
 elsif p_action in ('complete','complete_image','fail') then
  if (p_data->>'lease')::uuid is distinct from c.lease or c.lease_until<now() then raise exception 'AI_LEASE_EXPIRED';end if;
  if p_action='fail' then
   if p_data->>'imageOnly'='true' then
    update voc_private.ai_items set image_attempted=true,image_attempts=image_attempts+1,image_retry_at=now()+interval '5 minutes',image_error='context_changed'
     where id=(p_data->>'id')::uuid and revision=(p_data->>'revision')::bigint and status in ('draft','approved');
    update voc_private.ai_config set lease=null,lease_until=null where id=1;
    return jsonb_build_object('ok',true);
   end if;
   update voc_private.ai_items set failure_code=left(coalesce(p_data->>'error','AI_FAILED'),150),
    failure_day=current_date,failure_count_today=case when failure_day=current_date then failure_count_today else 0 end+1,
    text_retry_at=case when p_data->>'error' in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') and failures>=2
     then case when (case when failure_day=current_date then failure_count_today else 0 end)+1>=6 then (current_date+1)::timestamptz+interval '1 minute' else now()+interval '15 minutes' end else null end,
    failures=failures+case when p_data->>'error'='AI_PROVIDER_LIMIT' then 0 else 1 end,problems=case when jsonb_typeof(p_data->'problems')='array' then p_data->'problems' else problems end where id=(p_data->>'id')::uuid and revision=(p_data->>'revision')::bigint;
   if p_data->>'error'='AI_CONTINUITY_FAILED' then
    update voc_private.ai_items set status='stale',revision=revision+1,verified_room=null where id=(p_data->>'id')::uuid and revision=(p_data->>'revision')::bigint and status in ('draft','approved') returning * into i;
    if found and i.kind='rp' then
     update voc_private.ai_items set status='stale',revision=revision+1 where kind='rp' and target_date>i.target_date and status in ('draft','approved');
     update voc_private.ai_config set context_revision=context_revision+1 where id=1;
    end if;
   end if;
   update voc_private.ai_config set lease=null,lease_until=null,last_error=left(coalesce(p_data->>'error','AI_FAILED'),150),cooldown_until=case when p_data->>'error'='AI_PROVIDER_LIMIT' then ((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC') else now()+interval '30 seconds' end where id=1;
   return jsonb_build_object('ok',true);
  end if;
  select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid for update;
  if not found or i.status in ('paused','published') or (p_data->>'revision')::bigint is distinct from i.revision
   or (p_data->>'contextRevision')::bigint is distinct from c.context_revision
   or (case when p_data->>'newsContext' is not null then p_data->>'newsContext' is distinct from (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) else (p_data->>'roomRevision')::bigint is distinct from (select state_revision from public.voc_room where id=1) end) then raise exception 'AI_CONTEXT_CHANGED';end if;
  -- Recheck an interactive caller after the slow provider request (revocation).
  if p_data->>'actor' is not null and not exists(select 1 from public.voc_profiles p where p.id=(p_data->>'actor')::uuid and p.access_role in ('owner','deputy','editor') and (p.access_role<>'editor' or not exists(select 1 from public.voc_room r where r.id=1 and coalesce(r.state->'bannedUsers','{}') ? ('acc:'||p.id::text)))) then raise exception 'EDITOR_REQUIRED';end if;
  if p_action='complete_image' then
   if i.body is null or i.status not in ('draft','approved') then raise exception 'AI_DRAFT_NOT_READY';end if;
   image_id:=voc_private.ai_store_image(p_data->'image');
   if image_id is null then select id into image_id from voc_private.ai_media where approved and id::text=p_data->>'imageId';end if;
   update voc_private.ai_items set image_attempted=true,image_attempts=image_attempts+1,
    image_error=case when image_id is not null then '' when p_data->>'imageError' in ('no_match','rate_limit','timeout','search_unavailable','download_failed','storage_failed','storage_full','cache_busy') then p_data->>'imageError' else 'no_match' end,
    image_retry_at=case when image_id is not null then null when p_data->>'imageError'='rate_limit' then now()+interval '30 minutes' else now()+interval '5 minutes'*(image_attempts+1) end,body=case when image_id is null then body else jsonb_set(body,'{imageId}',to_jsonb(image_id::text)) end,revision=revision+1,updated_at=now() where id=i.id;
   update voc_private.ai_config set lease=null,lease_until=null where id=1;
   return jsonb_build_object('ok',true,'imageOnly',true,'imageFound',image_id is not null);
  end if;
  if not voc_private.ai_body_valid(p_data->'body') or p_data->>'checked' is distinct from 'true' then raise exception 'AI_CONTINUITY_FAILED';end if;
  image_id:=voc_private.ai_store_image(p_data->'image');
  if image_id is not null then p_data:=jsonb_set(p_data,'{body,imageId}',to_jsonb(image_id::text));end if;
  update voc_private.ai_items set failures=0,problems='[]',image_attempted=true,image_attempts=image_attempts+1,
   image_error=case when image_id is not null or exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=p_data->'body'->>'imageId') then '' when p_data->>'imageError' in ('no_match','rate_limit','timeout','search_unavailable','download_failed','storage_failed','storage_full','cache_busy') then p_data->>'imageError' else 'no_match' end,
   image_retry_at=case when image_id is not null or exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=p_data->'body'->>'imageId') then null when p_data->>'imageError'='rate_limit' then now()+interval '30 minutes' else now()+interval '5 minutes'*(image_attempts+1) end,verified_news=p_data->>'newsContext',body=p_data->'body',verified_room=(p_data->>'roomRevision')::bigint,notes=left(coalesce(p_data->>'notes',notes),8000),status=case when status='approved' and body is not distinct from p_data->'body' then 'approved' else 'draft' end,revision=revision+1,updated_at=now() where id=i.id;
  if i.kind='rp' then
   if i.body is distinct from p_data->'body' then
    update voc_private.ai_items set status='stale',revision=revision+1 where kind='rp' and target_date>i.target_date and status in ('draft','approved') and body is not null;
    update voc_private.ai_config set context_revision=context_revision+1 where id=1;
   end if;
   if i.target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0) then pid:=voc_private.ai_publish(i.id);end if;
  end if;
  insert into voc_private.ai_audit(actor,action,item_id) values((p_data->>'actor')::uuid,case when pid is null then 'generated_checked' else 'auto_published' end,i.id);
  update voc_private.ai_config set /* SUCCESS_ONLY_BUDGET */ used=case when budget_day=current_date then used else 0 end+2,budget_day=current_date,lease=null,lease_until=null,last_error='',cooldown_until=null where id=1;
  return jsonb_build_object('ok',true,'postId',pid);
 else raise exception 'AI_INVALID_ACTION';end if;
end $$;

create or replace function voc_private.ai_dispatch() returns void language plpgsql security definer set search_path='' as $$
declare c voc_private.ai_config;
begin
 perform voc_private.ai_publish_due();
 select * into c from voc_private.ai_config where id=1;
 if c.enabled then
  insert into voc_private.ai_items(kind,target_date) select 'rp',d::date from generate_series(((now() at time zone c.timezone)::date)::timestamp,(((now() at time zone c.timezone)::date)+13)::timestamp,interval '1 day') d on conflict(target_date) do nothing;
 end if;
 if c.batch_until is not null and not exists(select 1 from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and c.batch_until and status not in ('paused','published') and (body is null or status='stale' or voc_private.ai_image_needed(ai_items))) then
  update voc_private.ai_config set batch_until=null where id=1;
  c.batch_until:=null;
 end if;
 if exists(select 1 from voc_private.ai_items where id=(select id from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and status not in ('paused','published') and (body is null or status='stale') order by target_date limit 1) and not voc_private.ai_failure_ready(ai_items,c.last_error)) then return;end if;
 if (not c.enabled and c.batch_until is null) or c.lease_until>now() or c.cooldown_until>now() then return;end if;
 if c.budget_day=current_date and c.used+2>c.daily_limit and not exists(select 1 from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and status in ('draft','approved') and body is not null and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now())) then return;end if;
 perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('action','tick','token',c.scheduler_token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
end $$;

-- Durable, staged manual AI jobs. Existing drafts, schedule, Worker and secrets stay intact.
create table if not exists voc_private.ai_manual_jobs (
 id uuid primary key default gen_random_uuid(),
 actor uuid not null references auth.users(id),request_id uuid not null,
 item_id uuid not null references voc_private.ai_items(id) on delete cascade,
 state text not null default 'queued' check(state in ('queued','running','done','failed')),
 phase text not null default 'write' check(phase in ('write','check','cover')),
 context jsonb not null,candidate jsonb,result jsonb,error text not null default '',
 step_token uuid,step_until timestamptz,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(actor,request_id)
);
alter table voc_private.ai_manual_jobs add column if not exists retry_count integer not null default 0;
alter table voc_private.ai_manual_jobs add column if not exists retry_at timestamptz;
alter table voc_private.ai_manual_jobs enable row level security;
revoke all on voc_private.ai_manual_jobs from public,anon,authenticated;

create or replace function public.voc_ai_manual_worker(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare j voc_private.ai_manual_jobs;c voc_private.ai_config;a public.voc_profiles;ctx jsonb;r jsonb;token uuid;code text;
begin
 -- Same lock order as the canonical worker: room, config, then task.
 perform 1 from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 select * into a from public.voc_profiles where id=(p_data->>'actor')::uuid;
 if not found or a.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
 if a.access_role='editor' and exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||a.id::text)) then raise exception 'BANNED';end if;
 if p_action='version' then return jsonb_build_object('version',1,'recoveryVersion',1);end if;
 if p_action='resume' then
  select * into j from voc_private.ai_manual_jobs where actor=a.id and state in ('queued','running') order by created_at desc limit 1 for update;
  if not found then return jsonb_build_object('idle',true);end if;
 elsif p_action='start' then
  if p_data->>'requestId' is null then raise exception 'AI_INVALID_REQUEST';end if;
  select * into j from voc_private.ai_manual_jobs where actor=a.id and request_id=(p_data->>'requestId')::uuid for update;
  if found then
   if coalesce(j.context->'request'->>'id','')<>coalesce(p_data->>'id','') or coalesce(j.context->'request'->>'notes','')<>coalesce(p_data->>'notes','') then raise exception 'AI_INVALID_REQUEST';end if;
  else
   -- An unfinished task is never replaced by a second click, even with another request ID.
   select * into j from voc_private.ai_manual_jobs where actor=a.id and state in ('queued','running') order by created_at limit 1 for update;
   if found then
    if j.step_until>now() or c.lease_until>now() then raise exception 'AI_JOB_BUSY';end if;
    update voc_private.ai_manual_jobs set context=jsonb_build_object('request',context->'request'),state='failed',error='AI_JOB_INTERRUPTED',updated_at=now() where id=j.id;
   end if;
   ctx:=public.voc_ai_worker('claim',jsonb_build_object('protocol',2,'actor',a.id)|| (p_data-'actor'-'requestId'-'jobId'));
   if ctx->>'idle'='true' then return ctx;end if;
   insert into voc_private.ai_manual_jobs(actor,request_id,item_id,context)
    values(a.id,(p_data->>'requestId')::uuid,(ctx->'item'->>'id')::uuid,ctx||jsonb_build_object('request',p_data-'actor'-'requestId'-'jobId')) returning * into j;
   if ctx->>'imageOnly'='true' then update voc_private.ai_manual_jobs set candidate=ctx->'item'->'body',phase='cover' where id=j.id returning * into j;end if;
  end if;
 else
  select * into j from voc_private.ai_manual_jobs where id=(p_data->>'jobId')::uuid and actor=a.id for update;
  if not found then raise exception 'AI_DRAFT_NOT_READY';end if;
 end if;
 select * into c from voc_private.ai_config where id=1;
 -- Never continue a task after another worker has acquired the shared lease.
 if j.state in ('queued','running') and (
  c.lease is distinct from (j.context->>'lease')::uuid
  or c.context_revision is distinct from (j.context->>'contextRevision')::bigint
  or not exists(select 1 from voc_private.ai_items i where i.id=j.item_id and i.revision=(j.context->'item'->>'revision')::bigint and i.status not in ('paused','published') and (i.kind<>'assistant' or a.access_role<>'editor' or i.owner_id=a.id))
  or (case when j.context->>'newsContext' is not null then j.context->>'newsContext' is distinct from (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) else (j.context->>'roomRevision')::bigint is distinct from (select state_revision from public.voc_room where id=1) end)
  or (j.state='running' and j.step_until<=now())) then
  code:=case when j.state='running' and j.step_until<=now() then 'AI_JOB_INTERRUPTED' else 'AI_CONTEXT_CHANGED' end;
  if c.lease=(j.context->>'lease')::uuid and c.lease_until>now() then
   perform public.voc_ai_worker('fail',jsonb_build_object('lease',j.context->'lease','id',j.item_id,'revision',j.context->'item'->'revision','imageOnly',j.context->'imageOnly','error',code));
  end if;
  update voc_private.ai_manual_jobs set context=jsonb_build_object('request',context->'request'),state='failed',error=code,updated_at=now() where id=j.id returning * into j;
 end if;
 if p_action='take' and j.state='queued' and j.retry_at>now() then
  return jsonb_build_object('taken',false,'retryAt',j.retry_at);
 end if;
 if p_action='take' and j.state='queued' then
  token:=gen_random_uuid();
  update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1 and lease=(j.context->>'lease')::uuid;
  update voc_private.ai_manual_jobs set state='running',step_token=token,step_until=now()+interval '130 seconds',updated_at=now() where id=j.id returning * into j;
  return to_jsonb(j)||jsonb_build_object('taken',true);
 elsif p_action in ('advance','finish','fail') then
  if j.state<>'running' or j.step_token is distinct from (p_data->>'stepToken')::uuid or j.step_until<=now() then raise exception 'AI_CONTEXT_CHANGED';end if;
  if p_action='advance' then
   if j.phase='write' then
    if not voc_private.ai_body_valid(p_data->'candidate') then raise exception 'AI_INVALID_ARTICLE';end if;
    update voc_private.ai_manual_jobs set candidate=p_data->'candidate',retry_count=0,retry_at=null,error='',phase='check',state='queued',step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
   elsif j.phase='check' then
    update voc_private.ai_manual_jobs set phase='cover',retry_count=0,retry_at=null,error='',state='queued',step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
   else raise exception 'AI_INVALID_ACTION';end if;
  else
   ctx:=jsonb_build_object('id',j.item_id,'lease',j.context->'lease','revision',j.context->'item'->'revision','contextRevision',j.context->'contextRevision','roomRevision',j.context->'roomRevision','actor',j.actor);
   if j.context ? 'newsContext' then ctx:=ctx||jsonb_build_object('newsContext',j.context->'newsContext');end if;
   if j.context->'request' ? 'notes' then ctx:=ctx||jsonb_build_object('notes',j.context->'request'->'notes');end if;
   if p_action='fail' then
    code:=left(coalesce(p_data->>'error','AI_PROVIDER_FAILED'),150);
    if code in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED') and j.retry_count<2 then
     update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1 and lease=(j.context->>'lease')::uuid;
     update voc_private.ai_manual_jobs set state='queued',retry_count=retry_count+1,retry_at=now()+interval '30 seconds',error=code,step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
     return jsonb_build_object('jobId',j.id,'itemId',j.item_id,'state',j.state,'phase',j.phase,'retryAt',j.retry_at,'retryCount',j.retry_count,'error',j.error);
    end if;
    perform public.voc_ai_worker('fail',ctx||jsonb_build_object('error',code,'imageOnly',j.context->'imageOnly','problems',coalesce(p_data->'problems','[]'::jsonb)));
    update voc_private.ai_manual_jobs set context=jsonb_build_object('request',context->'request'),state='failed',error=code,step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
   else
    if j.phase<>'cover' then raise exception 'AI_INVALID_ACTION';end if;
    j.candidate:=j.candidate-'imageId';
    if p_data->>'imageId' is not null then j.candidate:=j.candidate||jsonb_build_object('imageId',p_data->>'imageId');end if;
    r:=public.voc_ai_worker(case when j.context->>'imageOnly'='true' then 'complete_image' else 'complete' end,
     ctx||jsonb_build_object('body',j.candidate,'checked',true,'image',p_data->'image','imageError',p_data->'imageError','imageId',j.candidate->'imageId'));
    update voc_private.ai_manual_jobs set context=jsonb_build_object('request',context->'request'),candidate=null,state='done',result=r,step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
   end if;
  end if;
 elsif p_action not in ('start','status','take','resume') then raise exception 'AI_INVALID_ACTION';end if;
 return jsonb_build_object('jobId',j.id,'itemId',j.item_id,'state',j.state,'phase',j.phase,'retryAt',j.retry_at,'retryCount',j.retry_count,'error',j.error,'result',j.result);
end $$;
revoke all on function public.voc_ai_manual_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_manual_worker(text,jsonb) to service_role;

revoke all on function voc_private.ai_failure_ready(voc_private.ai_items,text),voc_private.ai_dispatch(),public.voc_ai_worker(text,jsonb),public.voc_ai_manual_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_worker(text,jsonb),public.voc_ai_manual_worker(text,jsonb) to service_role;
commit;
select 'ai-reliability-ready' as result;
