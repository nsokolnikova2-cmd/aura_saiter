"""Install only the guarded worker/dispatch cooldown separation, with no data writes."""
from pathlib import Path
import hashlib
import re

def definition(text,name):
    start=text.index('create or replace function '+name+'(')
    end=text.index('$$;',text.index('as $$',start)+5)+3
    return text[start:end]

def expected(path,name):
    fn=definition(Path(path).read_text(),name)
    body=fn.split('as $$',1)[1].rsplit('$$;',1)[0]
    return hashlib.md5(re.sub(r'[ \t\n\r]+','',body).encode()).hexdigest()

s=Path('cloud/ai-editor.sql').read_text()
worker=definition(s,'public.voc_ai_worker')
dispatch=definition(s,'voc_private.ai_dispatch')
w=expected('tests/fixtures/ai-worker-before-cover-cooldown.sql','public.voc_ai_worker')
d=expected('tests/fixtures/ai-dispatch-before-cover-cooldown.sql','voc_private.ai_dispatch')
sql=f'''-- Allow only checked cover jobs during text/model cooldown; no text model calls.
-- This only changes worker/dispatch functions, not jobs, items, settings, or cron.
begin;
do $guard$
declare worker_hash text;dispatch_hash text;
begin
 perform 1 from public.voc_room where id=1 for update;
 perform 1 from voc_private.ai_config where id=1 for update;
 select md5(regexp_replace(p.prosrc,E'[ \\t\\n\\r]+','','g')) into worker_hash from pg_catalog.pg_proc p where p.oid=to_regprocedure('public.voc_ai_worker(text,jsonb)');
 select md5(regexp_replace(p.prosrc,E'[ \\t\\n\\r]+','','g')) into dispatch_hash from pg_catalog.pg_proc p where p.oid=to_regprocedure('voc_private.ai_dispatch()');
 if worker_hash is distinct from '{w}' or dispatch_hash is distinct from '{d}' then
  raise exception 'AI_COVER_COOLDOWN_VERSION: no changes made';
 end if;
end $guard$;
{worker}
{dispatch}
revoke all on function public.voc_ai_worker(text,jsonb),voc_private.ai_dispatch() from public,anon,authenticated;
grant execute on function public.voc_ai_worker(text,jsonb) to service_role;
commit;
select 'ai-cover-cooldown-ready' as result;
'''
Path('cloud/ai-cover-cooldown.sql').write_text(sql)
Path('docs/ai-cover-cooldown.txt').write_text(sql)
