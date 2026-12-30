-- Keep EIS-owned application workflows independent from provider verification.
-- Validate these forms in the database so client-side checks cannot be bypassed.

create or replace function public.assert_service_form_schema(
  p_service_id uuid,
  p_form_data jsonb
)
returns void
language plpgsql
set search_path to ''
as $function$
declare
  v_schema jsonb;
  v_field jsonb;
  v_key text;
  v_value text;
  v_is_legacy_bvn_user boolean;
begin
  v_is_legacy_bvn_user := p_service_id in (
    '4f50c6ba-1730-4067-8d79-affc53f69050'::uuid,
    'eb35ee73-f1b4-4530-9a1f-a16e8381a811'::uuid
  );

  select form_schema
    into v_schema
  from public.services
  where id = p_service_id;

  if not found then
    raise exception 'Service not found';
  end if;

  -- Schema-driven services retain the existing generic validation.
  -- Kegow and Parkway intentionally use the legacy form and have no schema.
  if v_schema is not null and jsonb_typeof(v_schema) = 'array' then
    if jsonb_array_length(v_schema) > 0 then
      for v_field in
      select value from jsonb_array_elements(v_schema)
    loop
      v_key := coalesce(v_field->>'name', v_field->>'key');
      if v_key is null or v_key !~ '^[a-zA-Z][a-zA-Z0-9_]{1,59}$' then
        raise exception 'This service form has an invalid field configuration.';
      end if;

      v_value := nullif(btrim(p_form_data->>v_key), '');
      if coalesce((v_field->>'required')::boolean, false) and v_value is null then
        raise exception 'Please complete the required field: %', coalesce(v_field->>'label', v_key);
      end if;

      if v_value is not null and coalesce(v_field->>'type', 'text') = 'select'
         and not exists (
           select 1
           from jsonb_array_elements_text(coalesce(v_field->'options', '[]'::jsonb)) opt
           where opt = v_value
         ) then
        raise exception 'Please choose a valid option for: %', coalesce(v_field->>'label', v_key);
      end if;

      if v_value is not null and coalesce(v_field->>'type', 'text') = 'email'
         and v_value !~* '^[A-Z0-9.!#$%&''*+/=?^`{|}~-]+@[A-Z0-9-]+(\.[A-Z0-9-]+)+$' then
        raise exception 'Please enter a valid email address for: %', coalesce(v_field->>'label', v_key);
      end if;
      end loop;
    elsif not v_is_legacy_bvn_user then
      return;
    end if;
  elsif not v_is_legacy_bvn_user then
    return;
  end if;

  -- Identity numbers and phone numbers in all four modification services
  -- must be exactly 11 numeric digits, regardless of browser validation.
  if p_service_id in (
    '0ce97c23-6c8e-4745-9928-be2cd61c32c3'::uuid,
    '74e05f69-88c6-49cb-b83f-ac1a55a68957'::uuid,
    '00993656-6ab2-482e-8998-947cbd54a44d'::uuid,
    '4da25e95-2168-40b6-99a1-40fd82099b0b'::uuid
  ) then
    foreach v_key in array array['bvn', 'nin', 'phone_no'] loop
      v_value := nullif(btrim(p_form_data->>v_key), '');
      if v_value is null or v_value !~ '^[0-9]{11}$' then
        raise exception '% must contain exactly 11 digits.', upper(replace(v_key, '_', ' '));
      end if;
    end loop;
  end if;

  -- The legacy Kegow/Parkway form has no form_schema, so enforce every
  -- required field and its key formats explicitly here.
  if v_is_legacy_bvn_user then
    foreach v_key in array array[
      'kegow_acc_number',
      'agent_location_state',
      'bvn_no',
      'bank_name',
      'account_no',
      'account_name',
      'agent_first_name',
      'last_name',
      'email',
      'alternative_email',
      'phone',
      'alternative_phone_no',
      'home_address',
      'state_of_residence',
      'date_of_birth',
      'local_govt',
      'geo_political_zone'
    ] loop
      v_value := nullif(btrim(p_form_data->>v_key), '');
      if v_value is null then
        raise exception 'Please complete the required field: %.', replace(v_key, '_', ' ');
      end if;
    end loop;

    if btrim(p_form_data->>'kegow_acc_number') !~ '^[0-9]{10}$' then
      raise exception 'Kegow/Parkway account number must contain exactly 10 digits.';
    end if;
    if btrim(p_form_data->>'account_no') !~ '^[0-9]{10}$' then
      raise exception 'Account number must contain exactly 10 digits.';
    end if;
    if btrim(p_form_data->>'bvn_no') !~ '^[0-9]{11}$' then
      raise exception 'BVN must contain exactly 11 digits.';
    end if;
    foreach v_key in array array['phone', 'alternative_phone_no'] loop
      if btrim(p_form_data->>v_key) !~ '^[0-9]{11}$' then
        raise exception '% must contain exactly 11 digits.', replace(v_key, '_', ' ');
      end if;
    end loop;
    foreach v_key in array array['email', 'alternative_email'] loop
      if btrim(p_form_data->>v_key) !~* '^[A-Z0-9.!#$%&''*+/=?^`{|}~-]+@[A-Z0-9-]+(\.[A-Z0-9-]+)+$' then
        raise exception 'Please enter a valid % address.', replace(v_key, '_', ' ');
      end if;
    end loop;

    if p_form_data->>'geo_political_zone' not in (
      'North Central', 'North East', 'North West',
      'South East', 'South South', 'South West'
    ) then
      raise exception 'Please choose a valid geopolitical zone.';
    end if;

    v_value := btrim(p_form_data->>'date_of_birth');
    if v_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Please enter a valid date of birth.';
    end if;
    begin
      perform v_value::date;
    exception when others then
      raise exception 'Please enter a valid date of birth.';
    end;
  end if;

  -- DOB modification services must carry valid old and new ISO dates.
  if p_service_id in (
    '0ce97c23-6c8e-4745-9928-be2cd61c32c3'::uuid,
    '00993656-6ab2-482e-8998-947cbd54a44d'::uuid
  ) then
    foreach v_key in array array['old_date_of_birth', 'new_date_of_birth'] loop
      v_value := nullif(btrim(p_form_data->>v_key), '');
      if v_value is null or v_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception '% is required in YYYY-MM-DD format.', replace(v_key, '_', ' ');
      end if;
      begin
        perform v_value::date;
      exception when others then
        raise exception 'Please enter a valid %.', replace(v_key, '_', ' ');
      end;
    end loop;
  end if;
end;
$function$;
