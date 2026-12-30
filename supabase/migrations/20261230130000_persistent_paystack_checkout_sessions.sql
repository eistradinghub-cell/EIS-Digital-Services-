-- Store Paystack hosted checkout links separately from customer-readable payment rows.
-- The URL is a session bearer; only trusted server functions may read it.
create table if not exists public.payment_checkout_sessions (
  reference text primary key references public.payments(reference) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  authorization_url text not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint payment_checkout_sessions_https_url
    check (authorization_url like 'https://checkout.paystack.com/%')
);

alter table public.payment_checkout_sessions enable row level security;
revoke all on table public.payment_checkout_sessions from anon, authenticated;
grant select, insert, update, delete on table public.payment_checkout_sessions to service_role;
