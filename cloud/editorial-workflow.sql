-- Upgrade installed post suggestions: notifications, drafts, revisions, bylines and announcements.
-- Existing posts, roles, AI queue, Worker, secrets, JWT and cron stay unchanged.
begin;
do $$ begin
 if to_regclass('voc_private.post_suggestions') is null then
  raise exception 'Install post-suggestions.sql before this upgrade.';
 end if;
 perform 1 from public.voc_room where id=1 for update;
end $$;
-- Day-30 workflow additions are additive and preserve existing submissions.
alter table voc_private.post_suggestions add column if not exists draft jsonb;
alter table voc_private.post_suggestions add column if not exists byline_mode text not null default 'editorial' check(byline_mode in ('named','editorial'));
alter table voc_private.post_suggestions add column if not exists submitted_at timestamptz;
alter table voc_private.post_suggestions add column if not exists last_submitted_at timestamptz;
alter table voc_private.post_suggestions add column if not exists last_request_id uuid;
alter table voc_private.post_suggestions drop constraint if exists post_suggestions_status_check;
alter table voc_private.post_suggestions add constraint post_suggestions_status_check check(status in ('draft','pending','ready','returned','rejected','published','withdrawn','deleted'));
update voc_private.post_suggestions set submitted_at=created_at,last_submitted_at=coalesce(last_submitted_at,created_at) where submitted_at is null and status<>'draft';


create or replace function public.voc_post_suggestions(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();p public.voc_profiles;r public.voc_room;j voc_private.post_suggestions;
 staff boolean;editor boolean;b jsonb;rows jsonb;pid text;stamp bigint;paras jsonb;article jsonb;section_label text;offset_n integer;byline text;d jsonb;
begin
 if u is null then raise exception 'LOGIN_REQUIRED';end if;
 -- Serialize submissions, moderation and publication against the same canonical room.
 select * into r from public.voc_room where id=1 for update;
 select * into p from public.voc_profiles where id=u;
 if not found then raise exception 'PROFILE_REQUIRED';end if;
 if coalesce(r.state->'bannedUsers','{}') ? ('acc:'||u::text) and p.access_role not in ('owner','deputy') then raise exception 'BANNED';end if;
 staff:=p.access_role in ('owner','deputy','editor','moderator');
 editor:=p.access_role in ('owner','deputy','editor');
 if p_action='version' then return jsonb_build_object('version',2);
 elsif p_action='draft_save' then
  byline:=coalesce(p_data->>'byline_mode','editorial');d:=p_data->'draft';
  if byline not in ('named','editorial') or jsonb_typeof(d) is distinct from 'object'
   or char_length(coalesce(d->>'title',''))>180 or char_length(coalesce(d->>'lead',''))>800 or char_length(coalesce(d->>'body',''))>30000 or char_length(coalesce(d->>'sectionId',''))>128
   or p_data->>'id' is null then raise exception 'SUGGESTION_INVALID';end if;
  d:=jsonb_build_object('title',coalesce(d->>'title',''),'lead',coalesce(d->>'lead',''),'body',coalesce(d->>'body',''),'sectionId',coalesce(d->>'sectionId',''));
  select * into j from voc_private.post_suggestions where id=(p_data->>'id')::uuid for update;
  if found then
   if j.author_id<>u or j.status<>'draft' then raise exception 'SUGGESTION_NOT_FOUND';end if;
   if j.draft=d and j.byline_mode=byline then return to_jsonb(j)-'reviewer_id';end if;
   if j.revision is distinct from (p_data->>'revision')::bigint then raise exception 'SUGGESTION_CONFLICT';end if;
   update voc_private.post_suggestions set draft=d,byline_mode=byline,revision=revision+1,updated_at=now() where id=j.id returning * into j;
  else
   if (select count(*) from voc_private.post_suggestions where author_id=u and status='draft')>=10 then raise exception 'SUGGESTION_DRAFT_LIMIT';end if;
   insert into voc_private.post_suggestions(id,author_id,author_name,payload,draft,status,byline_mode) values((p_data->>'id')::uuid,u,p.username,'{}',d,'draft',byline) returning * into j;
  end if;
  return to_jsonb(j)-'reviewer_id';
 elsif p_action='list' then
  if p_data->>'scope'='all' and not staff then raise exception 'SUGGESTION_REVIEW_REQUIRED';end if;
  offset_n:=greatest(0,least(100000,coalesce((p_data->>'offset')::integer,0)));
  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),'[]') into rows from (
   select id,author_id,author_name,payload,draft,byline_mode,status,revision,comment,post_id,created_at,updated_at from voc_private.post_suggestions
   where status<>'deleted' and (author_id=u or (staff and p_data->>'scope'='all' and status<>'draft'))
    and (coalesce(p_data->>'scope','mine')<>'all' or status<>'draft')
    and (coalesce(p_data->>'status','')='' or status=p_data->>'status')
   order by created_at desc,id offset offset_n limit 20
  ) q;
  return jsonb_build_object('items',rows,'offset',offset_n);
 elsif p_action='submit' then
  b:=voc_private.suggestion_payload(p_data->'payload',r.state);byline:=coalesce(p_data->>'byline_mode','editorial');
  if byline not in ('named','editorial') then raise exception 'SUGGESTION_INVALID';end if;
  select * into j from voc_private.post_suggestions where id=(p_data->>'id')::uuid for update;
  if found then
   if j.author_id<>u then raise exception 'SUGGESTION_NOT_FOUND';end if;
   if j.status<>'draft' then
    if j.payload is distinct from b or j.byline_mode<>byline then raise exception 'SUGGESTION_CONFLICT';end if;
    return to_jsonb(j)-'reviewer_id';
   end if;
   if j.revision is distinct from (p_data->>'revision')::bigint then raise exception 'SUGGESTION_CONFLICT';end if;
  end if;
  if p_data->>'id' is null then raise exception 'SUGGESTION_INVALID';end if;
  if exists(select 1 from voc_private.post_suggestions where author_id=u and last_submitted_at>now()-interval '30 seconds') then raise exception 'SUGGESTION_COOLDOWN';end if;
  if (select count(*) from voc_private.post_suggestions where author_id=u and submitted_at>now()-interval '24 hours')>=5
   or (select count(*) from voc_private.post_suggestions where author_id=u and status in ('pending','ready'))>=3 then raise exception 'SUGGESTION_LIMIT';end if;
  if j.id is not null then
   update voc_private.post_suggestions set payload=b,draft=null,status='pending',byline_mode=byline,submitted_at=now(),last_submitted_at=now(),revision=revision+1,updated_at=now() where id=j.id returning * into j;
  else
   insert into voc_private.post_suggestions(id,author_id,author_name,payload,byline_mode,submitted_at,last_submitted_at) values((p_data->>'id')::uuid,u,p.username,b,byline,now(),now()) returning * into j;
  end if;
 else
  select * into j from voc_private.post_suggestions where id=(p_data->>'id')::uuid for update;
  if not found or (j.author_id<>u and (not staff or j.status='draft')) then raise exception 'SUGGESTION_NOT_FOUND';end if;
  if p_action='get' then if j.status='deleted' then raise exception 'SUGGESTION_NOT_FOUND';end if;return to_jsonb(j)-'reviewer_id';end if;
  if p_action='draft_delete' then
   if j.author_id<>u or j.status<>'draft' then raise exception 'SUGGESTION_NOT_FOUND';end if;
   if j.revision is distinct from (p_data->>'revision')::bigint then raise exception 'SUGGESTION_CONFLICT';end if;
   delete from voc_private.post_suggestions where id=j.id;return jsonb_build_object('ok',true);
  elsif p_action='resubmit' then
   if j.author_id<>u then raise exception 'SUGGESTION_NOT_FOUND';end if;
   b:=voc_private.suggestion_payload(p_data->'payload',r.state);byline:=coalesce(p_data->>'byline_mode',j.byline_mode);
   if byline not in ('named','editorial') or p_data->>'requestId' is null then raise exception 'SUGGESTION_INVALID';end if;
   if j.last_request_id=(p_data->>'requestId')::uuid and j.payload=b and j.byline_mode=byline then return to_jsonb(j)-'reviewer_id';end if;
   if j.status<>'returned' then raise exception 'SUGGESTION_FINAL';end if;
   if j.revision is distinct from (p_data->>'revision')::bigint then raise exception 'SUGGESTION_CONFLICT';end if;
   if exists(select 1 from voc_private.post_suggestions where author_id=u and last_submitted_at>now()-interval '30 seconds') then raise exception 'SUGGESTION_COOLDOWN';end if;
   if (select count(*) from voc_private.post_suggestions where author_id=u and status in ('pending','ready'))>=3 then raise exception 'SUGGESTION_LIMIT';end if;
   update voc_private.post_suggestions set payload=b,byline_mode=byline,status='pending',last_submitted_at=now(),last_request_id=(p_data->>'requestId')::uuid,revision=revision+1,updated_at=now() where id=j.id returning * into j;
   insert into voc_private.post_suggestion_audit(suggestion_id,actor_id,action) values(j.id,u,p_action);
   return to_jsonb(j)-'reviewer_id';
  end if;
  if not staff then raise exception 'SUGGESTION_REVIEW_REQUIRED';end if;
  if p_action in ('save','publish') and not editor then raise exception 'EDITOR_REQUIRED';end if;
  -- Lost publish responses and repeated clicks cannot create a second article.
  if p_action='publish' and j.status='published' then return to_jsonb(j)-'reviewer_id';end if;
  if j.revision is distinct from (p_data->>'revision')::bigint then raise exception 'SUGGESTION_CONFLICT';end if;
  if j.status not in ('pending','ready') then raise exception 'SUGGESTION_FINAL';end if;
  if char_length(coalesce(p_data->>'comment',''))>2000 then raise exception 'SUGGESTION_INVALID';end if;
  if p_action in ('save','publish') then
   if j.status='rejected' then raise exception 'SUGGESTION_FINAL';end if;
   b:=voc_private.suggestion_payload(p_data->'payload',r.state);
   update voc_private.post_suggestions set payload=b,comment=coalesce(p_data->>'comment',comment),reviewer_id=u,revision=revision+1,updated_at=now() where id=j.id returning * into j;
   if p_action='publish' then
    if jsonb_typeof(r.state->'articles') is distinct from 'object' then raise exception 'SUGGESTION_SITE_NOT_READY';end if;
    pid:='suggested-'||j.id::text;stamp:=floor(extract(epoch from clock_timestamp())*1000);
    select coalesce(jsonb_agg(to_jsonb(voc_private.suggestion_escape(value#>>'{}')) order by ord),'[]') into paras from jsonb_array_elements(b->'paragraphs') with ordinality a(value,ord);
    select n->>'label' into section_label from jsonb_array_elements(r.state->'navItems') n where n->>'id'=b->>'sectionId' limit 1;
    article:=jsonb_build_object('id',pid,'title',b->>'title','lead',b->>'lead','paragraphs',paras,'sectionId',b->>'sectionId',
     'createdAt',stamp,'newsPriority','normal','badge','НОВОСТИ','categoryLine',coalesce(section_label,'НОВОСТИ ГАЛАКТИКИ'),
     'bannerImage','','inlineImages','[]'::jsonb,'videos','[]'::jsonb,'docs','[]'::jsonb,
     'suggestionId',j.id,'bylineMode',j.byline_mode,'author',case when j.byline_mode='named' then j.author_name else 'Редакция Голоса Корусанта' end,
     'issuePoll',jsonb_build_object('id','poll-'||pid,'title','ОПРОС','question','Как вы оцениваете событие?','leftLabel','Поддерживаю','rightLabel','Есть вопросы','baseLeft',0,'baseRight',0));
    if j.byline_mode='named' then article:=article||jsonb_build_object('suggestionAuthorId',j.author_id);end if;
    r.state:=jsonb_set(r.state,'{articles}',r.state->'articles'||jsonb_build_object(pid,article));
    r.state:=jsonb_set(r.state,'{postOrder}',jsonb_build_array(pid)||coalesce(r.state->'postOrder','[]'));
    update public.voc_room set state=r.state||jsonb_build_object('updatedAt',stamp),state_revision=state_revision+1,revision=revision+1 where id=1;
    update voc_private.post_suggestions set status='published',post_id=pid where id=j.id returning * into j;
   end if;
  elsif p_action in ('ready','reject','return') then
   if p_action in ('reject','return') and char_length(trim(coalesce(p_data->>'comment','')))=0 then raise exception 'SUGGESTION_REASON_REQUIRED';end if;
   update voc_private.post_suggestions set status=case when p_action='ready' then 'ready' when p_action='return' then 'returned' else 'rejected' end,
    comment=coalesce(p_data->>'comment',''),reviewer_id=u,revision=revision+1,updated_at=now() where id=j.id returning * into j;
  else raise exception 'SUGGESTION_INVALID_ACTION';end if;
 end if;
 insert into voc_private.post_suggestion_audit(suggestion_id,actor_id,action) values(j.id,u,p_action);
 return to_jsonb(j)-'reviewer_id';
end $$;
revoke all on function public.voc_post_suggestions(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_post_suggestions(text,jsonb) to authenticated;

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
select 'editorial-workflow-ready' as result;
