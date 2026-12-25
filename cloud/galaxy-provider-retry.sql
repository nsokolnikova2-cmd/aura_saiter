-- Preserve future map-news and battle analysis when Cloudflare reports a quota/rate limit.
-- Only the existing worker function is modified, and only for that exact provider
-- error. All existing planets, news, queues, counters, limits and settings are
-- preserved. Already failed work is NOT requeued by this script.
-- The retry delay is 30 seconds; scheduler and provider may take longer.
-- Stops without changes if the installed function differs or a job is running.
begin;
lock table voc_private.galaxy_config,voc_private.galaxy_seen in share row exclusive mode;
do $migration$
declare
 f text; old text; new text; a text[]; b text[]; i int; x int; y int;
 quota text := 'Квота ИИ на сегодня исчерпана или слишком много запросов';
begin
 if exists(select 1 from voc_private.galaxy_seen where locked_until>now() or war_lock>now()) then
  raise exception 'GALAXY_RETRY_BUSY: no changes made';
 end if;
 if to_regprocedure('public.voc_galaxy(text,jsonb)') is null then
  raise exception 'GALAXY_RETRY_VERSION: no changes made';
 end if;
 select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) into f;
 a:=array[
  $a$elsif p_data->>'result'='retry' and r.war_tries<4 then$a$,
  $a$war_after=now()+make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400))$a$,
  $a$elsif p_data->>'result'='retry' and r.attempts<4 then$a$,
  $a$not_before=now()+make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400))$a$
 ];
 b:=array[
  format($b$elsif p_data->>'result'='retry' and (r.war_tries<4 or p_data->>'reason'=%L) then /* GALAXY_PROVIDER_RETRY_WAR */$b$,quota),
  format($b$war_after=now()+case when p_data->>'reason'=%L then interval '30 seconds' else make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400)) end$b$,quota),
  format($b$elsif p_data->>'result'='retry' and (r.attempts<4 or p_data->>'reason'=%L) then /* GALAXY_PROVIDER_RETRY_NEWS */$b$,quota),
  format($b$not_before=now()+case when p_data->>'reason'=%L then interval '30 seconds' else make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400)) end$b$,quota)
 ];
 for i in 1..array_length(a,1) loop
  old:=a[i];new:=b[i];x:=(length(f)-length(replace(f,old,'')))/length(old);y:=(length(f)-length(replace(f,new,'')))/length(new);
  if x+y<>1 then raise exception 'GALAXY_RETRY_VERSION: no changes made'; end if;
  if x=1 then f:=replace(f,old,new);end if;
 end loop;
 execute f;
end $migration$;
commit;
select 'galaxy-provider-retry-ready' as result;
