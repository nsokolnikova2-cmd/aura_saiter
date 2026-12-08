"""Full function replacements for durable calendar stages; preserve all data/settings."""
from pathlib import Path
s=Path('cloud/ai-editor.sql').read_text()
def definition(name):
 a=s.index('create or replace function '+name+'(')
 return s[a:s.index('$$;',s.index('as $$',a)+5)+3]
out="""-- Durable calendar preparation. Run in the existing Supabase project's SQL Editor.
begin;
do $$ begin
 perform 1 from public.voc_room where id=1 for update;
 if exists(select 1 from voc_private.ai_config where lease_until>now()) then
  raise exception 'AI_BUSY: a job is active; wait up to 3 minutes, then retry. Do not reset the queue.';
 end if;
end $$;
"""
out+=s[s.index('-- AI-RELIABILITY-COLUMNS-BEGIN'):s.index('-- AI-RELIABILITY-COLUMNS-END')]
for name in ['voc_private.ai_failure_ready','voc_private.ai_text_needed','public.voc_ai_worker','voc_private.ai_publish','voc_private.ai_publish_due']:
 out+='\n'+definition(name)+'\n'
out+='\n'+Path('cloud/ai-calendar.sql').read_text()+'\n'
out+='\n'+Path('cloud/ai-background.sql').read_text().replace('begin;\n','',1).split('commit;')[0]+'\n'
for name in ['public.voc_ai','voc_private.ai_dispatch']:
 out+='\n'+definition(name)+'\n'
out+='''
revoke all on function voc_private.ai_failure_ready(voc_private.ai_items,text),voc_private.ai_text_needed(voc_private.ai_items),voc_private.ai_publish(uuid),voc_private.ai_publish_due(),voc_private.ai_dispatch(),public.voc_ai(text,jsonb),public.voc_ai_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai(text,jsonb) to authenticated;
grant execute on function public.voc_ai_worker(text,jsonb) to service_role;
select cron.schedule('voc-ai-editor','* * * * *','select voc_private.ai_dispatch();');
select cron.schedule('voc-ai-publish','* * * * *','select voc_private.ai_publish_due();');
commit;
select 'ai-calendar-ready' as result;
select voc_private.ai_release_status() as today;
'''
Path('cloud/ai-calendar-upgrade.sql').write_text(out)
