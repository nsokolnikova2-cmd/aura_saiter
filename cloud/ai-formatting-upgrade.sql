-- Additive upgrade for ALL AI draft kinds: assistant, editor topic, RP/calendar.
-- Install after AI-DRAFTS and any scheduling/AI publisher installers already used.
-- Does not call the model, publish old items, alter schedules, quotas or keys.
begin;
do $$ begin
 if to_regprocedure('public.voc_ai_draft(text,jsonb)') is null
   or to_regprocedure('voc_private.ai_draft_presentation_valid(jsonb,jsonb,jsonb)') is null
   or to_regprocedure('voc_private.ai_publish(uuid)') is null then
  raise exception 'Install AI-DRAFTS before ai-formatting-upgrade.sql';
 end if;
end $$;
create or replace function voc_private.ai_draft_presentation_valid(p jsonb,b jsonb,s jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare pic jsonb;para jsonb;seg jsonb;n int:=0;t text;poll jsonb;opt jsonb;ids text[];labels text[];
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
 if p ? 'poll' then
  poll:=p->'poll';
  if jsonb_typeof(poll) is distinct from 'object' or jsonb_typeof(poll->'enabled') is distinct from 'boolean' then return false;end if;
  if poll->>'enabled'='true' then
   if jsonb_typeof(poll->'question') is distinct from 'string' or char_length(trim(poll->>'question')) not between 1 and 300
     or jsonb_typeof(poll->'options') is distinct from 'array' then return false;end if;
   if jsonb_array_length(poll->'options') not between 2 and 10 then return false;end if;
   ids:='{}';labels:='{}';
   for opt in select value from jsonb_array_elements(poll->'options') loop
    if jsonb_typeof(opt) is distinct from 'object' or jsonb_typeof(opt->'id') is distinct from 'string' or opt->>'id' !~ '^[a-zA-Z0-9_-]{1,80}$'
     or jsonb_typeof(opt->'label') is distinct from 'string' or char_length(trim(opt->>'label')) not between 1 and 80
     or opt->>'id'=any(ids) or lower(trim(opt->>'label'))=any(labels) then return false;end if;
    ids:=array_append(ids,opt->>'id');labels:=array_append(labels,lower(trim(opt->>'label')));
   end loop;
  end if;
 end if;
 if p ? 'richParagraphs' then
  if jsonb_typeof(p->'richParagraphs') is distinct from 'array' or jsonb_array_length(p->'richParagraphs')<>jsonb_array_length(b->'paragraphs') then return false;end if;
  for para in select value from jsonb_array_elements(p->'richParagraphs') loop
   if jsonb_typeof(para) is distinct from 'array' or jsonb_array_length(para)>100 then return false;end if;
   t:='';
   for seg in select value from jsonb_array_elements(para) loop
    if jsonb_typeof(seg) is distinct from 'object' or jsonb_typeof(seg->'text') is distinct from 'string' or char_length(seg->>'text')>2500
     or (seg ? 'bold' and jsonb_typeof(seg->'bold') is distinct from 'boolean') or (seg ? 'italic' and jsonb_typeof(seg->'italic') is distinct from 'boolean')
     or (seg ? 'tone' and (jsonb_typeof(seg->'tone') is distinct from 'string' or seg->>'tone' not in ('gold','green','red','prefix','cyan','orange','purple','pink','white','silver','lime','teal','default')))
     or (seg ? 'size' and (jsonb_typeof(seg->'size') is distinct from 'string' or seg->>'size' not in ('xs','sm','base','lg','xl','2xl'))) then return false;end if;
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
     if seg->>'tone' in ('gold','green','red','prefix','cyan','orange','purple','pink','white','silver','lime','teal','default') then piece:='<span class="hl-'||(seg->>'tone')||'">'||piece||'</span>';end if;
     if seg->>'size' in ('xs','sm','base','lg','xl','2xl') then piece:='<span class="text-'||(seg->>'size')||'">'||piece||'</span>';end if;
     rich:=rich||piece;
    end loop;
   end if;
  end if;
  result:=result||jsonb_build_array(case when rich<>'' then rich else voc_private.ai_escape(plain) end);n:=n+1;
 end loop;
 return result;
end $$;

revoke all on function voc_private.ai_draft_presentation_valid(jsonb,jsonb,jsonb),voc_private.ai_draft_paragraphs(jsonb,jsonb) from public,anon,authenticated;

-- Preserve the installed save/CAS/ACL and publication/fact-check/schedule logic.
do $$ begin
 if to_regprocedure('public.voc_ai_draft_before_formatting(text,jsonb)') is null then
  alter function public.voc_ai_draft(text,jsonb) rename to voc_ai_draft_before_formatting;
 end if;
 if to_regprocedure('voc_private.ai_publish_before_formatting(uuid)') is null then
  alter function voc_private.ai_publish(uuid) rename to ai_publish_before_formatting;
 end if;
end $$;
revoke all on function public.voc_ai_draft_before_formatting(text,jsonb),voc_private.ai_publish_before_formatting(uuid) from public,anon,authenticated;

create or replace function public.voc_ai_draft(p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 -- The original version action authenticates and checks editorial rights too.
 result:=public.voc_ai_draft_before_formatting(p_action,p_data);
 if p_action='version' then return result||jsonb_build_object('version',2);end if;
 return result;
end $$;
revoke all on function public.voc_ai_draft(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_draft(text,jsonb) to authenticated;

create or replace function voc_private.ai_publish(p_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare i voc_private.ai_items; s jsonb; pid text; article jsonb; poll jsonb; old_published boolean;
begin
 -- Same room->item lock order as the existing publisher/scheduler.
 select state into s from public.voc_room where id=1 for update;
 select * into i from voc_private.ai_items where id=p_id for update;
 old_published:=i.status='published';
 pid:=voc_private.ai_publish_before_formatting(p_id);
 -- Idempotent publication must not overwrite later manual edits or poll votes.
 if pid is null or old_published then return pid;end if;
 poll:=i.presentation->'poll';
 if poll is null then return pid;end if;
 -- New presentation was validated on save, but fail closed for legacy direct writes.
 if not voc_private.ai_draft_presentation_valid(i.presentation,i.body,s) then raise exception 'AI_INVALID_PRESENTATION';end if;
 select state into s from public.voc_room where id=1;
 article:=s->'articles'->pid;
 if article is null then raise exception 'AI_SITE_NOT_INITIALIZED';end if;
 if poll->>'enabled'='true' then
  article:=(article-'pollDisabled')||jsonb_build_object('issuePoll',jsonb_build_object(
   'id','poll-'||pid,'title','ОПРОС','question',trim(poll->>'question'),'options',poll->'options',
   'leftLabel',poll->'options'->0->>'label','rightLabel',poll->'options'->1->>'label','baseLeft',0,'baseRight',0));
 else
  article:=article||jsonb_build_object('pollDisabled',true,'issuePoll',null);
 end if;
 -- Same transaction/revision as the original publication; no intermediate article leaks.
 update public.voc_room set state=jsonb_set(s,array['articles',pid],article) where id=1;
 return pid;
end $$;
revoke all on function voc_private.ai_publish(uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
