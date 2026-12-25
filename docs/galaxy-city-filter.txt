-- ЗАЩИТА КАРТЫ ОТ ОШИБОЧНОГО СОЗДАНИЯ СТОЛИЦ КАК ПЛАНЕТ
-- Меняет только проверку будущих ответов ИИ в функции карты. Не меняет
-- планеты, новости, флоты, управление, очередь, историю и счётчики.
-- Если задание сейчас выполняется или версия функции другая — отменяет всё.
-- Известные планеты не запрещаются только потому, что есть столица-тёзка;
-- Рессул-Нова — подтверждённое исключение. Нельзя гарантировать, что правило
-- распознает все города, не записанные в поле столицы.
begin;
lock table voc_private.galaxy_config,voc_private.galaxy_seen in share row exclusive mode;
do $check$
declare f text; old text:='          continue when voc_private.galaxy_pattern(v_forms) is null';
 new text:=E'          continue when voc_private.galaxy_block_city(v_name); /* GALAXY_BLOCK_CITY_V1 */\n          continue when voc_private.galaxy_pattern(v_forms) is null';
begin
 if exists(select 1 from voc_private.galaxy_seen where locked_until>now() or war_lock>now()) then
  raise exception 'GALAXY_CITY_BUSY: no changes made';
 end if;
 if to_regprocedure('public.voc_galaxy(text,jsonb)') is null or to_regprocedure('voc_private.galaxy_find(text)') is null then
  raise exception 'GALAXY_CITY_VERSION: no changes made';
 end if;
 select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) into f;
 if (length(f)-length(replace(f,old,'')))/length(old)<>1 or
    ((length(f)-length(replace(f,new,'')))/length(new))>1 or
    (position('GALAXY_BLOCK_CITY_V1' in f)>0 and position(new in f)=0) then
  raise exception 'GALAXY_CITY_VERSION: no changes made';
 end if;
 if to_regprocedure('voc_private.galaxy_block_city(text)') is not null and not exists(
  select 1 from pg_catalog.pg_proc where oid=to_regprocedure('voc_private.galaxy_block_city(text)')
   and position('GALAXY_BLOCK_CITY_HELPER_V1' in prosrc)>0
 ) then raise exception 'GALAXY_CITY_HELPER_VERSION: no changes made';end if;
end $check$;
-- Не создавать отдельный мир из известной столицы. Совпадение столицы само по
-- себе не доказывает, что одноимённой планеты не существует: уже известные
-- планеты этим правилом не запрещаем (кроме подтверждённой Рессул-Новы).
create or replace function voc_private.galaxy_block_city(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  /* GALAXY_BLOCK_CITY_HELPER_V1 */
  select case
    when regexp_replace(lower(coalesce(p_name,'')),'[^а-яёa-z0-9]','','g')='рессулнова' then true
    when voc_private.galaxy_find(p_name) is not null then false
    else exists(select 1 from voc_private.galaxy_planets p
      where btrim(p.capital)<>'' and regexp_replace(lower(p.capital),'[^а-яёa-z0-9]','','g') =
        regexp_replace(lower(coalesce(p_name,'')),'[^а-яёa-z0-9]','','g'))
      or exists(select 1 from voc_private.galaxy_profiles p
      where btrim(p.capital)<>'' and regexp_replace(lower(p.capital),'[^а-яёa-z0-9]','','g') =
        regexp_replace(lower(coalesce(p_name,'')),'[^а-яёa-z0-9]','','g'))
  end
$$;
revoke all on function voc_private.galaxy_block_city(text) from public,anon,authenticated;

do $patch$
declare f text; old text:='          continue when voc_private.galaxy_pattern(v_forms) is null';
 new text:=E'          continue when voc_private.galaxy_block_city(v_name); /* GALAXY_BLOCK_CITY_V1 */\n          continue when voc_private.galaxy_pattern(v_forms) is null';
begin
 select pg_get_functiondef('public.voc_galaxy(text,jsonb)'::regprocedure) into f;
 if position(new in f)=0 then execute replace(f,old,new);end if;
end $patch$;
commit;
select jsonb_build_object('result','galaxy-city-filter-ready',
 'city_is_blocked',voc_private.galaxy_block_city('Рессул-Нова')) as result;
