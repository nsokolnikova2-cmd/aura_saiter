-- Боевые вылеты (БВ) из Discord → черновики новостей. Версия 1.
-- • Бот Discord ТОЛЬКО ЧИТАЕТ два канала: «инфа о БВ» (сводка перед вылетом) и «итоги БВ» (итог по пунктам [1]…[10]).
--   Без вебхуков: раз в 3 минуты база будит функцию bv-reader, та читает последние сообщения через Discord API.
-- • По каждому новому итогу пишется ЧЕРНОВИК:
--   – «Голос Корусанта» — в ИИ-редакцию (ai.html → черновики помощника, раздел «Армия»), если она установлена;
--   – «Вестник КНС» — черновик на сайте КНС (signal.html → Редакция → черновики), если сайт КНС установлен.
--   Ничего не публикуется само и никого не пингует — публикует редактор.
-- • Итог ждёт 5 минут после последней правки (в Discord итоги часто дописывают). Итоги старше 3 суток не трогаются.
-- Настройка: ID двух каналов — внизу файла (или командой update, см. cloud/BV-DISCORD.md).
-- Повторный запуск безопасен: сообщения, черновики и настройки сохраняются.
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

create table if not exists voc_private.bv_config(
  id int primary key default 1 check (id=1),
  enabled boolean not null default true,
  briefing_channel text not null default '' check (briefing_channel ~ '^([0-9]{15,25})?$'),
  result_channel text not null default '' check (result_channel ~ '^([0-9]{15,25})?$'),
  site_voc boolean not null default true,
  site_cis boolean not null default true,
  delay_minutes int not null default 5 check (delay_minutes between 0 and 120),
  since_days int not null default 3 check (since_days between 0 and 30),
  daily_limit int not null default 20 check (daily_limit between 1 and 100),
  endpoint text not null default 'https://sjpdmrelfhmjyprtiohb.supabase.co/functions/v1/bv-reader',
  token text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
  last_error text not null default '',
  last_run timestamptz,
  installed_at timestamptz not null default now()
);
insert into voc_private.bv_config(id) values(1) on conflict (id) do nothing;

-- Прочитанные сообщения обоих каналов. Итог: new → (ждёт правок) → done / skipped / failed.
create table if not exists voc_private.bv_messages(
  id text primary key,
  kind text not null check (kind in ('briefing','result')),
  content text not null default '',
  parsed jsonb not null default '{}',
  author text not null default '',
  posted_at timestamptz not null,
  edited_at timestamptz,
  state text not null default 'new' check (state in ('new','done','skipped','failed','old')),
  attempts int not null default 0,
  not_before timestamptz not null default now(),
  error text not null default '',
  briefing_id text,
  method text not null default '',
  voc_item uuid,
  cis_post text,
  title text not null default '',
  done_at timestamptz,
  seen_at timestamptz not null default now()
);
create index if not exists bv_messages_state on voc_private.bv_messages(kind,state,not_before);
revoke all on all tables in schema voc_private from public,anon,authenticated;
alter table voc_private.bv_config enable row level security;
alter table voc_private.bv_messages enable row level security;

create or replace function voc_private.bv_text(v jsonb,lim int) returns text language sql immutable set search_path='' as $$
  select left(trim(regexp_replace(coalesce(v#>>'{}',''),'<[^>]*>','','g')),lim)
$$;

-- Черновик «Голоса»: запись помощника в ИИ-редакции (её публикует редактор обычной кнопкой).
create or replace function voc_private.bv_voc_draft(m voc_private.bv_messages,d jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_owner uuid; v_id uuid; v_body jsonb; v_paras jsonb; v_section text;
begin
  if to_regclass('voc_private.ai_items') is null or jsonb_typeof(d->'voc') is distinct from 'object' then return null; end if;
  select owner_id into v_owner from public.voc_access_config where id=1;
  if v_owner is null then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(voc_private.bv_text(x,2400))),'[]') into v_paras
    from (select x from jsonb_array_elements(case when jsonb_typeof(d->'voc'->'paragraphs')='array' then d->'voc'->'paragraphs' else '[]' end) x
          where jsonb_typeof(x)='string' and trim(x#>>'{}')<>'' limit 10) q;
  v_body:=jsonb_build_object('title',voc_private.bv_text(d->'voc'->'title',170),'lead',voc_private.bv_text(d->'voc'->'lead',780),
    'paragraphs',v_paras,'planet',voc_private.bv_text(d->'planet',60),'tags','боевой вылет, армия, '||voc_private.bv_text(d->'planet',60));
  if to_regprocedure('voc_private.ai_body_valid(jsonb)') is not null and not voc_private.ai_body_valid(v_body) then return null; end if;
  select x->>'id' into v_section from public.voc_room r,jsonb_array_elements(coalesce(r.state->'navItems','[]')) x
    where r.id=1 and (x->>'id'='army' or upper(coalesce(x->>'label','')) like '%АРМИ%') limit 1;
  execute 'insert into voc_private.ai_items(kind,owner_id,status,body,notes,presentation) values(''assistant'',$1,''draft'',$2,$3,$4) returning id'
    into v_id using v_owner,v_body,
    left('Боевой вылет'||coalesce(' №'||nullif(d->>'number',''),'')||' из Discord: '||coalesce(d->>'operation',''),300),
    jsonb_strip_nulls(jsonb_build_object('sectionId',v_section,'priority','important'));
  return v_id;
end $$;

-- Черновик КНС: публикация со статусом draft (бот КНС черновики не отправляет).
create or replace function voc_private.bv_cis_draft(m voc_private.bv_messages,d jsonb) returns text
language plpgsql security definer set search_path='' as $$
declare v_id text:='bv-'||m.id; v_rubric text; v_won boolean;
begin
  if to_regclass('public.voc_shadow_posts') is null or jsonb_typeof(d->'cis') is distinct from 'object'
     or coalesce(voc_private.bv_text(d->'cis'->'title',170),'')='' then return null; end if;
  if exists(select 1 from public.voc_shadow_posts where id=v_id) then return v_id; end if;
  v_won:=coalesce(m.parsed->>'result','') ~* '(побед|успех|выполн)' and coalesce(m.parsed->>'result','') !~* '(не\s*выполн|провал|пораж)';
  if to_regclass('voc_private.shadow_rubrics') is not null then
    execute 'select id from voc_private.shadow_rubrics where id=any($1) order by array_position($1,id) limit 1' into v_rubric
      using case when v_won then array['shame','tx','win'] else array['win','tx','shame'] end;
  end if;
  insert into public.voc_shadow_posts(id,rubric,title,lead,body,author,ai,status)
    values(v_id,coalesce(v_rubric,'win'),voc_private.bv_text(d->'cis'->'title',170),voc_private.bv_text(d->'cis'->'lead',780),
      voc_private.bv_text(d->'cis'->'body',6000),'Служба перехвата КНС',true,'draft');
  return v_id;
end $$;

-- Только для функции bv-reader (service_role + секретный ключ из bv_config).
create or replace function public.voc_bv(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c voc_private.bv_config; m jsonb; r voc_private.bv_messages; v_at timestamptz; v_ed timestamptz; v_kind text;
  v_jobs jsonb; v_brief jsonb; v_voc uuid; v_cis text; v_today int;
begin
  select * into c from voc_private.bv_config where id=1 for update;
  if length(coalesce(p_data->>'token',''))<32 or p_data->>'token' is distinct from c.token then raise exception 'BV_FORBIDDEN'; end if;
  if p_action='claim' then
    update voc_private.bv_config set last_run=now() where id=1;
    return jsonb_build_object('enabled',c.enabled,'briefingChannel',c.briefing_channel,'resultChannel',c.result_channel);
  elsif p_action='note' then
    update voc_private.bv_config set last_error=left(coalesce(p_data->>'error',''),500) where id=1;
    return jsonb_build_object('ok',true);
  elsif p_action='ingest' then
    update voc_private.bv_config set last_error=left(coalesce(p_data->>'error',''),500) where id=1;
    for m in select value from jsonb_array_elements(case when jsonb_typeof(p_data->'messages')='array' then p_data->'messages' else '[]' end) limit 100 loop
      v_kind:=m->>'kind';
      if coalesce(m->>'id','') !~ '^[0-9]{15,25}$' or v_kind not in ('briefing','result') then continue; end if;
      v_at:=to_timestamp(coalesce(nullif(m->>'at','')::double precision,extract(epoch from now())*1000)/1000);
      v_ed:=case when coalesce(m->>'edited','') ~ '^[0-9]+$' then to_timestamp((m->>'edited')::double precision/1000) end;
      insert into voc_private.bv_messages(id,kind,content,parsed,author,posted_at,edited_at,state,not_before)
        values(m->>'id',v_kind,left(coalesce(m->>'content',''),6000),coalesce(case when jsonb_typeof(m->'parsed')='object' then m->'parsed' end,'{}'),
          left(coalesce(m->>'author',''),80),v_at,v_ed,
          -- Итоги старше since_days суток черновиков не получают.
          case when v_kind='result' and v_at>=now()-make_interval(days=>c.since_days) then 'new' else 'old' end,
          greatest(v_at,coalesce(v_ed,v_at))+make_interval(mins=>c.delay_minutes))
      on conflict (id) do update set
        content=case when bv_messages.state in ('new','old') then excluded.content else bv_messages.content end,
        parsed=case when bv_messages.state in ('new','old') then excluded.parsed else bv_messages.parsed end,
        edited_at=excluded.edited_at, seen_at=now(),
        -- Правка итога до черновика — ждём ещё delay_minutes после правки.
        not_before=case when bv_messages.state='new' and excluded.edited_at is distinct from bv_messages.edited_at
          then greatest(bv_messages.not_before,excluded.not_before) else bv_messages.not_before end;
    end loop;
    select count(*) into v_today from voc_private.bv_messages where done_at>=date_trunc('day',now()) and state='done';
    select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'content',q.content,'parsed',q.parsed,'at',(extract(epoch from q.posted_at)*1000)::bigint)),'[]')
      into v_jobs from (select * from voc_private.bv_messages where kind='result' and state='new' and not_before<=now()
        order by posted_at limit greatest(0,least(3,c.daily_limit-v_today))) q;
    select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'content',q.content,'parsed',q.parsed,'at',(extract(epoch from q.posted_at)*1000)::bigint)),'[]')
      into v_brief from (select * from voc_private.bv_messages where kind='briefing' and posted_at>=now()-interval '30 days'
        order by posted_at desc limit 40) q;
    return jsonb_build_object('jobs',v_jobs,'briefings',case when jsonb_array_length(v_jobs)>0 then v_brief else '[]'::jsonb end);
  elsif p_action='done' then
    select * into r from voc_private.bv_messages where id=p_data->>'id' and kind='result' for update;
    if r.id is null or r.state<>'new' then return jsonb_build_object('ok',false); end if;
    if p_data->>'result'='ok' then
      if c.site_voc then v_voc:=voc_private.bv_voc_draft(r,p_data); end if;
      if c.site_cis then v_cis:=voc_private.bv_cis_draft(r,p_data); end if;
      update voc_private.bv_messages set state='done',done_at=now(),error='',briefing_id=nullif(p_data->>'briefingId',''),
        method=left(coalesce(p_data->>'method',''),20),voc_item=v_voc,cis_post=v_cis,
        title=coalesce(voc_private.bv_text(p_data->'voc'->'title',170),'') where id=r.id;
      return jsonb_build_object('ok',true,'voc',v_voc,'cis',v_cis);
    elsif p_data->>'result'='skipped' then
      update voc_private.bv_messages set state='skipped',done_at=now(),error=left(coalesce(p_data->>'reason',''),300) where id=r.id;
    else
      update voc_private.bv_messages set attempts=attempts+1,error=left(coalesce(p_data->>'reason',''),300),
        state=case when attempts+1>=5 then 'failed' else 'new' end,
        not_before=now()+make_interval(secs=>least(greatest(coalesce(nullif(p_data->>'retryAfter','')::int,600),60),7200)) where id=r.id;
    end if;
    return jsonb_build_object('ok',true);
  end if;
  raise exception 'BV_UNKNOWN_ACTION';
end $$;
revoke all on function public.voc_bv(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_bv(text,jsonb) to service_role;
revoke all on function voc_private.bv_voc_draft(voc_private.bv_messages,jsonb),voc_private.bv_cis_draft(voc_private.bv_messages,jsonb),
  voc_private.bv_text(jsonb,int) from public,anon,authenticated;

-- Будильник: раз в 3 минуты, только когда задан хотя бы один канал.
create or replace function voc_private.bv_tick() returns void
language plpgsql security definer set search_path='' as $$
declare c voc_private.bv_config;
begin
  select * into c from voc_private.bv_config where id=1;
  if c.id is null or not c.enabled or (c.briefing_channel='' and c.result_channel='') then return; end if;
  perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('token',c.token),
    headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=30000);
end $$;
revoke all on function voc_private.bv_tick() from public,anon,authenticated;

-- Состояние для владельца: select voc_private.bv_status();
create or replace function voc_private.bv_status() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'включено',c.enabled,
    'канал_инфа_о_БВ',nullif(c.briefing_channel,''),'канал_итоги_БВ',nullif(c.result_channel,''),
    'последний_запуск',c.last_run,'ошибка',nullif(c.last_error,''),
    'прочитано_сводок',(select count(*) from voc_private.bv_messages where kind='briefing'),
    'прочитано_итогов',(select count(*) from voc_private.bv_messages where kind='result'),
    'ждут_черновика',(select count(*) from voc_private.bv_messages where kind='result' and state='new'),
    'черновиков_сделано',(select count(*) from voc_private.bv_messages where state='done'),
    'последние',(select coalesce(jsonb_agg(jsonb_build_object('итог',left(x.content,60),'состояние',x.state,'черновик',nullif(x.title,''),
        'как',nullif(x.method,''),'ошибка',nullif(x.error,'')) order by x.posted_at desc),'[]')
      from (select * from voc_private.bv_messages where kind='result' order by posted_at desc limit 5) x))
  from voc_private.bv_config c where c.id=1
$$;
revoke all on function voc_private.bv_status() from public,anon,authenticated;
commit;

-- SCHEDULER-BEGIN: pg_net + pg_cron (уже используются ИИ-редакцией, сайтом КНС и картой).
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('voc-bv','*/3 * * * *','select voc_private.bv_tick();');

-- ▼ ID каналов: вставьте между кавычками и выполните файл (или потом одной командой update — см. BV-DISCORD.md).
--   Пустые кавычки не стирают уже сохранённый канал.
update voc_private.bv_config set
  briefing_channel=coalesce(nullif('',''),briefing_channel),   -- «инфа о БВ» (#ивент_мероприятия)
  result_channel=coalesce(nullif('',''),result_channel)        -- «итоги БВ» (#вылеты)
where id=1;

select voc_private.bv_status() as "боевые вылеты";
