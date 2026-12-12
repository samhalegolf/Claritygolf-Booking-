-- Extra business names for financial reports.
--
-- One Clarity account can keep the books of more than one business: the
-- coaching business it was set up for, and (say) a rental property paid from
-- the same bank login. An extra business is only a name that reports can be
-- filtered by. Money belongs to the main business unless it is allocated:
--
--   by category       billing_expense_categories.business_id and
--                     billing_income_categories.business_id
--   by bank account   bank_account_businesses, one row per Akahu account
--
-- A category's business wins over the bank account's. No row / null means the
-- main business.
--
-- Akahu gives a bank account a new id when its connection is re-linked, so
-- bank_account_businesses also keeps the bank's own account number: the bank
-- sync copies the allocation to the new id (see _shared/akahu.mts).
--
-- Re-runnable.

create table if not exists public.billing_businesses (
  id text primary key,
  account_id text not null,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_billing_businesses_account_name
  on public.billing_businesses (account_id, lower(name));

alter table public.billing_businesses enable row level security;

alter table public.billing_expense_categories add column if not exists business_id text;
alter table public.billing_income_categories add column if not exists business_id text;

create table if not exists public.bank_account_businesses (
  account_id text not null,
  akahu_account_id text not null,
  bank_account_number text,
  business_id text not null,
  updated_at timestamptz not null default now(),
  primary key (account_id, akahu_account_id)
);

-- Server-only, like the rest of billing: the functions use the service role.
alter table public.bank_account_businesses enable row level security;
