-- Бот новостей для Discord: публикация на сайте → карточка в канале (заголовок, лид, обложка);
-- правка поста → правка сообщения; удаление поста → удаление сообщения.
-- Сайт (HTML/JS) не меняется. Работает в Supabase: триггер ставит изменения в очередь, задание
-- pg_cron раз в 20 секунд будит Edge Function `news-bot`, которая и общается с Discord через вебхук
-- (секрет DISCORD_NEWS_WEBHOOK). Посты, существовавшие до установки, не рассылаются.
-- Повторный запуск безопасен: очередь, связи «пост → сообщение» и настройки сохраняются.
-- Имена отличаются от старой интеграции (disable-discord.sql её не затрагивает).
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

create table if not exists voc_private.news_bot_config(
  id int primary key default 1 check (id=1),
  enabled boolean not null default true,
  endpoint text not null default 'https://sjpdmrelfhmjyprtiohb.supabase.co/functions/v1/news-bot',
  token text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
  site_url text not null default 'https://voice-of-coruscant.github.io/',
  -- Метки, при которых новое сообщение упоминает @here (по умолчанию «Горячая новость»).
  mention_priorities text[] not null default array['urgent'],
  last_error text not null default '',
  updated_at timestamptz not null default now()
);
insert into voc_private.news_bot_config(id) values (1) on conflict (id) do nothing;

create table if not exists voc_private.news_bot_queue(
  article_id text primary key,
  action text not null check (action in ('upsert','delete','ping')),
  version bigint not null default 1,
  not_before timestamptz not null default now(),
  locked_until timestamptz,
  attempts int not null default 0,
  last_error text not null default '',
  queued_at timestamptz not null default now()
);
create table if not exists voc_private.news_bot_messages(
  article_id text primary key,
  message_id text,                 -- null: пост был до бота или сообщение удалено в Discord вручную
  sent_hash text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists voc_private.news_bot_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  article_id text not null default '',
  result text not null default '',
  detail text not null default ''
);

-- Посты, которые уже есть на сайте, считаются «старыми»: их правки и удаления не трогают Discord.
insert into voc_private.news_bot_messages(article_id,message_id)
select a.key,null from public.voc_room r,
  jsonb_each(case when jsonb_typeof(r.state->'articles')='object' then r.state->'articles' else '{}' end) a
where r.id=1 and not exists(select 1 from voc_private.news_bot_queue q where q.article_id=a.key)
on conflict (article_id) do nothing;

-- Только поля, видимые в карточке Discord. Правка текста статьи сообщения не трогает.
create or replace function voc_private.news_bot_view(a jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object('title',a->'title','lead',a->'lead','bannerImage',a->'bannerImage','sectionId',a->'sectionId',
    'categoryLine',a->'categoryLine','newsPriority',a->'newsPriority','aiGenerated',a->'aiGenerated',
    'bylineMode',a->'bylineMode','author',a->'author','createdAt',a->'createdAt')
$$;

create or replace function voc_private.news_bot_enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not coalesce((select enabled from voc_private.news_bot_config where id=1),false) then return null; end if;
  insert into voc_private.news_bot_queue as q(article_id,action,not_before,queued_at)
  select coalesce(n.key,o.key),case when n.key is null then 'delete' else 'upsert' end,
    -- 15 секунд на мгновенные исправления опечаток: в канал уходит уже исправленная версия.
    now()+interval '15 seconds',now()
  from jsonb_each(case when jsonb_typeof(old.state->'articles')='object' then old.state->'articles' else '{}' end) o
  full join jsonb_each(case when jsonb_typeof(new.state->'articles')='object' then new.state->'articles' else '{}' end) n on n.key=o.key
  where o.value is distinct from n.value
    and (n.key is null or o.key is null or voc_private.news_bot_view(o.value) is distinct from voc_private.news_bot_view(n.value))
  on conflict (article_id) do update set action=excluded.action,version=q.version+1,not_before=excluded.not_before,
    attempts=0,last_error='',queued_at=excluded.queued_at;
  return null;
exception when others then
  -- Бот никогда не должен мешать сохранению сайта.
  raise warning 'news bot: изменение не поставлено в очередь (%)',sqlerrm;
  return null;
end $$;
drop trigger if exists voc_news_bot_posts on public.voc_room;
create trigger voc_news_bot_posts after update of state on public.voc_room
for each row when (old.state->'articles' is distinct from new.state->'articles')
execute function voc_private.news_bot_enqueue();

-- Ссылка «на карте» для карточки (обновление 94): планета новости с Карты Галактики (cloud/galaxy.sql) или просто карта.
-- Карта не установлена — null (функция бота покажет общую ссылку на карту); карта закрыта владельцем — {"off":true}.
create or replace function voc_private.news_bot_map(p_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v jsonb;
begin
  if to_regprocedure('voc_private.galaxy_map_link(text,text)') is null then return null; end if;
  execute 'select voc_private.galaxy_map_link(''voc'',$1)' into v using p_id;
  return v;
exception when others then return null;
end $$;
revoke all on function voc_private.news_bot_map(text) from public,anon,authenticated;

-- Вызывается только Edge Function (service_role) с закрытым токеном из news_bot_config.
create or replace function public.voc_news_bot(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare c voc_private.news_bot_config; r public.voc_room; jobs jsonb; q voc_private.news_bot_queue;
  aid text:=p_data->>'articleId'; outcome text:=p_data->>'result'; wait_s int; finished int;
begin
  select * into c from voc_private.news_bot_config where id=1;
  if c.id is null or length(coalesce(p_data->>'token',''))<32 or p_data->>'token' is distinct from c.token then
    raise exception 'NEWS_BOT_FORBIDDEN';
  end if;
  if p_action='claim' then
    -- Карта сначала раскладывает свежие публикации по планетам — тогда кнопка «на карте» есть уже в первом сообщении.
    if to_regprocedure('voc_private.galaxy_scan()') is not null then
      begin execute 'select voc_private.galaxy_scan()'; exception when others then raise warning 'news bot: карта не ответила (%)',sqlerrm; end;
    end if;
    select * into r from public.voc_room where id=1;
    with picked as (
      select q2.article_id from voc_private.news_bot_queue q2
      where q2.not_before<=now() and (q2.locked_until is null or q2.locked_until<now())
      order by q2.queued_at limit least(greatest(coalesce((p_data->>'limit')::int,5),1),10)
      for update skip locked
    ), locked as (
      update voc_private.news_bot_queue q3 set locked_until=now()+interval '2 minutes'
      from picked where q3.article_id=picked.article_id returning q3.*
    )
    select coalesce(jsonb_agg(jsonb_build_object('articleId',l.article_id,'action',l.action,'version',l.version,
        'known',m.article_id is not null,'messageId',m.message_id,'sentHash',coalesce(m.sent_hash,''),
        'article',case when l.action='upsert' then r.state->'articles'->l.article_id end,
        'map',case when l.action='upsert' then voc_private.news_bot_map(l.article_id) end) order by l.queued_at),'[]')
      into jobs from locked l left join voc_private.news_bot_messages m on m.article_id=l.article_id;
    return jsonb_build_object('enabled',c.enabled,'siteUrl',c.site_url,'mentionPriorities',to_jsonb(c.mention_priorities),
      'navItems',coalesce(r.state->'navItems','[]'),'eventLabels',r.state->'eventLabels','jobs',jobs);
  elsif p_action='note' then
    update voc_private.news_bot_config set last_error=left(coalesce(p_data->>'error',''),500),updated_at=now() where id=1;
    return jsonb_build_object('ok',true);
  elsif p_action<>'done' then
    raise exception 'NEWS_BOT_ACTION';
  end if;
  select * into q from voc_private.news_bot_queue where article_id=aid for update;
  if not found then return jsonb_build_object('ok',true,'stale',true); end if;
  if outcome='created' then
    if coalesce(p_data->>'messageId','') !~ '^[0-9]{15,25}$' then raise exception 'NEWS_BOT_MESSAGE_ID'; end if;
    insert into voc_private.news_bot_messages(article_id,message_id,sent_hash) values(aid,p_data->>'messageId',coalesce(p_data->>'hash',''))
    on conflict (article_id) do update set message_id=excluded.message_id,sent_hash=excluded.sent_hash,updated_at=now();
  elsif outcome='edited' then
    update voc_private.news_bot_messages set sent_hash=coalesce(p_data->>'hash',''),updated_at=now() where article_id=aid;
  elsif outcome='deleted' then
    delete from voc_private.news_bot_messages where article_id=aid;
  elsif outcome='forget' then
    update voc_private.news_bot_messages set message_id=null,updated_at=now() where article_id=aid;
  elsif outcome='retry' then
    if q.attempts>=11 then
      delete from voc_private.news_bot_queue where article_id=aid;
      insert into voc_private.news_bot_log(article_id,result,detail) values(aid,'failed',left(coalesce(p_data->>'error',''),500));
      return jsonb_build_object('ok',true,'dropped',true);
    end if;
    wait_s:=greatest(coalesce((p_data->>'retryAfter')::int,0),least(30*power(2,q.attempts)::int,3600));
    update voc_private.news_bot_queue set attempts=attempts+1,locked_until=null,not_before=now()+make_interval(secs=>wait_s),
      last_error=left(coalesce(p_data->>'error',''),500) where article_id=aid;
    insert into voc_private.news_bot_log(article_id,result,detail) values(aid,'retry',left(coalesce(p_data->>'error',''),500));
    return jsonb_build_object('ok',true,'retryIn',wait_s);
  elsif outcome is distinct from 'skipped' then
    raise exception 'NEWS_BOT_RESULT';
  end if;
  insert into voc_private.news_bot_log(article_id,result,detail) values(aid,outcome,left(coalesce(p_data->>'detail',''),500));
  delete from voc_private.news_bot_log where id<(select max(id)-300 from voc_private.news_bot_log);
  -- Пост успели изменить ещё раз, пока шла отправка: оставить в очереди (уйдёт правкой).
  delete from voc_private.news_bot_queue where article_id=aid and version=coalesce((p_data->>'version')::bigint,-1);
  get diagnostics finished=row_count;
  if finished=0 then update voc_private.news_bot_queue set locked_until=null where article_id=aid; end if;
  update voc_private.news_bot_config set last_error='' where id=1 and last_error<>'';
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.voc_news_bot(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_news_bot(text,jsonb) to service_role;

-- Будильник: вызывает Edge Function только когда в очереди есть готовая работа.
create or replace function voc_private.news_bot_tick() returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.news_bot_config;
begin
  select * into c from voc_private.news_bot_config where id=1;
  if c.id is null or not c.enabled then return; end if;
  if not exists(select 1 from voc_private.news_bot_queue where not_before<=now() and (locked_until is null or locked_until<now())) then return; end if;
  perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('token',c.token),
    headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=20000);
end $$;

-- Для владельца в SQL Editor: тестовое сообщение и состояние бота.
create or replace function voc_private.news_bot_ping() returns text
language plpgsql security definer set search_path='' as $$
begin
  insert into voc_private.news_bot_queue as q(article_id,action,not_before) values('__ping__','ping',now())
  on conflict (article_id) do update set action='ping',version=q.version+1,not_before=now(),attempts=0,locked_until=null;
  return 'Тестовое сообщение поставлено в очередь: оно появится в канале в течение ~30 секунд.';
end $$;
create or replace function voc_private.news_bot_status() returns jsonb
language plpgsql security definer set search_path='' as $$
declare c voc_private.news_bot_config; scheduled boolean:=false;
begin
  select * into c from voc_private.news_bot_config where id=1;
  if to_regclass('cron.job') is not null then
    execute 'select exists(select 1 from cron.job where jobname=''voc-news-bot'' and active)' into scheduled;
  end if;
  return jsonb_build_object(
    'включён',c.enabled,
    'расписание',scheduled,
    'в_очереди',(select count(*) from voc_private.news_bot_queue),
    'отправлено_сообщений',(select count(*) from voc_private.news_bot_messages where message_id is not null),
    'последняя_ошибка',nullif(trim(coalesce(c.last_error,'')||' '||coalesce((select last_error from voc_private.news_bot_queue where last_error<>'' order by queued_at desc limit 1),'')),''),
    'последние_события',(select coalesce(jsonb_agg(jsonb_build_object('когда',to_char(l.at at time zone 'Europe/Moscow','DD.MM HH24:MI:SS'),'пост',l.article_id,'итог',l.result,'детали',l.detail) order by l.id desc),'[]')
      from (select * from voc_private.news_bot_log order by id desc limit 10) l));
end $$;
revoke all on function voc_private.news_bot_ping() from public,anon,authenticated;
revoke all on function voc_private.news_bot_status() from public,anon,authenticated;

-- SCHEDULER-BEGIN: pg_net + pg_cron (уже используются ИИ-редакцией).
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('voc-news-bot','20 seconds','select voc_private.news_bot_tick();');
commit;

-- Итог установки: должно быть «включён: true» и «расписание: true».
select voc_private.news_bot_status() as "бот новостей";
