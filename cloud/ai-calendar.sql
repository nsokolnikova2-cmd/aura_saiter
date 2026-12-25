-- Durable cloud-calendar stages. Run only with the canonical calendar upgrade.
create table if not exists voc_private.ai_calendar_jobs (
 id uuid primary key default gen_random_uuid(),
 item_id uuid not null references voc_private.ai_items(id) on delete cascade,
 state text not null default 'queued' check(state in ('queued','running','done','failed')),
 phase text not null default 'write' check(phase in ('write','check','cover')),
 context jsonb not null,candidate jsonb,error text not null default '',
 retry_count int not null default 0,retry_at timestamptz,
 step_token uuid,step_until timestamptz,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index if not exists ai_calendar_one_active on voc_private.ai_calendar_jobs((true)) where state in ('queued','running');
alter table voc_private.ai_calendar_jobs enable row level security;
revoke all on voc_private.ai_calendar_jobs from public,anon,authenticated;

create or replace function public.voc_ai_calendar_worker(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare j voc_private.ai_calendar_jobs;c voc_private.ai_config;i voc_private.ai_items;ctx jsonb;token uuid;code text;result jsonb;
begin
 perform 1 from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 if p_action='version' then return jsonb_build_object('version',1);end if;
 select * into j from voc_private.ai_calendar_jobs where state in ('queued','running') order by created_at limit 1 for update;
 if found then
  select * into i from voc_private.ai_items where id=j.item_id for update;
  -- Never revive paused/published/edited items or a task whose lease was replaced.
  if (not c.enabled and c.batch_until is null) or i.status in ('paused','published')
   or i.target_date<(now() at time zone c.timezone)::date
   or c.lease is distinct from (j.context->>'lease')::uuid
   or c.context_revision is distinct from (j.context->>'contextRevision')::bigint
   or i.revision is distinct from (j.context->'item'->>'revision')::bigint
   or j.context->>'newsContext' is distinct from (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) then
   if c.lease=(j.context->>'lease')::uuid then update voc_private.ai_config set lease=null,lease_until=null where id=1;end if;
   update voc_private.ai_calendar_jobs set state='failed',error='AI_CONTEXT_CHANGED',context='{}',candidate=null,step_token=null,step_until=null,updated_at=now() where id=j.id;
   return jsonb_build_object('idle',true,'reason','context_changed');
  end if;
 end if;
 if p_action='take' then
  if j.id is null then
   ctx:=public.voc_ai_worker('claim','{"protocol":2,"calendarProtocol":1}'::jsonb);
   if ctx->>'idle'='true' then return ctx;end if;
   -- Compact terminal snapshots; keep only the latest 100 job records.
   delete from voc_private.ai_calendar_jobs where id in (select id from voc_private.ai_calendar_jobs where state in ('done','failed') order by updated_at desc offset 100);
   insert into voc_private.ai_calendar_jobs(item_id,context,phase,candidate)
    values((ctx->'item'->>'id')::uuid,ctx,
     case when ctx->>'imageOnly'='true' then 'cover' when ctx->>'reviewOnly'='true' then 'check' else 'write' end,
     case when ctx->>'imageOnly'='true' or ctx->>'reviewOnly'='true' then ctx->'item'->'body' else null end) returning * into j;
  end if;
  if j.state='running' and j.step_until>now() then return jsonb_build_object('taken',false,'reason','busy');end if;
  -- A killed Edge invocation resumes the SAME stage/candidate, never writes a new story silently.
  if j.state='running' and j.step_until<=now() then
   if j.retry_count>=2 then
    update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1;
    perform public.voc_ai_worker('fail',jsonb_build_object('lease',j.context->'lease','id',j.item_id,'revision',j.context->'item'->'revision','imageOnly',j.context->'imageOnly','error','AI_JOB_INTERRUPTED'));
    update voc_private.ai_calendar_jobs set state='failed',context='{}',candidate=null,error='AI_JOB_INTERRUPTED',step_token=null,step_until=null,updated_at=now() where id=j.id;
    return jsonb_build_object('taken',false,'reason','retry_exhausted');
   end if;
   update voc_private.ai_calendar_jobs set state='queued',retry_count=retry_count+1,error='AI_JOB_INTERRUPTED',step_token=null,step_until=null where id=j.id returning * into j;
  end if;
  if j.retry_at>now() then return jsonb_build_object('taken',false,'retryAt',j.retry_at);end if;
  token:=gen_random_uuid();
  update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1 and lease=(j.context->>'lease')::uuid;
  update voc_private.ai_calendar_jobs set state='running',step_token=token,step_until=now()+interval '130 seconds',updated_at=now() where id=j.id returning * into j;
  return to_jsonb(j)||jsonb_build_object('taken',true);
 end if;
 if j.id is null or j.id is distinct from (p_data->>'jobId')::uuid or j.state<>'running'
  or j.step_token is distinct from (p_data->>'stepToken')::uuid or j.step_until<=now() then raise exception 'AI_CONTEXT_CHANGED';end if;
 ctx:=jsonb_build_object('id',j.item_id,'lease',j.context->'lease','revision',j.context->'item'->'revision',
  'contextRevision',j.context->'contextRevision','roomRevision',j.context->'roomRevision','newsContext',j.context->'newsContext');
 if p_action='advance' and j.phase='write' then
  if not voc_private.ai_body_valid(p_data->'candidate') then raise exception 'AI_INVALID_ARTICLE';end if;
  update voc_private.ai_calendar_jobs set phase='check',candidate=p_data->'candidate',state='queued',retry_count=0,retry_at=null,error='',step_token=null,step_until=null,updated_at=now() where id=j.id;
  update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1;
  return jsonb_build_object('ok',true,'phase','check');
 elsif p_action='finish' and j.phase in ('check','cover') then
  if j.phase='check' then
   -- Save and publish the checked text NOW. Cover search is a later independent job.
   result:=public.voc_ai_worker('complete',ctx||jsonb_build_object('body',j.candidate,'checked',true,'imageDeferred',true));
  else
   -- Edge may have selected an approved cached cover after take. Honour that
   -- explicit result; old Edge versions still fall back to the saved candidate.
   result:=public.voc_ai_worker('complete_image',ctx||(p_data-'jobId'-'stepToken')||jsonb_build_object('imageId',case when p_data ? 'imageId' then p_data->'imageId' else j.candidate->'imageId' end));
  end if;
  update voc_private.ai_calendar_jobs set state='done',context='{}',candidate=null,error='',step_token=null,step_until=null,updated_at=now() where id=j.id;
  return result;
 elsif p_action='fail' then
  code:=left(coalesce(p_data->>'error','AI_PROVIDER_FAILED'),150);
  if code in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED') and j.retry_count<2 then
   update voc_private.ai_calendar_jobs set state='queued',retry_count=retry_count+1,retry_at=now()+interval '1 minute',error=code,step_token=null,step_until=null,updated_at=now() where id=j.id;
   update voc_private.ai_config set lease_until=now()+interval '3 minutes',last_error=code where id=1;
   return jsonb_build_object('retry',true);
  end if;
  perform public.voc_ai_worker('fail',ctx||jsonb_build_object('imageOnly',j.context->'imageOnly','error',code,'problems',coalesce(p_data->'problems','[]'::jsonb)));
  update voc_private.ai_calendar_jobs set state='failed',context='{}',candidate=null,error=code,step_token=null,step_until=null,updated_at=now() where id=j.id;
  return jsonb_build_object('retry',false);
 end if;
 raise exception 'AI_INVALID_ACTION';
end $$;
revoke all on function public.voc_ai_calendar_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_calendar_worker(text,jsonb) to service_role;

create or replace function voc_private.ai_release_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c voc_private.ai_config;i voc_private.ai_items;j voc_private.ai_calendar_jobs;reason text;ready boolean;active boolean:=false;local_now timestamp;retry timestamptz;
begin
 select * into c from voc_private.ai_config where id=1;
 local_now:=now() at time zone c.timezone;
 select * into i from voc_private.ai_items where kind='rp' and target_date=local_now::date;
 select * into j from voc_private.ai_calendar_jobs where item_id=i.id and state in ('queued','running') and context->>'lease'=c.lease::text order by created_at desc limit 1;
 if to_regclass('cron.job') is not null then execute 'select exists(select 1 from cron.job where jobname=''voc-ai-publish'' and active)' into active;end if;
 ready:=i.status in ('draft','approved') and not voc_private.ai_text_needed(i);
 retry:=greatest(j.retry_at,i.text_retry_at,c.cooldown_until);
 reason:=case
  when i.status='published' then 'published' when i.status='paused' then 'paused'
  when not c.auto_publish then 'auto_publish_off'
  when not active then 'publication_scheduler_missing'
  when ready then case when local_now::time<make_time(c.publish_hour,0,0) then 'ready_waiting_hour' else 'ready_due' end
  when not c.enabled and c.batch_until is null then 'preparation_off'
  when not voc_private.ai_scheduler_ready() then 'preparation_scheduler_missing'
  when j.state='running' and j.step_until>now() then 'running'
  when j.retry_at>now() then 'stage_retry'
  when j.state='queued' then 'queued_stage'
  when c.lease_until>now() then 'worker_busy'
  when c.cooldown_until>now() then case when c.last_error='AI_PROVIDER_LIMIT' then 'provider_quota' else 'cooldown' end
  when c.budget_day=current_date and c.used+2>c.daily_limit then 'daily_budget'
  when i.id is not null and not voc_private.ai_failure_ready(i,c.last_error) then
   case when i.failure_code in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') then 'retry_wait' else 'needs_attention' end
  when i.id is null then 'not_planned'
  when voc_private.ai_body_valid(i.body) then 'needs_recheck' else 'needs_text' end;
 return jsonb_build_object('version',1,'date',local_now::date,'localTime',local_now,'timezone',c.timezone,'publishHour',c.publish_hour,
  'reason',reason,'ready',coalesce(ready,false),'late',local_now::time>=make_time(c.publish_hour,0,0) and coalesce(i.status<>'published',true),
  'lastTickAt',c.calendar_tick_at,'phase',j.phase,'retryAt',retry,'code',coalesce(nullif(j.error,''),i.failure_code),'postId',i.post_id,'publicationSchedulerReady',active);
end $$;
revoke all on function voc_private.ai_release_status() from public,anon,authenticated;
