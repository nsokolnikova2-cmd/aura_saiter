-- Manual links between publications ("Связать с публикациями").
-- Additive and repeatable. Links travel from AI drafts, member proposals and scheduled
-- posts into the published article; every stored list is cleaned on the server.
-- No accounts, articles, votes, AI schedules, quotas or keys are changed.
begin;
do $$ begin
 if to_regclass('public.voc_room') is null then raise exception 'Install schema.sql first';end if;
end $$;
create schema if not exists voc_private;
revoke all on schema voc_private from public,anon,authenticated;

-- Existing article IDs only, no self-link, no duplicates, order kept, technical cap 500.
create or replace function voc_private.clean_post_links(v jsonb,s jsonb,self text) returns jsonb
language plpgsql immutable set search_path='' as $$
declare out jsonb:='[]';x jsonb;arts jsonb:=coalesce(s->'articles','{}');
begin
 if jsonb_typeof(v) is distinct from 'array' then return null;end if;
 for x in select value from jsonb_array_elements(v) loop
  exit when jsonb_array_length(out)>=500;
  if jsonb_typeof(x)='string' and char_length(x#>>'{}') between 1 and 200 and x#>>'{}' is distinct from self
   and arts ? (x#>>'{}') and not out @> jsonb_build_array(x) then out:=out||jsonb_build_array(x);end if;
 end loop;
 return case when jsonb_array_length(out)>0 then out end;
end $$;
revoke all on function voc_private.clean_post_links(jsonb,jsonb,text) from public,anon,authenticated;

-- Only NEW articles and articles whose links changed are examined (one join, no per-article lookups
-- into the whole site), so saving a post stays fast on a large site.
create or replace function voc_private.post_links_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare k text;a jsonb;prev jsonb;links jsonb;articles jsonb;changed boolean:=false;
begin
 articles:=new.state->'articles';
 if jsonb_typeof(articles) is distinct from 'object' then return new;end if;
 for k,a,prev in select n.key,n.value,o.value from jsonb_each(articles) n
   left join jsonb_each(coalesce(old.state->'articles','{}')) o on o.key=n.key
   where jsonb_typeof(n.value)='object' and (o.key is null or n.value->'relatedPosts' is distinct from o.value->'relatedPosts') loop
  links:=null;
  if prev is null and not a ? 'relatedPosts' then
   -- A newly published draft/proposal takes the links chosen before publication.
   if k ~ '^ai-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and to_regclass('voc_private.ai_items') is not null then
    execute 'select presentation->''relatedPosts'' from voc_private.ai_items where id=$1' into links using substr(k,4)::uuid;
   elsif a->>'suggestionId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and to_regclass('voc_private.post_suggestions') is not null then
    execute 'select payload->''relatedPosts'' from voc_private.post_suggestions where id=$1' into links using (a->>'suggestionId')::uuid;
   end if;
   if links is null then continue;end if;
   a:=a||jsonb_build_object('relatedPosts',links);
  end if;
  if a ? 'relatedPosts' then
   links:=voc_private.clean_post_links(a->'relatedPosts',new.state,k);
   a:=case when links is null then a-'relatedPosts' else a||jsonb_build_object('relatedPosts',links) end;
  end if;
  if a is distinct from articles->k then articles:=jsonb_set(articles,array[k],a);changed:=true;end if;
 end loop;
 if changed then new.state:=jsonb_set(new.state,'{articles}',articles);end if;
 return new;
end $$;
revoke all on function voc_private.post_links_guard() from public,anon,authenticated;
drop trigger if exists voc_post_links on public.voc_room;
create trigger voc_post_links before update of state on public.voc_room for each row
 when(old.state->'articles' is distinct from new.state->'articles') execute function voc_private.post_links_guard();

-- Member proposals: keep optional links in the validated payload (same rules as before).
create or replace function voc_private.suggestion_payload(b jsonb,s jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare x jsonb;section_id text;links jsonb;
begin
 if jsonb_typeof(b) is distinct from 'object'
  or jsonb_typeof(b->'title') is distinct from 'string' or char_length(trim(b->>'title')) not between 3 and 180
  or (b ? 'lead' and jsonb_typeof(b->'lead') is distinct from 'string') or char_length(coalesce(b->>'lead',''))>800
  or jsonb_typeof(b->'paragraphs') is distinct from 'array' then raise exception 'SUGGESTION_INVALID';end if;
 if jsonb_array_length(b->'paragraphs') not between 1 and 12 then raise exception 'SUGGESTION_INVALID';end if;
 for x in select value from jsonb_array_elements(b->'paragraphs') loop
  if jsonb_typeof(x) is distinct from 'string' or char_length(trim(x#>>'{}')) not between 1 and 2500 then raise exception 'SUGGESTION_INVALID';end if;
 end loop;
 if b ? 'relatedPosts' and (jsonb_typeof(b->'relatedPosts') is distinct from 'array' or jsonb_array_length(b->'relatedPosts')>500) then raise exception 'SUGGESTION_INVALID';end if;
 section_id:=b->>'sectionId';
 if section_id is null or section_id in ('main','archive') or not exists(select 1 from jsonb_array_elements(coalesce(s->'navItems','[]')) n where n->>'id'=section_id) then raise exception 'SUGGESTION_SECTION_INVALID';end if;
 links:=voc_private.clean_post_links(b->'relatedPosts',s,null);
 return jsonb_build_object('title',trim(b->>'title'),'lead',trim(coalesce(b->>'lead','')),'sectionId',section_id,'paragraphs',b->'paragraphs')
  ||case when links is null then '{}'::jsonb else jsonb_build_object('relatedPosts',links) end;
end $$;
revoke all on function voc_private.suggestion_payload(jsonb,jsonb) from public,anon,authenticated;

-- Personal proposal drafts keep their links too. Installed only with the proposals module.
do $do$ begin
 if to_regprocedure('public.voc_post_suggestions(text,jsonb)') is null or to_regclass('voc_private.post_suggestions') is null then return;end if;
 if to_regprocedure('public.voc_post_suggestions_before_links(text,jsonb)') is null then
  alter function public.voc_post_suggestions(text,jsonb) rename to voc_post_suggestions_before_links;
 end if;
 revoke all on function public.voc_post_suggestions_before_links(text,jsonb) from public,anon,authenticated;
 execute $f$
 create or replace function public.voc_post_suggestions(p_action text,p_data jsonb default '{}') returns jsonb
 language plpgsql security definer set search_path='' as $b$
 declare result jsonb;s jsonb;links jsonb;d jsonb;
 begin
  result:=public.voc_post_suggestions_before_links(p_action,p_data);
  if p_action='draft_save' and jsonb_typeof(p_data->'draft')='object' and result->>'status'='draft' and result->>'id' is not null then
   if (p_data->'draft') ? 'relatedPosts' and (jsonb_typeof(p_data->'draft'->'relatedPosts') is distinct from 'array' or jsonb_array_length(p_data->'draft'->'relatedPosts')>500) then raise exception 'SUGGESTION_INVALID';end if;
   select state into s from public.voc_room where id=1;
   links:=voc_private.clean_post_links(p_data->'draft'->'relatedPosts',s,null);
   update voc_private.post_suggestions set draft=case when links is null then draft-'relatedPosts' else draft||jsonb_build_object('relatedPosts',links) end
    where id=(result->>'id')::uuid and author_id=auth.uid() and status='draft' returning draft into d;
   if d is not null then result:=result||jsonb_build_object('draft',d);end if;
  end if;
  return result;
 end $b$;
 $f$;
 revoke all on function public.voc_post_suggestions(text,jsonb) from public,anon,authenticated;
 grant execute on function public.voc_post_suggestions(text,jsonb) to authenticated;
end $do$;
notify pgrst,'reload schema';
commit;
