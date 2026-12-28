-- READ ONLY: check scheduler execution history and current queue state.
-- Does not change work or reveal secrets, commands, URLs, articles or error text.
-- Requires pg_cron job_run_details and the existing AI / KNS tables.
with settings as (select * from voc_private.ai_config where id=1),
runs as (
 select j.jobname,r.start_time,r.end_time,
  case when r.status in ('starting','running','succeeded','failed') then r.status else 'other' end status,
  row_number() over(partition by j.jobname order by r.start_time desc nulls last,r.runid desc) n
 from cron.job j join cron.job_run_details r on r.jobid=j.jobid
 where j.jobname in ('voc-ai-editor','voc-ai-publish','voc-shadow-ai')
   and r.start_time>now()-interval '1 day'
), jobs as (
 select j.jobname,j.active,j.schedule,
  (select count(*) from runs r where r.jobname=j.jobname and r.start_time>now()-interval '1 hour') runs_last_hour,
  (select count(*) from runs r where r.jobname=j.jobname and r.start_time>now()-interval '1 hour' and r.status='failed') failures_last_hour,
  coalesce((select jsonb_agg(jsonb_build_object('started_at',r.start_time,'ended_at',r.end_time,'status',r.status) order by r.start_time desc nulls last) from runs r where r.jobname=j.jobname and r.n<=5),'[]'::jsonb) recent_runs
 from cron.job j where j.jobname in ('voc-ai-editor','voc-ai-publish','voc-shadow-ai')
)
select jsonb_build_object(
 'checked_at_utc',now(),
 'ai',(select jsonb_build_object('calendar_tick_at',calendar_tick_at,'cooldown_until',cooldown_until,
   'cooldown_active',coalesce(cooldown_until>now(),false),'lease_active',coalesce(lease_until>now(),false),
   'batch_until',batch_until,'last_error',case when last_error='AI_PROVIDER_LIMIT' then 'AI_PROVIDER_LIMIT' when coalesce(last_error,'')='' then null else 'OTHER' end) from settings),
 'cron',coalesce((select jsonb_agg(to_jsonb(jobs) order by jobname) from jobs),'[]'::jsonb),
 'kns_queue',(select jsonb_build_object('total',count(*),
   'ready_forced',count(*) filter(where force and not_before<=now() and (locked_until is null or locked_until<now())),
   'ready_not_forced',count(*) filter(where not force and not_before<=now() and (locked_until is null or locked_until<now())),
   'waiting',count(*) filter(where not_before>now()),
   'locked',count(*) filter(where locked_until>now())) from voc_private.shadow_queue),
 'kns_auto_intercept_enabled',(select ai_enabled from voc_private.shadow_config where id=1),
 'calendar_jobs',coalesce((select jsonb_agg(jsonb_build_object('state',state,'phase',phase,'updated_at',updated_at,
   'error',case when error='AI_PROVIDER_LIMIT' then error when coalesce(error,'')='' then null else 'OTHER' end) order by updated_at desc)
   from (select state,phase,updated_at,error from voc_private.ai_calendar_jobs order by updated_at desc limit 5) x),'[]'::jsonb),
 'calendar_missing_text',(select count(*) from voc_private.ai_items i,settings c
   where i.kind='rp' and i.deleted_at is null and i.status not in('paused','published')
    and i.target_date between (now() at time zone c.timezone)::date and c.batch_until
    and (i.body is null or i.status='stale'))
) as diagnostic;
