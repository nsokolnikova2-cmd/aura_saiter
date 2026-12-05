-- Access roles. Run AFTER schema.sql/profiles.sql in Supabase SQL Editor.
-- Owner confirmed by the site owner: Dofri Sanders. Requires this EXISTING
-- profile to already have is_admin=true. Never bootstrap from an unprivileged name.
begin;
alter table public.voc_profiles add column if not exists access_role text not null default 'member'
  check(access_role in ('owner','deputy','editor','moderator','member'));
alter table public.voc_room add column if not exists access_revision bigint not null default 0;
create table if not exists public.voc_access_config (
  id integer primary key check(id=1),
  owner_id uuid not null unique references public.voc_profiles(id) on delete restrict
);
create table if not exists public.voc_access_audit (
  id uuid primary key default gen_random_uuid(),actor_id uuid not null,target_id uuid not null,
  old_role text not null,new_role text not null,created_at timestamptz not null default now()
);
alter table public.voc_access_config enable row level security;
alter table public.voc_access_audit enable row level security;
revoke all on public.voc_access_config,public.voc_access_audit from public,anon,authenticated;
do $$
declare owner_uuid uuid;
begin
  if not exists(select 1 from public.voc_access_config where id=1) then
    select id into owner_uuid from public.voc_profiles where lower(username)=lower('Dofri Sanders') and is_admin;
    if owner_uuid is null then raise exception 'OWNER_NOT_FOUND: Dofri Sanders must be an existing administrator. No changes applied.'; end if;
    update public.voc_profiles set access_role='editor' where is_admin;
    insert into public.voc_access_config values(1,owner_uuid);
  end if;
  select owner_id into owner_uuid from public.voc_access_config where id=1;
  update public.voc_profiles set access_role='owner' where id=owner_uuid;
  -- Legacy compatibility flag never gives editors moderation/settings rights.
  update public.voc_profiles set is_admin=(access_role in ('owner','deputy'));
end $$;
create unique index if not exists voc_one_owner on public.voc_profiles(access_role) where access_role='owner';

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
  return jsonb_build_object('key',p.id,'username',p.username,'role',p.role,'isAdmin',p.is_admin,'accessRole',p.access_role,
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
  return jsonb_build_object('key',p.id,'username',p.username,'role',p.role,'isAdmin',p.is_admin,'accessRole',p.access_role,
    'bio',p.bio,'location',p.location,'avatarData',p.avatar_data,'updatedAt',p.updated_at);
end $$;


create or replace function public.voc_access_me()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.voc_profiles;
begin
  if auth.uid() is null then raise exception 'LOGIN_REQUIRED'; end if;
  select * into p from public.voc_profiles where id=auth.uid();
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  return jsonb_build_object('accessRole',p.access_role,'isAdmin',p.access_role in ('owner','deputy'),
    'accessRevision',(select access_revision from public.voc_room where id=1));
end $$;

create or replace function public.voc_staff_members(p_search text default '',p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not exists(select 1 from public.voc_profiles where id=auth.uid() and access_role in ('owner','deputy','moderator')) then raise exception 'ROLE_MANAGER_REQUIRED'; end if;
  if p_search is null or char_length(p_search)>80 or p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'INVALID_MEMBER_REQUEST'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('key',id,'username',username,'accessRole',access_role,
      'banned',coalesce((select state->'bannedUsers' from public.voc_room where id=1),'{}') ? ('acc:'||id::text)) order by lower(username),id),'[]') into result
    from (select id,username,access_role from public.voc_profiles
      where strpos(lower(username),lower(trim(p_search)))>0 order by lower(username),id limit 21 offset p_offset) q;
  return result;
end $$;

create or replace function public.voc_set_access(p_target uuid,p_role text,p_expected text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.voc_profiles; target public.voc_profiles;
begin
  -- Same lock order as publication/moderation. Re-read actor AFTER locking:
  -- another manager cannot revoke rights while a stale grant is being applied.
  perform 1 from public.voc_room where id=1 for update;
  select * into actor from public.voc_profiles where id=auth.uid();
  if not found or actor.access_role not in ('owner','deputy') then raise exception 'ROLE_MANAGER_REQUIRED'; end if;
  select * into target from public.voc_profiles where id=p_target for update;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  if p_role is null or p_role not in ('member','moderator','editor','deputy') then raise exception 'INVALID_ACCESS_ROLE'; end if;
  if target.id=actor.id or target.access_role='owner' or target.id=(select owner_id from public.voc_access_config where id=1) then raise exception 'OWNER_PROTECTED'; end if;
  if actor.access_role='deputy' and (target.access_role='deputy' or p_role='deputy') then raise exception 'OWNER_REQUIRED'; end if;
  if p_expected is distinct from target.access_role then raise exception 'ROLE_CONFLICT'; end if;
  if p_role=target.access_role then return jsonb_build_object('ok',true); end if;
  insert into public.voc_access_audit(actor_id,target_id,old_role,new_role) values(actor.id,target.id,target.access_role,p_role);
  update public.voc_profiles set access_role=p_role,is_admin=p_role='deputy',
    updated_at=greatest(updated_at+1,floor(extract(epoch from clock_timestamp())*1000)) where id=target.id;
  update public.voc_room set revision=revision+1,access_revision=access_revision+1,profiles_revision=profiles_revision+1 where id=1;
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.voc_moderate(p_target uuid,p_banned boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.voc_profiles; target public.voc_profiles; bans jsonb;
begin
  select coalesce(state->'bannedUsers','{}') into bans from public.voc_room where id=1 for update;
  select * into actor from public.voc_profiles where id=auth.uid();
  if not found or actor.access_role not in ('owner','deputy','moderator') then raise exception 'MODERATOR_REQUIRED'; end if;
  select * into target from public.voc_profiles where id=p_target;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  if p_banned is null or actor.id=target.id or target.access_role in ('owner','deputy')
    or (actor.access_role='moderator' and target.access_role<>'member') then raise exception 'PROTECTED_MEMBER'; end if;
  if coalesce(bans,'{}') ? ('acc:'||actor.id::text) and actor.access_role not in ('owner','deputy') then raise exception 'BANNED'; end if;
  bans:=(coalesce(bans,'{}')-target.id::text)-('acc:'||target.id::text);
  if p_banned then bans:=bans||jsonb_build_object('acc:'||target.id::text,jsonb_build_object('name',target.username,'bannedAt',floor(extract(epoch from clock_timestamp())*1000))); end if;
  update public.voc_room set state=jsonb_set(coalesce(state,'{}'),'{bannedUsers}',bans),revision=revision+1,state_revision=state_revision+1 where id=1;
  return jsonb_build_object('ok',true);
end $$;

-- Existing immutable Storage policy can keep using this helper. Reapplying
-- storage.sql later must use the updated helper included there as well.
create or replace function public.voc_is_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.voc_profiles where id=auth.uid() and access_role in ('owner','deputy','editor'))
$$;
revoke all on function public.voc_is_admin() from public,anon,authenticated;
grant execute on function public.voc_is_admin() to authenticated;

create or replace function public.voc_apply(p_event jsonb, p_expected bigint default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid(); p public.voc_profiles; r public.voc_room;
  t text := p_event->>'type'; mid text := p_event->>'msgId';
  item jsonb; items jsonb; target text; owner_id text; stamp bigint;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  if mid is null or length(mid) not between 1 and 128 then raise exception 'INVALID_ID'; end if;
  if octet_length(p_event::text) > 2500000 then raise exception 'PACKET_TOO_LARGE'; end if;
  -- Single transaction and single room lock: commits cannot split into different client histories.
  select * into r from public.voc_room where id = 1 for update;
  select * into p from public.voc_profiles where id=u;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  if exists(select 1 from public.voc_receipts where user_id=u and msg_id=mid) then
    return jsonb_build_object('ok',true,'msgId',mid,'stateRevision',r.state_revision);
  end if;
  if coalesce(r.state->'bannedUsers', '{}'::jsonb) ? ('acc:' || u::text) and not p.is_admin then
    raise exception 'BANNED';
  end if;
  stamp := floor(extract(epoch from clock_timestamp()) * 1000);
  if t in ('state_commit','state_live') then
    if p.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED'; end if;
    if p_expected is distinct from r.state_revision then raise exception 'STATE_CONFLICT'; end if;
    item := p_event->'state';
    if jsonb_typeof(item->'articles') is distinct from 'object' or jsonb_typeof(item->'postOrder') is distinct from 'array'
      or coalesce((item->>'version')::integer,0) < 4 then raise exception 'INVALID_STATE'; end if;
    if p.access_role='editor' and
      (item - array['articles','postOrder','activeArticleId','broadcastRequestId','broadcastSeq','sidebarItems','otherHeadlines','alsoInNews','poll','tickerItems','updatedAt','pinHash','allowGuestEdit'])
      is distinct from
      (coalesce(r.state,'{}') - array['articles','postOrder','activeArticleId','broadcastRequestId','broadcastSeq','sidebarItems','otherHeadlines','alsoInNews','poll','tickerItems','updatedAt','pinHash','allowGuestEdit'])
      then raise exception 'SETTINGS_FORBIDDEN'; end if;
    -- The old PIN is NOT an authorization mechanism and must not be exposed.
    if p.access_role='editor' then item:=jsonb_set(item,'{bannedUsers}',coalesce(r.state->'bannedUsers','{}')); end if;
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
    if p.access_role not in ('owner','deputy','moderator') and owner_id is distinct from u::text then raise exception 'FORBIDDEN'; end if;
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
    if p.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED'; end if;
    r.votes := r.votes - (p_event->>'pollId');
  else raise exception 'UNSUPPORTED_EVENT';
  end if;
  update public.voc_room set state=r.state, state_revision=r.state_revision, revision=revision+1,
    chat=r.chat, discussions=r.discussions, deleted_chat=r.deleted_chat, deleted_disc=r.deleted_disc, votes=r.votes where id=1;
  insert into public.voc_receipts(user_id,msg_id) values(u,mid);
  return jsonb_build_object('ok',true,'msgId',mid,'stateRevision',r.state_revision);
end $$;

create or replace function public.voc_snapshot(p_since bigint default -1)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when revision=p_since then jsonb_build_object('unchanged',true,'cloudRevision',revision)
  else jsonb_build_object('type','init','state',state,'cloudRevision',revision,'stateRevision',state_revision,
    'profilesRevision',profiles_revision,'accessRevision',access_revision,'chat',chat,'discussions',discussions,
    'deletedChatIds',deleted_chat,'deletedDiscIds',deleted_disc,'votes',votes) end
  from public.voc_room where id=1
$$;
create or replace function public.voc_public_profiles(p_ids uuid[],p_known jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if p_ids is null or cardinality(p_ids)>50 or jsonb_typeof(p_known) is distinct from 'object' then raise exception 'INVALID_PROFILE_REQUEST'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('key',p.id,'username',p.username,'role',p.role,'accessRole',p.access_role,
    'bio',p.bio,'location',p.location,'avatarData',p.avatar_data,'updatedAt',p.updated_at) order by p.username),'[]'::jsonb)
    into result from public.voc_profiles p where p.id=any(p_ids) and coalesce(p_known->>p.id::text,'') is distinct from p.updated_at::text;
  return result;
end $$;
revoke all on function public.voc_access_me(),public.voc_staff_members(text,integer),public.voc_set_access(uuid,text,text),public.voc_moderate(uuid,boolean) from public,anon,authenticated;
grant execute on function public.voc_access_me(),public.voc_staff_members(text,integer),public.voc_set_access(uuid,text,text),public.voc_moderate(uuid,boolean) to authenticated;
update public.voc_profiles set updated_at=greatest(updated_at+1,floor(extract(epoch from clock_timestamp())*1000));
update public.voc_room set revision=revision+1,access_revision=access_revision+1,profiles_revision=profiles_revision+1 where id=1;
commit;
