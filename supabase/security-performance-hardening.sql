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

-- Remove only two verified duplicate/redundant SELECT policies.
-- chat_conversations: the retained "Users can view own conversation" policy
-- has the exact same authenticated role, command and predicate.
drop policy if exists "Users can view own conversations"
  on public.chat_conversations;

-- notifications: the retained "Users can view their notifications" predicate
-- includes user_id = auth.uid() AND additionally permits admins to view all.
-- Keeping it preserves customer access and admin access.
drop policy if exists "Users can view own notifications"
  on public.notifications;

commit;

-- Intentionally not changed in this script:
-- * Other multiple-permissive-policy warnings combine separate access paths
--   (for example customer-owned rows plus admin access) and are not duplicates.
-- * RLS policies using auth.uid() should be rewritten to (select auth.uid())
--   only after exact policy-by-policy review and local authorization tests.
-- * No policies were dropped where their USING/WITH CHECK semantics differed.
