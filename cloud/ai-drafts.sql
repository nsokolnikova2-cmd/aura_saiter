-- Private editorial draft presentation. No raw HTML is accepted from clients.
create or replace function voc_private.ai_draft_image_valid(p text) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(p,'')='' or (char_length(p)<=2048 and p ~ '^https://[A-Za-z0-9][^[:space:]<>"'']+$')
  or (char_length(p)<=280000 and p ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$')
$$;
create or replace function voc_private.ai_draft_presentation_valid(p jsonb,b jsonb,s jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare pic jsonb;para jsonb;seg jsonb;n int:=0;t text;
begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>1200000 then return false;end if;
 if coalesce(p->>'sectionId','')<>'' and not exists(select 1 from jsonb_array_elements(coalesce(s->'navItems','[]')) x where x->>'id'=p->>'sectionId' and x->>'id' not in ('main','archive')) then return false;end if;
 if p ? 'priority' and p->>'priority' not in ('urgent','important','normal','bulletin') then return false;end if;
 if not voc_private.ai_draft_image_valid(p->>'bannerImage') then return false;end if;
 if p ? 'inlineImages' then
  if jsonb_typeof(p->'inlineImages') is distinct from 'array' or jsonb_array_length(p->'inlineImages')>3 then return false;end if;
  for pic in select value from jsonb_array_elements(p->'inlineImages') loop
   if jsonb_typeof(pic) is distinct from 'object' or coalesce(pic->>'url','')='' or not voc_private.ai_draft_image_valid(pic->>'url') or char_length(coalesce(pic->>'caption',''))>800
    or coalesce(pic->>'layout','center') not in ('side','center') or coalesce(pic->>'width','100') !~ '^(30|[3-9][0-9]|100)$' then return false;end if;
  end loop;
 end if;
 if p ? 'richParagraphs' then
  if jsonb_typeof(p->'richParagraphs') is distinct from 'array' or jsonb_array_length(p->'richParagraphs')<>jsonb_array_length(b->'paragraphs') then return false;end if;
  for para in select value from jsonb_array_elements(p->'richParagraphs') loop
   if jsonb_typeof(para) is distinct from 'array' or jsonb_array_length(para)>100 then return false;end if;
   t:='';
   for seg in select value from jsonb_array_elements(para) loop
    if jsonb_typeof(seg) is distinct from 'object' or jsonb_typeof(seg->'text') is distinct from 'string' or char_length(seg->>'text')>2500
     or (seg ? 'bold' and jsonb_typeof(seg->'bold') is distinct from 'boolean') or (seg ? 'italic' and jsonb_typeof(seg->'italic') is distinct from 'boolean')
     or (seg ? 'tone' and seg->>'tone' not in ('gold','green','red','prefix')) then return false;end if;
    t:=t||(seg->>'text');
   end loop;
   if t is distinct from b->'paragraphs'->>n then return false;end if;n:=n+1;
  end loop;
 end if;
 return true;
end $$;
create or replace function voc_private.ai_draft_paragraphs(b jsonb,p jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare result jsonb:='[]';para jsonb;segments jsonb;seg jsonb;plain text;rich text;piece text;n int:=0;
begin
 for para in select value from jsonb_array_elements(b->'paragraphs') loop
  plain:=para#>>'{}';rich:='';segments:=p->'richParagraphs'->n;
  if jsonb_typeof(segments)='array' then
   if (select string_agg(value->>'text','' order by ord) from jsonb_array_elements(segments) with ordinality as x(value,ord))=plain then
    for seg in select value from jsonb_array_elements(segments) loop
     piece:=voc_private.ai_escape(seg->>'text');
     if seg->>'bold'='true' then piece:='<strong>'||piece||'</strong>';end if;
     if seg->>'italic'='true' then piece:='<em>'||piece||'</em>';end if;
     if seg->>'tone' in ('gold','green','red','prefix') then piece:='<span class="hl-'||(seg->>'tone')||'">'||piece||'</span>';end if;
     rich:=rich||piece;
    end loop;
   end if;
  end if;
  result:=result||jsonb_build_array(case when rich<>'' then rich else voc_private.ai_escape(plain) end);n:=n+1;
 end loop;
 return result;
end $$;
revoke all on function voc_private.ai_draft_image_valid(text),voc_private.ai_draft_presentation_valid(jsonb,jsonb,jsonb),voc_private.ai_draft_paragraphs(jsonb,jsonb) from public,anon,authenticated;

create or replace function public.voc_ai_draft(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor public.voc_profiles;i voc_private.ai_items;s jsonb;p jsonb;result jsonb;
begin
 select state into s from public.voc_room where id=1 for update;
 select * into actor from public.voc_profiles where id=auth.uid();
 if not found or actor.access_role not in ('owner','deputy','editor') then raise exception 'EDITOR_REQUIRED';end if;
 if actor.access_role='editor' and coalesce(s->'bannedUsers','{}') ? ('acc:'||actor.id::text) then raise exception 'BANNED';end if;
 if p_action='version' then return jsonb_build_object('version',1);end if;
 perform 1 from voc_private.ai_config where id=1 for update;
 select * into i from voc_private.ai_items where id=(p_data->>'id')::uuid for update;
 if not found or (i.kind='assistant' and actor.access_role='editor' and i.owner_id<>actor.id) then raise exception 'AI_DRAFT_NOT_FOUND';end if;
 if i.deleted_at is not null then
  if p_action='delete' then return jsonb_build_object('ok',true,'id',i.id);end if;
  raise exception 'AI_DRAFT_NOT_FOUND';
 end if;
 if p_action='get' then return to_jsonb(i);end if;
 if i.status='published' then raise exception 'AI_ALREADY_PUBLISHED';end if;
 if i.revision is distinct from (p_data->>'revision')::bigint then raise exception 'AI_REVISION_CONFLICT';end if;
 if p_action='delete' then
  -- Keep a tombstone: the rolling calendar must never recreate a deleted release date.
  if i.kind='rp' then perform public.voc_ai('pause',p_data);end if;
  -- Retire this item's in-flight snapshots; never clear a different item's lease.
  update voc_private.ai_config c set lease=null,lease_until=null where id=1 and (
   exists(select 1 from voc_private.ai_manual_jobs j where j.item_id=i.id and j.state in ('queued','running') and j.context->>'lease'=c.lease::text)
   or exists(select 1 from voc_private.ai_calendar_jobs j where j.item_id=i.id and j.state in ('queued','running') and j.context->>'lease'=c.lease::text));
  update voc_private.ai_manual_jobs set state='failed',context='{}',candidate=null,error='AI_DRAFT_NOT_READY',step_token=null,step_until=null,updated_at=now() where item_id=i.id;
  update voc_private.ai_calendar_jobs set state='failed',context='{}',candidate=null,error='AI_DRAFT_NOT_READY',step_token=null,step_until=null,updated_at=now() where item_id=i.id;
  update voc_private.ai_items set deleted_at=now(),status='paused',body=null,presentation='{}',notes='',revision=revision+1,updated_at=now() where id=i.id;
  insert into voc_private.ai_audit(actor,action,item_id) values(actor.id,'draft_deleted',i.id);
  return jsonb_build_object('ok',true,'id',i.id);
 elsif p_action='save' then
  p:=coalesce(p_data->'presentation','{}');
  if not voc_private.ai_body_valid(p_data->'body') or not voc_private.ai_draft_presentation_valid(p,p_data->'body',s) then raise exception 'AI_INVALID_PRESENTATION';end if;
  if i.body is distinct from p_data->'body' or i.notes is distinct from coalesce(p_data->>'notes',i.notes) then
   -- The ordinary text RPC is bounded to 40 KB. Private photos must never
   -- be forwarded to it: presentation is validated and stored separately here.
   perform public.voc_ai('save',p_data-'presentation');
  else
   -- A cover or typography change alone does not invalidate already checked facts.
   update voc_private.ai_items set revision=revision+1,updated_at=now() where id=i.id;
  end if;
  update voc_private.ai_items set presentation=p where id=i.id;
  insert into voc_private.ai_audit(actor,action,item_id) values(actor.id,'draft_presentation_saved',i.id);
  return jsonb_build_object('ok',true,'id',i.id);
 end if;
 raise exception 'AI_INVALID_ACTION';
end $$;
revoke all on function public.voc_ai_draft(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_draft(text,jsonb) to authenticated;
