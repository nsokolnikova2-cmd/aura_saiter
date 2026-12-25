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
) as diagnostic;
