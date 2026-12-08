-- Private messages, publication ratings and activity achievements.
-- Requires the existing roles, characters and achievements migrations.
-- Additive and repeatable. No provider keys/extensions needed.
begin;
do $$ begin
  if to_regclass('voc_private.achievements') is null or to_regclass('voc_private.voc_characters') is null then
    raise exception 'Install characters.sql and achievements.sql first';
  end if;
end $$;
create table if not exists voc_private.dm_threads (
 id uuid primary key default gen_random_uuid(),
 a uuid not null references voc_private.voc_characters(id) on delete cascade,
 b uuid not null references voc_private.voc_characters(id) on delete cascade,
 owner_a uuid not null references public.voc_profiles(id) on delete cascade,
 owner_b uuid not null references public.voc_profiles(id) on delete cascade,
 created_by uuid not null references public.voc_profiles(id) on delete cascade,
 read_a bigint not null default 0,read_b bigint not null default 0,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(a,b),check(a<b),check(owner_a<>owner_b)
);
create index if not exists dm_threads_a on voc_private.dm_threads(a,updated_at desc);
create index if not exists dm_threads_b on voc_private.dm_threads(b,updated_at desc);
create table if not exists voc_private.dm_messages (
 seq bigserial primary key,thread_id uuid not null references voc_private.dm_threads(id) on delete cascade,
 sender_account uuid not null references public.voc_profiles(id) on delete cascade,
 sender_character uuid not null references voc_private.voc_characters(id) on delete cascade,
 request_id uuid not null,text text not null check(char_length(text) between 1 and 2000),
 created_at timestamptz not null default now(),unique(sender_account,request_id)
);
create index if not exists dm_history on voc_private.dm_messages(thread_id,seq desc);
create index if not exists dm_sender_time on voc_private.dm_messages(sender_account,created_at desc);
create table if not exists voc_private.dm_blocks (
 blocker uuid not null references public.voc_profiles(id) on delete cascade,
 blocked uuid not null references public.voc_profiles(id) on delete cascade,
 primary key(blocker,blocked),check(blocker<>blocked)
);
create table if not exists voc_private.post_ratings (
 post_id text not null,account_id uuid not null references public.voc_profiles(id) on delete cascade,
 value smallint not null check(value in (-1,1)),primary key(post_id,account_id)
);
create index if not exists post_ratings_post on voc_private.post_ratings(post_id,value);
alter table voc_private.dm_threads enable row level security;
alter table voc_private.dm_messages enable row level security;
alter table voc_private.dm_blocks enable row level security;
alter table voc_private.post_ratings enable row level security;
revoke all on voc_private.dm_threads,voc_private.dm_messages,voc_private.dm_blocks,voc_private.post_ratings from public,anon,authenticated;
revoke all on sequence voc_private.dm_messages_seq_seq from public,anon,authenticated;

create or replace function public.voc_dm(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); me voc_private.voc_characters; peer voc_private.voc_characters;
 t voc_private.dm_threads; previous voc_private.dm_messages; msg voc_private.dm_messages;
 result jsonb; restricted boolean; my_block boolean; other_owner uuid; cursor_id bigint; seen bigint; content text;
begin
 if u is null then raise exception 'LOGIN_REQUIRED'; end if;
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16000 then raise exception 'DM_INVALID'; end if;
 select * into me from voc_private.voc_characters where id=(p_data->>'character')::uuid and account_id=u;
 if not found then raise exception 'DM_FORBIDDEN'; end if;
 -- Serialize rate checks for this player without taking account FK row locks.
 if p_action in ('open','send','block','unblock') then perform pg_advisory_xact_lock(hashtext(u::text),8051); end if;
 if p_action='inbox' then
  select coalesce(jsonb_agg(item order by touched desc,thread_id),'[]') into result from (
   select th.id as thread_id,th.updated_at as touched,jsonb_build_object('id',th.id,
    'peer',jsonb_build_object('id',c.id,'username',c.username,'role',c.role),
    'lastText',coalesce((select left(m.text,100) from voc_private.dm_messages m where m.thread_id=th.id order by seq desc limit 1),''),
    'unread',(select count(*) from voc_private.dm_messages m where m.thread_id=th.id and m.sender_character<>me.id and m.seq>case when th.a=me.id then th.read_a else th.read_b end)) as item
   from voc_private.dm_threads th join voc_private.voc_characters c on c.id=case when th.a=me.id then th.b else th.a end
   where (th.a=me.id and th.owner_a=u) or (th.b=me.id and th.owner_b=u)
   order by th.updated_at desc,th.id limit 50
  ) q;
  return jsonb_build_object('threads',result);
 end if;
 if p_action='open' then
  select * into peer from voc_private.voc_characters where id=(p_data->>'peer')::uuid;
  if not found or peer.account_id=u then raise exception 'DM_UNAVAILABLE'; end if;
  select * into t from voc_private.dm_threads where a=least(me.id,peer.id) and b=greatest(me.id,peer.id);
  if not found then
  if exists(select 1 from public.voc_room where id=1 and (coalesce(state->'bannedUsers','{}') ? ('acc:'||u::text) or coalesce(state->'bannedUsers','{}') ? ('acc:'||peer.account_id::text)))
   or exists(select 1 from voc_private.dm_blocks where (blocker=u and blocked=peer.account_id) or (blocker=peer.account_id and blocked=u)) then raise exception 'DM_UNAVAILABLE'; end if;
   if (select count(*) from voc_private.dm_threads where created_by=u and created_at>now()-interval '24 hours')>=20 then raise exception 'DM_THREAD_LIMIT'; end if;
   insert into voc_private.dm_threads(a,b,owner_a,owner_b,created_by) values(least(me.id,peer.id),greatest(me.id,peer.id),
    case when me.id<peer.id then u else peer.account_id end,case when me.id<peer.id then peer.account_id else u end,u)
    on conflict(a,b) do update set a=excluded.a returning * into t;
  end if;
  return jsonb_build_object('id',t.id,'peer',jsonb_build_object('id',peer.id,'username',peer.username,'role',peer.role));
 end if;
 select * into t from voc_private.dm_threads where id=(p_data->>'thread')::uuid and
   ((a=me.id and owner_a=u) or (b=me.id and owner_b=u)) for update;
 if not found then raise exception 'DM_FORBIDDEN'; end if;
 select * into peer from voc_private.voc_characters where id=case when t.a=me.id then t.b else t.a end;
 other_owner:=case when t.a=me.id then t.owner_b else t.owner_a end;
 if p_action='block' then
  insert into voc_private.dm_blocks values(u,other_owner) on conflict do nothing;
 elsif p_action='unblock' then
  delete from voc_private.dm_blocks where blocker=u and blocked=other_owner;
 end if;
 select exists(select 1 from voc_private.dm_blocks where blocker=u and blocked=other_owner) into my_block;
 restricted:=my_block or exists(select 1 from voc_private.dm_blocks where blocker=other_owner and blocked=u)
   or exists(select 1 from public.voc_room where id=1 and (coalesce(state->'bannedUsers','{}') ? ('acc:'||u::text) or coalesce(state->'bannedUsers','{}') ? ('acc:'||other_owner::text)));
 if p_action in ('block','unblock') then return jsonb_build_object('ok',true,'blockedByMe',my_block,'canSend',not restricted); end if;
 if p_action='send' then
  content:=trim(p_data->>'text');
  if content is null or length(content) not between 1 and 2000 or p_data->>'requestId' is null then raise exception 'DM_INVALID'; end if;
  select * into previous from voc_private.dm_messages where sender_account=u and request_id=(p_data->>'requestId')::uuid;
  if found then
   if previous.thread_id<>t.id or previous.sender_character<>me.id or previous.text<>content then raise exception 'DM_REQUEST_CONFLICT'; end if;
   return jsonb_build_object('ok',true,'id',previous.request_id,'seq',previous.seq::text);
  end if;
  if restricted then raise exception 'DM_UNAVAILABLE'; end if;
  if exists(select 1 from voc_private.dm_messages where sender_account=u and created_at>clock_timestamp()-interval '2 seconds') then raise exception 'DM_RATE_LIMIT'; end if;
  if (select count(*) from voc_private.dm_messages where sender_account=u and created_at>now()-interval '24 hours')>=200 then raise exception 'DM_DAILY_LIMIT'; end if;
  insert into voc_private.dm_messages(thread_id,sender_account,sender_character,request_id,text)
   values(t.id,u,me.id,(p_data->>'requestId')::uuid,content) returning * into msg;
  update voc_private.dm_threads set updated_at=clock_timestamp() where id=t.id;
  return jsonb_build_object('ok',true,'id',msg.request_id,'seq',msg.seq::text);
 end if;
 if p_action is distinct from 'history' then raise exception 'DM_INVALID'; end if;
 if p_data->>'before' is not null then
  if p_data->>'before' !~ '^[0-9]{1,18}$' then raise exception 'DM_INVALID'; end if;
  cursor_id:=(p_data->>'before')::bigint;
 end if;
 select coalesce(jsonb_agg(item order by seq),'[]'),max(seq) into result,seen from (
  select m.seq,jsonb_build_object('seq',m.seq::text,'id',m.request_id,'mine',m.sender_character=me.id,'text',m.text,
   'createdAt',floor(extract(epoch from m.created_at)*1000)) as item from voc_private.dm_messages m
   where thread_id=t.id and (cursor_id is null or m.seq<cursor_id) order by seq desc limit 50
 ) q;
 if cursor_id is null and seen is not null then
  update voc_private.dm_threads set read_a=case when a=me.id then greatest(read_a,seen) else read_a end,
   read_b=case when b=me.id then greatest(read_b,seen) else read_b end where id=t.id;
 end if;
 return jsonb_build_object('messages',result,'hasOlder',exists(select 1 from voc_private.dm_messages where thread_id=t.id and seq<(result->0->>'seq')::bigint),
  'peer',jsonb_build_object('id',peer.id,'username',peer.username,'role',peer.role),'blockedByMe',my_block,'canSend',not restricted);
end $$;
revoke all on function public.voc_dm(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_dm(text,jsonb) to authenticated;

create or replace function public.voc_ratings(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); post text:=p_data->>'post'; choice integer; room public.voc_room;
begin
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>2048 or post is null or length(post) not between 1 and 128 then raise exception 'RATING_INVALID'; end if;
 if p_action='set' then
  if u is null or not exists(select 1 from public.voc_profiles where id=u) then raise exception 'LOGIN_REQUIRED'; end if;
  select * into room from public.voc_room where id=1 for update;
  if not (coalesce(room.state->'articles','{}') ? post) then raise exception 'POST_NOT_FOUND'; end if;
  if coalesce(room.state->'bannedUsers','{}') ? ('acc:'||u::text) then raise exception 'BANNED'; end if;
  if p_data->>'value' is null or p_data->>'value' not in ('-1','0','1') then raise exception 'RATING_INVALID'; end if;
  choice:=(p_data->>'value')::integer;
  if choice=0 then delete from voc_private.post_ratings where post_id=post and account_id=u;
  else insert into voc_private.post_ratings values(post,u,choice) on conflict(post_id,account_id) do update set value=excluded.value; end if;
 elsif p_action is distinct from 'get' then raise exception 'RATING_INVALID'; end if;
 return jsonb_build_object('post',post,'likes',(select count(*) from voc_private.post_ratings where post_id=post and value=1),
  'dislikes',(select count(*) from voc_private.post_ratings where post_id=post and value=-1),
  'mine',coalesce((select value::integer from voc_private.post_ratings where post_id=post and account_id=u),0));
end $$;
revoke all on function public.voc_ratings(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ratings(text,jsonb) to anon,authenticated;

-- Activity credit: public messages only, minimum 20 characters, unique normalized
-- text per UTC day/kind, at most once per minute and 20 credited messages/day/kind.
create table if not exists voc_private.activity_totals (
 account_id uuid not null references public.voc_profiles(id) on delete cascade,kind text not null check(kind in ('chat','comments')),
 total bigint not null default 0,last_at timestamptz,day date,daily integer not null default 0,primary key(account_id,kind)
);
create table if not exists voc_private.activity_credit (
 account_id uuid not null references public.voc_profiles(id) on delete cascade,kind text not null,day date not null,hash text not null,
 primary key(account_id,kind,day,hash)
);
alter table voc_private.activity_totals enable row level security;
alter table voc_private.activity_credit enable row level security;
revoke all on voc_private.activity_totals,voc_private.activity_credit from public,anon,authenticated;
alter table voc_private.achievements drop constraint if exists achievements_badge_id_check;
alter table voc_private.achievements add constraint achievements_badge_id_check check(badge_id in
 ('citizen','dossier','three_faces','first_signal','correspondent','chronicler','chat_10','chat_50','chat_150','comments_5','comments_25','comments_100'));
do $$ begin
 if to_regprocedure('voc_private.achievement_progress_base(uuid)') is null then
  alter function voc_private.achievement_progress(uuid) rename to achievement_progress_base;
 end if;
end $$;
revoke all on function voc_private.achievement_progress_base(uuid) from public,anon,authenticated;
create or replace function voc_private.achievement_progress(p_account uuid)
returns jsonb language sql stable set search_path='' as $$
 select voc_private.achievement_progress_base(p_account)||jsonb_build_object(
  'chat',coalesce((select total from voc_private.activity_totals where account_id=p_account and kind='chat'),0),
  'comments',coalesce((select total from voc_private.activity_totals where account_id=p_account and kind='comments'),0))
$$;
create or replace function voc_private.award_achievements(p_account uuid)
returns void language plpgsql set search_path='' as $$
declare progress jsonb; added integer;
begin
 if not exists(select 1 from public.voc_profiles where id=p_account) then return; end if;
 progress:=voc_private.achievement_progress(p_account);
 insert into voc_private.achievements(account_id,badge_id)
  select p_account,badge from (values
   ('citizen','citizen',1),('dossier','dossier',1),('three_faces','three_faces',3),('first_signal','publications',1),('correspondent','publications',5),('chronicler','publications',10),
   ('chat_10','chat',10),('chat_50','chat',50),('chat_150','chat',150),('comments_5','comments',5),('comments_25','comments',25),('comments_100','comments',100)
  ) as rules(badge,metric,goal) where (progress->>metric)::bigint>=goal on conflict do nothing;
 get diagnostics added=row_count;
 if added>0 then update public.voc_room set revision=revision+1,profiles_revision=profiles_revision+1 where id=1; end if;
end $$;
revoke all on function voc_private.achievement_progress(uuid),voc_private.award_achievements(uuid) from public,anon,authenticated;
create or replace function voc_private.credit_public_activity()
returns trigger language plpgsql security definer set search_path='' as $$
declare entry record; stats voc_private.activity_totals; player uuid; content text; today date:=(clock_timestamp() at time zone 'UTC')::date; inserted integer;
begin
 for entry in
  select item,'chat'::text as kind from jsonb_array_elements(new.chat) item where not exists(select 1 from jsonb_array_elements(old.chat) previous where previous->>'id'=item->>'id')
  union all select item,'comments' from jsonb_array_elements(new.discussions) item where not exists(select 1 from jsonb_array_elements(old.discussions) previous where previous->>'id'=item->>'id')
 loop
  content:=lower(regexp_replace(trim(entry.item->>'text'),'[[:space:]]+',' ','g'));
  if length(content)<20 then continue; end if;
  select id into player from public.voc_profiles where id::text=entry.item->>'accountKey';
  if player is null then continue; end if;
  insert into voc_private.activity_totals(account_id,kind) values(player,entry.kind) on conflict do nothing;
  select * into stats from voc_private.activity_totals where account_id=player and kind=entry.kind for update;
  if stats.last_at>clock_timestamp()-interval '1 minute' or (stats.day=today and stats.daily>=20) then continue; end if;
  -- Keep only today's dedup hashes for this account/kind; lifetime totals persist.
  delete from voc_private.activity_credit where account_id=player and kind=entry.kind and day<>today;
  insert into voc_private.activity_credit values(player,entry.kind,today,md5(content)) on conflict do nothing;
  get diagnostics inserted=row_count;
  if inserted=0 then continue; end if;
  update voc_private.activity_totals set total=total+1,last_at=clock_timestamp(),day=today,daily=case when day=today then daily+1 else 1 end where account_id=player and kind=entry.kind;
  perform voc_private.award_achievements(player);
 end loop;
 return new;
end $$;
revoke all on function voc_private.credit_public_activity() from public,anon,authenticated;
drop trigger if exists voc_credit_public_activity on public.voc_room;
create trigger voc_credit_public_activity after update of chat,discussions on public.voc_room
for each row when (old.chat is distinct from new.chat or old.discussions is distinct from new.discussions)
execute function voc_private.credit_public_activity();
commit;
