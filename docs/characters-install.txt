-- Install AFTER schema.sql, profiles.sql and roles.sql. Additive, repeatable.
-- One authenticated player, at most THREE characters INCLUDING the original.
-- No accounts, messages, votes or editorial data are deleted.
begin;
do $$ begin
  if to_regprocedure('public.voc_access_me()') is null then
    raise exception 'Install cloud/roles.sql before characters.sql';
  end if;
end $$;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;
create table if not exists voc_private.voc_characters (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voc_profiles(id) on delete cascade,
  username text not null check(char_length(username) between 2 and 24 and username !~ '[[:cntrl:]]'),
  role text not null default 'Гражданин' check(char_length(role) between 1 and 80 and role !~ '[[:cntrl:]]'),
  bio text not null default '' check(char_length(bio)<=500),
  location text not null default '' check(char_length(location)<=80),
  avatar_data text not null default '' check(public.voc_avatar_valid(avatar_data)),
  updated_at bigint not null default floor(extract(epoch from clock_timestamp())*1000),
  created_at timestamptz not null default now()
);
create unique index if not exists voc_character_username_unique on voc_private.voc_characters(lower(username));
create index if not exists voc_character_account on voc_private.voc_characters(account_id);
alter table voc_private.voc_characters enable row level security;
revoke all on voc_private.voc_characters from public,anon,authenticated;
-- The original public profile ID is retained. It counts as character number one.
insert into voc_private.voc_characters(id,account_id,username,role,bio,location,avatar_data,updated_at)
  select id,id,username,role,bio,location,avatar_data,updated_at from public.voc_profiles
  on conflict(id) do nothing;

create or replace function voc_private.character_json(c voc_private.voc_characters,p public.voc_profiles)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('key',c.id,'username',c.username,'role',c.role,'bio',c.bio,
    'location',c.location,'avatarData',c.avatar_data,'updatedAt',greatest(c.updated_at,p.updated_at),'accessRole',p.access_role)
$$;
revoke all on function voc_private.character_json(voc_private.voc_characters,public.voc_profiles) from public,anon,authenticated;

-- Keep existing registration and account privileges. New legacy registrations
-- reserve their original name in the same transaction as profile creation.
do $$ begin
  if to_regprocedure('public.voc_me_account(text,text)') is null then
    alter function public.voc_me(text,text) rename to voc_me_account;
  end if;
  if to_regprocedure('public.voc_apply_account(jsonb,bigint)') is null then
    alter function public.voc_apply(jsonb,bigint) rename to voc_apply_account;
  end if;
end $$;
revoke all on function public.voc_me_account(text,text),public.voc_apply_account(jsonb,bigint) from public,anon,authenticated;
create or replace function public.voc_me(p_username text default null,p_role text default 'Гражданин')
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  result:=public.voc_me_account(p_username,p_role);
  insert into voc_private.voc_characters(id,account_id,username,role,bio,location,avatar_data,updated_at)
    select id,id,username,role,bio,location,avatar_data,updated_at from public.voc_profiles where id=auth.uid()
    on conflict(id) do nothing;
  return result;
end $$;

create or replace function public.voc_characters(p_action text default 'list',p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); p public.voc_profiles; result jsonb; new_id uuid; name text;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  -- Same room->account lock order as role management. Serializes concurrent creates.
  perform 1 from public.voc_room where id=1 for update;
  select * into p from public.voc_profiles where id=u for update;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>2048 then raise exception 'INVALID_CHARACTER'; end if;
  if p_action='create' then
    if coalesce((select state->'bannedUsers' from public.voc_room where id=1),'{}') ? ('acc:'||u::text) and not p.is_admin then raise exception 'BANNED'; end if;
    if (select count(*) from voc_private.voc_characters where account_id=u)>=3 then raise exception 'CHARACTER_LIMIT'; end if;
    name:=trim(p_data->>'username');
    if name is null or char_length(name) not between 2 and 24 or name ~ '[[:cntrl:]]' then raise exception 'INVALID_USERNAME'; end if;
    insert into voc_private.voc_characters(account_id,username) values(u,name) returning id into new_id;
    update public.voc_room set revision=revision+1,profiles_revision=profiles_revision+1 where id=1;
  elsif p_action is distinct from 'list' then raise exception 'INVALID_CHARACTER_ACTION'; end if;
  select coalesce(jsonb_agg(voc_private.character_json(c,p) order by (c.id=u) desc,c.created_at,c.id),'[]')
    into result from voc_private.voc_characters c where account_id=u;
  return jsonb_build_object('characters',result,'limit',3,'createdId',new_id);
end $$;

create or replace function public.voc_character_update(p_id uuid,p_username text,p_bio text default '',p_location text default '',p_avatar_data text default '',p_role text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); p public.voc_profiles; c voc_private.voc_characters; name text:=trim(p_username);
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  perform 1 from public.voc_room where id=1 for update;
  select * into p from public.voc_profiles where id=u for update;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  if coalesce((select state->'bannedUsers' from public.voc_room where id=1),'{}') ? ('acc:'||u::text) and not p.is_admin then raise exception 'BANNED'; end if;
  select * into c from voc_private.voc_characters where id=p_id and account_id=u;
  if not found then raise exception 'CHARACTER_NOT_FOUND'; end if;
  if name is null or char_length(name) not between 2 and 24 or name ~ '[[:cntrl:]]' then raise exception 'INVALID_USERNAME'; end if;
  if p_bio is null or char_length(p_bio)>500 then raise exception 'INVALID_BIO'; end if;
  if p_location is null or char_length(p_location)>80 then raise exception 'INVALID_LOCATION'; end if;
  if not public.voc_avatar_valid(p_avatar_data) then raise exception 'INVALID_AVATAR'; end if;
  if p_role is not null and (char_length(trim(p_role)) not between 1 and 80 or p_role ~ '[[:cntrl:]]') then raise exception 'INVALID_STATUS'; end if;
  update voc_private.voc_characters set username=name,role=coalesce(trim(p_role),role),bio=trim(p_bio),location=trim(p_location),avatar_data=p_avatar_data,
    updated_at=greatest(updated_at+1,p.updated_at+1,floor(extract(epoch from clock_timestamp())*1000)) where id=c.id returning * into c;
  -- Existing account-oriented editorial APIs continue to use the original profile.
  if c.id=u then
    update public.voc_profiles set username=c.username,role=c.role,bio=c.bio,location=c.location,avatar_data=c.avatar_data,updated_at=c.updated_at where id=u returning * into p;
  end if;
  update public.voc_room set revision=revision+1,profiles_revision=profiles_revision+1 where id=1;
  return voc_private.character_json(c,p)||jsonb_build_object('key',u,'characterId',c.id,'isAdmin',p.is_admin);
end $$;
-- Older tabs always edit the original profile, never an unrequested alternate.
create or replace function public.voc_profile_update(p_username text,p_bio text default '',p_location text default '',p_avatar_data text default '',p_role text default null)
returns jsonb language sql security definer set search_path='' as $$
  select public.voc_character_update(auth.uid(),p_username,p_bio,p_location,p_avatar_data,p_role)
$$;

create or replace function public.voc_public_profiles(p_ids uuid[],p_known jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if p_ids is null or cardinality(p_ids)>50 or jsonb_typeof(p_known) is distinct from 'object' then raise exception 'INVALID_PROFILE_REQUEST'; end if;
  select coalesce(jsonb_agg(voc_private.character_json(c,p) order by c.username),'[]') into result
    from voc_private.voc_characters c join public.voc_profiles p on p.id=c.account_id
    where c.id=any(p_ids) and coalesce(p_known->>c.id::text,'') is distinct from greatest(c.updated_at,p.updated_at)::text;
  -- No account_id, character directory, email or Auth metadata in this public API.
  return result;
end $$;

create or replace function public.voc_apply(p_event jsonb,p_expected bigint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); c voc_private.voc_characters; result jsonb; target text; duplicate boolean;
  t text:=p_event->>'type'; selected uuid;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  if t not in ('chat_msg','disc_msg') then return public.voc_apply_account(p_event,p_expected); end if;
  perform 1 from public.voc_room where id=1 for update;
  -- ACK replay must never reattribute a delivered message, even after a switch.
  select exists(select 1 from public.voc_receipts where user_id=u and msg_id=p_event->>'msgId') into duplicate;
  if duplicate then return public.voc_apply_account(p_event,p_expected); end if;
  selected:=coalesce(nullif(p_event->>'characterId','')::uuid,u);
  select * into c from voc_private.voc_characters where id=selected and account_id=u;
  if not found then raise exception 'CHARACTER_NOT_FOUND'; end if;
  -- Original routine retains ALL authorization, bans, bounds, dedup and receipts.
  result:=public.voc_apply_account(p_event,p_expected);
  target:=case when t='chat_msg' then p_event->'message'->>'id' else p_event->'comment'->>'id' end;
  if t='chat_msg' then
    update public.voc_room set chat=(select coalesce(jsonb_agg(case when x->>'id'=target then
      x||jsonb_build_object('characterId',c.id,'author',c.username,'role',c.role) else x end order by n),'[]')
      from jsonb_array_elements(chat) with ordinality as q(x,n)) where id=1;
  else
    update public.voc_room set discussions=(select coalesce(jsonb_agg(case when x->>'id'=target then
      x||jsonb_build_object('characterId',c.id,'author',c.username,'role',c.role) else x end order by n),'[]')
      from jsonb_array_elements(discussions) with ordinality as q(x,n)) where id=1;
  end if;
  -- accountKey/senderId remain the authenticated PLAYER for bans/own deletes/votes.
  return result;
end $$;
revoke all on function public.voc_me(text,text),public.voc_characters(text,jsonb),public.voc_character_update(uuid,text,text,text,text,text),public.voc_profile_update(text,text,text,text,text),public.voc_apply(jsonb,bigint),public.voc_public_profiles(uuid[],jsonb) from public,anon,authenticated;
grant execute on function public.voc_me(text,text),public.voc_characters(text,jsonb),public.voc_character_update(uuid,text,text,text,text,text),public.voc_profile_update(text,text,text,text,text),public.voc_apply(jsonb,bigint) to authenticated;
grant execute on function public.voc_public_profiles(uuid[],jsonb) to anon,authenticated;
update public.voc_room set revision=revision+1,profiles_revision=profiles_revision+1 where id=1;
commit;
