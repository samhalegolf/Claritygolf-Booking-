-- Expense receipts and GST.
--
-- Until now the GST on expenses was a guess: every expense was treated as
-- GST-inclusive. This records what is actually known.
--
--   billing_expense_receipts  a receipt or tax invoice kept natively: who it
--                             is from, the lines, the totals, whether GST was
--                             charged, and a link back to the original (for
--                             example the email it arrived in). One receipt
--                             can cover several expenses (an order paid in
--                             instalments).
--   billing_gst_vendors       the GST register: one row per business bought
--                             from, saying whether it charges GST. Matched to
--                             expenses by wording, the same way Auto Approve
--                             rules are.
--   billing_expenses.receipt_id    the receipt for this expense, if any
--   billing_expenses.gst_override  the coach's own answer for one expense
--
-- Whether GST was paid on an expense is worked out when it is read, in this
-- order: the coach's own answer, its receipt, the register, what the bank
-- transaction itself shows (interest, a foreign-currency charge), and
-- otherwise unknown. Nothing is copied onto the expense, so changing a
-- register row changes every expense from that business at once.
--
-- A register row's `basis` says why it holds its answer:
--   receipt        a receipt from this business showed it
--   nz_registered  a New Zealand business that is GST registered
--   overseas       an overseas business that does not charge NZ GST
--   exempt         not a taxable supply (interest, donations, bank fees)
--   manual         the coach set it; receipts no longer change it
--
-- Re-runnable.

create table if not exists public.billing_gst_vendors (
  id text primary key,
  account_id text not null,
  name text not null,
  match_text text not null,
  exclude_terms text[] not null default '{}',
  gst_status text not null check (gst_status in ('paid', 'none')),
  basis text not null default 'manual'
    check (basis in ('receipt', 'nz_registered', 'overseas', 'exempt', 'manual')),
  gst_number text,
  nzbn text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_billing_gst_vendors_account
  on public.billing_gst_vendors (account_id);

create table if not exists public.billing_expense_receipts (
  id text primary key,
  account_id text not null,
  vendor_id text references public.billing_gst_vendors (id) on delete set null,
  vendor_name text not null,
  vendor_gst_number text,
  receipt_number text,
  receipt_date date,
  currency text not null default 'NZD',
  subtotal numeric,
  gst_amount numeric not null default 0,
  total numeric not null,
  -- 'unknown': the receipt gives a total but does not say either way (a card
  -- processor's payment notice, say). It is still kept for its lines and its
  -- link, and the GST register answers instead.
  gst_status text not null check (gst_status in ('paid', 'none', 'unknown')),
  -- [{ "description": text, "quantity": number, "amount": number }]
  line_items jsonb not null default '[]'::jsonb,
  -- Where the original lives.
  source text not null default 'manual' check (source in ('gmail', 'upload', 'manual')),
  source_ref text,
  source_url text,
  source_subject text,
  source_sender text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_billing_expense_receipts_account
  on public.billing_expense_receipts (account_id, receipt_date);

-- The same original is never kept twice.
create unique index if not exists idx_billing_expense_receipts_source
  on public.billing_expense_receipts (account_id, source, source_ref, coalesce(receipt_number, ''))
  where source_ref is not null;

alter table public.billing_expense_receipts drop constraint if exists billing_expense_receipts_gst_status_check;
alter table public.billing_expense_receipts add constraint billing_expense_receipts_gst_status_check
  check (gst_status in ('paid', 'none', 'unknown'));

alter table public.billing_expenses
  add column if not exists receipt_id text references public.billing_expense_receipts (id) on delete set null;
alter table public.billing_expenses add column if not exists gst_override text;
alter table public.billing_expenses drop constraint if exists billing_expenses_gst_override_check;
alter table public.billing_expenses add constraint billing_expenses_gst_override_check
  check (gst_override is null or gst_override in ('paid', 'none'));

create index if not exists idx_billing_expenses_receipt
  on public.billing_expenses (receipt_id) where receipt_id is not null;

-- Server-only, like the rest of billing: the functions use the service role.
alter table public.billing_gst_vendors enable row level security;
alter table public.billing_expense_receipts enable row level security;

-- A receipt is the best evidence of how a business bills, so filing one sets
-- its register row to what the newest receipt from that business shows. Rows
-- the coach set by hand (basis 'manual') are left alone.
create or replace function public.billing_receipt_sets_vendor_gst()
returns trigger
language plpgsql
as $$
begin
  if new.vendor_id is null or new.gst_status = 'unknown' then
    return new;
  end if;
  update public.billing_gst_vendors v
     set gst_status = latest.gst_status,
         basis = 'receipt',
         gst_number = coalesce(latest.vendor_gst_number, v.gst_number),
         updated_at = now()
    from (
      select gst_status, vendor_gst_number
        from public.billing_expense_receipts
       where vendor_id = new.vendor_id and gst_status <> 'unknown'
       order by receipt_date desc nulls last, created_at desc
       limit 1
    ) latest
   where v.id = new.vendor_id and v.basis <> 'manual';
  return new;
end;
$$;

drop trigger if exists billing_receipt_sets_vendor_gst on public.billing_expense_receipts;
create trigger billing_receipt_sets_vendor_gst
  after insert or update of vendor_id, gst_status, receipt_date
  on public.billing_expense_receipts
  for each row execute function public.billing_receipt_sets_vendor_gst();

revoke all on function public.billing_receipt_sets_vendor_gst() from public, anon, authenticated;
