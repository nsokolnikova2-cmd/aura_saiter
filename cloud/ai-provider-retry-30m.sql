-- Cloudflare AI: reduce the editor retry delay from up to two hours to 30 minutes.
-- Run only after ai-provider-retry-recovery.sql; this changes the installed
-- AI worker and shortens a current AI_PROVIDER_LIMIT cooldown if it is longer
-- than 30 minutes. It does not reset the plan, jobs, queue, materials or budget.
-- Other errors and existing shorter cooldowns are untouched. No automatic
-- retry can force Cloudflare to accept a request.
begin;
lock table public.voc_room, voc_private.ai_config in share row exclusive mode;
do $migration$
declare
 w text;
 old text := $old$then least(now()+interval '2 hours',((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC'))$old$;
 new text := $new$then least(now()+interval '30 minutes',((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC'))$new$;
begin
 if exists(select 1 from voc_private.ai_config where lease_until>now()) then
  raise exception 'AI_RETRY_BUSY: no changes made';
 end if;
 if to_regprocedure('public.voc_ai_worker(text,jsonb)') is null then
  raise exception 'AI_RETRY_30M_VERSION: no changes made';
 end if;
 select pg_get_functiondef('public.voc_ai_worker(text,jsonb)'::regprocedure) into w;
 if position(new in w)=0 then
  if (length(w)-length(replace(w,old,'')))/length(old)<>1 then
   raise exception 'AI_RETRY_30M_VERSION: no changes made';
  end if;
  execute replace(w,old,new);
 end if;
 update voc_private.ai_config set cooldown_until=least(cooldown_until,now()+interval '30 minutes')
  where id=1 and last_error='AI_PROVIDER_LIMIT' and cooldown_until>now()+interval '30 minutes';
end $migration$;
commit;
select 'ai-provider-retry-30m-ready' as result;
