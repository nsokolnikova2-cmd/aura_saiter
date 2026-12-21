-- Карта Галактики ↔ новости «Голоса Корусанта» и «Вестника Независимых Систем». Версия 5.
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
  return coalesce((select array_agg(distinct c) from unnest(v) c
    where char_length(c)>=3
      and not exists(select 1 from unnest(stems) st, regexp_split_to_table(lower(c),'[ -]') wd where wd like st||'%')
      and cardinality(voc_private.galaxy_match(c))=0 and cardinality(voc_private.galaxy_match(upper(c)))=0),'{}');
end $$;

-- Куда поставить новость: рубрика → заголовок → лид → самая упоминаемая планета текста.
create or replace function voc_private.galaxy_pick(p_src jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v text[]; t text[];
begin
  if p_src is null then return jsonb_build_object('ids','[]'::jsonb,'method',''); end if;
  v:=voc_private.galaxy_match(p_src->>'tag');
  t:=voc_private.galaxy_match(p_src->>'title');
  -- «КОРУСАНТ» в рубрике часто остаётся из формы: если заголовок называет другую планету — верим заголовку.
  if v='{coruscant}'::text[] and cardinality(array_remove(t,'coruscant'))>0 then
    return jsonb_build_object('ids',to_jsonb((array_remove(t,'coruscant'))[1:2]),'method','name');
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

-- Разложить одну новость по планетам (заново). Связи от ИИ остаются, только если база ничего не нашла
-- (кроме связи с новой планетой, которую ИИ добавил по этой же новости).
create or replace function voc_private.galaxy_place(p_site text,p_id text,p_src jsonb,p_at timestamptz,p_sig text) returns int
language plpgsql security definer set search_path='' as $$
declare v_pick jsonb; v_id text; n int:=0; v_old text; v_ai text; v_enabled boolean; v_new timestamptz; v_before text;
begin
  select ai_enabled,new_from into v_enabled,v_new from voc_private.galaxy_config where id=1;
  select ai into v_old from voc_private.galaxy_seen where site=p_site and post_id=p_id;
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
  -- ИИ: новость без планеты (как раньше) или — у новых публикаций — без известной планеты в рубрике (вдруг там новый мир).
  v_ai:=case when v_old in ('done','failed') then v_old
    when v_old='queued' and exists(select 1 from voc_private.galaxy_seen where site=p_site and post_id=p_id and force_new) then 'queued'
    when not v_enabled or p_at<now()-interval '3 days' then 'skip'
    when n=0 and not exists(select 1 from voc_private.galaxy_news where site=p_site and post_id=p_id) then 'queued'
    when v_new is not null and p_at>=v_new and coalesce(v_pick->>'method','')<>'tag'
      and cardinality(voc_private.galaxy_candidates(p_src))>0 then 'queued'
    else 'skip' end;
  insert into voc_private.galaxy_seen(site,post_id,posted_at,ai,sig) values(p_site,p_id,p_at,v_ai,coalesce(p_sig,''))
  on conflict (site,post_id) do update set posted_at=excluded.posted_at,sig=excluded.sig,
    ai=excluded.ai,
    not_before=case when excluded.ai='queued' and voc_private.galaxy_seen.ai<>'queued' then now() else voc_private.galaxy_seen.not_before end;
  if v_before is distinct from voc_private.galaxy_planets_of(p_site,p_id) then perform voc_private.galaxy_poke(p_site,p_id); end if;
  return n;
end $$;

-- Просмотр публикаций обоих сайтов за 30 дней: новые и изменённые (рубрика, заголовок, лид, текст) раскладываются по планетам.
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
        continue when v_at<now()-interval '30 days';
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
      where p.status='published' and p.created_at<=now() and p.created_at>=now()-interval '30 days'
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
create or replace function voc_private.galaxy_region_of(p_id text) returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select region from voc_private.galaxy_catalog where id=p_id),(select region from voc_private.galaxy_planets where id=p_id),'')
$$;

create or replace function public.voc_galaxy(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c voc_private.galaxy_config; v_uid uuid:=auth.uid(); v_owner uuid; v_is_owner boolean; v_list jsonb; v_known jsonb;
  r record; x jsonb; v_src jsonb; v_id text; v_name text; v_near text; v_region text; v_type text; v_forms text[]; n int;
  v_today int; v_site text; v_post text; v_fresh boolean; v_new_id text;
  -- Общие слова и названия областей — не планеты.
  v_stop constant text[]:=array['республика','галактическая республика','конфедерация','кнс','галактика','сенат','ядро','кольцо',
    'внешнее кольцо','среднее кольцо','внутреннее кольцо','глубокое ядро','центральные миры','колонии','неизведанные регионы',
    'регион экспансии','фронт','орден','орден джедаев','империя','флот','армия','голонет','холонет','столица','система','планета'];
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
      for r in select s.site,s.post_id,s.posted_at,s.force_new from voc_private.galaxy_seen s
        where s.ai='queued' and s.not_before<=now() and (s.locked_until is null or s.locked_until<now())
        order by s.posted_at desc limit least(3,c.daily_limit-v_today) for update skip locked loop
        v_src:=voc_private.galaxy_source(r.site,r.post_id);
        if v_src is null then
          update voc_private.galaxy_seen set ai='skip',locked_until=null where site=r.site and post_id=r.post_id;
          continue;
        end if;
        update voc_private.galaxy_seen set locked_until=now()+interval '3 minutes',attempts=attempts+1 where site=r.site and post_id=r.post_id;
        -- mode: new — публикация вышла после установки версии 4, ИИ может предложить новую планету.
        v_list:=v_list||jsonb_build_object('site',r.site,'postId',r.post_id,'title',v_src->>'title','lead',v_src->>'lead','text',v_src->>'text',
          'tag',coalesce(v_src->>'tag',''),'mode',case when r.force_new or c.new_from is not null and r.posted_at>=c.new_from then 'new' else 'pick' end);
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
      n:=0; v_new_id:=null;
      v_fresh:=(r.force_new or c.new_from is not null and r.posted_at>=c.new_from) and v_src is not null;
      -- Новая планета (версия 4): только у публикаций после установки, только мир, прямо названный в самой новости.
      if v_fresh then
        for x in select * from jsonb_array_elements(case when jsonb_typeof(p_data->'planets')='array' then p_data->'planets' else '[]' end) limit 1 loop
          continue when jsonb_typeof(x)<>'object';
          v_name:=left(btrim(regexp_replace(replace(replace(coalesce(x->>'name',''),'«',''),'»',''),'\s+',' ','g')),40);
          continue when v_name !~ '^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z0-9 -]{1,39}$' or lower(v_name)=any(v_stop);
          select coalesce(array_agg(distinct f),'{}') into v_forms from (
            (select f from jsonb_array_elements_text(case when jsonb_typeof(x->'forms')='array' then x->'forms' else '[]' end) f
              where f ~ '^[А-Яа-яЁёA-Za-z0-9 -]{2,48}$' limit 24)
            union select v_name union select upper(v_name)) t;
          continue when voc_private.galaxy_pattern(v_forms) is null
            or not (concat_ws(' ',v_src->>'tag',v_src->>'text') ~ voc_private.galaxy_pattern(v_forms));
          v_id:=voc_private.galaxy_find(v_name);
          if v_id is null then
            exit when (select count(*) from voc_private.galaxy_planets where site<>'' and created_at>=date_trunc('day',now()))>=c.new_daily;
            v_near:=coalesce(voc_private.galaxy_find(left(coalesce(x->>'near',''),40)),'');
            v_region:=case when x->>'region'=any(regions) then x->>'region'
              when voc_private.galaxy_region_of(v_near)=any(regions) then voc_private.galaxy_region_of(v_near) else 'outer' end;
            v_type:=case when x->>'type'=any(types) then x->>'type' else 'rocky' end;
            v_id:='x-'||left(md5(lower(v_name)),10);
            insert into voc_private.galaxy_planets(id,name,type,region,near,about,species,forms,approx,site,post_id)
            values(v_id,v_name,v_type,v_region,v_near,left(voc_private.galaxy_plain(x->>'about'),300),
              left(voc_private.galaxy_plain(x->>'species'),60),v_forms,true,v_site,v_post)
            on conflict do nothing;
            if found then
              v_new_id:=v_id;
              insert into voc_private.galaxy_log(site,post_id,title,result,detail)
              values(v_site,v_post,left(coalesce(v_src->>'title',''),300),'new','Новая планета: '||v_name);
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
      -- Новые планеты у публикаций до установки версии 4 не принимаются.
      if n=0 and not exists(select 1 from voc_private.galaxy_news where site=v_site and post_id=v_post) then
        for x in select * from jsonb_array_elements(case when jsonb_typeof(p_data->'known')='array' then p_data->'known' else '[]' end) limit 3 loop
          v_id:=voc_private.galaxy_find(x#>>'{}');
          if v_id is not null and voc_private.galaxy_link(v_site,v_post,v_src,v_id,'ai') then n:=1; exit; end if;
        end loop;
      end if;
      if n>0 then perform voc_private.galaxy_poke(v_site,v_post); end if;
      update voc_private.galaxy_seen set ai='done',done_at=now(),locked_until=null,error='',
        asked_new=asked_new or v_fresh,force_new=false where site=v_site and post_id=v_post;
      update voc_private.galaxy_config set last_error='',last_run=now() where id=1;
      insert into voc_private.galaxy_log(site,post_id,title,result,detail)
      values(v_site,v_post,left(coalesce(v_src->>'title',''),300),'done',case when v_new_id is not null then 'новая планета' else 'связей от ИИ: '||n end);
    elsif p_data->>'result'='retry' and r.attempts<4 then
      update voc_private.galaxy_seen set ai='queued',locked_until=null,error=left(coalesce(p_data->>'reason',''),300),
        not_before=now()+make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400))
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
        order by g.posted_at desc limit 400) g;
    select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'type',p.type,'region',p.region,'near',p.near,'about',p.about,
        'species',p.species,'approx',p.approx,'ai',true,'site',p.site,'postId',p.post_id,'at',(extract(epoch from p.created_at)*1000)::bigint) order by p.created_at),'[]')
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
    insert into voc_private.galaxy_planets(id,name,type,region,near,about,species,forms,approx)
    values(v_id,v_name,case when p_data->>'type'=any(types) then p_data->>'type' else 'rocky' end,
      case when p_data->>'region'=any(regions) then p_data->>'region'
        when voc_private.galaxy_region_of(v_near)=any(regions) then voc_private.galaxy_region_of(v_near) else 'outer' end,
      v_near,left(voc_private.galaxy_plain(p_data->>'about'),300),left(voc_private.galaxy_plain(p_data->>'species'),60),v_forms,false);
    insert into voc_private.galaxy_log(result,detail) values('new','Владелец добавил планету: '||v_name);
    update voc_private.galaxy_seen set sig='' where posted_at>=now()-interval '30 days';
    update voc_private.galaxy_config set voc_revision=-1 where id=1;
    perform voc_private.galaxy_scan();
    return jsonb_build_object('ok',true,'id',v_id,
      'links',(select count(*) from voc_private.galaxy_news where planet_id=v_id));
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
    for x in select jsonb_build_object('s',site,'p',post_id) from voc_private.galaxy_news where planet_id=p_data->>'id' loop
      delete from voc_private.galaxy_news where site=x->>'s' and post_id=x->>'p' and planet_id=p_data->>'id';
      perform voc_private.galaxy_poke(x->>'s',x->>'p');
    end loop;
    update voc_private.galaxy_planets set near='' where near=p_data->>'id';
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
  voc_private.galaxy_planets_of(text,text) from public,anon,authenticated;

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
end $$;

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
  'доступ',case when (select open from voc_private.galaxy_config where id=1) then 'всем по ссылке: map.html (Республика), map-cis.html (КНС)' else 'закрыта: только владелец' end,
  'расписание',exists(select 1 from cron.job where jobname='voc-galaxy'),
  'правила','планета из рубрики новости → заголовок → лид → текст; ИИ — если планеты нет нигде; новые планеты — только у новых публикаций',
  'новые_планеты_с',(select to_char(new_from at time zone 'Europe/Moscow','DD.MM.YYYY HH24:MI') from voc_private.galaxy_config where id=1),
  'новые_планеты_ищутся_в',(select count(*) from voc_private.galaxy_seen where ai='queued' and force_new)||' публикациях',
  'версия',5) as "карта галактики";
