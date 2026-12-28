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
   result:=public.voc_ai_worker('complete_image',ctx||(p_data-'jobId'-'stepToken')||jsonb_build_object('imageId',j.candidate->'imageId'));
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
