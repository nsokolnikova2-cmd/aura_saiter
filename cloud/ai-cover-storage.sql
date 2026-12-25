-- Delivery fix for installed Star Wars mode. Does not recreate cron or text.
begin;
do $guard$
begin
 perform 1 from public.voc_room where id=1 for update;
 if exists(select 1 from voc_private.ai_config where lease_until>now()) then
  raise exception 'AI_BUSY: wait 3 minutes, then run this code again.';
 end if;
end $guard$;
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


-- AI-RELIABILITY-COLUMNS-BEGIN
alter table voc_private.ai_config add column if not exists calendar_tick_at timestamptz;
alter table voc_private.ai_items add column if not exists failure_code text not null default '';
alter table voc_private.ai_items add column if not exists failure_day date;
alter table voc_private.ai_items add column if not exists failure_count_today integer not null default 0;
alter table voc_private.ai_items add column if not exists text_retry_at timestamptz;
alter table voc_private.ai_items add column if not exists rewrite_requested boolean not null default false;
alter table voc_private.ai_items add column if not exists presentation jsonb not null default '{}';
alter table voc_private.ai_items add column if not exists deleted_at timestamptz;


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

create or replace function voc_private.ai_failure_ready(i voc_private.ai_items,last_error text default '') returns boolean
language sql stable set search_path='' as $$
 select i.failures<3 or i.failure_code='AI_PROVIDER_LIMIT' or (
  coalesce(nullif(i.failure_code,''),last_error) in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED')
  and (i.text_retry_at is null or i.text_retry_at<=now())
  and (i.failure_day is distinct from current_date or i.failure_count_today<6)
 )
$$;

create or replace function voc_private.ai_text_needed(i voc_private.ai_items) returns boolean
language sql stable security definer set search_path='' as $$
 select not voc_private.ai_body_valid(i.body) or i.status='stale' or (
  i.target_date<=(now() at time zone c.timezone)::date+1 and
  (case when i.verified_news is not null then i.verified_news is distinct from md5(coalesce(r.state->'articles','{}')::text)
   else i.verified_room is distinct from r.state_revision end))
 from voc_private.ai_config c cross join public.voc_room r where c.id=1 and r.id=1
$$;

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

-- STORAGE-BUCKET-BEGIN
-- Public reads, service uploads only. No new browser write policy.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('voc-ai-covers','voc-ai-covers',true,2097152,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=true,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
-- STORAGE-BUCKET-END
do $activate$
begin
 if exists(select 1 from voc_private.ai_config where id=1 and image_delivery<>'storage') then
  update voc_private.ai_items i set body=body-'imageId',image_attempted=false,image_attempts=0,image_retry_at=null,image_error='',revision=revision+1
   where i.kind='rp' and i.status in ('draft','approved')
    and i.target_date >= (select (now() at time zone timezone)::date from voc_private.ai_config where id=1)
    and not exists(select 1 from voc_private.ai_media m,voc_private.ai_cover_cache cache,voc_private.ai_config c
     where m.id::text=i.body->>'imageId' and m.approved and cache.ready and c.id=1
      and m.url=regexp_replace(c.endpoint,'/functions/v1/ai-editor$','')||'/storage/v1/object/public/voc-ai-covers/'||cache.path);
  update voc_private.ai_config set image_delivery='storage' where id=1;
 end if;
end $activate$;
revoke all on function voc_private.ai_image_needed(voc_private.ai_items),voc_private.ai_store_image(jsonb),voc_private.ai_publish(uuid) from public,anon,authenticated;
revoke all on function voc_private.ai_failure_ready(voc_private.ai_items,text),public.voc_ai_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_worker(text,jsonb) to service_role;
commit;
select image_source,image_delivery from voc_private.ai_config where id=1;
