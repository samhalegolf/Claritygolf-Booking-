-- Auto Expense favourites for the bank feed.
--
-- A favourite is a saved rule for one "other party" (a supplier, a
-- subscription). When a money-out bank transaction matches it, the transaction
-- is approved as an expense without the coach reviewing it.
--
--   match_text     the transaction text with the one-off parts (mostly
--                  numbers) deleted; every word left must be in a transaction
--   exclude_terms  words or phrases that stop the rule approving a transaction
--   label          the other party, saved as the expense's vendor
--
-- Re-runnable.

create table if not exists public.bank_expense_rules (
  id text primary key,
  account_id text not null,
  label text not null,
  match_text text not null,
  exclude_terms text[] not null default '{}',
  category_id text,
  category_name_snapshot text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_bank_expense_rules_account
  on public.bank_expense_rules (account_id);

-- Server-only, like the rest of billing: the functions use the service role.
alter table public.bank_expense_rules enable row level security;
