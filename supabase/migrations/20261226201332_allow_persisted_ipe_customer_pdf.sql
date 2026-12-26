create or replace function public.wallet_attach_customer_verification_pdf(
  p_request_id uuid,
  p_storage_path text,
  p_filename text
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_expected_path text;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  v_expected_path := v_user_id::text || '/' || p_request_id::text || '/result.pdf';
  if p_storage_path is distinct from v_expected_path then
    raise exception 'Invalid verification PDF path' using errcode='22023';
  end if;

  if not exists (
    select 1
    from public.wallet_verification_requests r
    where r.id = p_request_id
      and r.user_id = v_user_id
      and r.status = 'succeeded'
      and r.result_data_path is not null
  ) then
    raise exception 'Completed verification request not found' using errcode='P0002';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'verification-results'
      and o.name = v_expected_path
  ) then
    raise exception 'Verification PDF upload could not be confirmed' using errcode='P0002';
  end if;

  update public.wallet_verification_requests
  set result_storage_path = v_expected_path,
      result_filename = left(regexp_replace(coalesce(p_filename, 'EIS-verification-result.pdf'), '[^A-Za-z0-9._-]', '', 'g'), 120),
      result_mime_type = 'application/pdf',
      progress_message = 'Your verification and PDF are ready.',
      updated_at = now()
  where id = p_request_id
    and user_id = v_user_id
    and status = 'succeeded'
    and result_data_path is not null;

  if not found then
    raise exception 'Completed verification request not found' using errcode='P0002';
  end if;

  -- For IPE, result_storage_path is the EIS-generated current-template PDF.
  -- provider_pdf_storage_path remains untouched and preserves the original provider document.
  return true;
end;
$function$;