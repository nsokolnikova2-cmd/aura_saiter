-- Durable, staged manual AI jobs. Existing drafts, schedule, Worker and secrets stay intact.
begin;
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
commit;
select 'ai-background-ready' as result;
