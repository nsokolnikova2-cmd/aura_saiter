-- Scheduled publications. Install AFTER roles.sql, post-suggestions.sql and AI-DRAFTS.
-- Does not alter homepage placement or existing daily AI preparation jobs.
begin;
create table if not exists voc_private.scheduled_publications (
 id uuid primary key,actor_id uuid not null references public.voc_profiles(id) on delete cascade,
 kind text not null check(kind in ('manual','ai','suggestion')),source_id uuid,source_revision bigint,
 payload jsonb not null default '{}',request_hash text not null,title text not null,
 publish_at timestamptz not null,status text not null default 'pending' check(status in ('pending','processing','published','cancelled','failed')),
 revision bigint not null default 1,post_id text,error text not null default '',
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
alter table voc_private.scheduled_publications enable row level security;
revoke all on voc_private.scheduled_publications from public,anon,authenticated;
create index if not exists scheduled_publications_due on voc_private.scheduled_publications(publish_at,id) where status='pending';
create unique index if not exists scheduled_publications_source on voc_private.scheduled_publications(kind,source_id) where status in ('pending','processing');

-- Prevent every old/manual/automatic publication path from bypassing a pending schedule.
create or replace function voc_private.scheduled_source_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if NEW.status='published' and OLD.status is distinct from 'published' and exists(
  select 1 from voc_private.scheduled_publications where kind=case when TG_TABLE_NAME='ai_items' then 'ai' else 'suggestion' end
   and source_id=NEW.id and status in ('pending','failed')) then raise exception 'PUBLICATION_SCHEDULED';end if;
 return NEW;
end $$;
revoke all on function voc_private.scheduled_source_guard() from public,anon,authenticated;
drop trigger if exists voc_scheduled_ai_guard on voc_private.ai_items;
create trigger voc_scheduled_ai_guard before update of status on voc_private.ai_items for each row execute function voc_private.scheduled_source_guard();
drop trigger if exists voc_scheduled_suggestion_guard on voc_private.post_suggestions;
create trigger voc_scheduled_suggestion_guard before update of status on voc_private.post_suggestions for each row execute function voc_private.scheduled_source_guard();

create or replace function public.voc_publications(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor public.voc_profiles;r public.voc_room;q voc_private.scheduled_publications;source_kind text;src uuid;rev bigint;payload jsonb;source_title text;at_time timestamptz;rows jsonb;item voc_private.ai_items;sug voc_private.post_suggestions;job_ready boolean:=false;
begin
 select * into r from public.voc_room where id=1 for update;
 select * into actor from public.voc_profiles where id=auth.uid();
 if not found or actor.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
 if actor.access_role='editor' and coalesce(r.state->'bannedUsers','{}') ? ('acc:'||actor.id::text) then raise exception 'BANNED';end if;
 if to_regclass('cron.job') is not null then execute 'select exists(select 1 from cron.job where jobname=''voc-publications-second'' and active and schedule=''1 second'')' into job_ready;end if;
 if p_action='version' then return jsonb_build_object('version',1,'schedulerReady',job_ready,'resolutionSeconds',1);end if;
 if p_action='list' then
  select coalesce(jsonb_agg(to_jsonb(t) order by t.publish_at,t.id),'[]') into rows from (
   select id,actor_id,kind,source_id,title,publish_at,status,revision,post_id,error,updated_at from voc_private.scheduled_publications
   where (actor_id=actor.id or actor.access_role in ('owner','deputy')) and (status in ('pending','failed') or updated_at>now()-interval '7 days')
   order by publish_at desc,id limit 200) t;
  return jsonb_build_object('items',rows,'schedulerReady',job_ready);
 end if;
 if octet_length(p_data::text)>2000000 then raise exception 'PUBLICATION_TOO_LARGE';end if;
 if p_action in ('cancel','reschedule') then
  select * into q from voc_private.scheduled_publications where id=(p_data->>'id')::uuid for update;
  if not found or (q.actor_id<>actor.id and actor.access_role not in ('owner','deputy')) then raise exception 'PUBLICATION_NOT_FOUND';end if;
  if q.revision is distinct from (p_data->>'revision')::bigint then raise exception 'PUBLICATION_CONFLICT';end if;
  if q.status not in ('pending','failed') then raise exception 'PUBLICATION_FINAL';end if;
  if p_action='cancel' then
   -- An RP cancellation must not fall back to the old daily automatic release.
   if q.kind='ai' then
    select * into item from voc_private.ai_items where id=q.source_id for update;
    if item.kind='rp' and item.status<>'published' then perform public.voc_ai('pause',jsonb_build_object('id',item.id,'revision',item.revision));end if;
   end if;
   update voc_private.scheduled_publications set status='cancelled',revision=revision+1,updated_at=now() where id=q.id returning * into q;
   return to_jsonb(q)-'payload';
  end if;
 elsif p_action='schedule' then
  select * into q from voc_private.scheduled_publications where id=(p_data->>'requestId')::uuid;
  if found then
   if q.actor_id<>actor.id then raise exception 'PUBLICATION_CONFLICT';end if;
   -- Exact retry only: never silently confirm different content or a different time.
   if q.request_hash is distinct from md5(p_data::text) then raise exception 'PUBLICATION_CONFLICT';end if;
   return to_jsonb(q)-'payload';
  end if;
 else raise exception 'PUBLICATION_INVALID';end if;
 if not job_ready then raise exception 'PUBLICATION_SCHEDULER_REQUIRED';end if;
 at_time:=(p_data->>'publishAt')::timestamptz;
 if at_time is null or date_trunc('second',at_time)<>at_time or at_time<=clock_timestamp() or at_time>now()+interval '366 days' then raise exception 'PUBLICATION_TIME_INVALID';end if;
 if p_action='reschedule' then
  -- Do not adopt an edited source implicitly. Reopen and schedule the new revision instead.
  if q.kind='ai' and not exists(select 1 from voc_private.ai_items where id=q.source_id and revision=q.source_revision and status in ('draft','approved') and deleted_at is null) then raise exception 'PUBLICATION_SOURCE_CHANGED';end if;
  if q.kind='suggestion' and not exists(select 1 from voc_private.post_suggestions where id=q.source_id and revision=q.source_revision and status in ('pending','ready')) then raise exception 'PUBLICATION_SOURCE_CHANGED';end if;
  update voc_private.scheduled_publications set publish_at=at_time,status='pending',error='',revision=revision+1,updated_at=now() where id=q.id returning * into q;
  return to_jsonb(q)-'payload';
 end if;
 if (select count(*) from voc_private.scheduled_publications where status='pending')>=200
  or (select count(*) from voc_private.scheduled_publications where actor_id=actor.id and status='pending')>=50 then raise exception 'PUBLICATION_QUEUE_FULL';end if;
 source_kind:=p_data->>'kind';src:=(p_data->>'sourceId')::uuid;rev:=(p_data->>'sourceRevision')::bigint;payload:=coalesce(p_data->'article','{}');
 if source_kind='manual' then
  if src is not null or jsonb_typeof(payload) is distinct from 'object' or char_length(trim(coalesce(payload->>'title',''))) not between 1 and 180
   or jsonb_typeof(payload->'paragraphs') is distinct from 'array' then raise exception 'PUBLICATION_INVALID';end if;
  if jsonb_array_length(payload->'paragraphs') not between 1 and 100 or exists(select 1 from jsonb_array_elements(payload->'paragraphs') p where jsonb_typeof(p)<>'string' or char_length(p#>>'{}')>30000) then raise exception 'PUBLICATION_INVALID';end if;
  if not exists(select 1 from jsonb_array_elements(r.state->'navItems') n where n->>'id'=payload->>'sectionId' and n->>'id' not in ('main','archive')) then raise exception 'PUBLICATION_SECTION_INVALID';end if;
  source_title:=payload->>'title';
 elsif source_kind='ai' then
  select * into item from voc_private.ai_items where id=src for update;
  if not found or item.deleted_at is not null or (item.kind='assistant' and actor.access_role='editor' and item.owner_id<>actor.id) then raise exception 'PUBLICATION_NOT_FOUND';end if;
  if item.revision is distinct from rev or item.status not in ('draft','approved') or not voc_private.ai_body_valid(item.body) then raise exception 'PUBLICATION_SOURCE_CHANGED';end if;
  source_title:=item.body->>'title';payload:='{}';
 elsif source_kind='suggestion' then
  select * into sug from voc_private.post_suggestions where id=src for update;
  if not found or sug.revision is distinct from rev or sug.status not in ('pending','ready') then raise exception 'PUBLICATION_SOURCE_CHANGED';end if;
  source_title:=sug.payload->>'title';payload:='{}';
 else raise exception 'PUBLICATION_INVALID';end if;
if src is not null and exists(select 1 from voc_private.scheduled_publications where scheduled_publications.kind=p_data->>'kind' and source_id=src and status in ('pending','processing')) then raise exception 'PUBLICATION_SCHEDULED';end if;
 update voc_private.scheduled_publications set status='cancelled',revision=revision+1,updated_at=now() where scheduled_publications.kind=p_data->>'kind' and source_id=src and status='failed';
 insert into voc_private.scheduled_publications(id,actor_id,kind,source_id,source_revision,payload,request_hash,title,publish_at)
 values((p_data->>'requestId')::uuid,actor.id,source_kind,src,rev,payload,md5(p_data::text),source_title,at_time) returning * into q;
 return to_jsonb(q)-'payload';
end $$;
revoke all on function public.voc_publications(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_publications(text,jsonb) to authenticated;

create or replace function voc_private.publish_scheduled() returns integer
language plpgsql security definer set search_path='' as $$
declare q voc_private.scheduled_publications;actor public.voc_profiles;r public.voc_room;item voc_private.ai_items;sug voc_private.post_suggestions;article jsonb;pid text;stamp bigint;n integer:=0;old_sub text:=current_setting('request.jwt.claim.sub',true);err text;
begin
 if not exists(select 1 from voc_private.scheduled_publications where status='pending' and publish_at<=clock_timestamp()) then return 0;end if;
 -- Same lock order as all editorial operations. One atomic publication, no duplicate runners.
 select * into r from public.voc_room where id=1 for update;
 for q in select * from voc_private.scheduled_publications where status='pending' and publish_at<=clock_timestamp() order by publish_at,id limit 20 for update loop
  begin
   select * into r from public.voc_room where id=1;
   select * into actor from public.voc_profiles where id=q.actor_id;
   if not found or actor.access_role not in ('owner','deputy','editor') or (actor.access_role='editor' and coalesce(r.state->'bannedUsers','{}') ? ('acc:'||actor.id::text)) then raise exception 'PUBLICATION_ACCESS_CHANGED';end if;
   update voc_private.scheduled_publications set status='processing' where id=q.id;
   perform set_config('request.jwt.claim.sub',actor.id::text,true);
   if q.kind='manual' then
    if jsonb_typeof(r.state->'articles') is distinct from 'object' then raise exception 'PUBLICATION_SITE_NOT_READY';end if;
    if not exists(select 1 from jsonb_array_elements(r.state->'navItems') x where x->>'id'=q.payload->>'sectionId' and x->>'id' not in ('main','archive')) then raise exception 'PUBLICATION_SECTION_INVALID';end if;
    pid:='scheduled-'||q.id::text;stamp:=floor(extract(epoch from clock_timestamp())*1000);
    article:=(q.payload-'createdAt'-'id'-'author'-'suggestionAuthorId'-'bylineMode'-'aiGenerated')||jsonb_build_object('id',pid,'createdAt',stamp,'scheduledFor',q.publish_at,
     'issuePoll',coalesce(q.payload->'issuePoll','{}')||jsonb_build_object('id','poll-'||pid,'baseLeft',0,'baseRight',0));
    update public.voc_room set state=jsonb_set(jsonb_set(r.state,'{articles}',r.state->'articles'||jsonb_build_object(pid,article)),'{postOrder}',jsonb_build_array(pid)||coalesce(r.state->'postOrder','[]'))||jsonb_build_object('updatedAt',stamp),state_revision=state_revision+1,revision=revision+1 where id=1;
   elsif q.kind='ai' then
    select * into item from voc_private.ai_items where id=q.source_id for update;
    if not found or item.revision is distinct from q.source_revision or item.deleted_at is not null or item.status not in ('draft','approved') then raise exception 'PUBLICATION_SOURCE_CHANGED';end if;
    if item.kind='assistant' and actor.access_role='editor' and item.owner_id<>actor.id then raise exception 'PUBLICATION_ACCESS_CHANGED';end if;
    pid:=voc_private.ai_publish(item.id);
    if pid is null then raise exception 'PUBLICATION_SOURCE_CHANGED';end if;
   else
    select * into sug from voc_private.post_suggestions where id=q.source_id for update;
    if not found or sug.revision is distinct from q.source_revision or sug.status not in ('pending','ready') then raise exception 'PUBLICATION_SOURCE_CHANGED';end if;
    perform public.voc_post_suggestions('publish',jsonb_build_object('id',sug.id,'revision',sug.revision,'payload',sug.payload));
    select post_id into pid from voc_private.post_suggestions where id=sug.id;
   end if;
   update voc_private.scheduled_publications set status='published',post_id=pid,revision=revision+1,error='',updated_at=now(),payload='{}' where id=q.id;
   n:=n+1;
  exception when others then
   get stacked diagnostics err=MESSAGE_TEXT;
   -- Save only known codes, not provider/SQL diagnostics or private content.
   update voc_private.scheduled_publications set status='failed',error=case when err ~ '^(PUBLICATION_|AI_|SUGGESTION_|EDITOR_|BANNED)' then left(err,100) else 'PUBLICATION_FAILED' end,revision=revision+1,updated_at=now() where id=q.id;
  end;
 end loop;
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 return n;
end $$;
revoke all on function voc_private.publish_scheduled() from public,anon,authenticated;

-- Preserve fact checks and presentation; custom RP schedules override only the daily clock.
create or replace function voc_private.ai_publish(p_id uuid) returns text language plpgsql security definer set search_path='' as $$
declare i voc_private.ai_items;c voc_private.ai_config;rv bigint;s jsonb;article jsonb;pid text;stamp bigint;media voc_private.ai_media;paras jsonb;section_id text;presentation jsonb;manual_banner text;inline_pics jsonb;
begin
 if exists(select 1 from voc_private.scheduled_publications where kind='ai' and source_id=p_id and status in ('pending','failed')) then
  if auth.uid() is not null then raise exception 'PUBLICATION_SCHEDULED';end if;
  return null;
 end if;
 select state,state_revision into s,rv from public.voc_room where id=1 for update;
 select * into i from voc_private.ai_items where id=p_id for update;
 if coalesce(to_jsonb(i)->>'deleted_at','')<>'' then raise exception 'AI_DRAFT_NOT_FOUND';end if;
 if i.status='published' then return i.post_id; end if;
 select * into c from voc_private.ai_config where id=1;
 if i.kind='rp' then
  if ((not c.auto_publish or i.target_date<>(now() at time zone c.timezone)::date or (now() at time zone c.timezone)::time<make_time(c.publish_hour,0,0)) and not exists(select 1 from voc_private.scheduled_publications where kind='ai' and source_id=p_id and status='processing' and actor_id=auth.uid() and publish_at<=clock_timestamp())) or (case when i.verified_news is not null then i.verified_news is distinct from md5(coalesce(s->'articles','{}')::text) else i.verified_room is distinct from rv end) then raise exception 'AI_RP_REQUIRES_DATE_AND_CHECK';end if;
 end if;
 if i.status in ('paused','stale') or not voc_private.ai_body_valid(i.body) then raise exception 'AI_DRAFT_NOT_READY'; end if;
 if s is null or jsonb_typeof(s->'articles') is distinct from 'object' then raise exception 'AI_SITE_NOT_INITIALIZED'; end if;
 pid:='ai-'||i.id::text;stamp:=floor(extract(epoch from clock_timestamp())*1000);
 -- Only explicitly approved media. No model-provided arbitrary image URL.
 select * into media from voc_private.ai_media where approved and ((i.kind<>'rp' and coalesce(to_jsonb(i)->>'generation_mode','facts')<>'topic') or c.image_delivery<>'storage' or exists(select 1 from voc_private.ai_cover_cache cache where cache.ready and url=regexp_replace(c.endpoint,'/functions/v1/ai-editor$','')||'/storage/v1/object/public/voc-ai-covers/'||cache.path)) and ((i.kind<>'rp' and coalesce(to_jsonb(i)->>'generation_mode','facts')<>'topic') or c.image_source<>'starwars' or voc_private.ai_starwars_source_ok(source)) and (id::text=i.body->>'imageId' or (((i.kind<>'rp' and coalesce(to_jsonb(i)->>'generation_mode','facts')<>'topic') or c.image_provider<>'databank') and exists(
  select 1 from regexp_split_to_table(lower(tags),'[,;]') t where char_length(trim(t))>=3 and
  strpos(lower(coalesce(i.body->>'planet','')||' '||coalesce(i.body->>'tags','')||' '||(i.body->>'title')),trim(t))>0
 ))) order by case when id::text=i.body->>'imageId' then 0 else 1 end,created_at desc,id limit 1;
 presentation:=coalesce(to_jsonb(i)->'presentation','{}');
 manual_banner:=nullif(presentation->>'bannerImage','');
 if to_regprocedure('voc_private.ai_draft_paragraphs(jsonb,jsonb)') is not null then
  paras:=voc_private.ai_draft_paragraphs(i.body,presentation);
 else
  select coalesce(jsonb_agg(to_jsonb(voc_private.ai_escape(value#>>'{}'))),'[]') into paras from jsonb_array_elements(i.body->'paragraphs');
 end if;
 if media.id is not null and manual_banner is null then paras:=paras||jsonb_build_array(
  'Иллюстрация: <a href="'||voc_private.ai_escape(media.source)||'" target="_blank" rel="noopener noreferrer">Источник изображения</a> · '||voc_private.ai_escape(media.credit||' · '||media.license)
 );end if;
 select x->>'id' into section_id from jsonb_array_elements(coalesce(s->'navItems','[]')) x
  where x->>'id' not in ('main','archive') order by case when x->>'id'='holonet' then 0 else 1 end limit 1;
 if exists(select 1 from jsonb_array_elements(coalesce(s->'navItems','[]')) x where x->>'id'=presentation->>'sectionId' and x->>'id' not in ('main','archive')) then section_id:=presentation->>'sectionId';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id','img-'||i.id::text||'-'||ord,'url',x->>'url','caption',left(coalesce(x->>'caption',''),800),'layout',coalesce(x->>'layout','center'),'width',coalesce((x->>'width')::int,100))),'[]') into inline_pics from jsonb_array_elements(coalesce(presentation->'inlineImages','[]')) with ordinality as pics(x,ord);
 article:=jsonb_build_object('id',pid,'title',i.body->>'title','lead',i.body->>'lead','paragraphs',paras,
 'createdAt',stamp,'sectionId',coalesce(section_id,'holonet'),'badge','РЕДАКЦИЯ','newsPriority',case when i.kind='assistant' and presentation->>'priority' in ('urgent','important','normal','bulletin') then presentation->>'priority' else 'bulletin' end,
 'categoryLine','НОВОСТИ ГАЛАКТИКИ',
 'bannerImage',coalesce(manual_banner,media.url,''),'aiGenerated',true,'aiKind',i.kind,'aiTargetDate',i.target_date,'aiTopicId',i.body->>'topicId',
 'inlineImages',inline_pics,'videos','[]'::jsonb,'docs','[]'::jsonb,
 'issuePoll',jsonb_build_object('id','poll-'||pid,'question','Какие новости вы хотели бы увидеть дальше?','leftLabel','События планет','rightLabel','Спорт и культура','baseLeft',0,'baseRight',0));
 s:=jsonb_set(s,'{articles}',s->'articles'||jsonb_build_object(pid,article));
 s:=jsonb_set(s,'{postOrder}',jsonb_build_array(pid)||coalesce(s->'postOrder','[]'));
 s:=s||jsonb_build_object('updatedAt',stamp);
 update public.voc_room set state=s,state_revision=state_revision+1,revision=revision+1 where id=1;
 update voc_private.ai_items set status='published',post_id=pid,revision=revision+1,updated_at=now() where id=i.id;
 return pid;
end $$;


revoke all on function voc_private.ai_publish(uuid) from public,anon,authenticated;

-- SCHEDULER-BEGIN: pg_cron 1.5+ supports interval schedules. No silent minute fallback.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('voc-publications-second','1 second','select voc_private.publish_scheduled();');
commit;
