-- Install after ai-editor.sql. No provider secrets or provider quota changes.
begin;
do $patch$
declare
 definition text;
 c voc_private.ai_config;
begin
 -- Match the normal worker lock order; don't migrate an in-flight request.
 perform 1 from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 if c.lease_until>now() then
  raise exception 'AI_BUSY: wait 3 minutes, then run this patch again.';
 end if;
 definition:=pg_get_functiondef('public.voc_ai_worker(text,jsonb)'::regprocedure);
 if strpos(definition,'SUCCESS_ONLY_BUDGET')=0 then
  if definition !~ 'used\s*=\s*c\.used\s*\+\s*2' then
   raise exception 'Unexpected AI worker version. No changes applied.';
  end if;
  definition:=regexp_replace(definition,
   'used\s*=\s*c\.used\s*\+\s*2','used=c.used');
  if definition !~ 'set\s+lease\s*=\s*null\s*,\s*lease_until\s*=\s*null\s*,\s*last_error\s*=\s*''''\s*,\s*cooldown_until\s*=\s*null' then
   raise exception 'Success handler not found. No changes applied.';
  end if;
  definition:=regexp_replace(definition,
   'set\s+lease\s*=\s*null\s*,\s*lease_until\s*=\s*null\s*,\s*last_error\s*=\s*''''\s*,\s*cooldown_until\s*=\s*null',
   'set /* SUCCESS_ONLY_BUDGET */ used=case when budget_day=current_date then used else 0 end+2,budget_day=current_date,lease=null,lease_until=null,last_error='''',cooldown_until=null');
  execute definition;
 end if;
 -- Recover today's true usage from successful completion events, not attempts.
 update voc_private.ai_config
 set budget_day=current_date,
     used=2*(select count(*) from voc_private.ai_audit
       where action in ('generated_checked','auto_published')
       and created_at>=current_date::timestamptz
       and created_at<(current_date+1)::timestamptz),
     lease=null,lease_until=null
 where id=1;
end
$patch$;
commit;
select used as counted_requests,daily_limit from voc_private.ai_config where id=1;
