-- Small saves: the editor sends ONLY what changed (changed/new articles, removed article ids,
-- changed site settings) instead of the whole site. Fixes PACKET_TOO_LARGE on big sites.
-- Same rules as the original state commit in roles.sql: editors/deputies/owner only, bans,
-- editor allowlist, revision conflicts, duplicate protection (voc_receipts). Repeatable.
-- Old full-snapshot saves through voc_apply keep working unchanged.
begin;
do $$ begin
 if to_regprocedure('public.voc_access_me()') is null then raise exception 'Install roles.sql first';end if;
end $$;

create or replace function public.voc_state_patch(p_event jsonb,p_expected bigint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();p public.voc_profiles;r public.voc_room;
 t text:=p_event->>'type';mid text:=p_event->>'msgId';patch jsonb:=p_event->'statePatch';
 s jsonb;arts jsonb;stamp bigint;
 allow text[]:=array['articles','postOrder','activeArticleId','broadcastRequestId','broadcastSeq','sidebarItems','otherHeadlines','alsoInNews','poll','tickerItems','updatedAt','pinHash','allowGuestEdit'];
begin
 if u is null then raise exception 'LOGIN_REQUIRED';end if;
 if mid is null or length(mid) not between 1 and 128 then raise exception 'INVALID_ID';end if;
 if t not in ('state_commit','state_live') then raise exception 'UNSUPPORTED_EVENT';end if;
 if octet_length(p_event::text)>2500000 then raise exception 'PACKET_TOO_LARGE';end if;
 if jsonb_typeof(patch) is distinct from 'object'
  or jsonb_typeof(coalesce(patch->'top','{}')) is distinct from 'object'
  or jsonb_typeof(coalesce(patch->'drop','[]')) is distinct from 'array'
  or jsonb_typeof(coalesce(patch->'articles','{}')) is distinct from 'object'
  or jsonb_typeof(coalesce(patch->'removed','[]')) is distinct from 'array'
  or coalesce(patch->'top','{}') ? 'articles'
  or exists(select 1 from jsonb_array_elements(coalesce(patch->'drop','[]')||coalesce(patch->'removed','[]')) x where jsonb_typeof(x) is distinct from 'string')
  then raise exception 'INVALID_STATE';end if;
 -- Single room lock, same order as every other editorial operation.
 select * into r from public.voc_room where id=1 for update;
 select * into p from public.voc_profiles where id=u;
 if not found then raise exception 'PROFILE_REQUIRED';end if;
 if exists(select 1 from public.voc_receipts where user_id=u and msg_id=mid) then
  return jsonb_build_object('ok',true,'msgId',mid,'stateRevision',r.state_revision);
 end if;
 if coalesce(r.state->'bannedUsers','{}'::jsonb) ? ('acc:'||u::text) and not p.is_admin then raise exception 'BANNED';end if;
 if p.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
 if p_expected is distinct from r.state_revision then raise exception 'STATE_CONFLICT';end if;
 -- Rebuild the full next state from the CURRENT server state plus the changes.
 s:=coalesce(r.state,'{}');
 s:=(s-coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(patch->'drop','[]')) x),'{}'::text[]))||coalesce(patch->'top','{}');
 arts:=coalesce(r.state->'articles','{}');
 if jsonb_typeof(arts) is distinct from 'object' then arts:='{}';end if;
 arts:=(arts-coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(patch->'removed','[]')) x),'{}'::text[]))||coalesce(patch->'articles','{}');
 s:=jsonb_set(s,'{articles}',arts);
 if jsonb_typeof(s->'articles') is distinct from 'object' or jsonb_typeof(s->'postOrder') is distinct from 'array'
  or coalesce((s->>'version')::integer,0)<4 then raise exception 'INVALID_STATE';end if;
 if p.access_role='editor' and (s-allow) is distinct from (coalesce(r.state,'{}')-allow) then raise exception 'SETTINGS_FORBIDDEN';end if;
 if p.access_role='editor' then s:=jsonb_set(s,'{bannedUsers}',coalesce(r.state->'bannedUsers','{}'));end if;
 stamp:=floor(extract(epoch from clock_timestamp())*1000);
 -- The old PIN is NOT an authorization mechanism and must not be exposed.
 s:=(s-'pinHash')||jsonb_build_object('updatedAt',stamp,'allowGuestEdit',false);
 update public.voc_room set state=s,state_revision=state_revision+1,revision=revision+1 where id=1 returning * into r;
 insert into public.voc_receipts(user_id,msg_id) values(u,mid);
 return jsonb_build_object('ok',true,'msgId',mid,'stateRevision',r.state_revision);
end $$;
revoke all on function public.voc_state_patch(jsonb,bigint) from public,anon,authenticated;
grant execute on function public.voc_state_patch(jsonb,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
