-- Reader subscriptions, editorial rubrics/video events and per-article history.
-- Additive. Existing roles and characters are required. No cron, provider or quota changes.
begin;
do $$ begin
 if to_regprocedure('public.voc_access_me()') is null or to_regclass('voc_private.voc_characters') is null then raise exception 'Install existing roles.sql and characters.sql first';end if;
end $$;
create table if not exists voc_private.reader_state(account_id uuid primary key references public.voc_profiles(id) on delete cascade,last_seen timestamptz not null default now());
create table if not exists voc_private.reader_follows(account_id uuid not null references public.voc_profiles(id) on delete cascade,kind text not null check(kind in ('section','story','character')),target text not null check(char_length(target) between 1 and 80),primary key(account_id,kind,target));
create table if not exists voc_private.hub_items(id uuid primary key,kind text not null check(kind in ('event','rubric')),title text not null,body text not null default '',video_url text not null default '',cadence text not null default '',topic_id text,revision bigint not null default 1,active boolean not null default true,created_at timestamptz not null default now());
create table if not exists voc_private.hub_participants(event_id uuid not null references voc_private.hub_items(id),account_id uuid not null references public.voc_profiles(id) on delete cascade,character_id uuid not null references voc_private.voc_characters(id) on delete cascade,joined_at timestamptz not null default now(),primary key(event_id,account_id));
create table if not exists voc_private.article_history(id bigserial primary key,post_id text not null,article jsonb,actor_id uuid references public.voc_profiles(id) on delete set null,created_at timestamptz not null default now());
create index if not exists article_history_post on voc_private.article_history(post_id,id desc);
alter table voc_private.reader_state enable row level security;
alter table voc_private.reader_follows enable row level security;
alter table voc_private.hub_items enable row level security;
alter table voc_private.hub_participants enable row level security;
alter table voc_private.article_history enable row level security;
revoke all on voc_private.reader_state,voc_private.reader_follows,voc_private.hub_items,voc_private.hub_participants,voc_private.article_history from public,anon,authenticated;
revoke all on sequence voc_private.article_history_id_seq from public,anon,authenticated;

-- Storylines are manual links now; old follows by AI plan topic are removed.
delete from voc_private.reader_follows f using public.voc_room r
 where r.id=1 and f.kind='story' and not coalesce(r.state->'articles','{}') ? f.target;

-- Set-based: ONE pass over articles, only changed ones are stored, trimming only for those posts.
-- (The first version walked every article with repeated lookups and could hit Supabase's statement timeout.)
create or replace function voc_private.capture_article_history() returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
 select id into actor from public.voc_profiles where id=auth.uid();
 with changed as (
  insert into voc_private.article_history(post_id,article,actor_id)
  select coalesce(n.key,o.key),n.value,actor
  from jsonb_each(coalesce(new.state->'articles','{}')) n
  full join jsonb_each(coalesce(old.state->'articles','{}')) o on o.key=n.key
  where n.value is distinct from o.value
  returning post_id
 )
 -- The statement snapshot does not see the rows just inserted: keep 19 older + 1 new = 20.
 delete from voc_private.article_history h using (
  select id from (select id,row_number() over(partition by post_id order by id desc) rn
   from voc_private.article_history where post_id in(select post_id from changed)) x where rn>19
 ) d where h.id=d.id;
 return new;
end $$;
revoke all on function voc_private.capture_article_history() from public,anon,authenticated;
drop trigger if exists voc_article_history on public.voc_room;
create trigger voc_article_history after update of state on public.voc_room for each row
 when(old.state->'articles' is distinct from new.state->'articles') execute function voc_private.capture_article_history();
-- One baseline per existing article; repeat installation never creates fake revisions.
insert into voc_private.article_history(post_id,article)
 select x.key,x.value from public.voc_room r cross join lateral jsonb_each(coalesce(r.state->'articles','{}')) x
 where not exists(select 1 from voc_private.article_history h where h.post_id=x.key);

create or replace function public.voc_article_history(p_action text,p_data jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.voc_profiles;r public.voc_room;h voc_private.article_history;a jsonb;v_rows jsonb;pid text:=p_data->>'post';
begin
 if auth.uid() is null then raise exception 'LOGIN_REQUIRED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>4096 or pid is null or char_length(pid)>128 then raise exception 'HISTORY_INVALID';end if;
 select * into r from public.voc_room where id=1 for update;
 select * into actor from public.voc_profiles where id=auth.uid();
 if not found or actor.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
 if actor.access_role='editor' and coalesce(r.state->'bannedUsers','{}') ? ('acc:'||actor.id::text) then raise exception 'BANNED';end if;
 if p_action='list' then
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') into v_rows from(select ah.id::text,ah.created_at,ah.article is null as deleted,ah.article->>'title' as title,coalesce(pr.username,'Системная публикация') as author from voc_private.article_history ah left join public.voc_profiles pr on pr.id=ah.actor_id where ah.post_id=pid order by ah.id desc limit 30)x;
  return jsonb_build_object('items',v_rows,'stateRevision',r.state_revision);
 end if;
 select * into h from voc_private.article_history where post_id=pid and id=(p_data->>'id')::bigint;
 if not found then raise exception 'HISTORY_NOT_FOUND';end if;
 if p_action='get' then return jsonb_build_object('article',h.article,'stateRevision',r.state_revision);end if;
 if p_action<>'restore' or h.article is null then raise exception 'HISTORY_INVALID';end if;
 if r.state_revision is distinct from (p_data->>'expected')::bigint then raise exception 'STATE_CONFLICT';end if;
 a:=h.article||jsonb_build_object('id',pid);
 -- Restoring wording never reassigns historical votes to a different question.
 if a->'issuePoll' is distinct from r.state->'articles'->pid->'issuePoll' and jsonb_typeof(a->'issuePoll')='object' then
  a:=jsonb_set(a,'{issuePoll,id}',to_jsonb('poll-'||gen_random_uuid()::text));
 end if;
 r.state:=jsonb_set(r.state,array['articles',pid],a);
 if not coalesce(r.state->'postOrder','[]') ? pid then r.state:=jsonb_set(r.state,'{postOrder}',jsonb_build_array(pid)||coalesce(r.state->'postOrder','[]'));end if;
 update public.voc_room set state=r.state||jsonb_build_object('updatedAt',floor(extract(epoch from clock_timestamp())*1000)),state_revision=state_revision+1,revision=revision+1 where id=1;
 return jsonb_build_object('ok',true,'post',pid);
end $$;
revoke all on function public.voc_article_history(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_article_history(text,jsonb) to authenticated;

create or replace function public.voc_reader(p_action text,p_data jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();p public.voc_profiles;s jsonb;v_rows jsonb;follows jsonb;news jsonb;replies jsonb;seen timestamptz;asof_time timestamptz:=clock_timestamp();v_kind text:=p_data->>'kind';v_target text:=p_data->>'target';h voc_private.hub_items;cid uuid;pid uuid;valid boolean;topic text;
begin
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16000 then raise exception 'READER_INVALID';end if;
 select state into s from public.voc_room where id=1;
 if p_action='hub' then
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]') into v_rows from(select id,kind,title,body,video_url,cadence,topic_id,revision,created_at from voc_private.hub_items where active order by created_at desc limit 60)x;
  return jsonb_build_object('items',v_rows);
 elsif p_action='profile' then
  select coalesce(jsonb_agg(to_jsonb(x) order by x.joined_at desc),'[]') into v_rows from(select hi.id,hi.title,hi.kind,hi.active,j.joined_at from voc_private.hub_participants j join voc_private.hub_items hi on hi.id=j.event_id where j.character_id=(p_data->>'character')::uuid order by j.joined_at desc limit 30)x;
  return jsonb_build_object('events',v_rows);
 end if;
 if u is null then raise exception 'LOGIN_REQUIRED';end if;
 select * into p from public.voc_profiles where id=u;
 if not found then raise exception 'PROFILE_REQUIRED';end if;
 if p_action in ('hub_save','hub_archive') then
  if p.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
 end if;
 if p_action<>'feed' and coalesce(s->'bannedUsers','{}') ? ('acc:'||u::text) and p.access_role not in ('owner','deputy') then raise exception 'BANNED';end if;
 if p_action in ('hub_save','hub_archive') then
  select state into s from public.voc_room where id=1 for update;
  pid:=(p_data->>'id')::uuid;
  if pid is null then raise exception 'READER_INVALID';end if;
  select * into h from voc_private.hub_items where id=pid for update;
  if p_action='hub_archive' then
   if not found or h.revision is distinct from (p_data->>'revision')::bigint then raise exception 'READER_CONFLICT';end if;
   update voc_private.hub_items set active=false,revision=revision+1 where id=pid;return jsonb_build_object('ok',true);
  end if;
  if char_length(trim(coalesce(p_data->>'title',''))) not between 3 and 120 or char_length(coalesce(p_data->>'body',''))>4000 or v_kind not in ('event','rubric') or v_kind is null
   or char_length(coalesce(p_data->>'cadence',''))>160 or char_length(coalesce(p_data->>'video',''))>2048
   or (coalesce(p_data->>'video','')<>'' and p_data->>'video' !~ '^https://[^[:space:]<>"''@]+$') then raise exception 'READER_INVALID';end if;
  if h.id is not null then
   if h.revision is distinct from (p_data->>'revision')::bigint then
    if coalesce((p_data->>'revision')::bigint,0)=0 and h.kind=v_kind and h.title=trim(p_data->>'title') and h.body=coalesce(p_data->>'body','') and h.video_url=coalesce(p_data->>'video','') and h.cadence=coalesce(p_data->>'cadence','') then return jsonb_build_object('ok',true,'id',h.id);end if;
    raise exception 'READER_CONFLICT';
   end if;
  elsif (select count(*) from voc_private.hub_items where active)>=60 then raise exception 'READER_LIMIT';end if;
  topic:=coalesce(h.topic_id,'hub-'||pid::text);
  insert into voc_private.hub_items(id,kind,title,body,video_url,cadence,topic_id) values(pid,v_kind,trim(p_data->>'title'),coalesce(p_data->>'body',''),coalesce(p_data->>'video',''),coalesce(p_data->>'cadence',''),topic)
   on conflict(id) do update set kind=excluded.kind,title=excluded.title,body=excluded.body,video_url=excluded.video_url,cadence=excluded.cadence,active=true,revision=hub_items.revision+1;
  if not exists(select 1 from jsonb_array_elements(coalesce(s->'discussionTopics','[]'))x where x->>'id'=topic) then
   update public.voc_room set state=jsonb_set(s,'{discussionTopics}',coalesce(s->'discussionTopics','[]')||jsonb_build_array(jsonb_build_object('id',topic,'title',trim(p_data->>'title')))),state_revision=state_revision+1,revision=revision+1 where id=1;
  end if;
  return jsonb_build_object('ok',true,'id',pid);
 elsif p_action in ('join','leave') then
  cid:=(p_data->>'character')::uuid;pid:=(p_data->>'id')::uuid;
  if not exists(select 1 from voc_private.voc_characters where id=cid and account_id=u) then raise exception 'READER_FORBIDDEN';end if;
  select * into h from voc_private.hub_items where id=pid and active and kind='event' for share;
  if not found then raise exception 'READER_NOT_FOUND';end if;
  if p_action='join' then insert into voc_private.hub_participants(event_id,account_id,character_id) values(pid,u,cid) on conflict(event_id,account_id) do update set character_id=excluded.character_id;
  else delete from voc_private.hub_participants where event_id=pid and account_id=u;end if;
  return jsonb_build_object('ok',true);
 end if;
 insert into voc_private.reader_state(account_id) values(u) on conflict do nothing;
 select last_seen into seen from voc_private.reader_state where account_id=u for update;
 if p_action='follow' then
  if v_kind not in ('section','story','character') or v_kind is null or v_target is null or char_length(v_target) not between 1 and 80 or jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then raise exception 'READER_INVALID';end if;
  if p_data->>'enabled'='false' then delete from voc_private.reader_follows f0 where f0.account_id=u and f0.kind=v_kind and f0.target=v_target;
  else
   valid:=case v_kind when 'section' then v_target not in ('main','archive') and (exists(select 1 from jsonb_array_elements(coalesce(s->'navItems','[]'))x where x->>'id'=v_target)
     or (s->>'sectionsVersion' is distinct from '1' and v_target in ('core-worlds','society','army','politics','holonet')))
    -- A storyline is followed through any publication in it (manual links only).
    when 'story' then coalesce(s->'articles','{}') ? v_target
    else exists(select 1 from voc_private.voc_characters where id::text=v_target) end;
   if not valid then raise exception 'READER_NOT_FOUND';end if;
   if (select count(*) from voc_private.reader_follows where account_id=u)>=100 and not exists(select 1 from voc_private.reader_follows f0 where f0.account_id=u and f0.kind=v_kind and f0.target=v_target) then raise exception 'READER_LIMIT';end if;
   insert into voc_private.reader_follows values(u,v_kind,v_target) on conflict do nothing;
  end if;
  return jsonb_build_object('ok',true);
 elsif p_action='seen' then
  asof_time:=(p_data->>'through')::timestamptz;if asof_time is null or asof_time>clock_timestamp() then raise exception 'READER_INVALID';end if;
  update voc_private.reader_state set last_seen=greatest(last_seen,asof_time) where account_id=u;return jsonb_build_object('ok',true);
 elsif p_action<>'feed' then raise exception 'READER_INVALID';end if;
 select coalesce(jsonb_agg(jsonb_build_object('kind',f0.kind,'target',f0.target) order by f0.kind,f0.target),'[]') into follows from voc_private.reader_follows f0 where f0.account_id=u;
 select coalesce(jsonb_agg(id order by stamp desc),'[]') into news from(select key as id,(value->>'createdAt')::numeric as stamp from jsonb_each(coalesce(s->'articles','{}')) where jsonb_typeof(value->'createdAt')='number' and (value->>'createdAt')::numeric>extract(epoch from seen)*1000 and (value->>'createdAt')::numeric<=extract(epoch from asof_time)*1000 order by stamp desc limit 50)x;
 select coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','topic',x->>'topicId','text',left(x->>'text',240),'ts',x->'ts') order by (x->>'ts')::numeric desc),'[]') into replies from public.voc_room room cross join lateral jsonb_array_elements(room.discussions)x
 where (x->>'ts')::numeric>extract(epoch from seen)*1000 and x->>'accountKey' is distinct from u::text and exists(select 1 from jsonb_array_elements(room.discussions)mine where mine->>'accountKey'=u::text and mine->>'topicId'=x->>'topicId' and (mine->>'ts')::numeric<(x->>'ts')::numeric);
 return jsonb_build_object('since',seen,'asOf',asof_time,'newPosts',news,'follows',follows,'discussions',replies);
end $$;
revoke all on function public.voc_reader(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_reader(text,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
commit;
