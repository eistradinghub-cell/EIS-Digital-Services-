create table if not exists public.customer_security_pins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  pin_salt text not null,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.customer_security_pins enable row level security;
revoke all on table public.customer_security_pins from anon, authenticated;
grant all on table public.customer_security_pins to service_role;
