-- The paid application RPC requires a signed-in customer (auth.uid()).
-- Keep it available to authenticated customers, but remove the unnecessary anon/PUBLIC entry point.
REVOKE EXECUTE ON FUNCTION public.submit_application_with_payment(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_application_with_payment(text, jsonb) TO authenticated;
