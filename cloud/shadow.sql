-- «Перехваченные данные» — теневая (взломанная КНС) версия сайта по отдельной ссылке signal.html. Версия 2.
-- Читают все, у кого есть ссылка. Пишут и правят: владелец сайта и люди, которых он добавил.
-- • Рубрики, шапка, бегущая строка, «Сводка с фронта», закреп, «Самое важное», «СРОЧНО» — из пульта редактора.
-- • «Ложь против правды»: рубрики такого вида показывают, что заявляет Республика и что «перехвачено».
-- • ИИ-перехват новых публикаций «Голоса Корусанта», ИИ-темы теневого редактора и галочка «Одновременно для КНС»
--   в ИИ-редакции основного сайта. ИИ — тот же Cloudflare Workers AI, что у ИИ-редакции (функция shadow-ai).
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
alter table public.voc_shadow_posts drop constraint if exists voc_shadow_posts_status_check;
alter table public.voc_shadow_posts add constraint voc_shadow_posts_status_check check (status in ('published','draft'));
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
alter table voc_private.shadow_config add column if not exists site jsonb not null default '{}';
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
create index if not exists shadow_tasks_due on voc_private.shadow_tasks(status,not_before);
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
-- Оформление страницы: значения по умолчанию + то, что поменял редактор.
create or replace function voc_private.shadow_site() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'brandOld','Голос Корусанта','brandNew','Перехваченные данные',
    'kicker','ПРЕСС-СЛУЖБА РЕСПУБЛИКИ · КАНАЛ ПЕРЕХВАЧЕН',
    'subtitle','Правда, которую скрывает Республика.',
    'alert','⚠ НЕСАНКЦИОНИРОВАННАЯ ПЕРЕДАЧА · РЕТРАНСЛЯТОР ГОЛОНЕТА ЗАХВАЧЕН · КАНАЛ ВЕДЁТ КОНФЕДЕРАЦИЯ НЕЗАВИСИМЫХ СИСТЕМ ⚠',
    'stamp','ВЗЛОМАНО · КНС','tickerLabel','ПОЗОР РЕСПУБЛИКИ','tickerText','',
    'author','Служба перехвата КНС')
  || coalesce((select site from voc_private.shadow_config where id=1),'{}')
$$;
create or replace function voc_private.shadow_post_json(p public.voc_shadow_posts,full_text boolean) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',p.id,'rubric',p.rubric,'title',p.title,'lead',p.lead,'image',p.image,'author',p.author,
    'claim',p.claim,'sourceId',p.source_id,'sourceTitle',p.source_title,'createdAt',voc_private.shadow_ms(p.created_at),'updatedAt',voc_private.shadow_ms(p.updated_at),
    'revision',p.revision,'status',p.status,'pinned',p.pinned,'important',p.important,
    'urgent',coalesce(p.urgent_until>now(),false),'scheduled',p.created_at>now())
  || case when full_text then jsonb_build_object('body',p.body,'sourceLead',p.source_lead) else '{}'::jsonb end
$$;
create or replace function voc_private.shadow_rubrics_json() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'icon',icon,'color',color,'kind',kind) order by position,id),'[]')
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
declare v_url text;
begin
  if to_regclass('voc_private.ai_media') is null then return ''; end if;
  execute $q$
    select m.url from voc_private.ai_media m
    where m.approved and m.url ~ '^https://'
    order by (select count(*) from regexp_split_to_table(lower(m.tags||' '||m.title),'[^[:alnum:]]+') w
              where char_length(w)>3 and position(w in lower($1))>0) desc,
             (select count(*) from public.voc_shadow_posts s where s.image=m.url),
             random()
    limit 1$q$ into v_url using coalesce(p_text,'');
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

-- Новые публикации сайта → очередь ИИ-перехвата (через 30 секунд, чтобы успели поправить опечатки).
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
  c voc_private.shadow_config; r public.voc_room; p public.voc_shadow_posts; q voc_private.shadow_queue; t voc_private.shadow_tasks;
  v_offset int; v_rubric text; v_list jsonb; v_more boolean; v_id text; v_title text; v_lead text; v_body text; v_claim text;
  v_image text; v_author text; v_source text; v_art jsonb; v_target uuid; v_name text; v_today int; v_left int;
  v_wait int; v_topics text[]; v_status text; v_at timestamptz; v_item jsonb; v_site jsonb; v_key text; v_val text; v_n int;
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
      if to_regclass('voc_private.ai_items') is not null then
        begin
          execute $q$update public.voc_shadow_posts s set source_id=i.post_id
            from voc_private.ai_items i where s.source_item=i.id and s.source_id is null and i.post_id is not null$q$;
        exception when others then null;
        end;
      end if;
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
        return jsonb_build_object('enabled',c.ai_enabled,'topics',to_jsonb(c.topics),'rubrics',voc_private.shadow_rubrics_json(),'jobs','[]'::jsonb,
          'tasks',jsonb_build_array(jsonb_build_object('taskId',t.id,'kind',t.kind,'topic',t.topic,'brief',t.brief,'rubric',t.rubric,'attempts',t.attempts,
            'article',case when v_item is null then null else jsonb_build_object('title',v_item->>'title','lead',v_item->>'lead','paragraphs',v_item->'paragraphs') end)));
      end if;
      select count(*) into v_today from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start();
      v_left:=c.daily_limit-v_today;
      if not c.ai_enabled or v_left<=0 then
        return jsonb_build_object('enabled',c.ai_enabled,'limitReached',v_left<=0,'jobs','[]'::jsonb,'tasks','[]'::jsonb,'rubrics',voc_private.shadow_rubrics_json());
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
      return jsonb_build_object('enabled',true,'topics',to_jsonb(c.topics),'rubrics',voc_private.shadow_rubrics_json(),'jobs',v_list,'tasks','[]'::jsonb);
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
      v_item:=case when t.kind='twin' then voc_private.shadow_ai_item(t.item_id) end;
      v_source:=coalesce(t.source_id,v_item->>'postId');
      v_art:=case when v_source is null then null else r.state->'articles'->v_source end;
      v_image:=coalesce(nullif(voc_private.shadow_image(v_art->>'bannerImage',c.site_url),''),nullif(v_item->>'image',''),
        voc_private.shadow_pick_cover(t.topic||' '||t.brief||' '||v_title||' '||coalesce(v_item->>'planet','')));
      insert into public.voc_shadow_posts(id,rubric,title,lead,body,claim,image,author,source_id,source_item,source_title,source_lead,ai,status,created_at,created_by,origin)
      values('sh-'||replace(gen_random_uuid()::text,'-',''),
        voc_private.shadow_rubric_or_default(coalesce(t.rubric,p_data#>>'{post,rubric}')),v_title,v_lead,v_body,v_claim,v_image,
        left(voc_private.shadow_site()->>'author',60),v_source,t.item_id,
        left(coalesce(v_art->>'title',v_item->>'title',''),300),left(voc_private.shadow_plain(coalesce(v_art->>'lead',v_item->>'lead')),1000),
        true,case when t.mode='publish' then 'published' else 'draft' end,greatest(coalesce(t.publish_at,now()),now()),t.created_by,t.kind)
      returning * into p;
      update voc_private.shadow_tasks set status='done',locked_until=null,error='',result_post=p.id where id=t.id;
      if v_source is not null then delete from voc_private.shadow_queue where article_id=v_source and locked_until is null; end if;
      insert into voc_private.shadow_ai_log(article_id,title,result,detail)
        values(coalesce(v_source,''),left(v_title,300),case when p.status='draft' then 'draft' else 'published' end,
          case when t.kind='twin' then 'КНС-версия публикации ИИ-редакции' else 'тема: '||left(t.topic,200) end);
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
        insert into public.voc_shadow_posts(id,rubric,title,lead,body,claim,image,author,source_id,source_title,source_lead,ai,origin)
        values('sh-'||replace(gen_random_uuid()::text,'-',''),voc_private.shadow_rubric_or_default(p_data#>>'{post,rubric}'),v_title,v_lead,v_body,v_claim,
          voc_private.shadow_image(v_art->>'bannerImage',c.site_url),left(voc_private.shadow_site()->>'author',60),v_id,
          left(coalesce(v_art->>'title',''),300),left(voc_private.shadow_plain(v_art->>'lead'),1000),true,'intercept');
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
    select coalesce(jsonb_agg(voc_private.shadow_post_json(x,false) order by x.pinned desc,x.created_at desc,x.id),'[]') into v_list
    from (select * from public.voc_shadow_posts where status='published' and created_at<=now() and (v_rubric is null or rubric=v_rubric)
          order by pinned desc,created_at desc,id limit 24 offset v_offset) x;
    v_more:=(select count(*) from public.voc_shadow_posts where status='published' and created_at<=now() and (v_rubric is null or rubric=v_rubric))>v_offset+24;
    return jsonb_build_object('posts',v_list,'more',v_more,'canEdit',v_edit,'isOwner',v_is_owner,'version',2)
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
    return jsonb_build_object('post',voc_private.shadow_post_json(p,true),'canEdit',v_edit,'rubrics',voc_private.shadow_rubrics_json());
  end if;

  if not v_edit then raise exception 'SHADOW_EDITOR_REQUIRED'; end if;
  select * into r from public.voc_room where id=1;
  if p_action='posts' then
    -- Для пульта: все публикации, включая черновики и запланированные.
    v_offset:=least(greatest(coalesce((p_data->>'offset')::int,0),0),100000);
    select coalesce(jsonb_agg(voc_private.shadow_post_json(x,false) order by (x.status='draft') desc,x.created_at desc,x.id),'[]') into v_list
    from (select * from public.voc_shadow_posts order by (status='draft') desc,created_at desc,id limit 24 offset v_offset) x;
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
      'image',voc_private.shadow_image(v_art->>'bannerImage',c.site_url),'label',voc_private.shadow_label(v_art,r.state->'navItems'));
  elsif p_action='media' then
    -- Библиотека обложек ИИ-редакции (только чтение).
    v_list:='[]'::jsonb;
    if to_regclass('voc_private.ai_media') is not null then
      begin
        execute $q$select coalesce(jsonb_agg(jsonb_build_object('url',m.url,'title',m.title) order by m.created_at desc),'[]')
          from (select * from voc_private.ai_media where approved and url ~ '^https://' order by created_at desc limit 80) m$q$ into v_list;
      exception when others then v_list:='[]'::jsonb;
      end;
    end if;
    return jsonb_build_object('items',v_list);
  elsif p_action='save' then
    v_rubric:=p_data->>'rubric'; v_title:=btrim(coalesce(p_data->>'title','')); v_lead:=btrim(coalesce(p_data->>'lead',''));
    v_body:=btrim(coalesce(p_data->>'body','')); v_image:=btrim(coalesce(p_data->>'image',''));
    v_claim:=btrim(coalesce(p_data->>'claim',''));
    v_author:=coalesce(nullif(btrim(coalesce(p_data->>'author','')),''),voc_private.shadow_site()->>'author');
    v_status:=case when p_data->>'status'='draft' then 'draft' else 'published' end;
    if v_rubric is null or not exists(select 1 from voc_private.shadow_rubrics where id=v_rubric) then raise exception 'SHADOW_INVALID_RUBRIC'; end if;
    if char_length(v_title) not between 3 and 180 or char_length(v_lead)>800 or char_length(v_body)>12000 or char_length(v_author)>60 or char_length(v_claim)>600
      or v_title ~ '[[:cntrl:]]' or v_author ~ '[[:cntrl:]]' then raise exception 'SHADOW_INVALID_TEXT'; end if;
    if v_image<>'' and (char_length(v_image)>2000 or v_image !~ '^https://[^\s]+$') then raise exception 'SHADOW_INVALID_IMAGE'; end if;
    v_at:=case when coalesce(p_data->>'publishAt','') ~ '^[0-9]{10,15}$' then to_timestamp((p_data->>'publishAt')::numeric/1000) end;
    if nullif(p_data->>'id','') is null then
      v_source:=nullif(p_data->>'sourceId',''); v_art:=case when v_source is null then null else r.state->'articles'->v_source end;
      insert into public.voc_shadow_posts(id,rubric,title,lead,body,claim,image,author,source_id,source_title,source_lead,created_by,updated_by,status,
        created_at,pinned,important,urgent_until)
      values('sh-'||replace(gen_random_uuid()::text,'-',''),v_rubric,v_title,v_lead,v_body,v_claim,v_image,v_author,v_source,
        left(coalesce(v_art->>'title',''),300),left(voc_private.shadow_plain(v_art->>'lead'),1000),v_uid,v_uid,v_status,
        greatest(coalesce(v_at,now()),now()),coalesce((p_data->>'pinned')::boolean,false),coalesce((p_data->>'important')::boolean,false),
        case when coalesce((p_data->>'urgent')::boolean,false) then voc_private.shadow_day_start()+interval '1 day' end) returning * into p;
      if v_source is not null then delete from voc_private.shadow_queue where article_id=v_source and locked_until is null; end if;
    else
      select * into p from public.voc_shadow_posts where id=p_data->>'id' for update;
      if not found then raise exception 'SHADOW_NOT_FOUND'; end if;
      if p.revision is distinct from coalesce((p_data->>'revision')::int,-1) then raise exception 'SHADOW_CONFLICT'; end if;
      update public.voc_shadow_posts set rubric=v_rubric,title=v_title,lead=v_lead,body=v_body,claim=v_claim,image=v_image,author=v_author,status=v_status,
        -- Черновик при первой публикации получает текущее время (или выбранное).
        created_at=case when v_at is not null and v_at>now() then v_at when p.status='draft' and v_status='published' and p.created_at<now() then now() else created_at end,
        pinned=coalesce((p_data->>'pinned')::boolean,pinned),important=coalesce((p_data->>'important')::boolean,important),
        urgent_until=case when not coalesce((p_data->>'urgent')::boolean,coalesce(urgent_until>now(),false)) then null
          when urgent_until>now() then urgent_until else voc_private.shadow_day_start()+interval '1 day' end,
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
      or coalesce(p_data->>'color','#4a6cf7') !~ '^#[0-9a-fA-F]{6}$' or coalesce(p_data->>'kind','feed') not in ('feed','lies') then
      raise exception 'SHADOW_INVALID_RUBRIC';
    end if;
    if v_id is null then
      if (select count(*) from voc_private.shadow_rubrics)>=20 then raise exception 'SHADOW_INVALID_RUBRIC'; end if;
      insert into voc_private.shadow_rubrics(id,name,icon,color,kind,position)
      values('r-'||left(replace(gen_random_uuid()::text,'-',''),10),v_name,btrim(coalesce(p_data->>'icon','')),coalesce(p_data->>'color','#4a6cf7'),
        coalesce(p_data->>'kind','feed'),coalesce((select max(position) from voc_private.shadow_rubrics),0)+1);
    else
      update voc_private.shadow_rubrics set name=v_name,icon=btrim(coalesce(p_data->>'icon','')),color=coalesce(p_data->>'color',color),
        kind=coalesce(p_data->>'kind',kind) where id=v_id;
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
    for v_key in select unnest(array['brandOld','brandNew','kicker','subtitle','alert','stamp','tickerLabel','tickerText','author']) loop
      if p_data ? v_key then
        v_val:=btrim(coalesce(p_data->>v_key,''));
        if char_length(v_val)>(case when v_key='tickerText' then 2000 else 300 end) then raise exception 'SHADOW_INVALID_TEXT'; end if;
        if v_key in ('brandNew','author') and char_length(v_val)<2 then raise exception 'SHADOW_INVALID_TEXT'; end if;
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
      v_source:=coalesce(nullif(p_data->>'postId',''),v_item->>'postId');
      if v_source is not null and not coalesce(r.state->'articles' ? v_source,false) then v_source:=null; end if;
      insert into voc_private.shadow_tasks(kind,topic,item_id,source_id,mode,publish_at,created_by)
        values('twin',left(v_item->>'title',300),(p_data->>'itemId')::uuid,v_source,case when p_data->>'mode'='draft' then 'draft' else 'publish' end,v_at,v_uid)
        returning * into t;
      if v_source is not null then delete from voc_private.shadow_queue where article_id=v_source and locked_until is null; end if;
    end if;
    return jsonb_build_object('id',t.id,'status',t.status);
  elsif p_action='ai_task' then
    select * into t from voc_private.shadow_tasks where id=(p_data->>'id')::uuid;
    if not found then raise exception 'SHADOW_NOT_FOUND'; end if;
    return jsonb_build_object('id',t.id,'status',t.status,'post',t.result_post,'error',nullif(t.error,''),'attempts',t.attempts);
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
      'tasks',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'topic',x.topic,'status',x.status,'mode',x.mode,'post',x.result_post,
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
  if not exists(select 1 from voc_private.shadow_tasks where status in ('queued','running') and not_before<=now() and (locked_until is null or locked_until<now()))
    and not (c.ai_enabled and exists(select 1 from voc_private.shadow_queue where not_before<=now() and (locked_until is null or locked_until<now()))
      and (select count(*) from public.voc_shadow_posts where origin='intercept' and created_at>=voc_private.shadow_day_start())<c.daily_limit) then
    return;
  end if;
  perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('token',c.token),
    headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=20000);
end $$;
revoke all on function voc_private.shadow_tick() from public,anon,authenticated;
commit;

-- SCHEDULER-BEGIN: pg_net + pg_cron (уже используются ИИ-редакцией и ботом новостей).
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('voc-shadow-ai','30 seconds','select voc_private.shadow_tick();');

-- Итог: теневая лента готова; ИИ заработает после создания функции shadow-ai.
select jsonb_build_object('публикаций',(select count(*) from public.voc_shadow_posts),
  'рубрик',(select count(*) from voc_private.shadow_rubrics),
  'ии_включён',(select ai_enabled from voc_private.shadow_config where id=1),
  'расписание',exists(select 1 from cron.job where jobname='voc-shadow-ai'),
  'версия',2) as "перехваченные данные";
