-- «Вестник Независимых Систем» — сайт новостей КНС (подпольный «Свободный Голонет») по отдельной ссылке signal.html. Версия 4.
-- Новости пишет редакция КНС; перехваты — публикации «Голоса Корусанта», переписанные КНС (автоперехват, КНС-версия, ручной перехват).
-- Читают все, у кого есть ссылка. Пишут и правят: владелец сайта и люди, которых он добавил.
-- • Рубрики, шапка, бегущая строка, «Сводка с фронта», закреп, «Самое важное», «СРОЧНО» — из пульта редактора.
-- • «Ложь против правды»: рубрики такого вида показывают, что заявляет Республика и что «перехвачено».
-- • ИИ-перехват новых публикаций «Голоса Корусанта», ИИ-темы теневого редактора и галочка «Одновременно для КНС»
--   в ИИ-редакции основного сайта. ИИ — тот же Cloudflare Workers AI, что у ИИ-редакции (функция shadow-ai).
-- • Версия 3: свой ежедневный выпуск КНС, «Переработать с ИИ», КНС-версия под черновиком ИИ-редакции (выходит через 5 минут
--   после публикации «Голоса Корусанта»), «Ложь Республики» в любой публикации со своей надписью, своя медиатека и загрузка фото.
-- Обычный сайт и его публикации этот файл не меняет. Повторный запуск безопасен (данные сохраняются).
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

create table if not exists public.voc_shadow_posts(
  id text primary key,
  rubric text not null,
  title text not null,
  lead text not null default '',
  body text not null default '',
  image text not null default '',
  author text not null default 'Теневой редактор',
  source_id text,
  source_title text not null default '',
  source_lead text not null default '',
  ai boolean not null default false,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision int not null default 1
);
alter table public.voc_shadow_posts drop constraint if exists voc_shadow_posts_rubric_check;
alter table public.voc_shadow_posts add column if not exists status text not null default 'published';
alter table public.voc_shadow_posts add column if not exists claim text not null default '';
alter table public.voc_shadow_posts add column if not exists pinned boolean not null default false;
alter table public.voc_shadow_posts add column if not exists important boolean not null default false;
alter table public.voc_shadow_posts add column if not exists urgent_until timestamptz;
alter table public.voc_shadow_posts add column if not exists source_item uuid;
-- Откуда публикация: manual (редактор), intercept (ИИ-перехват), topic (ИИ-тема), twin (КНС-версия из ИИ-редакции).
alter table public.voc_shadow_posts add column if not exists origin text not null default 'manual';
update public.voc_shadow_posts set origin='intercept' where ai and origin='manual';
-- Версия 1 подписывала автоперехват «ИИ-перехват КНС»: для читателей это живой канал, подпись нейтральная.
update public.voc_shadow_posts set author='Служба перехвата КНС' where author='ИИ-перехват КНС';
-- «Ложь Республики»: показывать ли блок и своя надпись плашки (пусто — «РЕСПУБЛИКА ЗАЯВЛЯЕТ»).
alter table public.voc_shadow_posts add column if not exists claim_on boolean;
alter table public.voc_shadow_posts add column if not exists claim_label text not null default '';
-- КНС-версия из ИИ-редакции: фото как у публикации «Голоса Корусанта» (пока редактор не выбрал своё).
alter table public.voc_shadow_posts add column if not exists image_same boolean not null default false;
-- waiting — КНС-версия ждёт публикации «Голоса Корусанта» и выйдет через 5 минут после неё.
alter table public.voc_shadow_posts drop constraint if exists voc_shadow_posts_status_check;
alter table public.voc_shadow_posts add constraint voc_shadow_posts_status_check check (status in ('published','draft','waiting'));
-- Обновление 80: оформленный текст (размер и цвет), видео и документы — как у «Голоса Корусанта».
-- body — простой текст (для ИИ, поиска и Discord); body_html — тот же текст с оформлением (страница очищает его по белому списку).
alter table public.voc_shadow_posts add column if not exists body_html text not null default '';
alter table public.voc_shadow_posts add column if not exists videos jsonb not null default '[]';
alter table public.voc_shadow_posts add column if not exists docs jsonb not null default '[]';
create index if not exists voc_shadow_posts_item on public.voc_shadow_posts(source_item);
create index if not exists voc_shadow_posts_created on public.voc_shadow_posts(created_at desc);
create index if not exists voc_shadow_posts_source on public.voc_shadow_posts(source_id);
alter table public.voc_shadow_posts enable row level security;
revoke all on public.voc_shadow_posts from public,anon,authenticated;

create table if not exists voc_private.shadow_editors(
  user_id uuid primary key references public.voc_profiles(id) on delete cascade,
  added_by uuid,
  added_at timestamptz not null default now()
);
create table if not exists voc_private.shadow_config(
  id int primary key default 1 check (id=1),
  ai_enabled boolean not null default false,
  topics text[] not null default array['war','politics','aftermath'],
  daily_limit int not null default 10 check (daily_limit between 1 and 30),
  endpoint text not null default 'https://sjpdmrelfhmjyprtiohb.supabase.co/functions/v1/shadow-ai',
  token text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
  site_url text not null default 'https://voice-of-coruscant.github.io/',
  last_error text not null default '',
  updated_at timestamptz not null default now()
);
alter table voc_private.shadow_config add column if not exists site jsonb not null default '{}';
-- Ежедневный выпуск КНС (как «Сегодняшний выпуск» ИИ-редакции) и правила мира для всех текстов ИИ.
alter table voc_private.shadow_config add column if not exists daily_enabled boolean not null default true;
alter table voc_private.shadow_config add column if not exists daily_hour int not null default 8;
alter table voc_private.shadow_config add column if not exists daily_mode text not null default 'publish';
alter table voc_private.shadow_config add column if not exists canon text not null default '';
alter table voc_private.shadow_config drop constraint if exists shadow_config_daily_check;
alter table voc_private.shadow_config add constraint shadow_config_daily_check
  check (daily_hour between 0 and 23 and daily_mode in ('publish','draft') and char_length(canon)<=6000);
insert into voc_private.shadow_config(id) values(1) on conflict (id) do nothing;

-- Рубрики: kind 'feed' — обычная лента, 'lies' — карточки «Ложь против правды».
create table if not exists voc_private.shadow_rubrics(
  id text primary key,
  name text not null,
  icon text not null default '',
  color text not null default '#4a6cf7',
  kind text not null default 'feed' check (kind in ('feed','lies')),
  position int not null default 0
);
insert into voc_private.shadow_rubrics(id,name,icon,color,kind,position) values
  ('win','Победы КНС','⬢','#4a6cf7','feed',1),
  ('shame','Позор Республики','✖','#ff2a3d','lies',2),
  ('tx','Перехваченные передачи','📡','#ffb020','feed',3)
on conflict (id) do nothing;
-- Версия 3: главная делится как у «Голоса Корусанта» — блок рубрики: «Сводка» (summary) или «Лента событий» (events).
do $$ begin
  if not exists(select 1 from information_schema.columns where table_schema='voc_private' and table_name='shadow_rubrics' and column_name='block') then
    alter table voc_private.shadow_rubrics add column block text not null default 'events';
    update voc_private.shadow_rubrics set block='summary' where id='win';
  end if;
end $$;
alter table voc_private.shadow_rubrics drop constraint if exists shadow_rubrics_block_check;
alter table voc_private.shadow_rubrics add constraint shadow_rubrics_block_check check (block in ('summary','events'));
-- Обновление 84: сайт КНС — «Вестник Независимых Систем» (новости редакции + перехваты у Республики).
-- Перехват — всё, что сделано из публикации «Голоса Корусанта»: автоперехват, КНС-версия, ручной перехват редактора.
-- Остальное (пишет редакция сама, темы, ежедневный выпуск) — новости.
create or replace function voc_private.shadow_is_intercept(p_origin text,p_source text) returns boolean
language sql immutable set search_path='' as $$ select coalesce(p_origin,'') in ('intercept','twin') or p_source is not null $$;
-- Один раз: старые оформления по умолчанию → новые (своё, что поменял редактор, не трогаем), подпись редакции,
-- новые рубрики (только те, которых нет — ни по id, ни по названию; свои рубрики редакции не меняются).
-- Повторный запуск файла ничего из этого не повторит: удалённую рубрику он не вернёт.
alter table voc_private.shadow_config add column if not exists site_84 boolean not null default false;
do $$ begin
  if exists(select 1 from voc_private.shadow_config where id=1 and not site_84) then
    update voc_private.shadow_config c set site=(select coalesce(jsonb_object_agg(e.key,e.value),'{}'::jsonb) from jsonb_each(c.site) e
      where not exists(select 1 from (values ('brandNew','Перехваченные данные'),('kicker','ПРЕСС-СЛУЖБА РЕСПУБЛИКИ · КАНАЛ ПЕРЕХВАЧЕН'),
        ('subtitle','Правда, которую скрывает Республика.'),
        ('alert','⚠ НЕСАНКЦИОНИРОВАННАЯ ПЕРЕДАЧА · РЕТРАНСЛЯТОР ГОЛОНЕТА ЗАХВАЧЕН · КАНАЛ ВЕДЁТ КОНФЕДЕРАЦИЯ НЕЗАВИСИМЫХ СИСТЕМ ⚠'),
        ('stamp','ВЗЛОМАНО · КНС'),('tickerLabel','ПОЗОР РЕСПУБЛИКИ'),('author','Служба перехвата КНС'),
        ('summaryTitle','Сводка редакций'),('eventsTitle','Лента событий')) o(k,v) where o.k=e.key and o.v=e.value#>>'{}')),
      site_84=true where id=1;
    update public.voc_shadow_posts set author='Информагентство КНС'
      where author='Служба перехвата КНС' and not voc_private.shadow_is_intercept(origin,source_id);
    insert into voc_private.shadow_rubrics(id,name,icon,color,kind,position,block)
    select v.id,v.name,v.icon,v.color,'feed',(select coalesce(max(position),0) from voc_private.shadow_rubrics)+v.n,v.block
    from (values ('front','Фронт','⚔','#ff6b3d',1,'events'),('council','Совет Конфедерации','🏛','#9db1ff',2,'summary'),
      ('systems','Жизнь систем','🪐','#35f59a',3,'events'),('fleet','Флот и дроиды','⚙','#ffb020',4,'events')) v(id,name,icon,color,n,block)
    where not exists(select 1 from voc_private.shadow_rubrics r where r.id=v.id or lower(r.name)=lower(v.name))
    on conflict (id) do nothing;
  end if;
end $$;
-- Версия 2 показывала «ложь» только в рубриках «Ложь против правды»: так и остаётся, дальше — переключатель в публикации.
update public.voc_shadow_posts s set claim_on=(s.claim<>'' and exists(select 1 from voc_private.shadow_rubrics r where r.id=s.rubric and r.kind='lies'))
  where claim_on is null;
alter table public.voc_shadow_posts alter column claim_on set default false;
alter table public.voc_shadow_posts alter column claim_on set not null;

-- «Сводка с фронта»: короткие строки в боковой колонке.
create table if not exists voc_private.shadow_front(
  id bigserial primary key,
  text text not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
create table if not exists voc_private.shadow_queue(
  article_id text primary key,
  force boolean not null default false,
  not_before timestamptz not null default now(),
  locked_until timestamptz,
  attempts int not null default 0,
  last_error text not null default '',
  queued_at timestamptz not null default now()
);
-- Обновление 83: КНС-версия публикации «Голоса Корусанта» — только по запросу редакции
-- (галка «⬢ Одновременно написать для КНС» в ИИ-редакции, поле «⬢ Для КНС» в окне публикации, «Перехватить» на канале).
-- Автоперехват без запроса выключается один раз; владелец может снова включить его вручную — повторный запуск файла это не сбросит.
alter table voc_private.shadow_config alter column ai_enabled set default false;
alter table voc_private.shadow_config add column if not exists auto_off_83 boolean not null default false;
with off as (update voc_private.shadow_config set ai_enabled=false,auto_off_83=true where id=1 and not auto_off_83 returning id)
delete from voc_private.shadow_queue where not force and locked_until is null and exists(select 1 from off);
-- «Ложь Республики» из обычной публикации сайта: редактор при публикации указывает, что КНС опровергнет.
-- Хранится здесь (не в публичном состоянии сайта) и связывается с публикацией по заголовку.
create table if not exists voc_private.shadow_claims(
  id bigserial primary key,
  title_key text not null,
  claim text not null,
  label text not null default '',
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists shadow_claims_title on voc_private.shadow_claims(title_key);
-- Задания для ИИ: «topic» — тема теневого редактора, «twin» — КНС-версия публикации ИИ-редакции.
create table if not exists voc_private.shadow_tasks(
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('topic','twin')),
  topic text not null default '',
  brief text not null default '',
  rubric text,
  item_id uuid,
  source_id text,
  mode text not null default 'publish' check (mode in ('publish','draft')),
  publish_at timestamptz,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  attempts int not null default 0,
  not_before timestamptz not null default now(),
  locked_until timestamptz,
  error text not null default '',
  result_post text,
  created_by uuid,
  created_at timestamptz not null default now()
);
-- daily — ежедневный выпуск (или замена текста публикации post_id), rewrite — «Переработать с ИИ» публикации post_id.
alter table voc_private.shadow_tasks add column if not exists post_id text;
alter table voc_private.shadow_tasks drop constraint if exists shadow_tasks_kind_check;
alter table voc_private.shadow_tasks add constraint shadow_tasks_kind_check check (kind in ('topic','twin','daily','rewrite'));
alter table voc_private.shadow_tasks drop constraint if exists shadow_tasks_mode_check;
alter table voc_private.shadow_tasks add constraint shadow_tasks_mode_check check (mode in ('publish','draft','wait'));
create index if not exists shadow_tasks_due on voc_private.shadow_tasks(status,not_before);
create index if not exists shadow_tasks_item on voc_private.shadow_tasks(item_id);
-- Своя медиатека теневой редакции (вместе с одобренной библиотекой ИИ-редакции).
create table if not exists voc_private.shadow_media(
  id bigserial primary key,
  url text not null,
  title text not null default '',
  tags text not null default '',
  added_by uuid,
  created_at timestamptz not null default now()
);
create table if not exists voc_private.shadow_ai_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  article_id text not null default '',
  title text not null default '',
  result text not null default '',
  detail text not null default ''
);

create or replace function voc_private.shadow_owner() returns uuid
language sql stable security definer set search_path='' as $$
  select owner_id from public.voc_access_config where id=1
$$;
create or replace function voc_private.shadow_can_edit(u uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select u is not null and (u=voc_private.shadow_owner() or exists(select 1 from voc_private.shadow_editors e where e.user_id=u))
$$;
create or replace function voc_private.shadow_ms(t timestamptz) returns bigint
language sql immutable set search_path='' as $$ select floor(extract(epoch from t)*1000)::bigint $$;
-- Начало текущих суток по Корусанту (UTC+3).
create or replace function voc_private.shadow_day_start() returns timestamptz
language sql stable set search_path='' as $$
  select (date_trunc('day',(now() at time zone 'UTC')+interval '3 hours')-interval '3 hours') at time zone 'UTC'
$$;
create or replace function voc_private.shadow_plain(v text) returns text
language sql immutable set search_path='' as $$
  select btrim(regexp_replace(replace(replace(replace(replace(regexp_replace(coalesce(v,''),'<[^>]*>',' ','g'),
    '&nbsp;',' '),'&laquo;','«'),'&raquo;','»'),'&amp;','&'),'\s+',' ','g'))
$$;
-- Фото: только https-адреса (или картинки самого сайта); встроенные data:-картинки не копируются.
create or replace function voc_private.shadow_image(v text,site text) returns text
language sql immutable set search_path='' as $$
  select case when char_length(v)<=2000 and v ~ '^https://[^\s]+$' then v
    when v ~ '^assets/[A-Za-z0-9._/-]{1,200}$' then site||v else '' end
$$;
-- Видео и документы публикации: до 10 штук, только https-ссылки; документы — Google Документы/Таблицы/Презентации/Формы/Диск.
create or replace function voc_private.shadow_attachments(v jsonb,kind text) returns jsonb
language plpgsql immutable set search_path='' as $$
declare e jsonb; v_out jsonb:='[]'; u text; t text;
begin
  if v is null or jsonb_typeof(v)='null' then return '[]'; end if;
  if jsonb_typeof(v)<>'array' or jsonb_array_length(v)>10 then raise exception 'SHADOW_INVALID_MEDIA'; end if;
  for e in select x from jsonb_array_elements(v) x loop
    if jsonb_typeof(e)<>'object' then raise exception 'SHADOW_INVALID_MEDIA'; end if;
    u:=btrim(coalesce(e->>'url','')); t:=btrim(coalesce(e->>'title',''));
    if char_length(u)>2000 or u !~ '^https://[^\s]+$' or char_length(t)>120 or t ~ '[[:cntrl:]]' then raise exception 'SHADOW_INVALID_MEDIA'; end if;
    if kind='doc' and u !~ '^https://(docs|drive)\.google\.com/' then raise exception 'SHADOW_INVALID_MEDIA'; end if;
    v_out:=v_out||jsonb_build_array(jsonb_build_object('url',u,'title',t)
      ||case when kind='doc' then jsonb_build_object('tall',coalesce(e->>'tall','')='true') else '{}'::jsonb end);
  end loop;
  return v_out;
end $$;
-- Текст изменили без оформления (ИИ переписал, старая вкладка) — оформленная копия устарела: показывать простой текст.
create or replace function voc_private.shadow_body_sync() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.body is distinct from old.body and new.body_html is not distinct from old.body_html then new.body_html:=''; end if;
  return new;
end $$;
drop trigger if exists voc_shadow_body_sync on public.voc_shadow_posts;
create trigger voc_shadow_body_sync before update on public.voc_shadow_posts
for each row execute function voc_private.shadow_body_sync();
-- Оформление страницы: значения по умолчанию + то, что поменял редактор.
create or replace function voc_private.shadow_site() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'brandOld','Голос Корусанта','brandOldNote','там вам лгут','brandNew','Вестник Независимых Систем',
    'kicker','СВОБОДНЫЙ ГОЛОНЕТ · КНС ВЕЩАЕТ БЕЗ ЦЕНЗУРЫ РЕСПУБЛИКИ',
    'subtitle','Новости, которые Республика стирает из Голонета.',
    'alert','⚠ НЕЗАВИСИМОЕ ВЕЩАНИЕ · СИГНАЛ ИДЁТ ЧЕРЕЗ ЗАХВАЧЕННЫЕ РЕТРАНСЛЯТОРЫ · ЦЕНЗУРА РЕСПУБЛИКИ ОБОЙДЕНА ⚠',
    'stamp','ВНЕ ЦЕНЗУРЫ · КНС','tickerLabel','В ЭФИРЕ','tickerText','',
    'author','Информагентство КНС','interceptAuthor','Служба перехвата КНС',
    'summaryTitle','Новости редакции','eventsTitle','Хроника фронта','interceptTitle','Перехвачено у Республики')
  || coalesce((select site from voc_private.shadow_config where id=1),'{}')
$$;
create or replace function voc_private.shadow_post_json(p public.voc_shadow_posts,full_text boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.id,'rubric',p.rubric,'title',p.title,'lead',p.lead,'image',p.image,'author',p.author,
    'claim',p.claim,'sourceId',p.source_id,'sourceTitle',p.source_title,'createdAt',voc_private.shadow_ms(p.created_at),'updatedAt',voc_private.shadow_ms(p.updated_at),
    'revision',p.revision,'status',p.status,'pinned',p.pinned,'important',p.important,
    'claimOn',p.claim_on,'claimLabel',p.claim_label,'imageSame',p.image_same,
    'urgent',coalesce(p.urgent_until>now(),false),'scheduled',p.created_at>now(),
    'origin',p.origin,'intercepted',voc_private.shadow_is_intercept(p.origin,p.source_id))
  || case when full_text then jsonb_build_object('body',p.body,'sourceLead',p.source_lead,'bodyHtml',p.body_html,'videos',p.videos,'docs',p.docs)
       else jsonb_build_object('media',jsonb_array_length(p.videos)>0) end
$$;
create or replace function voc_private.shadow_rubrics_json() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'icon',icon,'color',color,'kind',kind,'block',block) order by position,id),'[]')
  from voc_private.shadow_rubrics
$$;
-- Рубрика из ответа ИИ: только существующая; иначе — первая рубрика «Ложь против правды» или первая вообще.
create or replace function voc_private.shadow_rubric_or_default(v text) returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select id from voc_private.shadow_rubrics where id=v),
    (select id from voc_private.shadow_rubrics order by (kind='lies') desc,position,id limit 1),'tx')
$$;
-- Метка публикации сайта: раздел (из меню) или строка рубрики.
create or replace function voc_private.shadow_label(a jsonb,nav jsonb) returns text
language sql stable set search_path='' as $$
  select upper(coalesce(
    (select n->>'label' from jsonb_array_elements(case when jsonb_typeof(nav)='array' then nav else '[]' end) n
      where n->>'id'=a->>'sectionId' and n->>'id' not in ('main','archive') limit 1),
    nullif(btrim(split_part(coalesce(a->>'categoryLine',''),'|',1)),''),'НОВОСТИ'))
$$;
-- Обложка из библиотеки ИИ-редакции (уже сохранённые кадры Star Wars Databank): по словам темы, реже использованная.
create or replace function voc_private.shadow_pick_cover(p_text text) returns text
language plpgsql stable security definer set search_path='' as $$
declare v_url text; v_lib text;
begin
  -- Episode-gallery images are editorial-only even after approval into the AI
  -- library. The raw CDN URLs and locally mirrored copies must not accidentally
  -- become automatic covers through the CIS library either.
  v_lib:='select m.url,m.title,m.tags from voc_private.shadow_media m where m.url !~ ''^https://lumiere-a\.akamaihd\.net/v1/images/open-uri''';
  if to_regclass('voc_private.ai_media') is not null then
    v_lib:=v_lib||' and not exists(select 1 from voc_private.ai_media a where a.url=m.url and a.source ~ ''^https://www\.starwars\.com/series/clone-wars/'')';
    v_lib:=v_lib||' union all select url,title,tags from voc_private.ai_media where approved and source !~ ''^https://www\.starwars\.com/series/clone-wars/''';
  end if;
  execute format($q$
    select m.url from (%s) m
    where m.url ~ '^https://'
      -- No random unrelated image when the text and metadata have no meaningful word in common.
      and exists(select 1 from regexp_split_to_table(lower(m.tags||' '||m.title),'[^[:alnum:]]+') w
                 where char_length(w)>3 and position(w in lower($1))>0)
    order by (select count(*) from regexp_split_to_table(lower(m.tags||' '||m.title),'[^[:alnum:]]+') w
              where char_length(w)>3 and position(w in lower($1))>0) desc,
             (select count(*) from public.voc_shadow_posts s where s.image=m.url),
             random()
    limit 1$q$,v_lib) into v_url using coalesce(p_text,'');
  return coalesce(v_url,'');
exception when others then return '';
end $$;
-- Текст и обложка черновика ИИ-редакции (для КНС-версии той же темы).
create or replace function voc_private.shadow_ai_item(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v jsonb;
begin
  if p_id is null or to_regclass('voc_private.ai_items') is null then return null; end if;
  execute $q$select jsonb_build_object('title',i.body->>'title','lead',i.body->>'lead','paragraphs',i.body->'paragraphs',
      'planet',i.body->>'planet','postId',i.post_id,
      'image',coalesce((select m.url from voc_private.ai_media m where m.id::text=i.body->>'imageId'),''))
    from voc_private.ai_items i where i.id=$1 and i.body is not null$q$ into v using p_id;
  return v;
exception when others then return null;
end $$;

-- Время публикации на сайте (createdAt в миллисекундах), иначе — сейчас.
create or replace function voc_private.shadow_article_time(a jsonb) returns timestamptz
language sql stable set search_path='' as $$
  select case when coalesce(a->>'createdAt','') ~ '^[0-9]{10,15}(\.[0-9]+)?$'
    then least(to_timestamp((a->>'createdAt')::numeric/1000),now()+interval '1 day') else now() end
$$;
create or replace function voc_private.shadow_title_key(v text) returns text
language sql immutable set search_path='' as $$ select left(lower(regexp_replace(btrim(coalesce(v,'')),'\s+',' ','g')),300) $$;
create or replace function voc_private.shadow_claim_for(v_title text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('claim',x.claim,'label',x.label) from voc_private.shadow_claims x
  where x.title_key=voc_private.shadow_title_key(v_title) and x.created_at>now()-interval '14 days'
  order by x.created_at desc limit 1
$$;
-- КНС-версии из ИИ-редакции: когда «Голос Корусанта» опубликовал материал, его КНС-версия выходит через 5 минут.
create or replace function voc_private.shadow_link_twins() returns int
language plpgsql security definer set search_path='' as $$
declare n int:=0; r record; v_arts jsonb; v_art jsonb; v_img text; v_site text;
begin
  if to_regclass('voc_private.ai_items') is null
    or not exists(select 1 from public.voc_shadow_posts where source_item is not null and (status='waiting' or source_id is null)) then
    return 0;
  end if;
  select site_url into v_site from voc_private.shadow_config where id=1;
  select state->'articles' into v_arts from public.voc_room where id=1;
  for r in execute $q$select s.id,s.status,s.image_same,i.post_id from public.voc_shadow_posts s
      join voc_private.ai_items i on i.id=s.source_item
      where i.post_id is not null and (s.status='waiting' or s.source_id is null)$q$ loop
    v_art:=case when jsonb_typeof(v_arts)='object' then v_arts->r.post_id end;
    continue when v_art is null or jsonb_typeof(v_art)<>'object';
    v_img:=voc_private.shadow_image(v_art->>'bannerImage',v_site);
    update public.voc_shadow_posts set source_id=r.post_id,
      source_title=left(coalesce(v_art->>'title',''),300),source_lead=left(voc_private.shadow_plain(v_art->>'lead'),1000),
      image=case when r.image_same and v_img<>'' then v_img else image end,
      status=case when r.status='waiting' then 'published' else status end,
      created_at=case when r.status='waiting' then greatest(now(),voc_private.shadow_article_time(v_art)+interval '5 minutes') else created_at end
    where id=r.id;
    delete from voc_private.shadow_queue where article_id=r.post_id and (locked_until is null or locked_until<now());
    n:=n+1;
  end loop;
  return n;
end $$;

-- Новые публикации сайта → очередь ИИ-перехвата. Перехват выходит через 5 минут после оригинала
-- (ИИ берёт текст через 4 минуты — успеют поправить опечатки).
create or replace function voc_private.shadow_enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from voc_private.shadow_queue q
  where q.locked_until is null and not coalesce(jsonb_typeof(new.state->'articles')='object' and new.state->'articles' ? q.article_id,false);
  -- Публикации с указанной «ложью» перехватываются всегда (даже если автоперехват выключен).
  insert into voc_private.shadow_queue(article_id,not_before,force)
  select n.key,now()+interval '4 minutes',voc_private.shadow_claim_for(n.value->>'title') is not null
  from jsonb_each(case when jsonb_typeof(new.state->'articles')='object' then new.state->'articles' else '{}' end) n
  where not coalesce(jsonb_typeof(old.state->'articles')='object' and old.state->'articles' ? n.key,false)
    and not exists(select 1 from public.voc_shadow_posts s where s.source_id=n.key)
    and (coalesce((select ai_enabled from voc_private.shadow_config where id=1),false) or voc_private.shadow_claim_for(n.value->>'title') is not null)
  on conflict (article_id) do nothing;
  return null;
exception when others then
  raise warning 'shadow ai: публикация не поставлена в очередь (%)',sqlerrm;
  return null;
end $$;
drop trigger if exists voc_shadow_ai_posts on public.voc_room;
create trigger voc_shadow_ai_posts after update of state on public.voc_room
for each row when (old.state->'articles' is distinct from new.state->'articles')
execute function voc_private.shadow_enqueue();

create or replace function public.voc_shadow(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=auth.uid(); v_owner uuid:=voc_private.shadow_owner(); v_edit boolean; v_is_owner boolean;
  c voc_private.shadow_config; r public.voc_room; p public.voc_shadow_posts; q voc_private.shadow_queue; t voc_private.shadow_tasks;
  v_offset int; v_rubric text; v_kind text; v_list jsonb; v_more boolean; v_id text; v_title text; v_lead text; v_body text; v_claim text;
  v_image text; v_author text; v_source text; v_art jsonb; v_target uuid; v_name text; v_today int; v_left int;
  v_wait int; v_topics text[]; v_status text; v_at timestamptz; v_item jsonb; v_site jsonb; v_key text; v_val text; v_n int; v_post jsonb; v_label text; v_on boolean; v_same boolean;
  v_html text; v_videos jsonb; v_docs jsonb;
begin
  select * into c from voc_private.shadow_config where id=1;
  -- Служебные действия Edge Function shadow-ai: только по закрытому токену из shadow_config.
  if p_action in ('ai_claim','ai_done','ai_note','task_done') then
    if length(coalesce(p_data->>'token',''))<32 or p_data->>'token' is distinct from c.token then raise exception 'SHADOW_FORBIDDEN'; end if;
    if p_action='ai_note' then
      update voc_private.shadow_config set last_error=left(coalesce(p_data->>'error',''),500),updated_at=now() where id=1;
      return jsonb_build_object('ok',true);
    end if;
    select * into r from public.voc_room where id=1;
    if p_action='ai_claim' then
      -- Опубликованные черновики ИИ-редакции связываются со своими КНС-версиями; перехват их не дублирует.
      perform voc_private.shadow_link_twins();
      delete from voc_private.shadow_queue sq where not sq.force and (sq.locked_until is null or sq.locked_until<now())
        and (exists(select 1 from public.voc_shadow_posts s where s.source_id=sq.article_id)
          or exists(select 1 from voc_private.shadow_tasks st where st.source_id=sq.article_id and st.status in ('queued','running')));
      v_list:='[]'::jsonb;
      -- Сначала задания редакторов (темы и КНС-версии), потом автоматический перехват.
      select * into t from voc_private.shadow_tasks st
        where st.status in ('queued','running') and st.not_before<=now() and (st.locked_until is null or st.locked_until<now())
        order by st.created_at limit 1 for update skip locked;
      if found then
        update voc_private.shadow_tasks set status='running',locked_until=now()+interval '4 minutes' where id=t.id;
        v_item:=case when t.kind='twin' then voc_private.shadow_ai_item(t.item_id) end;
        -- Для «Переработать» и «Заменить»: текущий текст публикации.
        select jsonb_build_object('title',x.title,'lead',x.lead,'body',x.body,'claim',x.claim,'rubric',x.rubric) into v_post
          from public.voc_shadow_posts x where x.id=t.post_id;
        select coalesce(jsonb_agg(y.title),'[]') into v_list from (select title from public.voc_shadow_posts order by created_at desc limit 15) y;
        return jsonb_build_object('enabled',c.ai_enabled,'topics',to_jsonb(c.topics),'rubrics',voc_private.shadow_rubrics_json(),'jobs','[]'::jsonb,
          'canon',c.canon,'recent',v_list,
          'tasks',jsonb_build_array(jsonb_build_object('taskId',t.id,'kind',t.kind,'topic',t.topic,'brief',t.brief,'rubric',t.rubric,'attempts',t.attempts,
            'post',v_post,'replace',t.kind='daily' and t.post_id is not null,
            'article',case when v_item is null then null else jsonb_build_object('title',v_item->>'title','lead',v_item->>'lead','paragraphs',v_item->'paragraphs','planet',v_item->>'planet') end)));
      end if;
      select count(*) into v_today from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start();
      v_left:=c.daily_limit-v_today;
      if (not c.ai_enabled or v_left<=0) and not exists(select 1 from voc_private.shadow_queue where force and not_before<=now()) then
        return jsonb_build_object('enabled',c.ai_enabled,'limitReached',v_left<=0,'jobs','[]'::jsonb,'tasks','[]'::jsonb,'rubrics',voc_private.shadow_rubrics_json());
      end if;
      with picked as (
        select q2.article_id from voc_private.shadow_queue q2
        where q2.not_before<=now() and (q2.locked_until is null or q2.locked_until<now()) and (q2.force or (c.ai_enabled and v_left>0))
        order by q2.queued_at limit 1 for update skip locked
      ), locked as (
        update voc_private.shadow_queue q3 set locked_until=now()+interval '3 minutes'
        from picked where q3.article_id=picked.article_id returning q3.*
      )
      select coalesce(jsonb_agg(jsonb_build_object('articleId',l.article_id,'force',l.force,'attempts',l.attempts,
          'officialClaim',voc_private.shadow_claim_for(r.state->'articles'->l.article_id->>'title')->>'claim',
          'label',voc_private.shadow_label(r.state->'articles'->l.article_id,r.state->'navItems'),
          'article',r.state->'articles'->l.article_id) order by l.queued_at),'[]')
        into v_list from locked l;
      return jsonb_build_object('enabled',true,'topics',to_jsonb(c.topics),'rubrics',voc_private.shadow_rubrics_json(),'jobs',v_list,'tasks','[]'::jsonb,'canon',c.canon);
    end if;

    if p_action='task_done' then
      select * into t from voc_private.shadow_tasks where id=(p_data->>'taskId')::uuid for update;
      if not found or t.status not in ('queued','running') then return jsonb_build_object('ok',true,'stale',true); end if;
      if p_data->>'result'='retry' then
        if t.attempts>=4 then
          update voc_private.shadow_tasks set status='failed',locked_until=null,error=left(coalesce(p_data->>'reason',''),500) where id=t.id;
          insert into voc_private.shadow_ai_log(article_id,title,result,detail) values('',left(t.topic,300),'failed',left(coalesce(p_data->>'reason',''),500));
          return jsonb_build_object('ok',true,'failed',true);
        end if;
        v_wait:=greatest(coalesce((p_data->>'retryAfter')::int,0),least(30*power(2,t.attempts)::int,1800));
        update voc_private.shadow_tasks set status='queued',attempts=attempts+1,locked_until=null,not_before=now()+make_interval(secs=>v_wait),
          error=left(coalesce(p_data->>'reason',''),500) where id=t.id;
        update voc_private.shadow_config set last_error=left(coalesce(p_data->>'reason',''),500) where id=1;
        return jsonb_build_object('ok',true,'retryIn',v_wait);
      elsif p_data->>'result' is distinct from 'done' then
        update voc_private.shadow_tasks set status='failed',locked_until=null,error=left(coalesce(p_data->>'reason','ИИ не справился'),500) where id=t.id;
        return jsonb_build_object('ok',true);
      end if;
      v_title:=btrim(coalesce(p_data#>>'{post,title}','')); v_lead:=btrim(coalesce(p_data#>>'{post,lead}',''));
      v_body:=btrim(coalesce(p_data#>>'{post,body}','')); v_claim:=btrim(coalesce(p_data#>>'{post,claim}',''));
      if char_length(v_title) not between 3 and 180 or char_length(v_lead)>800 or char_length(v_body)>12000 or char_length(v_claim)>600 then
        raise exception 'SHADOW_AI_INVALID';
      end if;
      if t.post_id is not null then
        select * into p from public.voc_shadow_posts where id=t.post_id for update;
        if not found then
          update voc_private.shadow_tasks set status='failed',locked_until=null,error='публикацию удалили' where id=t.id;
          return jsonb_build_object('ok',true,'stale',true);
        end if;
        -- «Переработать» и «Заменить»: тот же адрес, фото, статус и плашки; новый текст — новая версия.
        update public.voc_shadow_posts set title=v_title,lead=v_lead,body=v_body,claim=v_claim,
          rubric=case when t.kind='rewrite' then rubric else voc_private.shadow_rubric_or_default(coalesce(t.rubric,p_data#>>'{post,rubric}',rubric)) end,
          updated_at=now(),revision=revision+1 where id=p.id returning * into p;
      else
        v_item:=case when t.kind='twin' then voc_private.shadow_ai_item(t.item_id) end;
        v_source:=coalesce(t.source_id,v_item->>'postId');
        v_art:=case when v_source is null then null else r.state->'articles'->v_source end;
        v_image:=coalesce(nullif(voc_private.shadow_image(v_art->>'bannerImage',c.site_url),''),nullif(v_item->>'image',''),
          voc_private.shadow_pick_cover(t.topic||' '||t.brief||' '||v_title||' '||coalesce(v_item->>'planet','')));
        v_rubric:=voc_private.shadow_rubric_or_default(coalesce(t.rubric,p_data#>>'{post,rubric}'));
        insert into public.voc_shadow_posts(id,rubric,title,lead,body,claim,claim_on,image,image_same,author,source_id,source_item,source_title,source_lead,ai,status,created_at,created_by,origin)
        values('sh-'||replace(gen_random_uuid()::text,'-',''),v_rubric,v_title,v_lead,v_body,v_claim,
          v_claim<>'' and exists(select 1 from voc_private.shadow_rubrics where id=v_rubric and kind='lies'),
          v_image,t.kind='twin',left(voc_private.shadow_site()->>(case when t.kind='twin' then 'interceptAuthor' else 'author' end),60),case when t.mode='wait' then null else v_source end,t.item_id,
          left(coalesce(v_art->>'title',v_item->>'title',''),300),left(voc_private.shadow_plain(coalesce(v_art->>'lead',v_item->>'lead')),1000),
          true,case t.mode when 'publish' then 'published' when 'wait' then 'waiting' else 'draft' end,
          greatest(coalesce(t.publish_at,now()),now()),t.created_by,t.kind)
        returning * into p;
        if v_source is not null then delete from voc_private.shadow_queue where article_id=v_source and locked_until is null; end if;
        -- Материал «Голоса Корусанта» уже вышел, пока ИИ писал КНС-версию: она выйдет через 5 минут после него.
        if t.mode='wait' then perform voc_private.shadow_link_twins(); select * into p from public.voc_shadow_posts where id=p.id; end if;
      end if;
      update voc_private.shadow_tasks set status='done',locked_until=null,error='',result_post=p.id,
        topic=case when t.kind='daily' and t.post_id is null then left(v_title,300) else topic end where id=t.id;
      insert into voc_private.shadow_ai_log(article_id,title,result,detail)
        values(coalesce(p.source_id,''),left(v_title,300),case when t.post_id is not null then 'rewritten' when p.status='draft' then 'draft' when p.status='waiting' then 'waiting' else 'published' end,
          case t.kind when 'twin' then 'КНС-версия публикации ИИ-редакции' when 'daily' then 'ежедневный выпуск' when 'rewrite' then 'переработка: '||left(t.brief,200)
            else 'тема: '||left(t.topic,200) end);
      delete from voc_private.shadow_ai_log where id<(select max(id)-300 from voc_private.shadow_ai_log);
      update voc_private.shadow_config set last_error='' where id=1 and last_error<>'';
      return jsonb_build_object('ok',true,'post',p.id);
    end if;

    -- ai_done: результат автоматического перехвата
    v_id:=p_data->>'articleId';
    select * into q from voc_private.shadow_queue where article_id=v_id for update;
    if not found then return jsonb_build_object('ok',true,'stale',true); end if;
    v_art:=r.state->'articles'->v_id;
    if p_data->>'result'='retry' then
      if q.attempts>=5 then
        delete from voc_private.shadow_queue where article_id=v_id;
        insert into voc_private.shadow_ai_log(article_id,title,result,detail) values(v_id,coalesce(v_art->>'title',''),'failed',left(coalesce(p_data->>'reason',''),500));
        return jsonb_build_object('ok',true,'dropped',true);
      end if;
      v_wait:=greatest(coalesce((p_data->>'retryAfter')::int,0),least(60*power(2,q.attempts)::int,3600));
      update voc_private.shadow_queue set attempts=attempts+1,locked_until=null,not_before=now()+make_interval(secs=>v_wait),
        last_error=left(coalesce(p_data->>'reason',''),500) where article_id=v_id;
      update voc_private.shadow_config set last_error=left(coalesce(p_data->>'reason',''),500) where id=1;
      return jsonb_build_object('ok',true,'retryIn',v_wait);
    elsif p_data->>'result'='published' then
      v_title:=btrim(coalesce(p_data#>>'{post,title}','')); v_lead:=btrim(coalesce(p_data#>>'{post,lead}',''));
      v_body:=btrim(coalesce(p_data#>>'{post,body}','')); v_claim:=btrim(coalesce(p_data#>>'{post,claim}',''));
      if char_length(v_title) not between 3 and 180 or char_length(v_lead)>800 or char_length(v_body)>12000 or char_length(v_claim)>600 then
        raise exception 'SHADOW_AI_INVALID';
      end if;
      if v_art is not null and not exists(select 1 from public.voc_shadow_posts where source_id=v_id) then
        v_rubric:=voc_private.shadow_rubric_or_default(p_data#>>'{post,rubric}');
        -- «Ложь», указанная редактором при публикации на сайте, — главнее версии ИИ.
        v_post:=voc_private.shadow_claim_for(v_art->>'title');
        if v_post is not null then v_claim:=left(v_post->>'claim',600); end if;
        -- Перехват выходит через 5 минут после оригинала.
        insert into public.voc_shadow_posts(id,rubric,title,lead,body,claim,claim_on,image,author,source_id,source_title,source_lead,ai,origin,created_at)
        values('sh-'||replace(gen_random_uuid()::text,'-',''),v_rubric,v_title,v_lead,v_body,v_claim,
          v_claim<>'' and exists(select 1 from voc_private.shadow_rubrics where id=v_rubric and kind='lies'),
          voc_private.shadow_image(v_art->>'bannerImage',c.site_url),left(voc_private.shadow_site()->>'interceptAuthor',60),v_id,
          left(coalesce(v_art->>'title',''),300),left(voc_private.shadow_plain(v_art->>'lead'),1000),true,'intercept',
          greatest(now(),voc_private.shadow_article_time(v_art)+interval '5 minutes'))
        returning * into p;
        if v_post is not null then
          update public.voc_shadow_posts set claim_on=true,claim_label=left(coalesce(v_post->>'label',''),40) where id=p.id;
        end if;
      end if;
    elsif p_data->>'result' is distinct from 'skipped' then
      raise exception 'SHADOW_AI_RESULT';
    end if;
    insert into voc_private.shadow_ai_log(article_id,title,result,detail)
      values(v_id,left(coalesce(v_art->>'title',''),300),p_data->>'result',left(coalesce(p_data->>'reason',''),500));
    delete from voc_private.shadow_ai_log where id<(select max(id)-300 from voc_private.shadow_ai_log);
    delete from voc_private.shadow_queue where article_id=v_id;
    update voc_private.shadow_config set last_error='' where id=1 and last_error<>'';
    return jsonb_build_object('ok',true);
  end if;

  v_edit:=voc_private.shadow_can_edit(v_uid);
  v_is_owner:=v_uid is not null and v_uid=v_owner;
  -- Для всех, у кого есть ссылка.
  if p_action='me' then
    return jsonb_build_object('canEdit',v_edit,'isOwner',v_is_owner);
  elsif p_action='feed' then
    v_offset:=least(greatest(coalesce((p_data->>'offset')::int,0),0),100000);
    v_rubric:=nullif(p_data->>'rubric','');
    -- Обновление 84: kind 'news' — новости редакции (+ закреплённая публикация), 'intercept' — перехваты у Республики, пусто — всё.
    v_kind:=case when p_data->>'kind' in ('news','intercept') then p_data->>'kind' end;
    select coalesce(jsonb_agg(voc_private.shadow_post_json(x,false) order by x.pinned desc,x.created_at desc,x.id),'[]') into v_list
    from (select * from public.voc_shadow_posts where status='published' and created_at<=now() and (v_rubric is null or rubric=v_rubric)
            and (v_kind is null or (v_kind='news' and (pinned or not voc_private.shadow_is_intercept(origin,source_id)))
              or (v_kind='intercept' and voc_private.shadow_is_intercept(origin,source_id)))
          order by pinned desc,created_at desc,id limit 24 offset v_offset) x;
    v_more:=(select count(*) from public.voc_shadow_posts where status='published' and created_at<=now() and (v_rubric is null or rubric=v_rubric)
      and (v_kind is null or (v_kind='news' and (pinned or not voc_private.shadow_is_intercept(origin,source_id)))
        or (v_kind='intercept' and voc_private.shadow_is_intercept(origin,source_id))))>v_offset+24;
    return jsonb_build_object('posts',v_list,'more',v_more,'canEdit',v_edit,'isOwner',v_is_owner,'version',3)
      -- Главная: последние перехваты отдельным блоком (без закреплённой — она уже наверху).
      || case when v_offset=0 and v_kind='news' and v_rubric is null then jsonb_build_object('intercepts',
        (select coalesce(jsonb_agg(voc_private.shadow_post_json(x,false) order by x.created_at desc,x.id),'[]')
         from (select * from public.voc_shadow_posts where status='published' and created_at<=now() and not pinned
               and voc_private.shadow_is_intercept(origin,source_id) order by created_at desc,id limit 6) x)) else '{}'::jsonb end
      || case when v_offset>0 then '{}'::jsonb else jsonb_build_object(
        'site',voc_private.shadow_site(),'rubrics',voc_private.shadow_rubrics_json(),
        'urgent',(select jsonb_build_object('id',id,'title',title) from public.voc_shadow_posts
          where status='published' and created_at<=now() and urgent_until>now() order by created_at desc limit 1),
        'important',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'rubric',x.rubric,'createdAt',voc_private.shadow_ms(x.created_at))
            order by x.important desc,x.created_at desc),'[]')
          from (select * from public.voc_shadow_posts where status='published' and created_at<=now() order by important desc,created_at desc limit 5) x),
        'front',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'text',f.text,'at',voc_private.shadow_ms(f.created_at)) order by f.created_at desc,f.id desc),'[]')
          from (select * from voc_private.shadow_front order by created_at desc,id desc limit 8) f)) end;
  elsif p_action='get' then
    select * into p from public.voc_shadow_posts where id=p_data->>'id';
    if not found or (not v_edit and (p.status<>'published' or p.created_at>now())) then raise exception 'SHADOW_NOT_FOUND'; end if;
    -- «Читайте также»: сначала та же рубрика, потом то же (новость/перехват), потом свежее.
    return jsonb_build_object('post',voc_private.shadow_post_json(p,true),'canEdit',v_edit,'rubrics',voc_private.shadow_rubrics_json(),
      'related',(select coalesce(jsonb_agg(voc_private.shadow_post_json(y,false) order by y.rubric=p.rubric desc,
          voc_private.shadow_is_intercept(y.origin,y.source_id)=voc_private.shadow_is_intercept(p.origin,p.source_id) desc,y.created_at desc),'[]')
        from (select * from public.voc_shadow_posts z where z.status='published' and z.created_at<=now() and z.id<>p.id
              order by z.rubric=p.rubric desc,voc_private.shadow_is_intercept(z.origin,z.source_id)=voc_private.shadow_is_intercept(p.origin,p.source_id) desc,
                z.created_at desc limit 3) y));
  end if;

  if not v_edit then raise exception 'SHADOW_EDITOR_REQUIRED'; end if;
  select * into r from public.voc_room where id=1;
  if p_action='posts' then
    -- Для пульта: все публикации, включая черновики и запланированные.
    v_offset:=least(greatest(coalesce((p_data->>'offset')::int,0),0),100000);
    select coalesce(jsonb_agg(voc_private.shadow_post_json(x,false) order by (x.status<>'published') desc,x.created_at desc,x.id),'[]') into v_list
    from (select * from public.voc_shadow_posts order by (status<>'published') desc,created_at desc,id limit 24 offset v_offset) x;
    return jsonb_build_object('posts',v_list,'more',(select count(*) from public.voc_shadow_posts)>v_offset+24);
  elsif p_action='republic' then
    v_offset:=least(greatest(coalesce((p_data->>'offset')::int,0),0),100000);
    select coalesce(jsonb_agg(jsonb_build_object('id',a.key,'title',coalesce(a.value->>'title',''),
        'lead',left(voc_private.shadow_plain(a.value->>'lead'),400),'image',voc_private.shadow_image(a.value->>'bannerImage',c.site_url),
        'label',voc_private.shadow_label(a.value,r.state->'navItems'),'createdAt',a.value->'createdAt',
        'intercepted',exists(select 1 from public.voc_shadow_posts s where s.source_id=a.key),
        'queued',exists(select 1 from voc_private.shadow_queue s where s.article_id=a.key))
        order by coalesce(case when a.value->>'createdAt' ~ '^[0-9]{1,15}(\.[0-9]+)?$' then (a.value->>'createdAt')::numeric end,0) desc,a.key),'[]') into v_list
    from (select e.key,e.value from jsonb_each(case when jsonb_typeof(r.state->'articles')='object' then r.state->'articles' else '{}' end) e
          where jsonb_typeof(e.value)='object'
          order by coalesce(case when e.value->>'createdAt' ~ '^[0-9]{1,15}(\.[0-9]+)?$' then (e.value->>'createdAt')::numeric end,0) desc,e.key
          limit 30 offset v_offset) a;
    return jsonb_build_object('items',v_list);
  elsif p_action='republic_get' then
    v_art:=r.state->'articles'->(p_data->>'id');
    if v_art is null or jsonb_typeof(v_art)<>'object' then raise exception 'SHADOW_NOT_FOUND'; end if;
    return jsonb_build_object('id',p_data->>'id','title',coalesce(v_art->>'title',''),'lead',voc_private.shadow_plain(v_art->>'lead'),
      'body',coalesce((select string_agg(voc_private.shadow_plain(x),E'\n\n') from jsonb_array_elements_text(
        case when jsonb_typeof(v_art->'paragraphs')='array' then v_art->'paragraphs' else '[]' end) x where voc_private.shadow_plain(x)<>''),''),
      'image',voc_private.shadow_image(v_art->>'bannerImage',c.site_url),'label',voc_private.shadow_label(v_art,r.state->'navItems'),
      -- Оформленные абзацы, видео и документы оригинала: страница очищает их сама, сохраняются только https-ссылки.
      'paragraphs',case when jsonb_typeof(v_art->'paragraphs')='array' then v_art->'paragraphs' else '[]' end,
      'videos',coalesce((select jsonb_agg(jsonb_build_object('url',x->>'url','title',coalesce(x->>'title',''))) from jsonb_array_elements(
        case when jsonb_typeof(v_art->'videos')='array' then v_art->'videos' else '[]' end) x where x->>'url' ~ '^https://[^\s]+$' and char_length(x->>'url')<=2000),'[]'),
      'docs',coalesce((select jsonb_agg(jsonb_build_object('url',x->>'url','title',coalesce(x->>'title',''),'tall',coalesce(x->>'tall','')='true')) from jsonb_array_elements(
        case when jsonb_typeof(v_art->'docs')='array' then v_art->'docs' else '[]' end) x where x->>'url' ~ '^https://(docs|drive)\.google\.com/[^\s]+$' and char_length(x->>'url')<=2000),'[]'));
  elsif p_action='media' then
    -- Медиатека: свои иллюстрации теневой редакции + одобренная библиотека ИИ-редакции (только чтение). q — поиск по словам.
    v_val:=lower(btrim(coalesce(p_data->>'q','')));
    v_list:='[]'::jsonb;
    begin
      execute format($q$select coalesce(jsonb_agg(m.j order by m.own desc,m.at desc),'[]') from (
          select jsonb_build_object('id',x.id,'url',x.url,'title',x.title,'tags',x.tags,'own',true) j,true own,x.created_at at
            from voc_private.shadow_media x
          %s) m
        where $1='' or position($1 in lower(m.j->>'title'||' '||(m.j->>'tags')))>0
          or exists(select 1 from regexp_split_to_table($1,'[^[:alnum:]]+') w where char_length(w)>2 and position(w in lower(m.j->>'title'||' '||(m.j->>'tags')))>0)$q$,
        case when to_regclass('voc_private.ai_media') is null then '' else
          'union all select jsonb_build_object(''url'',a.url,''title'',a.title,''tags'',a.tags,''own'',false),false,a.created_at
             from voc_private.ai_media a where a.approved and a.url ~ ''^https://''' end)
        into v_list using v_val;
    exception when others then v_list:='[]'::jsonb;
    end;
    return jsonb_build_object('items',(select coalesce(jsonb_agg(e),'[]') from (select e from jsonb_array_elements(v_list) e limit 120) z));
  elsif p_action='media_add' then
    v_image:=btrim(coalesce(p_data->>'url','')); v_title:=btrim(coalesce(p_data->>'title','')); v_val:=btrim(coalesce(p_data->>'tags',''));
    if char_length(v_image)>2000 or v_image !~ '^https://[^\s]+$' then raise exception 'SHADOW_INVALID_IMAGE'; end if;
    if char_length(v_title) not between 2 and 120 or char_length(v_val)>300 or v_title ~ '[[:cntrl:]]' then raise exception 'SHADOW_INVALID_TEXT'; end if;
    if (select count(*) from voc_private.shadow_media)>=500 then raise exception 'SHADOW_INVALID_IMAGE'; end if;
    insert into voc_private.shadow_media(url,title,tags,added_by) values(v_image,v_title,v_val,v_uid);
    return jsonb_build_object('ok',true);
  elsif p_action='media_delete' then
    delete from voc_private.shadow_media where id=(p_data->>'id')::bigint;
    return jsonb_build_object('ok',true);
  elsif p_action='save' then
    v_rubric:=p_data->>'rubric'; v_title:=btrim(coalesce(p_data->>'title','')); v_lead:=btrim(coalesce(p_data->>'lead',''));
    v_body:=btrim(coalesce(p_data->>'body','')); v_image:=btrim(coalesce(p_data->>'image',''));
    v_claim:=btrim(coalesce(p_data->>'claim',''));
    v_author:=coalesce(nullif(btrim(coalesce(p_data->>'author','')),''),voc_private.shadow_site()->>
      (case when nullif(p_data->>'id','') is null and nullif(p_data->>'sourceId','') is not null then 'interceptAuthor' else 'author' end));
    v_status:=case when p_data->>'status' in ('draft','waiting') then p_data->>'status' else 'published' end;
    v_label:=btrim(coalesce(p_data->>'claimLabel',''));
    if char_length(v_label)>40 or v_label ~ '[[:cntrl:]]' then raise exception 'SHADOW_INVALID_TEXT'; end if;
    if v_rubric is null or not exists(select 1 from voc_private.shadow_rubrics where id=v_rubric) then raise exception 'SHADOW_INVALID_RUBRIC'; end if;
    if char_length(v_title) not between 3 and 180 or char_length(v_lead)>800 or char_length(v_body)>12000 or char_length(v_author)>60 or char_length(v_claim)>600
      or v_title ~ '[[:cntrl:]]' or v_author ~ '[[:cntrl:]]' then raise exception 'SHADOW_INVALID_TEXT'; end if;
    if v_image<>'' and (char_length(v_image)>2000 or v_image !~ '^https://[^\s]+$') then raise exception 'SHADOW_INVALID_IMAGE'; end if;
    v_at:=case when coalesce(p_data->>'publishAt','') ~ '^[0-9]{10,15}$' then to_timestamp((p_data->>'publishAt')::numeric/1000) end;
    v_html:=coalesce(p_data->>'bodyHtml','');
    if char_length(v_html)>60000 then raise exception 'SHADOW_INVALID_TEXT'; end if;
    v_videos:=voc_private.shadow_attachments(p_data->'videos','video'); v_docs:=voc_private.shadow_attachments(p_data->'docs','doc');
    if nullif(p_data->>'id','') is null then
      v_source:=nullif(p_data->>'sourceId',''); v_art:=case when v_source is null then null else r.state->'articles'->v_source end;
      if v_status='waiting' then v_status:='published'; end if;
      insert into public.voc_shadow_posts(id,rubric,title,lead,body,claim,image,author,source_id,source_title,source_lead,created_by,updated_by,status,
        created_at,pinned,important,urgent_until,claim_on,claim_label,body_html,videos,docs)
      values('sh-'||replace(gen_random_uuid()::text,'-',''),v_rubric,v_title,v_lead,v_body,v_claim,v_image,v_author,v_source,
        left(coalesce(v_art->>'title',''),300),left(voc_private.shadow_plain(v_art->>'lead'),1000),v_uid,v_uid,v_status,
        greatest(coalesce(v_at,now()),now()),coalesce((p_data->>'pinned')::boolean,false),coalesce((p_data->>'important')::boolean,false),
        case when coalesce((p_data->>'urgent')::boolean,false) then voc_private.shadow_day_start()+interval '1 day' end,
        coalesce((p_data->>'claimOn')::boolean,v_claim<>'' and exists(select 1 from voc_private.shadow_rubrics where id=v_rubric and kind='lies')),v_label,v_html,v_videos,v_docs)
        returning * into p;
      if v_source is not null then delete from voc_private.shadow_queue where article_id=v_source and locked_until is null; end if;
    else
      select * into p from public.voc_shadow_posts where id=p_data->>'id' for update;
      if not found then raise exception 'SHADOW_NOT_FOUND'; end if;
      if p.revision is distinct from coalesce((p_data->>'revision')::int,-1) then raise exception 'SHADOW_CONFLICT'; end if;
      -- «Ждёт публикации» остаётся только у КНС-версии, которая ещё ждёт «Голос Корусанта».
      if v_status='waiting' and p.status<>'waiting' then v_status:='draft'; end if;
      update public.voc_shadow_posts set rubric=v_rubric,claim_on=coalesce((p_data->>'claimOn')::boolean,claim_on),claim_label=v_label,
        image_same=case when p_data ? 'imageSame' then coalesce((p_data->>'imageSame')::boolean,false) when v_image is distinct from image then false else image_same end,title=v_title,lead=v_lead,body=v_body,claim=v_claim,image=v_image,author=v_author,status=v_status,
        -- Черновик при первой публикации получает текущее время (или выбранное).
        created_at=case when v_at is not null and v_at>now() then v_at when p.status='draft' and v_status='published' and p.created_at<now() then now() else created_at end,
        pinned=coalesce((p_data->>'pinned')::boolean,pinned),important=coalesce((p_data->>'important')::boolean,important),
        urgent_until=case when not coalesce((p_data->>'urgent')::boolean,coalesce(urgent_until>now(),false)) then null
          when urgent_until>now() then urgent_until else voc_private.shadow_day_start()+interval '1 day' end,
        body_html=case when p_data ? 'bodyHtml' then v_html else body_html end,
        videos=case when p_data ? 'videos' then v_videos else videos end,docs=case when p_data ? 'docs' then v_docs else docs end,
        updated_by=v_uid,updated_at=now(),revision=revision+1 where id=p.id returning * into p;
    end if;
    -- Закреп один: новая закреплённая публикация снимает закреп с остальных.
    if p.pinned then update public.voc_shadow_posts set pinned=false where pinned and id<>p.id; end if;
    return jsonb_build_object('post',voc_private.shadow_post_json(p,true));
  elsif p_action='delete' then
    delete from public.voc_shadow_posts where id=p_data->>'id';
    return jsonb_build_object('ok',true);
  elsif p_action='rubric_save' then
    v_name:=btrim(coalesce(p_data->>'name','')); v_id:=nullif(p_data->>'id','');
    if char_length(v_name) not between 2 and 40 or v_name ~ '[[:cntrl:]]' or char_length(coalesce(p_data->>'icon',''))>8
      or coalesce(p_data->>'color','#4a6cf7') !~ '^#[0-9a-fA-F]{6}$' or coalesce(p_data->>'kind','feed') not in ('feed','lies')
      or coalesce(p_data->>'block','events') not in ('summary','events') then
      raise exception 'SHADOW_INVALID_RUBRIC';
    end if;
    if v_id is null then
      if (select count(*) from voc_private.shadow_rubrics)>=20 then raise exception 'SHADOW_INVALID_RUBRIC'; end if;
      insert into voc_private.shadow_rubrics(id,name,icon,color,kind,position,block)
      values('r-'||left(replace(gen_random_uuid()::text,'-',''),10),v_name,btrim(coalesce(p_data->>'icon','')),coalesce(p_data->>'color','#4a6cf7'),
        coalesce(p_data->>'kind','feed'),coalesce((select max(position) from voc_private.shadow_rubrics),0)+1,coalesce(p_data->>'block','events'));
    else
      update voc_private.shadow_rubrics set name=v_name,icon=btrim(coalesce(p_data->>'icon','')),color=coalesce(p_data->>'color',color),
        kind=coalesce(p_data->>'kind',kind),block=coalesce(p_data->>'block',block) where id=v_id;
      if not found then raise exception 'SHADOW_NOT_FOUND'; end if;
    end if;
    return jsonb_build_object('rubrics',voc_private.shadow_rubrics_json());
  elsif p_action='rubric_delete' then
    v_id:=p_data->>'id'; v_rubric:=nullif(p_data->>'moveTo','');
    if (select count(*) from voc_private.shadow_rubrics)<=1 then raise exception 'SHADOW_LAST_RUBRIC'; end if;
    if exists(select 1 from public.voc_shadow_posts where rubric=v_id) then
      if v_rubric is null or v_rubric=v_id or not exists(select 1 from voc_private.shadow_rubrics where id=v_rubric) then raise exception 'SHADOW_RUBRIC_IN_USE'; end if;
      update public.voc_shadow_posts set rubric=v_rubric,updated_at=now(),revision=revision+1 where rubric=v_id;
    end if;
    delete from voc_private.shadow_rubrics where id=v_id;
    update voc_private.shadow_tasks set rubric=null where rubric=v_id;
    return jsonb_build_object('rubrics',voc_private.shadow_rubrics_json());
  elsif p_action='rubric_order' then
    update voc_private.shadow_rubrics sr set position=o.n from jsonb_array_elements_text(
      case when jsonb_typeof(p_data->'ids')='array' then p_data->'ids' else '[]' end) with ordinality o(rid,n) where sr.id=o.rid;
    return jsonb_build_object('rubrics',voc_private.shadow_rubrics_json());
  elsif p_action='site_save' then
    -- Только известные поля оформления, разумной длины.
    v_site:='{}'::jsonb;
    for v_key in select unnest(array['brandOld','brandOldNote','brandNew','kicker','subtitle','alert','stamp','tickerLabel','tickerText','author','interceptAuthor','summaryTitle','eventsTitle','interceptTitle']) loop
      if p_data ? v_key then
        v_val:=btrim(coalesce(p_data->>v_key,''));
        if char_length(v_val)>(case when v_key='tickerText' then 2000 else 300 end) then raise exception 'SHADOW_INVALID_TEXT'; end if;
        if v_key in ('brandNew','author','interceptAuthor','summaryTitle','eventsTitle','interceptTitle') and char_length(v_val)<2 then raise exception 'SHADOW_INVALID_TEXT'; end if;
        v_site:=v_site||jsonb_build_object(v_key,v_val);
      end if;
    end loop;
    update voc_private.shadow_config set site=site||v_site,updated_at=now() where id=1;
    return jsonb_build_object('site',voc_private.shadow_site());
  elsif p_action='front_add' then
    v_val:=btrim(coalesce(p_data->>'text',''));
    if char_length(v_val) not between 3 and 200 or v_val ~ '[[:cntrl:]]' then raise exception 'SHADOW_INVALID_TEXT'; end if;
    insert into voc_private.shadow_front(text,created_by) values(v_val,v_uid);
    delete from voc_private.shadow_front where id not in (select id from voc_private.shadow_front order by created_at desc,id desc limit 50);
    return jsonb_build_object('ok',true);
  elsif p_action='front_delete' then
    delete from voc_private.shadow_front where id=(p_data->>'id')::bigint;
    return jsonb_build_object('ok',true);
  elsif p_action in ('ai_topic','twin') then
    -- Не больше 40 заданий редакторов в сутки (бесплатная квота ИИ).
    if (select count(*) from voc_private.shadow_tasks where created_at>=voc_private.shadow_day_start())>=40 then raise exception 'SHADOW_TASK_LIMIT'; end if;
    v_at:=case when coalesce(p_data->>'publishAt','') ~ '^[0-9]{10,15}$' then to_timestamp((p_data->>'publishAt')::numeric/1000) end;
    if p_action='ai_topic' then
      v_title:=btrim(coalesce(p_data->>'topic','')); v_body:=btrim(coalesce(p_data->>'brief',''));
      v_rubric:=nullif(p_data->>'rubric','');
      if char_length(v_title) not between 3 and 300 or char_length(v_body)>4000 then raise exception 'SHADOW_INVALID_TEXT'; end if;
      if v_rubric is not null and not exists(select 1 from voc_private.shadow_rubrics where id=v_rubric) then raise exception 'SHADOW_INVALID_RUBRIC'; end if;
      insert into voc_private.shadow_tasks(kind,topic,brief,rubric,mode,publish_at,created_by)
        values('topic',v_title,v_body,v_rubric,case when p_data->>'mode'='draft' then 'draft' else 'publish' end,v_at,v_uid) returning * into t;
    else
      v_item:=voc_private.shadow_ai_item(nullif(p_data->>'itemId','')::uuid);
      if v_item is null or coalesce(v_item->>'title','')='' then raise exception 'SHADOW_NOT_FOUND'; end if;
      v_body:=btrim(coalesce(p_data->>'brief',''));
      if char_length(v_body)>4000 then raise exception 'SHADOW_INVALID_TEXT'; end if;
      -- Уже готовится — не дублируем.
      select * into t from voc_private.shadow_tasks where item_id=(p_data->>'itemId')::uuid and kind='twin' and status in ('queued','running')
        order by created_at desc limit 1;
      if found then return jsonb_build_object('id',t.id,'status',t.status); end if;
      v_source:=coalesce(nullif(p_data->>'postId',''),v_item->>'postId');
      if v_source is not null and not coalesce(r.state->'articles' ? v_source,false) then v_source:=null; end if;
      -- Повторный запрос («Переработать» под черновиком ИИ-редакции) переписывает уже созданную КНС-версию.
      select id into v_id from public.voc_shadow_posts where source_item=(p_data->>'itemId')::uuid order by created_at desc limit 1;
      insert into voc_private.shadow_tasks(kind,topic,brief,item_id,source_id,post_id,mode,publish_at,created_by)
        values('twin',left(v_item->>'title',300),v_body,(p_data->>'itemId')::uuid,v_source,v_id,
          case when p_data->>'mode' in ('draft','wait') then p_data->>'mode' else 'publish' end,v_at,v_uid)
        returning * into t;
      if v_source is not null then delete from voc_private.shadow_queue where article_id=v_source and locked_until is null; end if;
    end if;
    return jsonb_build_object('id',t.id,'status',t.status);
  elsif p_action='ai_task' then
    select * into t from voc_private.shadow_tasks where id=(p_data->>'id')::uuid;
    if not found then raise exception 'SHADOW_NOT_FOUND'; end if;
    return jsonb_build_object('id',t.id,'status',t.status,'post',t.result_post,'error',nullif(t.error,''),'attempts',t.attempts);
  elsif p_action='claim_set' then
    -- Публикация на сайте: «ложь», которую разоблачит КНС (claim пустой — убрать).
    v_title:=voc_private.shadow_title_key(p_data->>'title'); v_claim:=btrim(coalesce(p_data->>'claim','')); v_label:=btrim(coalesce(p_data->>'label',''));
    if char_length(v_title)<3 or char_length(v_claim)>600 or char_length(v_label)>40 or v_label ~ '[[:cntrl:]]' then raise exception 'SHADOW_INVALID_TEXT'; end if;
    delete from voc_private.shadow_claims where title_key=v_title or created_at<now()-interval '14 days';
    if v_claim<>'' then
      insert into voc_private.shadow_claims(title_key,claim,label,created_by) values(v_title,v_claim,v_label,v_uid);
      -- Публикация уже на сайте — ставим её в перехват.
      insert into voc_private.shadow_queue as sq(article_id,force,not_before)
      select a.key,true,greatest(now(),voc_private.shadow_article_time(a.value)+interval '4 minutes')
      from jsonb_each(case when jsonb_typeof(r.state->'articles')='object' then r.state->'articles' else '{}' end) a
      where voc_private.shadow_title_key(a.value->>'title')=v_title and voc_private.shadow_article_time(a.value)>now()-interval '1 day'
        and not exists(select 1 from public.voc_shadow_posts s where s.source_id=a.key)
      on conflict (article_id) do update set force=true where sq.locked_until is null or sq.locked_until<now();
    end if;
    return jsonb_build_object('ok',true);
  elsif p_action='twin_get' then
    -- Блок «Что увидят в Конфедерации» под черновиком ИИ-редакции.
    select * into p from public.voc_shadow_posts where source_item=nullif(p_data->>'itemId','')::uuid order by created_at desc limit 1;
    select * into t from voc_private.shadow_tasks where item_id=nullif(p_data->>'itemId','')::uuid and kind='twin' order by created_at desc limit 1;
    return jsonb_build_object('post',case when p.id is null then null else voc_private.shadow_post_json(p,true) end,
      'task',case when t.id is null then null else jsonb_build_object('id',t.id,'status',t.status,'error',nullif(t.error,'')) end,
      'rubrics',voc_private.shadow_rubrics_json());
  elsif p_action in ('ai_rewrite','ai_replace','ai_daily_now') then
    if (select count(*) from voc_private.shadow_tasks where created_at>=voc_private.shadow_day_start())>=40 then raise exception 'SHADOW_TASK_LIMIT'; end if;
    if p_action='ai_daily_now' then
      insert into voc_private.shadow_tasks(kind,topic,mode,created_by) values('daily','Выпуск КНС',c.daily_mode,v_uid) returning * into t;
    else
      select * into p from public.voc_shadow_posts where id=p_data->>'id';
      if not found then raise exception 'SHADOW_NOT_FOUND'; end if;
      v_body:=btrim(coalesce(p_data->>'notes',''));
      if (p_action='ai_rewrite' and char_length(v_body)<3) or char_length(v_body)>4000 then raise exception 'SHADOW_INVALID_TEXT'; end if;
      insert into voc_private.shadow_tasks(kind,topic,brief,post_id,created_by)
        values(case when p_action='ai_rewrite' then 'rewrite' else 'daily' end,left(p.title,300),v_body,p.id,v_uid) returning * into t;
    end if;
    return jsonb_build_object('id',t.id,'status',t.status);
  elsif p_action='ai_settings' then
    -- «Правила и расписание» теневой ИИ-редакции.
    v_val:=coalesce(p_data->>'canon',c.canon);
    if char_length(v_val)>6000 or coalesce((p_data->>'dailyHour')::int,c.daily_hour) not between 0 and 23
      or coalesce(p_data->>'dailyMode',c.daily_mode) not in ('publish','draft') then raise exception 'SHADOW_INVALID_TEXT'; end if;
    update voc_private.shadow_config set canon=btrim(v_val),daily_enabled=coalesce((p_data->>'dailyEnabled')::boolean,daily_enabled),
      daily_hour=coalesce((p_data->>'dailyHour')::int,daily_hour),daily_mode=coalesce(p_data->>'dailyMode',daily_mode),updated_at=now() where id=1;
    return jsonb_build_object('ok',true);
  elsif p_action='ai_run' then
    v_art:=r.state->'articles'->(p_data->>'id');
    if v_art is null or jsonb_typeof(v_art)<>'object' then raise exception 'SHADOW_NOT_FOUND'; end if;
    insert into voc_private.shadow_queue as sq(article_id,force,not_before) values(p_data->>'id',true,now())
    on conflict (article_id) do update set force=true,not_before=now(),attempts=0,last_error='' where sq.locked_until is null or sq.locked_until<now();
    return jsonb_build_object('ok',true);
  elsif p_action='ai_status' then
    select count(*) into v_today from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start();
    select coalesce(jsonb_agg(jsonb_build_object('at',voc_private.shadow_ms(l.at),'articleId',l.article_id,'title',l.title,'result',l.result,'detail',l.detail) order by l.id desc),'[]')
      into v_list from (select * from voc_private.shadow_ai_log order by id desc limit 20) l;
    return jsonb_build_object('enabled',c.ai_enabled,'topics',to_jsonb(c.topics),'dailyLimit',c.daily_limit,'today',v_today,
      'queue',(select count(*) from voc_private.shadow_queue),'lastError',nullif(c.last_error,''),'log',v_list,'isOwner',v_is_owner,
      'daily',jsonb_build_object('enabled',c.daily_enabled,'hour',c.daily_hour,'mode',c.daily_mode,'canon',c.canon,
        'today',(select jsonb_build_object('id',x.id,'status',x.status,'post',x.result_post,'error',nullif(x.error,''))
          from voc_private.shadow_tasks x where x.kind='daily' and x.post_id is null and x.created_at>=voc_private.shadow_day_start() order by x.created_at desc limit 1)),
      'tasks',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'topic',x.topic,'status',x.status,'mode',x.mode,'post',coalesce(x.result_post,x.post_id),
          'error',nullif(x.error,''),'at',voc_private.shadow_ms(x.created_at)) order by x.created_at desc),'[]')
        from (select * from voc_private.shadow_tasks order by created_at desc limit 15) x));
  end if;

  -- Только владелец сайта: кто ещё может писать на теневой странице и настройки ИИ-перехвата.
  if not v_is_owner then raise exception 'SHADOW_OWNER_REQUIRED'; end if;
  if p_action='editors' then
    select coalesce(jsonb_agg(jsonb_build_object('userId',e.user_id,'username',pr.username,'addedAt',voc_private.shadow_ms(e.added_at)) order by e.added_at),'[]')
      into v_list from voc_private.shadow_editors e join public.voc_profiles pr on pr.id=e.user_id;
    return jsonb_build_object('editors',v_list,'owner',(select username from public.voc_profiles where id=v_owner));
  elsif p_action='editor_add' then
    v_name:=btrim(coalesce(p_data->>'username',''));
    if char_length(v_name) not between 2 and 40 then raise exception 'SHADOW_USER_NOT_FOUND'; end if;
    select id into v_target from public.voc_profiles where lower(username)=lower(v_name) limit 1;
    -- Можно указать и имя персонажа: доступ получает аккаунт, которому он принадлежит.
    if v_target is null and to_regclass('voc_private.voc_characters') is not null then
      execute 'select account_id from voc_private.voc_characters where lower(username)=lower($1) limit 1' into v_target using v_name;
    end if;
    if v_target is null then raise exception 'SHADOW_USER_NOT_FOUND'; end if;
    if v_target=v_owner then return jsonb_build_object('ok',true,'owner',true); end if;
    insert into voc_private.shadow_editors(user_id,added_by) values(v_target,v_uid) on conflict (user_id) do nothing;
    return jsonb_build_object('ok',true);
  elsif p_action='editor_remove' then
    delete from voc_private.shadow_editors where user_id=(p_data->>'userId')::uuid;
    return jsonb_build_object('ok',true);
  elsif p_action='ai_config' then
    select array_agg(x) into v_topics from jsonb_array_elements_text(case when jsonb_typeof(p_data->'topics')='array' then p_data->'topics' else '[]' end) x
      where x in ('war','politics','aftermath');
    update voc_private.shadow_config set ai_enabled=coalesce((p_data->>'enabled')::boolean,ai_enabled),
      topics=coalesce(v_topics,'{}'),daily_limit=least(greatest(coalesce((p_data->>'dailyLimit')::int,daily_limit),1),30),updated_at=now() where id=1;
    if not coalesce((p_data->>'enabled')::boolean,true) then delete from voc_private.shadow_queue where locked_until is null; end if;
    return jsonb_build_object('ok',true);
  end if;
  raise exception 'SHADOW_ACTION';
end $$;
revoke all on function public.voc_shadow(text,jsonb) from public;
grant execute on function public.voc_shadow(text,jsonb) to anon,authenticated,service_role;
revoke all on function voc_private.shadow_owner(),voc_private.shadow_can_edit(uuid),voc_private.shadow_site(),voc_private.shadow_rubrics_json(),
  voc_private.shadow_rubric_or_default(text),voc_private.shadow_pick_cover(text),voc_private.shadow_ai_item(uuid) from public,anon,authenticated;

-- Будильник: будит функцию shadow-ai, только когда есть работа.
create or replace function voc_private.shadow_tick() returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.shadow_config;
begin
  select * into c from voc_private.shadow_config where id=1;
  if c.id is null then return; end if;
  -- КНС-версии из ИИ-редакции выходят через 5 минут после публикации «Голоса Корусанта».
  perform voc_private.shadow_link_twins();
  -- Ежедневный выпуск КНС: один раз в сутки, начиная с выбранного часа по Корусанту.
  if c.daily_enabled and extract(hour from (now() at time zone 'UTC')+interval '3 hours')>=c.daily_hour
    and not exists(select 1 from voc_private.shadow_tasks where kind='daily' and post_id is null and created_at>=voc_private.shadow_day_start()) then
    insert into voc_private.shadow_tasks(kind,topic,mode) values('daily','Сегодняшний выпуск КНС',c.daily_mode);
  end if;
  if not exists(select 1 from voc_private.shadow_tasks where status in ('queued','running') and not_before<=now() and (locked_until is null or locked_until<now()))
    and not exists(select 1 from voc_private.shadow_queue where not_before<=now() and (locked_until is null or locked_until<now())
      and (force or (c.ai_enabled and (select count(*) from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start())<c.daily_limit))) then /* SHADOW_FORCE_WAKEUP_V1 */
    return;
  end if;
  perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('token',c.token),
    headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=20000);
end $$;
revoke all on function voc_private.shadow_tick() from public,anon,authenticated;
revoke all on function voc_private.shadow_link_twins(),voc_private.shadow_article_time(jsonb),voc_private.shadow_claim_for(text) from public,anon,authenticated;

-- Загрузка своих фото теневыми редакторами: в общее хранилище фото сайта (voc-images), в папку shadow/<аккаунт>.
create or replace function public.voc_shadow_storage() returns boolean
language sql stable security definer set search_path='' as $$ select voc_private.shadow_can_edit(auth.uid()) $$;
revoke all on function public.voc_shadow_storage() from public,anon;
grant execute on function public.voc_shadow_storage() to authenticated;
do $$
begin
  if to_regclass('storage.objects') is not null and exists(select 1 from storage.buckets where id='voc-images') then
    execute 'drop policy if exists voc_shadow_photo_insert on storage.objects';
    execute $p$create policy voc_shadow_photo_insert on storage.objects for insert to authenticated
      with check (bucket_id='voc-images' and public.voc_shadow_storage()
        and (storage.foldername(name))[1]='shadow' and (storage.foldername(name))[2]=auth.uid()::text)$p$;
  end if;
  -- Обновление 80: видеофайлы теневых редакторов (до 50 МБ) — в общее хранилище видео сайта, папка shadow/<аккаунт>.
  if to_regclass('storage.objects') is not null and exists(select 1 from storage.buckets where id='voc-videos') then
    execute 'drop policy if exists voc_shadow_video_insert on storage.objects';
    execute $p$create policy voc_shadow_video_insert on storage.objects for insert to authenticated
      with check (bucket_id='voc-videos' and public.voc_shadow_storage()
        and (storage.foldername(name))[1]='shadow' and (storage.foldername(name))[2]=auth.uid()::text)$p$;
  end if;
exception when others then raise warning 'shadow: загрузка фото не подключена (%)',sqlerrm;
end $$;
commit;

-- SCHEDULER-BEGIN: pg_net + pg_cron (уже используются ИИ-редакцией и ботом новостей).
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('voc-shadow-ai','30 seconds','select voc_private.shadow_tick();');

-- Итог: теневая лента готова; ИИ заработает после создания функции shadow-ai.
select jsonb_build_object('публикаций',(select count(*) from public.voc_shadow_posts),
  'рубрик',(select count(*) from voc_private.shadow_rubrics),
  'ии_включён',(select ai_enabled from voc_private.shadow_config where id=1),
  'ежедневный_выпуск',(select case when daily_enabled then 'в '||daily_hour||':00 CRS' else 'выключен' end from voc_private.shadow_config where id=1),
  'расписание',exists(select 1 from cron.job where jobname='voc-shadow-ai'),
  'версия',4) as "вестник независимых систем";
