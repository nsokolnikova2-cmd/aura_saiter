"""Targeted retry upgrade: no data reset, no cron/Worker/Secrets changes."""
from pathlib import Path
s=Path('cloud/ai-editor.sql').read_text()
def definition(name):
 a=s.index('create or replace function '+name+'(')
 b=s.index('$$;',s.index('as $$',a)+5)+3
 return s[a:b]
out="""-- Bounded AI recovery. Existing posts, queue, settings, quotas and secrets stay intact.
begin;
do $$ begin
 perform 1 from public.voc_room where id=1 for update;
 if exists(select 1 from voc_private.ai_config where lease_until>now()) then
  raise exception 'AI_BUSY: wait until the active request finishes (up to 3 minutes), then retry.';
 end if;
end $$;
"""
out+=s[s.index('-- AI-RELIABILITY-COLUMNS-BEGIN'):s.index('-- AI-RELIABILITY-COLUMNS-END')]
for n in ['voc_private.ai_failure_ready','voc_private.ai_text_needed', 'public.voc_ai_worker','voc_private.ai_dispatch']:
 out+='\n'+definition(n)+'\n'
out+='\n'+Path('cloud/ai-calendar.sql').read_text()+'\n'
out+='\n'+Path('cloud/ai-background.sql').read_text().replace('begin;\n','',1).split('commit;')[0]
out+='''
revoke all on function voc_private.ai_failure_ready(voc_private.ai_items,text),voc_private.ai_dispatch(),public.voc_ai_worker(text,jsonb),public.voc_ai_manual_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_worker(text,jsonb),public.voc_ai_manual_worker(text,jsonb) to service_role;
commit;
select 'ai-reliability-ready' as result;
'''
Path('cloud/ai-reliability-upgrade.sql').write_text(out)
