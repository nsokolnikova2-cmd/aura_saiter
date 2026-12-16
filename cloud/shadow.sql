-- «Перехваченные данные» — теневая (взломанная КНС) версия сайта по отдельной ссылке signal.html.
-- Читают все, у кого есть ссылка. Пишут и правят: владелец сайта и люди, которых он добавил.
-- ИИ-перехват: новые публикации «Голоса Корусанта» про войну/политику переписываются в пользу КНС
-- и публикуются сразу; фото — то же, что у оригинала. ИИ — тот же Cloudflare Workers AI, что у ИИ-редакции.
-- Обычный сайт и его публикации этот файл не меняет. Повторный запуск безопасен (данные сохраняются).
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

create table if not exists public.voc_shadow_posts(
  id text primary key,
  rubric text not null check (rubric in ('win','shame','tx')),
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
  ai_enabled boolean not null default true,
  topics text[] not null default array['war','politics','aftermath'],
  daily_limit int not null default 10 check (daily_limit between 1 and 30),
  endpoint text not null default 'https://sjpdmrelfhmjyprtiohb.supabase.co/functions/v1/shadow-ai',
  token text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
  site_url text not null default 'https://voice-of-coruscant.github.io/',
  last_error text not null default '',
  updated_at timestamptz not null default now()
);
insert into voc_private.shadow_config(id) values(1) on conflict (id) do nothing;
create table if not exists voc_private.shadow_queue(
  article_id text primary key,
  force boolean not null default false,
  not_before timestamptz not null default now(),
  locked_until timestamptz,
  attempts int not null default 0,
  last_error text not null default '',
  queued_at timestamptz not null default now()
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
-- Фото оригинала: только https-адреса (или картинки самого сайта); встроенные data:-картинки не копируются.
create or replace function voc_private.shadow_image(v text,site text) returns text
language sql immutable set search_path='' as $$
  select case when char_length(v)<=2000 and v ~ '^https://[^\s]+$' then v
    when v ~ '^assets/[A-Za-z0-9._/-]{1,200}$' then site||v else '' end
$$;
create or replace function voc_private.shadow_post_json(p public.voc_shadow_posts,full_text boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.id,'rubric',p.rubric,'title',p.title,'lead',p.lead,'image',p.image,'author',p.author,
    'ai',p.ai,'sourceId',p.source_id,'createdAt',voc_private.shadow_ms(p.created_at),'updatedAt',voc_private.shadow_ms(p.updated_at),
    'revision',p.revision)
  || case when full_text then jsonb_build_object('body',p.body,'sourceTitle',p.source_title,'sourceLead',p.source_lead) else '{}'::jsonb end
$$;
-- Метка публикации сайта: раздел (из меню) или строка рубрики.
create or replace function voc_private.shadow_label(a jsonb,nav jsonb) returns text
language sql stable set search_path='' as $$
  select upper(coalesce(
    (select n->>'label' from jsonb_array_elements(case when jsonb_typeof(nav)='array' then nav else '[]' end) n
      where n->>'id'=a->>'sectionId' and n->>'id' not in ('main','archive') limit 1),
    nullif(btrim(split_part(coalesce(a->>'categoryLine',''),'|',1)),''),'НОВОСТИ'))
$$;

-- Новые публикации сайта → очередь ИИ (через 30 секунд, чтобы успели поправить опечатки).
create or replace function voc_private.shadow_enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from voc_private.shadow_queue q
  where q.locked_until is null and not coalesce(jsonb_typeof(new.state->'articles')='object' and new.state->'articles' ? q.article_id,false);
  if not coalesce((select ai_enabled from voc_private.shadow_config where id=1),false) then return null; end if;
  insert into voc_private.shadow_queue(article_id,not_before)
  select n.key,now()+interval '30 seconds'
  from jsonb_each(case when jsonb_typeof(new.state->'articles')='object' then new.state->'articles' else '{}' end) n
  where not coalesce(jsonb_typeof(old.state->'articles')='object' and old.state->'articles' ? n.key,false)
    and not exists(select 1 from public.voc_shadow_posts s where s.source_id=n.key)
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
  c voc_private.shadow_config; r public.voc_room; p public.voc_shadow_posts; q voc_private.shadow_queue;
  v_offset int; v_rubric text; v_list jsonb; v_more boolean; v_id text; v_title text; v_lead text; v_body text;
  v_image text; v_author text; v_source text; v_art jsonb; v_target uuid; v_name text; v_today int; v_left int;
  v_wait int; v_topics text[];
begin
  select * into c from voc_private.shadow_config where id=1;
  -- Служебные действия Edge Function shadow-ai: только service_role и закрытый токен из shadow_config.
  if p_action in ('ai_claim','ai_done','ai_note') then
    if length(coalesce(p_data->>'token',''))<32 or p_data->>'token' is distinct from c.token then raise exception 'SHADOW_FORBIDDEN'; end if;
    if p_action='ai_note' then
      update voc_private.shadow_config set last_error=left(coalesce(p_data->>'error',''),500),updated_at=now() where id=1;
      return jsonb_build_object('ok',true);
    end if;
    select * into r from public.voc_room where id=1;
    if p_action='ai_claim' then
      select count(*) into v_today from public.voc_shadow_posts where ai and created_at>=voc_private.shadow_day_start();
      v_left:=c.daily_limit-v_today;
      if not c.ai_enabled or v_left<=0 then
        return jsonb_build_object('enabled',c.ai_enabled,'limitReached',v_left<=0,'jobs','[]'::jsonb);
      end if;
      with picked as (
        select q2.article_id from voc_private.shadow_queue q2
        where q2.not_before<=now() and (q2.locked_until is null or q2.locked_until<now())
        order by q2.queued_at limit 1 for update skip locked
      ), locked as (
        update voc_private.shadow_queue q3 set locked_until=now()+interval '3 minutes'
        from picked where q3.article_id=picked.article_id returning q3.*
      )
      select coalesce(jsonb_agg(jsonb_build_object('articleId',l.article_id,'force',l.force,'attempts',l.attempts,
          'label',voc_private.shadow_label(r.state->'articles'->l.article_id,r.state->'navItems'),
          'article',r.state->'articles'->l.article_id) order by l.queued_at),'[]')
        into v_list from locked l;
      return jsonb_build_object('enabled',true,'topics',to_jsonb(c.topics),'jobs',v_list);
    end if;
    -- ai_done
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
      v_body:=btrim(coalesce(p_data#>>'{post,body}','')); v_rubric:=p_data#>>'{post,rubric}';
      if coalesce(v_rubric,'') not in ('win','shame','tx') or char_length(v_title) not between 3 and 180 or char_length(v_lead)>800 or char_length(v_body)>12000 then
        raise exception 'SHADOW_AI_INVALID';
      end if;
      if v_art is not null and not exists(select 1 from public.voc_shadow_posts where source_id=v_id and ai) then
        insert into public.voc_shadow_posts(id,rubric,title,lead,body,image,author,source_id,source_title,source_lead,ai)
        values('sh-'||replace(gen_random_uuid()::text,'-',''),v_rubric,v_title,v_lead,v_body,
          voc_private.shadow_image(v_art->>'bannerImage',c.site_url),'ИИ-перехват КНС',v_id,
          left(coalesce(v_art->>'title',''),300),left(voc_private.shadow_plain(v_art->>'lead'),1000),true);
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
  if p_action='feed' then
    v_offset:=least(greatest(coalesce((p_data->>'offset')::int,0),0),100000);
    v_rubric:=nullif(p_data->>'rubric','');
    select coalesce(jsonb_agg(voc_private.shadow_post_json(x,false) order by x.created_at desc,x.id),'[]') into v_list
    from (select * from public.voc_shadow_posts where v_rubric is null or rubric=v_rubric
          order by created_at desc,id limit 24 offset v_offset) x;
    v_more:=(select count(*) from public.voc_shadow_posts where v_rubric is null or rubric=v_rubric)>v_offset+24;
    return jsonb_build_object('posts',v_list,'more',v_more,'canEdit',v_edit,'isOwner',v_is_owner,'version',1);
  elsif p_action='get' then
    select * into p from public.voc_shadow_posts where id=p_data->>'id';
    if not found then raise exception 'SHADOW_NOT_FOUND'; end if;
    return jsonb_build_object('post',voc_private.shadow_post_json(p,true),'canEdit',v_edit,'siteUrl',c.site_url);
  end if;

  if not v_edit then raise exception 'SHADOW_EDITOR_REQUIRED'; end if;
  select * into r from public.voc_room where id=1;
  if p_action='republic' then
    v_offset:=least(greatest(coalesce((p_data->>'offset')::int,0),0),100000);
    select coalesce(jsonb_agg(jsonb_build_object('id',a.key,'title',coalesce(a.value->>'title',''),
        'lead',left(voc_private.shadow_plain(a.value->>'lead'),400),'image',voc_private.shadow_image(a.value->>'bannerImage',c.site_url),
        'label',voc_private.shadow_label(a.value,r.state->'navItems'),'createdAt',a.value->'createdAt',
        'intercepted',exists(select 1 from public.voc_shadow_posts s where s.source_id=a.key),
        'queued',exists(select 1 from voc_private.shadow_queue s where s.article_id=a.key))
        order by coalesce((a.value->>'createdAt')::numeric,0) desc,a.key),'[]') into v_list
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
      'image',voc_private.shadow_image(v_art->>'bannerImage',c.site_url),'label',voc_private.shadow_label(v_art,r.state->'navItems'));
  elsif p_action='save' then
    v_rubric:=p_data->>'rubric'; v_title:=btrim(coalesce(p_data->>'title','')); v_lead:=btrim(coalesce(p_data->>'lead',''));
    v_body:=btrim(coalesce(p_data->>'body','')); v_image:=btrim(coalesce(p_data->>'image',''));
    v_author:=coalesce(nullif(btrim(coalesce(p_data->>'author','')),''),'Теневой редактор');
    if v_rubric is null or v_rubric not in ('win','shame','tx') then raise exception 'SHADOW_INVALID_RUBRIC'; end if;
    if char_length(v_title) not between 3 and 180 or char_length(v_lead)>800 or char_length(v_body)>12000 or char_length(v_author)>60
      or v_title ~ '[[:cntrl:]]' or v_author ~ '[[:cntrl:]]' then raise exception 'SHADOW_INVALID_TEXT'; end if;
    if v_image<>'' and (char_length(v_image)>2000 or v_image !~ '^https://[^\s]+$') then raise exception 'SHADOW_INVALID_IMAGE'; end if;
    if nullif(p_data->>'id','') is null then
      v_source:=nullif(p_data->>'sourceId',''); v_art:=case when v_source is null then null else r.state->'articles'->v_source end;
      insert into public.voc_shadow_posts(id,rubric,title,lead,body,image,author,source_id,source_title,source_lead,created_by,updated_by)
      values('sh-'||replace(gen_random_uuid()::text,'-',''),v_rubric,v_title,v_lead,v_body,v_image,v_author,v_source,
        left(coalesce(v_art->>'title',''),300),left(voc_private.shadow_plain(v_art->>'lead'),1000),v_uid,v_uid) returning * into p;
      if v_source is not null then delete from voc_private.shadow_queue where article_id=v_source and locked_until is null; end if;
    else
      select * into p from public.voc_shadow_posts where id=p_data->>'id' for update;
      if not found then raise exception 'SHADOW_NOT_FOUND'; end if;
      if p.revision is distinct from coalesce((p_data->>'revision')::int,-1) then raise exception 'SHADOW_CONFLICT'; end if;
      update public.voc_shadow_posts set rubric=v_rubric,title=v_title,lead=v_lead,body=v_body,image=v_image,author=v_author,
        updated_by=v_uid,updated_at=now(),revision=revision+1 where id=p.id returning * into p;
    end if;
    return jsonb_build_object('post',voc_private.shadow_post_json(p,true));
  elsif p_action='delete' then
    delete from public.voc_shadow_posts where id=p_data->>'id';
    return jsonb_build_object('ok',true);
  elsif p_action='ai_run' then
    v_art:=r.state->'articles'->(p_data->>'id');
    if v_art is null or jsonb_typeof(v_art)<>'object' then raise exception 'SHADOW_NOT_FOUND'; end if;
    insert into voc_private.shadow_queue as sq(article_id,force,not_before) values(p_data->>'id',true,now())
    on conflict (article_id) do update set force=true,not_before=now(),attempts=0,last_error='' where sq.locked_until is null or sq.locked_until<now();
    return jsonb_build_object('ok',true);
  elsif p_action='ai_status' then
    select count(*) into v_today from public.voc_shadow_posts where ai and created_at>=voc_private.shadow_day_start();
    select coalesce(jsonb_agg(jsonb_build_object('at',voc_private.shadow_ms(l.at),'articleId',l.article_id,'title',l.title,'result',l.result,'detail',l.detail) order by l.id desc),'[]')
      into v_list from (select * from voc_private.shadow_ai_log order by id desc limit 20) l;
    return jsonb_build_object('enabled',c.ai_enabled,'topics',to_jsonb(c.topics),'dailyLimit',c.daily_limit,'today',v_today,
      'queue',(select count(*) from voc_private.shadow_queue),'lastError',nullif(c.last_error,''),'log',v_list,'isOwner',v_is_owner);
  end if;

  -- Только владелец сайта: кто ещё может писать на теневой странице и настройки ИИ.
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
    select array_agg(t) into v_topics from jsonb_array_elements_text(case when jsonb_typeof(p_data->'topics')='array' then p_data->'topics' else '[]' end) t
      where t in ('war','politics','aftermath');
    update voc_private.shadow_config set ai_enabled=coalesce((p_data->>'enabled')::boolean,ai_enabled),
      topics=coalesce(v_topics,'{}'),daily_limit=least(greatest(coalesce((p_data->>'dailyLimit')::int,daily_limit),1),30),updated_at=now() where id=1;
    if not coalesce((p_data->>'enabled')::boolean,true) then delete from voc_private.shadow_queue where locked_until is null; end if;
    return jsonb_build_object('ok',true);
  end if;
  raise exception 'SHADOW_ACTION';
end $$;
revoke all on function public.voc_shadow(text,jsonb) from public;
grant execute on function public.voc_shadow(text,jsonb) to anon,authenticated,service_role;
revoke all on function voc_private.shadow_owner(),voc_private.shadow_can_edit(uuid) from public,anon,authenticated;

-- Будильник: будит функцию shadow-ai, только когда есть работа и не исчерпан дневной лимит.
create or replace function voc_private.shadow_tick() returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.shadow_config;
begin
  select * into c from voc_private.shadow_config where id=1;
  if c.id is null or not c.ai_enabled then return; end if;
  if not exists(select 1 from voc_private.shadow_queue where not_before<=now() and (locked_until is null or locked_until<now())) then return; end if;
  if (select count(*) from public.voc_shadow_posts where ai and created_at>=voc_private.shadow_day_start())>=c.daily_limit then return; end if;
  perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('token',c.token),
    headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=20000);
end $$;
revoke all on function voc_private.shadow_tick() from public,anon,authenticated;
commit;

-- SCHEDULER-BEGIN: pg_net + pg_cron (уже используются ИИ-редакцией и ботом новостей).
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('voc-shadow-ai','30 seconds','select voc_private.shadow_tick();');

-- Итог: теневая лента готова; ИИ-перехват заработает после создания функции shadow-ai.
select jsonb_build_object('публикаций',(select count(*) from public.voc_shadow_posts),
  'ии_включён',(select ai_enabled from voc_private.shadow_config where id=1),
  'расписание',exists(select 1 from cron.job where jobname='voc-shadow-ai')) as "перехваченные данные";
