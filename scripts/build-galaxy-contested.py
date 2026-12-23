#!/usr/bin/env python3
"""Build a narrowly scoped, repeatable map status upgrade, without scanning or altering any news or queue."""
from pathlib import Path
import hashlib
import re
import subprocess

root = Path(__file__).resolve().parent.parent
sql = subprocess.check_output(['git', 'show', '57c72f8:cloud/galaxy.sql'], cwd=root, text=True)
# The installed version 14 from before this change is the only supported baseline.
base = subprocess.check_output(['git', 'show', '6247fc7:cloud/galaxy.sql'], cwd=root, text=True)

def function(source, signature):
    pattern = r'create or replace function ' + re.escape(signature) + r'[\s\S]*?\bas \$\$(.*?)\$\$;'
    match = re.search(pattern, source, flags=re.I | re.S)
    if not match:
        raise ValueError('Function not found: ' + signature)
    return match.group(0), match.group(1)

def digest(text):
    return hashlib.md5(text.encode()).hexdigest()  # database function body fingerprint, not a security primitive

checks = []
functions = []
old_functions = []
for name, signature, reg in [
    ('galaxy_warlike', 'voc_private.galaxy_warlike(p_src jsonb)', 'voc_private.galaxy_warlike(jsonb)'),
    ('voc_galaxy', "public.voc_galaxy(p_action text,p_data jsonb default '{}')", 'public.voc_galaxy(text,jsonb)'),
]:
    new_func, new_body = function(sql, signature)
    old_func, old_body = function(base, signature)
    old_functions.append(old_func)
    checks.append(f"  if not exists(select 1 from pg_proc where oid=to_regprocedure('{reg}') and md5(replace(prosrc,E'\\r\\n',E'\\n')) in ('{digest(old_body)}','{digest(new_body)}')) then\n    raise exception 'GALAXY_CONTESTED_REQUIRES_VERSION_14: {name}';\n  end if;")
    functions.append(new_func)

upgrade = '''-- Точечное обновление карты: спорный статус ВАР и КНС.
-- Только версия 14 карты из проекта, либо повторная установка этого обновления.
-- Транзакция не меняет планеты, контроль, флоты, новости, очереди, расписание или настройки.
-- Если проверка версии не пройдёт, ничего не менять: покажите сообщение разработчику.
begin;
do $check$
begin
''' + '\n'.join(checks) + '''
end $check$;
alter table voc_private.galaxy_control drop constraint if exists galaxy_control_side_check;
alter table voc_private.galaxy_control add constraint galaxy_control_side_check
  check (side in ('rep','cis','neutral','hutt','contested'));

''' + '\n\n'.join(functions) + '''
commit;
select 'galaxy-contested-ready' as result;
'''
(root / 'cloud/galaxy-contested.sql').write_text(upgrade)
(root / 'docs/galaxy-contested-sql.txt').write_text(upgrade)
fixture = root / 'tests/fixtures/galaxy-contested-v14.sql'
fixture.parent.mkdir(parents=True, exist_ok=True)
fixture.write_text('-- Fixture: original version 14 functions and constraint.\n' + '\n\n'.join(old_functions) +
    "\n\nalter table voc_private.galaxy_control drop constraint if exists galaxy_control_side_check;\n" +
    "alter table voc_private.galaxy_control add constraint galaxy_control_side_check check (side in ('rep','cis','neutral','hutt'));\n")
print('ok')
