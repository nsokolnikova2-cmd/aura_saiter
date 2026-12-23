-- Only fixes retry eligibility for identified provider limits.
-- No changes to content, attempts, cron, settings or existing cooldown.
begin;
create or replace function voc_private.ai_failure_ready(i voc_private.ai_items,last_error text default '') returns boolean
language sql stable set search_path='' as $$
 select i.failures<3 or i.failure_code='AI_PROVIDER_LIMIT' or (
  coalesce(nullif(i.failure_code,''),last_error) in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED')
  and (i.text_retry_at is null or i.text_retry_at<=now())
  and (i.failure_day is distinct from current_date or i.failure_count_today<6)
 )
$$;
revoke all on function voc_private.ai_failure_ready(voc_private.ai_items,text) from public,anon,authenticated;
commit;
select 'ai-quota-retry-ready' as result;
