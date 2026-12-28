-- DIAGNOSTICS ONLY: single SELECT, read-only. No settings, content, queue or
-- counters are changed. It does not output keys, tokens, URLs, titles, prompts,
-- article bodies, user IDs or raw provider errors. Run in Supabase SQL Editor.
-- The query requires the existing AI/KNS tables and pg_cron; if a prerequisite
-- is absent, it returns an error without making changes.
with safe_code(code) as (
 select unnest(array['AI_PROVIDER_LIMIT','AI_PROVIDER_ACCESS','AI_PROVIDER_FAILED',
  'AI_PROVIDER_TIMEOUT','AI_COOLDOWN','AI_DAILY_LIMIT','AI_CONTINUITY_FAILED',
  'AI_CONTEXT_CHANGED','AI_JOB_INTERRUPTED','AI_JOB_BUSY','AI_LEASE_EXPIRED',
  'AI_INVALID_ARTICLE','AI_IMAGE_RATE_LIMIT','AI_IMAGE_STORAGE_FAILED',
  'AI_IMAGE_STORAGE_FULL','AI_IMAGE_DOWNLOAD_FAILED','AI_NOT_CONFIGURED',
  'AI_FAILED','AI_SEARCH_FAILED','AI_SCHEDULER_REQUIRED'])
), ai_settings as (
 select to_jsonb(c) as c from voc_private.ai_config c where c.id=1
), worker_source as (
 select p.prosrc as src from pg_catalog.pg_proc p where p.oid=to_regprocedure('public.voc_ai_worker(text,jsonb)')
), shadow_source as (
 select p.prosrc as src from pg_catalog.pg_proc p where p.oid=to_regprocedure('public.voc_shadow(text,jsonb)')
)
select jsonb_build_object(
 'checked_at_utc',now(),
 'ai', (select jsonb_build_object(
   'enabled',c->'enabled','auto_publish',c->'auto_publish','timezone',c->'timezone',
   'batch_until',c->'batch_until','calendar_tick_at',c->'calendar_tick_at',
   'cooldown_until',c->'cooldown_until','lease_until',c->'lease_until',
   'used',c->'used','daily_limit',c->'daily_limit','budget_day',c->'budget_day',
   'last_error',case when coalesce(c->>'last_error','')='' then null when c->>'last_error' in(select code from safe_code) then c->>'last_error' else 'OTHER' end)
  from ai_settings),
 'installed', jsonb_build_object(
   'ai_worker',to_regprocedure('public.voc_ai_worker(text,jsonb)') is not null,
   'calendar_worker',to_regprocedure('public.voc_ai_calendar_worker(text,jsonb)') is not null,
   'manual_worker',to_regprocedure('public.voc_ai_manual_worker(text,jsonb)') is not null,
   'shadow_worker',to_regprocedure('public.voc_shadow(text,jsonb)') is not null,
   'provider_retry_30s',coalesce((select position('AI_PROVIDER_RETRY_30S' in src)>0 from worker_source),false),
   'kns_task_retry_30s',coalesce((select position('AI_PROVIDER_RETRY_30S_TASK' in src)>0 from shadow_source),false),
   'kns_queue_retry_30s',coalesce((select position('AI_PROVIDER_RETRY_30S_QUEUE' in src)>0 from shadow_source),false),
   'provider_retry_30m',coalesce((select position('then least(now()+interval ''30 minutes''' in src)>0 from worker_source),false),
   'provider_retry_2h',coalesce((select position('then least(now()+interval ''2 hours''' in src)>0 from worker_source),false),
   'calendar_cover_during_cooldown',coalesce((select position('cooling_cover_only' in src)>0 from worker_source),false)
 ),
 'schedulers',coalesce((select jsonb_agg(jsonb_build_object('name',jobname,'active',active,'schedule',schedule) order by jobname)
  from cron.job where jobname in('voc-ai-editor','voc-ai-publish','voc-shadow-ai')),'[]'::jsonb),
 'calendar',coalesce((select jsonb_agg(jsonb_build_object(
    'date',target_date,'status',status,'has_text',body is not null,'has_image',nullif(body->>'imageId','') is not null,
    'text_errors_excluding_limit',failures,'errors_date',to_jsonb(i)->'failure_day','errors_that_day',to_jsonb(i)->'failure_count_today',
    'text_error',case when coalesce(to_jsonb(i)->>'failure_code','')='' then null when to_jsonb(i)->>'failure_code' in(select code from safe_code) then to_jsonb(i)->>'failure_code' else 'OTHER' end,
    'text_retry_at',to_jsonb(i)->'text_retry_at','image_attempted',to_jsonb(i)->'image_attempted',
    'image_attempts',to_jsonb(i)->'image_attempts',
    'image_error',case when coalesce(to_jsonb(i)->>'image_error','')='' then null when to_jsonb(i)->>'image_error' in('no_match','rate_limit','timeout','search_unavailable','download_failed','storage_failed','storage_full','cache_busy','context_changed') then to_jsonb(i)->>'image_error' else 'OTHER' end,
    'image_retry_at',to_jsonb(i)->'image_retry_at') order by target_date)
   from voc_private.ai_items i where kind='rp' and target_date between current_date-1 and current_date+14),'[]'::jsonb),
 'calendar_jobs',coalesce((select jsonb_agg(jsonb_build_object('state',state,'phase',case when phase in('write','check','cover') then phase else 'OTHER' end,'retry_count',retry_count,'retry_at',retry_at,'updated_at',updated_at,
    'error',case when coalesce(error,'')='' then null when error in(select code from safe_code) then error else 'OTHER' end) order by updated_at desc)
   from (select state,phase,retry_count,retry_at,updated_at,error from voc_private.ai_calendar_jobs order by updated_at desc limit 8) j),'[]'::jsonb),
 'manual_jobs',coalesce((select jsonb_agg(jsonb_build_object('state',state,'phase',case when phase in('write','check','cover') then phase else 'OTHER' end,'retry_count',retry_count,'retry_at',retry_at,'updated_at',updated_at,
    'error',case when coalesce(error,'')='' then null when error in(select code from safe_code) then error else 'OTHER' end) order by updated_at desc)
   from (select state,phase,retry_count,retry_at,updated_at,error from voc_private.ai_manual_jobs order by updated_at desc limit 8) j),'[]'::jsonb),
 'kns',jsonb_build_object(
   'config',(select jsonb_build_object('ai_enabled',to_jsonb(c)->'ai_enabled','daily_enabled',to_jsonb(c)->'daily_enabled',
    'daily_limit',to_jsonb(c)->'daily_limit',
    'last_error',case when coalesce(c.last_error,'')='' then null when c.last_error='Квота ИИ на сегодня исчерпана или слишком много запросов' then 'PROVIDER_LIMIT' else 'OTHER' end) from voc_private.shadow_config c where id=1),
   'queue_total',(select count(*) from voc_private.shadow_queue),
   'queue_ready',(select count(*) from voc_private.shadow_queue where not_before<=now() and (locked_until is null or locked_until<now())),
   'tasks',coalesce((select jsonb_agg(jsonb_build_object('kind',kind,'status',status,'attempts',attempts,'not_before',not_before,'locked_until',locked_until,
      'error',case when coalesce(error,'')='' then null when error='Квота ИИ на сегодня исчерпана или слишком много запросов' then 'PROVIDER_LIMIT' else 'OTHER' end) order by created_at desc)
     from (select kind,status,attempts,not_before,locked_until,error,created_at from voc_private.shadow_tasks order by created_at desc limit 12) t),'[]'::jsonb)
 )
) as diagnostic;
