-- Обсуждения: создавать темы может любой зарегистрированный пользователь (гости — нет).
-- Run AFTER schema.sql and roles.sql (characters.sql / discussion-delete.sql — optional, any order). Safe to rerun.
--
-- * voc_discussion_create(p_id,p_title): login + profile required, banned accounts rejected,
--   author/time are taken from the server profile (never from the browser).
-- * Ordinary members: at most 3 topics per 10 minutes and 15 per 24 hours; the site keeps at most 300 topics.
--   Owner and deputies are not rate limited.
-- * The topic is added WITHOUT bumping state_revision, so an editor who is saving a publication
--   right now does not get a «Конфликт публикации». Instead created topics are remembered in
--   voc_room.created_topics and a trigger puts them back if an older full snapshot (an open editor
--   tab, history restore) would drop them. Deleted topics (discussion-delete.sql) stay deleted.
begin;
do $$ begin
  if to_regprocedure('public.voc_access_me()') is null then
    raise exception 'Install cloud/roles.sql first';
  end if;
end $$;
alter table public.voc_room add column if not exists created_topics jsonb not null default '{}';
alter table public.voc_room add column if not exists deleted_topics jsonb not null default '{}';

-- Runs before voc_keep_deleted_topics (triggers fire in name order): restore, then filter deleted.
create or replace function public.voc_keep_created_topics_fn()
returns trigger language plpgsql security definer set search_path='' as $$
declare topics jsonb; missing jsonb;
begin
  if new.state is null or new.created_topics='{}'::jsonb then return new; end if;
  topics:=case when jsonb_typeof(new.state->'discussionTopics')='array' then new.state->'discussionTopics' else '[]'::jsonb end;
  select coalesce(jsonb_agg(c.value order by coalesce((c.value->>'createdAt')::bigint,0) desc),'[]') into missing
    from jsonb_each(new.created_topics) c
    where not (coalesce(new.deleted_topics,'{}'::jsonb) ? c.key)
      and not exists(select 1 from jsonb_array_elements(topics) t where t->>'id'=c.key);
  if jsonb_array_length(missing)=0 then return new; end if;
  new.state:=jsonb_set(new.state,'{discussionTopics}',missing||topics)||jsonb_build_object('discussionTopicsInitialized',true);
  return new;
end $$;
revoke all on function public.voc_keep_created_topics_fn() from public,anon,authenticated;
drop trigger if exists voc_keep_created_topics on public.voc_room;
create trigger voc_keep_created_topics before update of state,created_topics on public.voc_room
for each row when (old.state is distinct from new.state or old.created_topics is distinct from new.created_topics)
execute function public.voc_keep_created_topics_fn();

create or replace function public.voc_discussion_create(p_id text,p_title text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); actor public.voc_profiles; r public.voc_room;
  title text; topic jsonb; stamp bigint; staff boolean; recent integer; daily integer;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  if p_id is null or p_id !~ '^topic[A-Za-z0-9_-]{1,100}$' then raise exception 'INVALID_TOPIC'; end if;
  title:=regexp_replace(btrim(coalesce(p_title,'')),'\s+',' ','g');
  if char_length(title) not between 2 and 110 or title ~ '[[:cntrl:]]' then raise exception 'TOPIC_TITLE_INVALID'; end if;
  -- Same single room lock as every other writer.
  select * into r from public.voc_room where id=1 for update;
  select * into actor from public.voc_profiles where id=u;
  if not found or coalesce(btrim(actor.username),'')='' then raise exception 'PROFILE_REQUIRED'; end if;
  staff:=actor.access_role in ('owner','deputy');
  if not staff and coalesce(r.state->'bannedUsers','{}'::jsonb) ? ('acc:'||u::text) then raise exception 'BANNED'; end if;
  if r.state is null or jsonb_typeof(r.state->'articles') is distinct from 'object' then raise exception 'STATE_REQUIRED'; end if;
  -- Idempotent retry after a lost acknowledgement.
  if r.created_topics ? p_id and r.created_topics->p_id->>'accountKey'=u::text then
    if r.deleted_topics ? p_id then raise exception 'TOPIC_DELETED'; end if;
    return jsonb_build_object('ok',true,'id',p_id,'topic',r.created_topics->p_id,'already',true);
  end if;
  if r.deleted_topics ? p_id then raise exception 'TOPIC_DELETED'; end if;
  if r.created_topics ? p_id or exists(select 1 from jsonb_array_elements(coalesce(r.state->'discussionTopics','[]')) t where t->>'id'=p_id)
    then raise exception 'TOPIC_EXISTS'; end if;
  if jsonb_array_length(case when jsonb_typeof(r.state->'discussionTopics')='array' then r.state->'discussionTopics' else '[]'::jsonb end)>=300
    then raise exception 'TOPIC_LIMIT'; end if;
  stamp:=floor(extract(epoch from clock_timestamp())*1000);
  if not staff then
    select count(*) filter (where (c.value->>'createdAt')::bigint>stamp-600000),
           count(*) filter (where (c.value->>'createdAt')::bigint>stamp-86400000)
      into recent,daily from jsonb_each(r.created_topics) c where c.value->>'accountKey'=u::text;
    if recent>=3 or daily>=15 then raise exception 'TOPIC_RATE_LIMIT'; end if;
  end if;
  topic:=jsonb_build_object('id',p_id,'title',title,'author',actor.username,'accountKey',u::text,
    'isEditor',actor.access_role in ('owner','deputy','editor'),'createdAt',stamp);
  -- Forget records of deleted topics; the tombstone in deleted_topics keeps them deleted.
  select coalesce(jsonb_object_agg(c.key,c.value),'{}') into r.created_topics
    from jsonb_each(r.created_topics) c where not (r.deleted_topics ? c.key);
  update public.voc_room set
    state=jsonb_set(state,'{discussionTopics}',jsonb_build_array(topic)||
      case when jsonb_typeof(state->'discussionTopics')='array' then state->'discussionTopics' else '[]'::jsonb end)
      ||jsonb_build_object('discussionTopicsInitialized',true),
    created_topics=r.created_topics||jsonb_build_object(p_id,topic),
    revision=revision+1 where id=1;
  return jsonb_build_object('ok',true,'id',p_id,'topic',topic);
end $$;
revoke all on function public.voc_discussion_create(text,text) from public,anon,authenticated;
grant execute on function public.voc_discussion_create(text,text) to authenticated;
commit;
