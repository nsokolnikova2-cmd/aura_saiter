#!/usr/bin/env python3
"""Prepare a narrow, repeatable migration for hand-placed map buildings."""
from pathlib import Path
import hashlib
import re
import subprocess
root = Path(__file__).resolve().parent.parent
sql = (root/'cloud/galaxy.sql').read_text()
baseline = subprocess.check_output(['git','show','57c72f8:cloud/galaxy.sql'],cwd=root,text=True)
pattern = r"create or replace function public\.voc_galaxy\(p_action text,p_data jsonb default '\{\}'\)[\s\S]*?\bas \$\$(.*?)\$\$;"
def extract(text):
    m=re.search(pattern,text,re.I|re.S)
    if not m: raise ValueError('function not found')
    return m.group(0),m.group(1)
def digest(s): return hashlib.md5(s.encode()).hexdigest()
old,old_body=extract(baseline)
new,new_body=extract(sql)
table=re.search(r'-- Ручные постройки, общие[\s\S]*?revoke all on voc_private\.galaxy_structures from public,anon,authenticated;',sql).group(0)
upgrade=f'''-- Точечное обновление: ручные постройки карты. Существующие планеты, контроль, флоты и очередь не меняются.
-- Не изменяет ранее добавленные постройки. Выполняется в одной транзакции.
begin;
do $check$
begin
  if not exists(select 1 from pg_proc where oid=to_regprocedure('public.voc_galaxy(text,jsonb)')
    and md5(replace(prosrc,E'\\r\\n',E'\\n')) in ('{digest(old_body)}','{digest(new_body)}')) then
    raise exception 'GALAXY_STRUCTURES_REQUIRES_CONTESTED_VERSION';
  end if;
end $check$;
{table}

{new}
commit;
select 'galaxy-structures-ready' as result;
'''
(root/'cloud/galaxy-structures.sql').write_text(upgrade)
(root/'docs/galaxy-structures-sql.txt').write_text(upgrade)
print('ok')
