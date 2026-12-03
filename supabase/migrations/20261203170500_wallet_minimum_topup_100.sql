alter table public.wallet_topups
  drop constraint if exists wallet_topups_amount_check;

alter table public.wallet_topups
  add constraint wallet_topups_amount_check
  check (amount >= 100 and amount <= 500000);
