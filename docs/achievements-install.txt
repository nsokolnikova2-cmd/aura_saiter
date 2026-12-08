-- Additive achievements migration. Requires installed roles AND characters.
-- Run this file only; do not reinstall earlier migrations. Safe to rerun.
begin;
do $$ begin
  if to_regprocedure('public.voc_access_me()') is null or to_regclass('voc_private.voc_characters') is null then
    raise exception 'Install roles and characters before achievements.sql';
  end if;
end $$;
create table if not exists voc_private.achievements (
  account_id uuid not null references public.voc_profiles(id) on delete cascade,
  badge_id text not null check(badge_id in ('citizen','dossier','three_faces','first_signal','correspondent','chronicler')),
  earned_at bigint not null default floor(extract(epoch from clock_timestamp())*1000),
  primary key(account_id,badge_id)
);
alter table voc_private.achievements enable row level security;
revoke all on voc_private.achievements from public,anon,authenticated;

create or replace function voc_private.achievement_progress(p_account uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'citizen',case when exists(select 1 from public.voc_profiles where id=p_account) then 1 else 0 end,
    'dossier',case when exists(select 1 from voc_private.voc_characters where account_id=p_account and length(trim(bio))>0 and length(trim(location))>0) then 1 else 0 end,
    'three_faces',(select count(*) from voc_private.voc_characters where account_id=p_account),
    'publications',(select count(*) from public.voc_room r cross join lateral jsonb_each(coalesce(r.state->'articles','{}')) a
      where r.id=1 and a.value->>'bylineMode'='named' and a.value->>'suggestionAuthorId'=p_account::text))
$$;
create or replace function voc_private.award_achievements(p_account uuid)
returns void language plpgsql set search_path='' as $$
declare progress jsonb; added integer;
begin
  if not exists(select 1 from public.voc_profiles where id=p_account) then return; end if;
  progress:=voc_private.achievement_progress(p_account);
  insert into voc_private.achievements(account_id,badge_id)
    select p_account,badge from (values
      ('citizen','citizen',1),('dossier','dossier',1),('three_faces','three_faces',3),
      ('first_signal','publications',1),('correspondent','publications',5),('chronicler','publications',10)
    ) as rules(badge,metric,goal) where (progress->>metric)::bigint>=goal
    on conflict(account_id,badge_id) do nothing;
  get diagnostics added=row_count;
  if added>0 then
    -- No editorial revision changes. Existing sync wakes readers without conflicts.
    update public.voc_room set revision=revision+1,profiles_revision=profiles_revision+1 where id=1;
  end if;
end $$;
revoke all on function voc_private.achievement_progress(uuid),voc_private.award_achievements(uuid) from public,anon,authenticated;

create or replace function voc_private.achievements_profile_changed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='voc_characters' then perform voc_private.award_achievements(new.account_id);
  else perform voc_private.award_achievements(new.id); end if;
  return new;
end $$;
create or replace function voc_private.achievements_articles_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare player record;
begin
  -- Only public, named bylines count. No private submissions or editorial bylines
  -- are queried or exposed. Browser-supplied counters can never award a badge.
  for player in select distinct p.id from public.voc_profiles p join
    jsonb_each(coalesce(new.state->'articles','{}')) a on a.value->>'suggestionAuthorId'=p.id::text
    where a.value->>'bylineMode'='named'
  loop perform voc_private.award_achievements(player.id); end loop;
  return new;
end $$;
revoke all on function voc_private.achievements_profile_changed(),voc_private.achievements_articles_changed() from public,anon,authenticated;
drop trigger if exists voc_achievements_account on public.voc_profiles;
create trigger voc_achievements_account after insert on public.voc_profiles
for each row execute function voc_private.achievements_profile_changed();
drop trigger if exists voc_achievements_character on voc_private.voc_characters;
create trigger voc_achievements_character after insert or update of bio,location on voc_private.voc_characters
for each row execute function voc_private.achievements_profile_changed();
drop trigger if exists voc_achievements_articles on public.voc_room;
create trigger voc_achievements_articles after update of state on public.voc_room
for each row when (old.state->'articles' is distinct from new.state->'articles')
execute function voc_private.achievements_articles_changed();

create or replace function public.voc_achievements(p_profile uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare player uuid; result jsonb; target uuid:=coalesce(p_profile,auth.uid());
begin
  if target is null then raise exception 'LOGIN_REQUIRED'; end if;
  select account_id into player from voc_private.voc_characters where id=target;
  if player is null then select id into player from public.voc_profiles where id=target; end if;
  if player is null then return jsonb_build_object('earned','[]'::jsonb); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',badge_id,'earnedAt',earned_at) order by earned_at,badge_id),'[]') into result
    from voc_private.achievements where account_id=player;
  -- Only the player's own authorized request receives progress. Public callers
  -- never receive account_id, other characters, email or private activity counts.
  return jsonb_build_object('earned',result)||case when player=auth.uid()
    then jsonb_build_object('progress',voc_private.achievement_progress(player)) else '{}'::jsonb end;
end $$;
revoke all on function public.voc_achievements(uuid) from public,anon,authenticated;
grant execute on function public.voc_achievements(uuid) to anon,authenticated;
-- Existing profiles/publications count on installation. earned_at is the award
-- date, not an invented historical publication date; repeated install preserves it.
do $$ declare player record; begin
  for player in select id from public.voc_profiles loop perform voc_private.award_achievements(player.id); end loop;
end $$;
commit;
