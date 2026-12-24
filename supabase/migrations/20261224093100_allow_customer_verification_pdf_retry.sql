drop policy if exists "Customers can update own verification PDF files" on storage.objects;
create policy "Customers can update own verification PDF files"
  on storage.objects for update to authenticated
  using (
    bucket_id='verification-results'
    and (storage.foldername(name))[1]=(select auth.uid())::text
    and storage.extension(name)='pdf'
  )
  with check (
    bucket_id='verification-results'
    and (storage.foldername(name))[1]=(select auth.uid())::text
    and storage.extension(name)='pdf'
  );
