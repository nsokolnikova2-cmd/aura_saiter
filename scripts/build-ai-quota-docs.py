"""Build copy/paste-only installation files for the Workers AI quota fix."""
from pathlib import Path

source = Path('cloud/ai-editor.sql').read_text()
start = source.index('create or replace function voc_private.ai_failure_ready(')
end = source.index('$$;', source.index('as $$', start)) + len('$$;')
sql = '''-- Only fixes retry eligibility for identified provider limits.
-- No changes to content, attempts, cron, settings or existing cooldown.
begin;
''' + source[start:end] + '''
revoke all on function voc_private.ai_failure_ready(voc_private.ai_items,text) from public,anon,authenticated;
commit;
select 'ai-quota-retry-ready' as result;
'''
Path('cloud/ai-quota-retry.sql').write_text(sql)
Path('docs/ai-quota-sql.txt').write_text(sql)
Path('docs/ai-quota-worker.txt').write_text(Path('cloud/cloudflare-ai-worker.mjs').read_text())
