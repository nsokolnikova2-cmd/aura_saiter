-- Карта Галактики ↔ новости «Голоса Корусанта» и «Вестника Независимых Систем». Версия 9.
-- • Версия 9: заявки разработчику — прямо на сайте (без GitHub): владелец пишет заявку в своей панели, она хранится здесь
--   со статусом (новая → передана → готово); кнопка «Скопировать для чата» собирает новые заявки в текст для чата.
-- • Версия 7: у каждой версии карты свои новости (Республика — «Голос Корусанта», КНС — «Вестник»);
--   контроль планет (точный: Республика, КНС или ничей) и флоты у планет — их ставят редакторы
--   (Республика — редакторы «Голоса», КНС — редакторы «Вестника», владелец — всё);
--   «Найти планету в новостях»: владелец пишет название (Форулон) — ИИ читает публикации, где оно названо,
--   и добавляет планету с описанием и подробным досье.
-- • Версия 6: подробное досье у добавленных планет (lore) и карты/схемы планет — фото, до 12 на планету;
--   каждой можно указать, на какой версии карты её видно (обе, только Республика, только КНС).
-- • Две страницы с одними планетами: map.html — версия Республики, map-cis.html — версия КНС.
-- • Доступ: всем, у кого есть ссылка. Владелец может закрыть карту галочкой в своей панели.
--   Панель владельца (настройки, правка связей) видит только владелец.
-- • Новости обоих сайтов только ЧИТАЮТСЯ: публикации и их порядок этот файл не меняет.
--   Ботам Discord (если установлены) база подсказывает ссылку «на карте» и просит обновить сообщение,
--   когда у новости появилась или сменилась планета.
-- • Планета новости:
--   1) планета из строки рубрики новости («ПОЛИТИКА | КОРУСАНТ») — её выбрала редакция, это главное;
--      Исключение: если в рубрике только «КОРУСАНТ» (стоял по умолчанию в форме), а заголовок называет другую
--      планету — берётся планета из заголовка;
--   2) если в рубрике планеты нет — планеты из заголовка, потом из лида (до двух);
--   3) если и там нет — ОДНА планета, которую чаще всего называет текст (а не все, что мелькнули);
--   4) если планеты нет нигде — ИИ (Edge Function galaxy-ai) может выбрать ОДНУ планету из уже известных на карте.
--   Правка рубрики или текста новости — новость переезжает на нужную планету.
-- • Новые планеты (версия 4) — ТОЛЬКО для публикаций, вышедших после установки версии 4:
--   если рубрика не называет известную планету, ИИ проверяет, не происходит ли действие на мире, которого нет на карте.
--   Такой мир добавляется, только если он ПРЯМО НАЗВАН в самой новости (рубрика, заголовок, лид или текст);
--   общие слова (Республика, Сенат, Внешнее Кольцо…) и повторы известных планет не принимаются.
--   У новой планеты: вид, область, ближайшая известная планета (рядом с ней она встаёт на карте), описание и жители.
--   Не больше new_daily (5) новых планет в сутки. Владелец может поправить, подтвердить или удалить её на карте.
--   Следующие новости с этим названием ставятся на неё сами, без ИИ.
-- • Версия 5: при установке (и кнопкой владельца «Найти новые планеты») ИИ один раз просматривает и публикации за 30 дней,
--   где названо что-то похожее на незнакомый мир («беженцы с Форулона», «ВОЙНА | ЙОРХ»). Владелец может и сам
--   добавить планету («＋ Добавить планету») — новости, где она названа, сразу встанут на неё.
-- Повторный запуск безопасен: связи, подтверждённые планеты, скрытые связи и настройки сохраняются.
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

create table if not exists voc_private.galaxy_config(
  id int primary key default 1 check (id=1),
  open boolean not null default true,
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
-- Номер правил раскладки (2 — планета из рубрики). По нему один раз пересобирается карта.
alter table voc_private.galaxy_config add column if not exists rules int not null default 1;
alter table voc_private.galaxy_config alter column open set default true;
-- Версия 4: с какого момента публикации могут добавлять новые планеты и сколько новых планет в сутки.
alter table voc_private.galaxy_config add column if not exists new_from timestamptz;
alter table voc_private.galaxy_config add column if not exists new_daily int not null default 5;
-- Версия 8: ссылка на чат с разработчиком (Арена) — кнопка в панели владельца.
alter table voc_private.galaxy_config add column if not exists chat_url text not null default '';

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
alter table voc_private.galaxy_planets add column if not exists species text not null default '';
-- Версия 6: подробный рассказ о добавленной планете (для экрана «Досье»).
alter table voc_private.galaxy_planets add column if not exists lore text not null default '';
-- Дополнительные сведения для карточек и досье добавленных миров.
alter table voc_private.galaxy_planets add column if not exists climate text not null default '';
alter table voc_private.galaxy_planets add column if not exists terrain text not null default '';
alter table voc_private.galaxy_planets add column if not exists population text not null default '';
alter table voc_private.galaxy_planets add column if not exists capital text not null default '';
alter table voc_private.galaxy_planets add column if not exists build jsonb not null default '[]'::jsonb;

-- Придуманные по просьбе владельца миры. Эти записи не являются настоящим каноном; владелец может их менять.
create table if not exists voc_private.galaxy_profiles(
  name text primary key, type text not null, region text not null, near text not null, about text not null,
  species text not null, lore text not null, climate text not null, terrain text not null,
  population text not null, capital text not null, build jsonb not null, side text not null
);
revoke all on voc_private.galaxy_profiles from public,anon,authenticated;
insert into voc_private.galaxy_profiles(name,type,region,near,about,species,lore,climate,terrain,population,capital,build,side) values
('Моролондия','forest','outer','ryloth',
 'Зелёный мир речных долин и горных городов, известный своими лесными общинами.',
 'моролондцы, люди, тви''леки',
 E'Моролондия — влажный зелёный мир, где широкие реки рассекают хвойные леса, а облака подолгу скрывают горные перевалы. Её столица Морол построена террасами над рекой: старые каменные кварталы соседствуют с посадочными площадками и мастерскими речных судов.\n\nМоролондцы привыкли решать местные дела советами общин. Лесные дороги связывают удалённые поселения, помогают торговцам и позволяют жителям укрыться, когда война приходит в долины. Ремесленники славятся прочными сплавами и резьбой по тёмному дереву; реки кормят планету и несут грузы к космопорту.',
 'Влажный, умеренный','Речные долины, леса, горные перевалы','Моролондцы и переселенцы из соседних систем','Морол',
 '[["Террасы Морола","city","Каменные кварталы над большой рекой."],["Лесные поселения","tree","Дома и наблюдательные площадки среди высоких деревьев."],["Речной порт","port","Причалы, склады и посадочные площадки у воды."],["Горный аванпост","outpost","Пост связи и наблюдения на перевале."]]'::jsonb,'neutral'),
('Ротур','dark','expansion','umbara',
 'Сумеречный мир базальтовых равнин и городов, освещённых холодными огнями.',
 'ротурианцы, люди, забраки',
 E'Ротур вращается под тусклым светом своего солнца. Его равнины сложены тёмным базальтом, а в глубоких расщелинах светятся заросли местных грибов. В столице Тален-Рот башни и мосты соединяют жилые ярусы с подземными хранилищами воды и энергии.\n\nРотурианцы приспособились к слабому освещению и ценят искусство работы со светом: путеводные огни, витражи и сигнальные башни здесь встречаются даже в небольших посёлках. Местные мастерские ремонтируют двигатели и приборы связи, а старые тоннели служат убежищами и скрытыми путями между районами.',
 'Прохладный, сумеречный','Базальтовые плато, ущелья, пещеры','Ротурианцы и переселенцы','Тален-Рот',
 '[["Башни Тален-Рота","city","Жилые ярусы, соединённые мостами и световыми маяками."],["Подземные резервуары","refinery","Системы очистки и хранения воды под городом."],["Мастерские связи","factory","Ремонт двигателей, датчиков и передатчиков."],["Наблюдательный пост","outpost","Сигнальная башня на краю базальтового плато."]]'::jsonb,'neutral'),
('Поровон','rocky','inner','onderon',
 'Мир каменных плато и городов у водохранилищ, где общины спорят о будущем планеты.',
 'поровонцы, люди, дюросы',
 E'Поровон — сухой мир высоких плато и узких плодородных долин. Вода собирается в цепи древних водохранилищ, а города выросли вокруг плотин и каналов. Столица Веллис известна многоярусным рынком и залом собраний, где представители округов договариваются о распределении воды и торговых пошлинах.\n\nПоровонцы гордятся независимостью своих общин. Горняки добывают металлы в скальных хребтах, а инженеры следят за каналами, от которых зависят фермы и города. Разные взгляды на власть и отношения с соседями делают местную политику напряжённой, но городские архивы хранят немало примеров мирных соглашений.',
 'Сухой, с прохладными ночами','Каменные плато, каньоны, водохранилища','Поровонцы и жители торговых городов','Веллис',
 '[["Совет Веллиса","dome","Зал собраний представителей городских округов."],["Водохранилища","refinery","Плотины и каналы снабжают долины водой."],["Горные шахты","mine","Добыча металлов в скальных хребтах."],["Рынок караванов","market","Торговые ряды у старого космопорта."]]'::jsonb,'neutral'),
('Ланет','ocean','mid','naboo',
 'Океанский мир островных городов и плавучих садов на оживлённых торговых путях.',
 'ланетцы, люди, мон-каламари',
 E'Ланет почти целиком покрыт тёплым океаном. Вдоль островных дуг стоят города на сваях, а плавучие сады и фермы водорослей защищают бухты от сильных волн. Столица Лантир выросла вокруг глубоководной гавани, где рядом с морскими судами швартуются корабли с соседних миров.\n\nЛанетцы славятся корабельными мастерскими и картами океанских течений. Местные общины выбирают представителей в островной совет, а путешественников встречают на открытых рынках у воды. Во время штормового сезона гавань закрывают защитными воротами, и жители перебираются на верхние ярусы города.',
 'Тёплый, океанический; сезон штормов','Океан, островные дуги, коралловые отмели','Ланетцы и жители портовых общин','Лантир',
 '[["Гавань Лантира","seacity","Столица на сваях вокруг глубоководной бухты."],["Плавучие сады","farm","Островные фермы и гряды водорослей."],["Океанские верфи","shipyard","Мастерские морских и космических кораблей."],["Защитные ворота","shield","Сооружения, укрывающие гавань от штормов."]]'::jsonb,'rep'),
('Миро','crystal','outer','christophsis',
 'Мир сверкающих минеральных хребтов и городов, построенных вокруг глубоких долин.',
 'мирианцы, люди, переселенцы',
 E'Миро — скалистый мир, чьи горные хребты пронизаны полупрозрачными минералами. На рассвете их жилы отражают свет над долинами, а к вечеру загораются огни городов. Столица Мирен расположена у перевала, где старые торговые дороги сходятся к космопорту.\n\nМирианцы объединяются в ремесленные общины и берегут традицию открытых городских собраний. Местные мастера обрабатывают кристаллы для оптических приборов, а фермеры выращивают пищу на защищённых террасах. Из-за важных путей через систему жители привыкли держать убежища и службы связи готовыми к чрезвычайным ситуациям.',
 'Умеренный, ветреный в горах','Кристаллические хребты, долины, террасы','Мирианцы и переселенцы','Мирен',
 '[["Город Мирен","city","Столица у горного перевала и старых торговых дорог."],["Кристальные копи","crystal","Минералы для оптических приборов и ремёсел."],["Террасные фермы","farm","Защищённые поля в долинах."],["Космопорт","port","Посадочные площадки на границе города."]]'::jsonb,'neutral')
on conflict (name) do update set type=excluded.type,region=excluded.region,near=excluded.near,about=excluded.about,
 species=excluded.species,lore=excluded.lore,climate=excluded.climate,terrain=excluded.terrain,population=excluded.population,
 capital=excluded.capital,build=excluded.build,side=excluded.side;

-- Заполняем пустые поля, не перезаписывая подтверждённые и уже заполненные сведения владельца/ИИ.
create or replace function voc_private.galaxy_profile_defaults(p voc_private.galaxy_planets) returns voc_private.galaxy_planets
language plpgsql stable security definer set search_path='' as $$
declare t voc_private.galaxy_profiles; stub boolean; can_fill boolean;
begin
  select * into t from voc_private.galaxy_profiles where lower(name)=lower(p.name);
  if t.name is null or not p.approx then return p; end if;
  stub:=p.type='rocky' and (p.about='' or p.about='Мир из новостей. Местоположение на карте пока приблизительное.') and p.lore='';
  can_fill:=(p.lore='' or p.lore=t.lore) and (p.about='' or p.about=t.about
      or p.about='Мир из новостей. Местоположение на карте пока приблизительное.')
    and (p.species='' or p.species=t.species) and (p.type=t.type or stub);
  if stub and can_fill then
    p.type:=t.type;
    if p.site='' and p.near='' and p.region='outer' and exists(select 1 from voc_private.galaxy_catalog c where c.id=t.near) then p.near:=t.near; p.region:=t.region; end if;
  end if;
  if can_fill and (p.about='' or p.about='Мир из новостей. Местоположение на карте пока приблизительное.') then p.about:=t.about; end if;
  if p.species='' and can_fill then p.species:=t.species; end if;
  if can_fill then
    if p.lore='' then p.lore:=t.lore; end if;
    if p.climate='' then p.climate:=t.climate; end if;
    if p.terrain='' then p.terrain:=t.terrain; end if;
    if p.population='' then p.population:=t.population; end if;
    if p.capital='' then p.capital:=t.capital; end if;
    if p.build='[]'::jsonb then p.build:=t.build; end if;
  end if;
  return p;
end $$;
create or replace function voc_private.galaxy_profile_insert() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  new:=voc_private.galaxy_profile_defaults(new);
  return new;
end $$;
revoke all on function voc_private.galaxy_profile_defaults(voc_private.galaxy_planets),voc_private.galaxy_profile_insert() from public,anon,authenticated;
drop trigger if exists galaxy_profile_insert on voc_private.galaxy_planets;
create trigger galaxy_profile_insert before insert on voc_private.galaxy_planets for each row execute function voc_private.galaxy_profile_insert();

-- Версия 6: карты и схемы планет (фото) — военные объекты, базы, города. Добавляет владелец.
-- side: all — видно на обеих версиях карты, rep — только на карте Республики, cis — только на карте КНС.
create table if not exists voc_private.galaxy_maps(
  id bigserial primary key,
  planet_id text not null,
  title text not null default '',
  note text not null default '',
  url text not null check (url ~ '^https://[^\s"''<>]+$' and length(url)<=2000),
  side text not null default 'all' check (side in ('all','rep','cis')),
  created_at timestamptz not null default now()
);
create index if not exists galaxy_maps_planet on voc_private.galaxy_maps(planet_id,id);
-- Версия 7: контроль планеты — точный, его ставит редактор. Нет строки — планета ничья.
create table if not exists voc_private.galaxy_control(
  planet_id text primary key,
  side text not null check (side in ('rep','cis')),
  updated_at timestamptz not null default now()
);
-- Версия 7: флоты у планет. ships — [[класс корабля, количество], …] (классы — map-fleet.js);
-- visible: all — видно на обеих версиях карты, rep / cis — только на своей (разведка противника не видит).
create table if not exists voc_private.galaxy_fleets(
  id bigserial primary key,
  planet_id text not null,
  side text not null check (side in ('rep','cis')),
  name text not null default '',
  ships jsonb not null default '[]' check (jsonb_typeof(ships)='array'),
  note text not null default '',
  visible text not null default 'all' check (visible in ('all','rep','cis')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists galaxy_fleets_planet on voc_private.galaxy_fleets(planet_id,id);
-- Ручные постройки, общие для обеих карт. Штатные постройки планет не изменяются.
create table if not exists voc_private.galaxy_structures(
  id bigserial primary key,
  planet_id text not null,
  side text not null check (side in ('rep','cis')),
  kind text not null check (kind in ('outpost','fort','base','garrison','shield','factory','spaceport','shipyard')),
  name text not null default '',
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists galaxy_structures_planet on voc_private.galaxy_structures(planet_id,id);
revoke all on voc_private.galaxy_structures from public,anon,authenticated;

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
-- tag — планета из строки рубрики, name — из заголовка/лида/текста, ai — угадал ИИ.
alter table voc_private.galaxy_news drop constraint if exists galaxy_news_method_check;
alter table voc_private.galaxy_news add constraint galaxy_news_method_check check (method in ('tag','name','ai'));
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
-- Отпечаток рубрики и текста: изменились — новость раскладывается заново.
alter table voc_private.galaxy_seen add column if not exists sig text not null default '';
-- Версия 5: force_new — владелец (или установка) попросил поискать новую планету и в старой публикации;
-- asked_new — ИИ уже искал в этой публикации новую планету (второй раз не спрашиваем).
alter table voc_private.galaxy_seen add column if not exists force_new boolean not null default false;
alter table voc_private.galaxy_seen add column if not exists asked_new boolean not null default false;
-- Миров больше суточного лимита: сохраняем ответ ИИ до следующего дня.
alter table voc_private.galaxy_seen add column if not exists pending_planets jsonb not null default '[]'::jsonb;
-- Версия 7: hint — название, которое владелец просил найти («Найти планету в новостях»); ИИ получает подсказку.
alter table voc_private.galaxy_seen add column if not exists hint text not null default '';
-- Версия 8: стороны — Республика, КНС, нейтралы, хатты и пираты. source: lore — по канону (стартовая раскладка),
-- news — ИИ по новости, manual — редакция. news_at — время новости: более старая новость не перебивает более новую,
-- а ручная правка редакции сильнее всех новостей, вышедших до неё. why — заголовок новости.
alter table voc_private.galaxy_control drop constraint if exists galaxy_control_side_check;
alter table voc_private.galaxy_control add constraint galaxy_control_side_check check (side in ('rep','cis','neutral','hutt','contested'));
alter table voc_private.galaxy_control add column if not exists source text not null default 'manual';
alter table voc_private.galaxy_control add column if not exists news_at timestamptz;
alter table voc_private.galaxy_control add column if not exists why text not null default '';
alter table voc_private.galaxy_fleets add column if not exists source text not null default 'manual';
alter table voc_private.galaxy_fleets add column if not exists news_at timestamptz;
-- Версия 8: war — проверка новости ИИ на захваты, освобождения и перелёты флотов (skip / queued / done / failed).
alter table voc_private.galaxy_seen add column if not exists war text not null default 'skip';
alter table voc_private.galaxy_seen add column if not exists war_tries int not null default 0;
alter table voc_private.galaxy_seen add column if not exists war_after timestamptz not null default now();
alter table voc_private.galaxy_seen add column if not exists war_lock timestamptz;
alter table voc_private.galaxy_seen add column if not exists war_at timestamptz;
create table if not exists voc_private.galaxy_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  site text not null default '',
  post_id text not null default '',
  title text not null default '',
  result text not null default '',
  detail text not null default ''
);
revoke all on voc_private.galaxy_maps,voc_private.galaxy_control,voc_private.galaxy_fleets from public,anon,authenticated;
revoke all on voc_private.galaxy_config,voc_private.galaxy_catalog,voc_private.galaxy_planets,voc_private.galaxy_news,
  voc_private.galaxy_hidden,voc_private.galaxy_seen,voc_private.galaxy_log from public,anon,authenticated;
-- Версия 9: заявки разработчику (видит и пишет только владелец карты).
create table if not exists voc_private.galaxy_requests(
  id bigserial primary key,
  title text not null,
  details text not null default '',
  place text not null default '',
  status text not null default 'new' check (status in ('new','sent','done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
revoke all on voc_private.galaxy_requests from public,anon,authenticated;
-- Версия 10 (обновление 112): история смен сторон — для «машины времени» на карте (ползунок по неделям).
-- Пишется сама при любой смене стороны: редакцией, по новости, при снятии. Стартовая раскладка по канону — не смена.
create table if not exists voc_private.galaxy_control_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  planet_id text not null,
  prev text not null default '',
  side text not null default ''
);
create index if not exists galaxy_control_log_at on voc_private.galaxy_control_log(at);
revoke all on voc_private.galaxy_control_log from public,anon,authenticated;
create or replace function voc_private.galaxy_control_track() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.source<>'lore' then
      insert into voc_private.galaxy_control_log(planet_id,prev,side) values(new.planet_id,'',new.side);
    end if;
  elsif tg_op='UPDATE' then
    -- Планету переименовали (запись ИИ слилась с планетой карты) — история переходит к ней, это не смена стороны.
    if new.planet_id<>old.planet_id then
      update voc_private.galaxy_control_log set planet_id=new.planet_id where planet_id=old.planet_id;
    end if;
    if new.side<>old.side then
      insert into voc_private.galaxy_control_log(planet_id,prev,side) values(new.planet_id,old.side,new.side);
    end if;
  else
    insert into voc_private.galaxy_control_log(planet_id,prev,side) values(old.planet_id,old.side,'');
  end if;
  delete from voc_private.galaxy_control_log where at<now()-interval '200 days';
  return null;
end $$;
revoke all on function voc_private.galaxy_control_track() from public,anon,authenticated;
drop trigger if exists galaxy_control_track on voc_private.galaxy_control;
create trigger galaxy_control_track after insert or update or delete on voc_private.galaxy_control
  for each row execute function voc_private.galaxy_control_track();
-- Новому тематическому миру без известного контроля даём предварительную зону.
-- События новости и ручное решение владельца всегда имеют приоритет над этим фоном.
create or replace function voc_private.galaxy_profile_control() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.approx then
    insert into voc_private.galaxy_control(planet_id,side,source)
    select new.id,t.side,'lore' from voc_private.galaxy_profiles t where lower(t.name)=lower(new.name)
    on conflict (planet_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function voc_private.galaxy_profile_control() from public,anon,authenticated;
drop trigger if exists galaxy_profile_control on voc_private.galaxy_planets;
create trigger galaxy_profile_control after insert on voc_private.galaxy_planets for each row execute function voc_private.galaxy_profile_control();


-- CATALOG-BEGIN
delete from voc_private.galaxy_catalog;
insert into voc_private.galaxy_catalog(id,name,region,forms) values
('abregado-rae','Абрегадо-Рэ','core','{"Абрегадо-Рэ","АБРЕГАДО-РЭ"}'),
('aeten-2','Аэтен 2','unknown','{"Аэтен 2","Аэтена 2","Аэтену 2","Аэтене 2","Аэтеном 2","АЭТЕН 2","АЭТЕНА 2","АЭТЕНУ 2","АЭТЕНЕ 2","АЭТЕНОМ 2","Аэтен II","АЭТЕН II"}'),
('agamar','Агамар','outer','{"Агамар","Агамара","Агамару","Агамаре","Агамаром","АГАМАР","АГАМАРА","АГАМАРУ","АГАМАРЕ","АГАМАРОМ"}'),
('alderaan','Альдераан','core','{"Альдераан","Альдераана","Альдераану","Альдераане","Альдерааном","АЛЬДЕРААН","АЛЬДЕРААНА","АЛЬДЕРААНУ","АЛЬДЕРААНЕ","АЛЬДЕРААНОМ"}'),
('alzoc-3','Альзок 3','outer','{"Альзок 3","Альзока 3","Альзоку 3","Альзоке 3","Альзоком 3","АЛЬЗОК 3","АЛЬЗОКА 3","АЛЬЗОКУ 3","АЛЬЗОКЕ 3","АЛЬЗОКОМ 3","Альзок III","АЛЬЗОК III"}'),
('anaxes','Анаксис','core','{"Анаксис","Анаксиса","Анаксису","Анаксисе","Анаксисом","АНАКСИС","АНАКСИСА","АНАКСИСУ","АНАКСИСЕ","АНАКСИСОМ","Анаксес","Анаксеса","Анаксесу","Анаксесе","Анаксесом","АНАКСЕС","АНАКСЕСА","АНАКСЕСУ","АНАКСЕСЕ","АНАКСЕСОМ"}'),
('ando','Андо','mid','{"Андо","АНДО"}'),
('antar','Антар','inner','{"Антар","Антара","Антару","Антаре","Антаром","АНТАР","АНТАРА","АНТАРУ","АНТАРЕ","АНТАРОМ","Антар 4","Антара 4","Антару 4","Антаре 4","Антаром 4","АНТАР 4","АНТАРА 4","АНТАРУ 4","АНТАРЕ 4","АНТАРОМ 4"}'),
('atzerri','Атцерри','inner','{"Атцерри","АТЦЕРРИ"}'),
('bakura','Бакура','unknown','{"Бакура","Бакуры","Бакуре","Бакуру","Бакурой","БАКУРА","БАКУРЫ","БАКУРЕ","БАКУРУ","БАКУРОЙ"}'),
('bandomeer','Бандомир','outer','{"Бандомир","Бандомира","Бандомиру","Бандомире","Бандомиром","БАНДОМИР","БАНДОМИРА","БАНДОМИРУ","БАНДОМИРЕ","БАНДОМИРОМ"}'),
('bespin','Беспин','outer','{"Беспин","Беспина","Беспину","Беспине","Беспином","БЕСПИН","БЕСПИНА","БЕСПИНУ","БЕСПИНЕ","БЕСПИНОМ"}'),
('bestine','Бестин','inner','{"Бестин","Бестина","Бестину","Бестине","Бестином","БЕСТИН","БЕСТИНА","БЕСТИНУ","БЕСТИНЕ","БЕСТИНОМ","Бестин IV","БЕСТИН IV"}'),
('bonadan','Бонадан','outer','{"Бонадан","Бонадана","Бонадану","Бонадане","Бонаданом","БОНАДАН","БОНАДАНА","БОНАДАНУ","БОНАДАНЕ","БОНАДАНОМ"}'),
('bothawui','Ботавуй','mid','{"Ботавуй","Ботавуя","Ботавую","Ботавуе","Ботавуем","БОТАВУЙ","БОТАВУЯ","БОТАВУЮ","БОТАВУЕ","БОТАВУЕМ","Ботавуи","БОТАВУИ"}'),
('boz-pity','Боз Пити','mid','{"Боз Пити","БОЗ ПИТИ","Боз-Пити","БОЗ-ПИТИ"}'),
('byss','Бисс','deep','{"Бисс","Бисса","Биссу","Биссе","Биссом","БИСС","БИССА","БИССУ","БИССЕ","БИССОМ"}'),
('cantonica','Кантоника','outer','{"Кантоника","Кантоники","Кантонике","Кантонику","Кантоникой","КАНТОНИКА","КАНТОНИКИ","КАНТОНИКЕ","КАНТОНИКУ","КАНТОНИКОЙ"}'),
('carida','Карида','colonies','{"Карида","Кариды","Кариде","Кариду","Каридой","КАРИДА","КАРИДЫ","КАРИДЕ","КАРИДУ","КАРИДОЙ"}'),
('cato-neimoidia','Като Неймодия','colonies','{"Като Неймодия","Като Неймодии","Като Неймодию","Като Неймодией","КАТО НЕЙМОДИЯ","КАТО НЕЙМОДИИ","КАТО НЕЙМОДИЮ","КАТО НЕЙМОДИЕЙ","Като-Неймодия","Като-Неймодии","Като-Неймодию","Като-Неймодией","КАТО-НЕЙМОДИЯ","КАТО-НЕЙМОДИИ","КАТО-НЕЙМОДИЮ","КАТО-НЕЙМОДИЕЙ","Кейто Неймодия","Кейто Неймодии","Кейто Неймодию","Кейто Неймодией","КЕЙТО НЕЙМОДИЯ","КЕЙТО НЕЙМОДИИ","КЕЙТО НЕЙМОДИЮ","КЕЙТО НЕЙМОДИЕЙ","Кейто-Неймодия","Кейто-Неймодии","Кейто-Неймодию","Кейто-Неймодией","КЕЙТО-НЕЙМОДИЯ","КЕЙТО-НЕЙМОДИИ","КЕЙТО-НЕЙМОДИЮ","КЕЙТО-НЕЙМОДИЕЙ"}'),
('centerpoint-station','Станция Сентерпойнт','core','{"Станция Сентерпойнт","Станция Сентерпойнта","Станция Сентерпойнту","Станция Сентерпойнте","Станция Сентерпойнтом","СТАНЦИЯ СЕНТЕРПОЙНТ","СТАНЦИЯ СЕНТЕРПОЙНТА","СТАНЦИЯ СЕНТЕРПОЙНТУ","СТАНЦИЯ СЕНТЕРПОЙНТЕ","СТАНЦИЯ СЕНТЕРПОЙНТОМ","Сентерпойнт","Сентерпойнта","Сентерпойнту","Сентерпойнте","Сентерпойнтом","СЕНТЕРПОЙНТ","СЕНТЕРПОЙНТА","СЕНТЕРПОЙНТУ","СЕНТЕРПОЙНТЕ","СЕНТЕРПОЙНТОМ"}'),
('chandrila','Чандрила','core','{"Чандрила","Чандрилы","Чандриле","Чандрилу","Чандрилой","ЧАНДРИЛА","ЧАНДРИЛЫ","ЧАНДРИЛЕ","ЧАНДРИЛУ","ЧАНДРИЛОЙ"}'),
('christophsis','Кристофсис','outer','{"Кристофсис","Кристофсиса","Кристофсису","Кристофсисе","Кристофсисом","КРИСТОФСИС","КРИСТОФСИСА","КРИСТОФСИСУ","КРИСТОФСИСЕ","КРИСТОФСИСОМ"}'),
('corellia','Кореллия','core','{"Кореллия","Кореллии","Кореллию","Кореллией","КОРЕЛЛИЯ","КОРЕЛЛИИ","КОРЕЛЛИЮ","КОРЕЛЛИЕЙ"}'),
('corulag','Корулаг','core','{"Корулаг","Корулага","Корулагу","Корулаге","Корулагом","КОРУЛАГ","КОРУЛАГА","КОРУЛАГУ","КОРУЛАГЕ","КОРУЛАГОМ"}'),
('coruscant','Корусант','core','{"Корусант","Корусанта","Корусанту","Корусанте","Корусантом","КОРУСАНТ","КОРУСАНТА","КОРУСАНТУ","КОРУСАНТЕ","КОРУСАНТОМ"}'),
('dagobah','Дагоба','outer','{"Дагоба","Дагобы","Дагобе","Дагобу","Дагобой","ДАГОБА","ДАГОБЫ","ДАГОБЕ","ДАГОБУ","ДАГОБОЙ"}'),
('dantooine','Дантуин','outer','{"Дантуин","Дантуина","Дантуину","Дантуине","Дантуином","ДАНТУИН","ДАНТУИНА","ДАНТУИНУ","ДАНТУИНЕ","ДАНТУИНОМ"}'),
('dathomir','Датомир','outer','{"Датомир","Датомира","Датомиру","Датомире","Датомиром","ДАТОМИР","ДАТОМИРА","ДАТОМИРУ","ДАТОМИРЕ","ДАТОМИРОМ"}'),
('deltooine','Делтуин','outer','{"Делтуин","Делтуина","Делтуину","Делтуине","Делтуином","ДЕЛТУИН","ДЕЛТУИНА","ДЕЛТУИНУ","ДЕЛТУИНЕ","ДЕЛТУИНОМ"}'),
('druckenwell','Друкенвелл','mid','{"Друкенвелл","Друкенвелла","Друкенвеллу","Друкенвелле","Друкенвеллом","ДРУКЕНВЕЛЛ","ДРУКЕНВЕЛЛА","ДРУКЕНВЕЛЛУ","ДРУКЕНВЕЛЛЕ","ДРУКЕНВЕЛЛОМ"}'),
('duro','Дуро','core','{"Дуро","ДУРО"}'),
('endor','Эндор','outer','{"Эндор","Эндора","Эндору","Эндоре","Эндором","ЭНДОР","ЭНДОРА","ЭНДОРУ","ЭНДОРЕ","ЭНДОРОМ"}'),
('eriadu','Эриаду','outer','{"Эриаду","ЭРИАДУ"}'),
('etti-iv','Этти IV','outer','{"Этти IV","ЭТТИ IV","Этти 4","ЭТТИ 4","Этти","ЭТТИ"}'),
('felucia','Фелуция','outer','{"Фелуция","Фелуции","Фелуцию","Фелуцией","ФЕЛУЦИЯ","ФЕЛУЦИИ","ФЕЛУЦИЮ","ФЕЛУЦИЕЙ","Фелусия","Фелусии","Фелусию","Фелусией","ФЕЛУСИЯ","ФЕЛУСИИ","ФЕЛУСИЮ","ФЕЛУСИЕЙ"}'),
('foerost','Фоэрост','core','{"Фоэрост","Фоэроста","Фоэросту","Фоэросте","Фоэростом","ФОЭРОСТ","ФОЭРОСТА","ФОЭРОСТУ","ФОЭРОСТЕ","ФОЭРОСТОМ"}'),
('fondor','Фондор','colonies','{"Фондор","Фондора","Фондору","Фондоре","Фондором","ФОНДОР","ФОНДОРА","ФОНДОРУ","ФОНДОРЕ","ФОНДОРОМ"}'),
('fresia','Фресия','core','{"Фресия","Фресии","Фресию","Фресией","ФРЕСИЯ","ФРЕСИИ","ФРЕСИЮ","ФРЕСИЕЙ"}'),
('geonosis','Джеонозис','outer','{"Джеонозис","Джеонозиса","Джеонозису","Джеонозисе","Джеонозисом","ДЖЕОНОЗИС","ДЖЕОНОЗИСА","ДЖЕОНОЗИСУ","ДЖЕОНОЗИСЕ","ДЖЕОНОЗИСОМ","Геонозис","Геонозиса","Геонозису","Геонозисе","Геонозисом","ГЕОНОЗИС","ГЕОНОЗИСА","ГЕОНОЗИСУ","ГЕОНОЗИСЕ","ГЕОНОЗИСОМ"}'),
('honoghr','Хоногр','outer','{"Хоногр","Хоногра","Хоногру","Хоногре","Хоногром","ХОНОГР","ХОНОГРА","ХОНОГРУ","ХОНОГРЕ","ХОНОГРОМ"}'),
('hoth','Хот','outer','{"Хот","Хота","Хоту","Хоте","Хотом","ХОТ","ХОТА","ХОТУ","ХОТЕ","ХОТОМ"}'),
('hypori','Хайпори','outer','{"Хайпори","ХАЙПОРИ","Гипори","ГИПОРИ"}'),
('ilum','Илум','unknown','{"Илум","Илума","Илуму","Илуме","Илумом","ИЛУМ","ИЛУМА","ИЛУМУ","ИЛУМЕ","ИЛУМОМ"}'),
('ithor','Итор','mid','{"Итор","Итора","Итору","Иторе","Итором","ИТОР","ИТОРА","ИТОРУ","ИТОРЕ","ИТОРОМ"}'),
('jabiim','Джабиим','outer','{"Джабиим","Джабиима","Джабииму","Джабииме","Джабиимом","ДЖАБИИМ","ДЖАБИИМА","ДЖАБИИМУ","ДЖАБИИМЕ","ДЖАБИИМОМ","Джабим","Джабима","Джабиму","Джабиме","Джабимом","ДЖАБИМ","ДЖАБИМА","ДЖАБИМУ","ДЖАБИМЕ","ДЖАБИМОМ"}'),
('kamino','Камино','outer','{"Камино","КАМИНО"}'),
('kashyyyk','Кашиик','mid','{"Кашиик","Кашиика","Кашиику","Кашиике","Кашииком","КАШИИК","КАШИИКА","КАШИИКУ","КАШИИКЕ","КАШИИКОМ","Кашийк","Кашийка","Кашийку","Кашийке","Кашийком","КАШИЙК","КАШИЙКА","КАШИЙКУ","КАШИЙКЕ","КАШИЙКОМ"}'),
('kessel','Кессель','outer','{"Кессель","Кесселя","Кесселю","Кесселе","Кесселем","КЕССЕЛЬ","КЕССЕЛЯ","КЕССЕЛЮ","КЕССЕЛЕ","КЕССЕЛЕМ"}'),
('klatooine','Клатуин','outer','{"Клатуин","Клатуина","Клатуину","Клатуине","Клатуином","КЛАТУИН","КЛАТУИНА","КЛАТУИНУ","КЛАТУИНЕ","КЛАТУИНОМ"}'),
('korriban','Корибан','outer','{"Корибан","Корибана","Корибану","Корибане","Корибаном","КОРИБАН","КОРИБАНА","КОРИБАНУ","КОРИБАНЕ","КОРИБАНОМ","Коррибан","Коррибана","Коррибану","Коррибане","Коррибаном","КОРРИБАН","КОРРИБАНА","КОРРИБАНУ","КОРРИБАНЕ","КОРРИБАНОМ"}'),
('kuat','Куат','core','{"Куат","Куата","Куату","Куате","Куатом","КУАТ","КУАТА","КУАТУ","КУАТЕ","КУАТОМ"}'),
('lehon','Лехон','unknown','{"Лехон","Лехона","Лехону","Лехоне","Лехоном","ЛЕХОН","ЛЕХОНА","ЛЕХОНУ","ЛЕХОНЕ","ЛЕХОНОМ"}'),
('malastare','Маластар','mid','{"Маластар","Маластара","Маластару","Маластаре","Маластаром","МАЛАСТАР","МАЛАСТАРА","МАЛАСТАРУ","МАЛАСТАРЕ","МАЛАСТАРОМ"}'),
('manaan','Манаан','inner','{"Манаан","Манаана","Манаану","Манаане","Манааном","МАНААН","МАНААНА","МАНААНУ","МАНААНЕ","МАНААНОМ"}'),
('mandalore','Мандалор','outer','{"Мандалор","Мандалора","Мандалору","Мандалоре","Мандалором","МАНДАЛОР","МАНДАЛОРА","МАНДАЛОРУ","МАНДАЛОРЕ","МАНДАЛОРОМ"}'),
('mechis-iii','Мехис III','inner','{"Мехис III","МЕХИС III","Мехис 3","Мехиса 3","Мехису 3","Мехисе 3","Мехисом 3","МЕХИС 3","МЕХИСА 3","МЕХИСУ 3","МЕХИСЕ 3","МЕХИСОМ 3","Мехис","Мехиса","Мехису","Мехисе","Мехисом","МЕХИС","МЕХИСА","МЕХИСУ","МЕХИСЕ","МЕХИСОМ"}'),
('mimban','Мимбан','expansion','{"Мимбан","Мимбана","Мимбану","Мимбане","Мимбаном","МИМБАН","МИМБАНА","МИМБАНУ","МИМБАНЕ","МИМБАНОМ"}'),
('minntooine','Миннтуин','outer','{"Миннтуин","Миннтуина","Миннтуину","Миннтуине","Миннтуином","МИННТУИН","МИННТУИНА","МИННТУИНУ","МИННТУИНЕ","МИННТУИНОМ"}'),
('mon-cala','Мон-Кала','outer','{"Мон-Кала","Мон-Калы","Мон-Кале","Мон-Калу","Мон-Калой","МОН-КАЛА","МОН-КАЛЫ","МОН-КАЛЕ","МОН-КАЛУ","МОН-КАЛОЙ","Мон-Каламари","МОН-КАЛАМАРИ","Мон Кала","Мон Калы","Мон Кале","Мон Калу","Мон Калой","МОН КАЛА","МОН КАЛЫ","МОН КАЛЕ","МОН КАЛУ","МОН КАЛОЙ","Дак","Дака","Даку","Даке","Даком","ДАК","ДАКА","ДАКУ","ДАКЕ","ДАКОМ"}'),
('mustafar','Мустафар','outer','{"Мустафар","Мустафара","Мустафару","Мустафаре","Мустафаром","МУСТАФАР","МУСТАФАРА","МУСТАФАРУ","МУСТАФАРЕ","МУСТАФАРОМ"}'),
('muunilinst','Муунилинст','outer','{"Муунилинст","Муунилинста","Муунилинсту","Муунилинсте","Муунилинстом","МУУНИЛИНСТ","МУУНИЛИНСТА","МУУНИЛИНСТУ","МУУНИЛИНСТЕ","МУУНИЛИНСТОМ","Мунилинст","Мунилинста","Мунилинсту","Мунилинсте","Мунилинстом","МУНИЛИНСТ","МУНИЛИНСТА","МУНИЛИНСТУ","МУНИЛИНСТЕ","МУНИЛИНСТОМ"}'),
('mygeeto','Майгито','outer','{"Майгито","МАЙГИТО","Мигито","МИГИТО"}'),
('naboo','Набу','mid','{"Набу","НАБУ"}'),
('nal-hutta','Нал Хатта','outer','{"Нал Хатта","Нал Хатты","Нал Хатте","Нал Хатту","Нал Хаттой","НАЛ ХАТТА","НАЛ ХАТТЫ","НАЛ ХАТТЕ","НАЛ ХАТТУ","НАЛ ХАТТОЙ","Нал-Хатта","Нал-Хатты","Нал-Хатте","Нал-Хатту","Нал-Хаттой","НАЛ-ХАТТА","НАЛ-ХАТТЫ","НАЛ-ХАТТЕ","НАЛ-ХАТТУ","НАЛ-ХАТТОЙ"}'),
('nar-shaddaa','Нар-Шаддаа','outer','{"Нар-Шаддаа","Нар-Шаддаы","Нар-Шаддае","Нар-Шаддау","Нар-Шаддаой","НАР-ШАДДАА","НАР-ШАДДАЫ","НАР-ШАДДАЕ","НАР-ШАДДАУ","НАР-ШАДДАОЙ","Нар Шаддаа","Нар Шаддаы","Нар Шаддае","Нар Шаддау","Нар Шаддаой","НАР ШАДДАА","НАР ШАДДАЫ","НАР ШАДДАЕ","НАР ШАДДАУ","НАР ШАДДАОЙ"}'),
('numidian-prime','Нумидиан Прайм','mid','{"Нумидиан Прайм","Нумидиан Прайма","Нумидиан Прайму","Нумидиан Прайме","Нумидиан Праймом","НУМИДИАН ПРАЙМ","НУМИДИАН ПРАЙМА","НУМИДИАН ПРАЙМУ","НУМИДИАН ПРАЙМЕ","НУМИДИАН ПРАЙМОМ"}'),
('onderon','Ондерон','inner','{"Ондерон","Ондерона","Ондерону","Ондероне","Ондероном","ОНДЕРОН","ОНДЕРОНА","ОНДЕРОНУ","ОНДЕРОНЕ","ОНДЕРОНОМ"}'),
('ord-mantell','Орд Мантелл','mid','{"Орд Мантелл","Орд Мантелла","Орд Мантеллу","Орд Мантелле","Орд Мантеллом","ОРД МАНТЕЛЛ","ОРД МАНТЕЛЛА","ОРД МАНТЕЛЛУ","ОРД МАНТЕЛЛЕ","ОРД МАНТЕЛЛОМ","Орд-Мантелл","Орд-Мантелла","Орд-Мантеллу","Орд-Мантелле","Орд-Мантеллом","ОРД-МАНТЕЛЛ","ОРД-МАНТЕЛЛА","ОРД-МАНТЕЛЛУ","ОРД-МАНТЕЛЛЕ","ОРД-МАНТЕЛЛОМ"}'),
('pammant','Паммант','outer','{"Паммант","Памманта","Памманту","Памманте","Паммантом","ПАММАНТ","ПАММАНТА","ПАММАНТУ","ПАММАНТЕ","ПАММАНТОМ"}'),
('polis-massa','Полис Масса','outer','{"Полис Масса","Полис Массы","Полис Массе","Полис Массу","Полис Массой","ПОЛИС МАССА","ПОЛИС МАССЫ","ПОЛИС МАССЕ","ПОЛИС МАССУ","ПОЛИС МАССОЙ","Полис-Масса","Полис-Массы","Полис-Массе","Полис-Массу","Полис-Массой","ПОЛИС-МАССА","ПОЛИС-МАССЫ","ПОЛИС-МАССЕ","ПОЛИС-МАССУ","ПОЛИС-МАССОЙ"}'),
('quell','Квелл','outer','{"Квелл","Квелла","Квеллу","Квелле","Квеллом","КВЕЛЛ","КВЕЛЛА","КВЕЛЛУ","КВЕЛЛЕ","КВЕЛЛОМ"}'),
('rattatak','Раттатак','outer','{"Раттатак","Раттатака","Раттатаку","Раттатаке","Раттатаком","РАТТАТАК","РАТТАТАКА","РАТТАТАКУ","РАТТАТАКЕ","РАТТАТАКОМ"}'),
('raxus','Раксус Прайм','outer','{"Раксус Прайм","Раксус Прайма","Раксус Прайму","Раксус Прайме","Раксус Праймом","РАКСУС ПРАЙМ","РАКСУС ПРАЙМА","РАКСУС ПРАЙМУ","РАКСУС ПРАЙМЕ","РАКСУС ПРАЙМОМ","Раксус","Раксуса","Раксусу","Раксусе","Раксусом","РАКСУС","РАКСУСА","РАКСУСУ","РАКСУСЕ","РАКСУСОМ","Раксус Секундус","Раксус Секундуса","Раксус Секундусу","Раксус Секундусе","Раксус Секундусом","РАКСУС СЕКУНДУС","РАКСУС СЕКУНДУСА","РАКСУС СЕКУНДУСУ","РАКСУС СЕКУНДУСЕ","РАКСУС СЕКУНДУСОМ"}'),
('reltooine','Релтуин','outer','{"Релтуин","Релтуина","Релтуину","Релтуине","Релтуином","РЕЛТУИН","РЕЛТУИНА","РЕЛТУИНУ","РЕЛТУИНЕ","РЕЛТУИНОМ"}'),
('rendili','Рендили','core','{"Рендили","РЕНДИЛИ"}'),
('rhen-var','Рен Вар','outer','{"Рен Вар","Рен Вара","Рен Вару","Рен Варе","Рен Варом","РЕН ВАР","РЕН ВАРА","РЕН ВАРУ","РЕН ВАРЕ","РЕН ВАРОМ"}'),
('ringo-vinda','Ринго Винда','mid','{"Ринго Винда","Ринго Винды","Ринго Винде","Ринго Винду","Ринго Виндой","РИНГО ВИНДА","РИНГО ВИНДЫ","РИНГО ВИНДЕ","РИНГО ВИНДУ","РИНГО ВИНДОЙ"}'),
('rishi','Риши','outer','{"Риши","РИШИ"}'),
('roche-asteroids','Астероиды Рош','mid','{"Астероиды Рош","Астероиды Роша","Астероиды Рошу","Астероиды Роше","Астероиды Рошем","АСТЕРОИДЫ РОШ","АСТЕРОИДЫ РОША","АСТЕРОИДЫ РОШУ","АСТЕРОИДЫ РОШЕ","АСТЕРОИДЫ РОШЕМ","Рош","Роша","Рошу","Роше","Рошем","РОШ","РОША","РОШУ","РОШЕ","РОШЕМ"}'),
('rodia','Родия','outer','{"Родия","Родии","Родию","Родией","РОДИЯ","РОДИИ","РОДИЮ","РОДИЕЙ"}'),
('rothana','Ротана','outer','{"Ротана","Ротаны","Ротане","Ротану","Ротаной","РОТАНА","РОТАНЫ","РОТАНЕ","РОТАНУ","РОТАНОЙ"}'),
('ryloth','Рилот','outer','{"Рилот","Рилота","Рилоту","Рилоте","Рилотом","РИЛОТ","РИЛОТА","РИЛОТУ","РИЛОТЕ","РИЛОТОМ"}'),
('saleucami','Салукемай','outer','{"Салукемай","Салукемая","Салукемаю","Салукемае","Салукемаем","САЛУКЕМАЙ","САЛУКЕМАЯ","САЛУКЕМАЮ","САЛУКЕМАЕ","САЛУКЕМАЕМ","Салукамай","Салукамая","Салукамаю","Салукамае","Салукамаем","САЛУКАМАЙ","САЛУКАМАЯ","САЛУКАМАЮ","САЛУКАМАЕ","САЛУКАМАЕМ"}'),
('scarif','Скариф','outer','{"Скариф","Скарифа","Скарифу","Скарифе","Скарифом","СКАРИФ","СКАРИФА","СКАРИФУ","СКАРИФЕ","СКАРИФОМ"}'),
('serenno','Серенно','outer','{"Серенно","СЕРЕННО"}'),
('shola','Шола','outer','{"Шола","Шолы","Шоле","Шолу","Шолой","ШОЛА","ШОЛЫ","ШОЛЕ","ШОЛУ","ШОЛОЙ"}'),
('sluis-van','Слуис Ван','outer','{"Слуис Ван","Слуис Вана","Слуис Вану","Слуис Ване","Слуис Ваном","СЛУИС ВАН","СЛУИС ВАНА","СЛУИС ВАНУ","СЛУИС ВАНЕ","СЛУИС ВАНОМ","Слуис-Ван","Слуис-Вана","Слуис-Вану","Слуис-Ване","Слуис-Ваном","СЛУИС-ВАН","СЛУИС-ВАНА","СЛУИС-ВАНУ","СЛУИС-ВАНЕ","СЛУИС-ВАНОМ"}'),
('sullust','Салласт','outer','{"Салласт","Салласта","Салласту","Салласте","Салластом","САЛЛАСТ","САЛЛАСТА","САЛЛАСТУ","САЛЛАСТЕ","САЛЛАСТОМ"}'),
('taris','Тарис','outer','{"Тарис","Тариса","Тарису","Тарисе","Тарисом","ТАРИС","ТАРИСА","ТАРИСУ","ТАРИСЕ","ТАРИСОМ"}'),
('tatooine','Татуин','outer','{"Татуин","Татуина","Татуину","Татуине","Татуином","ТАТУИН","ТАТУИНА","ТАТУИНУ","ТАТУИНЕ","ТАТУИНОМ"}'),
('telos-iv','Телос IV','outer','{"Телос IV","ТЕЛОС IV","Телос 4","Телоса 4","Телосу 4","Телосе 4","Телосом 4","ТЕЛОС 4","ТЕЛОСА 4","ТЕЛОСУ 4","ТЕЛОСЕ 4","ТЕЛОСОМ 4","Телос","Телоса","Телосу","Телосе","Телосом","ТЕЛОС","ТЕЛОСА","ТЕЛОСУ","ТЕЛОСЕ","ТЕЛОСОМ"}'),
('teth','Тет','outer','{"Тет","Тета","Тету","Тете","Тетом","ТЕТ","ТЕТА","ТЕТУ","ТЕТЕ","ТЕТОМ"}'),
('the-maw','Скопление Утроба','outer','{"Скопление Утроба","Скопление Утробы","Скопление Утробе","Скопление Утробу","Скопление Утробой","СКОПЛЕНИЕ УТРОБА","СКОПЛЕНИЕ УТРОБЫ","СКОПЛЕНИЕ УТРОБЕ","СКОПЛЕНИЕ УТРОБУ","СКОПЛЕНИЕ УТРОБОЙ","Утроба","Утробы","Утробе","Утробу","Утробой","УТРОБА","УТРОБЫ","УТРОБЕ","УТРОБУ","УТРОБОЙ"}'),
('the-wheel','Станция Колесо','mid','{"Станция Колесо","СТАНЦИЯ КОЛЕСО"}'),
('thyferra','Тайферра','inner','{"Тайферра","Тайферры","Тайферре","Тайферру","Тайферрой","ТАЙФЕРРА","ТАЙФЕРРЫ","ТАЙФЕРРЕ","ТАЙФЕРРУ","ТАЙФЕРРОЙ"}'),
('tinnel','Тинель','colonies','{"Тинель","Тинеля","Тинелю","Тинеле","Тинелем","ТИНЕЛЬ","ТИНЕЛЯ","ТИНЕЛЮ","ТИНЕЛЕ","ТИНЕЛЕМ","Тинель IV","ТИНЕЛЬ IV","Тиннел","Тиннела","Тиннелу","Тиннеле","Тиннелом","ТИННЕЛ","ТИННЕЛА","ТИННЕЛУ","ТИННЕЛЕ","ТИННЕЛОМ","Тиннел IV","ТИННЕЛ IV"}'),
('tibrin','Тибрин','mid','{"Тибрин","Тибрина","Тибрину","Тибрине","Тибрином","ТИБРИН","ТИБРИНА","ТИБРИНУ","ТИБРИНЕ","ТИБРИНОМ"}'),
('trandosha','Трандоша','mid','{"Трандоша","Трандоши","Трандоше","Трандошу","Трандошей","ТРАНДОША","ТРАНДОШИ","ТРАНДОШЕ","ТРАНДОШУ","ТРАНДОШЕЙ"}'),
('ubrikkia','Убриккия','outer','{"Убриккия","Убриккии","Убриккию","Убриккией","УБРИККИЯ","УБРИККИИ","УБРИККИЮ","УБРИККИЕЙ"}'),
('umbara','Умбара','expansion','{"Умбара","Умбары","Умбаре","Умбару","Умбарой","УМБАРА","УМБАРЫ","УМБАРЕ","УМБАРУ","УМБАРОЙ"}'),
('utapau','Утапау','outer','{"Утапау","УТАПАУ"}'),
('vergesso-asteroids','Астероиды Вергессо','outer','{"Астероиды Вергессо","АСТЕРОИДЫ ВЕРГЕССО","Вергессо","ВЕРГЕССО"}'),
('vulpter','Вульптер','deep','{"Вульптер","Вульптера","Вульптеру","Вульптере","Вульптером","ВУЛЬПТЕР","ВУЛЬПТЕРА","ВУЛЬПТЕРУ","ВУЛЬПТЕРЕ","ВУЛЬПТЕРОМ"}'),
('wayland','Вэйланд','outer','{"Вэйланд","Вэйланда","Вэйланду","Вэйланде","Вэйландом","ВЭЙЛАНД","ВЭЙЛАНДА","ВЭЙЛАНДУ","ВЭЙЛАНДЕ","ВЭЙЛАНДОМ"}'),
('yag-dhul','Яг-Дхул','inner','{"Яг-Дхул","Яг-Дхула","Яг-Дхулу","Яг-Дхуле","Яг-Дхулом","ЯГ-ДХУЛ","ЯГ-ДХУЛА","ЯГ-ДХУЛУ","ЯГ-ДХУЛЕ","ЯГ-ДХУЛОМ","Ягдхул","Ягдхула","Ягдхулу","Ягдхуле","Ягдхулом","ЯГДХУЛ","ЯГДХУЛА","ЯГДХУЛУ","ЯГДХУЛЕ","ЯГДХУЛОМ"}'),
('yavin-4','Явин 4','outer','{"Явин 4","Явина 4","Явину 4","Явине 4","Явином 4","ЯВИН 4","ЯВИНА 4","ЯВИНУ 4","ЯВИНЕ 4","ЯВИНОМ 4","Явин-4","ЯВИН-4","Явин IV","ЯВИН IV"}'),
('ylesia','Илезия','outer','{"Илезия","Илезии","Илезию","Илезией","ИЛЕЗИЯ","ИЛЕЗИИ","ИЛЕЗИЮ","ИЛЕЗИЕЙ"}'),
('tython','Тайтон','deep','{"Тайтон","Тайтона","Тайтону","Тайтоне","Тайтоном","ТАЙТОН","ТАЙТОНА","ТАЙТОНУ","ТАЙТОНЕ","ТАЙТОНОМ"}'),
('prakith','Пракит','deep','{"Пракит","Пракита","Пракиту","Праките","Пракитом","ПРАКИТ","ПРАКИТА","ПРАКИТУ","ПРАКИТЕ","ПРАКИТОМ"}'),
('empress-teta','Импресс Тета','deep','{"Импресс Тета","Импресс Теты","Импресс Тете","Импресс Тету","Импресс Тетой","ИМПРЕСС ТЕТА","ИМПРЕСС ТЕТЫ","ИМПРЕСС ТЕТЕ","ИМПРЕСС ТЕТУ","ИМПРЕСС ТЕТОЙ"}'),
('brentaal','Брентаал','core','{"Брентаал","Брентаала","Брентаалу","Брентаале","Брентаалом","БРЕНТААЛ","БРЕНТААЛА","БРЕНТААЛУ","БРЕНТААЛЕ","БРЕНТААЛОМ"}'),
('caamas','Каамас','core','{"Каамас","Каамаса","Каамасу","Каамасе","Каамасом","КААМАС","КААМАСА","КААМАСУ","КААМАСЕ","КААМАСОМ"}'),
('balmorra','Балмора','colonies','{"Балмора","Балморы","Балморе","Балмору","Балморой","БАЛМОРА","БАЛМОРЫ","БАЛМОРЕ","БАЛМОРУ","БАЛМОРОЙ"}'),
('skako','Скако','core','{"Скако","СКАКО"}'),
('devaron','Деварон','colonies','{"Деварон","Деварона","Деварону","Девароне","Девароном","ДЕВАРОН","ДЕВАРОНА","ДЕВАРОНУ","ДЕВАРОНЕ","ДЕВАРОНОМ"}'),
('toydaria','Тойдария','mid','{"Тойдария","Тойдарии","Тойдарию","Тойдарией","ТОЙДАРИЯ","ТОЙДАРИИ","ТОЙДАРИЮ","ТОЙДАРИЕЙ"}'),
('concord-dawn','Конкорд Доун','outer','{"Конкорд Доун","Конкорд Доуна","Конкорд Доуну","Конкорд Доуне","Конкорд Доуном","КОНКОРД ДОУН","КОНКОРД ДОУНА","КОНКОРД ДОУНУ","КОНКОРД ДОУНЕ","КОНКОРД ДОУНОМ"}'),
('carlac','Карлак','outer','{"Карлак","Карлака","Карлаку","Карлаке","Карлаком","КАРЛАК","КАРЛАКА","КАРЛАКУ","КАРЛАКЕ","КАРЛАКОМ"}'),
('florrum','Флоррум','outer','{"Флоррум","Флоррума","Флорруму","Флорруме","Флоррумом","ФЛОРРУМ","ФЛОРРУМА","ФЛОРРУМУ","ФЛОРРУМЕ","ФЛОРРУМОМ"}'),
('lothal','Лотал','outer','{"Лотал","Лотала","Лоталу","Лотале","Лоталом","ЛОТАЛ","ЛОТАЛА","ЛОТАЛУ","ЛОТАЛЕ","ЛОТАЛОМ"}'),
('milliniar','Милиниар','outer','{"Милиниар","Милиниара","Милиниару","Милиниаре","Милиниаром","МИЛИНИАР","МИЛИНИАРА","МИЛИНИАРУ","МИЛИНИАРЕ","МИЛИНИАРОМ"}'),
('zygerria','Зайгеррия','outer','{"Зайгеррия","Зайгеррии","Зайгеррию","Зайгеррией","ЗАЙГЕРРИЯ","ЗАЙГЕРРИИ","ЗАЙГЕРРИЮ","ЗАЙГЕРРИЕЙ"}'),
('abafar','Абафар','outer','{"Абафар","Абафара","Абафару","Абафаре","Абафаром","АБАФАР","АБАФАРА","АБАФАРУ","АБАФАРЕ","АБАФАРОМ"}'),
('pantora','Пантора','outer','{"Пантора","Панторы","Панторе","Пантору","Панторой","ПАНТОРА","ПАНТОРЫ","ПАНТОРЕ","ПАНТОРУ","ПАНТОРОЙ"}'),
('lola-sayu','Лола Сайю','outer','{"Лола Сайю","ЛОЛА САЙЮ"}'),
('murkhana','Мурхана','outer','{"Мурхана","Мурханы","Мурхане","Мурхану","Мурханой","МУРХАНА","МУРХАНЫ","МУРХАНЕ","МУРХАНУ","МУРХАНОЙ","Муркхана","Муркханы","Муркхане","Муркхану","Муркханой","МУРКХАНА","МУРКХАНЫ","МУРКХАНЕ","МУРКХАНУ","МУРКХАНОЙ"}'),
('xilla','Ксилла','unknown','{"Ксилла","Ксиллы","Ксилле","Ксиллу","Ксиллой","КСИЛЛА","КСИЛЛЫ","КСИЛЛЕ","КСИЛЛУ","КСИЛЛОЙ"}'),
('ahch-to','Ак-То','unknown','{"Ак-То","АК-ТО","Ак То","АК ТО"}'),
('mortis','Мортис','unknown','{"Мортис","Мортиса","Мортису","Мортисе","Мортисом","МОРТИС","МОРТИСА","МОРТИСУ","МОРТИСЕ","МОРТИСОМ"}'),
('exegol','Экзегол','unknown','{"Экзегол","Экзегола","Экзеголу","Экзеголе","Экзеголом","ЭКЗЕГОЛ","ЭКЗЕГОЛА","ЭКЗЕГОЛУ","ЭКЗЕГОЛЕ","ЭКЗЕГОЛОМ"}');
-- CATALOG-END
-- Планета, которую раньше добавил ИИ по новостям, а теперь она есть на карте (то же название, например «Тинель»):
-- её новости, карты, флоты и сторона переходят к планете карты, лишняя запись удаляется. Повторный запуск ничего не меняет.
do $$
declare r record;
begin
  for r in select p.id as old_id, c.id as new_id from voc_private.galaxy_planets p
      join voc_private.galaxy_catalog c on p.id<>c.id
        and (lower(c.name)=lower(p.name) or exists(select 1 from unnest(c.forms) f where lower(f)=lower(p.name))) loop
    update voc_private.galaxy_news n set planet_id=r.new_id where n.planet_id=r.old_id
      and not exists(select 1 from voc_private.galaxy_news m where m.site=n.site and m.post_id=n.post_id and m.planet_id=r.new_id);
    delete from voc_private.galaxy_news where planet_id=r.old_id;
    update voc_private.galaxy_hidden h set planet_id=r.new_id where h.planet_id=r.old_id
      and not exists(select 1 from voc_private.galaxy_hidden m where m.site=h.site and m.post_id=h.post_id and m.planet_id=r.new_id);
    delete from voc_private.galaxy_hidden where planet_id=r.old_id;
    update voc_private.galaxy_maps set planet_id=r.new_id where planet_id=r.old_id;
    update voc_private.galaxy_fleets set planet_id=r.new_id where planet_id=r.old_id;
    update voc_private.galaxy_structures set planet_id=r.new_id where planet_id=r.old_id;
    update voc_private.galaxy_control set planet_id=r.new_id where planet_id=r.old_id
      and not exists(select 1 from voc_private.galaxy_control where planet_id=r.new_id);
    delete from voc_private.galaxy_control where planet_id=r.old_id;
    delete from voc_private.galaxy_planets where id=r.old_id;
  end loop;
end $$;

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
      'tag',left(voc_private.galaxy_plain(a->>'categoryLine'),200),
      'body',left(voc_private.galaxy_plain(v_par),8000),
      'text',left(concat_ws(' ',voc_private.galaxy_plain(a->>'categoryLine'),voc_private.galaxy_plain(a->>'title'),
        voc_private.galaxy_plain(a->>'lead'),voc_private.galaxy_plain(v_par)),8000));
  elsif p_site='cis' and to_regclass('public.voc_shadow_posts') is not null then
    select p.title,p.lead,p.body,p.image,p.created_at into r from public.voc_shadow_posts p
      where p.id=p_id and p.status='published' and p.created_at<=now();
    if r.title is null then return null; end if;
    return jsonb_build_object('title',left(voc_private.galaxy_plain(r.title),300),'lead',left(voc_private.galaxy_plain(r.lead),600),
      'image',voc_private.galaxy_image(r.image,c.site_url),'at',r.created_at,'tag','',
      'body',left(voc_private.galaxy_plain(r.body),8000),
      'text',left(concat_ws(' ',voc_private.galaxy_plain(r.title),voc_private.galaxy_plain(r.lead),voc_private.galaxy_plain(r.body)),8000));
  end if;
  return null;
end $$;

-- Какие планеты названы в тексте: сколько раз и где впервые. Длинные названия ищутся первыми и «вырезаются»,
-- чтобы «Импресс Тета» не дала ещё и «Тет».
create or replace function voc_private.galaxy_rank(p_text text) returns table(planet text,hits int,pos int)
language plpgsql stable security definer set search_path='' as $$
declare t text:=coalesce(p_text,''); r record; v_re text;
begin
  for r in select x.id,x.forms from (
      select c.id,c.forms,c.name from voc_private.galaxy_catalog c
      union all select p.id,p.forms||array[p.name],p.name from voc_private.galaxy_planets p) x
    order by char_length(x.name) desc, x.id loop
    v_re:=voc_private.galaxy_pattern(r.forms);
    continue when v_re is null;
    if t ~ v_re then
      planet:=r.id; hits:=regexp_count(t,v_re); pos:=coalesce(nullif(regexp_instr(coalesce(p_text,''),v_re),0),regexp_instr(t,v_re));
      return next;
      t:=regexp_replace(t,v_re,'\1 \3','g');
    end if;
  end loop;
end $$;
-- Планеты в тексте по порядку упоминания.
create or replace function voc_private.galaxy_match(p_text text) returns text[]
language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(planet order by pos,planet),'{}') from voc_private.galaxy_rank(p_text)
$$;
-- Поискать новые планеты в публикациях за 30 дней (версия 5: при установке и кнопкой владельца).
-- Берутся публикации без известной планеты в рубрике, где названо что-то похожее на незнакомый мир;
-- в каждой ИИ ищет только один раз. Возвращает, сколько поставлено в очередь.
create or replace function voc_private.galaxy_discover() returns int
language plpgsql security definer set search_path='' as $$
declare r record; v_src jsonb; n int:=0;
begin
  for r in select site,post_id from voc_private.galaxy_seen
    where posted_at>=now()-interval '30 days' and not asked_new and not (ai='queued' and force_new) loop
    v_src:=voc_private.galaxy_source(r.site,r.post_id);
    continue when v_src is null or cardinality(voc_private.galaxy_candidates(v_src))=0;
    update voc_private.galaxy_seen set ai='queued',force_new=true,attempts=0,not_before=now(),locked_until=null,error=''
    where site=r.site and post_id=r.post_id;
    n:=n+1;
  end loop;
  return n;
end $$;

-- Похоже ли, что новость называет мир, которого нет на карте (версия 5)? Ищутся названия с заглавной буквы
-- после «на / с / у / к / над / из / в системе / планета …» и части рубрики после «|» («ВОЙНА | ФОРУЛОН»).
-- Знакомые планеты и общие слова отбрасываются. Это только сито, чтобы не тратить ИИ зря: решает ИИ, проверяет база.
create or replace function voc_private.galaxy_candidates(p_src jsonb) returns text[]
language plpgsql stable security definer set search_path='' as $$
declare v text[]:='{}'; m text[]; w text; t text;
  stems constant text[]:=array['республик','конфедерац','кнс','сенат','галакт','джеда','орден','флот','арми','голонет','холонет',
    'канцлер','совет','клон','дроид','сепарат','импер','ядр','кольц','торгов','банк','корпорац','союз','альянс','штаб','храм',
    'генерал','адмирал','магистр','мастер','капитан','коммандер','граф','лорд','сенатор','посол','президент','королев','король',
    'министр','фронт','регион','сектор','систем','планет','столиц','войн','новост','голос','вестник','редакц','общест',
    'полит','экономик','культур','спорт','происшеств','срочн','главн','официальн','заявлен','перехват',
    'внешн','внутрен','средн','глубок','центральн','неизведан','колони','экспанси','гуманитар','протест','армейск','восстан'];
begin
  if p_src is null then return v; end if;
  -- Части рубрики после «|».
  for w in select btrim(x) from unnest((string_to_array(coalesce(p_src->>'tag',''),'|'))[2:]) x loop
    if w ~ '^[А-ЯЁA-Z][А-ЯЁA-Z0-9 -]{2,30}$' then v:=v||initcap(lower(w)); end if;
  end loop;
  t:=concat_ws(' ',p_src->>'title',p_src->>'lead',p_src->>'body');
  for m in select regexp_matches(t,
      '(^|[^А-Яа-яЁё])([Нн]а|[Сс]о?|[Уу]|[Кк]о?|[Нн]ад|[Пп]од|[Ии]з|[Оо]коло|[Вв]озле|[Бб]лиз|[Оо]рбит[аеуы]|[Вв] систем[еу]|[Сс]истем[аеуы]|[Пп]ланет[аеуы]|[Лл]ун[аеуы])\s+([А-ЯЁ][а-яё]{2,}(-[А-ЯЁ0-9][а-яё0-9]*)?)','g') loop
    v:=v||m[3];
  end loop;
  -- Версия 11 (обновление 113): «Флот атаковал Миро», «Жители Миро», «Миро атакован» — мир назван и без предлога.
  for m in select regexp_matches(t,
      '(^|[^А-Яа-яЁё])([Жж]ител[иьейям]*|[Нн]аселени[еяю]|[Пп]равительств[оау]|[Гг]убернатор[ау]?|[Сс]толиц[аеуы]|[Нн]еб[оау]|[Бб]о[иёяю]|[Бб]ой|[Оо]борон[аеуы]|[Оо]сад[аеуы]|[Бб]локад[аеуы]|[Шш]турм[ау]?|[Зз]ахват[ау]?|[Оо]свобождени[еяю]|[Пп]адени[еяю]|[Вв]торжени[еяю]|[Аа]так[аеуи]|[Аа]таковал[аио]?|[Зз]ахватил[аио]?|[Оо]садил[аио]?|[Оо]свободил[аио]?|[Бб]локировал[аио]?|[Пп]окинул[аио]?|[Пп]осетил[аио]?)\s+([А-ЯЁ][а-яё]{2,}(-[А-ЯЁ0-9][а-яё0-9]*)?)','g') loop
    v:=v||m[3];
  end loop;
  for m in select regexp_matches(coalesce(p_src->>'title',''),
      '^\s*([А-ЯЁ][а-яё]{2,}(-[А-ЯЁ0-9][а-яё0-9]*)?)\s+(атакован|захвачен|осажд[её]н|освобожд[её]н|блокирован|окруж[её]н|пал|пала|пало|в огне|под ударом|в осаде|в блокаде)','g') loop
    v:=v||m[1];
  end loop;
  return coalesce((select array_agg(distinct c) from unnest(v) c
    where char_length(c)>=3
      and not exists(select 1 from unnest(stems) st, regexp_split_to_table(lower(c),'[ -]') wd where wd like st||'%')
      and cardinality(voc_private.galaxy_match(c))=0 and cardinality(voc_private.galaxy_match(upper(c)))=0),'{}');
end $$;

-- Рит (Риит) — город на Рилоте, а не планета. Требуем контекст города или боя за него,
-- чтобы не путать с именем Рита или другими похожими словами.
create or replace function voc_private.galaxy_city(p_src jsonb) returns text
language sql immutable set search_path='' as $$
  select case when concat_ws(' ',p_src->>'title',p_src->>'lead',p_src->>'body') ~
    '(^|[^А-Яа-яЁё])([Гг]ород[аеуы]?|[Зз]а|[Вв]|[Нн]а|[Уу])\s+[«"“]?([Рр]иит|[Рр]ит)([аеуоы]?м?)?($|[^А-Яа-яЁё])'
    then 'ryloth' else '' end
$$;

-- Ответу ИИ нельзя доверять без подтверждения: название мира в самой новости или конкретный известный город.
-- Рубрика отдельно не служит доказательством: она может остаться от старой новости.
create or replace function voc_private.galaxy_evidence(p_src jsonb,p_planet text) returns boolean
language sql stable security definer set search_path='' as $$
  select p_src is not null and not exists(select 1 from voc_private.galaxy_planets p where p.id=p_planet and lower(p.name) in ('рит','риит'))
    and (coalesce(p_planet=any(voc_private.galaxy_match(concat_ws(' ',p_src->>'title',p_src->>'lead',p_src->>'body'))),false)
    or (p_planet='ryloth' and voc_private.galaxy_city(p_src)='ryloth')
    or (p_planet='coruscant' and concat_ws(' ',p_src->>'title',p_src->>'lead',p_src->>'body') ~ '(^|[^А-Яа-яЁё])([Сс]енат[аеуыо]*|[Хх]рам джедаев)($|[^А-Яа-яЁё])'))
$$;

-- Куда поставить новость: проверенный город и название в заголовке → рубрика → лид → текст.
create or replace function voc_private.galaxy_pick(p_src jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v text[]; t text[];
begin
  if p_src is null then return jsonb_build_object('ids','[]'::jsonb,'method',''); end if;
  v:=voc_private.galaxy_match(p_src->>'tag');
  t:=voc_private.galaxy_match(p_src->>'title');
  -- Город в заголовке/тексте указывает на свою планету, а не на старую рубрику.
  if voc_private.galaxy_city(p_src)='ryloth' and (cardinality(t)=0
      or voc_private.galaxy_city(jsonb_build_object('title',p_src->>'title'))='ryloth') then
    return jsonb_build_object('ids',jsonb_build_array('ryloth'),'method','name');
  end if;
  -- У Корусанта в рубрике есть отдельное правило: даже если он тоже назван в заголовке,
  -- другой мир (например «с Форулона на Корусант») важнее служебной метки.
  if v='{coruscant}'::text[] and cardinality(array_remove(t,'coruscant'))>0 then
    return jsonb_build_object('ids',to_jsonb((array_remove(t,'coruscant'))[1:2]),'method','name');
  end if;
  -- Названная в заголовке другая планета важнее потенциально устаревшей рубрики (не только КОРУСАНТ).
  if cardinality(t)>0 and cardinality(v)>0 and not (t && v) then
    return jsonb_build_object('ids',to_jsonb(t[1:2]),'method','name');
  end if;
  if cardinality(v)>0 then return jsonb_build_object('ids',to_jsonb(v[1:3]),'method','tag'); end if;
  v:=t;
  if cardinality(v)>0 then return jsonb_build_object('ids',to_jsonb(v[1:2]),'method','name'); end if;
  v:=voc_private.galaxy_match(p_src->>'lead');
  if cardinality(v)>0 then return jsonb_build_object('ids',to_jsonb(v[1:2]),'method','name'); end if;
  select array_agg(planet) into v from (select planet from voc_private.galaxy_rank(p_src->>'body') order by hits desc,pos,planet limit 1) t;
  if cardinality(v)>0 then return jsonb_build_object('ids',to_jsonb(v),'method','name'); end if;
  return jsonb_build_object('ids','[]'::jsonb,'method','');
end $$;

create or replace function voc_private.galaxy_link(p_site text,p_id text,p_src jsonb,p_planet text,p_method text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_src is null or p_planet is null or p_planet='' then return false; end if;
  if p_method='ai' and not voc_private.galaxy_evidence(p_src,p_planet) then return false; end if;
  if exists(select 1 from voc_private.galaxy_hidden h where h.site=p_site and h.post_id=p_id and h.planet_id=p_planet) then return false; end if;
  if not exists(select 1 from voc_private.galaxy_catalog where id=p_planet) and not exists(select 1 from voc_private.galaxy_planets where id=p_planet) then return false; end if;
  insert into voc_private.galaxy_news(site,post_id,planet_id,title,lead,image,posted_at,method)
  values(p_site,p_id,p_planet,coalesce(p_src->>'title',''),coalesce(p_src->>'lead',''),coalesce(p_src->>'image',''),
    coalesce((p_src->>'at')::timestamptz,now()),p_method)
  on conflict (site,post_id,planet_id) do nothing;
  return found;
end $$;

-- Ботам Discord: ссылка «на карте» для новости — планета новости или просто карта; {"off":true} — карта закрыта.
create or replace function voc_private.galaxy_map_link(p_site text,p_post text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c voc_private.galaxy_config; v_page text; r record;
begin
  select * into c from voc_private.galaxy_config where id=1;
  if c.id is null then return null; end if;
  if not c.open then return jsonb_build_object('off',true); end if;
  v_page:=c.site_url||case when p_site='cis' then 'map-cis.html' else 'map.html' end;
  select g.planet_id,coalesce(k.name,q.name) as name into r from voc_private.galaxy_news g
    left join voc_private.galaxy_catalog k on k.id=g.planet_id
    left join voc_private.galaxy_planets q on q.id=g.planet_id
  where g.site=p_site and g.post_id=p_post and coalesce(k.name,q.name) is not null
  order by case g.method when 'tag' then 0 when 'name' then 1 else 2 end,g.created_at,g.planet_id limit 1;
  if r.planet_id is null then return jsonb_build_object('url',v_page); end if;
  return jsonb_build_object('url',v_page||'#'||r.planet_id,'planet',r.planet_id,'name',r.name);
end $$;
-- Планета новости поменялась — попросить бота Discord обновить уже отправленное сообщение (кнопка «на карте»).
-- Таблицы ботов могут быть не установлены — тогда ничего не происходит. Бот никогда не мешает карте.
create or replace function voc_private.galaxy_poke(p_site text,p_post text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_site='voc' and to_regclass('voc_private.news_bot_queue') is not null and to_regclass('voc_private.news_bot_messages') is not null then
    execute 'insert into voc_private.news_bot_queue as q(article_id,action,not_before,queued_at)
      select $1,''upsert'',now(),now() where exists(select 1 from voc_private.news_bot_messages m where m.article_id=$1 and m.message_id is not null)
      on conflict (article_id) do update set version=q.version+1,not_before=least(q.not_before,now()),attempts=0 where q.action=''upsert''' using p_post;
  elsif p_site='cis' and to_regclass('voc_private.shadow_bot_queue') is not null and to_regclass('voc_private.shadow_bot_messages') is not null then
    execute 'insert into voc_private.shadow_bot_queue as q(post_id,action,not_before,queued_at)
      select $1,''upsert'',now(),now() where exists(select 1 from voc_private.shadow_bot_messages m where m.post_id=$1 and m.message_id is not null)
      on conflict (post_id) do update set version=q.version+1,not_before=least(q.not_before,now()),attempts=0 where q.action=''upsert''' using p_post;
  end if;
exception when others then raise warning 'galaxy poke: %',sqlerrm;
end $$;
create or replace function voc_private.galaxy_planets_of(p_site text,p_post text) returns text
language sql stable security definer set search_path='' as $$
  select coalesce(string_agg(planet_id,',' order by planet_id),'') from voc_private.galaxy_news where site=p_site and post_id=p_post
$$;

-- Версия 8: похожа ли новость на военную сводку (захват, освобождение, флот…). Только такие новости читает ИИ —
-- квота не тратится на светскую хронику. Заглавные буквы переводятся вручную: так работает при любой локали базы.
create or replace function voc_private.galaxy_warlike(p_src jsonb) returns boolean
language sql immutable set search_path='' as $$
  select translate(coalesce(concat_ws(' ',p_src->>'title',p_src->>'lead',p_src->>'body'),''),
    'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя')
    ~ '(захват|освобо|оккупа|штурм|битв|сражени|(^|[^а-яёa-z])(бой|бои|боя|бою|бо[её]в)|вторжени|высади|высадк|блокад|осад|капитул|отбит|отбил|пала |пало |пали |падени|сдал|сдач|присоедин|переш[её]л|перешл|нейтралитет|хатт|пират|флот|эскадр|армад|отступ|разгром|уничтож|побед|контрол|занял|заняли|занят|отвёл|отвели|вывел|вывели|оборон|прорыв|гарнизон|мятеж|восстани|переворот)'
$$;

-- Разложить одну новость по планетам (заново). Связи от ИИ остаются, только если база ничего не нашла
-- (кроме связи с новой планетой, которую ИИ добавил по этой же новости).
create or replace function voc_private.galaxy_place(p_site text,p_id text,p_src jsonb,p_at timestamptz,p_sig text) returns int
language plpgsql security definer set search_path='' as $$
declare v_pick jsonb; v_id text; n int:=0; v_old text; v_ai text; v_enabled boolean; v_new timestamptz; v_before text; v_old_sig text;
begin
  select ai_enabled,new_from into v_enabled,v_new from voc_private.galaxy_config where id=1;
  select ai,sig into v_old,v_old_sig from voc_private.galaxy_seen where site=p_site and post_id=p_id;
  v_before:=voc_private.galaxy_planets_of(p_site,p_id);
  delete from voc_private.galaxy_news where site=p_site and post_id=p_id and method in ('tag','name');
  v_pick:=voc_private.galaxy_pick(p_src);
  for v_id in select jsonb_array_elements_text(v_pick->'ids') loop
    if voc_private.galaxy_link(p_site,p_id,p_src,v_id,v_pick->>'method') then n:=n+1; end if;
  end loop;
  if n>0 then
    delete from voc_private.galaxy_news g where g.site=p_site and g.post_id=p_id and g.method='ai'
      and not exists(select 1 from voc_private.galaxy_planets q where q.id=g.planet_id and q.site=p_site and q.post_id=p_id);
  end if;
  -- Обновление 115: каждая новая или изменённая публикация проверяется на все новые миры,
  -- даже если рубрика или другая известная планета уже определена. Очередь сохраняется при выключенном ИИ.
  v_ai:=case when v_old in ('done','failed','queued') and v_old_sig is not distinct from coalesce(p_sig,'') then v_old
    else 'queued' end;
  -- Версия 8: военные новости за 30 дней — в очередь проверки «кто захватил / освободил».
  insert into voc_private.galaxy_seen(site,post_id,posted_at,ai,sig,force_new,war) values(p_site,p_id,p_at,v_ai,coalesce(p_sig,''),true,
    case when v_enabled and p_at>=now()-interval '30 days' and voc_private.galaxy_warlike(p_src) then 'queued' else 'skip' end)
  on conflict (site,post_id) do update set posted_at=excluded.posted_at,sig=excluded.sig,
    ai=excluded.ai,
    pending_planets=case when voc_private.galaxy_seen.sig is distinct from excluded.sig then '[]'::jsonb else voc_private.galaxy_seen.pending_planets end,
    force_new=case when voc_private.galaxy_seen.sig is distinct from excluded.sig then true else voc_private.galaxy_seen.force_new end,
    attempts=case when voc_private.galaxy_seen.sig is distinct from excluded.sig then 0 else voc_private.galaxy_seen.attempts end,
    locked_until=case when voc_private.galaxy_seen.sig is distinct from excluded.sig then null else voc_private.galaxy_seen.locked_until end,
    war=case when voc_private.galaxy_seen.war='skip' and excluded.war='queued' then 'queued' else voc_private.galaxy_seen.war end,
    not_before=case when excluded.ai='queued' and (voc_private.galaxy_seen.ai<>'queued' or voc_private.galaxy_seen.sig is distinct from excluded.sig) then now() else voc_private.galaxy_seen.not_before end;
  if v_before is distinct from voc_private.galaxy_planets_of(p_site,p_id) then perform voc_private.galaxy_poke(p_site,p_id); end if;
  return n;
end $$;

-- Просмотр доступных опубликованных новостей обоих сайтов: новые и изменённые раскладываются по планетам.
create or replace function voc_private.galaxy_scan() returns int
language plpgsql security definer set search_path='' as $$
declare c voc_private.galaxy_config; v_arts jsonb; v_rev bigint; r record; v_src jsonb; v_at timestamptz; n int:=0; v_sig text;
begin
  select * into c from voc_private.galaxy_config where id=1 for update;
  if c.id is null then return 0; end if;
  -- «Голос Корусанта»: только если состояние сайта менялось с прошлого раза.
  if c.site_voc then
    select state_revision,state->'articles' into v_rev,v_arts from public.voc_room where id=1;
    if v_rev is distinct from c.voc_revision and jsonb_typeof(v_arts)='object' then
      for r in select e.key,e.value,s.sig from jsonb_each(v_arts) e
          left join voc_private.galaxy_seen s on s.site='voc' and s.post_id=e.key
        where jsonb_typeof(e.value)='object' loop
        v_at:=voc_private.galaxy_time(r.value);
        v_src:=voc_private.galaxy_source('voc',r.key);
        continue when v_src is null;
        v_sig:=md5(concat_ws('|',v_src->>'tag',v_src->>'title',v_src->>'lead',v_src->>'body'));
        continue when r.sig is not distinct from v_sig;
        perform voc_private.galaxy_place('voc',r.key,v_src,v_at,v_sig);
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
  -- «Вестник Независимых Систем»: отпечаток — номер правки публикации.
  if c.site_cis and to_regclass('public.voc_shadow_posts') is not null then
    for r in select p.id,p.created_at,p.revision from public.voc_shadow_posts p
      where p.status='published' and p.created_at<=now()
        and not exists(select 1 from voc_private.galaxy_seen s where s.site='cis' and s.post_id=p.id and s.sig='r'||p.revision) loop
      v_src:=voc_private.galaxy_source('cis',r.id);
      continue when v_src is null;
      perform voc_private.galaxy_place('cis',r.id,v_src,r.created_at,'r'||r.revision);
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
-- Не создавать отдельный мир из известной столицы. Совпадение столицы само по
-- себе не доказывает, что одноимённой планеты не существует: уже известные
-- планеты этим правилом не запрещаем (кроме подтверждённой Рессул-Новы).
create or replace function voc_private.galaxy_block_city(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
  /* GALAXY_BLOCK_CITY_HELPER_V1 */
  select case
    when regexp_replace(lower(coalesce(p_name,'')),'[^а-яёa-z0-9]','','g')='рессулнова' then true
    when voc_private.galaxy_find(p_name) is not null then false
    else exists(select 1 from voc_private.galaxy_planets p
      where btrim(p.capital)<>'' and regexp_replace(lower(p.capital),'[^а-яёa-z0-9]','','g') =
        regexp_replace(lower(coalesce(p_name,'')),'[^а-яёa-z0-9]','','g'))
      or exists(select 1 from voc_private.galaxy_profiles p
      where btrim(p.capital)<>'' and regexp_replace(lower(p.capital),'[^а-яёa-z0-9]','','g') =
        regexp_replace(lower(coalesce(p_name,'')),'[^а-яёa-z0-9]','','g'))
  end
$$;
revoke all on function voc_private.galaxy_block_city(text) from public,anon,authenticated;

create or replace function voc_private.galaxy_region_of(p_id text) returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select region from voc_private.galaxy_catalog where id=p_id),(select region from voc_private.galaxy_planets where id=p_id),'')
$$;

create or replace function public.voc_galaxy(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c voc_private.galaxy_config; v_uid uuid:=auth.uid(); v_owner uuid; v_is_owner boolean; v_list jsonb; v_known jsonb;
  r record; x jsonb; v_src jsonb; v_maps jsonb; v_id text; v_name text; v_near text; v_region text; v_type text; v_forms text[]; n int;
  v_today int; v_site text; v_post text; v_fresh boolean; v_new_id text; v_deferred boolean:=false; v_pending jsonb:='[]'::jsonb;
  v_ed_rep boolean:=false; v_ed_cis boolean:=false; v_side text; v_fleets jsonb; v_ctl jsonb; v_ships jsonb; v_pat text;
  v_war jsonb; v_why jsonb; v_title text; v_given boolean;
  -- Общие слова и названия областей — не планеты.
  v_stop constant text[]:=array['республика','галактическая республика','конфедерация','кнс','галактика','сенат','ядро','кольцо',
    'внешнее кольцо','среднее кольцо','внутреннее кольцо','глубокое ядро','центральные миры','колонии','неизведанные регионы',
    'регион экспансии','фронт','орден','орден джедаев','империя','флот','армия','голонет','холонет','столица','система','планета','рит','риит'];
  types constant text[]:=array['urban','desert','ocean','volcano','ice','forest','gas','crystal','dark','swamp','rocky'];
  regions constant text[]:=array['deep','core','colonies','inner','expansion','mid','outer','unknown'];
begin
  select * into c from voc_private.galaxy_config where id=1;
  if c.id is null then raise exception 'GALAXY_NOT_INSTALLED'; end if;
  p_data:=coalesce(p_data,'{}');

  -- Служебные действия Edge Function galaxy-ai: только по закрытому токену.
  if p_action in ('claim','done','note','war') then
    if length(coalesce(p_data->>'token',''))<32 or p_data->>'token' is distinct from c.token then raise exception 'GALAXY_FORBIDDEN'; end if;
    if p_action='note' then
      update voc_private.galaxy_config set last_error=left(coalesce(p_data->>'error',''),500),last_run=now() where id=1;
      return jsonb_build_object('ok',true);
    end if;
    if p_action='claim' then
      update voc_private.galaxy_config set last_run=now() where id=1;
      if not c.ai_enabled then return jsonb_build_object('jobs','[]'::jsonb,'war','[]'::jsonb,'known','[]'::jsonb); end if;
      select count(*) into v_today from voc_private.galaxy_seen where done_at>=date_trunc('day',now()) and (ai in ('done','failed') or (ai='queued' and jsonb_array_length(pending_planets)>0));
      v_list:='[]';
      for r in select s.site,s.post_id,s.posted_at,s.force_new,s.hint,s.pending_planets from voc_private.galaxy_seen s
        where s.ai='queued' and s.not_before<=now() and (s.locked_until is null or s.locked_until<now())
          and ((s.site='voc' and c.site_voc) or (s.site='cis' and c.site_cis))
        order by (s.hint<>'') desc,s.posted_at desc limit greatest(least(3,c.daily_limit-v_today),0) for update skip locked loop
        v_src:=voc_private.galaxy_source(r.site,r.post_id);
        if v_src is null then
          update voc_private.galaxy_seen set ai='skip',locked_until=null where site=r.site and post_id=r.post_id;
          continue;
        end if;
        update voc_private.galaxy_seen set locked_until=now()+interval '3 minutes',attempts=attempts+1 where site=r.site and post_id=r.post_id;
        -- Для каждой публикации ИИ может предложить новые миры.
        v_list:=v_list||jsonb_build_object('site',r.site,'postId',r.post_id,'title',v_src->>'title','lead',v_src->>'lead','text',v_src->>'text',
          'tag',coalesce(v_src->>'tag',''),'hint',coalesce(r.hint,''),'pending',r.pending_planets,
          'mode','new');
      end loop;
      -- Версия 8: военные сводки — свежие первыми (своя суточная квота, тот же предел daily_limit).
      select count(*) into n from voc_private.galaxy_seen where war_at>=date_trunc('day',now()) and war in ('done','failed');
      v_war:='[]';
      for r in select s.site,s.post_id,s.posted_at from voc_private.galaxy_seen s
        where s.war='queued' and s.war_after<=now() and (s.war_lock is null or s.war_lock<now())
          and ((s.site='voc' and c.site_voc) or (s.site='cis' and c.site_cis))
        order by s.posted_at desc limit greatest(least(2,c.daily_limit-n),0) for update skip locked loop
        v_src:=voc_private.galaxy_source(r.site,r.post_id);
        if v_src is null then
          update voc_private.galaxy_seen set war='skip',war_lock=null where site=r.site and post_id=r.post_id;
          continue;
        end if;
        update voc_private.galaxy_seen set war_lock=now()+interval '3 minutes',war_tries=war_tries+1 where site=r.site and post_id=r.post_id;
        v_war:=v_war||jsonb_build_object('site',r.site,'postId',r.post_id,'title',v_src->>'title','lead',v_src->>'lead','text',v_src->>'body',
          'at',(extract(epoch from r.posted_at)*1000)::bigint);
      end loop;
      select coalesce(jsonb_agg(jsonb_build_object('name',k.name,'forms',to_jsonb(k.forms)) order by k.name),'[]') into v_known from (
        select name,forms from voc_private.galaxy_catalog union all select name,forms from voc_private.galaxy_planets) k;
      return jsonb_build_object('jobs',v_list,'war',v_war,'known',v_known);
    end if;
    -- Версия 8: ответ ИИ о захватах и флотах. Планета — только знакомая карте; старая новость не перебивает более новую,
    -- ручную правку редакции перебивает только новость, вышедшая после неё. Каждое изменение — в журнал с заголовком новости.
    if p_action='war' then
      v_site:=p_data->>'site'; v_post:=p_data->>'postId';
      select * into r from voc_private.galaxy_seen where site=v_site and post_id=v_post;
      if r.site is null then return jsonb_build_object('ok',false); end if;
      if p_data->>'result'='ok' then
        v_src:=voc_private.galaxy_source(v_site,v_post);
        v_title:=left(coalesce(v_src->>'title',''),300);
        n:=0;
        for x in select * from jsonb_array_elements(case when jsonb_typeof(p_data->'control')='array' then p_data->'control' else '[]' end) limit 4 loop
          continue when jsonb_typeof(x)<>'object' or coalesce(x->>'side','') not in ('rep','cis','neutral','hutt','contested');
          v_id:=voc_private.galaxy_find(left(coalesce(x->>'planet',''),40));
          continue when v_id is null;
          perform pg_advisory_xact_lock(hashtext('voc-galaxy-control'),hashtext(v_id));
          select k.side into v_side from voc_private.galaxy_control k where k.planet_id=v_id;
          continue when exists(select 1 from voc_private.galaxy_control k where k.planet_id=v_id
            and (k.source='manual' and k.updated_at>r.posted_at or k.source='news' and k.news_at>r.posted_at));
          -- A later confirmation of the same status must advance its timestamp too:
          -- otherwise an older report processed out of order can undo it.
          if v_side is not distinct from x->>'side' then
            update voc_private.galaxy_control set source='news',news_at=r.posted_at,why=v_title,updated_at=now() where planet_id=v_id;
            continue;
          end if;
          insert into voc_private.galaxy_control(planet_id,side,source,news_at,why,updated_at) values(v_id,x->>'side','news',r.posted_at,v_title,now())
          on conflict (planet_id) do update set side=excluded.side,source='news',news_at=excluded.news_at,why=excluded.why,updated_at=now();
          insert into voc_private.galaxy_log(site,post_id,title,result,detail)
          values(v_site,v_post,v_title,'control',coalesce((select name from voc_private.galaxy_catalog where id=v_id),(select name from voc_private.galaxy_planets where id=v_id),v_id)
            ||': '||case v_side when 'rep' then 'Республика' when 'cis' then 'КНС' when 'neutral' then 'нейтралы' when 'hutt' then 'хатты и пираты' when 'contested' then 'спорная территория' else 'нет данных' end
            ||' → '||case x->>'side' when 'rep' then 'Республика' when 'cis' then 'КНС' when 'neutral' then 'нейтралы' when 'contested' then 'спорная территория' else 'хатты и пираты' end);
          n:=n+1;
        end loop;
        for x in select * from jsonb_array_elements(case when jsonb_typeof(p_data->'fleets')='array' then p_data->'fleets' else '[]' end) limit 4 loop
          continue when jsonb_typeof(x)<>'object' or coalesce(x->>'side','') not in ('rep','cis') or coalesce(x->>'action','') not in ('arrive','leave');
          v_id:=voc_private.galaxy_find(left(coalesce(x->>'planet',''),40));
          continue when v_id is null;
          v_name:=coalesce((select name from voc_private.galaxy_catalog where id=v_id),(select name from voc_private.galaxy_planets where id=v_id),v_id);
          if x->>'action'='leave' then
            -- Флот ушёл или разбит: убираются флоты этой стороны по канону и по новостям (флоты редакции не трогаются).
            delete from voc_private.galaxy_fleets f where f.planet_id=v_id and f.side=x->>'side' and f.source<>'manual'
              and coalesce(f.news_at,'-infinity'::timestamptz)<=r.posted_at;
            if found then
              insert into voc_private.galaxy_log(site,post_id,title,result,detail)
              values(v_site,v_post,v_title,'fleet','Флот '||case when x->>'side'='rep' then 'Республики' else 'КНС' end||' ушёл: '||v_name);
              n:=n+1;
            end if;
            continue;
          end if;
          continue when exists(select 1 from voc_private.galaxy_fleets f where f.planet_id=v_id and f.side=x->>'side'
            and (f.source='manual' or coalesce(f.news_at,'-infinity'::timestamptz)>r.posted_at));
          select coalesce(jsonb_agg(jsonb_build_array(k,least(q,999)) order by o),'[]') into v_ships from (
            select o,case when jsonb_typeof(e)='array' then e->>0 end k,
              case when jsonb_typeof(e)='array' and coalesce(e->>1,'') ~ '^[0-9]{1,4}$' then (e->>1)::int else 0 end q
            from jsonb_array_elements(case when jsonb_typeof(x->'ships')='array' then x->'ships' else '[]' end) with ordinality t(e,o) limit 16) z
            where coalesce(k,'') ~ '^[a-z0-9-]{1,30}$' and q>0;
          v_given:=jsonb_array_length(v_ships)>0;
          if not v_given then v_ships:=case when x->>'side'='rep' then '[["venator",1]]' else '[["munificent",1]]' end::jsonb; end if;
          update voc_private.galaxy_fleets set source='news',news_at=r.posted_at,note=left(v_title,300),updated_at=now(),
            ships=case when v_given then v_ships else ships end,
            name=coalesce(nullif(left(voc_private.galaxy_plain(x->>'name'),60),''),name)
          where id=(select f.id from voc_private.galaxy_fleets f where f.planet_id=v_id and f.side=x->>'side' order by f.id limit 1);
          if not found then
            continue when (select count(*) from voc_private.galaxy_fleets where planet_id=v_id)>=8;
            insert into voc_private.galaxy_fleets(planet_id,side,name,ships,note,visible,source,news_at)
            values(v_id,x->>'side',coalesce(nullif(left(voc_private.galaxy_plain(x->>'name'),60),''),
              case when x->>'side'='rep' then 'Флот Республики' else 'Флот КНС' end),v_ships,left(v_title,300),'all','news',r.posted_at);
          end if;
          insert into voc_private.galaxy_log(site,post_id,title,result,detail)
          values(v_site,v_post,v_title,'fleet','Флот '||case when x->>'side'='rep' then 'Республики' else 'КНС' end||' у планеты '||v_name);
          n:=n+1;
        end loop;
        update voc_private.galaxy_seen set war='done',war_at=now(),war_lock=null where site=v_site and post_id=v_post;
        update voc_private.galaxy_config set last_error='',last_run=now() where id=1;
      elsif p_data->>'result'='retry' and (r.war_tries<4 or p_data->>'reason'='Квота ИИ на сегодня исчерпана или слишком много запросов') then /* GALAXY_PROVIDER_RETRY_WAR */
        update voc_private.galaxy_seen set war='queued',war_lock=null,
          war_after=now()+case when p_data->>'reason'='Квота ИИ на сегодня исчерпана или слишком много запросов' then interval '30 seconds' else make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400)) end
        where site=v_site and post_id=v_post;
        update voc_private.galaxy_config set last_error=left(coalesce(p_data->>'reason',''),500) where id=1;
        return jsonb_build_object('ok',true,'changes',0);
      else
        update voc_private.galaxy_seen set war='failed',war_at=now(),war_lock=null where site=v_site and post_id=v_post;
        update voc_private.galaxy_config set last_error=left(coalesce(p_data->>'reason',''),500) where id=1;
        return jsonb_build_object('ok',true,'changes',0);
      end if;
      delete from voc_private.galaxy_log where id<(select max(id)-300 from voc_private.galaxy_log);
      return jsonb_build_object('ok',true,'changes',n);
    end if;
    -- done
    v_site:=p_data->>'site'; v_post:=p_data->>'postId';
    select * into r from voc_private.galaxy_seen where site=v_site and post_id=v_post;
    if r.site is null then return jsonb_build_object('ok',false); end if;
    if p_data->>'result'='ok' then
      v_src:=voc_private.galaxy_source(v_site,v_post);
      n:=0; v_new_id:=null;
      v_fresh:=v_src is not null;
      -- Сериализуем создание: параллельные задания не должны обойти суточный лимит.
      select * into c from voc_private.galaxy_config where id=1 for update;
      -- Новые планеты: проверяем названия по исходному тексту, включая архивные публикации.
      if v_fresh then
        for x in select * from jsonb_array_elements(case when jsonb_typeof(p_data->'planets')='array' then p_data->'planets' else '[]' end) limit 12 loop
          continue when jsonb_typeof(x)<>'object';
          v_name:=left(btrim(regexp_replace(replace(replace(coalesce(x->>'name',''),'«',''),'»',''),'\s+',' ','g')),40);
          continue when v_name !~ '^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z0-9 -]{1,39}$' or lower(v_name)=any(v_stop);
          select coalesce(array_agg(distinct f),'{}') into v_forms from (
            (select f from jsonb_array_elements_text(case when jsonb_typeof(x->'forms')='array' then x->'forms' else '[]' end) f
              where f ~ '^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$' limit 24)
            union select v_name union select upper(v_name)) t;
          continue when voc_private.galaxy_block_city(v_name); /* GALAXY_BLOCK_CITY_V1 */
          continue when voc_private.galaxy_pattern(v_forms) is null
            or not (concat_ws(' ',v_src->>'tag',v_src->>'text') ~ voc_private.galaxy_pattern(v_forms));
          v_id:=voc_private.galaxy_find(v_name);
          if v_id is null then
            if (select count(*) from voc_private.galaxy_planets where site<>'' and created_at>=date_trunc('day',now()))>=c.new_daily then
              v_deferred:=true; v_pending:=v_pending||jsonb_build_array(x); continue;
            end if;
            v_near:=coalesce(voc_private.galaxy_find(left(coalesce(x->>'near',''),40)),'');
            v_region:=case when x->>'region'=any(regions) then x->>'region'
              when voc_private.galaxy_region_of(v_near)=any(regions) then voc_private.galaxy_region_of(v_near) else 'outer' end;
            v_type:=case when x->>'type'=any(types) then x->>'type' else 'rocky' end;
            v_id:='x-'||left(md5(lower(v_name)),10);
            insert into voc_private.galaxy_planets(id,name,type,region,near,about,species,lore,forms,approx,site,post_id)
            values(v_id,v_name,v_type,v_region,v_near,left(voc_private.galaxy_plain(x->>'about'),300),
              left(voc_private.galaxy_plain(x->>'species'),60),left(btrim(replace(coalesce(x->>'lore',''),'<','')),1500),v_forms,true,v_site,v_post)
            on conflict do nothing;
            if found then
              v_new_id:=v_id;
              insert into voc_private.galaxy_log(site,post_id,title,result,detail)
              values(v_site,v_post,left(coalesce(v_src->>'title',''),300),'new','Новая планета: '||v_name);
              -- Версия 11 (обновление 113): у новой планеты сразу своя сторона (по новости или канону) — и своя зона на карте.
              if coalesce(x->>'side','') in ('rep','cis','neutral','hutt') then
                insert into voc_private.galaxy_control(planet_id,side,source,news_at,why,updated_at)
                values(v_id,x->>'side','news',r.posted_at,left(coalesce(v_src->>'title',''),300),now())
                on conflict (planet_id) do update set side=excluded.side,source=excluded.source,news_at=excluded.news_at,
                  why=excluded.why,updated_at=excluded.updated_at where voc_private.galaxy_control.source='lore';
              elsif v_near<>'' then
                -- ИИ не знает, чей мир, — пока как у соседа (по канону, любая новость и редакция это перебивают).
                insert into voc_private.galaxy_control(planet_id,side,source)
                select v_id,k.side,'lore' from voc_private.galaxy_control k where k.planet_id=v_near
                on conflict (planet_id) do nothing;
              end if;
              -- Военная сводка о новом мире проверяется ещё раз: теперь ИИ знает эту планету.
              update voc_private.galaxy_seen set war='queued',war_after=now(),war_tries=0,war_lock=null
                where site=v_site and post_id=v_post and war in ('done','failed') and voc_private.galaxy_warlike(v_src);
            else v_id:=voc_private.galaxy_find(v_name); end if;
          end if;
          if v_id is not null then
            -- Новость раскладывается заново (новое название теперь знакомо базе); если база её туда не поставила — ставит ИИ
            -- (планета из заголовка, если была, остаётся: новость видна на обеих).
            perform voc_private.galaxy_place(v_site,v_post,v_src,r.posted_at,r.sig);
            if not exists(select 1 from voc_private.galaxy_news where site=v_site and post_id=v_post and planet_id=v_id) then
              perform voc_private.galaxy_link(v_site,v_post,v_src,v_id,'ai');
            end if;
            n:=1;
          end if;
        end loop;
      end if;
      -- ИИ ставит новость на ОДНУ знакомую планету и только если база сама ничего не нашла.
      -- Неизвестные миры проверены по исходной публикации выше.
      if n=0 and not exists(select 1 from voc_private.galaxy_news where site=v_site and post_id=v_post) then
        for x in select * from jsonb_array_elements(case when jsonb_typeof(p_data->'known')='array' then p_data->'known' else '[]' end) limit 3 loop
          v_id:=voc_private.galaxy_find(x#>>'{}');
          if v_id is not null and voc_private.galaxy_link(v_site,v_post,v_src,v_id,'ai') then n:=1; exit; end if;
        end loop;
      end if;
      if n>0 then perform voc_private.galaxy_poke(v_site,v_post); end if;
      update voc_private.galaxy_seen set ai=case when v_deferred then 'queued' else 'done' end,
        done_at=now(),locked_until=null,
        not_before=case when v_deferred then date_trunc('day',now())+interval '1 day' else not_before end,
        error=case when v_deferred then 'Дневной лимит планет: продолжим завтра' else '' end,
        pending_planets=v_pending,asked_new=not v_deferred and (asked_new or v_fresh),force_new=v_deferred,
        attempts=case when v_deferred then 0 else attempts end,hint=case when v_deferred then hint else '' end
        where site=v_site and post_id=v_post;
      update voc_private.galaxy_config set last_error='',last_run=now() where id=1;
      insert into voc_private.galaxy_log(site,post_id,title,result,detail)
      values(v_site,v_post,left(coalesce(v_src->>'title',''),300),'done',case when v_new_id is not null then 'новая планета' else 'связей от ИИ: '||n end);
    elsif p_data->>'result'='retry' and (r.attempts<4 or p_data->>'reason'='Квота ИИ на сегодня исчерпана или слишком много запросов') then /* GALAXY_PROVIDER_RETRY_NEWS */
      update voc_private.galaxy_seen set ai='queued',locked_until=null,error=left(coalesce(p_data->>'reason',''),300),
        not_before=now()+case when p_data->>'reason'='Квота ИИ на сегодня исчерпана или слишком много запросов' then interval '30 seconds' else make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400)) end
      where site=v_site and post_id=v_post;
      update voc_private.galaxy_config set last_error=left(coalesce(p_data->>'reason',''),500) where id=1;
    else
      update voc_private.galaxy_seen set ai='failed',done_at=now(),locked_until=null,error=left(coalesce(p_data->>'reason',''),300),force_new=false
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
  -- Версия 7: редакторы. Республика — команда «Голоса Корусанта» (владелец, заместитель, редактор),
  -- КНС — редакторы «Вестника» (если сайт КНС установлен). Владелец карты — обе стороны.
  if v_uid is not null then
    v_ed_rep:=v_is_owner or exists(select 1 from public.voc_profiles pr where pr.id=v_uid and
      coalesce(to_jsonb(pr)->>'access_role',case when pr.is_admin then 'owner' else 'member' end) in ('owner','deputy','editor'));
    v_ed_cis:=v_is_owner;
    if not v_ed_cis and to_regprocedure('voc_private.shadow_can_edit(uuid)') is not null then
      begin execute 'select voc_private.shadow_can_edit($1)' into v_ed_cis using v_uid;
      exception when others then v_ed_cis:=false; end;
    end if;
    v_ed_cis:=coalesce(v_ed_cis,false);
  end if;
  v_side:=case when p_data->>'side'='cis' then 'cis' else 'rep' end;
  if p_action='map' then
    if not v_is_owner and not c.open then raise exception 'GALAXY_CLOSED'; end if;
    -- Свежие публикации подтягиваются при каждом открытии карты (карта открыта всем — у всех свежие новости).
    -- Проверка дешёвая: сайт «Голоса» читается, только если он менялся.
    begin perform voc_private.galaxy_scan(); exception when others then raise warning 'galaxy scan: %',sqlerrm; end;
    select * into c from voc_private.galaxy_config where id=1;
    select coalesce(jsonb_agg(jsonb_build_object('site',g.site,'postId',g.post_id,'planet',g.planet_id,'title',g.title,'lead',g.lead,
        'image',g.image,'at',(extract(epoch from g.posted_at)*1000)::bigint,'method',g.method,
        'url',case when g.site='voc' then 'index.html?post='||g.post_id else 'signal.html#post='||g.post_id end) order by g.posted_at desc),'[]')
      into v_list from (select * from voc_private.galaxy_news g
        where g.posted_at>=now()-interval '30 days' and ((g.site='voc' and c.site_voc) or (g.site='cis' and c.site_cis))
          -- Версия 7: у каждой версии карты свои новости (старая страница без side — обе).
          and (not (p_data ? 'side') or g.site=case when v_side='cis' then 'cis' else 'voc' end)
        order by g.posted_at desc limit 400) g;
    select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'type',p.type,'region',p.region,'near',p.near,'about',p.about,
        'species',p.species,'lore',p.lore,'climate',p.climate,'terrain',p.terrain,'population',p.population,'capital',p.capital,'build',p.build,
        'approx',p.approx,'ai',true,'site',p.site,'postId',p.post_id,'at',(extract(epoch from p.created_at)*1000)::bigint) order by p.created_at),'[]')
      into v_known from voc_private.galaxy_planets p;
    -- Карты и схемы: своя версия карты (side: rep/cis) видит общие и свои; владелец — все.
    select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'planet',m.planet_id,'title',m.title,'note',m.note,'url',m.url,'side',m.side) order by m.planet_id,m.id),'[]')
      into v_maps from voc_private.galaxy_maps m
      where v_is_owner or m.side='all' or m.side=case when p_data->>'side'='cis' then 'cis' else 'rep' end;
    select coalesce(jsonb_object_agg(k.planet_id,k.side),'{}') into v_ctl from voc_private.galaxy_control k;
    -- Версия 8: почему сторона сменилась — заголовок новости (только изменения по новостям).
    select coalesce(jsonb_object_agg(k.planet_id,k.why),'{}') into v_why from voc_private.galaxy_control k where k.source='news' and k.why<>'';
    -- Флоты: общие и своей версии карты; редактор стороны видит и скрытые флоты своей стороны; владелец — все.
    select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'planet',f.planet_id,'side',f.side,'name',f.name,'ships',f.ships,
        'note',f.note,'visible',f.visible) order by f.planet_id,f.id),'[]')
      into v_fleets from voc_private.galaxy_fleets f
      where v_is_owner or f.visible='all' or f.visible=v_side
        or (f.side='rep' and f.visible='rep' and v_ed_rep) or (f.side='cis' and f.visible='cis' and v_ed_cis);
    return jsonb_build_object('version',1,'isOwner',v_is_owner,'open',c.open,'news',v_list,'planets',v_known,'maps',v_maps,
      'control',v_ctl,'controlWhy',v_why,'contestedReady',true,'fleets',v_fleets,
      'structuresReady',true,'structures',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'planet',b.planet_id,'side',b.side,'kind',b.kind,'name',b.name,'note',b.note) order by b.id),'[]'::jsonb) from voc_private.galaxy_structures b),
      -- Версия 10: смены сторон за полгода (машина времени). Стороны на карте видят все — история тоже общая.
      'controlLog',(select coalesce(jsonb_agg(jsonb_build_object('planet',h.planet_id,'prev',h.prev,'side',h.side,
          'at',(extract(epoch from h.at)*1000)::bigint) order by h.id desc),'[]')
        from (select * from voc_private.galaxy_control_log where at>=now()-interval '183 days' order by id desc limit 800) h),
      'edit',case when v_ed_rep or v_ed_cis then jsonb_build_object('rep',v_ed_rep,'cis',v_ed_cis) end,
      'settings',case when v_is_owner then jsonb_build_object('open',c.open,'ai',c.ai_enabled,'voc',c.site_voc,'cis',c.site_cis,'dailyLimit',c.daily_limit,'chatUrl',c.chat_url) end,
      -- Версия 9: заявки разработчику — только владельцу (новые и переданные сверху, готовые — последние 20).
      'requests',case when v_is_owner then (select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'details',q.details,'place',q.place,
          'status',q.status,'at',(extract(epoch from q.created_at)*1000)::bigint) order by q.status='done',q.id desc),'[]')
        from (select * from voc_private.galaxy_requests where status<>'done'
          union all (select * from voc_private.galaxy_requests where status='done' order by id desc limit 20)) q) end,
      'status',case when v_is_owner then jsonb_build_object(
        'queue',(select count(*) from voc_private.galaxy_seen where ai='queued'),
        'war',(select count(*) from voc_private.galaxy_seen where war='queued'),
        'warToday',(select count(*) from voc_private.galaxy_seen where war_at>=date_trunc('day',now()) and war in ('done','failed')),
        'today',(select count(*) from voc_private.galaxy_seen where done_at>=date_trunc('day',now()) and (ai in ('done','failed') or (ai='queued' and jsonb_array_length(pending_planets)>0))),
        'lastError',nullif(c.last_error,''),'lastRun',case when c.last_run is not null then (extract(epoch from c.last_run)*1000)::bigint end,
        'log',(select coalesce(jsonb_agg(jsonb_build_object('at',(extract(epoch from l.at)*1000)::bigint,'title',l.title,'result',l.result,'detail',l.detail) order by l.id desc),'[]')
          from (select * from voc_private.galaxy_log order by id desc limit 10) l)) end);
  end if;

  -- Постройки можно добавлять и удалять только редакции соответствующей стороны; владелец управляет обеими.
  if p_action in ('structure_add','structure_delete') then
    if v_uid is null then raise exception 'GALAXY_LOGIN'; end if;
    if not (v_ed_rep or v_ed_cis) then raise exception 'GALAXY_EDITOR_REQUIRED'; end if;
    if p_action='structure_add' then
      v_id:=p_data->>'planet'; v_side:=p_data->>'side';
      if not exists(select 1 from voc_private.galaxy_catalog where id=v_id) and not exists(select 1 from voc_private.galaxy_planets where id=v_id) then raise exception 'GALAXY_NOT_FOUND'; end if;
      if v_side not in ('rep','cis') or coalesce(p_data->>'kind','') not in ('outpost','fort','base','garrison','shield','factory','spaceport','shipyard') then raise exception 'GALAXY_INVALID'; end if;
      if not (v_side='rep' and v_ed_rep or v_side='cis' and v_ed_cis) then raise exception 'GALAXY_SIDE_FORBIDDEN'; end if;
      perform pg_advisory_xact_lock(hashtext('voc-galaxy-structures'),hashtext(v_id));
      if (select count(*) from voc_private.galaxy_structures where planet_id=v_id)>=8 then raise exception 'GALAXY_STRUCTURES_LIMIT'; end if;
      insert into voc_private.galaxy_structures(planet_id,side,kind,name,note)
        values(v_id,v_side,p_data->>'kind',left(voc_private.galaxy_plain(p_data->>'name'),80),left(voc_private.galaxy_plain(p_data->>'note'),200)) returning id into n;
      return jsonb_build_object('ok',true,'id',n);
    end if;
    if coalesce(p_data->>'id','') !~ '^[0-9]{1,18}$' then raise exception 'GALAXY_INVALID'; end if;
    select * into r from voc_private.galaxy_structures where id=(p_data->>'id')::bigint;
    if r.id is null then raise exception 'GALAXY_NOT_FOUND'; end if;
    if not (r.side='rep' and v_ed_rep or r.side='cis' and v_ed_cis) then raise exception 'GALAXY_SIDE_FORBIDDEN'; end if;
    delete from voc_private.galaxy_structures where id=r.id;
    return jsonb_build_object('ok',true);
  end if;

  -- Версия 7: контроль и флоты — редакторы своей стороны (владелец — обеих).
  if p_action in ('control_set','fleet_add','fleet_update','fleet_delete') then
    if v_uid is null then raise exception 'GALAXY_LOGIN'; end if;
    if not (v_ed_rep or v_ed_cis) then raise exception 'GALAXY_EDITOR_REQUIRED'; end if;
    if p_action='control_set' then
      v_id:=p_data->>'planet';
      if not exists(select 1 from voc_private.galaxy_catalog where id=v_id) and not exists(select 1 from voc_private.galaxy_planets where id=v_id) then
        raise exception 'GALAXY_NOT_FOUND'; end if;
      v_side:=coalesce(p_data->>'side','');
      if v_side not in ('rep','cis','neutral','hutt','contested','') then raise exception 'GALAXY_INVALID'; end if;
      perform pg_advisory_xact_lock(hashtext('voc-galaxy-control'),hashtext(v_id));
      -- Ставить или снимать контроль может редактор любой стороны: карта одна на всех, решение — общее.
      if v_side='' then delete from voc_private.galaxy_control where planet_id=v_id;
      else
        -- Ручная правка редакции: сильнее новостей, вышедших до неё (версия 8).
        insert into voc_private.galaxy_control(planet_id,side,source) values(v_id,v_side,'manual')
        on conflict (planet_id) do update set side=excluded.side,source='manual',news_at=null,why='',updated_at=now();
      end if;
      return jsonb_build_object('ok',true,'side',v_side);
    end if;
    -- Корабли: до 16 строк, класс — латиница/цифры, количество 1–999.
    if p_action in ('fleet_add','fleet_update') and p_data ? 'ships' then
      if jsonb_typeof(p_data->'ships')<>'array' then raise exception 'GALAXY_INVALID'; end if;
      select coalesce(jsonb_agg(jsonb_build_array(k,least(q,999)) order by o),'[]') into v_ships from (
        select o,case when jsonb_typeof(e)='array' then e->>0 end k,
          case when jsonb_typeof(e)='array' and coalesce(e->>1,'') ~ '^[0-9]{1,4}$' then (e->>1)::int else 0 end q
        from jsonb_array_elements(p_data->'ships') with ordinality t(e,o)) z
        where coalesce(k,'') ~ '^[a-z0-9-]{1,30}$' and q>0;
      if jsonb_array_length(v_ships)=0 or jsonb_array_length(v_ships)>16 then raise exception 'GALAXY_FLEET_EMPTY'; end if;
    end if;
    if p_action='fleet_add' then
      v_id:=p_data->>'planet';
      if not exists(select 1 from voc_private.galaxy_catalog where id=v_id) and not exists(select 1 from voc_private.galaxy_planets where id=v_id) then
        raise exception 'GALAXY_NOT_FOUND'; end if;
      v_side:=p_data->>'side';
      if v_side not in ('rep','cis') then raise exception 'GALAXY_INVALID'; end if;
      if not (v_side='rep' and v_ed_rep or v_side='cis' and v_ed_cis) then raise exception 'GALAXY_SIDE_FORBIDDEN'; end if;
      if v_ships is null then raise exception 'GALAXY_FLEET_EMPTY'; end if;
      if (select count(*) from voc_private.galaxy_fleets where planet_id=v_id)>=8 then raise exception 'GALAXY_FLEETS_LIMIT'; end if;
      insert into voc_private.galaxy_fleets(planet_id,side,name,ships,note,visible)
      values(v_id,v_side,left(voc_private.galaxy_plain(p_data->>'name'),60),v_ships,left(voc_private.galaxy_plain(p_data->>'note'),300),
        case when p_data->>'visible' in ('all','rep','cis') then p_data->>'visible' else 'all' end)
      returning id into n;
      return jsonb_build_object('ok',true,'id',n);
    end if;
    select * into r from voc_private.galaxy_fleets where id=(p_data->>'id')::bigint;
    if r.id is null then raise exception 'GALAXY_NOT_FOUND'; end if;
    if not (r.side='rep' and v_ed_rep or r.side='cis' and v_ed_cis) then raise exception 'GALAXY_SIDE_FORBIDDEN'; end if;
    if p_action='fleet_delete' then
      delete from voc_private.galaxy_fleets where id=r.id;
      return jsonb_build_object('ok',true);
    end if;
    -- fleet_update: перелёт к другой планете, состав, название, кто видит.
    v_id:=coalesce(p_data->>'planet',r.planet_id);
    if v_id<>r.planet_id and not exists(select 1 from voc_private.galaxy_catalog where id=v_id) and not exists(select 1 from voc_private.galaxy_planets where id=v_id) then
      raise exception 'GALAXY_NOT_FOUND'; end if;
    update voc_private.galaxy_fleets set planet_id=v_id,
      name=case when p_data ? 'name' then left(voc_private.galaxy_plain(p_data->>'name'),60) else name end,
      note=case when p_data ? 'note' then left(voc_private.galaxy_plain(p_data->>'note'),300) else note end,
      ships=coalesce(v_ships,ships),
      visible=case when p_data->>'visible' in ('all','rep','cis') then p_data->>'visible' else visible end,
      source='manual',news_at=null,updated_at=now()
    where id=r.id;
    return jsonb_build_object('ok',true);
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
      daily_limit=least(greatest(coalesce((p_data->>'dailyLimit')::int,daily_limit),1),200),
      chat_url=case when not (p_data ? 'chatUrl') then chat_url when coalesce(p_data->>'chatUrl','')='' then ''
        when p_data->>'chatUrl' ~ '^https://[^\s"''<>]+$' and length(p_data->>'chatUrl')<=500 then p_data->>'chatUrl' else chat_url end
    where id=1;
    -- Выключение ИИ ставит очередь на паузу, не выбрасывая ещё не обработанные новости.
    return jsonb_build_object('ok',true);
  elsif p_action='request_add' then
    -- Версия 9: заявка разработчику прямо на сайте.
    v_title:=left(regexp_replace(btrim(coalesce(p_data->>'title','')),'\s+',' ','g'),120);
    if v_title='' then raise exception 'GALAXY_BAD_DATA'; end if;
    if (select count(*) from voc_private.galaxy_requests where status<>'done')>=100 then raise exception 'GALAXY_LIMIT'; end if;
    insert into voc_private.galaxy_requests(title,details,place)
    values(v_title,left(btrim(coalesce(p_data->>'details','')),2000),left(btrim(coalesce(p_data->>'place','')),200)) returning id into n;
    return jsonb_build_object('ok',true,'id',n);
  elsif p_action='request_status' then
    -- ids: несколько заявок разом (например, все новые после «Скопировать для чата»).
    if coalesce(p_data->>'status','') not in ('new','sent','done') then raise exception 'GALAXY_BAD_DATA'; end if;
    update voc_private.galaxy_requests set status=p_data->>'status',updated_at=now()
    where id in (select (e#>>'{}')::bigint from jsonb_array_elements(case when jsonb_typeof(p_data->'ids')='array' then p_data->'ids'
      else jsonb_build_array(p_data->'id') end) e where (e#>>'{}') ~ '^[0-9]{1,18}$');
    if not found then raise exception 'GALAXY_NOT_FOUND'; end if;
    return jsonb_build_object('ok',true);
  elsif p_action='request_delete' then
    delete from voc_private.galaxy_requests where id::text=coalesce(p_data->>'id','');
    if not found then raise exception 'GALAXY_NOT_FOUND'; end if;
    return jsonb_build_object('ok',true);
  elsif p_action='unlink' then
    delete from voc_private.galaxy_news where site=p_data->>'site' and post_id=p_data->>'postId' and planet_id=p_data->>'planet';
    if not found then raise exception 'GALAXY_NOT_FOUND'; end if;
    insert into voc_private.galaxy_hidden values(p_data->>'site',p_data->>'postId',p_data->>'planet') on conflict do nothing;
    perform voc_private.galaxy_poke(p_data->>'site',p_data->>'postId');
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
      species=coalesce(left(voc_private.galaxy_plain(p_data->>'species'),60),species),
      climate=case when p_data ? 'climate' then left(voc_private.galaxy_plain(p_data->>'climate'),120) else climate end,
      terrain=case when p_data ? 'terrain' then left(voc_private.galaxy_plain(p_data->>'terrain'),120) else terrain end,
      population=case when p_data ? 'population' then left(voc_private.galaxy_plain(p_data->>'population'),120) else population end,
      capital=case when p_data ? 'capital' then left(voc_private.galaxy_plain(p_data->>'capital'),120) else capital end,
      lore=coalesce(left(btrim(regexp_replace(replace(coalesce(p_data->>'lore',lore),'<',''),'[ \t]+',' ','g')),1500),lore),
      approx=coalesce((p_data->>'approx')::boolean,approx),
      updated_at=now()
    where id=v_id;
    -- Новое имя — новая надпись на кнопке «на карте» в Discord, и новости с новым именем находят планету.
    if v_name<>r.name then
      for x in select jsonb_build_object('s',site,'p',post_id) from voc_private.galaxy_news where planet_id=v_id loop
        perform voc_private.galaxy_poke(x->>'s',x->>'p');
      end loop;
      update voc_private.galaxy_seen set sig='' where posted_at>=now()-interval '30 days';
      update voc_private.galaxy_config set voc_revision=-1 where id=1;
      perform voc_private.galaxy_scan();
    end if;
    return jsonb_build_object('ok',true);
  elsif p_action='planet_add' then
    -- Владелец сам добавляет планету (версия 5). Новости за 30 дней, где она названа, сразу встают на неё.
    v_name:=left(btrim(regexp_replace(coalesce(p_data->>'name',''),'\s+',' ','g')),40);
    if v_name !~ '^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z0-9 -]{1,39}$' then raise exception 'GALAXY_INVALID'; end if;
    if voc_private.galaxy_find(v_name) is not null then raise exception 'GALAXY_DUPLICATE'; end if;
    v_near:=coalesce(p_data->>'near','');
    if v_near<>'' and not exists(select 1 from voc_private.galaxy_catalog where id=v_near)
      and not exists(select 1 from voc_private.galaxy_planets where id=v_near) then raise exception 'GALAXY_INVALID'; end if;
    select coalesce(array_agg(distinct f),'{}') into v_forms from (
      (select f from jsonb_array_elements_text(case when jsonb_typeof(p_data->'forms')='array' then p_data->'forms' else '[]' end) f
        where f ~ '^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$' limit 24)
      union select v_name union select upper(v_name)) t;
    v_id:='x-'||left(md5(lower(v_name)),10);
    insert into voc_private.galaxy_planets(id,name,type,region,near,about,species,lore,forms,approx)
    values(v_id,v_name,case when p_data->>'type'=any(types) then p_data->>'type' else 'rocky' end,
      case when p_data->>'region'=any(regions) then p_data->>'region'
        when voc_private.galaxy_region_of(v_near)=any(regions) then voc_private.galaxy_region_of(v_near) else 'outer' end,
      v_near,left(voc_private.galaxy_plain(p_data->>'about'),300),left(voc_private.galaxy_plain(p_data->>'species'),60),
      left(btrim(replace(coalesce(p_data->>'lore',''),'<','')),1500),v_forms,false);
    insert into voc_private.galaxy_log(result,detail) values('new','Владелец добавил планету: '||v_name);
    -- Версия 11 (обновление 113): сторона новой планеты — выбранная владельцем или, по умолчанию, как у соседа.
    if p_data->>'side' in ('rep','cis','neutral','hutt') then
      insert into voc_private.galaxy_control(planet_id,side,source) values(v_id,p_data->>'side','manual')
      on conflict (planet_id) do update set side=excluded.side,source='manual',news_at=null,why='',updated_at=now();
    elsif coalesce(p_data->>'side','')='' and v_near<>'' then
      insert into voc_private.galaxy_control(planet_id,side,source)
      select v_id,k.side,'lore' from voc_private.galaxy_control k where k.planet_id=v_near
      on conflict (planet_id) do nothing;
    end if;
    update voc_private.galaxy_seen set sig='' where posted_at>=now()-interval '30 days';
    update voc_private.galaxy_config set voc_revision=-1 where id=1;
    perform voc_private.galaxy_scan();
    return jsonb_build_object('ok',true,'id',v_id,
      'links',(select count(*) from voc_private.galaxy_news where planet_id=v_id));
  elsif p_action='map_add' then
    -- Карта или схема планеты (фото по ссылке https; файл загружается в хранилище фото сайта). До 12 на планету.
    v_id:=p_data->>'planet';
    if not exists(select 1 from voc_private.galaxy_catalog where id=v_id) and not exists(select 1 from voc_private.galaxy_planets where id=v_id) then
      raise exception 'GALAXY_NOT_FOUND'; end if;
    if coalesce(p_data->>'url','') !~ '^https://[^\s"''<>]+$' or length(p_data->>'url')>2000 then raise exception 'GALAXY_BAD_IMAGE'; end if;
    if (select count(*) from voc_private.galaxy_maps where planet_id=v_id)>=12 then raise exception 'GALAXY_MAPS_LIMIT'; end if;
    insert into voc_private.galaxy_maps(planet_id,title,note,url,side)
    values(v_id,left(voc_private.galaxy_plain(p_data->>'title'),80),left(voc_private.galaxy_plain(p_data->>'note'),500),p_data->>'url',
      case when p_data->>'side' in ('all','rep','cis') then p_data->>'side' else 'all' end)
    returning id into n;
    return jsonb_build_object('ok',true,'id',n);
  elsif p_action='map_update' then
    update voc_private.galaxy_maps set
      title=case when p_data ? 'title' then left(voc_private.galaxy_plain(p_data->>'title'),80) else title end,
      note=case when p_data ? 'note' then left(voc_private.galaxy_plain(p_data->>'note'),500) else note end,
      side=case when p_data->>'side' in ('all','rep','cis') then p_data->>'side' else side end
    where id=(p_data->>'id')::bigint;
    if not found then raise exception 'GALAXY_NOT_FOUND'; end if;
    return jsonb_build_object('ok',true);
  elsif p_action='map_delete' then
    delete from voc_private.galaxy_maps where id=(p_data->>'id')::bigint;
    if not found then raise exception 'GALAXY_NOT_FOUND'; end if;
    return jsonb_build_object('ok',true);
  elsif p_action='probe' then
    -- «Найти планету в новостях» (версия 7): публикации за 60 дней, где названо это слово (в любом падеже).
    -- ask=true — ИИ прочитает до 5 самых свежих из них ещё раз (даже если уже читал) с подсказкой-названием
    -- и добавит планету с описанием и досье.
    v_name:=left(btrim(regexp_replace(coalesce(p_data->>'name',''),'\s+',' ','g')),40);
    v_name:=upper(left(v_name,1))||substr(v_name,2);
    if v_name !~ '^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z0-9 -]{1,39}$' or lower(v_name)=any(v_stop) then raise exception 'GALAXY_INVALID'; end if;
    v_id:=voc_private.galaxy_find(v_name);
    if v_id is not null then return jsonb_build_object('ok',true,'known',v_id,'found',0,'queued',0,'posts','[]'::jsonb); end if;
    select coalesce(array_agg(distinct f),'{}') into v_forms from (
      (select f from jsonb_array_elements_text(case when jsonb_typeof(p_data->'forms')='array' then p_data->'forms' else '[]' end) f
        where f ~ '^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$' limit 24)
      union select v_name union select upper(v_name)) t;
    v_list:='[]'; n:=0; v_pat:=voc_private.galaxy_pattern(v_forms);
    for r in select s.site,s.post_id,s.posted_at,s.ai,s.asked_new from voc_private.galaxy_seen s
      where s.posted_at>=now()-interval '60 days' and ((s.site='voc' and c.site_voc) or (s.site='cis' and c.site_cis))
      order by s.posted_at desc limit 600 loop
      v_src:=voc_private.galaxy_source(r.site,r.post_id);
      continue when v_src is null or v_pat is null or not (concat_ws(' ',v_src->>'tag',v_src->>'text') ~ v_pat);
      n:=n+1;
      if (p_data->>'ask')::boolean is true and c.ai_enabled and n<=5 then
        update voc_private.galaxy_seen set ai='queued',force_new=true,hint=v_name,attempts=0,not_before=now(),locked_until=null,error=''
        where site=r.site and post_id=r.post_id;
      end if;
      if n<=10 then
        v_list:=v_list||jsonb_build_object('site',r.site,'postId',r.post_id,'title',v_src->>'title','at',(extract(epoch from r.posted_at)*1000)::bigint);
      end if;
    end loop;
    if (p_data->>'ask')::boolean is true and n>0 then
      if not c.ai_enabled then raise exception 'GALAXY_AI_OFF'; end if;
      insert into voc_private.galaxy_log(result,detail) values('rules','Поиск планеты «'||v_name||'»: публикаций — '||n||', ИИ прочитает '||least(n,5));
    end if;
    return jsonb_build_object('ok',true,'name',v_name,'found',n,'queued',case when (p_data->>'ask')::boolean is true and c.ai_enabled then least(n,5) else 0 end,'posts',v_list);
  elsif p_action='discover' then
    -- Поискать новые планеты в публикациях за 30 дней (каждую ИИ смотрит один раз).
    if not c.ai_enabled then raise exception 'GALAXY_AI_OFF'; end if;
    n:=voc_private.galaxy_discover();
    if n>0 then
      insert into voc_private.galaxy_log(result,detail) values('rules','Поиск новых планет: в очереди ИИ публикаций — '||n);
    end if;
    return jsonb_build_object('ok',true,'queued',n);
  elsif p_action='planet_delete' then
    delete from voc_private.galaxy_planets where id=p_data->>'id';
    if not found then raise exception 'GALAXY_NOT_FOUND'; end if;
    -- Версия 11: вместе с планетой исчезает и её зона на карте.
    delete from voc_private.galaxy_control where planet_id=p_data->>'id';
    for x in select jsonb_build_object('s',site,'p',post_id) from voc_private.galaxy_news where planet_id=p_data->>'id' loop
      delete from voc_private.galaxy_news where site=x->>'s' and post_id=x->>'p' and planet_id=p_data->>'id';
      perform voc_private.galaxy_poke(x->>'s',x->>'p');
    end loop;
    update voc_private.galaxy_planets set near='' where near=p_data->>'id';
    delete from voc_private.galaxy_maps where planet_id=p_data->>'id';
    delete from voc_private.galaxy_control where planet_id=p_data->>'id';
    delete from voc_private.galaxy_fleets where planet_id=p_data->>'id';
    delete from voc_private.galaxy_structures where planet_id=p_data->>'id';
    return jsonb_build_object('ok',true);
  elsif p_action='rescan' then
    -- Заново разложить новости за 30 дней (без повторной траты квоты ИИ).
    n:=0;
    update voc_private.galaxy_seen set sig='' where posted_at>=now()-interval '30 days';
    update voc_private.galaxy_config set voc_revision=-1 where id=1;
    perform voc_private.galaxy_scan();
    select count(*) into n from voc_private.galaxy_news;
    return jsonb_build_object('ok',true,'links',n);
  end if;
  raise exception 'GALAXY_ACTION';
end $$;
revoke all on function public.voc_galaxy(text,jsonb) from public;
grant execute on function public.voc_galaxy(text,jsonb) to anon,authenticated,service_role;
revoke all on function voc_private.galaxy_plain(text),voc_private.galaxy_time(jsonb),voc_private.galaxy_image(text,text),
  voc_private.galaxy_pattern(text[]),voc_private.galaxy_source(text,text),voc_private.galaxy_match(text),
  voc_private.galaxy_rank(text),voc_private.galaxy_pick(jsonb),voc_private.galaxy_place(text,text,jsonb,timestamptz,text),
  voc_private.galaxy_link(text,text,jsonb,text,text),voc_private.galaxy_scan(),voc_private.galaxy_find(text),
  voc_private.galaxy_region_of(text),voc_private.galaxy_map_link(text,text),voc_private.galaxy_poke(text,text),
  voc_private.galaxy_candidates(jsonb),voc_private.galaxy_discover(),
  voc_private.galaxy_planets_of(text,text),voc_private.galaxy_warlike(jsonb),voc_private.galaxy_city(jsonb),voc_private.galaxy_evidence(jsonb,text) from public,anon,authenticated;

-- Версия 2: один раз пересобрать карту по новым правилам.
do $$ begin
  if (select rules from voc_private.galaxy_config where id=1)<2 then
    delete from voc_private.galaxy_planets where approx;
    update voc_private.galaxy_planets p set near='' where near<>''
      and not exists(select 1 from voc_private.galaxy_catalog c where c.id=p.near)
      and not exists(select 1 from voc_private.galaxy_planets q where q.id=p.near);
    delete from voc_private.galaxy_news;
    delete from voc_private.galaxy_seen;
    update voc_private.galaxy_config set rules=2,voc_revision=-1,last_error='' where id=1;
    insert into voc_private.galaxy_log(result,detail)
    values('rules','Карта пересобрана: планета новости — из её рубрики; ИИ больше не добавляет новые планеты');
  end if;
  -- Версия 3: карта открыта всем по ссылке (владелец может закрыть); новости заново — правило «КОРУСАНТ из формы».
  if (select rules from voc_private.galaxy_config where id=1)<3 then
    update voc_private.galaxy_seen set sig='';
    update voc_private.galaxy_config set rules=3,open=true,voc_revision=-1 where id=1;
    insert into voc_private.galaxy_log(result,detail)
    values('rules','Карта открыта всем по ссылке: map.html — Республика, map-cis.html — КНС');
  end if;
  -- Версия 4: новые планеты из новостей — только для публикаций, вышедших с этого момента.
  if (select rules from voc_private.galaxy_config where id=1)<4 then
    update voc_private.galaxy_config set rules=4,new_from=coalesce(new_from,now()) where id=1;
    insert into voc_private.galaxy_log(result,detail)
    values('rules','Новые планеты из новостей: только у публикаций с этого момента, только прямо названные в новости');
  end if;
  -- Версия 5: один раз поискать новые планеты и в публикациях за последние 30 дней (вышедших до версии 4).
  if (select rules from voc_private.galaxy_config where id=1)<5 then
    update voc_private.galaxy_seen s set asked_new=true from voc_private.galaxy_config c
      where c.id=1 and s.ai='done' and c.new_from is not null and s.posted_at>=c.new_from;
    update voc_private.galaxy_config set rules=5 where id=1;
    insert into voc_private.galaxy_log(result,detail)
    values('rules','Поиск новых планет в публикациях за 30 дней: в очереди ИИ — '||voc_private.galaxy_discover());
  end if;
  -- Версия 8: стороны по канону (Война клонов) — только там, где редакция ещё ничего не ставила; флоты по канону —
  -- только у планет, где у этой стороны ещё нет флота. Военные новости за 30 дней один раз читает ИИ (захваты, освобождения).
  if (select rules from voc_private.galaxy_config where id=1)<8 then
    insert into voc_private.galaxy_control(planet_id,side,source)
    select l.id,l.side,'lore' from (values
      ('coruscant','rep'),('alderaan','rep'),('anaxes','rep'),('chandrila','rep'),('corellia','rep'),('corulag','rep'),('kuat','rep'),('rendili','rep'),('foerost','rep'),('fresia','rep'),('brentaal','rep'),('caamas','rep'),('duro','rep'),('abregado-rae','rep'),('centerpoint-station','rep'),('carida','rep'),('fondor','rep'),('kamino','rep'),('naboo','rep'),('kashyyyk','rep'),('ryloth','rep'),('christophsis','rep'),('mon-cala','rep'),('bothawui','rep'),('ithor','rep'),('dantooine','rep'),('ilum','rep'),('tython','rep'),('rothana','rep'),('pantora','rep'),('lothal','rep'),('balmorra','rep'),('devaron','rep'),('thyferra','rep'),('ord-mantell','rep'),('malastare','rep'),('rodia','rep'),('eriadu','rep'),('sluis-van','rep'),('rishi','rep'),('saleucami','rep'),('geonosis','cis'),('raxus','cis'),('serenno','cis'),('cato-neimoidia','cis'),('mygeeto','cis'),('muunilinst','cis'),('skako','cis'),('felucia','cis'),('hypori','cis'),('boz-pity','cis'),('mustafar','cis'),('jabiim','cis'),('murkhana','cis'),('lola-sayu','cis'),('onderon','cis'),('umbara','cis'),('ando','cis'),('sullust','cis'),('zygerria','cis'),('trandosha','cis'),('rattatak','cis'),('vergesso-asteroids','cis'),('ringo-vinda','cis'),('mechis-iii','cis'),('utapau','neutral'),('dathomir','neutral'),('mandalore','neutral'),('concord-dawn','neutral'),('toydaria','neutral'),('cantonica','neutral'),('bespin','neutral'),('the-wheel','neutral'),('abafar','neutral'),('atzerri','neutral'),('bonadan','neutral'),('polis-massa','neutral'),('carlac','neutral'),('bakura','neutral'),('tatooine','hutt'),('nal-hutta','hutt'),('nar-shaddaa','hutt'),('teth','hutt'),('ylesia','hutt'),('kessel','hutt'),('klatooine','hutt'),('florrum','hutt')) l(id,side)
    where exists(select 1 from voc_private.galaxy_catalog c where c.id=l.id)
    on conflict (planet_id) do nothing;
    insert into voc_private.galaxy_fleets(planet_id,side,name,ships,note,visible,source)
    select l.planet,l.side,l.name,l.ships,l.note,'all','lore' from (values
      ('coruscant','rep','Флот обороны Корусанта','[["venator",4],["victory",2],["acclamator",2],["arc170",24]]'::jsonb,'Охрана столицы Республики'),
      ('kamino','rep','Охрана Камино','[["acclamator",3],["venator",1],["v19",12]]'::jsonb,'Защита клонировочных комплексов'),
      ('kuat','rep','Флот верфей Куата','[["victory",2],["venator",2],["pelta",2]]'::jsonb,'Охрана верфей'),
      ('ryloth','rep','Освободительный флот','[["venator",2],["laat",12],["ywing",12]]'::jsonb,'Гарнизон после освобождения Рилота'),
      ('geonosis','cis','Оборона Джеонозиса','[["lucrehulk",1],["providence",1],["munificent",2],["vulture",40]]'::jsonb,'Охрана заводов дроидов'),
      ('raxus','cis','Флот столицы Конфедерации','[["providence",1],["recusant",2],["munificent",2],["tri",12]]'::jsonb,'Охрана Раксуса'),
      ('serenno','cis','Охрана Серенно','[["recusant",1],["munificent",2]]'::jsonb,'Родина графа Дуку'),
      ('cato-neimoidia','cis','Флот Торговой федерации','[["lucrehulk",2],["c9979",4],["vulture",30]]'::jsonb,'Твердыня неймодианцев'),
      ('mygeeto','cis','Флот Банковского клана','[["munificent",3],["hyena",12]]'::jsonb,'Охрана хранилищ')) l(planet,side,name,ships,note)
    where exists(select 1 from voc_private.galaxy_catalog c where c.id=l.planet)
      and not exists(select 1 from voc_private.galaxy_fleets f where f.planet_id=l.planet and f.side=l.side);
    update voc_private.galaxy_seen s set war='queued',war_after=now() where s.war='skip'
      and voc_private.galaxy_warlike(voc_private.galaxy_source(s.site,s.post_id));
    update voc_private.galaxy_config set rules=8 where id=1;
    insert into voc_private.galaxy_log(result,detail)
    values('rules','Стороны по канону: Республика, КНС, нейтралы, хатты и пираты. ИИ проверит новости на захваты — в очереди '||
      (select count(*) from voc_private.galaxy_seen where war='queued'));
  end if;
  -- Версия 11 (обновление 113): у планет, добавленных раньше по новостям, без стороны — сторона соседа (по канону;
  -- новость и редакция её перебивают), чтобы у них была зона на карте. Их военные новости ИИ перечитает ещё раз.
  if (select rules from voc_private.galaxy_config where id=1)<9 then
    insert into voc_private.galaxy_control(planet_id,side,source)
    select p.id,k.side,'lore' from voc_private.galaxy_planets p join voc_private.galaxy_control k on k.planet_id=p.near
    where not exists(select 1 from voc_private.galaxy_control m where m.planet_id=p.id)
    on conflict (planet_id) do nothing;
    update voc_private.galaxy_seen s set war='queued',war_after=now(),war_tries=0,war_lock=null
    from voc_private.galaxy_planets p
    where p.site=s.site and p.post_id=s.post_id and s.war in ('done','failed','skip')
      and voc_private.galaxy_warlike(voc_private.galaxy_source(s.site,s.post_id));
    update voc_private.galaxy_config set rules=9 where id=1;
    insert into voc_private.galaxy_log(result,detail)
    values('rules','Новые планеты получили сторону и зону на карте: '||(select count(*) from voc_private.galaxy_control k
      join voc_private.galaxy_planets p on p.id=k.planet_id));
    -- Публикации, где новый мир пропустили (рубрика «КОРУСАНТ», «атаковал Миро»…), — ИИ перечитает один раз.
    insert into voc_private.galaxy_log(result,detail)
    values('rules','Поиск пропущенных новых планет: в очереди '||voc_private.galaxy_discover()||' публикаций');
  end if;
  -- Один раз заново поставить уже прочитанные новости в очередь: раньше искали только один мир.
  if (select rules from voc_private.galaxy_config where id=1)<10 then
    update voc_private.galaxy_seen set ai='queued',force_new=true,asked_new=false,attempts=0,not_before=now(),locked_until=null,error=''
      where ai<>'queued' or locked_until is null or locked_until<now();
    update voc_private.galaxy_config set rules=10,voc_revision=-1 where id=1;
    insert into voc_private.galaxy_log(result,detail) values('rules','Поиск всех миров в новостях: повторная проверка поставлена в очередь');
  end if;
end $$;

-- Обновление 117: подтверждённые владельцем миры и исправление прежних неверных автоматических связей.
do $$
declare w record; r record; src jsonb;
begin
  if (select rules from voc_private.galaxy_config where id=1)<11 then
    -- Сначала индексируем доступные новости, включая архив на новой установке.
    perform voc_private.galaxy_scan();
    -- Местоположение пока неизвестно; точки создаются только если мир упомянут в доступных новостях.
    for w in select * from (values
      ('Моролондия',array['Моролондия','Моролондии','Моролондию','Моролондией','МОРОЛОНДИЯ','МОРОЛОНДИИ','МОРОЛОНДИЮ','МОРОЛОНДИЕЙ']),
      ('Ротур',array['Ротур','Ротура','Ротуру','Ротуре','Ротуром','РОТУР','РОТУРА','РОТУРУ','РОТУРЕ','РОТУРОМ']),
      ('Поровон',array['Поровон','Поровона','Поровону','Поровоне','Поровоном','ПОРОВОН','ПОРОВОНА','ПОРОВОНУ','ПОРОВОНЕ','ПОРОВОНОМ']),
      ('Ланет',array['Ланет','Ланета','Ланету','Ланете','Ланетом','ЛАНЕТ','ЛАНЕТА','ЛАНЕТУ','ЛАНЕТЕ','ЛАНЕТОМ'])
    ) as x(name,forms) loop
      if voc_private.galaxy_find(w.name) is null and exists(
        select 1 from voc_private.galaxy_seen s
        where concat_ws(' ',voc_private.galaxy_source(s.site,s.post_id)->>'title',voc_private.galaxy_source(s.site,s.post_id)->>'lead',
          voc_private.galaxy_source(s.site,s.post_id)->>'body') ~ voc_private.galaxy_pattern(w.forms)) then
        insert into voc_private.galaxy_planets(id,name,type,region,near,about,forms,approx)
        values('x-'||left(md5(lower(w.name)),10),w.name,'rocky','outer','',
          'Мир из новостей. Местоположение на карте пока приблизительное.',w.forms,true)
        on conflict do nothing;
      end if;
    end loop;
    -- Убираем только неподтверждённые связи, которые ИИ придумал без упоминания мира.
    for r in select g.site,g.post_id,g.planet_id from voc_private.galaxy_news g where g.method='ai' loop
      src:=voc_private.galaxy_source(r.site,r.post_id);
      if src is not null and not voc_private.galaxy_evidence(src,r.planet_id) then
        delete from voc_private.galaxy_news where site=r.site and post_id=r.post_id and planet_id=r.planet_id and method='ai';
        perform voc_private.galaxy_poke(r.site,r.post_id);
      end if;
    end loop;
    -- Перераскладываем известные публикации без сброса отметок владельца и без повторной очереди ИИ.
    for r in select site,post_id,posted_at,sig from voc_private.galaxy_seen loop
      src:=voc_private.galaxy_source(r.site,r.post_id);
      if src is not null then perform voc_private.galaxy_place(r.site,r.post_id,src,r.posted_at,r.sig); end if;
    end loop;
    -- Удаляем лишь автоматически созданный город без данных редакции; ручные планеты и изменения остаются.
    for r in select p.id from voc_private.galaxy_planets p
      where lower(p.name) in ('рит','риит') and p.approx and p.site<>''
        and not exists(select 1 from voc_private.galaxy_maps m where m.planet_id=p.id)
        and not exists(select 1 from voc_private.galaxy_structures b where b.planet_id=p.id)
        and not exists(select 1 from voc_private.galaxy_fleets f where f.planet_id=p.id and f.source='manual')
        and not exists(select 1 from voc_private.galaxy_control c where c.planet_id=p.id and c.source='manual')
        and not exists(select 1 from voc_private.galaxy_planets q where q.near=p.id)
    loop
      delete from voc_private.galaxy_news where planet_id=r.id;
      delete from voc_private.galaxy_fleets where planet_id=r.id and source<>'manual';
      delete from voc_private.galaxy_control where planet_id=r.id and source<>'manual';
      delete from voc_private.galaxy_planets where id=r.id;
    end loop;
    update voc_private.galaxy_config set rules=11,voc_revision=-1 where id=1;
    insert into voc_private.galaxy_log(result,detail) values('rules','Исправлены связи новостей: Рит — город Рилота; подтверждённые миры добавлены приблизительно');
  end if;
end $$;

-- Обновление 118: заполнить только существующие и ещё не подтверждённые профили, без перезаписи редакции.
do $$
declare r voc_private.galaxy_planets; q voc_private.galaxy_planets;
begin
  if (select rules from voc_private.galaxy_config where id=1)<12 then
    for r in select p.* from voc_private.galaxy_planets p join voc_private.galaxy_profiles t on lower(t.name)=lower(p.name) for update of p loop
      q:=voc_private.galaxy_profile_defaults(r);
      update voc_private.galaxy_planets set type=q.type,region=q.region,near=q.near,about=q.about,species=q.species,lore=q.lore,
        climate=q.climate,terrain=q.terrain,population=q.population,capital=q.capital,build=q.build where id=r.id;
      -- Предварительная сторона только при отсутствии записи; события и ручная правка имеют приоритет.
      insert into voc_private.galaxy_control(planet_id,side,source)
        select r.id,t.side,'lore' from voc_private.galaxy_profiles t where lower(t.name)=lower(r.name) and r.approx
        on conflict (planet_id) do nothing;
    end loop;
    update voc_private.galaxy_config set rules=12 where id=1;
    insert into voc_private.galaxy_log(result,detail) values('rules','Подготовлены досье, облик и постройки новых миров; сохранены правки редакции');
  end if;
end $$;

-- Будильник: раз в минуту смотрит новые публикации и будит galaxy-ai, только когда для ИИ есть работа.
create or replace function voc_private.galaxy_tick() returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.galaxy_config;
begin
  begin perform voc_private.galaxy_scan(); exception when others then raise warning 'galaxy scan: %',sqlerrm; end;
  select * into c from voc_private.galaxy_config where id=1;
  if c.id is null or not c.ai_enabled then return; end if;
  -- Работа: новости без планеты (до daily_limit в сутки) и военные сводки (версия 8, свой daily_limit).
  if not (exists(select 1 from voc_private.galaxy_seen where ai='queued' and not_before<=now() and (locked_until is null or locked_until<now())
        and ((site='voc' and c.site_voc) or (site='cis' and c.site_cis)))
      and (select count(*) from voc_private.galaxy_seen where done_at>=date_trunc('day',now()) and (ai in ('done','failed') or (ai='queued' and jsonb_array_length(pending_planets)>0)))<c.daily_limit
    or exists(select 1 from voc_private.galaxy_seen where war='queued' and war_after<=now() and (war_lock is null or war_lock<now())
        and ((site='voc' and c.site_voc) or (site='cis' and c.site_cis)))
      and (select count(*) from voc_private.galaxy_seen where war_at>=date_trunc('day',now()) and war in ('done','failed'))<c.daily_limit) then return; end if;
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
  'доступ',case when (select open from voc_private.galaxy_config where id=1) then 'всем по ссылке: map.html (Республика), map-cis.html (КНС)' else 'закрыта: только владелец' end,
  'расписание',exists(select 1 from cron.job where jobname='voc-galaxy'),
  'правила','все доступные публикации проверяются ИИ на названные новые миры; обработка в пределах суточных лимитов',
  'новые_планеты_с',(select to_char(new_from at time zone 'Europe/Moscow','DD.MM.YYYY HH24:MI') from voc_private.galaxy_config where id=1),
  'новые_планеты_ищутся_в',(select count(*) from voc_private.galaxy_seen where ai='queued' and force_new)||' публикациях',
  'карт_и_схем',(select count(*) from voc_private.galaxy_maps),
  'флотов',(select count(*) from voc_private.galaxy_fleets),
  'планет_под_контролем',(select count(*) from voc_private.galaxy_control),
  'стороны',(select jsonb_object_agg(x.side,x.n) from (select case side when 'rep' then 'Республика' when 'cis' then 'КНС'
    when 'neutral' then 'нейтралы' when 'contested' then 'спорная территория' else 'хатты и пираты' end side,count(*) n from voc_private.galaxy_control group by 1) x),
  'военных_новостей_в_очереди_ИИ',(select count(*) from voc_private.galaxy_seen where war='queued'),
  'заявок разработчику',(select count(*) from voc_private.galaxy_requests where status<>'done'),
  'смен_сторон_в_истории',(select count(*) from voc_private.galaxy_control_log),
  'новых_планет_со_стороной',(select count(*) from voc_private.galaxy_control k join voc_private.galaxy_planets p on p.id=k.planet_id),
  'версия',14) as "карта галактики";
