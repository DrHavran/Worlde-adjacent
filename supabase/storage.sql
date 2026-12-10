-- Avatar storage setup. Run once in the Supabase dashboard SQL editor (safe to re-run).
--
-- Free-tier protection: the bucket rejects files over 100 KB (the browser resizes
-- pictures to 256x256 WebP, ~10-30 KB), and RLS allows exactly one file per user,
-- at avatars/<uid>/avatar, so nobody can fill the quota with extra uploads.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 102400, array['image/webp','image/jpeg','image/png'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- exactly one object per user: avatars/<uid>/avatar
drop policy if exists "avatars: read own" on storage.objects;
create policy "avatars: read own"   on storage.objects for select to authenticated
  using      (bucket_id = 'avatars' and name = auth.uid()::text || '/avatar');

drop policy if exists "avatars: insert own" on storage.objects;
create policy "avatars: insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and name = auth.uid()::text || '/avatar');

drop policy if exists "avatars: update own" on storage.objects;
create policy "avatars: update own" on storage.objects for update to authenticated
  using      (bucket_id = 'avatars' and name = auth.uid()::text || '/avatar')
  with check (bucket_id = 'avatars' and name = auth.uid()::text || '/avatar');

drop policy if exists "avatars: delete own" on storage.objects;
create policy "avatars: delete own" on storage.objects for delete to authenticated
  using      (bucket_id = 'avatars' and name = auth.uid()::text || '/avatar');
