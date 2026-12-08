"""Build the targeted workflow upgrade from canonical definitions. No database access."""
from pathlib import Path
source = Path('cloud/post-suggestions.sql').read_text()
a = source.index('-- Day-30 workflow additions')
b = source.index('create index if not exists post_suggestions_author_time', a)
c = source.index('create or replace function public.voc_post_suggestions(')
d = source.index('commit;', c)
payload = '''-- Upgrade installed post suggestions: notifications, drafts, revisions, bylines and announcements.
-- Existing posts, roles, AI queue, Worker, secrets, JWT and cron stay unchanged.
begin;
do $$ begin
 if to_regclass('voc_private.post_suggestions') is null then
  raise exception 'Install post-suggestions.sql before this upgrade.';
 end if;
 perform 1 from public.voc_room where id=1 for update;
end $$;
'''
payload += source[a:b] + '\n' + source[c:d] + '\n'
payload += Path('cloud/editorial-workflow-functions.sql').read_text()
delete_source=Path('cloud/notification-delete.sql').read_text()
payload += '\n' + delete_source[delete_source.index('create or replace function'):delete_source.index('commit;')]
lifecycle_source=Path('cloud/suggestion-lifecycle.sql').read_text()
payload += '\n' + lifecycle_source[lifecycle_source.index('alter table'):lifecycle_source.index('commit;')]
payload += "\ncommit;\nselect 'editorial-workflow-ready' as result;\n"
Path('cloud/editorial-workflow.sql').write_text(payload)
