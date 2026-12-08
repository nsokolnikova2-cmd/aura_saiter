-- Private user submissions and moderation queue. Run AFTER schema.sql and roles.sql.
-- No changes to existing posts, roles, AI functions, Worker, secrets or cron.
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;
create table if not exists voc_private.post_suggestions (
 id uuid primary key,
 author_id uuid not null references public.voc_profiles(id) on delete cascade,
 author_name text not null,
 payload jsonb not null,
 status text not null default 'pending' check(status in ('draft','pending','ready','returned','rejected','published','withdrawn','deleted')),
 revision bigint not null default 1,
 comment text not null default '',
 reviewer_id uuid references public.voc_profiles(id) on delete set null,
 post_id text,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);

-- Day-30 workflow additions are additive and preserve existing submissions.
alter table voc_private.post_suggestions add column if not exists draft jsonb;
alter table voc_private.post_suggestions add column if not exists byline_mode text not null default 'editorial' check(byline_mode in ('named','editorial'));
alter table voc_private.post_suggestions add column if not exists submitted_at timestamptz;
alter table voc_private.post_suggestions add column if not exists last_submitted_at timestamptz;
alter table voc_private.post_suggestions add column if not exists last_request_id uuid;
alter table voc_private.post_suggestions drop constraint if exists post_suggestions_status_check;
alter table voc_private.post_suggestions add constraint post_suggestions_status_check check(status in ('draft','pending','ready','returned','rejected','published','withdrawn','deleted'));
update voc_private.post_suggestions set submitted_at=created_at,last_submitted_at=coalesce(last_submitted_at,created_at) where submitted_at is null and status<>'draft';

create index if not exists post_suggestions_author_time on voc_private.post_suggestions(author_id,created_at desc);
create index if not exists post_suggestions_status_time on voc_private.post_suggestions(status,created_at desc);
create table if not exists voc_private.post_suggestion_audit (
 id bigint generated always as identity primary key,
 suggestion_id uuid not null references voc_private.post_suggestions(id) on delete cascade,
 actor_id uuid references public.voc_profiles(id) on delete set null,
 action text not null,created_at timestamptz not null default now()
);
alter table voc_private.post_suggestions enable row level security;
alter table voc_private.post_suggestion_audit enable row level security;
revoke all on voc_private.post_suggestions,voc_private.post_suggestion_audit from public,anon,authenticated;

create or replace function voc_private.suggestion_escape(t text) returns text
language sql immutable set search_path='' as $$
 select replace(replace(replace(replace(replace(coalesce(t,''),'&','&amp;'),'<','&lt;'),'>','&gt;'),'"','&quot;'),'''','&#39;')
$$;
create or replace function voc_private.suggestion_payload(b jsonb,s jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare x jsonb;section_id text;
begin
 if jsonb_typeof(b) is distinct from 'object'
  or jsonb_typeof(b->'title') is distinct from 'string' or char_length(trim(b->>'title')) not between 3 and 180
  or (b ? 'lead' and jsonb_typeof(b->'lead') is distinct from 'string') or char_length(coalesce(b->>'lead',''))>800
  or jsonb_typeof(b->'paragraphs') is distinct from 'array' then raise exception 'SUGGESTION_INVALID';end if;
 if jsonb_array_length(b->'paragraphs') not between 1 and 12 then raise exception 'SUGGESTION_INVALID';end if;
 for x in select value from jsonb_array_elements(b->'paragraphs') loop
  if jsonb_typeof(x) is distinct from 'string' or char_length(trim(x#>>'{}')) not between 1 and 2500 then raise exception 'SUGGESTION_INVALID';end if;
 end loop;
 section_id:=b->>'sectionId';
 if section_id is null or section_id in ('main','archive') or not exists(select 1 from jsonb_array_elements(coalesce(s->'navItems','[]')) n where n->>'id'=section_id) then raise exception 'SUGGESTION_SECTION_INVALID';end if;
 return jsonb_build_object('title',trim(b->>'title'),'lead',trim(coalesce(b->>'lead','')),'sectionId',section_id,'paragraphs',b->'paragraphs');
end $$;
revoke all on function voc_private.suggestion_escape(text),voc_private.suggestion_payload(jsonb,jsonb) from public,anon,authenticated;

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
commit;
select 'post-suggestions-ready' as result;
