create or replace function voc_private.ai_dispatch() returns void language plpgsql security definer set search_path='' as $$
declare c voc_private.ai_config;active_calendar boolean;
begin
 perform voc_private.ai_publish_due();
 select * into c from voc_private.ai_config where id=1;
 if c.enabled then
  insert into voc_private.ai_items(kind,target_date) select 'rp',d::date from generate_series(((now() at time zone c.timezone)::date)::timestamp,(((now() at time zone c.timezone)::date)+13)::timestamp,interval '1 day') d on conflict(target_date) do nothing;
 end if;
 select exists(select 1 from voc_private.ai_calendar_jobs where state in ('queued','running')) into active_calendar;
 -- A queued calendar stage owns the lease across cron ticks; a manual lease still blocks it.
 if active_calendar then
  if exists(select 1 from voc_private.ai_calendar_jobs where state='running' and step_until>now()) then return;end if;
 else
  if c.batch_until is not null and not exists(select 1 from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and c.batch_until and status not in ('paused','published') and (voc_private.ai_text_needed(ai_items) or voc_private.ai_image_needed(ai_items))) then
   update voc_private.ai_config set batch_until=null where id=1;c.batch_until:=null;
  end if;
  if (not c.enabled and c.batch_until is null) or c.lease_until>now() or c.cooldown_until>now() then return;end if;
  if exists(select 1 from voc_private.ai_items where id=(select id from voc_private.ai_items where kind='rp' and deleted_at is null and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and status not in ('paused','published') and voc_private.ai_text_needed(ai_items) order by target_date limit 1) and not voc_private.ai_failure_ready(ai_items,c.last_error))
   and not exists(select 1 from voc_private.ai_items where kind='rp' and deleted_at is null and status in ('draft','approved') and body is not null and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and voc_private.ai_failure_ready(ai_items,c.last_error) and not(target_date=(now() at time zone c.timezone)::date and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))) then return;end if;
  if c.budget_day=current_date and c.used+2>c.daily_limit and not exists(select 1 from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and status in ('draft','approved') and body is not null and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now())) then return;end if;
 end if;
 perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('action','tick','token',c.scheduler_token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
end $$;
