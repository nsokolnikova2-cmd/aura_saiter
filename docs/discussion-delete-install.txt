-- Run once AFTER roles.sql (and characters.sql if installed). Safe to rerun.
-- Adds owner/deputy-only atomic topic deletion; preserves unrelated site data.
begin;
do $$ begin
  if to_regprocedure('public.voc_access_me()') is null then
    raise exception 'Install cloud/roles.sql first';
  end if;
end $$;
alter table public.voc_room add column if not exists deleted_topics jsonb not null default '{}';

-- A saved snapshot, history restore or old tab must not resurrect removed IDs.
create or replace function public.voc_filter_deleted_topics()
returns trigger language plpgsql security definer set search_path='' as $$
declare topics jsonb;
begin
  if new.state is null or new.deleted_topics='{}'::jsonb then return new; end if;
  select coalesce(jsonb_agg(topic order by n),'[]') into topics
    from jsonb_array_elements(case when jsonb_typeof(new.state->'discussionTopics')='array'
      then new.state->'discussionTopics' else '[]'::jsonb end) with ordinality as q(topic,n)
    where not (new.deleted_topics ? (topic->>'id'));
  new.state:=jsonb_set(new.state,'{discussionTopics}',topics)||jsonb_build_object('discussionTopicsInitialized',true);
  return new;
end $$;
revoke all on function public.voc_filter_deleted_topics() from public,anon,authenticated;
drop trigger if exists voc_keep_deleted_topics on public.voc_room;
create trigger voc_keep_deleted_topics before update of state,deleted_topics on public.voc_room
for each row when (old.state is distinct from new.state or old.deleted_topics is distinct from new.deleted_topics)
execute function public.voc_filter_deleted_topics();

create or replace function public.voc_discussion_delete(p_id text,p_expected bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); actor public.voc_profiles; r public.voc_room;
  topics jsonb; marks jsonb; remaining jsonb; stamp bigint; removed integer;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  if p_id is null or length(p_id) not between 1 and 128 then raise exception 'INVALID_TOPIC'; end if;
  select * into r from public.voc_room where id=1 for update;
  select * into actor from public.voc_profiles where id=u;
  if not found or actor.access_role not in ('owner','deputy') then raise exception 'SETTINGS_FORBIDDEN'; end if;
  -- Idempotent retry after a lost acknowledgement: never delete another topic.
  if r.deleted_topics ? p_id then
    return jsonb_build_object('ok',true,'id',p_id,'alreadyDeleted',true,'stateRevision',r.state_revision);
  end if;
  if p_expected is distinct from r.state_revision then raise exception 'STATE_CONFLICT'; end if;
  if not exists(select 1 from jsonb_array_elements(coalesce(r.state->'discussionTopics','[]')) t where t->>'id'=p_id) then raise exception 'TOPIC_NOT_FOUND'; end if;
  stamp:=floor(extract(epoch from clock_timestamp())*1000);
  select coalesce(jsonb_agg(t order by n),'[]') into topics from
    jsonb_array_elements(r.state->'discussionTopics') with ordinality as q(t,n) where t->>'id'<>p_id;
  select coalesce(jsonb_object_agg(c->>'id',to_jsonb(stamp)),'{}'),count(*)::integer into marks,removed
    from jsonb_array_elements(r.discussions) c where c->>'topicId'=p_id;
  select coalesce(jsonb_agg(c order by n),'[]') into remaining from
    jsonb_array_elements(r.discussions) with ordinality as q(c,n) where c->>'topicId' is distinct from p_id;
  r.deleted_topics:=r.deleted_topics||jsonb_build_object(p_id,stamp);
  -- Retire the reserved automatic fallback as well after deleting the final topic.
  -- Old clients cannot recreate it while new clients honor the initialized flag.
  if jsonb_array_length(topics)=0 then r.deleted_topics:=r.deleted_topics||jsonb_build_object('topic-main',stamp); end if;
  update public.voc_room set state=jsonb_set(state,'{discussionTopics}',topics),
    deleted_topics=r.deleted_topics,discussions=remaining,deleted_disc=deleted_disc||marks,
    revision=revision+1,state_revision=state_revision+1 where id=1 returning state_revision into p_expected;
  return jsonb_build_object('ok',true,'id',p_id,'removedComments',removed,'stateRevision',p_expected);
end $$;
revoke all on function public.voc_discussion_delete(text,bigint) from public,anon,authenticated;
grant execute on function public.voc_discussion_delete(text,bigint) to authenticated;
commit;
