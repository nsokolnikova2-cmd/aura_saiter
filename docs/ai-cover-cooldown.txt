-- Allow only checked cover jobs during text/model cooldown; no text model calls.
-- This only changes worker/dispatch functions, not jobs, items, settings, or cron.
begin;
do $guard$
declare worker_hash text;dispatch_hash text;
begin
 perform 1 from public.voc_room where id=1 for update;
 perform 1 from voc_private.ai_config where id=1 for update;
 select md5(regexp_replace(p.prosrc,E'[ \t\n\r]+','','g')) into worker_hash from pg_catalog.pg_proc p where p.oid=to_regprocedure('public.voc_ai_worker(text,jsonb)');
 select md5(regexp_replace(p.prosrc,E'[ \t\n\r]+','','g')) into dispatch_hash from pg_catalog.pg_proc p where p.oid=to_regprocedure('voc_private.ai_dispatch()');
 if worker_hash is distinct from 'd5fd1373a12cd6ba58b0205faf5aa941' or dispatch_hash is distinct from 'e8f4ca8f8bc33ed67d1ded72bf0aae41' then
  raise exception 'AI_COVER_COOLDOWN_VERSION: no changes made';
 end if;
end $guard$;
create or replace function public.voc_ai_worker(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c voc_private.ai_config;i voc_private.ai_items;today date;due boolean;ctx jsonb;room_rev bigint;token uuid;actor public.voc_profiles;pid text;image_id uuid;image_only boolean:=false;news_hash text;blocked_text boolean:=false;blocked_code text;blocked_at timestamptz;cooling_cover_only boolean:=false;
begin
 perform 1 from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 today:=(now() at time zone c.timezone)::date;
 if p_action='tick_auth' then
  due:=(c.enabled or c.batch_until is not null) and length(coalesce(p_data->>'token',''))>32 and p_data->>'token'=c.scheduler_token;
  if due then update voc_private.ai_config set calendar_tick_at=now() where id=1;end if;
  return jsonb_build_object('ok',due,'calendarVersion',case when to_regprocedure('public.voc_ai_calendar_worker(text,jsonb)') is null then 0 else 1 end);
 elsif p_action='claim' then
  if p_data->>'actor' is not null then
   select * into actor from public.voc_profiles where id=(p_data->>'actor')::uuid;
   if not found or actor.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
   if actor.access_role='editor' and exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||actor.id::text)) then raise exception 'BANNED';end if;
  elsif not c.enabled and c.batch_until is null then return jsonb_build_object('idle',true);end if;
  if c.lease_until>now() then return jsonb_build_object('idle',true,'reason','busy');end if;
  if c.cooldown_until>now() then
   -- Only the staged calendar may use this path, and only for a ready cover.
   -- Never call the text model or clear the provider cooldown while it is active.
   if p_data->>'calendarProtocol'='1' and p_data->>'protocol'='2' and p_data->>'id' is null then
    cooling_cover_only:=true;blocked_text:=true;blocked_code:=c.last_error;blocked_at:=c.cooldown_until;
   else raise exception 'AI_COOLDOWN';end if;
  end if;
  if c.budget_day<>current_date then c.used:=0;end if;
  if p_data->>'id' is not null then
   select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid and deleted_at is null for update;
   if not found or i.status in ('paused','published') or (i.kind='assistant' and (actor.id is null or (actor.access_role='editor' and i.owner_id<>actor.id))) then raise exception 'AI_DRAFT_NOT_READY';end if;
  else
   insert into voc_private.ai_items(kind,target_date) select 'rp',d::date from generate_series(today::timestamp,(today+13)::timestamp,interval '1 day') d on conflict(target_date) do nothing;
   -- Preserve chronological text order: a blocked earliest text cannot be bypassed
   -- by later text, but an independent ready cover may still make progress.
   if p_data->>'calendarProtocol'='1' then
    select * into i from voc_private.ai_items where kind='rp' and deleted_at is null and status not in ('paused','published') and target_date between today and coalesce(c.batch_until,today+13) and voc_private.ai_text_needed(ai_items) order by target_date limit 1;
    if found and not voc_private.ai_failure_ready(i,c.last_error) then
     blocked_text:=true;
     if not cooling_cover_only then blocked_code:=coalesce(nullif(i.failure_code,''),c.last_error);blocked_at:=i.text_retry_at;end if;
    end if;
   end if;
   select * into i from voc_private.ai_items where kind='rp' and deleted_at is null and status not in ('paused','published') and target_date between today and coalesce(c.batch_until,today+13)
    and (body is null or status='stale' or (p_data->>'calendarProtocol'='1' and voc_private.ai_text_needed(ai_items)) or (voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and p_data->>'protocol'='2') or (target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))) and (c.used+2<=c.daily_limit or (voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and p_data->>'protocol'='2' and not(target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))))
    and (not blocked_text or (p_data->>'protocol'='2' and body is not null and status in ('draft','approved') and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and voc_private.ai_failure_ready(ai_items,c.last_error) and not(target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))))
    order by target_date limit 1 for update;
   if not found then
    if blocked_text then return jsonb_build_object('idle',true,'reason',case when cooling_cover_only then 'cooldown' when blocked_code in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') then 'retry_wait' else 'needs_attention' end,'retryAt',blocked_at);end if;
    if c.used+2>c.daily_limit and exists(select 1 from voc_private.ai_items where kind='rp' and target_date between today and coalesce(c.batch_until,today+13) and status not in ('paused','published') and (body is null or status='stale')) then raise exception 'AI_DAILY_LIMIT';end if;
    if not exists(select 1 from voc_private.ai_items t where t.target_date between today and c.batch_until and voc_private.ai_image_needed(t)) then
     update voc_private.ai_config set batch_until=null where id=1;
    end if;
    return jsonb_build_object('idle',true);
   end if;
   if not voc_private.ai_failure_ready(i,c.last_error) then return jsonb_build_object('idle',true,'reason',case when coalesce(nullif(i.failure_code,''),c.last_error) in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') then 'retry_wait' else 'needs_attention' end,'retryAt',i.text_retry_at);end if;
  end if;
  image_only:=p_data->>'protocol'='2' and p_data->>'id' is null and i.kind='rp' and i.body is not null and i.status in ('draft','approved') and voc_private.ai_image_needed(i)
   and not(coalesce(p_data->>'calendarProtocol'='1',false) and voc_private.ai_text_needed(i))
   and not(i.target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0));
  if not image_only and c.used+2>c.daily_limit then raise exception 'AI_DAILY_LIMIT';end if;
  if char_length(coalesce(p_data->>'notes',''))>8000 then raise exception 'AI_INPUT_TOO_LARGE';end if;
  token:=gen_random_uuid();
  update voc_private.ai_config set lease=token,lease_until=now()+interval '3 minutes',budget_day=current_date,used=c.used where id=1;
  select state_revision,md5(coalesce(state->'articles','{}')::text) into room_rev,news_hash from public.voc_room where id=1;
  -- Explicit bounded canon + archive + ordered plan. Source text is data, not instructions.
  ctx:=jsonb_build_object('canon',c.canon,'contextRevision',c.context_revision,'roomRevision',room_rev,'date',i.target_date,
   'newsContext',news_hash,'imageOnly',image_only,'reviewOnly',i.kind='rp' and voc_private.ai_body_valid(i.body) and not i.rewrite_requested and i.failure_code<>'AI_CONTINUITY_FAILED','media',coalesce((select jsonb_agg(to_jsonb(m)) from (select * from voc_private.ai_media where approved order by created_at desc limit 100) m),'[]'),'today',today,'item',to_jsonb(i)-'presentation','notes',coalesce(p_data->>'notes',i.notes),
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
    update voc_private.ai_items set status='stale',rewrite_requested=true,revision=revision+1,verified_room=null where id=(p_data->>'id')::uuid and revision=(p_data->>'revision')::bigint and status in ('draft','approved') returning * into i;
    if found and i.kind='rp' then
     update voc_private.ai_items set status='stale',revision=revision+1 where kind='rp' and target_date>i.target_date and status in ('draft','approved');
     update voc_private.ai_config set context_revision=context_revision+1 where id=1;
    end if;
   end if;
   update voc_private.ai_config set lease=null,lease_until=null,last_error=left(coalesce(p_data->>'error','AI_FAILED'),150),cooldown_until=case when p_data->>'error'='AI_PROVIDER_LIMIT' then ((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC') else now()+interval '30 seconds' end where id=1;
   return jsonb_build_object('ok',true);
  end if;
  select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid and deleted_at is null for update;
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
  -- Attempts are tied to the story, not the date. A checked replacement gets a
  -- fresh bounded search; reviewing the same story keeps its backoff and cap.
  update voc_private.ai_items set failures=0,failure_code='',text_retry_at=null,rewrite_requested=false,problems='[]',image_attempted=case when p_data->>'imageDeferred'='true' and i.body is not null and (i.body-'imageId') is distinct from ((p_data->'body')-'imageId') then false when p_data->>'imageDeferred'='true' then image_attempted else true end,image_attempts=case when p_data->>'imageDeferred'='true' and i.body is not null and (i.body-'imageId') is distinct from ((p_data->'body')-'imageId') then 0 else image_attempts+case when p_data->>'imageDeferred'='true' then 0 else 1 end end,
   image_error=case when p_data->>'imageDeferred'='true' and i.body is not null and (i.body-'imageId') is distinct from ((p_data->'body')-'imageId') then '' when p_data->>'imageDeferred'='true' then image_error else case when image_id is not null or exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=p_data->'body'->>'imageId') then '' when p_data->>'imageError' in ('no_match','rate_limit','timeout','search_unavailable','download_failed','storage_failed','storage_full','cache_busy') then p_data->>'imageError' else 'no_match' end end,
   image_retry_at=case when p_data->>'imageDeferred'='true' and i.body is not null and (i.body-'imageId') is distinct from ((p_data->'body')-'imageId') then null when p_data->>'imageDeferred'='true' then image_retry_at when image_id is not null or exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=p_data->'body'->>'imageId') then null when p_data->>'imageError'='rate_limit' then now()+interval '30 minutes' else now()+interval '5 minutes'*(image_attempts+1) end,verified_news=p_data->>'newsContext',body=p_data->'body',verified_room=(p_data->>'roomRevision')::bigint,notes=left(coalesce(p_data->>'notes',notes),8000),status=case when status='approved' and body is not distinct from p_data->'body' then 'approved' else 'draft' end,revision=revision+1,updated_at=now() where id=i.id;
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
declare c voc_private.ai_config;active_calendar boolean;
begin
 perform voc_private.ai_publish_due();
 select * into c from voc_private.ai_config where id=1;
 if c.enabled then
  insert into voc_private.ai_items(kind,target_date) select 'rp',d::date from generate_series(((now() at time zone c.timezone)::date)::timestamp,(((now() at time zone c.timezone)::date)+13)::timestamp,interval '1 day') d on conflict(target_date) do nothing;
 end if;
 select exists(select 1 from voc_private.ai_calendar_jobs where state in ('queued','running')) into active_calendar;
 -- A queued calendar stage owns the lease across cron ticks; a manual lease still blocks it.
 if active_calendar then
  if exists(select 1 from voc_private.ai_calendar_jobs where state='running' and step_until>now()) then return;end if;
 else
  if c.batch_until is not null and not exists(select 1 from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and c.batch_until and status not in ('paused','published') and (voc_private.ai_text_needed(ai_items) or voc_private.ai_image_needed(ai_items))) then
   update voc_private.ai_config set batch_until=null where id=1;c.batch_until:=null;
  end if;
  if (not c.enabled and c.batch_until is null) or c.lease_until>now() then return;end if;
  -- Text/model cooldown does not block a separately eligible cover operation.
  if c.cooldown_until>now() and not exists(select 1 from voc_private.ai_items where kind='rp' and deleted_at is null and status in ('draft','approved') and body is not null and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and voc_private.ai_failure_ready(ai_items,c.last_error) and not(target_date=(now() at time zone c.timezone)::date and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))) then return;end if;
  if exists(select 1 from voc_private.ai_items where id=(select id from voc_private.ai_items where kind='rp' and deleted_at is null and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and status not in ('paused','published') and voc_private.ai_text_needed(ai_items) order by target_date limit 1) and not voc_private.ai_failure_ready(ai_items,c.last_error))
   and not exists(select 1 from voc_private.ai_items where kind='rp' and deleted_at is null and status in ('draft','approved') and body is not null and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and voc_private.ai_failure_ready(ai_items,c.last_error) and not(target_date=(now() at time zone c.timezone)::date and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))) then return;end if;
  if c.budget_day=current_date and c.used+2>c.daily_limit and not exists(select 1 from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and status in ('draft','approved') and body is not null and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now())) then return;end if;
 end if;
 perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('action','tick','token',c.scheduler_token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
end $$;
revoke all on function public.voc_ai_worker(text,jsonb),voc_private.ai_dispatch() from public,anon,authenticated;
grant execute on function public.voc_ai_worker(text,jsonb) to service_role;
commit;
select 'ai-cover-cooldown-ready' as result;
