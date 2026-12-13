-- Business profiles.
--
-- Until now "who is this business" was held in two unconnected lists, each
-- matched to transactions by wording:
--
--   bank_expense_rules    Auto Approve favourites: wording, label, category
--   billing_gst_vendors   the GST register: wording, whether it charges GST
--
-- so "Golf HQ" could be a favourite, a register row and a second register row
-- for how the bank words it, with nothing saying they are one business.
--
-- A business profile is that one business:
--
--   billing_business_profiles  its name, logo, GST answer, the categories its
--                              money files under, and whether its transactions
--                              are approved without review
--   billing_business_aliases   the wordings it shows up as on a bank
--                              statement. A wording belongs to one business.
--
-- A transaction or expense belongs to the business whose alias it matches (the
-- most specific one). Nothing is copied onto the transaction: it is worked out
-- when read, so adding an alias or merging two profiles re-labels everything
-- already there.
--
-- bank_expense_rules stays, as keywords only ("golf", "fitness"): wording that
-- approves a transaction no business profile approves.
--
-- What moves:
--   every GST register row      becomes a profile with one alias. A row named
--                               "X (bank wording)" or "X (card wording)"
--                               becomes an alias of X instead.
--   a favourite for a business  already on the register (same wording, or its
--                               label is the business's name) becomes that
--                               business's auto approval. The rest stay as
--                               keywords, approving exactly what they did.
--   billing_gst_vendors         is dropped.
--   billing_expense_receipts    vendor_id becomes profile_id.
--
-- Re-runnable.

create table if not exists public.billing_business_profiles (
  id text primary key,
  account_id text not null,
  name text not null,
  -- The coach's own logo (a small data:image URL), and the one the bank feed
  -- shows for this business. The coach's wins.
  logo_url text,
  bank_logo_url text,
  -- When the bank feed was last searched for a logo. Cleared when the aliases
  -- change, so it is searched again.
  bank_logo_checked_at timestamptz,
  -- Whether it charges GST. Null: not known yet.
  gst_status text check (gst_status in ('paid', 'none')),
  -- Why gst_status holds its answer:
  --   receipt        a receipt from this business showed it
  --   nz_registered  a New Zealand business that is GST registered
  --   overseas       an overseas business that does not charge NZ GST
  --   exempt         not a taxable supply (interest, donations, bank fees)
  --   manual         the coach set it; receipts no longer change it
  gst_basis text not null default 'manual'
    check (gst_basis in ('receipt', 'nz_registered', 'overseas', 'exempt', 'manual')),
  gst_number text,
  nzbn text,
  note text,
  expense_category_id text,
  expense_category_name text,
  income_category_id text,
  -- Approve its transactions without review. Money out becomes an expense,
  -- money in becomes income.
  --   off    never
  --   all    whichever alias matched
  --   alias  only aliases with auto_approve set
  approve_out text not null default 'off' check (approve_out in ('off', 'all', 'alias')),
  approve_in text not null default 'off' check (approve_in in ('off', 'all', 'alias')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_billing_business_profiles_account_name
  on public.billing_business_profiles (account_id, lower(name));

create table if not exists public.billing_business_aliases (
  id text primary key,
  account_id text not null,
  profile_id text not null references public.billing_business_profiles (id) on delete cascade,
  -- Matched like a keyword: every word must be in the transaction.
  match_text text not null,
  exclude_terms text[] not null default '{}',
  auto_approve boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_billing_business_aliases_account_match
  on public.billing_business_aliases (account_id, match_text);
create index if not exists idx_billing_business_aliases_profile
  on public.billing_business_aliases (profile_id);

-- Server-only, like the rest of billing: the functions use the service role.
alter table public.billing_business_profiles enable row level security;
alter table public.billing_business_aliases enable row level security;

alter table public.billing_expense_receipts
  add column if not exists profile_id text references public.billing_business_profiles (id) on delete set null;

do $$
begin
  if to_regclass('public.billing_gst_vendors') is null then
    return;
  end if;

  -- Which profile each register row becomes. Rows that are the same business
  -- under another wording share one.
  create temporary table vendor_profile on commit drop as
  with named as (
    select v.*,
           btrim(regexp_replace(v.name, '\s*\((bank|card) wording\)\s*$', '', 'i')) as profile_name
      from public.billing_gst_vendors v
  )
  select named.id as vendor_id,
         named.account_id,
         named.profile_name,
         first_value(named.id) over (
           partition by named.account_id, lower(named.profile_name)
           order by (named.name = named.profile_name) desc, named.created_at, named.id
         ) as profile_id
    from named;

  insert into public.billing_business_profiles
    (id, account_id, name, gst_status, gst_basis, gst_number, nzbn, note, created_at, updated_at)
  select v.id, v.account_id, map.profile_name, v.gst_status, v.basis, v.gst_number, v.nzbn, v.note,
         v.created_at, v.updated_at
    from public.billing_gst_vendors v
    join vendor_profile map on map.vendor_id = v.id and map.profile_id = v.id
  on conflict do nothing;

  insert into public.billing_business_aliases (id, account_id, profile_id, match_text, exclude_terms, created_at)
  select gen_random_uuid()::text, v.account_id, map.profile_id, v.match_text, v.exclude_terms, v.created_at
    from public.billing_gst_vendors v
    join vendor_profile map on map.vendor_id = v.id
   order by (map.profile_id = v.id) desc, v.created_at
  on conflict do nothing;

  update public.billing_expense_receipts r
     set profile_id = map.profile_id
    from vendor_profile map
   where r.vendor_id = map.vendor_id;

  -- A favourite with the same wording as an alias: that alias now approves.
  create temporary table folded_rule on commit drop as
  select r.id as rule_id, r.direction, r.category_id, r.category_name_snapshot,
         a.id as alias_id, a.profile_id
    from public.bank_expense_rules r
    join public.billing_business_aliases a
      on a.account_id = r.account_id
     and a.match_text = r.match_text
     and a.exclude_terms = r.exclude_terms;

  -- A favourite labelled with a business's name, under a wording nothing has
  -- yet: a new alias of that business, which approves.
  with by_name as (
    select distinct on (r.account_id, r.match_text)
           r.id as rule_id, r.account_id, r.direction, r.match_text, r.exclude_terms,
           r.category_id, r.category_name_snapshot, p.id as profile_id,
           gen_random_uuid()::text as alias_id
      from public.bank_expense_rules r
      join public.billing_business_profiles p
        on p.account_id = r.account_id and lower(p.name) = lower(btrim(r.label))
     where not exists (
             select 1 from public.billing_business_aliases a
              where a.account_id = r.account_id and a.match_text = r.match_text
           )
     order by r.account_id, r.match_text, r.created_at
  ),
  added as (
    insert into public.billing_business_aliases (id, account_id, profile_id, match_text, exclude_terms)
    select alias_id, account_id, profile_id, match_text, exclude_terms from by_name
    returning id
  )
  insert into folded_rule
  select by_name.rule_id, by_name.direction, by_name.category_id, by_name.category_name_snapshot,
         by_name.alias_id, by_name.profile_id
    from by_name
    join added on added.id = by_name.alias_id;

  update public.billing_business_aliases a
     set auto_approve = true
   where a.id in (select alias_id from folded_rule);

  update public.billing_business_profiles p
     set approve_out = case when f.has_out then 'alias' else p.approve_out end,
         approve_in = case when f.has_in then 'alias' else p.approve_in end,
         expense_category_id = coalesce(p.expense_category_id, f.expense_category_id),
         expense_category_name = coalesce(p.expense_category_name, f.expense_category_name),
         income_category_id = coalesce(p.income_category_id, f.income_category_id)
    from (
      select profile_id,
             bool_or(direction = 'out') as has_out,
             bool_or(direction = 'in') as has_in,
             min(category_id) filter (where direction = 'out') as expense_category_id,
             min(category_name_snapshot) filter (where direction = 'out') as expense_category_name,
             min(category_id) filter (where direction = 'in') as income_category_id
        from folded_rule
       group by profile_id
    ) f
   where p.id = f.profile_id;

  delete from public.bank_expense_rules where id in (select rule_id from folded_rule);

  drop trigger if exists billing_receipt_sets_vendor_gst on public.billing_expense_receipts;
  drop function if exists public.billing_receipt_sets_vendor_gst();
  alter table public.billing_expense_receipts drop column if exists vendor_id;
  drop table public.billing_gst_vendors;
end;
$$;

create index if not exists idx_billing_expense_receipts_profile
  on public.billing_expense_receipts (profile_id) where profile_id is not null;

-- A receipt is the best evidence of how a business bills, so filing one sets
-- the profile's GST answer to what its newest receipt shows. A profile the
-- coach set by hand (gst_basis 'manual') is left alone, unless it has no
-- answer yet.
create or replace function public.billing_receipt_sets_profile_gst()
returns trigger
language plpgsql
as $$
begin
  if new.profile_id is null or new.gst_status = 'unknown' then
    return new;
  end if;
  update public.billing_business_profiles p
     set gst_status = latest.gst_status,
         gst_basis = 'receipt',
         gst_number = coalesce(latest.vendor_gst_number, p.gst_number),
         updated_at = now()
    from (
      select gst_status, vendor_gst_number
        from public.billing_expense_receipts
       where profile_id = new.profile_id and gst_status <> 'unknown'
       order by receipt_date desc nulls last, created_at desc
       limit 1
    ) latest
   where p.id = new.profile_id and (p.gst_basis <> 'manual' or p.gst_status is null);
  return new;
end;
$$;

drop trigger if exists billing_receipt_sets_profile_gst on public.billing_expense_receipts;
create trigger billing_receipt_sets_profile_gst
  after insert or update of profile_id, gst_status, receipt_date
  on public.billing_expense_receipts
  for each row execute function public.billing_receipt_sets_profile_gst();

revoke all on function public.billing_receipt_sets_profile_gst() from public, anon, authenticated;
