-- Read-only Admin reconciliation view for verification requests and their wallet ledger.
-- No customer identity numbers or verification payloads are exposed by this RPC.
create or replace function public.admin_list_verification_reconciliation(
  p_limit integer default 25,
  p_offset integer default 0,
  p_status text default 'all',
  p_search text default ''
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 25), 100));
  v_offset integer := greatest(0, least(coalesce(p_offset, 0), 1000000));
  v_status text := lower(trim(coalesce(p_status, 'all')));
  v_search text := left(trim(coalesce(p_search, '')), 120);
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if v_status not in ('all', 'processing', 'unknown', 'succeeded', 'failed') then
    raise exception 'Unsupported verification status filter' using errcode = '22023';
  end if;

  with ledger_totals as (
    select
      wl.metadata ->> 'request_id' as request_id,
      coalesce(sum(wl.amount) filter (
        where wl.direction = 'debit' and wl.entry_type = 'verification_charge'
      ), 0)::numeric(14,2) as debit_total,
      coalesce(sum(wl.amount) filter (
        where wl.direction = 'credit' and wl.entry_type = 'verification_refund'
      ), 0)::numeric(14,2) as refund_total
    from public.wallet_ledger wl
    where wl.metadata ? 'request_id'
      and wl.entry_type in ('verification_charge', 'verification_refund')
    group by wl.metadata ->> 'request_id'
  ),
  all_requests as (
    select
      r.id,
      r.user_id,
      r.service_id,
      r.service_type,
      r.status,
      r.charged_amount,
      r.wallet_charged,
      r.provider_reference,
      r.provider_transaction_ref,
      r.last_provider_status,
      r.failure_code,
      r.progress_message,
      r.provider_check_attempts,
      r.created_at,
      r.updated_at,
      r.completed_at,
      p.full_name as customer_name,
      p.email as customer_email,
      s.name as service_name,
      coalesce(lt.debit_total, 0)::numeric(14,2) as debit_total,
      coalesce(lt.refund_total, 0)::numeric(14,2) as refund_total,
      greatest(coalesce(lt.debit_total, 0) - coalesce(lt.refund_total, 0), 0)::numeric(14,2) as outstanding_amount
    from public.wallet_verification_requests r
    left join public.profiles p on p.id = r.user_id
    left join public.services s on s.id = r.service_id
    left join ledger_totals lt on lt.request_id = r.id::text
  ),
  filtered as (
    select ar.*
    from all_requests ar
    where (v_status = 'all' or ar.status = v_status)
      and (
        v_search = ''
        or ar.id::text ilike '%' || v_search || '%'
        or coalesce(ar.provider_reference, '') ilike '%' || v_search || '%'
        or coalesce(ar.provider_transaction_ref, '') ilike '%' || v_search || '%'
        or coalesce(ar.customer_name, '') ilike '%' || v_search || '%'
        or coalesce(ar.customer_email, '') ilike '%' || v_search || '%'
        or coalesce(ar.service_name, '') ilike '%' || v_search || '%'
      )
  ),
  page_rows as (
    select *
    from filtered
    order by created_at desc, id desc
    limit v_limit offset v_offset
  ),
  summary as (
    select
      count(*) filter (where status in ('processing', 'unknown'))::integer as unresolved_requests,
      coalesce(sum(outstanding_amount) filter (where status in ('processing', 'unknown')), 0)::numeric(14,2) as unresolved_outstanding_amount,
      count(*) filter (
        where wallet_charged = true and debit_total < charged_amount
      )::integer as debit_mismatch_count,
      count(*) filter (
        where status = 'failed' and debit_total > 0 and refund_total >= debit_total
      )::integer as fully_refunded_failed_count,
      coalesce(sum(refund_total), 0)::numeric(14,2) as total_verification_refunds
    from all_requests
  )
  select jsonb_build_object(
    'total_count', (select count(*) from filtered),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pr.id,
        'user_id', pr.user_id,
        'customer_name', pr.customer_name,
        'customer_email', pr.customer_email,
        'service_id', pr.service_id,
        'service_name', pr.service_name,
        'service_type', pr.service_type,
        'status', pr.status,
        'charged_amount', pr.charged_amount,
        'wallet_charged', pr.wallet_charged,
        'debit_total', pr.debit_total,
        'refund_total', pr.refund_total,
        'outstanding_amount', pr.outstanding_amount,
        'provider_reference', pr.provider_reference,
        'provider_transaction_ref', pr.provider_transaction_ref,
        'last_provider_status', pr.last_provider_status,
        'failure_code', pr.failure_code,
        'progress_message', pr.progress_message,
        'provider_check_attempts', pr.provider_check_attempts,
        'created_at', pr.created_at,
        'updated_at', pr.updated_at,
        'completed_at', pr.completed_at
      ) order by pr.created_at desc, pr.id desc)
      from page_rows pr
    ), '[]'::jsonb),
    'summary', (select to_jsonb(summary) from summary)
  ) into v_result;

  return v_result;
end;
$function$;

revoke all on function public.admin_list_verification_reconciliation(integer, integer, text, text) from public;
grant execute on function public.admin_list_verification_reconciliation(integer, integer, text, text) to authenticated;
