-- Точечное обновление: ручные постройки карты. Существующие планеты, контроль, флоты и очередь не меняются.
-- Не изменяет ранее добавленные постройки. Выполняется в одной транзакции.
begin;
do $check$
begin
  if not exists(select 1 from pg_proc where oid=to_regprocedure('public.voc_galaxy(text,jsonb)')
    and md5(replace(prosrc,E'\r\n',E'\n')) in ('863d48b7228e85f518298f3ba465a89b','6ea49bf669b0b7c245cd3d6079a6691f')) then
    raise exception 'GALAXY_STRUCTURES_REQUIRES_CONTESTED_VERSION';
  end if;
end $check$;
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
      elsif p_data->>'result'='retry' and r.war_tries<4 then
        update voc_private.galaxy_seen set war='queued',war_lock=null,
          war_after=now()+make_interval(secs=>least(greatest(coalesce((p_data->>'retryAfter')::int,600),60),86400))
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
commit;
select 'galaxy-structures-ready' as result;
