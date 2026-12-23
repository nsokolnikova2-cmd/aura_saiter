-- Star Wars image-source upgrade for installed SQL16+. Full function replacements.
begin;
do $guard$
begin
 perform 1 from public.voc_room where id=1 for update;
 if exists(select 1 from voc_private.ai_config where lease_until>now()) then
  raise exception 'AI_BUSY: wait 3 minutes, then run this code again.';
 end if;
end $guard$;
alter table voc_private.ai_config add column if not exists image_source text not null default 'commons';
alter table voc_private.ai_config add column if not exists image_delivery text not null default 'direct';
alter table voc_private.ai_config add column if not exists image_provider text not null default 'wookieepedia';

-- Service-only manifest. Reservation cap covers completed and failed/unknown uploads;
-- never evict objects referenced by published articles. No browser write access.
create table if not exists voc_private.ai_cover_cache (
 path text primary key check(path ~ '^[a-f0-9]{64}\.(jpg|png|webp)$'),
 bytes int not null check(bytes between 1 and 2097152),
 ready boolean not null default false,
 lease uuid,lease_until timestamptz,created_at timestamptz not null default now()
);
alter table voc_private.ai_cover_cache enable row level security;
revoke all on voc_private.ai_cover_cache from public,anon,authenticated;
create or replace function public.voc_ai_cover_cache(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare entry voc_private.ai_cover_cache;token uuid;n bigint;total bigint;requested int;object_path text:=p_data->>'path';
begin
 if coalesce(object_path,'') !~ '^[a-f0-9]{64}\.(jpg|png|webp)$' then raise exception 'AI_IMAGE_STORAGE_FAILED';end if;
 -- One independent lock avoids racing manual preview uploads from multiple staff.
 perform pg_advisory_xact_lock(1940736291);
 select * into entry from voc_private.ai_cover_cache where path=object_path for update;
 if p_action='get' then return jsonb_build_object('ready',coalesce(entry.ready,false));end if;
 if p_action='reserve' then
  if entry.ready then return jsonb_build_object('ready',true);end if;
  if entry.lease_until>now() then return jsonb_build_object('busy',true);end if;
  requested:=(p_data->>'bytes')::int;
  if requested is null or requested not between 1 and 2097152 then raise exception 'AI_IMAGE_STORAGE_FAILED';end if;
  select count(*),coalesce(sum(bytes),0) into n,total from voc_private.ai_cover_cache;
  if (entry.path is null and n>=256) or total-coalesce(entry.bytes,0)+requested>67108864 then raise exception 'AI_IMAGE_STORAGE_FULL';end if;
  token:=gen_random_uuid();
  insert into voc_private.ai_cover_cache(path,bytes,lease,lease_until) values(object_path,requested,token,now()+interval '3 minutes')
   on conflict(path) do update set bytes=excluded.bytes,lease=excluded.lease,lease_until=excluded.lease_until;
  return jsonb_build_object('lease',token);
 elsif p_action='complete' then
  if entry.path is null or entry.lease is null or entry.lease is distinct from (p_data->>'lease')::uuid or entry.lease_until<now() then raise exception 'AI_IMAGE_STORAGE_FAILED';end if;
  update voc_private.ai_cover_cache set ready=true,lease=null,lease_until=null where path=object_path;
  return jsonb_build_object('ready',true);
 else raise exception 'AI_INVALID_ACTION';end if;
end $$;
revoke all on function public.voc_ai_cover_cache(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_cover_cache(text,jsonb) to service_role;


create or replace function voc_private.ai_starwars_source_ok(p_source text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select case image_provider
  when 'databank' then p_source=any(array[
   'https://www.starwars.com/databank/coruscant',
   'https://www.starwars.com/databank/naboo',
   'https://www.starwars.com/databank/tatooine',
   'https://www.starwars.com/databank/chandrila',
   'https://www.starwars.com/databank/corellia',
   'https://www.starwars.com/databank/cloud-city',
   'https://www.starwars.com/databank/coruscant-air-taxi',
   'https://www.starwars.com/databank/galaxies-opera-house',
   'https://www.starwars.com/databank/mos-espa-grand-arena',
   'https://www.starwars.com/databank/astromech-droid',
   'https://www.starwars.com/databank/the-lars-homestead',
   'https://www.starwars.com/databank/mos-eisley-spaceport',
   'https://www.starwars.com/databank/kashyyyk',
   'https://www.starwars.com/databank/coruscant-senate-building',
   'https://www.starwars.com/databank/jedi-temple',
   'https://www.starwars.com/databank/mos-espa',
   'https://www.starwars.com/databank/medical-droid',
   'https://www.starwars.com/databank/lars-moisture-farm',
   'https://www.starwars.com/databank/alderaan',
   'https://www.starwars.com/databank/hoth',
   'https://www.starwars.com/databank/ryloth',
   'https://www.starwars.com/databank/lothal',
   'https://www.starwars.com/databank/dagobah',
   'https://www.starwars.com/databank/malastare',
   'https://www.starwars.com/series/clone-wars/evil-plans-episode-gallery',
   'https://www.starwars.com/series/clone-wars/heroes-on-both-sides-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/evil-plans-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/the-mandalore-plot-episode-gallery',
   'https://www.starwars.com/series/clone-wars/sphere-of-influence-episode-gallery',
   'https://www.starwars.com/series/clone-wars/heroes-on-both-sides-episode-gallery',
   'https://www.starwars.com/series/clone-wars/bounty-hunters-episode-gallery',
   'https://www.starwars.com/series/clone-wars/innocents-of-ryloth-episode-gallery',
   'https://www.starwars.com/series/clone-wars/bombad-jedi-episode-gallery',
   'https://www.starwars.com/series/clone-wars/bounty-hunters-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/the-mandalore-plot-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/assassin-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/senate-murders-episode-gallery',
   'https://www.starwars.com/series/clone-wars/corruption-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/jedi-crash-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/blue-shadow-virus-episode-gallery',
   'https://www.starwars.com/series/clone-wars/corruption-episode-gallery',
   'https://www.starwars.com/series/clone-wars/the-academy-episode-gallery',
   'https://www.starwars.com/series/clone-wars/trespass-episode-gallery',
   'https://www.starwars.com/series/clone-wars/pursuit-of-peace-episode-gallery',
   'https://www.starwars.com/series/clone-wars/senate-spy-episode-gallery',
   'https://www.starwars.com/series/clone-wars/senate-spy-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/water-war-episode-gallery',
   'https://www.starwars.com/series/clone-wars/liberty-on-ryloth-episode-gallery',
   'https://www.starwars.com/series/clone-wars/water-war-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/landing-at-point-rain-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/supply-lines-episode-gallery',
   'https://www.starwars.com/series/clone-wars/duchess-of-mandalore-episode-gallery',
   'https://www.starwars.com/series/clone-wars/supply-lines-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/liberty-on-ryloth-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/blue-shadow-virus-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/bombad-jedi-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/defenders-of-peace-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/children-of-the-force-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/hostage-crisis-concept-art-gallery',
   'https://www.starwars.com/series/clone-wars/innocents-of-ryloth-concept-art-gallery'
  ])
  when 'wookieepedia' then p_source ~ '^https://starwars\.fandom\.com/wiki/File(:|%3[Aa])'
  else false end from voc_private.ai_config where id=1),false)
$$;

create or replace function voc_private.ai_image_needed(i voc_private.ai_items) returns boolean
language sql stable security definer set search_path='' as $$
 select i.kind='rp' and i.status in ('draft','approved') and i.body is not null and i.image_attempts<4
  and not exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=i.body->>'imageId' and ((select image_source from voc_private.ai_config where id=1)<>'starwars' or voc_private.ai_starwars_source_ok(m.source)) and ((select image_delivery from voc_private.ai_config where id=1)<>'storage' or exists(select 1 from voc_private.ai_cover_cache cache,voc_private.ai_config cfg where cache.ready and cfg.id=1 and m.url=regexp_replace(cfg.endpoint,'/functions/v1/ai-editor$','')||'/storage/v1/object/public/voc-ai-covers/'||cache.path)))
$$;

create or replace function voc_private.ai_store_image(p jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare image_id uuid;
begin
 if p is null or jsonb_typeof(p)<>'object' or octet_length(p::text)>8000 then return null;end if;
 if length(coalesce(p->>'credit','')) not between 1 and 1000
 or length(coalesce(p->>'title','')) not between 1 and 200 then return null;end if;
 if not (
  (coalesce(p->>'url','') ~* '^https://upload\.wikimedia\.org/[^[:space:]?#]+\.(jpg|jpeg|png|webp)$'
   and coalesce(p->>'source','') ~ '^https://commons\.wikimedia\.org/wiki/File(:|%3[Aa])[^[:space:]]+$'
   and coalesce(p->>'license','') ~ '^(CC0|Public domain|CC BY(-SA)? (2\.0|2\.5|3\.0|4\.0))$')
  or
  (coalesce(p->>'url','') ~* '^https://static\.wikia\.nocookie\.net/starwars/images/[a-f0-9]/[a-f0-9]{2}/[^/[:space:]?#]+\.(jpg|jpeg|png|webp)/revision/latest/scale-to-width-down/(320|480|640|960|1280)$'
   and coalesce(p->>'source','') ~ '^https://starwars\.fandom\.com/wiki/File(:|%3[Aa])[^[:space:]]+$'
   and coalesce(p->>'license','')='Несвободное изображение; разрешение не подтверждено'
   and exists(select 1 from voc_private.ai_config where id=1 and image_source='starwars' and image_provider='wookieepedia' and image_delivery<>'storage'))
  or
  (voc_private.ai_starwars_source_ok(p->>'source')
   and coalesce(p->>'license','')='Несвободное изображение; разрешение не подтверждено'
   and exists(select 1 from voc_private.ai_config c,voc_private.ai_cover_cache cache
    where c.id=1 and c.image_source='starwars' and cache.ready
     and p->>'url'=regexp_replace(c.endpoint,'/functions/v1/ai-editor$','')||'/storage/v1/object/public/voc-ai-covers/'||cache.path))
 ) then return null;end if;
 select id into image_id from voc_private.ai_media where url=p->>'url' and approved order by created_at limit 1;
 if image_id is null then
  insert into voc_private.ai_media(url,source,title,credit,license,tags,approved)
  values(p->>'url',p->>'source',p->>'title',p->>'credit',p->>'license',left(coalesce(p->>'tags',''),300),true) returning id into image_id;
 end if;
 return image_id;
end $$;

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

-- Activate once: drop only Earth-cover references on unpublished, ready future RP
-- drafts and re-arm image attempts. Text, dates, approvals, verified context stay.
do $activate$
begin
 if exists(select 1 from voc_private.ai_config where id=1 and image_source<>'starwars') then
  update voc_private.ai_items i set body=body-'imageId',image_attempted=false,image_attempts=0,image_retry_at=null,image_error='',revision=revision+1
   where i.kind='rp' and i.status in ('draft','approved')
    and i.target_date >= (select (now() at time zone timezone)::date from voc_private.ai_config where id=1)
    and not exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=i.body->>'imageId' and m.source ~ '^https://starwars\.fandom\.com/wiki/File(:|%3[Aa])');
  update voc_private.ai_config set image_source='starwars' where id=1;
 end if;
end $activate$;
revoke all on function voc_private.ai_image_needed(voc_private.ai_items),voc_private.ai_store_image(jsonb),voc_private.ai_publish(uuid) from public,anon,authenticated;
commit;
select image_source as image_mode from voc_private.ai_config where id=1;
