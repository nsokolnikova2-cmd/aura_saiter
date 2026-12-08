-- Add editor-requested standalone RP topics; no changes to existing drafts or schedule.
begin;
alter table voc_private.ai_items add column if not exists generation_mode text not null default 'facts';
do $constraint$
begin
 if not exists(select 1 from pg_constraint where conrelid='voc_private.ai_items'::regclass and conname='ai_items_generation_mode_check') then
  alter table voc_private.ai_items add constraint ai_items_generation_mode_check check(generation_mode in ('facts','topic'));
 end if;
end $constraint$;

-- Reuse canonical authorization, ban checks, locking and draft ownership.
-- Each call creates one independent assistant item, never a calendar RP slot.
create or replace function public.voc_ai_topic(p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare created jsonb;i voc_private.ai_items;topic text;brief text;
begin
 if p_data is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>30000 then raise exception 'AI_INVALID_TOPIC';end if;
 if jsonb_typeof(p_data->'topic') is distinct from 'string' or (p_data ? 'brief' and jsonb_typeof(p_data->'brief') is distinct from 'string') then raise exception 'AI_INVALID_TOPIC';end if;
 topic:=btrim(p_data->>'topic');brief:=btrim(coalesce(p_data->>'brief',''));
 if char_length(topic) not between 3 and 300 or char_length(brief)>6000 then raise exception 'AI_INVALID_TOPIC';end if;
 created:=public.voc_ai('new','{}'::jsonb);
 update voc_private.ai_items set generation_mode='topic',notes='Тема редактора: '||topic||case when brief='' then '' else E'\n\nПожелания редактора: '||brief end
  where id=(created->>'id')::uuid and owner_id=auth.uid() and kind='assistant' returning * into i;
 if not found then raise exception 'AI_DRAFT_NOT_FOUND';end if;
 insert into voc_private.ai_audit(actor,action,item_id) values(auth.uid(),'topic_requested',i.id);
 return to_jsonb(i);
end $$;
revoke all on function public.voc_ai_topic(jsonb) from public,anon;
grant execute on function public.voc_ai_topic(jsonb) to authenticated;
-- TOPIC-PUBLICATION-BEGIN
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
revoke all on function voc_private.ai_publish(uuid) from public,anon,authenticated;
-- TOPIC-PUBLICATION-END
commit;
select 'editor-topics-ready' as editor_topics;
