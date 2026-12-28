"""Targeted, one-time cover recovery; no queue/text/archive/config changes."""
from pathlib import Path
import hashlib
import re

def definition(text):
    start=text.index('create or replace function public.voc_ai_worker(')
    end=text.index('$$;',text.index('as $$',start)+5)+3
    return text[start:end]

old=definition(Path('tests/fixtures/ai-worker-before-photo-story.sql').read_text())
body=old.split('as $$',1)[1].rsplit('$$;',1)[0]
expected=hashlib.md5(re.sub(r'[ \t\n\r]+','',body).encode()).hexdigest()
new=definition(Path('cloud/ai-editor.sql').read_text())
sql=f'''-- Targeted photo recovery: installs the story-aware worker, rearms only
-- future unpublished no-match covers, once. No text/queue/archive/config changes.
begin;
do $guard$
declare c voc_private.ai_config; installed text;
begin
 perform 1 from public.voc_room where id=1 for update;
 select * into strict c from voc_private.ai_config where id=1 for update;
 if c.lease_until>now() or exists(select 1 from voc_private.ai_calendar_jobs where state in ('queued','running'))
  or exists(select 1 from voc_private.ai_manual_jobs where state in ('queued','running')) then
  raise exception 'AI_PHOTO_FIX_BUSY: no changes made';
 end if;
 select md5(regexp_replace(p.prosrc,E'[ \\t\\n\\r]+','','g')) into installed
 from pg_catalog.pg_proc p where p.oid=to_regprocedure('public.voc_ai_worker(text,jsonb)');
 if installed is distinct from '{expected}' then raise exception 'AI_PHOTO_FIX_VERSION: no changes made';end if;
end $guard$;
{new}
revoke all on function public.voc_ai_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_worker(text,jsonb) to service_role;
-- Rearm only already exhausted no-match covers; leave published, manually
-- selected, paused, deleted, active-error and non-calendar items untouched.
with changed as (
 update voc_private.ai_items i set image_attempts=0,image_attempted=false,image_retry_at=null,image_error='',revision=revision+1
 where i.kind='rp' and i.status in ('draft','approved','stale') and i.deleted_at is null
  and i.target_date between (select (now() at time zone timezone)::date from voc_private.ai_config where id=1)
                        and (select (now() at time zone timezone)::date+13 from voc_private.ai_config where id=1)
  and i.body is not null and nullif(i.body->>'imageId','') is null
  and i.image_attempts=4 and i.image_error='no_match'
  and not (i.failures>=3 and i.failure_code='AI_CONTINUITY_FAILED')
 returning i.target_date
)
select count(*) as retried_covers from changed;
commit;
select 'ai-photo-story-ready' as result;
'''
Path('cloud/ai-photo-story-fix.sql').write_text(sql)
Path('docs/ai-photo-story-fix.txt').write_text(sql)
