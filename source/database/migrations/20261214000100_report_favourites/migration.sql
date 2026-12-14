-- Report favourites.
--
-- A favourite is a saved way of looking at Billing > Reports: what income is
-- counted by, which business, which sections are shown and which expense
-- categories are left out, plus the kind of period it covers (a week, a
-- month, a quarter or a financial year). It does not hold dates: opening a
-- favourite points it at the latest finished period, and it can be stepped
-- back and forward from there.
--
-- Additive and re-runnable.

create table if not exists public.billing_report_favourites (
  id text primary key,
  account_id text not null,
  name text not null,
  period text not null check (period in ('week', 'month', 'quarter', 'financial-year')),
  -- { basis, business, stripeGross, sections, excludedCategories }
  spec jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Saving under a name already used replaces that favourite.
create unique index if not exists idx_billing_report_favourites_account_name
  on public.billing_report_favourites (account_id, lower(name));

alter table public.billing_report_favourites enable row level security;
