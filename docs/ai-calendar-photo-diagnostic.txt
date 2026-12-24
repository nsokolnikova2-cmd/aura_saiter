-- Только чтение. Не меняет настройки, материалы, счётчики, задания или очередь.
-- Не показывает секреты, токены, полный текст статей или адрес функции.
select jsonb_build_object(
 'checked_at',now(),
 'config',(select jsonb_build_object('enabled',enabled,'auto_publish',auto_publish,'timezone',timezone,
    'image_source',image_source,'image_delivery',image_delivery,'image_provider',image_provider,
    'calendar_tick_at',calendar_tick_at,'cooldown_until',cooldown_until,
    'used',used,'daily_limit',daily_limit,'budget_day',budget_day,'last_error',last_error)
   from voc_private.ai_config where id=1),
 'items',coalesce((select jsonb_agg(jsonb_build_object('date',target_date,'status',status,
    'has_body',body is not null,'has_image',nullif(body->>'imageId','') is not null,
    'planet',body->>'planet','failures',failures,'failure_code',failure_code,
    'problems',problems,'image_attempted',image_attempted,'image_attempts',image_attempts,
    'image_error',image_error,'image_retry_at',image_retry_at) order by target_date)
   from voc_private.ai_items where kind='rp' and target_date between date '2026-12-24' and date '2026-12-30'),'[]'::jsonb),
 'active_jobs',coalesce((select jsonb_agg(jsonb_build_object('state',j.state,'phase',j.phase,
    'date',i.target_date,'error',j.error,'retry_at',j.retry_at,'updated_at',j.updated_at))
   from voc_private.ai_calendar_jobs j join voc_private.ai_items i on i.id=j.item_id
   where j.state in ('queued','running')),'[]'::jsonb),
 'cover_cache',(select jsonb_build_object('objects',count(*),'ready',count(*) filter(where ready),
    'bytes_reserved',coalesce(sum(bytes),0),'limit_bytes',67108864) from voc_private.ai_cover_cache)
) as diagnostic;
