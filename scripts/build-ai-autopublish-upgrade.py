"""Generate the minimal scheduled-publication upgrade from canonical SQL.
Run from the repository root. Does not change drafts, settings or generation functions.
"""
from pathlib import Path

source = Path('cloud/ai-editor.sql').read_text()


def definition(name):
    start = source.index('create or replace function ' + name + '(')
    end = source.index('$$;', source.index('as $$', start) + 5) + 3
    return source[start:end]


out = """-- Independent scheduled publication; preserve chronology checks and existing data.
-- Requires an existing AI-editor installation (including its pg_cron scheduler).
-- No Edge deployment, Worker, secrets, queue reset or settings changes.
begin;
select id from public.voc_room where id=1 for update;
"""
for name in ['voc_private.ai_publish', 'voc_private.ai_publish_due']:
    out += '\n' + definition(name) + '\n'
out += """
-- A named schedule is updated in place on reinstallation (no duplicate job).
-- Separate SQL-only transaction: generation/HTTP failures cannot roll it back.
select cron.schedule('voc-ai-publish','* * * * *','select voc_private.ai_publish_due();');
revoke all on function voc_private.ai_publish(uuid),voc_private.ai_publish_due() from public,anon,authenticated;
commit;
select 'ai-autopublish-ready' as result;

-- Read-only diagnosis: neither enable publication nor modify a draft here.
select now() at time zone c.timezone as local_time,c.timezone,c.publish_hour,
 c.enabled as background_preparation,c.auto_publish,
 i.target_date,i.status,i.post_id,
 case
  when not c.auto_publish then 'auto_publish_off'
  when i.id is null then 'no_item_today'
  when i.status='published' then 'published'
  when i.status='paused' then 'paused'
  when i.status='stale' then 'needs_recheck'
  when not voc_private.ai_body_valid(i.body) then 'text_not_ready'
  when (case when i.verified_news is not null then
    i.verified_news is distinct from md5(coalesce(r.state->'articles','{}')::text)
    else i.verified_room is distinct from r.state_revision end) then 'context_needs_recheck'
  when (now() at time zone c.timezone)::time<make_time(c.publish_hour,0,0) then 'waiting_for_hour'
  else 'ready_for_next_minute_tick'
 end as publication_state,
 exists(select 1 from cron.job where jobname='voc-ai-publish' and active) as publication_cron_active
from voc_private.ai_config c cross join public.voc_room r
left join voc_private.ai_items i on i.kind='rp' and i.target_date=(now() at time zone c.timezone)::date
where c.id=1 and r.id=1;
"""
Path('cloud/ai-autopublish-upgrade.sql').write_text(out)
