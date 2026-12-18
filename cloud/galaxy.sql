-- Карта Галактики (скрытая страница map.html) ↔ новости «Голоса Корусанта» и «Вестника Независимых Систем». Версия 1.
-- • Доступ к карте: пока ТОЛЬКО владелец сайта (галочка «Открыть карту для всех» — в самой карте, выключена).
-- • Новости обоих сайтов только ЧИТАЮТСЯ: публикации, их порядок и боты сайтов этот файл не меняет.
-- • Знакомые планеты база находит сама — по названию во всех падежах («на Корусанте», «у Кореллии»). Бесплатно, без ИИ.
-- • ИИ (Edge Function galaxy-ai, тот же Cloudflare Worker, что у ИИ-редакции) читает свежие новости и понимает,
--   о какой планете речь, если она названа не прямо, а если в новости НОВАЯ планета — ставит её на карту
--   примерно (тип, регион, ближайшая известная планета) с пометкой «примерное положение». Владелец может поправить или удалить.
-- Повторный запуск безопасен: связи, новые планеты и настройки сохраняются.
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

create table if not exists voc_private.galaxy_config(
  id int primary key default 1 check (id=1),
  open boolean not null default false,
  ai_enabled boolean not null default true,
  site_voc boolean not null default true,
  site_cis boolean not null default true,
  daily_limit int not null default 40 check (daily_limit between 1 and 200),
  endpoint text not null default 'https://sjpdmrelfhmjyprtiohb.supabase.co/functions/v1/galaxy-ai',
  token text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
  site_url text not null default 'https://voice-of-coruscant.github.io/',
  voc_revision bigint not null default -1,
  last_error text not null default '',
  last_run timestamptz,
  installed_at timestamptz not null default now()
);
insert into voc_private.galaxy_config(id) values(1) on conflict (id) do nothing;

-- Планеты карты (из map-data.js) и их падежные формы. Блок между CATALOG-BEGIN и CATALOG-END собирает
-- scripts/build-galaxy.mjs — правьте map-data.js и запустите скрипт, руками не меняйте.
create table if not exists voc_private.galaxy_catalog(
  id text primary key,
  name text not null,
  region text not null default '',
  forms text[] not null default '{}'
);
-- Планеты, которые добавил ИИ по новостям (или поправил владелец).
create table if not exists voc_private.galaxy_planets(
  id text primary key,
  name text not null,
  type text not null default 'rocky',
  region text not null default 'outer',
  near text not null default '',
  about text not null default '',
  forms text[] not null default '{}',
  approx boolean not null default true,
  site text not null default '',
  post_id text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists galaxy_planets_name on voc_private.galaxy_planets(lower(name));
-- Новость ↔ планета.
create table if not exists voc_private.galaxy_news(
  site text not null check (site in ('voc','cis')),
  post_id text not null,
  planet_id text not null,
  title text not null default '',
  lead text not null default '',
  image text not null default '',
  posted_at timestamptz not null default now(),
  method text not null default 'name' check (method in ('name','ai')),
  created_at timestamptz not null default now(),
  primary key (site,post_id,planet_id)
);
create index if not exists galaxy_news_posted on voc_private.galaxy_news(posted_at desc);
-- Связи, которые владелец убрал («не про эту планету») — повторная проверка их не вернёт.
create table if not exists voc_private.galaxy_hidden(
  site text not null, post_id text not null, planet_id text not null,
  primary key (site,post_id,planet_id)
);
-- Какие публикации уже просмотрены и что с ними у ИИ.
create table if not exists voc_private.galaxy_seen(
  site text not null,
  post_id text not null,
  posted_at timestamptz not null default now(),
  ai text not null default 'skip' check (ai in ('skip','queued','done','failed')),
  attempts int not null default 0,
  not_before timestamptz not null default now(),
  locked_until timestamptz,
  error text not null default '',
  done_at timestamptz,
  primary key (site,post_id)
);
create index if not exists galaxy_seen_queue on voc_private.galaxy_seen(ai,not_before);
create table if not exists voc_private.galaxy_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  site text not null default '',
  post_id text not null default '',
  title text not null default '',
  result text not null default '',
  detail text not null default ''
);
revoke all on voc_private.galaxy_config,voc_private.galaxy_catalog,voc_private.galaxy_planets,voc_private.galaxy_news,
  voc_private.galaxy_hidden,voc_private.galaxy_seen,voc_private.galaxy_log from public,anon,authenticated;

-- CATALOG-BEGIN
delete from voc_private.galaxy_catalog;
insert into voc_private.galaxy_catalog(id,name,region,forms) values
('byss','Бисс','deep','{"Бисс","Бисса","Биссу","Биссе","Биссом","БИСС","БИССА","БИССУ","БИССЕ","БИССОМ"}'),
('tython','Тайтон','deep','{"Тайтон","Тайтона","Тайтону","Тайтоне","Тайтоном","ТАЙТОН","ТАЙТОНА","ТАЙТОНУ","ТАЙТОНЕ","ТАЙТОНОМ"}'),
('prakith','Пракит','deep','{"Пракит","Пракита","Пракиту","Праките","Пракитом","ПРАКИТ","ПРАКИТА","ПРАКИТУ","ПРАКИТЕ","ПРАКИТОМ"}'),
('empress-teta','Импресс Тета','deep','{"Импресс Тета","Импресс Теты","Импресс Тете","Импресс Тету","Импресс Тетой","ИМПРЕСС ТЕТА","ИМПРЕСС ТЕТЫ","ИМПРЕСС ТЕТЕ","ИМПРЕСС ТЕТУ","ИМПРЕСС ТЕТОЙ"}'),
('coruscant','Корусант','core','{"Корусант","Корусанта","Корусанту","Корусанте","Корусантом","КОРУСАНТ","КОРУСАНТА","КОРУСАНТУ","КОРУСАНТЕ","КОРУСАНТОМ"}'),
('chandrila','Чандрила','core','{"Чандрила","Чандрилы","Чандриле","Чандрилу","Чандрилой","ЧАНДРИЛА","ЧАНДРИЛЫ","ЧАНДРИЛЕ","ЧАНДРИЛУ","ЧАНДРИЛОЙ"}'),
('anaxes','Анаксис','core','{"Анаксис","Анаксиса","Анаксису","Анаксисе","Анаксисом","АНАКСИС","АНАКСИСА","АНАКСИСУ","АНАКСИСЕ","АНАКСИСОМ"}'),
('brentaal','Брентаал','core','{"Брентаал","Брентаала","Брентаалу","Брентаале","Брентаалом","БРЕНТААЛ","БРЕНТААЛА","БРЕНТААЛУ","БРЕНТААЛЕ","БРЕНТААЛОМ"}'),
('alderaan','Альдераан','core','{"Альдераан","Альдераана","Альдераану","Альдераане","Альдерааном","АЛЬДЕРААН","АЛЬДЕРААНА","АЛЬДЕРААНУ","АЛЬДЕРААНЕ","АЛЬДЕРААНОМ"}'),
('kuat','Куат','core','{"Куат","Куата","Куату","Куате","Куатом","КУАТ","КУАТА","КУАТУ","КУАТЕ","КУАТОМ"}'),
('corellia','Кореллия','core','{"Кореллия","Кореллии","Кореллию","Кореллией","КОРЕЛЛИЯ","КОРЕЛЛИИ","КОРЕЛЛИЮ","КОРЕЛЛИЕЙ"}'),
('duro','Дуро','core','{"Дуро","ДУРО"}'),
('caamas','Каамас','core','{"Каамас","Каамаса","Каамасу","Каамасе","Каамасом","КААМАС","КААМАСА","КААМАСУ","КААМАСЕ","КААМАСОМ"}'),
('cato-neimoidia','Като Неймодия','colonies','{"Като Неймодия","Като Неймодии","Като Неймодию","Като Неймодией","КАТО НЕЙМОДИЯ","КАТО НЕЙМОДИИ","КАТО НЕЙМОДИЮ","КАТО НЕЙМОДИЕЙ","Като-Неймодия","Като-Неймодии","Като-Неймодию","Като-Неймодией","КАТО-НЕЙМОДИЯ","КАТО-НЕЙМОДИИ","КАТО-НЕЙМОДИЮ","КАТО-НЕЙМОДИЕЙ"}'),
('fondor','Фондор','colonies','{"Фондор","Фондора","Фондору","Фондоре","Фондором","ФОНДОР","ФОНДОРА","ФОНДОРУ","ФОНДОРЕ","ФОНДОРОМ"}'),
('carida','Карида','colonies','{"Карида","Кариды","Кариде","Кариду","Каридой","КАРИДА","КАРИДЫ","КАРИДЕ","КАРИДУ","КАРИДОЙ"}'),
('balmorra','Балмора','colonies','{"Балмора","Балморы","Балморе","Балмору","Балморой","БАЛМОРА","БАЛМОРЫ","БАЛМОРЕ","БАЛМОРУ","БАЛМОРОЙ"}'),
('devaron','Деварон','colonies','{"Деварон","Деварона","Деварону","Девароне","Девароном","ДЕВАРОН","ДЕВАРОНА","ДЕВАРОНУ","ДЕВАРОНЕ","ДЕВАРОНОМ"}'),
('onderon','Ондерон','inner','{"Ондерон","Ондерона","Ондерону","Ондероне","Ондероном","ОНДЕРОН","ОНДЕРОНА","ОНДЕРОНУ","ОНДЕРОНЕ","ОНДЕРОНОМ"}'),
('umbara','Умбара','expansion','{"Умбара","Умбары","Умбаре","Умбару","Умбарой","УМБАРА","УМБАРЫ","УМБАРЕ","УМБАРУ","УМБАРОЙ"}'),
('ord-mantell','Орд Мантелл','mid','{"Орд Мантелл","Орд Мантелла","Орд Мантеллу","Орд Мантелле","Орд Мантеллом","ОРД МАНТЕЛЛ","ОРД МАНТЕЛЛА","ОРД МАНТЕЛЛУ","ОРД МАНТЕЛЛЕ","ОРД МАНТЕЛЛОМ","Орд-Мантелл","Орд-Мантелла","Орд-Мантеллу","Орд-Мантелле","Орд-Мантеллом","ОРД-МАНТЕЛЛ","ОРД-МАНТЕЛЛА","ОРД-МАНТЕЛЛУ","ОРД-МАНТЕЛЛЕ","ОРД-МАНТЕЛЛОМ"}'),
('kashyyyk','Кашиик','mid','{"Кашиик","Кашиика","Кашиику","Кашиике","Кашииком","КАШИИК","КАШИИКА","КАШИИКУ","КАШИИКЕ","КАШИИКОМ","Кашийк","Кашийка","Кашийку","Кашийке","Кашийком","КАШИЙК","КАШИЙКА","КАШИЙКУ","КАШИЙКЕ","КАШИЙКОМ"}'),
('naboo','Набу','mid','{"Набу","НАБУ"}'),
('malastare','Маластар','mid','{"Маластар","Маластара","Маластару","Маластаре","Маластаром","МАЛАСТАР","МАЛАСТАРА","МАЛАСТАРУ","МАЛАСТАРЕ","МАЛАСТАРОМ"}'),
('bothawui','Ботавуй','mid','{"Ботавуй","Ботавуя","Ботавую","Ботавуе","Ботавуем","БОТАВУЙ","БОТАВУЯ","БОТАВУЮ","БОТАВУЕ","БОТАВУЕМ"}'),
('sluis-van','Слуис Ван','mid','{"Слуис Ван","Слуис Вана","Слуис Вану","Слуис Ване","Слуис Ваном","СЛУИС ВАН","СЛУИС ВАНА","СЛУИС ВАНУ","СЛУИС ВАНЕ","СЛУИС ВАНОМ","Слуис-Ван","Слуис-Вана","Слуис-Вану","Слуис-Ване","Слуис-Ваном","СЛУИС-ВАН","СЛУИС-ВАНА","СЛУИС-ВАНУ","СЛУИС-ВАНЕ","СЛУИС-ВАНОМ"}'),
('rodia','Родия','mid','{"Родия","Родии","Родию","Родией","РОДИЯ","РОДИИ","РОДИЮ","РОДИЕЙ"}'),
('toydaria','Тойдария','mid','{"Тойдария","Тойдарии","Тойдарию","Тойдарией","ТОЙДАРИЯ","ТОЙДАРИИ","ТОЙДАРИЮ","ТОЙДАРИЕЙ"}'),
('nal-hutta','Нал Хатта','outer','{"Нал Хатта","Нал Хатты","Нал Хатте","Нал Хатту","Нал Хаттой","НАЛ ХАТТА","НАЛ ХАТТЫ","НАЛ ХАТТЕ","НАЛ ХАТТУ","НАЛ ХАТТОЙ","Нал-Хатта","Нал-Хатты","Нал-Хатте","Нал-Хатту","Нал-Хаттой","НАЛ-ХАТТА","НАЛ-ХАТТЫ","НАЛ-ХАТТЕ","НАЛ-ХАТТУ","НАЛ-ХАТТОЙ"}'),
('mandalore','Мандалор','outer','{"Мандалор","Мандалора","Мандалору","Мандалоре","Мандалором","МАНДАЛОР","МАНДАЛОРА","МАНДАЛОРУ","МАНДАЛОРЕ","МАНДАЛОРОМ"}'),
('concord-dawn','Конкорд Доун','outer','{"Конкорд Доун","Конкорд Доуна","Конкорд Доуну","Конкорд Доуне","Конкорд Доуном","КОНКОРД ДОУН","КОНКОРД ДОУНА","КОНКОРД ДОУНУ","КОНКОРД ДОУНЕ","КОНКОРД ДОУНОМ"}'),
('taris','Тарис','outer','{"Тарис","Тариса","Тарису","Тарисе","Тарисом","ТАРИС","ТАРИСА","ТАРИСУ","ТАРИСЕ","ТАРИСОМ"}'),
('dantooine','Дантуин','outer','{"Дантуин","Дантуина","Дантуину","Дантуине","Дантуином","ДАНТУИН","ДАНТУИНА","ДАНТУИНУ","ДАНТУИНЕ","ДАНТУИНОМ"}'),
('mygeeto','Майгито','outer','{"Майгито","МАЙГИТО"}'),
('carlac','Карлак','outer','{"Карлак","Карлака","Карлаку","Карлаке","Карлаком","КАРЛАК","КАРЛАКА","КАРЛАКУ","КАРЛАКЕ","КАРЛАКОМ"}'),
('yavin-4','Явин 4','outer','{"Явин 4","Явина 4","Явину 4","Явине 4","Явином 4","ЯВИН 4","ЯВИНА 4","ЯВИНУ 4","ЯВИНЕ 4","ЯВИНОМ 4","Явин-4","ЯВИН-4","Явин IV","ЯВИН IV"}'),
('dathomir','Датомир','outer','{"Датомир","Датомира","Датомиру","Датомире","Датомиром","ДАТОМИР","ДАТОМИРА","ДАТОМИРУ","ДАТОМИРЕ","ДАТОМИРОМ"}'),
('felucia','Фелуция','outer','{"Фелуция","Фелуции","Фелуцию","Фелуцией","ФЕЛУЦИЯ","ФЕЛУЦИИ","ФЕЛУЦИЮ","ФЕЛУЦИЕЙ"}'),
('florrum','Флоррум','outer','{"Флоррум","Флоррума","Флорруму","Флорруме","Флоррумом","ФЛОРРУМ","ФЛОРРУМА","ФЛОРРУМУ","ФЛОРРУМЕ","ФЛОРРУМОМ"}'),
('lothal','Лотал','outer','{"Лотал","Лотала","Лоталу","Лотале","Лоталом","ЛОТАЛ","ЛОТАЛА","ЛОТАЛУ","ЛОТАЛЕ","ЛОТАЛОМ"}'),
('mon-cala','Мон-Кала','outer','{"Мон-Кала","Мон-Калы","Мон-Кале","Мон-Калу","Мон-Калой","МОН-КАЛА","МОН-КАЛЫ","МОН-КАЛЕ","МОН-КАЛУ","МОН-КАЛОЙ","Мон-Каламари","МОН-КАЛАМАРИ","Дак","Дака","Даку","Даке","Даком","ДАК","ДАКА","ДАКУ","ДАКЕ","ДАКОМ"}'),
('milliniar','Милиниар','outer','{"Милиниар","Милиниара","Милиниару","Милиниаре","Милиниаром","МИЛИНИАР","МИЛИНИАРА","МИЛИНИАРУ","МИЛИНИАРЕ","МИЛИНИАРОМ"}'),
('kessel','Кессель','outer','{"Кессель","Кесселя","Кесселю","Кесселе","Кесселем","КЕССЕЛЬ","КЕССЕЛЯ","КЕССЕЛЮ","КЕССЕЛЕ","КЕССЕЛЕМ"}'),
('zygerria','Зайгеррия','outer','{"Зайгеррия","Зайгеррии","Зайгеррию","Зайгеррией","ЗАЙГЕРРИЯ","ЗАЙГЕРРИИ","ЗАЙГЕРРИЮ","ЗАЙГЕРРИЕЙ"}'),
('teth','Тет','outer','{"Тет","Тета","Тету","Тете","Тетом","ТЕТ","ТЕТА","ТЕТУ","ТЕТЕ","ТЕТОМ"}'),
('saleucami','Салукемай','outer','{"Салукемай","Салукемая","Салукемаю","Салукемае","Салукемаем","САЛУКЕМАЙ","САЛУКЕМАЯ","САЛУКЕМАЮ","САЛУКЕМАЕ","САЛУКЕМАЕМ"}'),
('kamino','Камино','outer','{"Камино","КАМИНО"}'),
('scarif','Скариф','outer','{"Скариф","Скарифа","Скарифу","Скарифе","Скарифом","СКАРИФ","СКАРИФА","СКАРИФУ","СКАРИФЕ","СКАРИФОМ"}'),
('geonosis','Джеонозис','outer','{"Джеонозис","Джеонозиса","Джеонозису","Джеонозисе","Джеонозисом","ДЖЕОНОЗИС","ДЖЕОНОЗИСА","ДЖЕОНОЗИСУ","ДЖЕОНОЗИСЕ","ДЖЕОНОЗИСОМ"}'),
('tatooine','Татуин','outer','{"Татуин","Татуина","Татуину","Татуине","Татуином","ТАТУИН","ТАТУИНА","ТАТУИНУ","ТАТУИНЕ","ТАТУИНОМ"}'),
('ryloth','Рилот','outer','{"Рилот","Рилота","Рилоту","Рилоте","Рилотом","РИЛОТ","РИЛОТА","РИЛОТУ","РИЛОТЕ","РИЛОТОМ"}'),
('christophsis','Кристофсис','outer','{"Кристофсис","Кристофсиса","Кристофсису","Кристофсисе","Кристофсисом","КРИСТОФСИС","КРИСТОФСИСА","КРИСТОФСИСУ","КРИСТОФСИСЕ","КРИСТОФСИСОМ"}'),
('abafar','Абафар','outer','{"Абафар","Абафара","Абафару","Абафаре","Абафаром","АБАФАР","АБАФАРА","АБАФАРУ","АБАФАРЕ","АБАФАРОМ"}'),
('pantora','Пантора','outer','{"Пантора","Панторы","Панторе","Пантору","Панторой","ПАНТОРА","ПАНТОРЫ","ПАНТОРЕ","ПАНТОРУ","ПАНТОРОЙ"}'),
('utapau','Утапау','outer','{"Утапау","УТАПАУ"}'),
('sullust','Салласт','outer','{"Салласт","Салласта","Салласту","Салласте","Салластом","САЛЛАСТ","САЛЛАСТА","САЛЛАСТУ","САЛЛАСТЕ","САЛЛАСТОМ"}'),
('eriadu','Эриаду','outer','{"Эриаду","ЭРИАДУ"}'),
('mustafar','Мустафар','outer','{"Мустафар","Мустафара","Мустафару","Мустафаре","Мустафаром","МУСТАФАР","МУСТАФАРА","МУСТАФАРУ","МУСТАФАРЕ","МУСТАФАРОМ"}'),
('polis-massa','Полис Масса','outer','{"Полис Масса","Полис Массы","Полис Массе","Полис Массу","Полис Массой","ПОЛИС МАССА","ПОЛИС МАССЫ","ПОЛИС МАССЕ","ПОЛИС МАССУ","ПОЛИС МАССОЙ","Полис-Масса","Полис-Массы","Полис-Массе","Полис-Массу","Полис-Массой","ПОЛИС-МАССА","ПОЛИС-МАССЫ","ПОЛИС-МАССЕ","ПОЛИС-МАССУ","ПОЛИС-МАССОЙ"}'),
('bespin','Беспин','outer','{"Беспин","Беспина","Беспину","Беспине","Беспином","БЕСПИН","БЕСПИНА","БЕСПИНУ","БЕСПИНЕ","БЕСПИНОМ"}'),
('hoth','Хот','outer','{"Хот","Хота","Хоту","Хоте","Хотом","ХОТ","ХОТА","ХОТУ","ХОТЕ","ХОТОМ"}'),
('endor','Эндор','outer','{"Эндор","Эндора","Эндору","Эндоре","Эндором","ЭНДОР","ЭНДОРА","ЭНДОРУ","ЭНДОРЕ","ЭНДОРОМ"}'),
('lola-sayu','Лола Сайю','outer','{"Лола Сайю","ЛОЛА САЙЮ"}'),
('ilum','Илум','unknown','{"Илум","Илума","Илуму","Илуме","Илумом","ИЛУМ","ИЛУМА","ИЛУМУ","ИЛУМЕ","ИЛУМОМ"}'),
('lehon','Лехон','unknown','{"Лехон","Лехона","Лехону","Лехоне","Лехоном","ЛЕХОН","ЛЕХОНА","ЛЕХОНУ","ЛЕХОНЕ","ЛЕХОНОМ"}'),
('xilla','Ксилла','unknown','{"Ксилла","Ксиллы","Ксилле","Ксиллу","Ксиллой","КСИЛЛА","КСИЛЛЫ","КСИЛЛЕ","КСИЛЛУ","КСИЛЛОЙ"}'),
('ahch-to','Ак-То','unknown','{"Ак-То","АК-ТО","Ак То","АК ТО"}'),
('mortis','Мортис','unknown','{"Мортис","Мортиса","Мортису","Мортисе","Мортисом","МОРТИС","МОРТИСА","МОРТИСУ","МОРТИСЕ","МОРТИСОМ"}'),
('exegol','Экзегол','unknown','{"Экзегол","Экзегола","Экзеголу","Экзеголе","Экзеголом","ЭКЗЕГОЛ","ЭКЗЕГОЛА","ЭКЗЕГОЛУ","ЭКЗЕГОЛЕ","ЭКЗЕГОЛОМ"}');
-- CATALOG-END

create or replace function voc_private.galaxy_plain(v text) returns text
language sql immutable set search_path='' as $$
  select btrim(regexp_replace(replace(replace(replace(replace(regexp_replace(coalesce(v,''),'<[^>]*>',' ','g'),
    '&nbsp;',' '),'&laquo;','«'),'&raquo;','»'),'&amp;','&'),'\s+',' ','g'))
$$;
-- Время публикации «Голоса Корусанта» (createdAt в миллисекундах), иначе — сейчас.
create or replace function voc_private.galaxy_time(a jsonb) returns timestamptz
language sql stable set search_path='' as $$
  select case when coalesce(a->>'createdAt','') ~ '^[0-9]{10,15}(\.[0-9]+)?$'
    then least(to_timestamp((a->>'createdAt')::numeric/1000),now()) else now() end
$$;
create or replace function voc_private.galaxy_image(v text,site text) returns text
language sql immutable set search_path='' as $$
  select case when char_length(v)<=2000 and v ~ '^https://[^\s]+$' then v
    when v ~ '^assets/[A-Za-z0-9._/-]{1,200}$' then site||v else '' end
$$;
-- Регулярное выражение «любая из форм названия отдельным словом» (дефис считается частью слова: Мон-Кала).
create or replace function voc_private.galaxy_pattern(f text[]) returns text
language sql immutable set search_path='' as $$
  select '(^|[^А-Яа-яЁёA-Za-z0-9-])('||string_agg(x,'|')||')($|[^А-Яа-яЁёA-Za-z0-9-])'
  from unnest(f) x where x ~ '^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$'
$$;

-- Публикация как источник: заголовок, лид, фото, время и текст для поиска планет.
create or replace function voc_private.galaxy_source(p_site text,p_id text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a jsonb; c voc_private.galaxy_config; r record; v_par text:='';
begin
  select * into c from voc_private.galaxy_config where id=1;
  if p_site='voc' then
    select state->'articles'->p_id into a from public.voc_room where id=1;
    if a is null or jsonb_typeof(a)<>'object' then return null; end if;
    if jsonb_typeof(a->'paragraphs')='array' then
      select string_agg(x,' ') into v_par from (select jsonb_array_elements_text(a->'paragraphs') x limit 12) t;
    end if;
    return jsonb_build_object('title',left(voc_private.galaxy_plain(a->>'title'),300),
      'lead',left(voc_private.galaxy_plain(a->>'lead'),600),
      'image',voc_private.galaxy_image(a->>'bannerImage',c.site_url),
      'at',voc_private.galaxy_time(a),
      'text',left(concat_ws(' ',voc_private.galaxy_plain(a->>'categoryLine'),voc_private.galaxy_plain(a->>'title'),
        voc_private.galaxy_plain(a->>'lead'),voc_private.galaxy_plain(v_par)),8000));
  elsif p_site='cis' and to_regclass('public.voc_shadow_posts') is not null then
    select p.title,p.lead,p.body,p.image,p.created_at into r from public.voc_shadow_posts p
      where p.id=p_id and p.status='published' and p.created_at<=now();
    if r.title is null then return null; end if;
    return jsonb_build_object('title',left(voc_private.galaxy_plain(r.title),300),'lead',left(voc_private.galaxy_plain(r.lead),600),
      'image',voc_private.galaxy_image(r.image,c.site_url),'at',r.created_at,
      'text',left(concat_ws(' ',voc_private.galaxy_plain(r.title),voc_private.galaxy_plain(r.lead),voc_private.galaxy_plain(r.body)),8000));
  end if;
  return null;
end $$;

-- Какие планеты названы в тексте. Длинные названия ищутся первыми и «вырезаются», чтобы «Импресс Тета» не дала ещё и «Тет».
create or replace function voc_private.galaxy_match(p_text text) returns text[]
language plpgsql stable security definer set search_path='' as $$
declare t text:=coalesce(p_text,''); r record; v_re text; v_out text[]:='{}';
begin
  for r in select id,forms from (
      select c.id,c.forms,c.name from voc_private.galaxy_catalog c
      union all select p.id,p.forms||array[p.name],p.name from voc_private.galaxy_planets p) x
    order by char_length(x.name) desc, x.id loop
    v_re:=voc_private.galaxy_pattern(r.forms);
    continue when v_re is null;
    if t ~ v_re then
      v_out:=v_out||r.id;
      t:=regexp_replace(t,v_re,'\1 \3','g');
    end if;
  end loop;
  return v_out;
end $$;

create or replace function voc_private.galaxy_link(p_site text,p_id text,p_src jsonb,p_planet text,p_method text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_src is null or p_planet is null or p_planet='' then return false; end if;
  if exists(select 1 from voc_private.galaxy_hidden h where h.site=p_site and h.post_id=p_id and h.planet_id=p_planet) then return false; end if;
  if not exists(select 1 from voc_private.galaxy_catalog where id=p_planet) and not exists(select 1 from voc_private.galaxy_planets where id=p_planet) then return false; end if;
  insert into voc_private.galaxy_news(site,post_id,planet_id,title,lead,image,posted_at,method)
  values(p_site,p_id,p_planet,coalesce(p_src->>'title',''),coalesce(p_src->>'lead',''),coalesce(p_src->>'image',''),
    coalesce((p_src->>'at')::timestamptz,now()),p_method)
  on conflict (site,post_id,planet_id) do nothing;
  return found;
end $$;

-- Просмотр новых публикаций обоих сайтов (последние 14 дней). Старые отмечаются как просмотренные без разбора.
create or replace function voc_private.galaxy_scan() returns int
language plpgsql security definer set search_path='' as $$
declare c voc_private.galaxy_config; v_arts jsonb; v_rev bigint; r record; v_src jsonb; v_at timestamptz; n int:=0; v_id text;
begin
  select * into c from voc_private.galaxy_config where id=1 for update;
  if c.id is null then return 0; end if;
  -- «Голос Корусанта»: только если состояние сайта менялось с прошлого раза.
  if c.site_voc then
    select state_revision,state->'articles' into v_rev,v_arts from public.voc_room where id=1;
    if v_rev is distinct from c.voc_revision and jsonb_typeof(v_arts)='object' then
      for r in select e.key,e.value from jsonb_each(v_arts) e
        where jsonb_typeof(e.value)='object'
          and not exists(select 1 from voc_private.galaxy_seen s where s.site='voc' and s.post_id=e.key) loop
        v_at:=voc_private.galaxy_time(r.value);
        if v_at<now()-interval '14 days' then
          insert into voc_private.galaxy_seen(site,post_id,posted_at) values('voc',r.key,v_at) on conflict do nothing;
          continue;
        end if;
        v_src:=voc_private.galaxy_source('voc',r.key);
        insert into voc_private.galaxy_seen(site,post_id,posted_at,ai)
        values('voc',r.key,v_at,case when c.ai_enabled and v_at>=now()-interval '3 days' then 'queued' else 'skip' end)
        on conflict do nothing;
        foreach v_id in array voc_private.galaxy_match(v_src->>'text') loop
          perform voc_private.galaxy_link('voc',r.key,v_src,v_id,'name');
        end loop;
        n:=n+1;
      end loop;
      -- Удалённые публикации исчезают с карты; правки заголовка/лида/фото подтягиваются.
      delete from voc_private.galaxy_news g where g.site='voc' and not (v_arts ? g.post_id);
      delete from voc_private.galaxy_seen g where g.site='voc' and not (v_arts ? g.post_id);
      update voc_private.galaxy_news g set title=left(voc_private.galaxy_plain(v_arts->g.post_id->>'title'),300),
        lead=left(voc_private.galaxy_plain(v_arts->g.post_id->>'lead'),600),
        image=voc_private.galaxy_image(v_arts->g.post_id->>'bannerImage',c.site_url)
      where g.site='voc' and (g.title is distinct from left(voc_private.galaxy_plain(v_arts->g.post_id->>'title'),300)
        or g.lead is distinct from left(voc_private.galaxy_plain(v_arts->g.post_id->>'lead'),600)
        or g.image is distinct from voc_private.galaxy_image(v_arts->g.post_id->>'bannerImage',c.site_url));
      update voc_private.galaxy_config set voc_revision=v_rev where id=1;
    end if;
  end if;
  -- «Вестник Независимых Систем».
  if c.site_cis and to_regclass('public.voc_shadow_posts') is not null then
    for r in select p.id,p.created_at from public.voc_shadow_posts p
      where p.status='published' and p.created_at<=now()
        and not exists(select 1 from voc_private.galaxy_seen s where s.site='cis' and s.post_id=p.id) loop
      if r.created_at<now()-interval '14 days' then
        insert into voc_private.galaxy_seen(site,post_id,posted_at) values('cis',r.id,r.created_at) on conflict do nothing;
        continue;
      end if;
      v_src:=voc_private.galaxy_source('cis',r.id);
      insert into voc_private.galaxy_seen(site,post_id,posted_at,ai)
      values('cis',r.id,r.created_at,case when c.ai_enabled and r.created_at>=now()-interval '3 days' then 'queued' else 'skip' end)
      on conflict do nothing;
      foreach v_id in array voc_private.galaxy_match(v_src->>'text') loop
        perform voc_private.galaxy_link('cis',r.id,v_src,v_id,'name');
      end loop;
      n:=n+1;
    end loop;
    delete from voc_private.galaxy_news g where g.site='cis'
      and not exists(select 1 from public.voc_shadow_posts p where p.id=g.post_id and p.status='published');
    delete from voc_private.galaxy_seen g where g.site='cis'
      and not exists(select 1 from public.voc_shadow_posts p where p.id=g.post_id and p.status='published');
    update voc_private.galaxy_news g set title=left(voc_private.galaxy_plain(p.title),300),lead=left(voc_private.galaxy_plain(p.lead),600),
      image=voc_private.galaxy_image(p.image,c.site_url)
    from public.voc_shadow_posts p
    where g.site='cis' and p.id=g.post_id and (g.title is distinct from left(voc_private.galaxy_plain(p.title),300)
      or g.lead is distinct from left(voc_private.galaxy_plain(p.lead),600) or g.image is distinct from voc_private.galaxy_image(p.image,c.site_url));
  end if;
  return n;
end $$;

-- Новая планета от ИИ: имя проверяется, повтор знакомой планеты — не создаётся.
create or replace function voc_private.galaxy_find(p_name text) returns text
language sql stable security definer set search_path='' as $$
  select id from (
    select c.id,1 o from voc_private.galaxy_catalog c where lower(c.name)=lower(btrim(p_name)) or btrim(p_name)=any(c.forms)
    union all select p.id,2 from voc_private.galaxy_planets p where lower(p.name)=lower(btrim(p_name)) or btrim(p_name)=any(p.forms)
  ) x order by o limit 1
$$;
create or replace function voc_private.galaxy_region_of(p_id text) returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select region from voc_private.galaxy_catalog where id=p_id),(select region from voc_private.galaxy_planets where id=p_id),'')
$$;

create or replace function public.voc_galaxy(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c voc_private.galaxy_config; v_uid uuid:=auth.uid(); v_owner uuid; v_is_owner boolean; v_list jsonb; v_known jsonb;
  r record; x jsonb; v_src jsonb; v_id text; v_name text; v_near text; v_region text; v_type text; v_forms text[]; n int;
  v_today int; v_site text; v_post text;
  types constant text[]:=array['urban','desert','ocean','volcano','ice','forest','gas','crystal','dark','swamp','rocky'];
  regions constant text[]:=array['deep','core','colonies','inner','expansion','mid','outer','unknown'];
begin
  select * into c from voc_private.galaxy_config where id=1;
  if c.id is null then raise exception 'GALAXY_NOT_INSTALLED'; end if;
  p_data:=coalesce(p_data,'{}');

  -- Служебные действия Edge Function galaxy-ai: только по закрытому токену.
  if p_action in ('claim','done','note') then
    if length(coalesce(p_data->>'token',''))<32 or p_data->>'token' is distinct from c.token then raise exception 'GALAXY_FORBIDDEN'; end if;
    if p_action='note' then
      update voc_private.galaxy_config set last_error=left(coalesce(p_data->>'error',''),500),last_run=now() where id=1;
      return jsonb_build_object('ok',true);
    end if;
    if p_action='claim' then
      update voc_private.galaxy_config set last_run=now() where id=1;
      select count(*) into v_today from voc_private.galaxy_seen where done_at>=date_trunc('day',now()) and ai in ('done','failed');
      if not c.ai_enabled or v_today>=c.daily_limit then return jsonb_build_object('jobs','[]'::jsonb,'known','[]'::jsonb); end if;
      v_list:='[]';
      for r in select s.site,s.post_id from voc_private.galaxy_seen s
        where s.ai='queued' and s.not_before<=now() and (s.locked_until is null or s.locked_until<now())
        order by s.posted_at desc limit least(3,c.daily_limit-v_today) for update skip locked loop
        v_src:=voc_private.galaxy_source(r.site,r.post_id);
        if v_src is null then
          update voc_private.galaxy_seen set ai='skip',locked_until=null where site=r.site and post_id=r.post_id;
          continue;
        end if;
        update voc_private.galaxy_seen set locked_until=now()+interval '3 minutes',attempts=attempts+1 where site=r.site and post_id=r.post_id;
        v_list:=v_list||jsonb_build_object('site',r.site,'postId',r.post_id,'title',v_src->>'title','lead',v_src->>'lead','text',v_src->>'text');
      end loop;
      select coalesce(jsonb_agg(jsonb_build_object('name',k.name,'forms',to_jsonb(k.forms)) order by k.name),'[]') into v_known from (
        select name,forms from voc_private.galaxy_catalog union all select name,forms from voc_private.galaxy_planets) k;
      return jsonb_build_object('jobs',v_list,'known',v_known);
    end if;
    -- done
    v_site:=p_data->>'site'; v_post:=p_data->>'postId';
    select * into r from voc_private.galaxy_seen where site=v_site and post_id=v_post;
    if r.site is null then return jsonb_build_object('ok',false); end if;
    if p_data->>'result'='ok' then
      v_src:=voc_private.galaxy_source(v_site,v_post);
      n:=0;
      for x in select * from jsonb_array_elements(case when jsonb_typeof(p_data->'known')='array' then p_data->'known' else '[]' end) limit 6 loop
        v_id:=voc_private.galaxy_find(x#>>'{}');
        if v_id is not null and voc_private.galaxy_link(v_site,v_post,v_src,v_id,'ai') then n:=n+1; end if;
      end loop;
      for x in select * from jsonb_array_elements(case when jsonb_typeof(p_data->'planets')='array' then p_data->'planets' else '[]' end) limit 2 loop
        v_name:=left(btrim(regexp_replace(coalesce(x->>'name',''),'\s+',' ','g')),40);
        continue when v_name !~ '^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z0-9 -]{1,39}$';
        v_id:=voc_private.galaxy_find(v_name);
        if v_id is null then
          continue when (select count(*) from voc_private.galaxy_planets)>=200;
          v_near:=coalesce(voc_private.galaxy_find(coalesce(x->>'near','')),'');
          v_region:=case when x->>'region'=any(regions) then x->>'region' when v_near<>'' then voc_private.galaxy_region_of(v_near) else 'outer' end;
          if v_region='' then v_region:='outer'; end if;
          v_type:=case when x->>'type'=any(types) then x->>'type' else 'rocky' end;
          select coalesce(array_agg(f),'{}') into v_forms from (
            select distinct left(f,48) f from jsonb_array_elements_text(case when jsonb_typeof(x->'forms')='array' then x->'forms' else '[]' end) f
            where f ~ '^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$' limit 12) t;
          v_id:='x-'||left(md5(lower(v_name)),10);
          insert into voc_private.galaxy_planets(id,name,type,region,near,about,forms,site,post_id)
          values(v_id,v_name,v_type,v_region,v_near,left(coalesce(x->>'about',''),300),v_forms,v_site,v_post)
          on conflict do nothing;
          insert into voc_private.galaxy_log(site,post_id,title,result,detail)
          values(v_site,v_post,left(coalesce(v_src->>'title',''),300),'planet','ИИ добавил планету «'||v_name||'»');
        end if;
        if voc_private.galaxy_link(v_site,v_post,v_src,v_id,'ai') then n:=n+1; end if;
      end loop;
      update voc_private.galaxy_seen set ai='done',done_at=now(),locked_until=null,error='' where site=v_site and post_id=v_post;
      update voc_private.galaxy_config set last_error='',last_run=now() where id=1;
      insert into voc_private.galaxy_log(site,post_id,title,result,detail)
      values(v_site,v_post,left(coalesce(v_src->>'title',''),300),'done','связей от ИИ: '||n);
    elsif p_data->>'result'='retry' and r.attempts<4 then
      update voc_private.galaxy_seen set ai='queued',locked_until=null,error=left(coalesce(p_data->>'reason',''),300),
        not_before=now()+make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400))
      where site=v_site and post_id=v_post;
      update voc_private.galaxy_config set last_error=left(coalesce(p_data->>'reason',''),500) where id=1;
    else
      update voc_private.galaxy_seen set ai='failed',done_at=now(),locked_until=null,error=left(coalesce(p_data->>'reason',''),300)
      where site=v_site and post_id=v_post;
      update voc_private.galaxy_config set last_error=left(coalesce(p_data->>'reason',''),500) where id=1;
      insert into voc_private.galaxy_log(site,post_id,title,result,detail) values(v_site,v_post,'','failed',left(coalesce(p_data->>'reason',''),500));
    end if;
    delete from voc_private.galaxy_log where id<(select max(id)-300 from voc_private.galaxy_log);
    return jsonb_build_object('ok',true);
  end if;

  -- Страница карты.
  select owner_id into v_owner from public.voc_access_config where id=1;
  v_is_owner:=v_uid is not null and v_uid=v_owner;
  if p_action='map' then
    if not v_is_owner and not c.open then raise exception 'GALAXY_CLOSED'; end if;
    if v_is_owner then
      begin perform voc_private.galaxy_scan(); exception when others then raise warning 'galaxy scan: %',sqlerrm; end;
      select * into c from voc_private.galaxy_config where id=1;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('site',g.site,'postId',g.post_id,'planet',g.planet_id,'title',g.title,'lead',g.lead,
        'image',g.image,'at',(extract(epoch from g.posted_at)*1000)::bigint,'method',g.method,
        'url',case when g.site='voc' then 'index.html?post='||g.post_id else 'signal.html#post='||g.post_id end) order by g.posted_at desc),'[]')
      into v_list from (select * from voc_private.galaxy_news g
        where g.posted_at>=now()-interval '30 days' and ((g.site='voc' and c.site_voc) or (g.site='cis' and c.site_cis))
        order by g.posted_at desc limit 400) g;
    select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'type',p.type,'region',p.region,'near',p.near,'about',p.about,
        'approx',p.approx,'ai',true,'site',p.site,'postId',p.post_id,'at',(extract(epoch from p.created_at)*1000)::bigint) order by p.created_at),'[]')
      into v_known from voc_private.galaxy_planets p;
    return jsonb_build_object('version',1,'isOwner',v_is_owner,'open',c.open,'news',v_list,'planets',v_known,
      'settings',case when v_is_owner then jsonb_build_object('open',c.open,'ai',c.ai_enabled,'voc',c.site_voc,'cis',c.site_cis,'dailyLimit',c.daily_limit) end,
      'status',case when v_is_owner then jsonb_build_object(
        'queue',(select count(*) from voc_private.galaxy_seen where ai='queued'),
        'today',(select count(*) from voc_private.galaxy_seen where done_at>=date_trunc('day',now()) and ai in ('done','failed')),
        'lastError',nullif(c.last_error,''),'lastRun',case when c.last_run is not null then (extract(epoch from c.last_run)*1000)::bigint end,
        'log',(select coalesce(jsonb_agg(jsonb_build_object('at',(extract(epoch from l.at)*1000)::bigint,'title',l.title,'result',l.result,'detail',l.detail) order by l.id desc),'[]')
          from (select * from voc_private.galaxy_log order by id desc limit 10) l)) end);
  end if;

  -- Всё остальное — только владелец.
  if v_uid is null then raise exception 'GALAXY_LOGIN'; end if;
  if not v_is_owner then raise exception 'GALAXY_OWNER_REQUIRED'; end if;
  if p_action='settings' then
    update voc_private.galaxy_config set
      open=coalesce((p_data->>'open')::boolean,open),
      ai_enabled=coalesce((p_data->>'ai')::boolean,ai_enabled),
      site_voc=coalesce((p_data->>'voc')::boolean,site_voc),
      site_cis=coalesce((p_data->>'cis')::boolean,site_cis),
      daily_limit=least(greatest(coalesce((p_data->>'dailyLimit')::int,daily_limit),1),200)
    where id=1;
    if (p_data->>'ai')::boolean is false then
      update voc_private.galaxy_seen set ai='skip' where ai='queued' and locked_until is null;
    end if;
    return jsonb_build_object('ok',true);
  elsif p_action='unlink' then
    delete from voc_private.galaxy_news where site=p_data->>'site' and post_id=p_data->>'postId' and planet_id=p_data->>'planet';
    if not found then raise exception 'GALAXY_NOT_FOUND'; end if;
    insert into voc_private.galaxy_hidden values(p_data->>'site',p_data->>'postId',p_data->>'planet') on conflict do nothing;
    return jsonb_build_object('ok',true);
  elsif p_action='planet_update' then
    v_id:=p_data->>'id';
    select * into r from voc_private.galaxy_planets where id=v_id;
    if r.id is null then raise exception 'GALAXY_NOT_FOUND'; end if;
    v_name:=coalesce(left(btrim(regexp_replace(p_data->>'name','\s+',' ','g')),40),r.name);
    if v_name !~ '^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z0-9 -]{1,39}$' then raise exception 'GALAXY_INVALID'; end if;
    if exists(select 1 from voc_private.galaxy_catalog where lower(name)=lower(v_name))
      or exists(select 1 from voc_private.galaxy_planets where lower(name)=lower(v_name) and id<>v_id) then raise exception 'GALAXY_DUPLICATE'; end if;
    v_near:=case when p_data ? 'near' then coalesce(nullif(p_data->>'near',''),'') else r.near end;
    if v_near<>'' and not exists(select 1 from voc_private.galaxy_catalog where id=v_near)
      and not exists(select 1 from voc_private.galaxy_planets where id=v_near and id<>v_id) then raise exception 'GALAXY_INVALID'; end if;
    update voc_private.galaxy_planets set name=v_name,
      forms=case when v_name=r.name then forms else
        coalesce((select array_agg(f) from jsonb_array_elements_text(case when jsonb_typeof(p_data->'forms')='array' then p_data->'forms' else '[]' end) f
          where f ~ '^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$'),'{}') end,
      type=case when p_data->>'type'=any(types) then p_data->>'type' else type end,
      region=case when p_data->>'region'=any(regions) then p_data->>'region' else region end,
      near=v_near,
      about=coalesce(left(p_data->>'about',300),about),
      approx=coalesce((p_data->>'approx')::boolean,approx),
      updated_at=now()
    where id=v_id;
    return jsonb_build_object('ok',true);
  elsif p_action='planet_delete' then
    delete from voc_private.galaxy_planets where id=p_data->>'id';
    if not found then raise exception 'GALAXY_NOT_FOUND'; end if;
    delete from voc_private.galaxy_news where planet_id=p_data->>'id';
    update voc_private.galaxy_planets set near='' where near=p_data->>'id';
    return jsonb_build_object('ok',true);
  elsif p_action='rescan' then
    -- Заново найти знакомые планеты в публикациях за 14 дней (без повторной траты квоты ИИ).
    n:=0;
    for r in select s.site,s.post_id from voc_private.galaxy_seen s where s.posted_at>=now()-interval '14 days' loop
      v_src:=voc_private.galaxy_source(r.site,r.post_id);
      continue when v_src is null;
      foreach v_id in array voc_private.galaxy_match(v_src->>'text') loop
        if voc_private.galaxy_link(r.site,r.post_id,v_src,v_id,'name') then n:=n+1; end if;
      end loop;
    end loop;
    return jsonb_build_object('ok',true,'added',n);
  end if;
  raise exception 'GALAXY_ACTION';
end $$;
revoke all on function public.voc_galaxy(text,jsonb) from public;
grant execute on function public.voc_galaxy(text,jsonb) to anon,authenticated,service_role;
revoke all on function voc_private.galaxy_plain(text),voc_private.galaxy_time(jsonb),voc_private.galaxy_image(text,text),
  voc_private.galaxy_pattern(text[]),voc_private.galaxy_source(text,text),voc_private.galaxy_match(text),
  voc_private.galaxy_link(text,text,jsonb,text,text),voc_private.galaxy_scan(),voc_private.galaxy_find(text),
  voc_private.galaxy_region_of(text) from public,anon,authenticated;

-- Будильник: раз в минуту смотрит новые публикации и будит galaxy-ai, только когда для ИИ есть работа.
create or replace function voc_private.galaxy_tick() returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.galaxy_config;
begin
  begin perform voc_private.galaxy_scan(); exception when others then raise warning 'galaxy scan: %',sqlerrm; end;
  select * into c from voc_private.galaxy_config where id=1;
  if c.id is null or not c.ai_enabled then return; end if;
  if not exists(select 1 from voc_private.galaxy_seen where ai='queued' and not_before<=now() and (locked_until is null or locked_until<now())) then return; end if;
  if (select count(*) from voc_private.galaxy_seen where done_at>=date_trunc('day',now()) and ai in ('done','failed'))>=c.daily_limit then return; end if;
  perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('token',c.token),
    headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=20000);
end $$;
revoke all on function voc_private.galaxy_tick() from public,anon,authenticated;
commit;

-- SCHEDULER-BEGIN: pg_net + pg_cron (уже используются ИИ-редакцией и сайтом КНС).
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('voc-galaxy','* * * * *','select voc_private.galaxy_tick();');

-- Итог.
select jsonb_build_object('планет_на_карте',(select count(*) from voc_private.galaxy_catalog),
  'добавлено_ИИ',(select count(*) from voc_private.galaxy_planets),
  'связей_с_новостями',(select count(*) from voc_private.galaxy_news),
  'доступ',case when (select open from voc_private.galaxy_config where id=1) then 'для всех' else 'только владелец' end,
  'расписание',exists(select 1 from cron.job where jobname='voc-galaxy'),
  'версия',1) as "карта галактики";
