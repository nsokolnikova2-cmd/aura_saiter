-- Delete only the signed-in user's notifications. Proposals and posts are untouched.
begin;
create or replace function public.voc_notification_delete(p_id uuid default null,p_all boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();removed integer;
begin
 if u is null then raise exception 'LOGIN_REQUIRED';end if;
 if not exists(select 1 from public.voc_profiles where id=u) then raise exception 'PROFILE_REQUIRED';end if;
 if p_all is not true and p_id is null then raise exception 'EDITORIAL_INVALID';end if;
 delete from voc_private.editorial_notifications
 where recipient_id=u and (p_all is true or id=p_id);
 get diagnostics removed=row_count;
 return jsonb_build_object('ok',true,'removed',removed);
end $$;
revoke all on function public.voc_notification_delete(uuid,boolean) from public,anon,authenticated;
grant execute on function public.voc_notification_delete(uuid,boolean) to authenticated;
commit;
select 'notification-delete-ready' as result;
