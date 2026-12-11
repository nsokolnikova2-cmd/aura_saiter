-- «Обращение в редакцию»: suggestions about the site, bug reports, questions, complaints.
-- Anyone (even without an account) may write; the whole editorial staff reads;
-- the chief editor (owner) and deputies answer, change status and delete spam.
-- The author sees status and reply in «Мои обращения» (guests — in the same browser via a private code).
-- Needs schema.sql + roles.sql. Repeatable; never touches articles, roles, AI or the shared room state.
begin;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;
create table if not exists voc_private.editorial_appeals (
 id uuid primary key,
 topic text not null check(topic in ('site','bug','question','complaint','other')),
 subject text not null,
 body text not null,
 contact text not null default '',
 author_id uuid references public.voc_profiles(id) on delete set null,
 author_name text not null default '',
 guest_token_hash text,
 client_hash text not null default '',
 status text not null default 'new' check(status in ('new','in_progress','answered','closed')),
 reply text not null default '',
 replied_at timestamptz,
 handler_id uuid references public.voc_profiles(id) on delete set null,
 handler_name text not null default '',
 revision bigint not null default 1,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists editorial_appeals_status_time on voc_private.editorial_appeals(status,created_at desc);
create index if not exists editorial_appeals_author_time on voc_private.editorial_appeals(author_id,created_at desc);
create index if not exists editorial_appeals_guest on voc_private.editorial_appeals(guest_token_hash);
create index if not exists editorial_appeals_client_time on voc_private.editorial_appeals(client_hash,created_at desc);
alter table voc_private.editorial_appeals enable row level security;
revoke all on voc_private.editorial_appeals from public,anon,authenticated;

create or replace function voc_private.appeal_text(t text) returns text
language sql immutable set search_path='' as $$
 select btrim(regexp_replace(coalesce(t,''),E'[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]','','g'))
$$;
create or replace function voc_private.appeal_hash(t text) returns text
language sql immutable set search_path='' as $$ select encode(sha256(convert_to(coalesce(t,''),'UTF8')),'hex') $$;
-- Rate-limit key for guests; only a hash is stored, never the address itself.
create or replace function voc_private.appeal_client() returns text
language plpgsql stable set search_path='' as $$
declare h jsonb;addr text;
begin
 begin h:=nullif(current_setting('request.headers',true),'')::jsonb;exception when others then h:=null;end;
 addr:=btrim(split_part(coalesce(h->>'cf-connecting-ip',h->>'x-real-ip',h->>'x-forwarded-for','unknown'),',',1));
 return voc_private.appeal_hash('voc-appeal:'||addr);
end $$;
create or replace function voc_private.appeal_public(a voc_private.editorial_appeals) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'topic',a.topic,'subject',a.subject,'body',a.body,'contact',a.contact,'status',a.status,
  'reply',a.reply,'replied_at',a.replied_at,'created_at',a.created_at,'updated_at',a.updated_at)
$$;
create or replace function voc_private.appeal_staff(a voc_private.editorial_appeals) returns jsonb
language sql stable set search_path='' as $$
 select voc_private.appeal_public(a)||jsonb_build_object('author_id',a.author_id,'author_name',a.author_name,
  'guest',a.author_id is null,'handler_name',a.handler_name,'revision',a.revision)
$$;
revoke all on function voc_private.appeal_text(text),voc_private.appeal_hash(text),voc_private.appeal_client(),
 voc_private.appeal_public(voc_private.editorial_appeals),voc_private.appeal_staff(voc_private.editorial_appeals) from public,anon,authenticated;

create or replace function public.voc_editorial_appeals(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid();v_role text:='guest';v_name text:='';v_room jsonb;v_row voc_private.editorial_appeals;
 v_topic text;v_subject text;v_body text;v_contact text;v_token text;v_hash text;v_client text;
 v_items jsonb;v_counts jsonb;v_offset integer;v_status text;v_reply text;v_hashes text[];
begin
 if p_data is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'APPEAL_INVALID';end if;
 if v_uid is not null then
  select access_role,username into v_role,v_name from public.voc_profiles where id=v_uid;
  if not found then v_role:='member';v_name:='Участник';end if;
 end if;
 if p_action='version' then return jsonb_build_object('version',1);

 elsif p_action='submit' then
  if coalesce(p_data->>'website','')<>'' then raise exception 'APPEAL_INVALID';end if; -- honeypot for bots
  v_topic:=coalesce(p_data->>'topic','');v_subject:=voc_private.appeal_text(p_data->>'subject');
  v_body:=voc_private.appeal_text(p_data->>'body');v_contact:=voc_private.appeal_text(p_data->>'contact');
  if v_topic not in ('site','bug','question','complaint','other') or char_length(v_subject) not between 3 and 140
   or char_length(v_body) not between 10 and 4000 or char_length(v_contact)>120
   or coalesce(p_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'APPEAL_INVALID';end if;
  v_token:=coalesce(p_data->>'token','');
  if v_uid is null and (char_length(v_token) not between 32 and 128) then raise exception 'APPEAL_INVALID';end if;
  v_hash:=case when char_length(v_token) between 32 and 128 then voc_private.appeal_hash(v_token) end;
  select * into v_row from voc_private.editorial_appeals where id=(p_data->>'id')::uuid;
  if found then -- network retry of the same request is idempotent
   if (v_row.author_id is not distinct from v_uid or (v_hash is not null and v_row.guest_token_hash=v_hash))
    and v_row.subject=v_subject and v_row.body=v_body and v_row.topic=v_topic then return voc_private.appeal_public(v_row);end if;
   raise exception 'APPEAL_CONFLICT';
  end if;
  select state into v_room from public.voc_room where id=1;
  if v_uid is not null and coalesce(v_room->'bannedUsers','{}') ? ('acc:'||v_uid::text) and v_role not in ('owner','deputy') then raise exception 'BANNED';end if;
  v_client:=voc_private.appeal_client();
  perform pg_advisory_xact_lock(hashtext('voc_editorial_appeals'));
  if v_uid is not null then
   if (select count(*) from voc_private.editorial_appeals where author_id=v_uid and created_at>now()-interval '24 hours')>=5 then raise exception 'APPEAL_LIMIT';end if;
   if exists(select 1 from voc_private.editorial_appeals where author_id=v_uid and created_at>now()-interval '30 seconds') then raise exception 'APPEAL_COOLDOWN';end if;
  else
   if (select count(*) from voc_private.editorial_appeals where author_id is null and client_hash=v_client and created_at>now()-interval '1 hour')>=3
    or (select count(*) from voc_private.editorial_appeals where author_id is null and client_hash=v_client and created_at>now()-interval '24 hours')>=10 then raise exception 'APPEAL_LIMIT';end if;
   if (select count(*) from voc_private.editorial_appeals where author_id is null and created_at>now()-interval '1 hour')>=60 then raise exception 'APPEAL_BUSY';end if;
  end if;
  insert into voc_private.editorial_appeals(id,topic,subject,body,contact,author_id,author_name,guest_token_hash,client_hash)
  values((p_data->>'id')::uuid,v_topic,v_subject,v_body,v_contact,v_uid,case when v_uid is null then 'Гость' else coalesce(v_name,'Участник') end,v_hash,v_client)
  returning * into v_row;
  return voc_private.appeal_public(v_row);

 elsif p_action='mine' then
  if jsonb_typeof(coalesce(p_data->'tokens','[]')) is distinct from 'array' or jsonb_array_length(coalesce(p_data->'tokens','[]'))>50 then raise exception 'APPEAL_INVALID';end if;
  select coalesce(array_agg(voc_private.appeal_hash(value)),'{}') into v_hashes
   from jsonb_array_elements_text(coalesce(p_data->'tokens','[]')) where char_length(value) between 32 and 128;
  select coalesce(jsonb_agg(voc_private.appeal_public(a) order by a.created_at desc,a.id),'[]') into v_items from (
   select * from voc_private.editorial_appeals
   where (v_uid is not null and author_id=v_uid) or guest_token_hash=any(v_hashes)
   order by created_at desc,id limit 50) a;
  return jsonb_build_object('items',v_items);

 elsif p_action='list' then
  if v_role not in ('owner','deputy','editor','moderator') then raise exception 'APPEAL_STAFF_REQUIRED';end if;
  v_offset:=greatest(0,least(100000,coalesce((p_data->>'offset')::integer,0)));
  select coalesce(jsonb_agg(voc_private.appeal_staff(a) order by a.created_at desc,a.id),'[]') into v_items from (
   select * from voc_private.editorial_appeals
   where (coalesce(p_data->>'status','')='' or status=p_data->>'status') and (coalesce(p_data->>'topic','')='' or topic=p_data->>'topic')
   order by created_at desc,id offset v_offset limit 20) a;
  select coalesce(jsonb_object_agg(status,n),'{}') into v_counts from (select status,count(*) n from voc_private.editorial_appeals group by status) c;
  return jsonb_build_object('items',v_items,'offset',v_offset,'counts',v_counts,'canAnswer',v_role in ('owner','deputy'));

 elsif p_action='answer' then
  if v_role not in ('owner','deputy') then raise exception 'APPEAL_HANDLER_REQUIRED';end if;
  v_status:=coalesce(p_data->>'status','');v_reply:=voc_private.appeal_text(p_data->>'reply');
  if v_status not in ('new','in_progress','answered','closed') or char_length(v_reply)>4000 or (v_status='answered' and v_reply='') then raise exception 'APPEAL_INVALID';end if;
  select * into v_row from voc_private.editorial_appeals where id=(p_data->>'id')::uuid for update;
  if not found then raise exception 'APPEAL_NOT_FOUND';end if;
  if v_row.revision is distinct from (p_data->>'revision')::bigint then raise exception 'APPEAL_CONFLICT';end if;
  update voc_private.editorial_appeals set status=v_status,reply=v_reply,
   replied_at=case when v_reply<>v_row.reply then case when v_reply='' then null else now() end else replied_at end,
   handler_id=v_uid,handler_name=coalesce(v_name,''),revision=revision+1,updated_at=now()
  where id=v_row.id returning * into v_row;
  return voc_private.appeal_staff(v_row);

 elsif p_action='delete' then
  if v_role not in ('owner','deputy') then raise exception 'APPEAL_HANDLER_REQUIRED';end if;
  delete from voc_private.editorial_appeals where id=(p_data->>'id')::uuid returning * into v_row;
  if not found then raise exception 'APPEAL_NOT_FOUND';end if;
  return jsonb_build_object('id',v_row.id,'deleted',true);
 end if;
 raise exception 'APPEAL_INVALID';
end $$;
revoke all on function public.voc_editorial_appeals(text,jsonb) from public;
grant execute on function public.voc_editorial_appeals(text,jsonb) to anon,authenticated;
commit;
