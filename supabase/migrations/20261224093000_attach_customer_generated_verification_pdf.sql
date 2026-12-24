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
  update public.wallet_verification_requests
  set result_storage_path=v_expected_path,
      result_filename=left(regexp_replace(coalesce(p_filename,'EIS-verification-result.pdf'),'[^A-Za-z0-9._-]','','g'),120),
      result_mime_type='application/pdf',
      progress_message='Your verification and PDF are ready.',
      updated_at=now()
  where id=p_request_id
    and user_id=v_user_id
    and status='succeeded'
    and result_data_path is not null;
  if not found then
    raise exception 'Completed verification request not found' using errcode='P0002';
  end if;
  return true;
end;
$function$;
revoke all on function public.wallet_attach_customer_verification_pdf(uuid,text,text) from public, anon;
grant execute on function public.wallet_attach_customer_verification_pdf(uuid,text,text) to authenticated;
