-- Preserve the EIS merchant reference recorded before an upstream request.
-- The Arewa Smart transaction reference remains in provider_reference.
CREATE OR REPLACE FUNCTION public.wallet_complete_arewasmart_verification(
  p_request_id uuid,
  p_provider_reference text,
  p_provider_cost numeric,
  p_safe_result jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_request public.wallet_verification_requests%rowtype;
  v_user_id uuid;
  v_wallet_id uuid;
  v_is_async boolean;
BEGIN
  IF coalesce((select auth.jwt()->>'role'),'') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING errcode='42501';
  END IF;
  IF p_provider_cost IS NULL OR p_provider_cost < 0
     OR p_safe_result IS NULL OR jsonb_typeof(p_safe_result) <> 'object' THEN
    RAISE EXCEPTION 'Invalid provider settlement';
  END IF;

  SELECT user_id INTO v_user_id
  FROM public.wallet_verification_requests WHERE id=p_request_id;
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Verification request not found'; END IF;

  SELECT id INTO v_wallet_id
  FROM public.wallet_accounts WHERE user_id=v_user_id FOR UPDATE;
  SELECT * INTO v_request
  FROM public.wallet_verification_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verification request not found'; END IF;

  v_is_async := v_request.service_type IN ('nin_ipe','nin_personalisation','bvn_retrieval');

  IF p_provider_cost > v_request.charged_amount THEN
    RAISE EXCEPTION 'Provider cost exceeds customer charge; manual reconciliation required';
  END IF;
  IF v_request.status='succeeded' THEN RETURN true; END IF;
  IF v_request.status NOT IN ('processing','unknown') THEN
    RAISE EXCEPTION 'Verification request is not completable';
  END IF;
  IF v_is_async AND (
    v_request.result_data_path IS NULL
    OR coalesce(p_safe_result->>'result_saved','false') <> 'true'
  ) THEN
    RAISE EXCEPTION 'Async verification cannot complete before its provider result is securely saved';
  END IF;

  UPDATE public.wallet_verification_requests
  SET status='succeeded',
      provider_name='Arewa Smart',
      provider_cost=round(p_provider_cost,2),
      gross_margin=CASE WHEN wallet_charged
        THEN round(charged_amount-p_provider_cost,2)
        ELSE round(0-p_provider_cost,2) END,
      provider_transaction_ref=coalesce(
        nullif(left(provider_transaction_ref,160),''),
        nullif(left(coalesce(p_provider_reference,''),160),'')
      ),
      provider_reference=coalesce(
        provider_reference,
        nullif(left(coalesce(p_provider_reference,''),160),'')
      ),
      safe_result=p_safe_result,
      last_provider_status=CASE WHEN v_is_async THEN 'completed' ELSE last_provider_status END,
      last_provider_check_at=CASE WHEN v_is_async THEN now() ELSE last_provider_check_at END,
      progress_message=CASE
        WHEN v_is_async AND (result_storage_path IS NOT NULL OR provider_pdf_storage_path IS NOT NULL)
          THEN 'Arewa Smart has completed your request. Your PDF result is securely saved and ready.'
        WHEN v_is_async
          THEN 'Arewa Smart has completed your request. Your information result is securely saved and ready.'
        ELSE 'Your verification is complete. Your result is ready.'
      END,
      next_provider_check_at=null,
      failure_code=null,
      updated_at=now(),
      completed_at=now()
  WHERE id=p_request_id;
  RETURN true;
END;
$function$;
