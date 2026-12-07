-- Support tables and RPC for notifications, newsroom dashboard and timed announcements.
create table if not exists voc_private.editorial_notifications (
 id uuid primary key default gen_random_uuid(),recipient_id uuid not null references public.voc_profiles(id) on delete cascade,
 suggestion_id uuid not null references voc_private.post_suggestions(id) on delete cascade,
 kind text not null,comment text not null default '',created_at timestamptz not null default now(),read_at timestamptz
);
alter table voc_private.editorial_notifications add column if not exists comment text not null default '';
create index if not exists editorial_notifications_recipient on voc_private.editorial_notifications(recipient_id,created_at desc);
alter table voc_private.editorial_notifications enable row level security;
revoke all on voc_private.editorial_notifications from public,anon,authenticated;

create or replace function voc_private.notify_suggestion() returns trigger
language plpgsql security definer set search_path='' as $$
declare previous text;notice text;
begin
 previous:=case when TG_OP='INSERT' then '' else OLD.status end;
 if NEW.status='draft' or NEW.status=previous then return NEW;end if;
 notice:=case NEW.status when 'pending' then 'submitted' when 'ready' then 'ready' when 'returned' then 'returned' when 'rejected' then 'rejected' when 'published' then 'published' end;
 if notice is not null then
  insert into voc_private.editorial_notifications(recipient_id,suggestion_id,kind,comment) values(NEW.author_id,NEW.id,notice,case when NEW.status='pending' then '' else NEW.comment end);
 end if;
 if NEW.status='pending' then
  insert into voc_private.editorial_notifications(recipient_id,suggestion_id,kind)
   select p.id,NEW.id,'review_needed' from public.voc_profiles p where p.id<>NEW.author_id and p.access_role in ('owner','deputy','editor','moderator');
 end if;
 return NEW;
end $$;
revoke all on function voc_private.notify_suggestion() from public,anon,authenticated;
drop trigger if exists voc_suggestion_notifications on voc_private.post_suggestions;
create trigger voc_suggestion_notifications after insert or update of status on voc_private.post_suggestions for each row execute function voc_private.notify_suggestion();

create or replace function public.voc_editorial(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();p public.voc_profiles;r public.voc_room;staff boolean;editor boolean;rows jsonb;counts jsonb;ai jsonb:='[]';ai_config jsonb:='{}';unread bigint;stamp bigint;a jsonb;expiry bigint;
begin
 if u is null then raise exception 'LOGIN_REQUIRED';end if;
 select * into r from public.voc_room where id=1 for update;
 select * into p from public.voc_profiles where id=u;
 if not found then raise exception 'PROFILE_REQUIRED';end if;
 if coalesce(r.state->'bannedUsers','{}') ? ('acc:'||u::text) and p.access_role not in ('owner','deputy') then raise exception 'BANNED';end if;
 staff:=p.access_role in ('owner','deputy','editor','moderator');editor:=p.access_role in ('owner','deputy','editor');
 if p_action='version' then return jsonb_build_object('version',1);end if;
 if p_action in ('notifications','notification_read') then
  -- Recheck proposal visibility now: demoted staff must not retain private titles.
  if p_action='notification_read' then
   update voc_private.editorial_notifications n set read_at=coalesce(read_at,now())
    where recipient_id=u and ((p_data->>'all')='true' or n.id=(p_data->>'id')::uuid)
     and exists(select 1 from voc_private.post_suggestions j where j.id=n.suggestion_id and (j.author_id=u or (staff and j.status<>'draft')));
  end if;
  delete from voc_private.editorial_notifications where recipient_id=u and read_at is not null and created_at<now()-interval '90 days';
  select count(*) into unread from voc_private.editorial_notifications n join voc_private.post_suggestions j on j.id=n.suggestion_id
   where n.recipient_id=u and n.read_at is null and (j.author_id=u or (staff and j.status<>'draft'));
  rows:='[]';
  if p_data->>'preview'='true' then
   select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),'[]') into rows from (
    select n.id,n.kind,n.comment,n.read_at,n.created_at,n.suggestion_id,j.payload->>'title' as title
     from voc_private.editorial_notifications n join voc_private.post_suggestions j on j.id=n.suggestion_id
     where n.recipient_id=u and (j.author_id=u or (staff and j.status<>'draft')) order by n.created_at desc,n.id limit 30
   ) q;
  end if;
  return jsonb_build_object('unread',unread,'items',rows);
 elsif p_action='dashboard' then
  if not staff then raise exception 'EDITORIAL_REQUIRED';end if;
  select coalesce(jsonb_object_agg(status,n),'{}') into counts from (select status,count(*) n from voc_private.post_suggestions where status<>'draft' group by status) q;
  select coalesce(jsonb_agg(to_jsonb(q) order by updated_at desc,id),'[]') into rows from (
   select id,payload->>'title' as title,status,author_name,byline_mode,updated_at from voc_private.post_suggestions
    where status in ('pending','ready','returned') order by updated_at desc,id limit 20
  ) q;
  if editor and to_regclass('voc_private.ai_items') is not null then
   execute $ai$select coalesce(jsonb_agg(to_jsonb(q) order by target_date nulls last,updated_at desc),'[]') from (
    select id,kind,status,target_date,body->>'title' as title,left(notes,300) as notes,updated_at
    from voc_private.ai_items where (kind='rp' and target_date between (now() at time zone 'Europe/Moscow')::date and (now() at time zone 'Europe/Moscow')::date+13)
     or (kind='assistant' and status<>'published' and ($1 in ('owner','deputy') or owner_id=$2))
    order by target_date nulls last,updated_at desc limit 30) q$ai$ into ai using p.access_role,u;
   execute 'select jsonb_build_object(''enabled'',enabled,''autoPublish'',auto_publish,''lastError'',last_error,''used'',used,''dailyLimit'',daily_limit) from voc_private.ai_config where id=1' into ai_config;
  end if;
  return jsonb_build_object('counts',counts,'proposals',rows,'ai',ai,'aiConfig',coalesce(ai_config,'{}'),'aiAvailable',editor and to_regclass('voc_private.ai_items') is not null,'announcement',r.state->'announcement');
 elsif p_action in ('announcement_save','announcement_clear') then
  if not editor then raise exception 'EDITOR_REQUIRED';end if;
  if jsonb_typeof(r.state->'articles') is distinct from 'object' then raise exception 'SUGGESTION_SITE_NOT_READY';end if;
  if p_data->>'requestId' is null then raise exception 'EDITORIAL_INVALID';end if;
  a:=coalesce(r.state->'announcement','{}');
  if a->>'requestId'=p_data->>'requestId' then return a;end if;
  if coalesce((a->>'revision')::bigint,0) is distinct from (p_data->>'revision')::bigint then raise exception 'ANNOUNCEMENT_CONFLICT';end if;
  stamp:=floor(extract(epoch from clock_timestamp())*1000);
  if p_action='announcement_save' then
   expiry:=(p_data->>'expiresAt')::bigint;
   if char_length(trim(coalesce(p_data->>'title',''))) not between 3 and 120 or char_length(trim(coalesce(p_data->>'text',''))) not between 1 and 1200
    or expiry is null or expiry<=stamp or expiry>stamp+7776000000 then raise exception 'ANNOUNCEMENT_INVALID';end if;
   a:=jsonb_build_object('title',trim(p_data->>'title'),'text',trim(p_data->>'text'),'expiresAt',expiry,'revision',coalesce((a->>'revision')::bigint,0)+1,'requestId',p_data->>'requestId');
  else a:=jsonb_build_object('title','','text','','expiresAt',0,'revision',coalesce((a->>'revision')::bigint,0)+1,'requestId',p_data->>'requestId');end if;
  update public.voc_room set state=jsonb_set(r.state,'{announcement}',a)||jsonb_build_object('updatedAt',stamp),state_revision=state_revision+1,revision=revision+1 where id=1;
  return a;
 else raise exception 'EDITORIAL_INVALID';end if;
end $$;
revoke all on function public.voc_editorial(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_editorial(text,jsonb) to authenticated;
