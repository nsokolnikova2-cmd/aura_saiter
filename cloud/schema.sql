-- Run once in Supabase SQL Editor. No secrets belong in this file.
begin;
create table if not exists public.voc_room (
  id integer primary key check (id = 1),
  state jsonb,
  state_revision bigint not null default 0,
  revision bigint not null default 0,
  chat jsonb not null default '[]',
  discussions jsonb not null default '[]',
  deleted_chat jsonb not null default '{}',
  deleted_disc jsonb not null default '{}',
  votes jsonb not null default '{}'
);
insert into public.voc_room(id) values (1) on conflict do nothing;
create table if not exists public.voc_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (char_length(username) between 2 and 24),
  role text not null default 'Гражданин',
  is_admin boolean not null default false
);
create unique index if not exists voc_username_unique on public.voc_profiles(lower(username));
create table if not exists public.voc_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  msg_id text not null check (char_length(msg_id) <= 128),
  created_at timestamptz not null default now(),
  primary key (user_id, msg_id)
);
alter table public.voc_room enable row level security;
alter table public.voc_profiles enable row level security;
alter table public.voc_receipts enable row level security;
-- All table access is denied. Only the explicitly granted functions below are exposed.
revoke all on public.voc_room, public.voc_profiles, public.voc_receipts from anon, authenticated;

create or replace function public.voc_me(p_username text default null, p_role text default 'Гражданин')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); p public.voc_profiles;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  select * into p from public.voc_profiles where id = u;
  if not found then
    insert into public.voc_profiles(id, username, role)
      values (u, trim(p_username), case when p_role in ('Гражданин','ВАР','Гвардия','Сенат','Голонет') then p_role else 'Гражданин' end)
      returning * into p;
  end if;
  return jsonb_build_object('key', p.id, 'username', p.username, 'role', p.role, 'isAdmin', p.is_admin);
end $$;

create or replace function public.voc_snapshot(p_since bigint default -1)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when revision = p_since then jsonb_build_object('unchanged',true,'cloudRevision',revision)
  else jsonb_build_object('type','init','state',state,'cloudRevision',revision,
    'stateRevision',state_revision,'chat',chat,'discussions',discussions,
    'deletedChatIds',deleted_chat,'deletedDiscIds',deleted_disc,'votes',votes) end
  from public.voc_room where id = 1
$$;

create or replace function public.voc_apply(p_event jsonb, p_expected bigint default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid(); p public.voc_profiles; r public.voc_room;
  t text := p_event->>'type'; mid text := p_event->>'msgId';
  item jsonb; items jsonb; target text; owner_id text; stamp bigint;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  select * into p from public.voc_profiles where id = u;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  if mid is null or length(mid) not between 1 and 128 then raise exception 'INVALID_ID'; end if;
  if octet_length(p_event::text) > 2500000 then raise exception 'PACKET_TOO_LARGE'; end if;
  -- Single transaction and single room lock: commits cannot split into different client histories.
  select * into r from public.voc_room where id = 1 for update;
  if exists(select 1 from public.voc_receipts where user_id=u and msg_id=mid) then
    return jsonb_build_object('ok',true,'msgId',mid,'stateRevision',r.state_revision);
  end if;
  if coalesce(r.state->'bannedUsers', '{}'::jsonb) ? ('acc:' || u::text) and not p.is_admin then
    raise exception 'BANNED';
  end if;
  stamp := floor(extract(epoch from clock_timestamp()) * 1000);
  if t in ('state_commit','state_live') then
    if not p.is_admin then raise exception 'ADMIN_REQUIRED'; end if;
    if p_expected <> r.state_revision then raise exception 'STATE_CONFLICT'; end if;
    item := p_event->'state';
    if jsonb_typeof(item->'articles') is distinct from 'object' or jsonb_typeof(item->'postOrder') is distinct from 'array'
      or coalesce((item->>'version')::integer,0) < 4 then raise exception 'INVALID_STATE'; end if;
    -- The old PIN is NOT an authorization mechanism and must not be exposed.
    r.state := (item - 'pinHash') || jsonb_build_object('updatedAt',stamp,'allowGuestEdit',false);
    r.state_revision := r.state_revision + 1;
  elsif t in ('chat_msg','disc_msg') then
    item := case when t='chat_msg' then p_event->'message' else p_event->'comment' end;
    if length(coalesce(item->>'id','')) not between 1 and 128
      or length(trim(coalesce(item->>'text',''))) not between 1 and 800 then raise exception 'INVALID_MESSAGE'; end if;
    if t='disc_msg' and not exists(select 1 from jsonb_array_elements(coalesce(r.state->'discussionTopics','[]')) x where x->>'id'=item->>'topicId')
      then raise exception 'TOPIC_NOT_FOUND'; end if;
    -- Never trust author/role/time/owner fields supplied by the browser.
    item := jsonb_build_object('id',item->>'id','text',item->>'text','topicId',item->>'topicId',
      'senderId',u,'accountKey',u,'author',p.username,'role',p.role,'isEditor',p.is_admin,'ts',stamp);
    if t='chat_msg' and not (r.deleted_chat ? (item->>'id')) then
      if exists(select 1 from jsonb_array_elements(r.chat) x where x->>'id'=item->>'id') then raise exception 'MESSAGE_EXISTS'; end if;
      select coalesce(jsonb_agg(x order by (x->>'ts')::bigint),'[]') into r.chat from
        (select x from jsonb_array_elements(r.chat || jsonb_build_array(item)) x order by (x->>'ts')::bigint desc limit 120) q;
    elsif t='disc_msg' and not (r.deleted_disc ? (item->>'id')) then
      if exists(select 1 from jsonb_array_elements(r.discussions) x where x->>'id'=item->>'id') then raise exception 'MESSAGE_EXISTS'; end if;
      select coalesce(jsonb_agg(x order by (x->>'ts')::bigint),'[]') into r.discussions from
        (select x from jsonb_array_elements(r.discussions || jsonb_build_array(item)) x order by (x->>'ts')::bigint desc limit 160) q;
    end if;
  elsif t in ('chat_delete','disc_delete') then
    target := p_event->>'id';
    items := case when t='chat_delete' then r.chat else r.discussions end;
    select x->>'accountKey' into owner_id from jsonb_array_elements(items) x where x->>'id'=target;
    if not p.is_admin and owner_id is distinct from u::text then raise exception 'FORBIDDEN'; end if;
    select coalesce(jsonb_agg(x),'[]') into items from jsonb_array_elements(items) x where x->>'id'<>target;
    if t='chat_delete' then r.chat:=items; r.deleted_chat:=r.deleted_chat || jsonb_build_object(target,stamp);
    else r.discussions:=items; r.deleted_disc:=r.deleted_disc || jsonb_build_object(target,stamp); end if;
  elsif t='vote' then
    target := p_event->>'pollId';
    if target is null or length(target)>128 then raise exception 'INVALID_POLL'; end if;
    item := coalesce(r.votes->target,'{}') - u::text;
    if p_event->>'choice' in ('left','right') then item:=item || jsonb_build_object(u::text,p_event->>'choice'); end if;
    r.votes := r.votes || jsonb_build_object(target,item);
  elsif t='votes_reset' then
    if not p.is_admin then raise exception 'ADMIN_REQUIRED'; end if;
    r.votes := r.votes - (p_event->>'pollId');
  else raise exception 'UNSUPPORTED_EVENT';
  end if;
  update public.voc_room set state=r.state, state_revision=r.state_revision, revision=revision+1,
    chat=r.chat, discussions=r.discussions, deleted_chat=r.deleted_chat, deleted_disc=r.deleted_disc, votes=r.votes where id=1;
  insert into public.voc_receipts(user_id,msg_id) values(u,mid);
  return jsonb_build_object('ok',true,'msgId',mid,'stateRevision',r.state_revision);
end $$;
revoke all on function public.voc_me(text,text), public.voc_snapshot(bigint), public.voc_apply(jsonb,bigint) from public;
grant execute on function public.voc_snapshot(bigint) to anon, authenticated;
grant execute on function public.voc_me(text,text), public.voc_apply(jsonb,bigint) to authenticated;
commit;

-- Personal profile support (keep in sync with profiles.sql).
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
