-- Service-only manifest. Reservation cap covers completed and failed/unknown uploads;
-- never evict objects referenced by published articles. No browser write access.
create table if not exists voc_private.ai_cover_cache (
 path text primary key check(path ~ '^[a-f0-9]{64}\.(jpg|png|webp)$'),
 bytes int not null check(bytes between 1 and 2097152),
 ready boolean not null default false,
 lease uuid,lease_until timestamptz,created_at timestamptz not null default now()
);
alter table voc_private.ai_cover_cache enable row level security;
revoke all on voc_private.ai_cover_cache from public,anon,authenticated;
create or replace function public.voc_ai_cover_cache(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare entry voc_private.ai_cover_cache;token uuid;n bigint;total bigint;requested int;object_path text:=p_data->>'path';
begin
 if coalesce(object_path,'') !~ '^[a-f0-9]{64}\.(jpg|png|webp)$' then raise exception 'AI_IMAGE_STORAGE_FAILED';end if;
 -- One independent lock avoids racing manual preview uploads from multiple staff.
 perform pg_advisory_xact_lock(1940736291);
 select * into entry from voc_private.ai_cover_cache where path=object_path for update;
 if p_action='get' then return jsonb_build_object('ready',coalesce(entry.ready,false));end if;
 if p_action='reserve' then
  if entry.ready then return jsonb_build_object('ready',true);end if;
  if entry.lease_until>now() then return jsonb_build_object('busy',true);end if;
  requested:=(p_data->>'bytes')::int;
  if requested is null or requested not between 1 and 2097152 then raise exception 'AI_IMAGE_STORAGE_FAILED';end if;
  select count(*),coalesce(sum(bytes),0) into n,total from voc_private.ai_cover_cache;
  if (entry.path is null and n>=256) or total-coalesce(entry.bytes,0)+requested>67108864 then raise exception 'AI_IMAGE_STORAGE_FULL';end if;
  token:=gen_random_uuid();
  insert into voc_private.ai_cover_cache(path,bytes,lease,lease_until) values(object_path,requested,token,now()+interval '3 minutes')
   on conflict(path) do update set bytes=excluded.bytes,lease=excluded.lease,lease_until=excluded.lease_until;
  return jsonb_build_object('lease',token);
 elsif p_action='complete' then
  if entry.path is null or entry.lease is null or entry.lease is distinct from (p_data->>'lease')::uuid or entry.lease_until<now() then raise exception 'AI_IMAGE_STORAGE_FAILED';end if;
  update voc_private.ai_cover_cache set ready=true,lease=null,lease_until=null where path=object_path;
  return jsonb_build_object('ready',true);
 else raise exception 'AI_INVALID_ACTION';end if;
end $$;
revoke all on function public.voc_ai_cover_cache(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_cover_cache(text,jsonb) to service_role;
