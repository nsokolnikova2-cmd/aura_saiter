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
