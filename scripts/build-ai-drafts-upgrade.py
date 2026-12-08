"""Safe editorial draft upgrade: no cron, model, secret, quota or queue reset."""
from pathlib import Path
s=Path('cloud/ai-editor.sql').read_text()
def definition(name):
 a=s.index('create or replace function '+name+'(')
 return s[a:s.index('$$;',s.index('as $$',a)+5)+3]
out="""-- Run in the existing AI-editor project's SQL Editor. Preserve all articles and drafts.
begin;
select id from public.voc_room where id=1 for update;
alter table voc_private.ai_items add column if not exists presentation jsonb not null default '{}';
alter table voc_private.ai_items add column if not exists deleted_at timestamptz;
"""
out+=Path('cloud/ai-drafts.sql').read_text()+'\n'
for name in ['voc_private.ai_publish','public.voc_ai','public.voc_ai_worker']:
 out+='\n'+definition(name)+'\n'
out+='''
revoke all on function voc_private.ai_publish(uuid),public.voc_ai(text,jsonb),public.voc_ai_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai(text,jsonb) to authenticated;
grant execute on function public.voc_ai_worker(text,jsonb) to service_role;
commit;
select 'ai-drafts-ready' as result;
'''
Path('cloud/ai-drafts-upgrade.sql').write_text(out)
