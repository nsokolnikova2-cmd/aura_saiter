-- Withdraw/delete proposals only; published articles are never removed by this RPC.
begin;
alter table voc_private.post_suggestions drop constraint if exists post_suggestions_status_check;
alter table voc_private.post_suggestions add constraint post_suggestions_status_check
 check(status in ('draft','pending','ready','returned','rejected','published','withdrawn','deleted'));
create or replace function public.voc_suggestion_lifecycle(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();p public.voc_profiles;r public.voc_room;j voc_private.post_suggestions;
 staff boolean;rows jsonb;offset_n integer;
begin
 if u is null then raise exception 'LOGIN_REQUIRED';end if;
 select * into r from public.voc_room where id=1 for update;
 select * into p from public.voc_profiles where id=u;
 if not found then raise exception 'PROFILE_REQUIRED';end if;
 if coalesce(r.state->'bannedUsers','{}') ? ('acc:'||u::text) and p.access_role not in ('owner','deputy') then raise exception 'BANNED';end if;
 staff:=p.access_role in ('owner','deputy','editor','moderator');
 if p_action='list' then
  if p_data->>'scope'='all' and not staff then raise exception 'SUGGESTION_REVIEW_REQUIRED';end if;
  offset_n:=greatest(0,least(100000,coalesce((p_data->>'offset')::integer,0)));
  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),'[]') into rows from (
   select id,author_id,author_name,payload,draft,byline_mode,status,revision,comment,post_id,created_at,updated_at
   from voc_private.post_suggestions where status<>'deleted'
    and (author_id=u or (staff and p_data->>'scope'='all' and status<>'draft'))
    and (coalesce(p_data->>'scope','mine')<>'all' or status<>'draft')
    and (coalesce(p_data->>'status','')='' or status=p_data->>'status')
   order by created_at desc,id offset offset_n limit 20
  ) q;
  return jsonb_build_object('items',rows,'offset',offset_n);
 end if;
 select * into j from voc_private.post_suggestions where id=(p_data->>'id')::uuid for update;
 if not found or (j.author_id<>u and (not staff or j.status='draft')) then raise exception 'SUGGESTION_NOT_FOUND';end if;
 if p_action='get' then
  if j.status='deleted' then raise exception 'SUGGESTION_NOT_FOUND';end if;
  return to_jsonb(j)-'reviewer_id';
 end if;
 if p_action not in ('withdraw','delete') then raise exception 'SUGGESTION_INVALID_ACTION';end if;
 if p_action='withdraw' and j.author_id<>u then raise exception 'SUGGESTION_NOT_FOUND';end if;
 -- Lost replies may be retried without duplicating audit entries.
 if (p_action='delete' and j.status='deleted') or (p_action='withdraw' and j.status='withdrawn') then
  return jsonb_build_object('id',j.id,'status',j.status,'revision',j.revision);
 end if;
 if j.revision is distinct from (p_data->>'revision')::bigint then raise exception 'SUGGESTION_CONFLICT';end if;
 if p_action='withdraw' and j.status not in ('pending','ready','returned') then raise exception 'SUGGESTION_FINAL';end if;
 if p_action='delete' then
  -- Keep a private tombstone and submission timestamps: deletion cannot reset daily limits.
  update voc_private.post_suggestions set status='deleted',revision=revision+1,updated_at=now() where id=j.id returning * into j;
  delete from voc_private.editorial_notifications where suggestion_id=j.id;
 else
  update voc_private.post_suggestions set status='withdrawn',revision=revision+1,updated_at=now() where id=j.id returning * into j;
  insert into voc_private.editorial_notifications(recipient_id,suggestion_id,kind)
   select n.id,j.id,'withdrawn' from public.voc_profiles n
   where n.id=j.author_id or n.access_role in ('owner','deputy','editor','moderator');
 end if;
 insert into voc_private.post_suggestion_audit(suggestion_id,actor_id,action) values(j.id,u,p_action);
 return jsonb_build_object('id',j.id,'status',j.status,'revision',j.revision);
end $$;
revoke all on function public.voc_suggestion_lifecycle(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_suggestion_lifecycle(text,jsonb) to authenticated;
commit;
select 'suggestion-lifecycle-ready' as result;
