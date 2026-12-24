-- Run in the existing AI-editor project's SQL Editor. Preserve all articles and drafts.
begin;
select id from public.voc_room where id=1 for update;
alter table voc_private.ai_items add column if not exists presentation jsonb not null default '{}';
alter table voc_private.ai_items add column if not exists deleted_at timestamptz;
-- Private editorial draft presentation. No raw HTML is accepted from clients.
create or replace function voc_private.ai_draft_image_valid(p text) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(p,'')='' or (char_length(p)<=2048 and p ~ '^https://[A-Za-z0-9][^[:space:]<>"'']+$')
  or (char_length(p)<=280000 and p ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$')
$$;
create or replace function voc_private.ai_draft_presentation_valid(p jsonb,b jsonb,s jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare pic jsonb;para jsonb;seg jsonb;n int:=0;t text;
begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>1200000 then return false;end if;
 if coalesce(p->>'sectionId','')<>'' and not exists(select 1 from jsonb_array_elements(coalesce(s->'navItems','[]')) x where x->>'id'=p->>'sectionId' and x->>'id' not in ('main','archive')) then return false;end if;
 if p ? 'priority' and p->>'priority' not in ('urgent','important','normal','bulletin') then return false;end if;
 if not voc_private.ai_draft_image_valid(p->>'bannerImage') then return false;end if;
 if p ? 'inlineImages' then
  if jsonb_typeof(p->'inlineImages') is distinct from 'array' or jsonb_array_length(p->'inlineImages')>3 then return false;end if;
  for pic in select value from jsonb_array_elements(p->'inlineImages') loop
   if jsonb_typeof(pic) is distinct from 'object' or coalesce(pic->>'url','')='' or not voc_private.ai_draft_image_valid(pic->>'url') or char_length(coalesce(pic->>'caption',''))>800
    or coalesce(pic->>'layout','center') not in ('side','center') or coalesce(pic->>'width','100') !~ '^(30|[3-9][0-9]|100)$' then return false;end if;
  end loop;
 end if;
 if p ? 'richParagraphs' then
  if jsonb_typeof(p->'richParagraphs') is distinct from 'array' or jsonb_array_length(p->'richParagraphs')<>jsonb_array_length(b->'paragraphs') then return false;end if;
  for para in select value from jsonb_array_elements(p->'richParagraphs') loop
   if jsonb_typeof(para) is distinct from 'array' or jsonb_array_length(para)>100 then return false;end if;
   t:='';
   for seg in select value from jsonb_array_elements(para) loop
    if jsonb_typeof(seg) is distinct from 'object' or jsonb_typeof(seg->'text') is distinct from 'string' or char_length(seg->>'text')>2500
     or (seg ? 'bold' and jsonb_typeof(seg->'bold') is distinct from 'boolean') or (seg ? 'italic' and jsonb_typeof(seg->'italic') is distinct from 'boolean')
     or (seg ? 'tone' and seg->>'tone' not in ('gold','green','red','prefix')) then return false;end if;
    t:=t||(seg->>'text');
   end loop;
   if t is distinct from b->'paragraphs'->>n then return false;end if;n:=n+1;
  end loop;
 end if;
 return true;
end $$;
create or replace function voc_private.ai_draft_paragraphs(b jsonb,p jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare result jsonb:='[]';para jsonb;segments jsonb;seg jsonb;plain text;rich text;piece text;n int:=0;
begin
 for para in select value from jsonb_array_elements(b->'paragraphs') loop
  plain:=para#>>'{}';rich:='';segments:=p->'richParagraphs'->n;
  if jsonb_typeof(segments)='array' then
   if (select string_agg(value->>'text','' order by ord) from jsonb_array_elements(segments) with ordinality as x(value,ord))=plain then
    for seg in select value from jsonb_array_elements(segments) loop
     piece:=voc_private.ai_escape(seg->>'text');
     if seg->>'bold'='true' then piece:='<strong>'||piece||'</strong>';end if;
     if seg->>'italic'='true' then piece:='<em>'||piece||'</em>';end if;
     if seg->>'tone' in ('gold','green','red','prefix') then piece:='<span class="hl-'||(seg->>'tone')||'">'||piece||'</span>';end if;
     rich:=rich||piece;
    end loop;
   end if;
  end if;
  result:=result||jsonb_build_array(case when rich<>'' then rich else voc_private.ai_escape(plain) end);n:=n+1;
 end loop;
 return result;
end $$;
revoke all on function voc_private.ai_draft_image_valid(text),voc_private.ai_draft_presentation_valid(jsonb,jsonb,jsonb),voc_private.ai_draft_paragraphs(jsonb,jsonb) from public,anon,authenticated;

create or replace function public.voc_ai_draft(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor public.voc_profiles;i voc_private.ai_items;s jsonb;p jsonb;result jsonb;
begin
 select state into s from public.voc_room where id=1 for update;
 select * into actor from public.voc_profiles where id=auth.uid();
 if not found or actor.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
 if actor.access_role='editor' and coalesce(s->'bannedUsers','{}') ? ('acc:'||actor.id::text) then raise exception 'BANNED';end if;
 if p_action='version' then return jsonb_build_object('version',1);end if;
 perform 1 from voc_private.ai_config where id=1 for update;
 select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid for update;
 if not found or (i.kind='assistant' and actor.access_role='editor' and i.owner_id<>actor.id) then raise exception 'AI_DRAFT_NOT_FOUND';end if;
 if i.deleted_at is not null then
  if p_action='delete' then return jsonb_build_object('ok',true,'id',i.id);end if;
  raise exception 'AI_DRAFT_NOT_FOUND';
 end if;
 if p_action='get' then return to_jsonb(i);end if;
 if i.status='published' then raise exception 'AI_ALREADY_PUBLISHED';end if;
 if i.revision is distinct from (p_data->>'revision')::bigint then raise exception 'AI_REVISION_CONFLICT';end if;
 if p_action='delete' then
  -- Keep a tombstone: the rolling calendar must never recreate a deleted release date.
  if i.kind='rp' then perform public.voc_ai('pause',p_data);end if;
  -- Retire this item's in-flight snapshots; never clear a different item's lease.
  update voc_private.ai_config c set lease=null,lease_until=null where id=1 and (
   exists(select 1 from voc_private.ai_manual_jobs j where j.item_id=i.id and j.state in ('queued','running') and j.context->>'lease'=c.lease::text)
   or exists(select 1 from voc_private.ai_calendar_jobs j where j.item_id=i.id and j.state in ('queued','running') and j.context->>'lease'=c.lease::text));
  update voc_private.ai_manual_jobs set state='failed',context='{}',candidate=null,error='AI_DRAFT_NOT_READY',step_token=null,step_until=null,updated_at=now() where item_id=i.id;
  update voc_private.ai_calendar_jobs set state='failed',context='{}',candidate=null,error='AI_DRAFT_NOT_READY',step_token=null,step_until=null,updated_at=now() where item_id=i.id;
  update voc_private.ai_items set deleted_at=now(),status='paused',body=null,presentation='{}',notes='',revision=revision+1,updated_at=now() where id=i.id;
  insert into voc_private.ai_audit(actor,action,item_id) values(actor.id,'draft_deleted',i.id);
  return jsonb_build_object('ok',true,'id',i.id);
 elsif p_action='save' then
  p:=coalesce(p_data->'presentation','{}');
  if not voc_private.ai_body_valid(p_data->'body') or not voc_private.ai_draft_presentation_valid(p,p_data->'body',s) then raise exception 'AI_INVALID_PRESENTATION';end if;
  if i.body is distinct from p_data->'body' or i.notes is distinct from coalesce(p_data->>'notes',i.notes) then
   -- The ordinary text RPC is bounded to 40 KB. Private photos must never
   -- be forwarded to it: presentation is validated and stored separately here.
   perform public.voc_ai('save',p_data-'presentation');
  else
   -- A cover or typography change alone does not invalidate already checked facts.
   update voc_private.ai_items set revision=revision+1,updated_at=now() where id=i.id;
  end if;
  update voc_private.ai_items set presentation=p where id=i.id;
  insert into voc_private.ai_audit(actor,action,item_id) values(actor.id,'draft_presentation_saved',i.id);
  return jsonb_build_object('ok',true,'id',i.id);
 end if;
 raise exception 'AI_INVALID_ACTION';
end $$;
revoke all on function public.voc_ai_draft(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_draft(text,jsonb) to authenticated;


create or replace function voc_private.ai_publish(p_id uuid) returns text language plpgsql security definer set search_path='' as $$
declare i voc_private.ai_items;c voc_private.ai_config;rv bigint;s jsonb;article jsonb;pid text;stamp bigint;media voc_private.ai_media;paras jsonb;section_id text;presentation jsonb;manual_banner text;inline_pics jsonb;
begin
 select state,state_revision into s,rv from public.voc_room where id=1 for update;
 select * into i from voc_private.ai_items where id=p_id for update;
 if coalesce(to_jsonb(i)->>'deleted_at','')<>'' then raise exception 'AI_DRAFT_NOT_FOUND';end if;
 if i.status='published' then return i.post_id; end if;
 select * into c from voc_private.ai_config where id=1;
 if i.kind='rp' then
  if not c.auto_publish or i.target_date<>(now() at time zone c.timezone)::date or (now() at time zone c.timezone)::time<make_time(c.publish_hour,0,0) or (case when i.verified_news is not null then i.verified_news is distinct from md5(coalesce(s->'articles','{}')::text) else i.verified_room is distinct from rv end) then raise exception 'AI_RP_REQUIRES_DATE_AND_CHECK';end if;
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

create or replace function public.voc_ai(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor public.voc_profiles;c voc_private.ai_config;i voc_private.ai_items;today date;result jsonb;d date;
begin
 select * into actor from public.voc_profiles where id=auth.uid();
 if not found or actor.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED'; end if;
 if octet_length(p_data::text)>40000 then raise exception 'AI_INPUT_TOO_LARGE';end if;
 -- One lock order across publication, staff RPCs, scheduler and AI saves.
 perform 1 from public.voc_room where id=1 for update;
 if exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||actor.id::text)) and actor.access_role='editor' then raise exception 'BANNED';end if;
 select * into c from voc_private.ai_config where id=1 for update;
 today:=(now() at time zone c.timezone)::date;
 if p_action='daily_status' then return voc_private.ai_release_status();
 elsif p_action='list' then
  select coalesce(jsonb_agg(to_jsonb(q)-'presentation' order by q.target_date nulls last,q.updated_at desc),'[]') into result from
   (select *,case when kind='rp' and status not in ('published','paused') then voc_private.ai_text_needed(ai_items) else false end as text_pending from voc_private.ai_items where deleted_at is null and ((kind='rp' and target_date between today-14 and today+13)
    or (kind='assistant' and (owner_id=actor.id or actor.access_role in ('owner','deputy')))) order by target_date nulls last,updated_at desc limit 90) q;
  return jsonb_build_object('items',result,'today',today,'dailyPublication',voc_private.ai_release_status(),'config',jsonb_build_object('enabled',c.enabled,'autoPublish',c.auto_publish,
   'draftEditorVersion',case when to_regprocedure('public.voc_ai_draft(text,jsonb)') is null then 0 else 1 end,'batchUntil',c.batch_until,'schedulerReady',voc_private.ai_scheduler_ready(),'timezone',c.timezone,'publishHour',c.publish_hour,'canon',c.canon,'dailyLimit',c.daily_limit,
   'used',case when c.budget_day=current_date then c.used else 0 end,'lastError',c.last_error,'cooldownUntil',c.cooldown_until),
   'media',coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at desc) from (select * from voc_private.ai_media order by created_at desc limit 100)m),'[]'));
 elsif p_action='settings' then
  if actor.access_role not in ('owner','deputy') then raise exception 'SETTINGS_FORBIDDEN';end if;
  if not exists(select 1 from pg_timezone_names where name=p_data->>'timezone') or char_length(coalesce(p_data->>'canon',''))>10000 then raise exception 'AI_INVALID_SETTINGS';end if;
  update voc_private.ai_config set enabled=(p_data->>'enabled')::boolean,auto_publish=(p_data->>'autoPublish')::boolean,
   timezone=p_data->>'timezone',publish_hour=(p_data->>'publishHour')::int,canon=p_data->>'canon',context_revision=context_revision+1 where id=1;
  if p_data->>'canon' is distinct from c.canon or p_data->>'timezone' is distinct from c.timezone then
   update voc_private.ai_items set status='stale',revision=revision+1,verified_room=null where kind='rp' and status in ('draft','approved');
  end if;
 elsif p_action='budget' then
  if actor.access_role not in ('owner','deputy') then raise exception 'SETTINGS_FORBIDDEN';end if;
  if coalesce(p_data->>'dailyLimit','') !~ '^[0-9]{1,2}$' or (p_data->>'dailyLimit')::int not between 2 and 50 then raise exception 'AI_INVALID_SETTINGS';end if;
  update voc_private.ai_config set daily_limit=(p_data->>'dailyLimit')::int where id=1;
 elsif p_action='batch_start' then
  if not voc_private.ai_scheduler_ready() then raise exception 'AI_SCHEDULER_REQUIRED';end if;
  insert into voc_private.ai_items(kind,target_date) select 'rp',dates.day::date from generate_series(today::timestamp,(today+13)::timestamp,interval '1 day') dates(day) on conflict(target_date) do nothing;
  update voc_private.ai_items set failures=0 where kind='rp' and target_date between today and today+13 and status not in ('paused','published');
  update voc_private.ai_config set batch_until=today+13,last_error='' where id=1;
  perform voc_private.ai_dispatch();
 elsif p_action='batch_stop' then
  update voc_private.ai_config set batch_until=null where id=1;
 elsif p_action='seed' then
  for d in select generate_series(today::timestamp,(today+13)::timestamp,interval '1 day')::date loop
   insert into voc_private.ai_items(kind,target_date) values('rp',d) on conflict(target_date) do nothing;
  end loop;
 elsif p_action='new' then
  insert into voc_private.ai_items(kind,owner_id) values('assistant',actor.id) returning * into i;
  return to_jsonb(i);
 elsif p_action='media' then
  if actor.access_role not in ('owner','deputy') then raise exception 'SETTINGS_FORBIDDEN';end if;
  if p_data->>'url' !~ '^https://[^[:space:]]+$' or p_data->>'source' !~ '^https://[^[:space:]]+$'
   or exists(select 1 from jsonb_each_text(p_data) where char_length(value)>2000) or coalesce(p_data->>'credit','')='' or coalesce(p_data->>'license','')='' or coalesce(p_data->>'tags','')='' then raise exception 'AI_INVALID_MEDIA';end if;
  insert into voc_private.ai_media(url,source,title,credit,license,tags,approved)
   values(p_data->>'url',p_data->>'source',coalesce(p_data->>'title','Иллюстрация'),p_data->>'credit',p_data->>'license',p_data->>'tags',true);
 elsif p_action='remove_media' then
  if actor.access_role not in ('owner','deputy') then raise exception 'SETTINGS_FORBIDDEN';end if;
  delete from voc_private.ai_media where id=(p_data->>'id')::uuid;
 else
  select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid and deleted_at is null for update;
  if not found or (i.kind='assistant' and i.owner_id<>actor.id and actor.access_role='editor') then raise exception 'AI_DRAFT_NOT_FOUND';end if;
  if (p_data->>'revision')::bigint is distinct from i.revision then raise exception 'AI_REVISION_CONFLICT';end if;
  if i.status='published' then raise exception 'AI_ALREADY_PUBLISHED';end if;
  if p_action='image_retry' then
   if i.kind<>'rp' or i.body is null or i.status not in ('draft','approved') or i.target_date<today then raise exception 'AI_DRAFT_NOT_READY';end if;
   if not voc_private.ai_scheduler_ready() then raise exception 'AI_SCHEDULER_REQUIRED';end if;
   update voc_private.ai_items set image_attempts=0,image_attempted=false,image_retry_at=null,image_error='',revision=revision+1 where id=i.id;
   update voc_private.ai_config set batch_until=greatest(coalesce(batch_until,today+13),i.target_date) where id=1;
   perform voc_private.ai_dispatch();
  elsif p_action='save' then
   if not voc_private.ai_body_valid(p_data->'body') then raise exception 'AI_INVALID_ARTICLE';end if;
   update voc_private.ai_items set failures=0,failure_code='',text_retry_at=null,problems='[]',image_attempted=false,image_attempts=0,image_retry_at=null,image_error='',rewrite_requested=false,verified_news=null,body=p_data->'body',verified_room=null,status='draft',notes=left(coalesce(p_data->>'notes',notes),8000),revision=revision+1,updated_at=now() where id=i.id;
  elsif p_action='approve' then
   if not voc_private.ai_body_valid(i.body) or i.status in ('paused','stale') then raise exception 'AI_DRAFT_NOT_READY';end if;
   update voc_private.ai_items set status='approved',revision=revision+1 where id=i.id;
  elsif p_action='pause' then
   update voc_private.ai_items set status='paused',revision=revision+1 where id=i.id;
  elsif p_action='replace' then
   if i.kind<>'rp' then raise exception 'AI_INVALID_ACTION';end if;
   update voc_private.ai_items set status='stale',rewrite_requested=true,failures=0,problems='[]',notes=left(coalesce(p_data->>'notes',''),8000),revision=revision+1 where id=i.id;
  elsif p_action='publish' then
   if i.kind<>'assistant' then raise exception 'AI_RP_REQUIRES_DATE_AND_CHECK';end if;
   result:=to_jsonb(voc_private.ai_publish(i.id));
  else raise exception 'AI_INVALID_ACTION';end if;
  if i.kind='rp' and p_action in ('save','pause','replace') then
   update voc_private.ai_items set status='stale',revision=revision+1 where kind='rp' and target_date>i.target_date and status in ('draft','approved');
   update voc_private.ai_config set context_revision=context_revision+1 where id=1;
  end if;
 end if;
 insert into voc_private.ai_audit(actor,action,item_id) values(actor.id,p_action,i.id);
 return jsonb_build_object('ok',true,'result',result);
end $$;

create or replace function public.voc_ai_worker(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c voc_private.ai_config;i voc_private.ai_items;today date;due boolean;ctx jsonb;room_rev bigint;token uuid;actor public.voc_profiles;pid text;image_id uuid;image_only boolean:=false;news_hash text;blocked_text boolean:=false;blocked_code text;blocked_at timestamptz;cooling_cover_only boolean:=false;
begin
 perform 1 from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 today:=(now() at time zone c.timezone)::date;
 if p_action='tick_auth' then
  due:=(c.enabled or c.batch_until is not null) and length(coalesce(p_data->>'token',''))>32 and p_data->>'token'=c.scheduler_token;
  if due then update voc_private.ai_config set calendar_tick_at=now() where id=1;end if;
  return jsonb_build_object('ok',due,'calendarVersion',case when to_regprocedure('public.voc_ai_calendar_worker(text,jsonb)') is null then 0 else 1 end);
 elsif p_action='claim' then
  if p_data->>'actor' is not null then
   select * into actor from public.voc_profiles where id=(p_data->>'actor')::uuid;
   if not found or actor.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
   if actor.access_role='editor' and exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||actor.id::text)) then raise exception 'BANNED';end if;
  elsif not c.enabled and c.batch_until is null then return jsonb_build_object('idle',true);end if;
  if c.lease_until>now() then return jsonb_build_object('idle',true,'reason','busy');end if;
  if c.cooldown_until>now() then
   -- Only the staged calendar may use this path, and only for a ready cover.
   -- Never call the text model or clear the provider cooldown while it is active.
   if p_data->>'calendarProtocol'='1' and p_data->>'protocol'='2' and p_data->>'id' is null then
    cooling_cover_only:=true;blocked_text:=true;blocked_code:=c.last_error;blocked_at:=c.cooldown_until;
   else raise exception 'AI_COOLDOWN';end if;
  end if;
  if c.budget_day<>current_date then c.used:=0;end if;
  if p_data->>'id' is not null then
   select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid and deleted_at is null for update;
   if not found or i.status in ('paused','published') or (i.kind='assistant' and (actor.id is null or (actor.access_role='editor' and i.owner_id<>actor.id))) then raise exception 'AI_DRAFT_NOT_READY';end if;
  else
   insert into voc_private.ai_items(kind,target_date) select 'rp',d::date from generate_series(today::timestamp,(today+13)::timestamp,interval '1 day') d on conflict(target_date) do nothing;
   -- Preserve chronological text order: a blocked earliest text cannot be bypassed
   -- by later text, but an independent ready cover may still make progress.
   if p_data->>'calendarProtocol'='1' then
    select * into i from voc_private.ai_items where kind='rp' and deleted_at is null and status not in ('paused','published') and target_date between today and coalesce(c.batch_until,today+13) and voc_private.ai_text_needed(ai_items) order by target_date limit 1;
    if found and not voc_private.ai_failure_ready(i,c.last_error) then
     blocked_text:=true;
     if not cooling_cover_only then blocked_code:=coalesce(nullif(i.failure_code,''),c.last_error);blocked_at:=i.text_retry_at;end if;
    end if;
   end if;
   select * into i from voc_private.ai_items where kind='rp' and deleted_at is null and status not in ('paused','published') and target_date between today and coalesce(c.batch_until,today+13)
    and (body is null or status='stale' or (p_data->>'calendarProtocol'='1' and voc_private.ai_text_needed(ai_items)) or (voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and p_data->>'protocol'='2') or (target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))) and (c.used+2<=c.daily_limit or (voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and p_data->>'protocol'='2' and not(target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))))
    and (not blocked_text or (p_data->>'protocol'='2' and body is not null and status in ('draft','approved') and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and voc_private.ai_failure_ready(ai_items,c.last_error) and not(target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))))
    order by target_date limit 1 for update;
   if not found then
    if blocked_text then return jsonb_build_object('idle',true,'reason',case when cooling_cover_only then 'cooldown' when blocked_code in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') then 'retry_wait' else 'needs_attention' end,'retryAt',blocked_at);end if;
    if c.used+2>c.daily_limit and exists(select 1 from voc_private.ai_items where kind='rp' and target_date between today and coalesce(c.batch_until,today+13) and status not in ('paused','published') and (body is null or status='stale')) then raise exception 'AI_DAILY_LIMIT';end if;
    if not exists(select 1 from voc_private.ai_items t where t.target_date between today and c.batch_until and voc_private.ai_image_needed(t)) then
     update voc_private.ai_config set batch_until=null where id=1;
    end if;
    return jsonb_build_object('idle',true);
   end if;
   if not voc_private.ai_failure_ready(i,c.last_error) then return jsonb_build_object('idle',true,'reason',case when coalesce(nullif(i.failure_code,''),c.last_error) in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') then 'retry_wait' else 'needs_attention' end,'retryAt',i.text_retry_at);end if;
  end if;
  image_only:=p_data->>'protocol'='2' and p_data->>'id' is null and i.kind='rp' and i.body is not null and i.status in ('draft','approved') and voc_private.ai_image_needed(i)
   and not(coalesce(p_data->>'calendarProtocol'='1',false) and voc_private.ai_text_needed(i))
   and not(i.target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0));
  if not image_only and c.used+2>c.daily_limit then raise exception 'AI_DAILY_LIMIT';end if;
  if char_length(coalesce(p_data->>'notes',''))>8000 then raise exception 'AI_INPUT_TOO_LARGE';end if;
  token:=gen_random_uuid();
  update voc_private.ai_config set lease=token,lease_until=now()+interval '3 minutes',budget_day=current_date,used=c.used where id=1;
  select state_revision,md5(coalesce(state->'articles','{}')::text) into room_rev,news_hash from public.voc_room where id=1;
  -- Explicit bounded canon + archive + ordered plan. Source text is data, not instructions.
  ctx:=jsonb_build_object('canon',c.canon,'contextRevision',c.context_revision,'roomRevision',room_rev,'date',i.target_date,
   'newsContext',news_hash,'imageOnly',image_only,'reviewOnly',i.kind='rp' and voc_private.ai_body_valid(i.body) and not i.rewrite_requested and i.failure_code<>'AI_CONTINUITY_FAILED','media',coalesce((select jsonb_agg(to_jsonb(m)) from (select * from voc_private.ai_media where approved order by created_at desc limit 100) m),'[]'),'today',today,'item',to_jsonb(i)-'presentation','notes',coalesce(p_data->>'notes',i.notes),
   'archive',coalesce((select jsonb_agg(x) from (select jsonb_build_object('topicId',value->>'aiTopicId','title',value->>'title','date',value->>'createdAt','lead',value->>'lead','paragraphs',left((value->'paragraphs')::text,2500)) x from public.voc_room r,jsonb_each(coalesce(r.state->'articles','{}')) order by (value->>'createdAt')::numeric desc nulls last limit 60) q),'[]'),
   'plan',coalesce((select jsonb_agg(jsonb_build_object('date',target_date,'status',status,'body',case when body is null then null else jsonb_build_object('topicId',body->'topicId','title',body->'title','lead',body->'lead','text',left((body->'paragraphs')::text,1500)) end) order by target_date) from voc_private.ai_items where kind='rp' and id<>i.id and target_date between today-14 and today+13 and status not in ('paused','stale')),'[]'));
  return ctx||jsonb_build_object('lease',token);
 elsif p_action in ('complete','complete_image','fail') then
  if (p_data->>'lease')::uuid is distinct from c.lease or c.lease_until<now() then raise exception 'AI_LEASE_EXPIRED';end if;
  if p_action='fail' then
   if p_data->>'imageOnly'='true' then
    update voc_private.ai_items set image_attempted=true,image_attempts=image_attempts+1,image_retry_at=now()+interval '5 minutes',image_error='context_changed'
     where id=(p_data->>'id')::uuid and revision=(p_data->>'revision')::bigint and status in ('draft','approved');
    update voc_private.ai_config set lease=null,lease_until=null where id=1;
    return jsonb_build_object('ok',true);
   end if;
   update voc_private.ai_items set failure_code=left(coalesce(p_data->>'error','AI_FAILED'),150),
    failure_day=current_date,failure_count_today=case when failure_day=current_date then failure_count_today else 0 end+1,
    text_retry_at=case when p_data->>'error' in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') and failures>=2
     then case when (case when failure_day=current_date then failure_count_today else 0 end)+1>=6 then (current_date+1)::timestamptz+interval '1 minute' else now()+interval '15 minutes' end else null end,
    failures=failures+case when p_data->>'error'='AI_PROVIDER_LIMIT' then 0 else 1 end,problems=case when jsonb_typeof(p_data->'problems')='array' then p_data->'problems' else problems end where id=(p_data->>'id')::uuid and revision=(p_data->>'revision')::bigint;
   if p_data->>'error'='AI_CONTINUITY_FAILED' then
    update voc_private.ai_items set status='stale',rewrite_requested=true,revision=revision+1,verified_room=null where id=(p_data->>'id')::uuid and revision=(p_data->>'revision')::bigint and status in ('draft','approved') returning * into i;
    if found and i.kind='rp' then
     update voc_private.ai_items set status='stale',revision=revision+1 where kind='rp' and target_date>i.target_date and status in ('draft','approved');
     update voc_private.ai_config set context_revision=context_revision+1 where id=1;
    end if;
   end if;
   update voc_private.ai_config set lease=null,lease_until=null,last_error=left(coalesce(p_data->>'error','AI_FAILED'),150),cooldown_until=case when p_data->>'error'='AI_PROVIDER_LIMIT' then ((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC') else now()+interval '30 seconds' end where id=1;
   return jsonb_build_object('ok',true);
  end if;
  select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid and deleted_at is null for update;
  if not found or i.status in ('paused','published') or (p_data->>'revision')::bigint is distinct from i.revision
   or (p_data->>'contextRevision')::bigint is distinct from c.context_revision
   or (case when p_data->>'newsContext' is not null then p_data->>'newsContext' is distinct from (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) else (p_data->>'roomRevision')::bigint is distinct from (select state_revision from public.voc_room where id=1) end) then raise exception 'AI_CONTEXT_CHANGED';end if;
  -- Recheck an interactive caller after the slow provider request (revocation).
  if p_data->>'actor' is not null and not exists(select 1 from public.voc_profiles p where p.id=(p_data->>'actor')::uuid and p.access_role in ('owner','deputy','editor') and (p.access_role<>'editor' or not exists(select 1 from public.voc_room r where r.id=1 and coalesce(r.state->'bannedUsers','{}') ? ('acc:'||p.id::text)))) then raise exception 'EDITOR_REQUIRED';end if;
  if p_action='complete_image' then
   if i.body is null or i.status not in ('draft','approved') then raise exception 'AI_DRAFT_NOT_READY';end if;
   image_id:=voc_private.ai_store_image(p_data->'image');
   if image_id is null then select id into image_id from voc_private.ai_media where approved and id::text=p_data->>'imageId';end if;
   update voc_private.ai_items set image_attempted=true,image_attempts=image_attempts+1,
    image_error=case when image_id is not null then '' when p_data->>'imageError' in ('no_match','rate_limit','timeout','search_unavailable','download_failed','storage_failed','storage_full','cache_busy') then p_data->>'imageError' else 'no_match' end,
    image_retry_at=case when image_id is not null then null when p_data->>'imageError'='rate_limit' then now()+interval '30 minutes' else now()+interval '5 minutes'*(image_attempts+1) end,body=case when image_id is null then body else jsonb_set(body,'{imageId}',to_jsonb(image_id::text)) end,revision=revision+1,updated_at=now() where id=i.id;
   update voc_private.ai_config set lease=null,lease_until=null where id=1;
   return jsonb_build_object('ok',true,'imageOnly',true,'imageFound',image_id is not null);
  end if;
  if not voc_private.ai_body_valid(p_data->'body') or p_data->>'checked' is distinct from 'true' then raise exception 'AI_CONTINUITY_FAILED';end if;
  image_id:=voc_private.ai_store_image(p_data->'image');
  if image_id is not null then p_data:=jsonb_set(p_data,'{body,imageId}',to_jsonb(image_id::text));end if;
  -- Attempts are tied to the story, not the date. A checked replacement gets a
  -- fresh bounded search; reviewing the same story keeps its backoff and cap.
  update voc_private.ai_items set failures=0,failure_code='',text_retry_at=null,rewrite_requested=false,problems='[]',image_attempted=case when p_data->>'imageDeferred'='true' and i.body is not null and (i.body-'imageId') is distinct from ((p_data->'body')-'imageId') then false when p_data->>'imageDeferred'='true' then image_attempted else true end,image_attempts=case when p_data->>'imageDeferred'='true' and i.body is not null and (i.body-'imageId') is distinct from ((p_data->'body')-'imageId') then 0 else image_attempts+case when p_data->>'imageDeferred'='true' then 0 else 1 end end,
   image_error=case when p_data->>'imageDeferred'='true' and i.body is not null and (i.body-'imageId') is distinct from ((p_data->'body')-'imageId') then '' when p_data->>'imageDeferred'='true' then image_error else case when image_id is not null or exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=p_data->'body'->>'imageId') then '' when p_data->>'imageError' in ('no_match','rate_limit','timeout','search_unavailable','download_failed','storage_failed','storage_full','cache_busy') then p_data->>'imageError' else 'no_match' end end,
   image_retry_at=case when p_data->>'imageDeferred'='true' and i.body is not null and (i.body-'imageId') is distinct from ((p_data->'body')-'imageId') then null when p_data->>'imageDeferred'='true' then image_retry_at when image_id is not null or exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=p_data->'body'->>'imageId') then null when p_data->>'imageError'='rate_limit' then now()+interval '30 minutes' else now()+interval '5 minutes'*(image_attempts+1) end,verified_news=p_data->>'newsContext',body=p_data->'body',verified_room=(p_data->>'roomRevision')::bigint,notes=left(coalesce(p_data->>'notes',notes),8000),status=case when status='approved' and body is not distinct from p_data->'body' then 'approved' else 'draft' end,revision=revision+1,updated_at=now() where id=i.id;
  if i.kind='rp' then
   if i.body is distinct from p_data->'body' then
    update voc_private.ai_items set status='stale',revision=revision+1 where kind='rp' and target_date>i.target_date and status in ('draft','approved') and body is not null;
    update voc_private.ai_config set context_revision=context_revision+1 where id=1;
   end if;
   if i.target_date=today and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0) then pid:=voc_private.ai_publish(i.id);end if;
  end if;
  insert into voc_private.ai_audit(actor,action,item_id) values((p_data->>'actor')::uuid,case when pid is null then 'generated_checked' else 'auto_published' end,i.id);
  update voc_private.ai_config set /* SUCCESS_ONLY_BUDGET */ used=case when budget_day=current_date then used else 0 end+2,budget_day=current_date,lease=null,lease_until=null,last_error='',cooldown_until=null where id=1;
  return jsonb_build_object('ok',true,'postId',pid);
 else raise exception 'AI_INVALID_ACTION';end if;
end $$;

revoke all on function voc_private.ai_publish(uuid),public.voc_ai(text,jsonb),public.voc_ai_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai(text,jsonb) to authenticated;
grant execute on function public.voc_ai_worker(text,jsonb) to service_role;
commit;
select 'ai-drafts-ready' as result;
