-- ЕДИНАЯ ПРОВЕРКА САЙТА: только чтение, один результат JSON.
-- Не меняет настройки, статьи, фотографии, очередь, план, расписание и счётчики.
-- Не выводит ключи, токены, ссылки, содержимое статей, имена пользователей,
-- личные сообщения, тексты произвольных ошибок, cron-команды и webhook-адреса.
-- Наличие компонента не доказывает его работоспособность; внешние сервисы,
-- Edge-функции и браузеры этим запросом не вызываются.
-- Если часть модулей отсутствует, она помечается как unavailable / present=false.
with expected_tables(module, qualified_name) as (values
 ('core','public.voc_room'),('profiles','public.voc_profiles'),
 ('ai_settings','voc_private.ai_config'),('ai_materials','voc_private.ai_items'),
 ('ai_calendar_jobs','voc_private.ai_calendar_jobs'),('ai_manual_jobs','voc_private.ai_manual_jobs'),
 ('ai_media','voc_private.ai_media'),('ai_cover_cache','voc_private.ai_cover_cache'),
 ('kns_posts','public.voc_shadow_posts'),('kns_settings','voc_private.shadow_config'),
 ('kns_queue','voc_private.shadow_queue'),('kns_tasks','voc_private.shadow_tasks'),
 ('scheduled_publications','voc_private.scheduled_publications'),
 ('suggestions','voc_private.post_suggestions'),('editorial_notifications','voc_private.editorial_notifications'),
 ('editorial_appeals','voc_private.editorial_appeals'),
 ('messages','voc_private.dm_messages'),('message_groups','voc_private.dm_groups'),
 ('game_results','voc_private.game_records'),('achievements','voc_private.achievements'),
 ('galaxy_maps','voc_private.galaxy_maps'),('galaxy_planets','voc_private.galaxy_planets'),
 ('galaxy_fleets','voc_private.galaxy_fleets'),('galaxy_structures','voc_private.galaxy_structures'),
 ('news_bot_queue','voc_private.news_bot_queue'),('kns_bot_queue','voc_private.shadow_bot_queue'),
 ('bv_messages','voc_private.bv_messages'),('storage_buckets','storage.buckets'),
 ('cron_jobs','cron.job'),('cron_history','cron.job_run_details')
), expected_functions(name) as (values
 ('voc_me'),('voc_snapshot'),('voc_apply'),('voc_profile_update'),('voc_public_profiles'),
 ('voc_dm'),('voc_ratings'),('voc_characters'),('voc_games'),('voc_achievements'),
 ('voc_galaxy'),('voc_post_suggestions'),('voc_editorial'),('voc_editorial_appeals'),
 ('voc_publications'),('voc_ai'),('voc_ai_worker'),('voc_ai_manual_worker'),
 ('voc_ai_calendar_worker'),('voc_ai_cover_cache'),('voc_shadow'),('voc_news_bot'),
 ('voc_shadow_bot'),('voc_bv')
), optional_queues(module,qualified_name) as (values
 ('scheduled_publications','voc_private.scheduled_publications'),('editorial_suggestions','voc_private.post_suggestions'),
 ('news_bot','voc_private.news_bot_queue'),('kns_bot','voc_private.shadow_bot_queue'),('bv','voc_private.bv_messages')
), queue_reports as (
 select module,case when to_regclass(qualified_name) is null then null else
  (xpath('/table/row/result/text()',query_to_xml(format($queue$
   select jsonb_build_object('total',count(*),
    'failed',count(*) filter(where coalesce(to_jsonb(t)->>'status',to_jsonb(t)->>'state','')='failed'),
    'pending_or_queued',count(*) filter(where coalesce(to_jsonb(t)->>'status',to_jsonb(t)->>'state','') in ('pending','queued','new')),
    'processing_or_running',count(*) filter(where coalesce(to_jsonb(t)->>'status',to_jsonb(t)->>'state','') in ('processing','running')),
    'with_recorded_error',count(*) filter(where coalesce(to_jsonb(t)->>'last_error',to_jsonb(t)->>'error','')<>''))::text as result
   from %s t $queue$,to_regclass(qualified_name)),false,false,'')))[1]::text::jsonb end as report
 from optional_queues
), prerequisites as (
 select
  to_regclass('voc_private.ai_config') is not null and to_regclass('voc_private.ai_items') is not null
  and to_regclass('voc_private.ai_calendar_jobs') is not null and to_regclass('voc_private.ai_manual_jobs') is not null
  and to_regclass('voc_private.shadow_config') is not null and to_regclass('voc_private.shadow_queue') is not null
  and to_regclass('voc_private.shadow_tasks') is not null and to_regclass('cron.job') is not null as ai_ready,
  to_regclass('voc_private.ai_config') is not null and to_regclass('voc_private.ai_items') is not null
  and to_regclass('voc_private.ai_calendar_jobs') is not null and to_regclass('voc_private.shadow_config') is not null
  and to_regclass('voc_private.shadow_queue') is not null and to_regclass('cron.job') is not null
  and to_regclass('cron.job_run_details') is not null as scheduler_ready
)
select jsonb_build_object(
 'checked_at_utc',now(),
 'scope','Read-only Supabase inspection; external services, Edge executions, frontend and functional behavior are not directly tested',
 'extensions',jsonb_build_object('pg_cron',exists(select 1 from pg_extension where extname='pg_cron'),
   'pg_net',exists(select 1 from pg_extension where extname='pg_net')),
 'tables', (select jsonb_object_agg(module,jsonb_build_object('present',to_regclass(qualified_name) is not null,
   'row_security',(select c.relrowsecurity from pg_catalog.pg_class c where c.oid=to_regclass(qualified_name)))) from expected_tables),
 'functions',(select jsonb_object_agg(name,exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=name)) from expected_functions),
 'queues',(select jsonb_object_agg(module,coalesce(report,jsonb_build_object('unavailable',true))) from queue_reports),
 'storage',case when to_regclass('storage.buckets') is null then jsonb_build_object('unavailable',true) else
   (xpath('/table/row/result/text()',query_to_xml($storage$
    select coalesce(jsonb_agg(jsonb_build_object('bucket',id,'public',public,'file_size_limit',file_size_limit) order by id),'[]'::jsonb)::text as result
    from storage.buckets where id in ('voc-images','voc-videos','voc-ai-covers')
   $storage$,false,false,'')))[1]::text::jsonb end,
 'all_schedulers',case when to_regclass('cron.job') is null or to_regclass('cron.job_run_details') is null then jsonb_build_object('unavailable',true) else
   (xpath('/table/row/result/text()',query_to_xml($allcron$
    with expected(name) as (values ('voc-ai-editor'),('voc-ai-publish'),('voc-shadow-ai'),('voc-publications-second'),
      ('voc-galaxy'),('voc-news-bot'),('voc-shadow-bot'),('voc-bv')),
    summaries as (
     select j.jobname,max(r.start_time) as last_start,
      count(r.runid) filter(where r.start_time>now()-interval '1 hour') as runs_last_hour,
      count(r.runid) filter(where r.start_time>now()-interval '1 hour' and r.status='failed') as failures_last_hour
     from cron.job j left join cron.job_run_details r on r.jobid=j.jobid and r.start_time>now()-interval '1 hour'
     where j.jobname in (select name from expected) group by j.jobname
    )
    select jsonb_agg(jsonb_build_object('name',e.name,'present',j.jobid is not null,'active',j.active,
      'schedule',j.schedule,'last_start',s.last_start,'runs_last_hour',coalesce(s.runs_last_hour,0),
      'failures_last_hour',coalesce(s.failures_last_hour,0)) order by e.name)::text as result
    from expected e left join cron.job j on j.jobname=e.name left join summaries s on s.jobname=e.name
   $allcron$,false,false,'')))[1]::text::jsonb end,
 'galaxy_news',case when to_regclass('voc_private.galaxy_config') is not null and to_regclass('voc_private.galaxy_seen') is not null and to_regclass('voc_private.galaxy_planets') is not null then
  (xpath('/table/row/diagnostic/text()',query_to_xml($galaxy$
-- Read-only galaxy news diagnostic; no titles, article text, IDs, URLs or tokens.
with cfg as (select * from voc_private.galaxy_config where id=1),
recent as (
 select case when site in ('voc','cis') then site else 'OTHER' end site,posted_at,ai,attempts,not_before,locked_until,done_at,asked_new,
   case when jsonb_typeof(pending_planets)='array' then jsonb_array_length(pending_planets) else 0 end pending,
   case when coalesce(error,'')='' then null
     when error='Квота ИИ на сегодня исчерпана или слишком много запросов' then 'AI_PROVIDER_LIMIT'
     when error like 'Нет доступа к ИИ%' or error like 'ИИ не настроен%' then 'AI_NOT_CONFIGURED_OR_ACCESS'
     when error like 'ИИ ответил %' then 'AI_PROVIDER_HTTP_ERROR'
     else 'OTHER' end error_category,
   case when war in ('skip','queued','done','failed') then war else 'OTHER' end war,war_after,war_lock,war_at
 from voc_private.galaxy_seen where posted_at>=now()-interval '30 days'
 order by posted_at desc limit 20
)
select jsonb_build_object(
 'checked_at_utc',now(),
 'provider_retry_30s_installed',coalesce((select position('GALAXY_PROVIDER_RETRY_NEWS' in p.prosrc)>0 and position('GALAXY_PROVIDER_RETRY_WAR' in p.prosrc)>0 from pg_catalog.pg_proc p where p.oid=to_regprocedure('public.voc_galaxy(text,jsonb)')),false),
 'settings',(select jsonb_build_object('ai_enabled',ai_enabled,'site_voc',site_voc,'site_cis',site_cis,
   'rules',rules,'last_run',last_run,'daily_news_limit',daily_limit,'daily_new_planets_limit',new_daily,
   'last_error_category',case when coalesce(last_error,'')='' then null
     when last_error='Квота ИИ на сегодня исчерпана или слишком много запросов' then 'AI_PROVIDER_LIMIT'
     when last_error like 'Нет доступа к ИИ%' or last_error like 'ИИ не настроен%' then 'AI_NOT_CONFIGURED_OR_ACCESS'
     when last_error like 'ИИ ответил %' then 'AI_PROVIDER_HTTP_ERROR' else 'OTHER' end) from cfg),
 'news_today',(select count(*) from voc_private.galaxy_seen
   where done_at>=date_trunc('day',now()) and (ai in ('done','failed') or (ai='queued' and case when jsonb_typeof(pending_planets)='array' then jsonb_array_length(pending_planets)>0 else false end))),
 'new_planets_today',(select count(*) from voc_private.galaxy_planets where site<>'' and created_at>=date_trunc('day',now())),
 'news_last_30_days',(select jsonb_build_object('total',count(*),'queued',count(*) filter(where ai='queued'),
   'ready',count(*) filter(where ai='queued' and not_before<=now() and (locked_until is null or locked_until<now())),
   'waiting',count(*) filter(where ai='queued' and not_before>now()),
   'locked',count(*) filter(where ai='queued' and locked_until>now()),
   'done',count(*) filter(where ai='done'),'failed',count(*) filter(where ai='failed'),
   'failed_provider_limit',count(*) filter(where ai='failed' and error='Квота ИИ на сегодня исчерпана или слишком много запросов'),
   'awaiting_deferred_planets',count(*) filter(where ai='queued' and case when jsonb_typeof(pending_planets)='array' then jsonb_array_length(pending_planets)>0 else false end),
   'war_queued',count(*) filter(where war='queued'),'war_failed',count(*) filter(where war='failed'))
   from voc_private.galaxy_seen where posted_at>=now()-interval '30 days'),
 'recent',coalesce((select jsonb_agg(jsonb_build_object('site',site,'posted_at',posted_at,
   'ai',ai,'attempts',attempts,'not_before',not_before,'locked_until',locked_until,'done_at',done_at,
   'asked_new',asked_new,'deferred_planet_count',pending,'error_category',error_category,
   'war',war,'war_after',war_after,'war_lock',war_lock,'war_at',war_at) order by posted_at desc) from recent),'[]'::jsonb)
) as diagnostic
$galaxy$,false,false,'')))[1]::text::jsonb
  else jsonb_build_object('unavailable',true,'reason','missing galaxy prerequisite table') end,
 'ai_and_kns',case when (select ai_ready from prerequisites) then
  (xpath('/table/row/diagnostic/text()',query_to_xml($ai$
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
) as diagnostic
$ai$,false,false,'')))[1]::text::jsonb
  else jsonb_build_object('unavailable',true,'reason','missing prerequisite table') end,
 'scheduler_history',case when (select scheduler_ready from prerequisites) then
  (xpath('/table/row/diagnostic/text()',query_to_xml($history$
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
) as diagnostic
$history$,false,false,'')))[1]::text::jsonb
  else jsonb_build_object('unavailable',true,'reason','missing prerequisite table or cron history') end
) as diagnostic;
