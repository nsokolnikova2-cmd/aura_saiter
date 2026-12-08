-- Independent scheduled publication; preserve chronology checks and existing data.
-- Requires an existing AI-editor installation (including its pg_cron scheduler).
-- No Edge deployment, Worker, secrets, queue reset or settings changes.
begin;
select id from public.voc_room where id=1 for update;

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

create or replace function voc_private.ai_publish_due() returns text language plpgsql security definer set search_path='' as $$
declare c voc_private.ai_config;i voc_private.ai_items;rv bigint;
begin
 select state_revision into rv from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 if not c.auto_publish then return null;end if;
 select * into i from voc_private.ai_items where kind='rp' and target_date=(now() at time zone c.timezone)::date
  and status in ('draft','approved') and voc_private.ai_body_valid(body) and (case when verified_news is not null then verified_news=(select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) else verified_room=rv end) for update;
 if not found or (now() at time zone c.timezone)::time<make_time(c.publish_hour,0,0) then return null;end if;
 return voc_private.ai_publish(i.id);
end $$;

-- A named schedule is updated in place on reinstallation (no duplicate job).
-- Separate SQL-only transaction: generation/HTTP failures cannot roll it back.
select cron.schedule('voc-ai-publish','* * * * *','select voc_private.ai_publish_due();');
revoke all on function voc_private.ai_publish(uuid),voc_private.ai_publish_due() from public,anon,authenticated;
commit;
select 'ai-autopublish-ready' as result;

-- Read-only diagnosis: neither enable publication nor modify a draft here.
select now() at time zone c.timezone as local_time,c.timezone,c.publish_hour,
 c.enabled as background_preparation,c.auto_publish,
 i.target_date,i.status,i.post_id,
 case
  when not c.auto_publish then 'auto_publish_off'
  when i.id is null then 'no_item_today'
  when i.status='published' then 'published'
  when i.status='paused' then 'paused'
  when i.status='stale' then 'needs_recheck'
  when not voc_private.ai_body_valid(i.body) then 'text_not_ready'
  when (case when i.verified_news is not null then
    i.verified_news is distinct from md5(coalesce(r.state->'articles','{}')::text)
    else i.verified_room is distinct from r.state_revision end) then 'context_needs_recheck'
  when (now() at time zone c.timezone)::time<make_time(c.publish_hour,0,0) then 'waiting_for_hour'
  else 'ready_for_next_minute_tick'
 end as publication_state,
 exists(select 1 from cron.job where jobname='voc-ai-publish' and active) as publication_cron_active
from voc_private.ai_config c cross join public.voc_room r
left join voc_private.ai_items i on i.kind='rp' and i.target_date=(now() at time zone c.timezone)::date
where c.id=1 and r.id=1;
