-- Tighten verification reconciliation RPC access and retire legacy Basic/Advanced catalogue entries.
-- Existing request history is preserved; this only prevents new reservations for retired services.
revoke all on function public.admin_list_verification_reconciliation(integer, integer, text, text) from public;
revoke all on function public.admin_list_verification_reconciliation(integer, integer, text, text) from anon;
grant execute on function public.admin_list_verification_reconciliation(integer, integer, text, text) to authenticated;

update public.services
set is_enabled = false
where id in (
  '865a1e1d-410c-4e6a-92f5-2b6cb2936bf5'::uuid, -- NIN Basic Verification
  '5cb70873-9106-4f31-8c43-b8ae59bd7730'::uuid, -- NIN Advanced Verification
  '31402b31-c780-41d0-8d6e-f7c7c596dcc7'::uuid, -- BVN Basic Verification
  '42e4d905-ceef-4558-89ee-b52219f014a5'::uuid  -- BVN Advanced Verification
)
and is_enabled is distinct from false;
