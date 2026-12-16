-- Кантина: общая таблица рекордов «Прорыва блокады» для обеих Кантин (Республики и КНС).
-- Учитываются только зарегистрированные пользователи: у каждого аккаунта одна строка — его лучший (максимальный) результат.
-- Места: больше пролётов — выше; при равенстве выше тот, кто набрал результат раньше.
-- Устанавливать ПОСЛЕ schema.sql, roles.sql и characters.sql. Повторный запуск безопасен, рекорды не стираются.
begin;
do $$ begin
  if to_regclass('voc_private.voc_characters') is null then
    raise exception 'Сначала установите cloud/characters.sql';
  end if;
end $$;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

-- Начатые полёты: сервер сам засекает старт, чтобы нельзя было «прислать» 500 пролётов за секунду.
create table if not exists voc_private.game_runs (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voc_profiles(id) on delete cascade,
  game text not null check (game in ('blockade')),
  started_at timestamptz not null default clock_timestamp()
);
create index if not exists voc_game_runs_account on voc_private.game_runs(account_id,started_at);

create table if not exists voc_private.game_records (
  account_id uuid not null references public.voc_profiles(id) on delete cascade,
  game text not null check (game in ('blockade')),
  score integer not null check (score between 1 and 100000),
  side text not null default 'rep' check (side in ('rep','cis')),
  character_id uuid,
  achieved_at timestamptz not null default clock_timestamp(),
  primary key (account_id,game)
);
create index if not exists voc_game_records_rank on voc_private.game_records(game,score desc,achieved_at);
alter table voc_private.game_runs enable row level security;
alter table voc_private.game_records enable row level security;
revoke all on voc_private.game_runs, voc_private.game_records from public,anon,authenticated;

-- Таблица мест (заблокированные на сайте аккаунты не показываются).
create or replace function voc_private.game_board(p_game text)
returns table(account_id uuid,place bigint,name text,score integer,side text,achieved_at timestamptz)
language sql stable set search_path='' as $$
  select r.account_id,
    row_number() over (order by r.score desc, r.achieved_at asc, r.account_id) as place,
    coalesce(c.username,p.username) as name, r.score, r.side, r.achieved_at
  from voc_private.game_records r
  join public.voc_profiles p on p.id=r.account_id
  left join voc_private.voc_characters c on c.id=r.character_id and c.account_id=r.account_id
  where r.game=p_game
    and not coalesce((select coalesce(state->'bannedUsers','{}'::jsonb) ? ('acc:'||r.account_id::text) from public.voc_room where id=1),false)
$$;

create or replace function public.voc_games(p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  g text := coalesce(p_data->>'game','blockade');
  run_row voc_private.game_runs;
  prev voc_private.game_records;
  sc integer; elapsed numeric; ch uuid; sd text; lim integer; off integer;
  board jsonb; mine jsonb; total integer; improved boolean := false;
begin
  if g not in ('blockade') then raise exception 'GAME_UNKNOWN'; end if;
  if p_action='top' then
    lim := least(100,greatest(1,coalesce((p_data->>'limit')::integer,50)));
    off := greatest(0,coalesce((p_data->>'offset')::integer,0));
    select count(*)::integer into total from voc_private.game_board(g);
    select coalesce(jsonb_agg(jsonb_build_object('place',b.place,'name',b.name,'score',b.score,'side',b.side,
        'at',floor(extract(epoch from b.achieved_at)*1000)::bigint,'me',(u is not null and b.account_id=u)) order by b.place),'[]'::jsonb)
      into board from (select * from voc_private.game_board(g) order by place offset off limit lim) b;
    if u is not null then
      select jsonb_build_object('place',b.place,'score',b.score,'name',b.name) into mine from voc_private.game_board(g) b where b.account_id=u;
    end if;
    return jsonb_build_object('game',g,'total',total,'offset',off,'items',board,'me',mine,'signedIn',u is not null);
  end if;

  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  if not exists(select 1 from public.voc_profiles where id=u) then raise exception 'LOGIN_REQUIRED'; end if;
  if coalesce((select coalesce(state->'bannedUsers','{}'::jsonb) ? ('acc:'||u::text) from public.voc_room where id=1),false) then raise exception 'BANNED'; end if;

  if p_action='start' then
    -- Старые и брошенные полёты чистятся; держим не больше 30 незавершённых.
    delete from voc_private.game_runs where account_id=u and started_at < clock_timestamp()-interval '6 hours';
    delete from voc_private.game_runs where id in (select id from voc_private.game_runs where account_id=u order by started_at desc offset 29);
    insert into voc_private.game_runs(account_id,game) values (u,g) returning * into run_row;
    return jsonb_build_object('run',run_row.id);
  end if;

  if p_action='finish' then
    begin sc := (p_data->>'score')::integer; exception when others then raise exception 'GAME_SCORE_INVALID'; end;
    if sc is null or sc < 0 or sc > 100000 then raise exception 'GAME_SCORE_INVALID'; end if;
    begin
      delete from voc_private.game_runs where id=(p_data->>'run')::uuid and account_id=u and game=g returning * into run_row;
    exception when invalid_text_representation then raise exception 'GAME_RUN_UNKNOWN'; end;
    if run_row.id is null then raise exception 'GAME_RUN_UNKNOWN'; end if;
    elapsed := extract(epoch from clock_timestamp()-run_row.started_at)*1000;
    -- Корабль физически не может пролетать корпуса быстрее ~0,85 с каждый (запас на задержку сети).
    if sc*700-1500 > elapsed then raise exception 'GAME_SCORE_REJECTED'; end if;
    sd := case when p_data->>'side'='cis' then 'cis' else 'rep' end;
    begin ch := nullif(p_data->>'character','')::uuid; exception when others then ch := null; end;
    if ch is not null and not exists(select 1 from voc_private.voc_characters where id=ch and account_id=u) then ch := null; end if;
    select * into prev from voc_private.game_records where account_id=u and game=g;
    if sc > 0 and (prev.account_id is null or sc > prev.score) then
      insert into voc_private.game_records(account_id,game,score,side,character_id,achieved_at) values (u,g,sc,sd,ch,clock_timestamp())
        on conflict (account_id,game) do update set score=excluded.score,side=excluded.side,character_id=excluded.character_id,achieved_at=excluded.achieved_at;
      improved := true;
    end if;
    select jsonb_build_object('place',b.place,'score',b.score) into mine from voc_private.game_board(g) b where b.account_id=u;
    return jsonb_build_object('improved',improved,'best',coalesce((mine->>'score')::integer,greatest(sc,coalesce(prev.score,0))),'place',mine->'place','previous',prev.score);
  end if;
  raise exception 'GAME_ACTION_UNKNOWN';
end $$;
revoke all on function public.voc_games(text,jsonb) from public;
revoke all on function voc_private.game_board(text) from public,anon,authenticated;
grant execute on function public.voc_games(text,jsonb) to anon,authenticated;
commit;
