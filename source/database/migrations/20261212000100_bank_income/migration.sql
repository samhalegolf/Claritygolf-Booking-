-- Bank feed: money in as income, and Stripe payouts for accounting.
--
-- Until now a money-in bank transaction could only be matched to an invoice
-- ('reconciled') or dismissed. Reports can now count income as the money that
-- landed in the bank, so a credit with no invoice needs a bucket of its own:
--
--   income   approved as income; it has no invoice
--
-- 1. bank_transactions gets the 'income' status, and what the coach said about
--    the credit when approving it (who it is from, and its category).
-- 2. billing_income_categories: like expense categories, plus whether money in
--    the category includes GST (bank money carries no tax breakdown).
-- 3. bank_expense_rules holds the Auto Approve favourites for both directions.
--    'out' approves expenses (as before), 'in' approves income.
-- 4. stripe_payouts: what each Stripe payout was made of (sales, fees,
--    refunds), read from the business's own Stripe account for accounting
--    only. bank_txn_id is the bank credit the payout landed as.
--
-- Re-runnable.

alter table public.bank_transactions add column if not exists income_label text;
alter table public.bank_transactions add column if not exists income_category_id text;
alter table public.bank_transactions add column if not exists income_category_name text;

alter table public.bank_transactions drop constraint if exists bank_transactions_status_check;
alter table public.bank_transactions add constraint bank_transactions_status_check
  check (status in ('unreviewed', 'expensed', 'reconciled', 'income', 'ignored', 'duplicate'));

create table if not exists public.billing_income_categories (
  id text primary key,
  account_id text not null,
  name text not null,
  gst_inclusive boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_billing_income_categories_account_name
  on public.billing_income_categories (account_id, lower(name));

alter table public.billing_income_categories enable row level security;

alter table public.bank_expense_rules add column if not exists direction text not null default 'out';
alter table public.bank_expense_rules drop constraint if exists bank_expense_rules_direction_check;
alter table public.bank_expense_rules add constraint bank_expense_rules_direction_check
  check (direction in ('in', 'out'));

create table if not exists public.stripe_payouts (
  account_id text not null,
  id text not null,
  arrival_date date not null,
  amount numeric not null default 0,
  gross numeric not null default 0,
  fees numeric not null default 0,
  refunds numeric not null default 0,
  currency text not null default 'NZD',
  bank_txn_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, id)
);

create index if not exists idx_stripe_payouts_account_bank_txn
  on public.stripe_payouts (account_id, bank_txn_id);

-- Server-only, like the rest of billing: the functions use the service role.
alter table public.stripe_payouts enable row level security;
