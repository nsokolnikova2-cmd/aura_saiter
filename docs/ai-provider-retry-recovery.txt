-- Cloudflare AI: bounded recovery after provider quota/rate-limit errors.
-- Review before use: changes two installed function definitions and shortens ONLY
-- an existing AI_PROVIDER_LIMIT cooldown to at most two hours from installation.
-- Does not reset the editorial plan, publication state, counters, task or queue rows.
-- Never requeues or republishes already failed/completed work.
-- Abort and roll back on incompatible versions or currently active work.
begin;
lock table public.voc_room, voc_private.ai_config, voc_private.shadow_config,
  voc_private.shadow_tasks, voc_private.shadow_queue in share row exclusive mode;
do $migration$
declare
 w text; s text; old text; new text;
 quota text := 'Квота ИИ на сегодня исчерпана или слишком много запросов';
begin
 if exists(select 1 from voc_private.ai_config where lease_until>now())
    or exists(select 1 from voc_private.shadow_tasks where status='running' and locked_until>now())
    or exists(select 1 from voc_private.shadow_queue where locked_until>now()) then
  raise exception 'AI_RETRY_BUSY: no changes made';
 end if;
 if to_regprocedure('public.voc_ai_worker(text,jsonb)') is null
    or to_regprocedure('public.voc_shadow(text,jsonb)') is null then
  raise exception 'AI_RETRY_VERSION: no changes made';
 end if;
 select pg_get_functiondef('public.voc_ai_worker(text,jsonb)'::regprocedure) into w;
 select pg_get_functiondef('public.voc_shadow(text,jsonb)'::regprocedure) into s;
 old := $old$then ((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC')$old$;
 new := $new$then least(now()+interval '2 hours',((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC'))$new$;
 if position(new in w)=0 then
  if (length(w)-length(replace(w,old,'')))/length(old)<>1 then raise exception 'AI_RETRY_VERSION_WORKER: no changes made'; end if;
  w:=replace(w,old,new);
 end if;
 old := $old$if t.attempts>=4 then$old$;
 new := format($new$if t.attempts>=4 and coalesce(p_data->>'reason','')<>%L then$new$,quota);
 if position(new in s)=0 then
  if (length(s)-length(replace(s,old,'')))/length(old)<>1 then raise exception 'AI_RETRY_VERSION_TASK: no changes made'; end if;
  s:=replace(s,old,new);
 end if;
 old := $old$status='queued',attempts=attempts+1,locked_until=null$old$;
 new := format($new$status='queued',attempts=attempts+case when p_data->>'reason'=%L then 0 else 1 end,locked_until=null$new$,quota);
 if position(new in s)=0 then
  if (length(s)-length(replace(s,old,'')))/length(old)<>1 then raise exception 'AI_RETRY_VERSION_TASK_COUNT: no changes made'; end if;
  s:=replace(s,old,new);
 end if;
 old := $old$if q.attempts>=5 then$old$;
 new := format($new$if q.attempts>=5 and coalesce(p_data->>'reason','')<>%L then$new$,quota);
 if position(new in s)=0 then
  if (length(s)-length(replace(s,old,'')))/length(old)<>1 then raise exception 'AI_RETRY_VERSION_QUEUE: no changes made'; end if;
  s:=replace(s,old,new);
 end if;
 old := $old$set attempts=attempts+1,locked_until=null,not_before=now()+make_interval(secs=>v_wait),$old$;
 new := format($new$set attempts=attempts+case when p_data->>'reason'=%L then 0 else 1 end,locked_until=null,not_before=now()+make_interval(secs=>v_wait),$new$,quota);
 if position(new in s)=0 then
  if (length(s)-length(replace(s,old,'')))/length(old)<>1 then raise exception 'AI_RETRY_VERSION_QUEUE_COUNT: no changes made'; end if;
  s:=replace(s,old,new);
 end if;
 execute w;
 execute s;
 update voc_private.ai_config set cooldown_until=least(cooldown_until,now()+interval '2 hours')
  where id=1 and last_error='AI_PROVIDER_LIMIT' and cooldown_until>now()+interval '2 hours';
end $migration$;
commit;
select 'ai-provider-retry-ready' as result;
