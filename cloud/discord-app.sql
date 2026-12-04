-- Optional interactive bot migration. Run AFTER schema.sql, separate from webhook notifications.
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public, anon, authenticated;
create table if not exists voc_private.discord_links (
  discord_id text primary key check(discord_id ~ '^[0-9]{17,22}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz
);
create table if not exists voc_private.discord_codes (
  digest bytea primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists voc_private.discord_receipts (
  interaction_id text primary key,
  discord_id text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
alter table voc_private.discord_links enable row level security;
alter table voc_private.discord_codes enable row level security;
alter table voc_private.discord_receipts enable row level security;
revoke all on voc_private.discord_links,voc_private.discord_codes,voc_private.discord_receipts from public,anon,authenticated;

create or replace function public.voc_discord_code()
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); code text:=replace(gen_random_uuid()::text,'-','');
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  perform 1 from public.voc_profiles where id=u for update;
  if not found then raise exception 'PROFILE_REQUIRED'; end if;
  if exists(select 1 from voc_private.discord_links where user_id=u) then raise exception 'DISCORD_ALREADY_LINKED'; end if;
  delete from voc_private.discord_codes where user_id=u or expires_at<now();
  insert into voc_private.discord_codes values(sha256(convert_to(code,'UTF8')),u,now()+interval '10 minutes');
  return jsonb_build_object('code',code,'expiresIn',600);
end $$;

create or replace function public.voc_discord_unlink()
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
  if u is null then raise exception 'LOGIN_REQUIRED'; end if;
  perform 1 from public.voc_profiles where id=u for update;
  delete from voc_private.discord_codes where user_id=u;
  delete from voc_private.discord_links where user_id=u;
  return jsonb_build_object('ok',true);
end $$;

-- SERVER ONLY. The Edge Function verifies Discord's Ed25519 signature, application,
-- guild and timestamp BEFORE calling this function. No browser can choose a Discord ID.
create or replace function public.voc_discord_action(p_discord_id text,p_interaction_id text,p_action text,p_value text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid; result jsonb; previous_sub text; previous_claims text; last_sent timestamptz;
begin
  if p_discord_id is null or p_discord_id !~ '^[0-9]{17,22}$'
    or p_interaction_id is null or p_interaction_id !~ '^[0-9]{17,22}$' then raise exception 'INVALID_DISCORD_ID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('discord:'||p_discord_id,0));
  select r.result into result from voc_private.discord_receipts r
    where interaction_id=p_interaction_id and discord_id=p_discord_id;
  if found then return result; end if;
  if exists(select 1 from voc_private.discord_receipts where interaction_id=p_interaction_id) then raise exception 'INVALID_DISCORD_ID'; end if;
  if p_action='link' then
    if p_value is null or p_value !~ '^[0-9a-f]{32}$' then raise exception 'INVALID_DISCORD_CODE'; end if;
    select user_id into u from voc_private.discord_codes where digest=sha256(convert_to(p_value,'UTF8')) and expires_at>now();
    if not found then raise exception 'INVALID_DISCORD_CODE'; end if;
    -- Serialize against generating codes, unlinking and another Discord account linking.
    perform 1 from public.voc_profiles where id=u for update;
    perform 1 from voc_private.discord_codes where digest=sha256(convert_to(p_value,'UTF8')) and user_id=u and expires_at>now() for update;
    if not found then raise exception 'INVALID_DISCORD_CODE'; end if;
    if exists(select 1 from voc_private.discord_links where discord_id=p_discord_id or user_id=u) then raise exception 'DISCORD_ALREADY_LINKED'; end if;
    insert into voc_private.discord_links(discord_id,user_id) values(p_discord_id,u);
    delete from voc_private.discord_codes where user_id=u;
    result:=jsonb_build_object('ok',true);
  elsif p_action='unlink' then
    delete from voc_private.discord_links where discord_id=p_discord_id;
    result:=jsonb_build_object('ok',true);
  elsif p_action='send' then
    select user_id,last_sent_at into u,last_sent from voc_private.discord_links where discord_id=p_discord_id for update;
    if not found then raise exception 'DISCORD_LINK_REQUIRED'; end if;
    if p_value is null or char_length(trim(p_value)) not between 1 and 800 then raise exception 'INVALID_MESSAGE'; end if;
    if last_sent>clock_timestamp()-interval '3 seconds' then raise exception 'DISCORD_RATE_LIMIT'; end if;
    -- Delegate ONLY a chat message through the SAME author, ban and receipt checks
    -- as the website. Never accept arbitrary voc_apply events or an author UUID.
    previous_sub:=current_setting('request.jwt.claim.sub',true);
    previous_claims:=current_setting('request.jwt.claims',true);
    perform set_config('request.jwt.claim.sub',u::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
    result:=public.voc_apply(jsonb_build_object('type','chat_msg','msgId','discord-'||p_interaction_id,
      'message',jsonb_build_object('id','discord-'||p_interaction_id,'text',trim(p_value))),0);
    perform set_config('request.jwt.claim.sub',coalesce(previous_sub,''),true);
    perform set_config('request.jwt.claims',coalesce(previous_claims,''),true);
    update voc_private.discord_links set last_sent_at=clock_timestamp() where discord_id=p_discord_id;
  else raise exception 'UNSUPPORTED_EVENT'; end if;
  delete from voc_private.discord_receipts where created_at<now()-interval '1 day';
  insert into voc_private.discord_receipts(interaction_id,discord_id,result) values(p_interaction_id,p_discord_id,result);
  return result;
end $$;
revoke all on function public.voc_discord_code(), public.voc_discord_unlink(), public.voc_discord_action(text,text,text,text) from public,anon,authenticated;
grant execute on function public.voc_discord_code(), public.voc_discord_unlink() to authenticated;
grant execute on function public.voc_discord_action(text,text,text,text) to service_role;
commit;
