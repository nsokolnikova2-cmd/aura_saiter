-- Однократная публикация новогоднего поздравления на обоих сайтах.
-- Посты отправляются в существующие очереди Discord-ботов; SQL не хранит и не показывает секреты.
begin;
lock table public.voc_room,public.voc_shadow_posts in share row exclusive mode;
do $greeting$
declare
 room public.voc_room;section_id text;rubric_id text;stamp bigint;
 pid constant text:='editorial-new-year-2027';sid constant text:='sh-editorial-new-year-2027';
 image constant text:='https://raw.githubusercontent.com/nsokolnikova2-cmd/aura_saiter/56b36f8cb985e19fa6f0f5505a4d8c1aff2d2d03/assets/editorial/new-year-2027.png';
 title constant text:='С Новым 2027 годом!';
 lead constant text:='Дорогие жители Корусанта и Конфедерации, с Новым годом! Пусть 2027 год принесёт радость и как можно больше счастливых моментов. Редактор сейчас заболел и передаёт: «От меня я вам желаю только счастья в новом году, ну и как можно меньше болеть. Это очень плохо — по себе знаю: температура совсем не спадает. Всех с Новым годом!» Берегите себя и близких!';
 has_voc boolean;has_cis boolean;
begin
 if to_regclass('voc_private.news_bot_config') is null or to_regclass('voc_private.shadow_bot_config') is null
    or to_regclass('voc_private.news_bot_queue') is null or to_regclass('voc_private.shadow_bot_queue') is null
    or to_regclass('cron.job') is null then raise exception 'NEW_YEAR_BOTS_MISSING: ничего не опубликовано';end if;
 select * into room from public.voc_room where id=1 for update;
 if room.id is null or jsonb_typeof(room.state->'articles') is distinct from 'object'
    or jsonb_typeof(room.state->'postOrder') is distinct from 'array'
    or jsonb_typeof(room.state->'navItems') is distinct from 'array' then
  raise exception 'NEW_YEAR_SITE_UNAVAILABLE: ничего не опубликовано';end if;
 has_voc:=(room.state->'articles') ? pid;
 has_cis:=exists(select 1 from public.voc_shadow_posts where id=sid);
 if has_voc and has_cis then return;end if;
 if has_voc or has_cis then raise exception 'NEW_YEAR_PARTIAL_CONFLICT: ничего не изменено';end if;
 if not coalesce((select enabled from voc_private.news_bot_config where id=1),false)
    or not coalesce((select enabled from voc_private.shadow_bot_config where id=1),false)
    or not exists(select 1 from cron.job where jobname='voc-news-bot' and active)
    or not exists(select 1 from cron.job where jobname='voc-shadow-bot' and active)
    or not exists(select 1 from pg_trigger where tgrelid='public.voc_room'::regclass and tgname='voc_news_bot_posts' and not tgisinternal and tgenabled<>'D')
    or not exists(select 1 from pg_trigger where tgrelid='public.voc_shadow_posts'::regclass and tgname='voc_shadow_bot_posts' and not tgisinternal and tgenabled<>'D') then
  raise exception 'NEW_YEAR_BOTS_NOT_READY: ничего не опубликовано';end if;
 if exists(select 1 from voc_private.news_bot_queue where article_id=pid)
    or exists(select 1 from voc_private.shadow_bot_queue where post_id=sid)
    or exists(select 1 from voc_private.news_bot_messages where article_id=pid)
    or exists(select 1 from voc_private.shadow_bot_messages where post_id=sid) then
  raise exception 'NEW_YEAR_QUEUE_CONFLICT: ничего не опубликовано';end if;
 select x->>'id' into section_id from jsonb_array_elements(room.state->'navItems') x
  where x->>'id' not in ('main','archive') order by case when x->>'id'='holonet' then 0 else 1 end limit 1;
 select id into rubric_id from voc_private.shadow_rubrics where kind='feed' order by position,id limit 1;
 if section_id is null or rubric_id is null then raise exception 'NEW_YEAR_SECTION_MISSING: ничего не опубликовано';end if;
 stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 room.state:=jsonb_set(room.state,'{articles}',(room.state->'articles')||jsonb_build_object(pid,jsonb_build_object(
  'id',pid,'createdAt',stamp,'title',title,'lead',lead,
  'paragraphs',jsonb_build_array('Пусть новый год подарит вам тепло, поддержку близких и поводы для улыбок. С праздником!'),
  'sectionId',section_id,'categoryLine','НОВОСТИ РЕДАКЦИИ','badge','РЕДАКЦИЯ','newsPriority','normal',
  'bannerImage',image,'inlineImages','[]'::jsonb,'videos','[]'::jsonb,'docs','[]'::jsonb)));
 room.state:=jsonb_set(room.state,'{postOrder}',jsonb_build_array(pid)||(room.state->'postOrder'))||jsonb_build_object('updatedAt',stamp);
 update public.voc_room set state=room.state,state_revision=state_revision+1,revision=revision+1 where id=1;
 insert into public.voc_shadow_posts(id,rubric,title,lead,body,image,author,ai,status,origin,created_at)
 values(sid,rubric_id,title,lead,'Пусть новый год подарит вам тепло, поддержку близких и поводы для улыбок. С праздником!',
  image,'Редакция «Вестника»',false,'published','manual',now());
 -- Эти триггеры обычно подавляют ошибки, поэтому проверяем обе очереди сами.
 if not exists(select 1 from voc_private.news_bot_queue where article_id=pid and action='upsert')
    or not exists(select 1 from voc_private.shadow_bot_queue where post_id=sid and action='upsert') then
  raise exception 'NEW_YEAR_QUEUE_FAILED: ничего не опубликовано';end if;
end $greeting$;
commit;
select jsonb_build_object('result','new-year-posts-ready',
 'voc_post','editorial-new-year-2027','cis_post','sh-editorial-new-year-2027',
 'discord','проверьте оба канала: доставка выполняется ботами отдельно') as result;
