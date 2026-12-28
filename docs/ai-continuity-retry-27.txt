-- Run ONLY after the corrected ai-editor Edge function has been deployed.
-- One narrowly-scoped eligibility exception, not a queue or attempt-counter reset.
-- The exception expires automatically as soon as this exact item changes or fails again.
begin;
do $guard$
declare c voc_private.ai_config; i voc_private.ai_items; current_def text;
begin
 perform 1 from public.voc_room where id=1 for update;
 select * into strict c from voc_private.ai_config where id=1 for update;
 if not c.enabled or c.lease_until>now() or exists(select 1 from voc_private.ai_calendar_jobs where state in ('queued','running')) then
  raise exception 'AI_RETRY_BUSY_OR_PAUSED: no changes made';
 end if;
 if to_regprocedure('voc_private.ai_failure_ready(voc_private.ai_items,text)') is null then
  raise exception 'AI_RETRY_VERSION_MISMATCH: no changes made';
 end if;
 current_def:=regexp_replace(lower(pg_get_functiondef('voc_private.ai_failure_ready(voc_private.ai_items,text)'::regprocedure)),'[[:space:]]+','','g');
 if position('one_time_continuity_exception' in current_def)>0
  or position('i.failures<3' in current_def)=0
  or position('i.failure_code=''ai_provider_limit''' in current_def)=0
  or position('i.failure_count_today<6' in current_def)=0 then
  raise exception 'AI_RETRY_VERSION_MISMATCH: no changes made';
 end if;
 select * into i from voc_private.ai_items where kind='rp' and target_date=date '2026-12-27' for update;
 if not found or i.deleted_at is not null or i.status<>'stale' or i.failures<>3
   or i.failure_code<>'AI_CONTINUITY_FAILED' or i.body is null
   or i.problems::text not ilike '%hydroponics%' or i.problems::text not ilike '%recycling%'
   or i.target_date<(now() at time zone c.timezone)::date then
  raise exception 'AI_RETRY_STATE_CHANGED: no changes made';
 end if;
 execute format($ddl$
  create or replace function voc_private.ai_failure_ready(i voc_private.ai_items,last_error text default '') returns boolean
  language sql stable set search_path='' as $body$
   select i.failures<3 or i.failure_code='AI_PROVIDER_LIMIT' or (
    coalesce(nullif(i.failure_code,''),last_error) in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED')
    and (i.text_retry_at is null or i.text_retry_at<=now())
    and (i.failure_day is distinct from current_date or i.failure_count_today<6)
   ) or (
    -- ONE_TIME_CONTINUITY_EXCEPTION: expires if revision, failure count or problems change.
    i.id=%L::uuid and i.revision=%s and i.failures=3 and i.failure_code='AI_CONTINUITY_FAILED' and i.problems=%L::jsonb
   )
  $body$
 $ddl$,i.id::text,i.revision,i.problems::text);
 revoke all on function voc_private.ai_failure_ready(voc_private.ai_items,text) from public,anon,authenticated;
end $guard$;
commit;
select 'one-continuity-retry-eligible' as result;
