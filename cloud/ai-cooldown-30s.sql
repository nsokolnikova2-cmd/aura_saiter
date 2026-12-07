-- Run in Supabase SQL Editor. Shortens only the AI error cooldown.
begin;
do $patch$
declare definition text;
begin
 definition := pg_get_functiondef('public.voc_ai_worker(text,jsonb)'::regprocedure);
 if strpos(definition, 'interval ''10 minutes''') > 0 then
  execute replace(definition, 'interval ''10 minutes''', 'interval ''30 seconds''');
 elsif strpos(definition, 'interval ''30 seconds''') = 0 then
  raise exception 'Unexpected AI worker version. No changes applied.';
 end if;
end
$patch$;
update voc_private.ai_config
set cooldown_until = now() + interval '30 seconds'
where id = 1 and cooldown_until > now() + interval '30 seconds';
commit;
select 30 as cooldown_seconds;
