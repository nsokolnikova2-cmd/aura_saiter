-- Multi-option polls. Install AFTER roles.sql, characters.sql (if used),
-- and any older installer replacing voc_apply. Safe to run repeatedly.
-- Existing accounts, characters, articles and votes are preserved.
begin;
do $$ begin
  if to_regprocedure('public.voc_access_me()') is null then
    raise exception 'Install cloud/roles.sql before polls-upgrade.sql';
  end if;
end $$;

create or replace function public.voc_poll_vote(p_event jsonb,p_expected bigint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid(); p public.voc_profiles; r public.voc_room;
  mid text:=p_event->>'msgId'; target text:=p_event->>'pollId'; choice text:=p_event->>'choice';
  poll jsonb; options jsonb; item jsonb;
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  if jsonb_typeof(p_event) is distinct from 'object' or p_event->>'type' is distinct from 'vote'
    or mid is null or char_length(mid) not between 1 and 128
    or octet_length(p_event::text)>4096 then raise exception 'INVALID_VOTE'; end if;
  select * into r from public.voc_room where id=1 for update;
  if not found then raise exception 'POLL_NOT_FOUND'; end if;
  select * into p from public.voc_profiles where id=u;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  -- A committed request may be replayed after a lost ACK, even after poll editing.
  if exists(select 1 from public.voc_receipts where user_id=u and msg_id=mid) then
    return jsonb_build_object('ok',true,'msgId',mid,'stateRevision',r.state_revision);
  end if;
  if coalesce(r.state->'bannedUsers','{}') ? ('acc:'||u::text)
    and p.access_role not in ('owner','deputy') then raise exception 'BANNED'; end if;
  if target is null or char_length(target) not between 1 and 128 then raise exception 'INVALID_VOTE'; end if;
  select value->'issuePoll' into poll from jsonb_each(coalesce(r.state->'articles','{}'))
    where value->'issuePoll'->>'id'=target limit 1;
  -- Legacy articles without an explicit poll get deterministic, separate IDs.
  if poll is null then
    select (coalesce(r.state->'poll','{}') || jsonb_build_object('id',target)) into poll
    from jsonb_each(coalesce(r.state->'articles','{}'))
    where value->'issuePoll' is null and target='poll-'||key limit 1;
  end if;
  if poll is null then raise exception 'POLL_NOT_FOUND'; end if;
  if jsonb_typeof(poll->'options')='array' then
    options:=poll->'options';
    if jsonb_array_length(options) not between 2 and 10 then raise exception 'INVALID_VOTE'; end if;
  else
    options:='[{"id":"left"},{"id":"right"}]';
  end if;
  if choice is not null and (jsonb_typeof(p_event->'choice')<>'string'
    or not exists(select 1 from jsonb_array_elements(options) o where o->>'id'=choice))
    then raise exception 'INVALID_VOTE'; end if;
  -- The authenticated ACCOUNT is the key; voterId and characterId are never trusted.
  item:=coalesce(r.votes->target,'{}')-u::text;
  if choice is not null then item:=item||jsonb_build_object(u::text,choice); end if;
  update public.voc_room set votes=coalesce(votes,'{}')||jsonb_build_object(target,item),revision=revision+1 where id=1;
  insert into public.voc_receipts(user_id,msg_id) values(u,mid);
  return jsonb_build_object('ok',true,'msgId',mid,'stateRevision',r.state_revision);
end $$;

-- Keep the installed message/character/role pipeline intact; intercept votes only.
do $$ begin
  if to_regprocedure('public.voc_apply_before_polls(jsonb,bigint)') is null then
    alter function public.voc_apply(jsonb,bigint) rename to voc_apply_before_polls;
  end if;
end $$;
revoke all on function public.voc_apply_before_polls(jsonb,bigint) from public,anon,authenticated;
create or replace function public.voc_apply(p_event jsonb,p_expected bigint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_event->>'type'='vote' then return public.voc_poll_vote(p_event,p_expected); end if;
  return public.voc_apply_before_polls(p_event,p_expected);
end $$;
revoke all on function public.voc_poll_vote(jsonb,bigint),public.voc_apply(jsonb,bigint) from public,anon,authenticated;
grant execute on function public.voc_poll_vote(jsonb,bigint),public.voc_apply(jsonb,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
