-- GN-7 Golo: isolated FREE-ONLY conversation budget. Does not modify publication AI.
-- Requires existing roles migration. Run only this file, after a backup.
begin;
create schema if not exists voc_private;
do $$ begin
 if to_regprocedure('public.voc_access_me()') is null then raise exception 'Install roles.sql first'; end if;
end $$;
create table if not exists voc_private.golo_requests (
 actor uuid not null references public.voc_profiles(id) on delete cascade,
 request_id uuid not null,mode text not null check(mode in ('chat','editor')),
 fingerprint text not null check(length(fingerprint)=64),
 created_at timestamptz not null default clock_timestamp(),
 status text not null default 'pending' check(status in ('pending','done','failed')),
 answer text check(length(answer)<=8000),error text,primary key(actor,request_id)
);
create index if not exists golo_request_time on voc_private.golo_requests(created_at);
alter table voc_private.golo_requests enable row level security;
revoke all on voc_private.golo_requests from public,anon,authenticated;
-- Only the Edge Function's service role can reserve budget or read a replay.
-- The actor UUID is derived by that function from a verified Supabase JWT.
create or replace function public.voc_golo_reserve(p_actor uuid,p_request uuid,p_mode text,p_fingerprint text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous voc_private.golo_requests; role_name text; today timestamptz:=(date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC');
begin
 if p_actor is null or p_request is null or p_mode is null or p_mode not in ('chat','editor') or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' then raise exception 'GOLO_INVALID'; end if;
 select access_role into role_name from public.voc_profiles where id=p_actor;
 if not found then raise exception 'GOLO_LOGIN_REQUIRED'; end if;
 if p_mode='editor' and role_name not in ('owner','deputy','editor') then raise exception 'GOLO_EDITOR_REQUIRED'; end if;
 if exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||p_actor::text)) then raise exception 'GOLO_BANNED'; end if;
 perform pg_advisory_xact_lock(8051,5070);
 -- Retain at most the current and previous UTC day for reliable delivery retries.
 delete from voc_private.golo_requests where created_at<today-interval '1 day';
 update voc_private.golo_requests set status='failed',error='GOLO_INTERRUPTED' where status='pending' and created_at<clock_timestamp()-interval '90 seconds';
 select * into previous from voc_private.golo_requests where actor=p_actor and request_id=p_request;
 if found then
  if previous.mode<>p_mode or previous.fingerprint<>p_fingerprint then raise exception 'GOLO_REQUEST_CONFLICT'; end if;
  if previous.status='done' then return jsonb_build_object('replay',true,'text',previous.answer); end if;
  if previous.status='pending' then raise exception 'GOLO_BUSY'; end if;
  raise exception 'GOLO_PREVIOUS_FAILED';
 end if;
 if (select count(*) from voc_private.golo_requests where created_at>=today)>=50 then raise exception 'GOLO_SITE_LIMIT'; end if;
 if (select count(*) from voc_private.golo_requests where actor=p_actor and created_at>=today)>=10 then raise exception 'GOLO_USER_LIMIT'; end if;
 if exists(select 1 from voc_private.golo_requests where actor=p_actor and (status='pending' or created_at>clock_timestamp()-interval '10 seconds')) then raise exception 'GOLO_COOLDOWN'; end if;
 if (select count(*) from voc_private.golo_requests where created_at>clock_timestamp()-interval '1 minute')>=18 then raise exception 'GOLO_COOLDOWN'; end if;
 insert into voc_private.golo_requests(actor,request_id,mode,fingerprint) values(p_actor,p_request,p_mode,p_fingerprint);
 return jsonb_build_object('replay',false);
end $$;
create or replace function public.voc_golo_finish(p_actor uuid,p_request uuid,p_text text default null,p_error text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare req voc_private.golo_requests; permitted boolean;
begin
 select * into req from voc_private.golo_requests where actor=p_actor and request_id=p_request for update;
 if not found or req.status<>'pending' then raise exception 'GOLO_REQUEST_CONFLICT'; end if;
 select exists(select 1 from public.voc_profiles where id=p_actor and (req.mode='chat' or access_role in ('owner','deputy','editor')))
  and not exists(select 1 from public.voc_room where id=1 and coalesce(state->'bannedUsers','{}') ? ('acc:'||p_actor::text)) into permitted;
 if not permitted or req.created_at<clock_timestamp()-interval '90 seconds' then
  update voc_private.golo_requests set status='failed',error='GOLO_ACCESS_CHANGED' where actor=p_actor and request_id=p_request;
  return jsonb_build_object('ok',false);
 end if;
 if p_error is not null then
  update voc_private.golo_requests set status='failed',error=left(p_error,80) where actor=p_actor and request_id=p_request;
  return jsonb_build_object('ok',false);
 end if;
 if p_text is null or length(trim(p_text)) not between 1 and 8000 then raise exception 'GOLO_INVALID'; end if;
 update voc_private.golo_requests set status='done',answer=p_text where actor=p_actor and request_id=p_request;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.voc_golo_reserve(uuid,uuid,text,text),public.voc_golo_finish(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.voc_golo_reserve(uuid,uuid,text,text),public.voc_golo_finish(uuid,uuid,text,text) to service_role;
commit;
