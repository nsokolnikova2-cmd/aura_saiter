-- Run AFTER schema.sql in Supabase SQL Editor. No secret values required.
-- Free-plan configuration: 50 MiB/file. Do not raise this to 100 MiB unless the
-- project's GLOBAL Storage limit and plan actually support it.
begin;
create or replace function public.voc_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.voc_profiles p where id=auth.uid() and
    coalesce(to_jsonb(p)->>'access_role',case when p.is_admin then 'owner' else 'member' end) in ('owner','deputy','editor'))
$$;
revoke all on function public.voc_is_admin() from public, anon;
grant execute on function public.voc_is_admin() to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('voc-videos','voc-videos',true,52428800,array['video/mp4','video/webm','video/ogg'])
on conflict (id) do update set public=true,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists voc_video_insert on storage.objects;
create policy voc_video_insert on storage.objects for insert to authenticated
with check (bucket_id='voc-videos' and public.voc_is_admin() and (storage.foldername(name))[1]=auth.uid()::text);
-- No public upload/update/delete policy. Objects are immutable, preventing an old
-- article URL from silently being replaced with another file. Bucket is public:
-- anyone with the link can play a published video. Remove orphaned uploads via Dashboard.
commit;
