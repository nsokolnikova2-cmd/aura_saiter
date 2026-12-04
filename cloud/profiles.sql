-- Personal profiles migration. Run in Supabase SQL Editor; no keys or Storage bucket needed.
begin;
create or replace function public.voc_avatar_valid(value text)
returns boolean language plpgsql immutable set search_path='' as $$
declare bytes bytea;
begin
  if value = '' then return true; end if;
  if value is null or octet_length(value)>65536 or value !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then return false; end if;
  bytes:=decode(substr(value,24),'base64');
  return octet_length(bytes)>=4 and get_byte(bytes,0)=255 and get_byte(bytes,1)=216 and get_byte(bytes,2)=255;
exception when others then return false;
end $$;
revoke all on function public.voc_avatar_valid(text) from public, anon, authenticated;

alter table public.voc_profiles add column if not exists bio text not null default '' check(char_length(bio)<=500);
alter table public.voc_profiles add column if not exists location text not null default '' check(char_length(location)<=80);
alter table public.voc_profiles add column if not exists avatar_data text not null default '' check(public.voc_avatar_valid(avatar_data));
alter table public.voc_profiles add column if not exists updated_at bigint not null default floor(extract(epoch from clock_timestamp())*1000);
alter table public.voc_room add column if not exists profiles_revision bigint not null default 0;

create or replace function public.voc_me(p_username text default null, p_role text default 'Гражданин')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); p public.voc_profiles;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  select * into p from public.voc_profiles where id=u;
  if not found then
    insert into public.voc_profiles(id,username,role) values(u,trim(p_username),
      case when p_role in ('Гражданин','ВАР','Гвардия','Сенат','Голонет') then p_role else 'Гражданин' end) returning * into p;
  end if;
  return jsonb_build_object('key',p.id,'username',p.username,'role',p.role,'isAdmin',p.is_admin,
    'bio',p.bio,'location',p.location,'avatarData',p.avatar_data,'updatedAt',p.updated_at);
end $$;

-- Remove the old overload; four-argument clients still work via defaults.
drop function if exists public.voc_profile_update(text,text,text,text);
create or replace function public.voc_profile_update(p_username text,p_bio text default '',p_location text default '',p_avatar_data text default '',p_role text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); p public.voc_profiles; clean_name text:=trim(p_username);
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  if clean_name is null or char_length(clean_name) not between 2 and 24
    or clean_name ~ '[[:cntrl:]]' then raise exception 'INVALID_USERNAME'; end if;
  if p_bio is null or char_length(p_bio)>500 then raise exception 'INVALID_BIO'; end if;
  if p_location is null or char_length(p_location)>80 then raise exception 'INVALID_LOCATION'; end if;
  if not public.voc_avatar_valid(p_avatar_data) then raise exception 'INVALID_AVATAR'; end if;
  if p_role is not null and (char_length(trim(p_role)) not between 1 and 80 or p_role ~ '[[:cntrl:]]') then raise exception 'INVALID_STATUS'; end if;
  -- Ownership derives ONLY from the authenticated UUID. Neither target UUID nor
  -- is_admin is never an input. role is a public label, NOT authorization.
  update public.voc_profiles set username=clean_name,role=coalesce(trim(p_role),role),bio=trim(p_bio),location=trim(p_location),avatar_data=p_avatar_data,
    updated_at=greatest(updated_at+1,floor(extract(epoch from clock_timestamp())*1000)) where id=u returning * into p;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  -- Wake other readers without touching editorial state or its conflict revision.
  update public.voc_room set revision=revision+1,profiles_revision=profiles_revision+1 where id=1;
  return jsonb_build_object('key',p.id,'username',p.username,'role',p.role,'isAdmin',p.is_admin,
    'bio',p.bio,'location',p.location,'avatarData',p.avatar_data,'updatedAt',p.updated_at);
end $$;

create or replace function public.voc_public_profiles(p_ids uuid[],p_known jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if p_ids is null or cardinality(p_ids)>50 or jsonb_typeof(p_known) is distinct from 'object' then raise exception 'INVALID_PROFILE_REQUEST'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('key',p.id,'username',p.username,'role',p.role,
    'bio',p.bio,'location',p.location,'avatarData',p.avatar_data,'updatedAt',p.updated_at) order by p.username),'[]'::jsonb)
    into result from public.voc_profiles p where p.id=any(p_ids) and
      coalesce(p_known->>p.id::text,'') is distinct from p.updated_at::text;
  -- No email, Auth metadata, sessions or credentials are joined or returned.
  return result;
end $$;

create or replace function public.voc_snapshot(p_since bigint default -1)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when revision=p_since then jsonb_build_object('unchanged',true,'cloudRevision',revision)
  else jsonb_build_object('type','init','state',state,'cloudRevision',revision,'stateRevision',state_revision,
    'profilesRevision',profiles_revision,'chat',chat,'discussions',discussions,
    'deletedChatIds',deleted_chat,'deletedDiscIds',deleted_disc,'votes',votes) end
  from public.voc_room where id=1
$$;
revoke all on function public.voc_me(text,text), public.voc_profile_update(text,text,text,text,text),
  public.voc_public_profiles(uuid[],jsonb), public.voc_snapshot(bigint) from public, anon, authenticated;
grant execute on function public.voc_me(text,text),public.voc_profile_update(text,text,text,text,text) to authenticated;
grant execute on function public.voc_public_profiles(uuid[],jsonb),public.voc_snapshot(bigint) to anon,authenticated;
commit;
