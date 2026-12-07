-- Read-only cover usage; never sent to the text model or exposed to browsers.
create or replace function public.voc_ai_cover_usage(p_action text,p_data jsonb default '{}') returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('urls',coalesce((
  select jsonb_agg(url order by sort_group,sort_at desc) from (
   (select 0 as sort_group,extract(epoch from i.target_date::timestamp) as sort_at,m.url
    from voc_private.ai_items i join voc_private.ai_media m on m.id::text=i.body->>'imageId'
    where i.kind='rp' and i.status in ('draft','approved') and m.approved
     and i.id::text is distinct from p_data->>'id'
     and i.target_date between (select (now() at time zone timezone)::date from voc_private.ai_config where id=1)
      and (select (now() at time zone timezone)::date+13 from voc_private.ai_config where id=1)
    order by i.target_date limit 20)
   union all
   (select 1 as sort_group,case when a.value->>'createdAt' ~ '^[0-9]{1,16}$' then (a.value->>'createdAt')::numeric else 0 end as sort_at,a.value->>'bannerImage' as url
    from public.voc_room r,jsonb_each(coalesce(r.state->'articles','{}')) a
    where r.id=1 and nullif(a.value->>'bannerImage','') is not null
    order by sort_at desc limit 40)
  ) recent
 ),'[]'::jsonb))
$$;
revoke all on function public.voc_ai_cover_usage(text,jsonb) from public,anon,authenticated;
grant execute on function public.voc_ai_cover_usage(text,jsonb) to service_role;
