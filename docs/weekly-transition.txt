-- ПЕРЕХОД ОТ ЕЖЕДНЕВНЫХ ВЫПУСКОВ: ОСТАНОВКА И ДВА ОБЪЯВЛЕНИЯ
-- ВНИМАНИЕ: этот скрипт НЕ только проверяет данные. Он отменяет будущие
-- запланированные публикации, выключает ежедневный выпуск, переводит будущие
-- публикации КНС в черновики и публикует два объявления — по одному на сайте.
-- Тексты, история и очередь ИИ-помощника не удаляются. Автоматический
-- еженедельный помощник этим скриптом НЕ устанавливается.
-- Отдельные службы ручного ИИ-помощника и КНС сохраняются.
-- Если ИИ в данный момент работает или версия базы несовместима, ничего не
-- изменится. Повторный запуск не отменяет новые задания и не публикует дубли.
begin;
-- Общий порядок блокировок публикации и редакции: сначала комната.
select 1 from public.voc_room where id=1 for update;
lock table voc_private.ai_config,voc_private.ai_calendar_jobs,voc_private.scheduled_publications,
 voc_private.shadow_config,voc_private.shadow_tasks,voc_private.shadow_rubrics,public.voc_shadow_posts in share row exclusive mode;
create table if not exists voc_private.weekly_transition_audit(
 id text primary key, applied_at timestamptz not null default now(), original jsonb not null, result jsonb not null
);
alter table voc_private.weekly_transition_audit enable row level security;
revoke all on voc_private.weekly_transition_audit from public,anon,authenticated;
do $helper_guard$
begin
 if to_regprocedure('voc_private.weekly_transition_guard()') is not null and not exists(
  select 1 from pg_catalog.pg_proc where oid=to_regprocedure('voc_private.weekly_transition_guard()')
    and position('WEEKLY_TRANSITION_GUARD_V1' in prosrc)>0
 ) then raise exception 'WEEKLY_TRANSITION_HELPER_VERSION: no changes made';end if;
end $helper_guard$;
-- Old background calls that started just before the transition must not
-- publish a cancelled waiting post after the transaction commits. Editors can
-- still publish that draft explicitly through their authenticated account.
create or replace function voc_private.weekly_transition_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 /* WEEKLY_TRANSITION_GUARD_V1 */
 if TG_TABLE_NAME='shadow_tasks' then
  if new.kind='daily' and new.post_id is null and exists(select 1 from voc_private.weekly_transition_audit where id='weekly-transition-v1') then
   raise exception 'DAILY_RELEASE_DISABLED';
  end if;
 elsif old.status='draft' and new.status='published' and auth.uid() is null and exists(
   select 1 from voc_private.weekly_transition_audit a,
     jsonb_array_elements(a.original->'shadow_future_posts') p
   where a.id='weekly-transition-v1' and p->>'id'=old.id
 ) then new.status:='draft';
 end if;
 return new;
end $$;
revoke all on function voc_private.weekly_transition_guard() from public,anon,authenticated;
drop trigger if exists voc_weekly_guard_task on voc_private.shadow_tasks;
create trigger voc_weekly_guard_task before insert on voc_private.shadow_tasks for each row execute function voc_private.weekly_transition_guard();
drop trigger if exists voc_weekly_guard_post on public.voc_shadow_posts;
create trigger voc_weekly_guard_post before update of status on public.voc_shadow_posts for each row execute function voc_private.weekly_transition_guard();
do $transition$
declare
 c voc_private.ai_config; room public.voc_room; f text; old text; new text; n integer; job bigint;
 saved jsonb; report jsonb; stamp bigint; pid text:='editorial-weekly-transition';
 sid text:='sh-editorial-weekly-transition'; section_id text; rubric_id text;
 rep_title text:='Изменения в работе редакции';
 cis_title text:='Вестник меняет порядок выпуска новостей';
begin
 if exists(select 1 from voc_private.weekly_transition_audit where id='weekly-transition-v1') then return;end if;
 select * into c from voc_private.ai_config where id=1;
 select * into room from public.voc_room where id=1;
 if c.id is null or room.id is null or not exists(select 1 from voc_private.shadow_config where id=1)
   or jsonb_typeof(room.state->'articles') is distinct from 'object'
   or jsonb_typeof(room.state->'postOrder') is distinct from 'array'
   or jsonb_typeof(room.state->'navItems') is distinct from 'array'
   or to_regprocedure('public.voc_ai_calendar_worker(text,jsonb)') is null
   or to_regclass('cron.job') is null or to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') is null then
  raise exception 'WEEKLY_TRANSITION_VERSION: no changes made';
 end if;
 if c.lease_until>now() or exists(select 1 from voc_private.ai_calendar_jobs where state='running' and step_until>now())
   or exists(select 1 from voc_private.shadow_tasks where status='running' and locked_until>now())
   or exists(select 1 from voc_private.scheduled_publications where status='processing') then
  raise exception 'WEEKLY_TRANSITION_BUSY: no changes made';
 end if;
 select x->>'id' into section_id from jsonb_array_elements(room.state->'navItems') x
  where x->>'id' not in ('main','archive') order by case when x->>'id'='holonet' then 0 else 1 end limit 1;
 select id into rubric_id from voc_private.shadow_rubrics where kind='feed' order by position,id limit 1;
 if section_id is null or rubric_id is null or (room.state->'articles') ? pid
  or exists(select 1 from public.voc_shadow_posts where id=sid) then
  raise exception 'WEEKLY_TRANSITION_SITE_CONFLICT: no changes made';
 end if;
 -- Preserve queued calendar stages: an old delayed Edge request must not
 -- clear their candidate when the daily mode is off.
 select pg_get_functiondef('public.voc_ai_calendar_worker(text,jsonb)'::regprocedure) into f;
 old:=$s$ if p_action='version' then return jsonb_build_object('version',1);end if;$s$;
 new:=old||E'\n'||$s$ if not c.enabled and c.batch_until is null then return jsonb_build_object('idle',true,'reason','preparation_off');end if; /* WEEKLY_PAUSE_CALENDAR_V1 */$s$;
 if (length(f)-length(replace(f,old,'')))/length(old)<>1
   or (position('WEEKLY_PAUSE_CALENDAR_V1' in f)>0 and position(new in f)=0) then
  raise exception 'WEEKLY_TRANSITION_CALENDAR_VERSION: no changes made';
 end if;
 if position(new in f)=0 then execute replace(f,old,new);end if;
 saved:=jsonb_build_object(
  'settings',jsonb_build_object('enabled',c.enabled,'auto_publish',c.auto_publish,'batch_until',c.batch_until,
    'shadow_daily_enabled',(select daily_enabled from voc_private.shadow_config where id=1),
    'shadow_auto_intercept',(select ai_enabled from voc_private.shadow_config where id=1)),
  'scheduled',(select coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) from voc_private.scheduled_publications q where status in ('pending','failed')),
  'shadow_future_posts',(select coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) from public.voc_shadow_posts p where status='waiting' or (status='published' and created_at>now())),
  'shadow_tasks',(select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from voc_private.shadow_tasks t
   where status in ('queued','running') and post_id is null and (kind='daily' or mode='wait' or (mode='publish' and publish_at is not null))),
  'cron',(select coalesce(jsonb_agg(jsonb_build_object('jobid',jobid,'jobname',jobname,'active',active,'schedule',schedule)),'[]'::jsonb)
    from cron.job where jobname in ('voc-ai-editor','voc-ai-publish','voc-publications-second'))
 );
 update voc_private.ai_config set enabled=false,auto_publish=false,batch_until=null where id=1;
 update voc_private.shadow_config set daily_enabled=false,ai_enabled=false where id=1;
 update voc_private.scheduled_publications set status='cancelled',revision=revision+1,updated_at=now()
  where status in ('pending','failed');
 get diagnostics n=row_count;
 report:=jsonb_build_object('cancelled_scheduled',n);
 update public.voc_shadow_posts set status='draft',updated_at=now(),revision=revision+1
  where status='waiting' or (status='published' and created_at>now());
 get diagnostics n=row_count;report:=report||jsonb_build_object('shadow_posts_to_draft',n);
 update voc_private.shadow_tasks set mode='draft',publish_at=null
  where status in ('queued','running') and post_id is null and (kind='daily' or mode='wait' or (mode='publish' and publish_at is not null));
 get diagnostics n=row_count;report:=report||jsonb_build_object('shadow_tasks_to_draft',n);
 for job in select jobid from cron.job where jobname in ('voc-ai-editor','voc-ai-publish','voc-publications-second') and active loop
  perform cron.alter_job(job_id:=job,active:=false);
 end loop;
 stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 room.state:=jsonb_set(room.state,'{articles}',(room.state->'articles')||jsonb_build_object(pid,jsonb_build_object(
  'id',pid,'createdAt',stamp,'title',rep_title,
  'lead','Редакция меняет формат работы: ежедневные выпуски по расписанию прекращаются.',
  'paragraphs',jsonb_build_array('Запланированные выпуски отменены. Новые публикации будут выходить по решению редакции, когда материалы готовы.',
    'Вместо ежедневного графика редакция будет подводить итоги недели по событиям, опубликованным на сайте. ИИ помогает в подготовке, но выбор материала и решение о публикации остаются за редакторами.'),
  'sectionId',section_id,'categoryLine','НОВОСТИ РЕДАКЦИИ','badge','РЕДАКЦИЯ','newsPriority','normal','bannerImage','',
  'inlineImages','[]'::jsonb,'videos','[]'::jsonb,'docs','[]'::jsonb)));
 room.state:=jsonb_set(room.state,'{postOrder}',jsonb_build_array(pid)||(room.state->'postOrder'))||jsonb_build_object('updatedAt',stamp);
 update public.voc_room set state=room.state,state_revision=state_revision+1,revision=revision+1 where id=1;
 insert into public.voc_shadow_posts(id,rubric,title,lead,body,author,ai,status,origin,created_at)
 values(sid,rubric_id,cis_title,'Редакция прекращает ежедневные выпуски по расписанию.',
  E'Запланированные выпуски отменены. Материалы «Вестника» будут выходить по решению редакции, когда они готовы.\n\nВместо ежедневного графика редакция будет подводить итоги недели по событиям, опубликованным на сайте. ИИ помогает в подготовке, но выбор материала и решение о публикации остаются за редакторами.',
  'Редакция «Вестника»',false,'published','manual',now());
 report:=report||jsonb_build_object('result','weekly-transition-stopped','daily_preparation',false,
  'daily_autopublish',false,'shadow_daily',false,'announcements_published',2,
  'weekly_ai_automation_installed',false);
 insert into voc_private.weekly_transition_audit(id,original,result) values('weekly-transition-v1',saved,report);
end $transition$;
commit;
select result from voc_private.weekly_transition_audit where id='weekly-transition-v1';
