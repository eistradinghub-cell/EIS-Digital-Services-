-- Ensure one paid application can be linked to a payment reference only once.
-- Free/Super Admin applications keep a NULL payment_reference and are unaffected.
create unique index if not exists applications_payment_reference_unique_idx
  on public.applications (payment_reference)
  where payment_reference is not null;

create or replace function public.submit_application_with_payment(
  p_payment_reference text,
  p_form_data jsonb
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid;
  v_payment public.payments%rowtype;
  v_service_id uuid;
  v_application_id uuid;
  v_first_name text;
  v_last_name text;
  v_applicant_name text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = v_user_id and role = 'super_admin'
  ) and exists (
    select 1 from public.site_runtime_status
    where id = true and maintenance_enabled = true
  ) then
    raise exception 'The website is temporarily under maintenance. Please try again later.';
  end if;

  if p_payment_reference is null or btrim(p_payment_reference) = '' then
    raise exception 'A verified payment reference is required';
  end if;

  if p_form_data is null or jsonb_typeof(p_form_data) <> 'object' then
    raise exception 'Invalid application form data';
  end if;

  -- Serialize every submission attempt for this payment reference.
  select * into v_payment
  from public.payments
  where reference = p_payment_reference
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Payment record not found';
  end if;

  -- A previous request may have committed the application but lost its HTTP
  -- response. Return that same application ID instead of asking the customer
  -- to pay again or reporting a false submission failure.
  select id into v_application_id
  from public.applications
  where payment_reference = p_payment_reference
    and user_id = v_user_id
  limit 1;

  if v_application_id is not null then
    return v_application_id;
  end if;

  if v_payment.status <> 'successful' then
    raise exception 'Payment has not been confirmed';
  end if;

  v_service_id := v_payment.service_id;
  if v_service_id is null then
    select s.id into v_service_id
    from public.services s
    where s.name = v_payment.service_name
    order by s.created_at desc
    limit 1;
  end if;

  if v_service_id is null then
    raise exception 'The service linked to this payment is no longer available';
  end if;

  perform public.assert_service_form_schema(v_service_id, p_form_data);

  v_first_name := coalesce(
    nullif(btrim(p_form_data->>'first_name'), ''),
    nullif(btrim(p_form_data->>'agent_first_name'), '')
  );
  v_last_name := coalesce(
    nullif(btrim(p_form_data->>'last_name'), ''),
    nullif(btrim(p_form_data->>'surname'), '')
  );
  v_applicant_name := coalesce(
    nullif(btrim(p_form_data->>'full_name'), ''),
    nullif(btrim(p_form_data->>'applicant_name'), ''),
    nullif(btrim(concat_ws(' ', v_first_name, v_last_name)), ''),
    nullif(btrim(p_form_data->>'name'), '')
  );

  insert into public.applications (
    user_id, service_id, service_name, amount, status,
    form_data, applicant_name, payment_reference
  )
  values (
    v_user_id, v_service_id, v_payment.service_name, v_payment.amount,
    'In review', p_form_data, v_applicant_name, v_payment.reference
  )
  returning id into v_application_id;

  update public.payments
  set status = 'used', updated_at = timezone('utc', now())
  where id = v_payment.id and status = 'successful';

  if not found then
    raise exception 'Payment has already been used';
  end if;

  return v_application_id;
end;
$function$;
