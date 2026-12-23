-- Variety-only upgrade for installed Databank mode; safe while queue runs.
-- Adds sources/read-only usage, never resets images, texts, budget, approvals or cron.
begin;
do $guard$
begin
 if not exists(select 1 from voc_private.ai_config where id=1 and image_provider='databank' and image_delivery='storage') then
  raise exception 'Install Databank + Storage upgrades first.';
 end if;
end $guard$;

create or replace function voc_private.ai_starwars_source_ok(p_source text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select case image_provider
  when 'databank' then p_source=any(array[
   'https://www.starwars.com/databank/coruscant',
   'https://www.starwars.com/databank/naboo',
   'https://www.starwars.com/databank/tatooine',
   'https://www.starwars.com/databank/chandrila',
   'https://www.starwars.com/databank/corellia',
   'https://www.starwars.com/databank/cloud-city',
   'https://www.starwars.com/databank/coruscant-air-taxi',
   'https://www.starwars.com/databank/galaxies-opera-house',
   'https://www.starwars.com/databank/mos-espa-grand-arena',
   'https://www.starwars.com/databank/astromech-droid',
   'https://www.starwars.com/databank/the-lars-homestead',
   'https://www.starwars.com/databank/mos-eisley-spaceport',
   'https://www.starwars.com/databank/kashyyyk',
   'https://www.starwars.com/databank/coruscant-senate-building',
   'https://www.starwars.com/databank/jedi-temple',
   'https://www.starwars.com/databank/mos-espa',
   'https://www.starwars.com/databank/medical-droid',
   'https://www.starwars.com/databank/lars-moisture-farm',
   'https://www.starwars.com/databank/alderaan',
   'https://www.starwars.com/databank/hoth',
   'https://www.starwars.com/databank/ryloth',
   'https://www.starwars.com/databank/lothal',
   'https://www.starwars.com/databank/dagobah',
   'https://www.starwars.com/databank/malastare',
   'https://www.starwars.com/series/clone-wars/evil-plans-episode-gallery',
   'https://www.starwars.com/series/clone-wars/heroes-on-both-sides-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/evil-plans-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/the-mandalore-plot-episode-gallery',
   'https://www.starwars.com/series/clone-wars/sphere-of-influence-episode-gallery',
   'https://www.starwars.com/series/clone-wars/heroes-on-both-sides-episode-gallery',
   'https://www.starwars.com/series/clone-wars/bounty-hunters-episode-gallery',
   'https://www.starwars.com/series/clone-wars/innocents-of-ryloth-episode-gallery',
   'https://www.starwars.com/series/clone-wars/bombad-jedi-episode-gallery',
   'https://www.starwars.com/series/clone-wars/bounty-hunters-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/the-mandalore-plot-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/assassin-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/senate-murders-episode-gallery',
   'https://www.starwars.com/series/clone-wars/corruption-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/jedi-crash-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/blue-shadow-virus-episode-gallery',
   'https://www.starwars.com/series/clone-wars/corruption-episode-gallery',
   'https://www.starwars.com/series/clone-wars/the-academy-episode-gallery',
   'https://www.starwars.com/series/clone-wars/trespass-episode-gallery',
   'https://www.starwars.com/series/clone-wars/pursuit-of-peace-episode-gallery',
   'https://www.starwars.com/series/clone-wars/senate-spy-episode-gallery',
   'https://www.starwars.com/series/clone-wars/senate-spy-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/water-war-episode-gallery',
   'https://www.starwars.com/series/clone-wars/liberty-on-ryloth-episode-gallery',
   'https://www.starwars.com/series/clone-wars/water-war-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/landing-at-point-rain-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/supply-lines-episode-gallery',
   'https://www.starwars.com/series/clone-wars/duchess-of-mandalore-episode-gallery',
   'https://www.starwars.com/series/clone-wars/supply-lines-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/liberty-on-ryloth-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/blue-shadow-virus-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/bombad-jedi-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/defenders-of-peace-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/children-of-the-force-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/hostage-crisis-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/innocents-of-ryloth-concept-art-gallery'
  ])
  when 'wookieepedia' then p_source ~ '^https://starwars\.fandom\.com/wiki/File(:|%3[Aa])'
  else false end from voc_private.ai_config where id=1),false)
$$;

-- Read-only cover usage; never sent to the text model or exposed to browsers.
create or replace function public.voc_ai_cover_usage(p_action text,p_data jsonb default '{}') returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('urls',coalesce((
  select jsonb_agg(url order by sort_group,sort_at desc) from (
   (select 0 as sort_group,extract(epoch from i.target_date::timestamp) as sort_at,m.url
    from voc_private.ai_items i join voc_private.ai_media m on m.id::text=i.body->>'imageId'
    where i.kind='rp' and i.status in ('draft','approved') and m.approved
     and i.id::text is distinct from p_data->>'id'
     and i.target_date between (select (now() at time zone timezone)::date from voc_private.ai_config where id=1)
      and (select (now() at time zone timezone)::date+13 from voc_private.ai_config where id=1)
    order by i.target_date limit 20)
   union all
   (select 1 as sort_group,case when a.value->>'createdAt' ~ '^[0-9]{1,16}$' then (a.value->>'createdAt')::numeric else 0 end as sort_at,a.value->>'bannerImage' as url
    from public.voc_room r,jsonb_each(coalesce(r.state->'articles','{}')) a
    where r.id=1 and nullif(a.value->>'bannerImage','') is not null
    order by sort_at desc limit 40)
  ) recent
 ),'[]'::jsonb))
$$;
revoke all on function public.voc_ai_cover_usage(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_cover_usage(text,jsonb) to service_role;


revoke all on function voc_private.ai_starwars_source_ok(text) from public,anon,authenticated;
commit;
select image_provider,image_delivery,'variety-ready' as cover_update from voc_private.ai_config where id=1;
