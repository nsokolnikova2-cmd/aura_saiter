"""Generate an additive image-only upgrade. Never change data, settings, jobs or cron."""
from pathlib import Path


def definition(path, name):
    sql = Path(path).read_text()
    start = sql.index('create or replace function ' + name + '(')
    end = sql.index('$$;', sql.index('as $$', start) + len('as $$')) + len('$$;')
    return sql[start:end]


sql = '''-- Image catalogue: targeted update for existing Republic and CIS installations.
-- Replaces two functions only. Does not write posts, photos, jobs, queues, settings or cron.
begin;
do $guard$
begin
 if to_regprocedure('voc_private.ai_starwars_source_ok(text)') is null
    or to_regprocedure('voc_private.shadow_pick_cover(text)') is null
    or to_regclass('voc_private.ai_config') is null
    or to_regclass('voc_private.shadow_media') is null
    or to_regclass('public.voc_shadow_posts') is null then
  raise exception 'IMAGE_UPGRADE_PREREQUISITES: existing AI and CIS installations are required';
 end if;
end $guard$;
\n'''
sql += definition('cloud/ai-editor.sql', 'voc_private.ai_starwars_source_ok') + '\n'
sql += 'revoke all on function voc_private.ai_starwars_source_ok(text) from public,anon,authenticated;\n\n'
sql += definition('cloud/shadow.sql', 'voc_private.shadow_pick_cover') + '\n'
sql += 'revoke all on function voc_private.shadow_pick_cover(text) from public,anon,authenticated;\ncommit;\n'
sql += "select 'image-catalogue-functions-ready' as result;\n"
Path('cloud/ai-images-safe.sql').write_text(sql)
Path('docs/ai-images-sql.txt').write_text(sql)

# The editor bundle is built separately via npm run build:ai-function.
Path('docs/ai-images-function.txt').write_text(Path('cloud/ai-editor.ts').read_text())
