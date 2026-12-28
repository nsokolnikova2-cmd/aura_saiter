-- Fix only the wake-up rule for already queued, explicitly forced KNS intercepts.
-- This does not enable auto-interception or directly change queue rows.
-- It allows the normal scheduled worker to see a ready forced item when automatic
-- interception is off (matching the existing claim rule). Normal processing may
-- subsequently publish the queued item or remove it when finished/failed.
-- Other work stays unchanged.
-- If the installed function differs, the transaction stops without changes.
begin;
do $migration$
declare
 f text; old_clause text; new_clause text; n_old int; n_new int;
begin
 if to_regprocedure('voc_private.shadow_tick()') is null then
  raise exception 'SHADOW_FORCE_WAKEUP_VERSION: no changes made';
 end if;
 select pg_get_functiondef('voc_private.shadow_tick()'::regprocedure) into f;
 old_clause := $old$and not (c.ai_enabled and exists(select 1 from voc_private.shadow_queue where not_before<=now() and (locked_until is null or locked_until<now()))
      and (select count(*) from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start())<c.daily_limit) then$old$;
 new_clause := $new$and not exists(select 1 from voc_private.shadow_queue where not_before<=now() and (locked_until is null or locked_until<now())
      and (force or (c.ai_enabled and (select count(*) from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start())<c.daily_limit))) then /* SHADOW_FORCE_WAKEUP_V1 */$new$;
 n_old := (length(f)-length(replace(f,old_clause,'')))/length(old_clause);
 n_new := (length(f)-length(replace(f,new_clause,'')))/length(new_clause);
 if n_old+n_new<>1 then raise exception 'SHADOW_FORCE_WAKEUP_VERSION: no changes made'; end if;
 if n_old=1 then execute replace(f,old_clause,new_clause); end if;
end $migration$;
commit;
select 'shadow-forced-queue-wakeup-ready' as result;
