-- Messenger upgrade: people search and private groups; preserves existing DMs.
-- Requires social.sql. Run only this new migration, after a backup.
begin;
do $$ begin
 if to_regprocedure('public.voc_dm(text,jsonb)') is null or to_regclass('voc_private.dm_messages') is null then raise exception 'Install social.sql first'; end if;
end $$;
create table if not exists voc_private.dm_groups (
 id uuid primary key default gen_random_uuid(),title text not null check(length(title) between 2 and 80),
 owner_character uuid not null references voc_private.voc_characters(id),
 created_by uuid not null references public.voc_profiles(id) on delete cascade,
 request_id uuid not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(created_by,request_id)
);
create table if not exists voc_private.dm_group_members (
 group_id uuid not null references voc_private.dm_groups(id) on delete cascade,
 character_id uuid not null references voc_private.voc_characters(id) on delete cascade,
 joined_at timestamptz not null default clock_timestamp(),read_seq bigint not null default 0,primary key(group_id,character_id)
);
create index if not exists dm_group_members_character on voc_private.dm_group_members(character_id,group_id);
create table if not exists voc_private.dm_group_messages (
 seq bigserial primary key,group_id uuid not null references voc_private.dm_groups(id) on delete cascade,
 sender_account uuid not null references public.voc_profiles(id) on delete cascade,
 sender_character uuid not null references voc_private.voc_characters(id),request_id uuid not null,
 text text not null check(length(text) between 1 and 2000),created_at timestamptz not null default now(),unique(sender_account,request_id)
);
create index if not exists dm_group_history on voc_private.dm_group_messages(group_id,seq desc);
create index if not exists dm_group_sender_time on voc_private.dm_group_messages(sender_account,created_at desc);
alter table voc_private.dm_groups enable row level security;
alter table voc_private.dm_group_members enable row level security;
alter table voc_private.dm_group_messages enable row level security;
revoke all on voc_private.dm_groups,voc_private.dm_group_members,voc_private.dm_group_messages from public,anon,authenticated;
revoke all on sequence voc_private.dm_group_messages_seq_seq from public,anon,authenticated;
-- Keep the original implementation private; wrapper composes both inboxes.
do $$ begin
 if to_regprocedure('voc_private.dm_direct_base(text,jsonb)') is null then
  alter function public.voc_dm(text,jsonb) set schema voc_private;
  alter function voc_private.voc_dm(text,jsonb) rename to dm_direct_base;
 end if;
end $$;
revoke all on function voc_private.dm_direct_base(text,jsonb) from public,anon,authenticated;

create or replace function public.voc_dm(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); me voc_private.voc_characters; g voc_private.dm_groups;
 prior voc_private.dm_group_messages; msg voc_private.dm_group_messages; c voc_private.voc_characters;
 result jsonb; groups_json jsonb; direct_json jsonb; members_json jsonb; content text; query text; name text;
 chosen uuid[]; member_id uuid; next_owner uuid; cursor_id bigint; seen bigint; request uuid;
begin
 if u is null then raise exception 'LOGIN_REQUIRED'; end if;
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16000 then raise exception 'DM_INVALID'; end if;
 select * into me from voc_private.voc_characters where id=(p_data->>'character')::uuid and account_id=u;
 if not found then raise exception 'DM_FORBIDDEN'; end if;
 if p_action='search' then
  query:=trim(p_data->>'query');
  if query is null or length(query) not between 2 and 80 then return jsonb_build_object('people','[]'::jsonb); end if;
  select coalesce(jsonb_agg(item order by username,id),'[]') into result from (
   select person.username,person.id,jsonb_build_object('id',person.id,'username',person.username,'role',person.role) as item
   from voc_private.voc_characters person where person.account_id<>u and position(lower(query) in lower(person.username))>0
   and not exists(select 1 from voc_private.dm_blocks b where (b.blocker=u and b.blocked=person.account_id) or (b.blocker=person.account_id and b.blocked=u))
   and not exists(select 1 from public.voc_room r where r.id=1 and coalesce(r.state->'bannedUsers','{}') ? ('acc:'||person.account_id::text))
   order by person.username,person.id limit 20
  ) q;
  return jsonb_build_object('people',result);
 end if;
 if p_action='inbox' then
  direct_json:=voc_private.dm_direct_base('inbox',p_data);
  select jsonb_build_object('threads',coalesce(jsonb_agg(item||jsonb_build_object('updatedAt',floor(extract(epoch from t.updated_at)*1000))),'[]')) into direct_json
  from jsonb_array_elements(direct_json->'threads') item join voc_private.dm_threads t on t.id=(item->>'id')::uuid;
  select coalesce(jsonb_agg(item order by touched desc,id),'[]') into groups_json from (
   select grp.id,grp.updated_at as touched,jsonb_build_object('id',grp.id,'kind','group','title',grp.title,
    'peer',jsonb_build_object('username',grp.title),'memberCount',(select count(*) from voc_private.dm_group_members where group_id=grp.id),
    'lastText',coalesce((select left(m.text,100) from voc_private.dm_group_messages m where m.group_id=grp.id order by m.seq desc limit 1),'Группа создана'),
    'updatedAt',floor(extract(epoch from grp.updated_at)*1000),
    'unread',(select count(*) from voc_private.dm_group_messages m where m.group_id=grp.id and m.sender_character<>me.id and m.seq>gm.read_seq)) as item
   from voc_private.dm_groups grp join voc_private.dm_group_members gm on gm.group_id=grp.id and gm.character_id=me.id
   order by grp.updated_at desc,grp.id limit 50
  ) q;
  -- Include both types without losing direct conversations; client sorts by timestamp.
  return jsonb_build_object('threads',(direct_json->'threads')||groups_json);
 end if;
 if p_action in ('send','group_send','group_create','group_add','group_leave') then perform pg_advisory_xact_lock(hashtext(u::text),8051); end if;
 -- A single account-wide sending budget covers direct chats AND groups.
 if p_action in ('send','group_send') then
  request:=(p_data->>'requestId')::uuid;
  if (p_action='send' and exists(select 1 from voc_private.dm_group_messages where sender_account=u and request_id=request))
   or (p_action='group_send' and exists(select 1 from voc_private.dm_messages where sender_account=u and request_id=request)) then raise exception 'DM_REQUEST_CONFLICT'; end if;
  if not exists(select 1 from voc_private.dm_messages where sender_account=u and request_id=request)
   and not exists(select 1 from voc_private.dm_group_messages where sender_account=u and request_id=request) then
   if (select count(*) from (select created_at from voc_private.dm_messages where sender_account=u and created_at>now()-interval '24 hours'
       union all select created_at from voc_private.dm_group_messages where sender_account=u and created_at>now()-interval '24 hours') q)>=200 then raise exception 'DM_DAILY_LIMIT'; end if;
   if exists(select 1 from voc_private.dm_messages where sender_account=u and created_at>clock_timestamp()-interval '2 seconds')
    or exists(select 1 from voc_private.dm_group_messages where sender_account=u and created_at>clock_timestamp()-interval '2 seconds') then raise exception 'DM_RATE_LIMIT'; end if;
  end if;
 end if;
 if p_action not like 'group_%' then return voc_private.dm_direct_base(p_action,p_data); end if;
 if p_action in ('group_create','group_add') then
  if jsonb_typeof(p_data->'members') is distinct from 'array' or jsonb_array_length(p_data->'members') not between 1 and 19 then raise exception 'GROUP_MEMBERS'; end if;
  select array_agg(distinct value::uuid) into chosen from jsonb_array_elements_text(p_data->'members');
  if me.id=any(chosen) then raise exception 'GROUP_MEMBERS'; end if;
  if p_action='group_create' then
   name:=trim(p_data->>'title');request:=(p_data->>'requestId')::uuid;
   if name is null or length(name) not between 2 and 80 or request is null or cardinality(chosen)<2 then raise exception 'GROUP_INVALID'; end if;
   select * into g from voc_private.dm_groups where created_by=u and request_id=request;
   if found then
    if g.owner_character<>me.id or not exists(select 1 from voc_private.dm_group_members where group_id=g.id and character_id=me.id) then raise exception 'DM_FORBIDDEN'; end if;
    return jsonb_build_object('id',g.id,'kind','group','title',g.title,'peer',jsonb_build_object('username',g.title));
   end if;
   if (select count(*) from voc_private.dm_groups where created_by=u and created_at>now()-interval '24 hours')>=20 then raise exception 'DM_THREAD_LIMIT'; end if;
   insert into voc_private.dm_groups(title,owner_character,created_by,request_id) values(name,me.id,u,request) returning * into g;
   insert into voc_private.dm_group_members(group_id,character_id) values(g.id,me.id);
  else
   select * into g from voc_private.dm_groups where id=(p_data->>'thread')::uuid for update;
   if not found or g.owner_character<>me.id or not exists(select 1 from voc_private.dm_group_members where group_id=g.id and character_id=me.id) then raise exception 'DM_FORBIDDEN'; end if;
  end if;
  if (select count(*) from voc_private.dm_group_members where group_id=g.id)+cardinality(chosen)>20 then raise exception 'GROUP_FULL'; end if;
  if exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||u::text)) then raise exception 'DM_UNAVAILABLE'; end if;
  foreach member_id in array chosen loop
   select * into c from voc_private.voc_characters where id=member_id;
   if not found or exists(select 1 from voc_private.dm_group_members gm join voc_private.voc_characters existing on existing.id=gm.character_id where gm.group_id=g.id and existing.account_id=c.account_id)
    then raise exception 'GROUP_MEMBERS'; end if;
   -- A block with any current participant prevents an invitation into that group.
   if exists(select 1 from voc_private.dm_group_members gm join voc_private.voc_characters existing on existing.id=gm.character_id
     join voc_private.dm_blocks b on (b.blocker=existing.account_id and b.blocked=c.account_id) or (b.blocker=c.account_id and b.blocked=existing.account_id) where gm.group_id=g.id)
    or exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||c.account_id::text)) then raise exception 'DM_UNAVAILABLE'; end if;
   insert into voc_private.dm_group_members(group_id,character_id) values(g.id,member_id);
  end loop;
  update voc_private.dm_groups set updated_at=clock_timestamp() where id=g.id;
  return jsonb_build_object('id',g.id,'kind','group','title',g.title,'peer',jsonb_build_object('username',g.title));
 end if;
 select * into g from voc_private.dm_groups where id=(p_data->>'thread')::uuid for update;
 if not found or not exists(select 1 from voc_private.dm_group_members where group_id=g.id and character_id=me.id) then raise exception 'DM_FORBIDDEN'; end if;
 if p_action='group_leave' then
  delete from voc_private.dm_group_members where group_id=g.id and character_id=me.id;
  if g.owner_character=me.id then
   select character_id into next_owner from voc_private.dm_group_members where group_id=g.id order by joined_at,character_id limit 1;
   if next_owner is null then delete from voc_private.dm_groups where id=g.id;
   else update voc_private.dm_groups set owner_character=next_owner,updated_at=clock_timestamp() where id=g.id; end if;
  end if;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='group_send' then
  content:=trim(p_data->>'text');
  if content is null or length(content) not between 1 and 2000 or request is null then raise exception 'DM_INVALID'; end if;
  select * into prior from voc_private.dm_group_messages where sender_account=u and request_id=request;
  if found then
   if prior.group_id<>g.id or prior.sender_character<>me.id or prior.text<>content then raise exception 'DM_REQUEST_CONFLICT'; end if;
   return jsonb_build_object('ok',true,'id',prior.request_id,'seq',prior.seq::text);
  end if;
  if exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||u::text)) then raise exception 'DM_UNAVAILABLE'; end if;
  insert into voc_private.dm_group_messages(group_id,sender_account,sender_character,request_id,text) values(g.id,u,me.id,request,content) returning * into msg;
  update voc_private.dm_groups set updated_at=clock_timestamp() where id=g.id;
  return jsonb_build_object('ok',true,'id',msg.request_id,'seq',msg.seq::text);
 end if;
 if p_action is distinct from 'group_history' then raise exception 'DM_INVALID'; end if;
 if p_data->>'before' is not null then
  if p_data->>'before' !~ '^[0-9]{1,18}$' then raise exception 'DM_INVALID'; end if;
  cursor_id:=(p_data->>'before')::bigint;
 end if;
 select coalesce(jsonb_agg(item order by seq),'[]'),max(seq) into result,seen from (
  select m.seq,jsonb_build_object('seq',m.seq::text,'id',m.request_id,'mine',m.sender_character=me.id,'text',m.text,
   'sender',jsonb_build_object('id',person.id,'username',person.username),'createdAt',floor(extract(epoch from m.created_at)*1000)) as item
  from voc_private.dm_group_messages m join voc_private.voc_characters person on person.id=m.sender_character
  where m.group_id=g.id and (cursor_id is null or m.seq<cursor_id) order by m.seq desc limit 50
 ) q;
 if cursor_id is null and seen is not null then update voc_private.dm_group_members set read_seq=greatest(read_seq,seen) where group_id=g.id and character_id=me.id; end if;
 select jsonb_agg(jsonb_build_object('id',person.id,'username',person.username,'role',person.role,'owner',person.id=g.owner_character) order by gm.joined_at,person.id) into members_json
 from voc_private.dm_group_members gm join voc_private.voc_characters person on person.id=gm.character_id where gm.group_id=g.id;
 return jsonb_build_object('messages',result,'kind','group','title',g.title,'peer',jsonb_build_object('username',g.title),
  'members',members_json,'isOwner',g.owner_character=me.id,'canSend',not exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||u::text)),
  'hasOlder',exists(select 1 from voc_private.dm_group_messages where group_id=g.id and seq<(result->0->>'seq')::bigint));
end $$;
revoke all on function public.voc_dm(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_dm(text,jsonb) to authenticated;
commit;
