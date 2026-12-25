-- Existing Cloudflare AI: change provider-limit retry delays to 30 seconds.
-- Accepts the already-installed two-hour or thirty-minute retry updates.
-- This does not change scheduler frequency, queue membership,
-- existing materials, budgets, or failure counters. A running job aborts the update.
-- Existing provider-limited waiting entries are made eligible after at most 30 seconds.
-- A provider refusal can recur; this does not repair or bypass a provider limit.
begin;
lock table public.voc_room, voc_private.ai_config, voc_private.shadow_config,
 voc_private.shadow_tasks, voc_private.shadow_queue in share row exclusive mode;
do $migration$
declare
 w text; s text; task_old text; queue_old text; task_new text; queue_new text;
 quota text := 'Квота ИИ на сегодня исчерпана или слишком много запросов';
 old2h text := $old$then least(now()+interval '2 hours',((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC'))$old$;
 old30m text := $old$then least(now()+interval '30 minutes',((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC'))$old$;
 new30s text := $new$then now()+interval '30 seconds' /* AI_PROVIDER_RETRY_30S */$new$;
 n2 int; n30 int; nnew int;
begin
 if exists(select 1 from voc_private.ai_config where lease_until>now())
    or exists(select 1 from voc_private.shadow_tasks where status='running' and locked_until>now())
    or exists(select 1 from voc_private.shadow_queue where locked_until>now()) then
  raise exception 'AI_RETRY_BUSY: no changes made';
 end if;
 if to_regprocedure('public.voc_ai_worker(text,jsonb)') is null
    or to_regprocedure('public.voc_shadow(text,jsonb)') is null then
  raise exception 'AI_RETRY_30S_VERSION: no changes made';
 end if;
 select pg_get_functiondef('public.voc_ai_worker(text,jsonb)'::regprocedure) into w;
 n2:=(length(w)-length(replace(w,old2h,'')))/length(old2h);
 n30:=(length(w)-length(replace(w,old30m,'')))/length(old30m);
 nnew:=(length(w)-length(replace(w,new30s,'')))/length(new30s);
 if n2+n30+nnew<>1 then raise exception 'AI_RETRY_30S_VERSION: no changes made'; end if;
 select pg_get_functiondef('public.voc_shadow(text,jsonb)'::regprocedure) into s;
 -- The earlier quota-protection patch must already be present. Without it,
 -- retrying every 30 seconds could exhaust or delete previously queued work.
 if position(format($x$if t.attempts>=4 and coalesce(p_data->>'reason','')<>%L then$x$,quota) in s)=0
    or position(format($x$status='queued',attempts=attempts+case when p_data->>'reason'=%L then 0 else 1 end,locked_until=null$x$,quota) in s)=0
    or position(format($x$if q.attempts>=5 and coalesce(p_data->>'reason','')<>%L then$x$,quota) in s)=0
    or position(format($x$set attempts=attempts+case when p_data->>'reason'=%L then 0 else 1 end,locked_until=null,not_before=now()+make_interval(secs=>v_wait),$x$,quota) in s)=0 then
  raise exception 'AI_RETRY_30S_KNS_PROTECTION_MISSING: no changes made';
 end if;
 task_old := $x$v_wait:=greatest(coalesce((p_data->>'retryAfter')::int,0),least(30*power(2,t.attempts)::int,1800));$x$;
 queue_old := $x$v_wait:=greatest(coalesce((p_data->>'retryAfter')::int,0),least(60*power(2,q.attempts)::int,3600));$x$;
 task_new := format($x$v_wait:=case when p_data->>'reason'=%L then 30 else greatest(coalesce((p_data->>'retryAfter')::int,0),least(30*power(2,t.attempts)::int,1800)) end; /* AI_PROVIDER_RETRY_30S_TASK */$x$,quota);
 queue_new := format($x$v_wait:=case when p_data->>'reason'=%L then 30 else greatest(coalesce((p_data->>'retryAfter')::int,0),least(60*power(2,q.attempts)::int,3600)) end; /* AI_PROVIDER_RETRY_30S_QUEUE */$x$,quota);
 if ((length(s)-length(replace(s,task_old,'')))/length(task_old)+(length(s)-length(replace(s,task_new,'')))/length(task_new))<>1
    or ((length(s)-length(replace(s,queue_old,'')))/length(queue_old)+(length(s)-length(replace(s,queue_new,'')))/length(queue_new))<>1 then
  raise exception 'AI_RETRY_30S_KNS_VERSION: no changes made';
 end if;
 s:=replace(replace(s,task_old,task_new),queue_old,queue_new);
 if n2=1 then execute replace(w,old2h,new30s);
 elsif n30=1 then execute replace(w,old30m,new30s);
 end if;
 execute s;
 update voc_private.ai_config set cooldown_until=least(cooldown_until,now()+interval '30 seconds')
  where id=1 and last_error='AI_PROVIDER_LIMIT' and cooldown_until>now()+interval '30 seconds';
 update voc_private.shadow_tasks set not_before=now()+interval '30 seconds'
  where status='queued' and error=quota and not_before>now()+interval '30 seconds';
 update voc_private.shadow_queue set not_before=now()+interval '30 seconds'
  where last_error=quota and not_before>now()+interval '30 seconds';
end $migration$;
commit;
select 'ai-provider-retry-30s-ready' as result;
