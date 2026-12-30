insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'verification-templates',
  'verification-templates',
  false,
  15728640,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'Super admins can read verification templates'
  ) then
    create policy "Super admins can read verification templates"
      on storage.objects for select to authenticated
      using (bucket_id = 'verification-templates' and is_super_admin());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'Super admins can upload verification templates'
  ) then
    create policy "Super admins can upload verification templates"
      on storage.objects for insert to authenticated
      with check (bucket_id = 'verification-templates' and is_super_admin());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'Super admins can update verification templates'
  ) then
    create policy "Super admins can update verification templates"
      on storage.objects for update to authenticated
      using (bucket_id = 'verification-templates' and is_super_admin())
      with check (bucket_id = 'verification-templates' and is_super_admin());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'Super admins can delete verification templates'
  ) then
    create policy "Super admins can delete verification templates"
      on storage.objects for delete to authenticated
      using (bucket_id = 'verification-templates' and is_super_admin());
  end if;
end
$$;
