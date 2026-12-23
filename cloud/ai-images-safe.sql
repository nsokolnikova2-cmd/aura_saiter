-- Image catalogue: targeted update for existing Republic and CIS installations.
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
revoke all on function voc_private.ai_starwars_source_ok(text) from public,anon,authenticated;

create or replace function voc_private.shadow_pick_cover(p_text text) returns text
language plpgsql stable security definer set search_path='' as $$
declare v_url text; v_lib text;
begin
  -- Episode-gallery images are editorial-only even after approval into the AI
  -- library. The raw CDN URLs and locally mirrored copies must not accidentally
  -- become automatic covers through the CIS library either.
  v_lib:='select m.url,m.title,m.tags from voc_private.shadow_media m where m.url !~ ''^https://lumiere-a\.akamaihd\.net/v1/images/open-uri''';
  if to_regclass('voc_private.ai_media') is not null then
    v_lib:=v_lib||' and not exists(select 1 from voc_private.ai_media a where a.url=m.url and a.source ~ ''^https://www\.starwars\.com/series/clone-wars/'')';
    v_lib:=v_lib||' union all select url,title,tags from voc_private.ai_media where approved and source !~ ''^https://www\.starwars\.com/series/clone-wars/''';
  end if;
  execute format($q$
    select m.url from (%s) m
    where m.url ~ '^https://'
      -- No random unrelated image when the text and metadata have no meaningful word in common.
      and exists(select 1 from regexp_split_to_table(lower(m.tags||' '||m.title),'[^[:alnum:]]+') w
                 where char_length(w)>3 and position(w in lower($1))>0)
    order by (select count(*) from regexp_split_to_table(lower(m.tags||' '||m.title),'[^[:alnum:]]+') w
              where char_length(w)>3 and position(w in lower($1))>0) desc,
             (select count(*) from public.voc_shadow_posts s where s.image=m.url),
             random()
    limit 1$q$,v_lib) into v_url using coalesce(p_text,'');
  return coalesce(v_url,'');
exception when others then return '';
end $$;
revoke all on function voc_private.shadow_pick_cover(text) from public,anon,authenticated;
commit;
select 'image-catalogue-functions-ready' as result;
