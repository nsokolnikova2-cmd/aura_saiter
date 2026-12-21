-- Бот КНС для Discord: публикация на сайте КНС «Вестник Независимых Систем» (signal.html) → карточка в канале
-- (рубрика, «Ложь Республики», заголовок, лид, фото, кнопка «Открыть перехват»).
-- Правка публикации → правка сообщения; удаление (или перевод в черновик) → удаление сообщения.
-- Работает так же, как бот «Голоса Корусанта» (news-bot.sql), но отдельно от него: свои таблицы, своя очередь,
-- своя Edge Function `shadow-bot` и свой вебхук (секрет DISCORD_SHADOW_WEBHOOK) — можно в другой канал.
-- Нужен уже установленный cloud/shadow.sql. Публикации, вышедшие до установки, не рассылаются.
-- Пинги (обновление 86): при публикации редактор сам выбирает, какую роль упомянуть (или «без пинга») —
-- из списка ролей, который владелец заполняет на сайте КНС (Редакция → «🔔 Пинги»). Автоперехваты и КНС-версии
-- никого не пингуют. Обновление 90: автопубликации (ежедневный выпуск ИИ и др.) тоже НИКОГО не пингуют — автопингов нет.
-- Тестовое сообщение и правки никого не пингуют.
-- Повторный запуск безопасен: очередь, связи «публикация → сообщение» и настройки сохраняются.
do $$ begin
  if to_regclass('public.voc_shadow_posts') is null then
    raise exception 'Сначала выполните cloud/shadow.sql (сайт КНС «Вестник Независимых Систем»)';
  end if;
end $$;
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

create table if not exists voc_private.shadow_bot_config(
  id int primary key default 1 check (id=1),
  enabled boolean not null default true,
  endpoint text not null default 'https://sjpdmrelfhmjyprtiohb.supabase.co/functions/v1/shadow-bot',
  token text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
  -- Ссылка «Читать в «Вестнике»» / «Открыть перехват» ведёт на signal.html#post=…
  site_url text not null default 'https://voice-of-coruscant.github.io/signal.html',
  -- Шапка над каждой карточкой (# — крупный заголовок Discord; можно вставить эмодзи сервера <a:имя:id>).
  header text not null default E'# ⬢ ВЕСТНИК НЕЗАВИСИМЫХ СИСТЕМ ⬢\n\nНовости, которые Республика стирает из Голонета.',
  bot_name text not null default 'Вестник Независимых Систем',
  avatar_url text not null default 'https://voice-of-coruscant.github.io/assets/cis-bot.png',
  last_error text not null default '',
  updated_at timestamptz not null default now()
);
insert into voc_private.shadow_bot_config(id) values (1) on conflict (id) do nothing;
-- Обновление 84: канал КНС теперь «Вестник Независимых Систем». Старые шапка и имя по умолчанию меняются на новые; свои — не трогаем.
alter table voc_private.shadow_bot_config alter column header set default E'# ⬢ ВЕСТНИК НЕЗАВИСИМЫХ СИСТЕМ ⬢\n\nНовости, которые Республика стирает из Голонета.';
alter table voc_private.shadow_bot_config alter column bot_name set default 'Вестник Независимых Систем';
update voc_private.shadow_bot_config set header=E'# ⬢ ВЕСТНИК НЕЗАВИСИМЫХ СИСТЕМ ⬢\n\nНовости, которые Республика стирает из Голонета.'
  where header=E'# ⬢ ПЕРЕХВАЧЕННЫЕ ДАННЫЕ ⬢\n\nПравда, которую скрывает Республика.';
update voc_private.shadow_bot_config set bot_name='Вестник Независимых Систем' where bot_name='Перехваченные данные';
-- Роль Discord, которую упоминает каждое новое сообщение (id роли; пусто — без упоминания). Правки не пингуют повторно.
alter table voc_private.shadow_bot_config add column if not exists mention_role text not null default '1562842147747659897';
alter table voc_private.shadow_bot_config drop constraint if exists shadow_bot_config_mention_role_check;
alter table voc_private.shadow_bot_config add constraint shadow_bot_config_mention_role_check check (mention_role ~ '^([0-9]{15,25})?$');
-- Обновление 86: роли, которые редактор может выбрать при публикации ([{id,name}], до 10). Роль по умолчанию всегда в списке.
alter table voc_private.shadow_bot_config add column if not exists ping_roles jsonb not null
  default '[{"id":"1562842147747659897","name":"Гражданин Конфедерации"}]';
update voc_private.shadow_bot_config set ping_roles=ping_roles||jsonb_build_array(jsonb_build_object('id',mention_role,'name','Роль КНС'))
  where mention_role<>'' and not exists(select 1 from jsonb_array_elements(ping_roles) r where r->>'id'=mention_role);
-- Обновление 90: автопингов больше нет — роль «для автопубликаций» всегда пустая (роль осталась в списке для выбора редактором).
alter table voc_private.shadow_bot_config alter column mention_role set default '';
update voc_private.shadow_bot_config set mention_role='' where mention_role<>'';
-- Выбор редактора для публикации: null — не выбирали (автопубликация), '' — без пинга, id — эта роль.
alter table public.voc_shadow_posts add column if not exists discord_ping text;
alter table public.voc_shadow_posts drop constraint if exists voc_shadow_posts_discord_ping_check;
alter table public.voc_shadow_posts add constraint voc_shadow_posts_discord_ping_check check (discord_ping is null or discord_ping ~ '^([0-9]{15,25})?$');

create table if not exists voc_private.shadow_bot_queue(
  post_id text primary key,
  action text not null check (action in ('upsert','delete','ping')),
  version bigint not null default 1,
  not_before timestamptz not null default now(),
  locked_until timestamptz,
  attempts int not null default 0,
  last_error text not null default '',
  queued_at timestamptz not null default now()
);
create table if not exists voc_private.shadow_bot_messages(
  post_id text primary key,
  message_id text,                 -- null: публикация была до бота или сообщение удалено в Discord вручную
  sent_hash text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists voc_private.shadow_bot_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  post_id text not null default '',
  result text not null default '',
  detail text not null default ''
);

-- Публикации, которые уже видны на странице, считаются «старыми»: их правки и удаления не трогают Discord.
-- Черновики, ожидающие КНС-версии и отложенные публикации уйдут в канал, когда появятся на странице.
insert into voc_private.shadow_bot_messages(post_id,message_id)
select p.id,null from public.voc_shadow_posts p
where p.status='published' and p.created_at<=now()
  and not exists(select 1 from voc_private.shadow_bot_queue q where q.post_id=p.id)
on conflict (post_id) do nothing;

-- Только поля, видимые в карточке Discord. Правка текста публикации сообщения не трогает.
create or replace function voc_private.shadow_bot_view(p public.voc_shadow_posts) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object('title',p.title,'lead',p.lead,'image',p.image,'rubric',p.rubric,'author',p.author,
    'claim',p.claim,'claimOn',p.claim_on,'claimLabel',p.claim_label,'sourceTitle',p.source_title,
    'status',p.status,'createdAt',p.created_at,'important',p.important,'urgentUntil',p.urgent_until)
$$;

create or replace function voc_private.shadow_bot_enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_id text; v_action text; v_at timestamptz:=now()+interval '15 seconds';
begin
  if not coalesce((select enabled from voc_private.shadow_bot_config where id=1),false) then return null; end if;
  if tg_op='DELETE' then
    v_id:=old.id; v_action:='delete';
  else
    v_id:=new.id;
    if tg_op='UPDATE' and voc_private.shadow_bot_view(old) is not distinct from voc_private.shadow_bot_view(new) then return null; end if;
    if new.status<>'published' then
      -- Черновик / ждёт публикации: на странице не видно. Если сообщение уже было — убрать его.
      if tg_op='INSERT' then return null; end if;
      if old.status<>'published' and not exists(select 1 from voc_private.shadow_bot_queue where post_id=v_id) then return null; end if;
      v_action:='delete';
    else
      v_action:='upsert';
      -- Отложенная публикация уходит в канал, когда реально появится на странице.
      v_at:=greatest(v_at,new.created_at+interval '1 second');
    end if;
  end if;
  insert into voc_private.shadow_bot_queue as q(post_id,action,not_before,queued_at)
  values(v_id,v_action,v_at,now())
  on conflict (post_id) do update set action=excluded.action,version=q.version+1,not_before=excluded.not_before,
    attempts=0,last_error='',queued_at=excluded.queued_at;
  return null;
exception when others then
  -- Бот никогда не должен мешать сохранению публикации.
  raise warning 'shadow bot: изменение не поставлено в очередь (%)',sqlerrm;
  return null;
end $$;
drop trigger if exists voc_shadow_bot_posts on public.voc_shadow_posts;
create trigger voc_shadow_bot_posts after insert or update or delete on public.voc_shadow_posts
for each row execute function voc_private.shadow_bot_enqueue();

-- Отложенные публикации (время выхода перенесли вперёд): ждать до времени выхода, не будить функцию зря.
create or replace function voc_private.shadow_bot_defer() returns void
language sql security definer set search_path='' as $$
  update voc_private.shadow_bot_queue q set not_before=p.created_at+interval '1 second'
  from public.voc_shadow_posts p
  where p.id=q.post_id and q.action='upsert' and p.status='published' and p.created_at>now() and q.not_before<=p.created_at;
$$;

-- Ссылка «на карте» для карточки (обновление 94): планета публикации с Карты Галактики (cloud/galaxy.sql) или просто карта.
-- Карта не установлена — null (функция бота покажет общую ссылку на карту КНС); карта закрыта владельцем — {"off":true}.
create or replace function voc_private.shadow_bot_map(p_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v jsonb;
begin
  if to_regprocedure('voc_private.galaxy_map_link(text,text)') is null then return null; end if;
  execute 'select voc_private.galaxy_map_link(''cis'',$1)' into v using p_id;
  return v;
exception when others then return null;
end $$;
revoke all on function voc_private.shadow_bot_map(text) from public,anon,authenticated;

-- Вызывается только Edge Function (service_role) с закрытым токеном из shadow_bot_config.
create or replace function public.voc_shadow_bot(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare c voc_private.shadow_bot_config; jobs jsonb; q voc_private.shadow_bot_queue;
  pid text:=p_data->>'postId'; outcome text:=p_data->>'result'; wait_s int; finished int;
begin
  select * into c from voc_private.shadow_bot_config where id=1;
  if c.id is null or length(coalesce(p_data->>'token',''))<32 or p_data->>'token' is distinct from c.token then
    raise exception 'SHADOW_BOT_FORBIDDEN';
  end if;
  if p_action='claim' then
    perform voc_private.shadow_bot_defer();
    -- Карта сначала раскладывает свежие публикации по планетам — тогда кнопка «на карте» есть уже в первом сообщении.
    if to_regprocedure('voc_private.galaxy_scan()') is not null then
      begin execute 'select voc_private.galaxy_scan()'; exception when others then raise warning 'shadow bot: карта не ответила (%)',sqlerrm; end;
    end if;
    with picked as (
      select q2.post_id from voc_private.shadow_bot_queue q2
      where q2.not_before<=now() and (q2.locked_until is null or q2.locked_until<now())
      order by q2.queued_at limit least(greatest(coalesce((p_data->>'limit')::int,5),1),10)
      for update skip locked
    ), locked as (
      update voc_private.shadow_bot_queue q3 set locked_until=now()+interval '2 minutes'
      from picked where q3.post_id=picked.post_id returning q3.*
    )
    select coalesce(jsonb_agg(jsonb_build_object('postId',l.post_id,'action',l.action,'version',l.version,
        'known',m.post_id is not null,'messageId',m.message_id,'sentHash',coalesce(m.sent_hash,''),
        -- Публикация уходит, только если она сейчас видна на странице; иначе (удалена/черновик) — убрать сообщение.
        'post',case when l.action='upsert' then (
          select jsonb_build_object('title',p.title,'lead',p.lead,'image',p.image,'author',p.author,
            'claim',p.claim,'claimOn',coalesce(p.claim_on,false),'claimLabel',p.claim_label,'sourceTitle',p.source_title,
            'createdAt',(extract(epoch from p.created_at)*1000)::bigint,'important',p.important,
            'urgent',coalesce(p.urgent_until>now(),false),
            -- Перехват у Республики (автоперехват, КНС-версия, ручной перехват) или новость редакции.
            'intercepted',(coalesce(p.origin,'') in ('intercept','twin') or p.source_id is not null),
            -- Кого упомянуть в новом сообщении: только роль, которую редактор сам выбрал при публикации (и она в списке).
            -- Автоперехваты, КНС-версии и автопубликации (выбора не было) — никого. '' — без пинга.
            'mention',case
              when p.discord_ping is not null and p.discord_ping<>''
                and exists(select 1 from jsonb_array_elements(c.ping_roles) x where x->>'id'=p.discord_ping) then p.discord_ping
              else '' end,
            'rubric',(select jsonb_build_object('id',r.id,'name',r.name,'icon',r.icon,'color',r.color,'kind',r.kind)
              from voc_private.shadow_rubrics r where r.id=p.rubric))
          from public.voc_shadow_posts p where p.id=l.post_id and p.status='published' and p.created_at<=now()) end,
        'map',case when l.action='upsert' then voc_private.shadow_bot_map(l.post_id) end)
        order by l.queued_at),'[]')
      into jobs from locked l left join voc_private.shadow_bot_messages m on m.post_id=l.post_id;
    return jsonb_build_object('enabled',c.enabled,'siteUrl',c.site_url,'header',c.header,'botName',c.bot_name,
      'avatarUrl',c.avatar_url,'mentionRole','','jobs',jobs);
  elsif p_action='note' then
    update voc_private.shadow_bot_config set last_error=left(coalesce(p_data->>'error',''),500),updated_at=now() where id=1;
    return jsonb_build_object('ok',true);
  elsif p_action<>'done' then
    raise exception 'SHADOW_BOT_ACTION';
  end if;
  select * into q from voc_private.shadow_bot_queue where post_id=pid for update;
  if not found then return jsonb_build_object('ok',true,'stale',true); end if;
  if outcome='created' then
    if coalesce(p_data->>'messageId','') !~ '^[0-9]{15,25}$' then raise exception 'SHADOW_BOT_MESSAGE_ID'; end if;
    insert into voc_private.shadow_bot_messages(post_id,message_id,sent_hash) values(pid,p_data->>'messageId',coalesce(p_data->>'hash',''))
    on conflict (post_id) do update set message_id=excluded.message_id,sent_hash=excluded.sent_hash,updated_at=now();
  elsif outcome='edited' then
    update voc_private.shadow_bot_messages set sent_hash=coalesce(p_data->>'hash',''),updated_at=now() where post_id=pid;
  elsif outcome='deleted' then
    delete from voc_private.shadow_bot_messages where post_id=pid;
  elsif outcome='forget' then
    update voc_private.shadow_bot_messages set message_id=null,updated_at=now() where post_id=pid;
  elsif outcome='retry' then
    if q.attempts>=11 then
      delete from voc_private.shadow_bot_queue where post_id=pid;
      insert into voc_private.shadow_bot_log(post_id,result,detail) values(pid,'failed',left(coalesce(p_data->>'error',''),500));
      return jsonb_build_object('ok',true,'dropped',true);
    end if;
    wait_s:=greatest(coalesce((p_data->>'retryAfter')::int,0),least(30*power(2,q.attempts)::int,3600));
    update voc_private.shadow_bot_queue set attempts=attempts+1,locked_until=null,not_before=now()+make_interval(secs=>wait_s),
      last_error=left(coalesce(p_data->>'error',''),500) where post_id=pid;
    insert into voc_private.shadow_bot_log(post_id,result,detail) values(pid,'retry',left(coalesce(p_data->>'error',''),500));
    return jsonb_build_object('ok',true,'retryIn',wait_s);
  elsif outcome is distinct from 'skipped' then
    raise exception 'SHADOW_BOT_RESULT';
  end if;
  insert into voc_private.shadow_bot_log(post_id,result,detail) values(pid,outcome,left(coalesce(p_data->>'detail',''),500));
  delete from voc_private.shadow_bot_log where id<(select max(id)-300 from voc_private.shadow_bot_log);
  -- Публикацию успели изменить ещё раз, пока шла отправка: оставить в очереди (уйдёт правкой).
  delete from voc_private.shadow_bot_queue where post_id=pid and version=coalesce((p_data->>'version')::bigint,-1);
  get diagnostics finished=row_count;
  if finished=0 then update voc_private.shadow_bot_queue set locked_until=null where post_id=pid; end if;
  update voc_private.shadow_bot_config set last_error='' where id=1 and last_error<>'';
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.voc_shadow_bot(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_shadow_bot(text,jsonb) to service_role;

-- Сайт КНС: список ролей для пинга, публикация с выбранной ролью, настройка списка (владелец).
create or replace function public.voc_shadow_ping(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); c voc_private.shadow_bot_config; v_ping text; v_roles jsonb; v_default text; v_res jsonb; v_id text; v_bad int;
begin
  if not voc_private.shadow_can_edit(u) then raise exception 'SHADOW_EDITOR_REQUIRED'; end if;
  select * into c from voc_private.shadow_bot_config where id=1;
  if p_action='roles' then
    return jsonb_build_object('enabled',c.enabled,'roles',c.ping_roles,'defaultRole','','isOwner',coalesce(u=voc_private.shadow_owner(),false));
  elsif p_action='publish' then
    if jsonb_typeof(p_data->'post') is distinct from 'object' then raise exception 'SHADOW_ACTION'; end if;
    v_ping:=p_data->>'ping';
    if v_ping is null or (v_ping<>'' and not exists(select 1 from jsonb_array_elements(c.ping_roles) r where r->>'id'=v_ping)) then
      raise exception 'SHADOW_PING_ROLE';
    end if;
    -- Та же проверка и то же сохранение, что у обычной кнопки; выбор пинга — в той же транзакции.
    v_res:=public.voc_shadow('save',p_data->'post');
    v_id:=v_res->'post'->>'id';
    -- Выбор относится только к первому сообщению: уже отправленное сообщение правки не пингуют.
    if not exists(select 1 from voc_private.shadow_bot_messages m where m.post_id=v_id and m.message_id is not null) then
      update public.voc_shadow_posts set discord_ping=v_ping where id=v_id;
    end if;
    return v_res||jsonb_build_object('ping',v_ping);
  elsif p_action='roles_save' then
    if u is distinct from voc_private.shadow_owner() then raise exception 'SHADOW_OWNER_REQUIRED'; end if;
    -- Автопингов нет: роль «для автопубликаций» не сохраняется (поле defaultRole старой страницы игнорируется).
    v_roles:=p_data->'roles'; v_default:='';
    if jsonb_typeof(v_roles) is distinct from 'array' or jsonb_array_length(v_roles)>10 then raise exception 'SHADOW_PING_ROLES'; end if;
    select count(*) into v_bad from jsonb_array_elements(v_roles) r
      where jsonb_typeof(r) is distinct from 'object' or coalesce(r->>'id','') !~ '^[0-9]{15,25}$'
        or char_length(btrim(coalesce(r->>'name',''))) not between 1 and 60 or coalesce(r->>'name','') ~ '[[:cntrl:]]';
    if v_bad>0 or (select count(distinct r->>'id') from jsonb_array_elements(v_roles) r)<>jsonb_array_length(v_roles) then raise exception 'SHADOW_PING_ROLES'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',r->>'id','name',btrim(r->>'name')) order by n),'[]') into v_roles
      from jsonb_array_elements(v_roles) with ordinality as q(r,n);
    if v_default<>'' and not exists(select 1 from jsonb_array_elements(v_roles) r where r->>'id'=v_default) then raise exception 'SHADOW_PING_ROLE'; end if;
    update voc_private.shadow_bot_config set ping_roles=v_roles,mention_role=v_default,updated_at=now() where id=1;
    return jsonb_build_object('enabled',c.enabled,'roles',v_roles,'defaultRole',v_default,'isOwner',true);
  end if;
  raise exception 'SHADOW_ACTION';
end $$;
revoke all on function public.voc_shadow_ping(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_shadow_ping(text,jsonb) to authenticated;

-- Будильник: вызывает Edge Function только когда в очереди есть готовая работа.
create or replace function voc_private.shadow_bot_tick() returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.shadow_bot_config;
begin
  select * into c from voc_private.shadow_bot_config where id=1;
  if c.id is null or not c.enabled then return; end if;
  perform voc_private.shadow_bot_defer();
  if not exists(select 1 from voc_private.shadow_bot_queue where not_before<=now() and (locked_until is null or locked_until<now())) then return; end if;
  perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('token',c.token),
    headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=20000);
end $$;

-- Для владельца в SQL Editor: тестовое сообщение и состояние бота.
create or replace function voc_private.shadow_bot_ping() returns text
language plpgsql security definer set search_path='' as $$
begin
  insert into voc_private.shadow_bot_queue as q(post_id,action,not_before) values('__ping__','ping',now())
  on conflict (post_id) do update set action='ping',version=q.version+1,not_before=now(),attempts=0,locked_until=null;
  return 'Тестовое сообщение поставлено в очередь: оно появится в канале КНС в течение ~30 секунд.';
end $$;
create or replace function voc_private.shadow_bot_status() returns jsonb
language plpgsql security definer set search_path='' as $$
declare c voc_private.shadow_bot_config; scheduled boolean:=false;
begin
  select * into c from voc_private.shadow_bot_config where id=1;
  if to_regclass('cron.job') is not null then
    execute 'select exists(select 1 from cron.job where jobname=''voc-shadow-bot'' and active)' into scheduled;
  end if;
  return jsonb_build_object(
    'включён',c.enabled,
    'расписание',scheduled,
    'в_очереди',(select count(*) from voc_private.shadow_bot_queue),
    'отправлено_сообщений',(select count(*) from voc_private.shadow_bot_messages where message_id is not null),
    'последняя_ошибка',nullif(trim(coalesce(c.last_error,'')||' '||coalesce((select last_error from voc_private.shadow_bot_queue where last_error<>'' order by queued_at desc limit 1),'')),''),
    'последние_события',(select coalesce(jsonb_agg(jsonb_build_object('когда',to_char(l.at at time zone 'Europe/Moscow','DD.MM HH24:MI:SS'),'публикация',l.post_id,'итог',l.result,'детали',l.detail) order by l.id desc),'[]')
      from (select * from voc_private.shadow_bot_log order by id desc limit 10) l));
end $$;
revoke all on function voc_private.shadow_bot_ping() from public,anon,authenticated;
revoke all on function voc_private.shadow_bot_status() from public,anon,authenticated;

-- SCHEDULER-BEGIN: pg_net + pg_cron (уже используются ИИ-редакцией и ботом новостей).
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('voc-shadow-bot','20 seconds','select voc_private.shadow_bot_tick();');
commit;

-- Итог установки: должно быть «включён: true» и «расписание: true».
select voc_private.shadow_bot_status() as "бот КНС";
