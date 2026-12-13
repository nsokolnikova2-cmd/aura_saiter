-- Photos in posts are stored as files in Supabase Storage (public bucket voc-images) instead of
-- inside the site data. Only the https link goes into the post: the site stays small and loads fast.
-- Uploads: owner/deputy/editor only, each into their own folder; files are immutable (no update/delete
-- policy), so a published link can never be swapped for another picture. Repeatable.
-- If this step cannot create the storage rules (unusual project permissions) it only prints a NOTICE:
-- the site then keeps working with the old small embedded photos.
begin;
create or replace function public.voc_storage_staff()
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.voc_profiles p where p.id=auth.uid() and
    coalesce(to_jsonb(p)->>'access_role',case when p.is_admin then 'owner' else 'member' end) in ('owner','deputy','editor'))
$$;
revoke all on function public.voc_storage_staff() from public,anon;
grant execute on function public.voc_storage_staff() to authenticated;

do $$
begin
  insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('voc-images','voc-images',true,5242880,array['image/jpeg','image/webp','image/png'])
  on conflict (id) do update set public=true,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
  -- Video bucket from storage.sql, in case it was never installed (same settings, idempotent).
  insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('voc-videos','voc-videos',true,52428800,array['video/mp4','video/webm','video/ogg'])
  on conflict (id) do nothing;
  execute 'drop policy if exists voc_photo_insert on storage.objects';
  execute $p$create policy voc_photo_insert on storage.objects for insert to authenticated
    with check (bucket_id='voc-images' and public.voc_storage_staff() and (storage.foldername(name))[1]=auth.uid()::text)$p$;
  if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='voc_video_insert') then
    execute $p$create policy voc_video_insert on storage.objects for insert to authenticated
      with check (bucket_id='voc-videos' and public.voc_storage_staff() and (storage.foldername(name))[1]=auth.uid()::text)$p$;
  end if;
exception when insufficient_privilege or undefined_table or invalid_schema_name then
  raise notice 'Хранилище фото не настроено (%). Сайт продолжит хранить фото внутри публикаций.', sqlerrm;
end $$;
commit;
