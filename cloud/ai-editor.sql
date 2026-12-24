-- Run AFTER roles.sql. AI stays OFF until an owner/deputy enables it.
-- Optional scheduler at end needs Supabase pg_cron + pg_net.
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;
create table if not exists voc_private.ai_config (
 id int primary key check(id=1), enabled boolean not null default false,
 auto_publish boolean not null default false, timezone text not null default 'Europe/Moscow',
 publish_hour int not null default 9 check(publish_hour between 0 and 23),
 canon text not null default 'Галактическая Республика. Все автоматические новости — вымышленный RP. Не менять крупные события канона без указания редакции.',
 context_revision bigint not null default 0,
 scheduler_token text not null default gen_random_uuid()::text||gen_random_uuid()::text,
 endpoint text not null default 'https://sjpdmrelfhmjyprtiohb.supabase.co/functions/v1/ai-editor',
 budget_day date not null default current_date, used int not null default 0,
 daily_limit int not null default 20 check(daily_limit between 2 and 50),
 lease uuid, lease_until timestamptz, cooldown_until timestamptz, last_error text not null default ''
);
alter table voc_private.ai_config add column if not exists batch_until date;
alter table voc_private.ai_config add column if not exists image_source text not null default 'commons';
alter table voc_private.ai_config add column if not exists image_delivery text not null default 'direct';
alter table voc_private.ai_config add column if not exists image_provider text not null default 'wookieepedia';
insert into voc_private.ai_config(id) values(1) on conflict do nothing;
create table if not exists voc_private.ai_items (
 id uuid primary key default gen_random_uuid(), kind text not null check(kind in ('rp','assistant')),
 target_date date, owner_id uuid references public.voc_profiles(id),
 status text not null default 'draft' check(status in ('draft','approved','paused','published','stale')),
 body jsonb, verified_room bigint, notes text not null default '', revision bigint not null default 1,
 post_id text, updated_at timestamptz not null default now(),
 unique(target_date), check((kind='rp')=(target_date is not null))
);
alter table voc_private.ai_items add column if not exists failures int not null default 0;
alter table voc_private.ai_items add column if not exists problems jsonb not null default '[]';
alter table voc_private.ai_items add column if not exists verified_news text;
alter table voc_private.ai_items add column if not exists image_attempted boolean not null default false;
alter table voc_private.ai_items add column if not exists image_attempts int not null default 0;
alter table voc_private.ai_items add column if not exists image_retry_at timestamptz;
alter table voc_private.ai_items add column if not exists image_error text not null default '';
-- AI-RELIABILITY-COLUMNS-BEGIN
alter table voc_private.ai_config add column if not exists calendar_tick_at timestamptz;
alter table voc_private.ai_items add column if not exists failure_code text not null default '';
alter table voc_private.ai_items add column if not exists failure_day date;
alter table voc_private.ai_items add column if not exists failure_count_today integer not null default 0;
alter table voc_private.ai_items add column if not exists text_retry_at timestamptz;
alter table voc_private.ai_items add column if not exists rewrite_requested boolean not null default false;
alter table voc_private.ai_items add column if not exists presentation jsonb not null default '{}';
alter table voc_private.ai_items add column if not exists deleted_at timestamptz;
-- AI-RELIABILITY-COLUMNS-END
create table if not exists voc_private.ai_media (
 id uuid primary key default gen_random_uuid(),url text not null,source text not null,
 title text not null,credit text not null,license text not null,tags text not null,
 approved boolean not null default false,created_at timestamptz not null default now()
);
create table if not exists voc_private.ai_audit (
 id bigint generated always as identity primary key,actor uuid,action text not null,item_id uuid,
 created_at timestamptz not null default now()
);
revoke all on all tables in schema voc_private from public,anon,authenticated;
alter table voc_private.ai_config enable row level security;
alter table voc_private.ai_items enable row level security;
alter table voc_private.ai_media enable row level security;
alter table voc_private.ai_audit enable row level security;

-- Due-ness is checked separately so one-shot batches survive retry backoff.
-- COVER-CACHE-BEGIN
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
-- COVER-CACHE-END

-- Read-only cover usage; never sent to the text model or exposed to browsers.
create or replace function public.voc_ai_cover_usage(p_action text,p_data jsonb default '{}') returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('urls',coalesce((
  select jsonb_agg(url order by sort_group,sort_at desc) from (
   (select 0 as sort_group,extract(epoch from i.target_date::timestamp) as sort_at,m.url
    from voc_private.ai_items i join voc_private.ai_media m on m.id::text=i.body->>'imageId'
    where i.kind='rp' and i.status in ('draft','approved') and m.approved
     and i.id::text is distinct from p_data->>'id'
     and i.target_date between (select (now() at time zone timezone)::date from voc_private.ai_config where id=1)
      and (select (now() at time zone timezone)::date+13 from voc_private.ai_config where id=1)
    order by i.target_date limit 20)
   union all
   (select 1 as sort_group,case when a.value->>'createdAt' ~ '^[0-9]{1,16}$' then (a.value->>'createdAt')::numeric else 0 end as sort_at,a.value->>'bannerImage' as url
    from public.voc_room r,jsonb_each(coalesce(r.state->'articles','{}')) a
    where r.id=1 and nullif(a.value->>'bannerImage','') is not null
    order by sort_at desc limit 40)
  ) recent
 ),'[]'::jsonb))
$$;
revoke all on function public.voc_ai_cover_usage(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_cover_usage(text,jsonb) to service_role;

-- DATABANK-SOURCE-BEGIN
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
revoke all on function voc_private.ai_starwars_source_ok(text) from public,anon,authenticated;
-- DATABANK-SOURCE-END

create or replace function voc_private.ai_image_needed(i voc_private.ai_items) returns boolean
language sql stable security definer set search_path='' as $$
 select i.kind='rp' and i.status in ('draft','approved') and i.body is not null and i.image_attempts<4
  and not exists(select 1 from voc_private.ai_media m where m.approved and m.id::text=i.body->>'imageId' and ((select image_source from voc_private.ai_config where id=1)<>'starwars' or voc_private.ai_starwars_source_ok(m.source)) and ((select image_delivery from voc_private.ai_config where id=1)<>'storage' or exists(select 1 from voc_private.ai_cover_cache cache,voc_private.ai_config cfg where cache.ready and cfg.id=1 and m.url=regexp_replace(cfg.endpoint,'/functions/v1/ai-editor$','')||'/storage/v1/object/public/voc-ai-covers/'||cache.path)))
$$;

create or replace function voc_private.ai_escape(v text) returns text language sql immutable set search_path='' as $$
 select replace(replace(replace(replace(coalesce(v,''),'&','&amp;'),'<','&lt;'),'>','&gt;'),'"','&quot;')
$$;
create or replace function voc_private.ai_body_valid(b jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare p jsonb;
begin
 if jsonb_typeof(b) is distinct from 'object' or octet_length(b::text)>25000
 or jsonb_typeof(b->'title') is distinct from 'string' or char_length(trim(b->>'title')) not between 3 and 180
 or jsonb_typeof(b->'lead') is distinct from 'string' or char_length(b->>'lead') not between 5 and 800
 or jsonb_typeof(b->'paragraphs') is distinct from 'array' then return false; end if;
 if jsonb_array_length(b->'paragraphs') not between 1 and 12 then return false; end if;
 for p in select value from jsonb_array_elements(b->'paragraphs') loop
  if jsonb_typeof(p)<>'string' or char_length(p#>>'{}') not between 1 and 2500 then return false; end if;
 end loop;
 return true;
end $$;

-- Service-only fixed-host metadata. Star Wars nonfree sources are explicitly marked, never claimed CC-licensed.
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

-- DRAFT-EDITOR-BEGIN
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
-- DRAFT-EDITOR-END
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

create or replace function voc_private.ai_scheduler_ready() returns boolean language plpgsql stable security definer set search_path='' as $$
declare ready boolean;
begin
 if to_regclass('cron.job') is null then return false;end if;
 execute 'select exists(select 1 from cron.job where jobname=''voc-ai-editor'' and active)' into ready;
 return ready;
end $$;

-- All interactive actions derive the actor from Supabase Auth. Never from body/JWT metadata.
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

-- EDITOR-TOPICS-BEGIN
-- Add editor-requested standalone RP topics; no changes to existing drafts or schedule.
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
select 'editor-topics-ready' as editor_topics;
-- EDITOR-TOPICS-END

-- Service-only worker. Lease + revision checks reject stale AI results, duplicate
-- cron calls and saves racing human edits. Only saved, checked results consume the local budget.
create or replace function voc_private.ai_failure_ready(i voc_private.ai_items,last_error text default '') returns boolean
language sql stable set search_path='' as $$
 select i.failures<3 or i.failure_code='AI_PROVIDER_LIMIT' or (
  coalesce(nullif(i.failure_code,''),last_error) in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED')
  and (i.text_retry_at is null or i.text_retry_at<=now())
  and (i.failure_day is distinct from current_date or i.failure_count_today<6)
 )
$$;
revoke all on function voc_private.ai_failure_ready(voc_private.ai_items,text) from public,anon,authenticated;

create or replace function voc_private.ai_text_needed(i voc_private.ai_items) returns boolean
language sql stable security definer set search_path='' as $$
 select not voc_private.ai_body_valid(i.body) or i.status='stale' or (
  i.target_date<=(now() at time zone c.timezone)::date+1 and
  (case when i.verified_news is not null then i.verified_news is distinct from md5(coalesce(r.state->'articles','{}')::text)
   else i.verified_room is distinct from r.state_revision end))
 from voc_private.ai_config c cross join public.voc_room r where c.id=1 and r.id=1
$$;
revoke all on function voc_private.ai_text_needed(voc_private.ai_items) from public,anon,authenticated;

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
revoke all on all functions in schema voc_private from public,anon,authenticated;
revoke all on function public.voc_ai(text,jsonb),public.voc_ai_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai(text,jsonb) to authenticated;
grant execute on function public.voc_ai_worker(text,jsonb) to service_role;
-- CALENDAR-STAGES-BEGIN
-- Durable cloud-calendar stages. Run only with the canonical calendar upgrade.
create table if not exists voc_private.ai_calendar_jobs (
 id uuid primary key default gen_random_uuid(),
 item_id uuid not null references voc_private.ai_items(id) on delete cascade,
 state text not null default 'queued' check(state in ('queued','running','done','failed')),
 phase text not null default 'write' check(phase in ('write','check','cover')),
 context jsonb not null,candidate jsonb,error text not null default '',
 retry_count int not null default 0,retry_at timestamptz,
 step_token uuid,step_until timestamptz,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index if not exists ai_calendar_one_active on voc_private.ai_calendar_jobs((true)) where state in ('queued','running');
alter table voc_private.ai_calendar_jobs enable row level security;
revoke all on voc_private.ai_calendar_jobs from public,anon,authenticated;

create or replace function public.voc_ai_calendar_worker(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare j voc_private.ai_calendar_jobs;c voc_private.ai_config;i voc_private.ai_items;ctx jsonb;token uuid;code text;result jsonb;
begin
 perform 1 from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 if p_action='version' then return jsonb_build_object('version',1);end if;
 select * into j from voc_private.ai_calendar_jobs where state in ('queued','running') order by created_at limit 1 for update;
 if found then
  select * into i from voc_private.ai_items where id=j.item_id for update;
  -- Never revive paused/published/edited items or a task whose lease was replaced.
  if (not c.enabled and c.batch_until is null) or i.status in ('paused','published')
   or i.target_date<(now() at time zone c.timezone)::date
   or c.lease is distinct from (j.context->>'lease')::uuid
   or c.context_revision is distinct from (j.context->>'contextRevision')::bigint
   or i.revision is distinct from (j.context->'item'->>'revision')::bigint
   or j.context->>'newsContext' is distinct from (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) then
   if c.lease=(j.context->>'lease')::uuid then update voc_private.ai_config set lease=null,lease_until=null where id=1;end if;
   update voc_private.ai_calendar_jobs set state='failed',error='AI_CONTEXT_CHANGED',context='{}',candidate=null,step_token=null,step_until=null,updated_at=now() where id=j.id;
   return jsonb_build_object('idle',true,'reason','context_changed');
  end if;
 end if;
 if p_action='take' then
  if j.id is null then
   ctx:=public.voc_ai_worker('claim','{"protocol":2,"calendarProtocol":1}'::jsonb);
   if ctx->>'idle'='true' then return ctx;end if;
   -- Compact terminal snapshots; keep only the latest 100 job records.
   delete from voc_private.ai_calendar_jobs where id in (select id from voc_private.ai_calendar_jobs where state in ('done','failed') order by updated_at desc offset 100);
   insert into voc_private.ai_calendar_jobs(item_id,context,phase,candidate)
    values((ctx->'item'->>'id')::uuid,ctx,
     case when ctx->>'imageOnly'='true' then 'cover' when ctx->>'reviewOnly'='true' then 'check' else 'write' end,
     case when ctx->>'imageOnly'='true' or ctx->>'reviewOnly'='true' then ctx->'item'->'body' else null end) returning * into j;
  end if;
  if j.state='running' and j.step_until>now() then return jsonb_build_object('taken',false,'reason','busy');end if;
  -- A killed Edge invocation resumes the SAME stage/candidate, never writes a new story silently.
  if j.state='running' and j.step_until<=now() then
   if j.retry_count>=2 then
    update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1;
    perform public.voc_ai_worker('fail',jsonb_build_object('lease',j.context->'lease','id',j.item_id,'revision',j.context->'item'->'revision','imageOnly',j.context->'imageOnly','error','AI_JOB_INTERRUPTED'));
    update voc_private.ai_calendar_jobs set state='failed',context='{}',candidate=null,error='AI_JOB_INTERRUPTED',step_token=null,step_until=null,updated_at=now() where id=j.id;
    return jsonb_build_object('taken',false,'reason','retry_exhausted');
   end if;
   update voc_private.ai_calendar_jobs set state='queued',retry_count=retry_count+1,error='AI_JOB_INTERRUPTED',step_token=null,step_until=null where id=j.id returning * into j;
  end if;
  if j.retry_at>now() then return jsonb_build_object('taken',false,'retryAt',j.retry_at);end if;
  token:=gen_random_uuid();
  update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1 and lease=(j.context->>'lease')::uuid;
  update voc_private.ai_calendar_jobs set state='running',step_token=token,step_until=now()+interval '130 seconds',updated_at=now() where id=j.id returning * into j;
  return to_jsonb(j)||jsonb_build_object('taken',true);
 end if;
 if j.id is null or j.id is distinct from (p_data->>'jobId')::uuid or j.state<>'running'
  or j.step_token is distinct from (p_data->>'stepToken')::uuid or j.step_until<=now() then raise exception 'AI_CONTEXT_CHANGED';end if;
 ctx:=jsonb_build_object('id',j.item_id,'lease',j.context->'lease','revision',j.context->'item'->'revision',
  'contextRevision',j.context->'contextRevision','roomRevision',j.context->'roomRevision','newsContext',j.context->'newsContext');
 if p_action='advance' and j.phase='write' then
  if not voc_private.ai_body_valid(p_data->'candidate') then raise exception 'AI_INVALID_ARTICLE';end if;
  update voc_private.ai_calendar_jobs set phase='check',candidate=p_data->'candidate',state='queued',retry_count=0,retry_at=null,error='',step_token=null,step_until=null,updated_at=now() where id=j.id;
  update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1;
  return jsonb_build_object('ok',true,'phase','check');
 elsif p_action='finish' and j.phase in ('check','cover') then
  if j.phase='check' then
   -- Save and publish the checked text NOW. Cover search is a later independent job.
   result:=public.voc_ai_worker('complete',ctx||jsonb_build_object('body',j.candidate,'checked',true,'imageDeferred',true));
  else
   -- Edge may have selected an approved cached cover after take. Honour that
   -- explicit result; old Edge versions still fall back to the saved candidate.
   result:=public.voc_ai_worker('complete_image',ctx||(p_data-'jobId'-'stepToken')||jsonb_build_object('imageId',case when p_data ? 'imageId' then p_data->'imageId' else j.candidate->'imageId' end));
  end if;
  update voc_private.ai_calendar_jobs set state='done',context='{}',candidate=null,error='',step_token=null,step_until=null,updated_at=now() where id=j.id;
  return result;
 elsif p_action='fail' then
  code:=left(coalesce(p_data->>'error','AI_PROVIDER_FAILED'),150);
  if code in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED') and j.retry_count<2 then
   update voc_private.ai_calendar_jobs set state='queued',retry_count=retry_count+1,retry_at=now()+interval '1 minute',error=code,step_token=null,step_until=null,updated_at=now() where id=j.id;
   update voc_private.ai_config set lease_until=now()+interval '3 minutes',last_error=code where id=1;
   return jsonb_build_object('retry',true);
  end if;
  perform public.voc_ai_worker('fail',ctx||jsonb_build_object('imageOnly',j.context->'imageOnly','error',code,'problems',coalesce(p_data->'problems','[]'::jsonb)));
  update voc_private.ai_calendar_jobs set state='failed',context='{}',candidate=null,error=code,step_token=null,step_until=null,updated_at=now() where id=j.id;
  return jsonb_build_object('retry',false);
 end if;
 raise exception 'AI_INVALID_ACTION';
end $$;
revoke all on function public.voc_ai_calendar_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_calendar_worker(text,jsonb) to service_role;

create or replace function voc_private.ai_release_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c voc_private.ai_config;i voc_private.ai_items;j voc_private.ai_calendar_jobs;reason text;ready boolean;active boolean:=false;local_now timestamp;retry timestamptz;
begin
 select * into c from voc_private.ai_config where id=1;
 local_now:=now() at time zone c.timezone;
 select * into i from voc_private.ai_items where kind='rp' and target_date=local_now::date;
 select * into j from voc_private.ai_calendar_jobs where item_id=i.id and state in ('queued','running') and context->>'lease'=c.lease::text order by created_at desc limit 1;
 if to_regclass('cron.job') is not null then execute 'select exists(select 1 from cron.job where jobname=''voc-ai-publish'' and active)' into active;end if;
 ready:=i.status in ('draft','approved') and not voc_private.ai_text_needed(i);
 retry:=greatest(j.retry_at,i.text_retry_at,c.cooldown_until);
 reason:=case
  when i.status='published' then 'published' when i.status='paused' then 'paused'
  when not c.auto_publish then 'auto_publish_off'
  when not active then 'publication_scheduler_missing'
  when ready then case when local_now::time<make_time(c.publish_hour,0,0) then 'ready_waiting_hour' else 'ready_due' end
  when not c.enabled and c.batch_until is null then 'preparation_off'
  when not voc_private.ai_scheduler_ready() then 'preparation_scheduler_missing'
  when j.state='running' and j.step_until>now() then 'running'
  when j.retry_at>now() then 'stage_retry'
  when j.state='queued' then 'queued_stage'
  when c.lease_until>now() then 'worker_busy'
  when c.cooldown_until>now() then case when c.last_error='AI_PROVIDER_LIMIT' then 'provider_quota' else 'cooldown' end
  when c.budget_day=current_date and c.used+2>c.daily_limit then 'daily_budget'
  when i.id is not null and not voc_private.ai_failure_ready(i,c.last_error) then
   case when i.failure_code in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED','AI_JOB_INTERRUPTED') then 'retry_wait' else 'needs_attention' end
  when i.id is null then 'not_planned'
  when voc_private.ai_body_valid(i.body) then 'needs_recheck' else 'needs_text' end;
 return jsonb_build_object('version',1,'date',local_now::date,'localTime',local_now,'timezone',c.timezone,'publishHour',c.publish_hour,
  'reason',reason,'ready',coalesce(ready,false),'late',local_now::time>=make_time(c.publish_hour,0,0) and coalesce(i.status<>'published',true),
  'lastTickAt',c.calendar_tick_at,'phase',j.phase,'retryAt',retry,'code',coalesce(nullif(j.error,''),i.failure_code),'postId',i.post_id,'publicationSchedulerReady',active);
end $$;
revoke all on function voc_private.ai_release_status() from public,anon,authenticated;
-- CALENDAR-STAGES-END
-- MANUAL-BACKGROUND-BEGIN
-- Durable, staged manual AI jobs. Existing drafts, schedule, Worker and secrets stay intact.
create table if not exists voc_private.ai_manual_jobs (
 id uuid primary key default gen_random_uuid(),
 actor uuid not null references auth.users(id),request_id uuid not null,
 item_id uuid not null references voc_private.ai_items(id) on delete cascade,
 state text not null default 'queued' check(state in ('queued','running','done','failed')),
 phase text not null default 'write' check(phase in ('write','check','cover')),
 context jsonb not null,candidate jsonb,result jsonb,error text not null default '',
 step_token uuid,step_until timestamptz,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(actor,request_id)
);
alter table voc_private.ai_manual_jobs add column if not exists retry_count integer not null default 0;
alter table voc_private.ai_manual_jobs add column if not exists retry_at timestamptz;
alter table voc_private.ai_manual_jobs enable row level security;
revoke all on voc_private.ai_manual_jobs from public,anon,authenticated;

create or replace function public.voc_ai_manual_worker(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare j voc_private.ai_manual_jobs;c voc_private.ai_config;a public.voc_profiles;ctx jsonb;r jsonb;token uuid;code text;
begin
 -- Same lock order as the canonical worker: room, config, then task.
 perform 1 from public.voc_room where id=1 for update;
 select * into c from voc_private.ai_config where id=1 for update;
 select * into a from public.voc_profiles where id=(p_data->>'actor')::uuid;
 if not found or a.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
 if a.access_role='editor' and exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||a.id::text)) then raise exception 'BANNED';end if;
 if p_action='version' then return jsonb_build_object('version',1,'recoveryVersion',1);end if;
 if p_action='resume' then
  select * into j from voc_private.ai_manual_jobs where actor=a.id and state in ('queued','running') order by created_at desc limit 1 for update;
  if not found then return jsonb_build_object('idle',true);end if;
 elsif p_action='start' then
  if p_data->>'requestId' is null then raise exception 'AI_INVALID_REQUEST';end if;
  select * into j from voc_private.ai_manual_jobs where actor=a.id and request_id=(p_data->>'requestId')::uuid for update;
  if found then
   if coalesce(j.context->'request'->>'id','')<>coalesce(p_data->>'id','') or coalesce(j.context->'request'->>'notes','')<>coalesce(p_data->>'notes','') then raise exception 'AI_INVALID_REQUEST';end if;
  else
   -- An unfinished task is never replaced by a second click, even with another request ID.
   select * into j from voc_private.ai_manual_jobs where actor=a.id and state in ('queued','running') order by created_at limit 1 for update;
   if found then
    if j.step_until>now() or c.lease_until>now() then raise exception 'AI_JOB_BUSY';end if;
    update voc_private.ai_manual_jobs set context=jsonb_build_object('request',context->'request'),state='failed',error='AI_JOB_INTERRUPTED',updated_at=now() where id=j.id;
   end if;
   ctx:=public.voc_ai_worker('claim',jsonb_build_object('protocol',2,'actor',a.id)|| (p_data-'actor'-'requestId'-'jobId'));
   if ctx->>'idle'='true' then return ctx;end if;
   insert into voc_private.ai_manual_jobs(actor,request_id,item_id,context)
    values(a.id,(p_data->>'requestId')::uuid,(ctx->'item'->>'id')::uuid,ctx||jsonb_build_object('request',p_data-'actor'-'requestId'-'jobId')) returning * into j;
   if ctx->>'imageOnly'='true' then update voc_private.ai_manual_jobs set candidate=ctx->'item'->'body',phase='cover' where id=j.id returning * into j;end if;
  end if;
 else
  select * into j from voc_private.ai_manual_jobs where id=(p_data->>'jobId')::uuid and actor=a.id for update;
  if not found then raise exception 'AI_DRAFT_NOT_READY';end if;
 end if;
 select * into c from voc_private.ai_config where id=1;
 -- Never continue a task after another worker has acquired the shared lease.
 if j.state in ('queued','running') and (
  c.lease is distinct from (j.context->>'lease')::uuid
  or c.context_revision is distinct from (j.context->>'contextRevision')::bigint
  or not exists(select 1 from voc_private.ai_items i where i.id=j.item_id and i.revision=(j.context->'item'->>'revision')::bigint and i.status not in ('paused','published') and (i.kind<>'assistant' or a.access_role<>'editor' or i.owner_id=a.id))
  or (case when j.context->>'newsContext' is not null then j.context->>'newsContext' is distinct from (select md5(coalesce(state->'articles','{}')::text) from public.voc_room where id=1) else (j.context->>'roomRevision')::bigint is distinct from (select state_revision from public.voc_room where id=1) end)
  or (j.state='running' and j.step_until<=now())) then
  code:=case when j.state='running' and j.step_until<=now() then 'AI_JOB_INTERRUPTED' else 'AI_CONTEXT_CHANGED' end;
  if c.lease=(j.context->>'lease')::uuid and c.lease_until>now() then
   perform public.voc_ai_worker('fail',jsonb_build_object('lease',j.context->'lease','id',j.item_id,'revision',j.context->'item'->'revision','imageOnly',j.context->'imageOnly','error',code));
  end if;
  update voc_private.ai_manual_jobs set context=jsonb_build_object('request',context->'request'),state='failed',error=code,updated_at=now() where id=j.id returning * into j;
 end if;
 if p_action='take' and j.state='queued' and j.retry_at>now() then
  return jsonb_build_object('taken',false,'retryAt',j.retry_at);
 end if;
 if p_action='take' and j.state='queued' then
  token:=gen_random_uuid();
  update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1 and lease=(j.context->>'lease')::uuid;
  update voc_private.ai_manual_jobs set state='running',step_token=token,step_until=now()+interval '130 seconds',updated_at=now() where id=j.id returning * into j;
  return to_jsonb(j)||jsonb_build_object('taken',true);
 elsif p_action in ('advance','finish','fail') then
  if j.state<>'running' or j.step_token is distinct from (p_data->>'stepToken')::uuid or j.step_until<=now() then raise exception 'AI_CONTEXT_CHANGED';end if;
  if p_action='advance' then
   if j.phase='write' then
    if not voc_private.ai_body_valid(p_data->'candidate') then raise exception 'AI_INVALID_ARTICLE';end if;
    update voc_private.ai_manual_jobs set candidate=p_data->'candidate',retry_count=0,retry_at=null,error='',phase='check',state='queued',step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
   elsif j.phase='check' then
    update voc_private.ai_manual_jobs set phase='cover',retry_count=0,retry_at=null,error='',state='queued',step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
   else raise exception 'AI_INVALID_ACTION';end if;
  else
   ctx:=jsonb_build_object('id',j.item_id,'lease',j.context->'lease','revision',j.context->'item'->'revision','contextRevision',j.context->'contextRevision','roomRevision',j.context->'roomRevision','actor',j.actor);
   if j.context ? 'newsContext' then ctx:=ctx||jsonb_build_object('newsContext',j.context->'newsContext');end if;
   if j.context->'request' ? 'notes' then ctx:=ctx||jsonb_build_object('notes',j.context->'request'->'notes');end if;
   if p_action='fail' then
    code:=left(coalesce(p_data->>'error','AI_PROVIDER_FAILED'),150);
    if code in ('AI_PROVIDER_TIMEOUT','AI_PROVIDER_FAILED') and j.retry_count<2 then
     update voc_private.ai_config set lease_until=now()+interval '3 minutes' where id=1 and lease=(j.context->>'lease')::uuid;
     update voc_private.ai_manual_jobs set state='queued',retry_count=retry_count+1,retry_at=now()+interval '30 seconds',error=code,step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
     return jsonb_build_object('jobId',j.id,'itemId',j.item_id,'state',j.state,'phase',j.phase,'retryAt',j.retry_at,'retryCount',j.retry_count,'error',j.error);
    end if;
    perform public.voc_ai_worker('fail',ctx||jsonb_build_object('error',code,'imageOnly',j.context->'imageOnly','problems',coalesce(p_data->'problems','[]'::jsonb)));
    update voc_private.ai_manual_jobs set context=jsonb_build_object('request',context->'request'),state='failed',error=code,step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
   else
    if j.phase<>'cover' then raise exception 'AI_INVALID_ACTION';end if;
    j.candidate:=j.candidate-'imageId';
    if p_data->>'imageId' is not null then j.candidate:=j.candidate||jsonb_build_object('imageId',p_data->>'imageId');end if;
    r:=public.voc_ai_worker(case when j.context->>'imageOnly'='true' then 'complete_image' else 'complete' end,
     ctx||jsonb_build_object('body',j.candidate,'checked',true,'image',p_data->'image','imageError',p_data->'imageError','imageId',j.candidate->'imageId'));
    update voc_private.ai_manual_jobs set context=jsonb_build_object('request',context->'request'),candidate=null,state='done',result=r,step_token=null,step_until=null,updated_at=now() where id=j.id returning * into j;
   end if;
  end if;
 elsif p_action not in ('start','status','take','resume') then raise exception 'AI_INVALID_ACTION';end if;
 return jsonb_build_object('jobId',j.id,'itemId',j.item_id,'state',j.state,'phase',j.phase,'retryAt',j.retry_at,'retryCount',j.retry_count,'error',j.error,'result',j.result);
end $$;
revoke all on function public.voc_ai_manual_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_manual_worker(text,jsonb) to service_role;
-- MANUAL-BACKGROUND-END
commit;
-- SCHEDULER-BEGIN
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
revoke all on net.http_request_queue,net._http_response from public,anon,authenticated;
create or replace function voc_private.ai_dispatch() returns void language plpgsql security definer set search_path='' as $$
declare c voc_private.ai_config;active_calendar boolean;
begin
 perform voc_private.ai_publish_due();
 select * into c from voc_private.ai_config where id=1;
 if c.enabled then
  insert into voc_private.ai_items(kind,target_date) select 'rp',d::date from generate_series(((now() at time zone c.timezone)::date)::timestamp,(((now() at time zone c.timezone)::date)+13)::timestamp,interval '1 day') d on conflict(target_date) do nothing;
 end if;
 select exists(select 1 from voc_private.ai_calendar_jobs where state in ('queued','running')) into active_calendar;
 -- A queued calendar stage owns the lease across cron ticks; a manual lease still blocks it.
 if active_calendar then
  if exists(select 1 from voc_private.ai_calendar_jobs where state='running' and step_until>now()) then return;end if;
 else
  if c.batch_until is not null and not exists(select 1 from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and c.batch_until and status not in ('paused','published') and (voc_private.ai_text_needed(ai_items) or voc_private.ai_image_needed(ai_items))) then
   update voc_private.ai_config set batch_until=null where id=1;c.batch_until:=null;
  end if;
  if (not c.enabled and c.batch_until is null) or c.lease_until>now() then return;end if;
  -- Text/model cooldown does not block a separately eligible cover operation.
  if c.cooldown_until>now() and not exists(select 1 from voc_private.ai_items where kind='rp' and deleted_at is null and status in ('draft','approved') and body is not null and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and voc_private.ai_failure_ready(ai_items,c.last_error) and not(target_date=(now() at time zone c.timezone)::date and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))) then return;end if;
  if exists(select 1 from voc_private.ai_items where id=(select id from voc_private.ai_items where kind='rp' and deleted_at is null and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and status not in ('paused','published') and voc_private.ai_text_needed(ai_items) order by target_date limit 1) and not voc_private.ai_failure_ready(ai_items,c.last_error))
   and not exists(select 1 from voc_private.ai_items where kind='rp' and deleted_at is null and status in ('draft','approved') and body is not null and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now()) and voc_private.ai_failure_ready(ai_items,c.last_error) and not(target_date=(now() at time zone c.timezone)::date and c.enabled and c.auto_publish and (now() at time zone c.timezone)::time>=make_time(c.publish_hour,0,0))) then return;end if;
  if c.budget_day=current_date and c.used+2>c.daily_limit and not exists(select 1 from voc_private.ai_items where kind='rp' and target_date between (now() at time zone c.timezone)::date and coalesce(c.batch_until,(now() at time zone c.timezone)::date+13) and status in ('draft','approved') and body is not null and not voc_private.ai_text_needed(ai_items) and voc_private.ai_image_needed(ai_items) and (image_retry_at is null or image_retry_at<=now())) then return;end if;
 end if;
 perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('action','tick','token',c.scheduler_token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
end $$;
revoke all on function voc_private.ai_dispatch() from public,anon,authenticated;
select cron.unschedule(jobid) from cron.job where jobname='voc-ai-editor';
select cron.schedule('voc-ai-editor','* * * * *','select voc_private.ai_dispatch();');
-- Separate SQL-only transaction: a later dispatch/HTTP error cannot roll back publication.
select cron.schedule('voc-ai-publish','* * * * *','select voc_private.ai_publish_due();');
-- SCHEDULER-END
