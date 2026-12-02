-- EIS Digital Services: reviewed production hardening follow-up.
-- This file is a proposed SQL change only. It has NOT been executed.
-- Review against the target schema and test in a disposable/local database first.

begin;

-- The function already checks auth.uid() internally, but it is SECURITY DEFINER.
-- Remove the unnecessary anonymous EXECUTE grant while preserving signed-in
-- customer and trusted server-side execution.
revoke execute on function public.submit_application_with_payment(text, jsonb)
  from public, anon;

grant execute on function public.submit_application_with_payment(text, jsonb)
  to authenticated, service_role;

-- Add indexes for the three foreign-key columns reported by Supabase advisors.
-- These support joins and parent-row update/delete checks; IF NOT EXISTS makes
-- this script safe to re-run after a successful application.
create index if not exists google_form_transfers_attempted_by_idx
  on public.google_form_transfers (attempted_by);

create index if not exists payments_service_id_idx
  on public.payments (service_id);

create index if not exists site_runtime_status_updated_by_idx
  on public.site_runtime_status (updated_by);

commit;

-- Intentionally not changed in this script:
-- * RLS policies with auth.uid() calls need policy-by-policy rewrites using
--   (select auth.uid()). Preserve each policy's role, command, USING and
--   WITH CHECK semantics and test admin/customer access before replacing.
-- * Multiple-permissive-policy advisor warnings are not all duplicates.
--   Some are intentional (admin + owner access); do not drop them blindly.
-- * The two identical customer SELECT policies on chat_conversations and the
--   duplicate/overlapping notifications policies need separate semantic review.
