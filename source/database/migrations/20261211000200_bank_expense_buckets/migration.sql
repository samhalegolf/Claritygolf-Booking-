-- Bank feed: one bucket per transaction, and no second copies.
--
-- Every bank transaction sits in exactly one bucket (status):
--   unreviewed  waiting for the coach
--   expensed    approved: it has a billing_expenses row
--   reconciled  money in, matched to an invoice
--   ignored     dismissed
--   duplicate   a second copy of a transaction already held (new, see below)
--
-- Two things were loose.
--
-- 1. Approving was three separate requests per transaction (read it, write the
--    expense, mark it expensed). A large "Approve selected" ran hundreds of
--    them in a row and could run out of time part way, and a transaction whose
--    expense was written but whose status was not could never be approved
--    again. bank_approve_expenses does a whole batch in one statement: either
--    a transaction has its expense and is marked expensed, or neither.
--
-- 2. When a bank connection is re-linked, Akahu gives each account a new id and
--    hands back its recent transactions under new ids. They arrived as new
--    rows, so ones already approved or dismissed came back for review and were
--    approved twice. Akahu's hash is the same for both copies once the account
--    id on the front is removed, so that part is kept in txn_hash and
--    bank_mark_reissued_duplicates moves the spare copy to 'duplicate'.
--
-- Re-runnable.

alter table public.bank_transactions add column if not exists txn_hash text;

update public.bank_transactions
   set txn_hash = case
         when akahu_account_id is not null and starts_with(raw_json->>'hash', akahu_account_id || '-')
           then substr(raw_json->>'hash', length(akahu_account_id) + 2)
         else raw_json->>'hash'
       end
 where txn_hash is null and coalesce(raw_json->>'hash', '') <> '';

create index if not exists idx_bank_transactions_account_hash
  on public.bank_transactions (account_id, txn_hash);

alter table public.bank_transactions drop constraint if exists bank_transactions_status_check;
alter table public.bank_transactions add constraint bank_transactions_status_check
  check (status in ('unreviewed', 'expensed', 'reconciled', 'ignored', 'duplicate'));

-- Approve waiting money-out transactions as expenses. Only rows still
-- 'unreviewed' are taken (and locked), so two requests for the same
-- transaction cannot both approve it. Returns the ones it approved.
-- An expense already written for a transaction (external_ref = its id) is
-- reused instead of written again.
create or replace function public.bank_approve_expenses(
  p_account_id text,
  p_ids text[],
  p_category_id text default null,
  p_category_name text default null,
  p_description text default null,
  p_vendor text default null,
  p_note text default null
)
returns table (txn_id text, expense_id text)
language sql
as $$
  with picked as (
    select t.*
      from public.bank_transactions t
     where t.account_id = p_account_id
       and t.id = any(p_ids)
       and t.direction = 'out'
       and t.status = 'unreviewed'
       for update
  ),
  written as (
    insert into public.billing_expenses
      (id, account_id, category_id, category_name_snapshot, description, vendor,
       amount, currency, expense_date, note, external_ref)
    select gen_random_uuid()::text,
           p_account_id,
           nullif(btrim(p_category_id), ''),
           coalesce(nullif(btrim(p_category_name), ''), nullif(btrim(picked.category_name), '')),
           left(coalesce(nullif(btrim(p_description), ''), nullif(btrim(picked.description), ''), 'Bank expense'), 600),
           left(coalesce(nullif(btrim(p_vendor), ''), nullif(btrim(picked.merchant_name), '')), 200),
           round(abs(picked.amount), 2),
           coalesce(nullif(btrim(picked.currency), ''), 'NZD'),
           picked.date,
           left(coalesce(nullif(btrim(p_note), ''), 'Imported from bank feed (Akahu)'), 400),
           picked.id
      from picked
    on conflict (account_id, external_ref)
      where external_ref is not null and btrim(external_ref) <> ''
      do update set external_ref = excluded.external_ref
    returning id, external_ref
  )
  update public.bank_transactions t
     set status = 'expensed', expense_id = written.id, updated_at = now()
    from written
   where t.id = written.external_ref and t.account_id = p_account_id
  returning t.id, t.expense_id;
$$;

-- Move second copies of re-issued transactions to 'duplicate'.
--
-- p_live_accounts is the bank accounts Akahu lists right now. A transaction
-- held under an account that is no longer listed, with the same txn_hash as
-- one under a listed account, is the same transaction issued twice. Identical
-- transactions on one day share a hash, so this works by count: with two under
-- the old account and two under the new, two are spare.
--
-- Only 'unreviewed' rows are moved; a copy the coach has already dealt with is
-- kept and the waiting one goes. Returns how many it moved.
create or replace function public.bank_mark_reissued_duplicates(
  p_account_id text,
  p_live_accounts text[]
)
returns integer
language plpgsql
as $$
declare
  moved integer;
begin
  if coalesce(array_length(p_live_accounts, 1), 0) = 0 then
    return 0;
  end if;

  with scoped as (
    select id, txn_hash, status, created_at,
           coalesce(akahu_account_id = any(p_live_accounts), false) as live
      from public.bank_transactions
     where account_id = p_account_id and coalesce(txn_hash, '') <> ''
  ),
  spare as (
    select txn_hash,
           least(count(*) filter (where live), count(*) filter (where not live)) as copies
      from scoped
     group by txn_hash
  ),
  ranked as (
    select scoped.id, scoped.status, spare.copies,
           row_number() over (
             partition by scoped.txn_hash
             order by case scoped.status when 'duplicate' then 0 when 'unreviewed' then 1 else 2 end,
                      scoped.live desc, scoped.created_at desc, scoped.id
           ) as pos
      from scoped
      join spare using (txn_hash)
     where spare.copies > 0
  )
  update public.bank_transactions t
     set status = 'duplicate', updated_at = now()
    from ranked
   where t.id = ranked.id and ranked.pos <= ranked.copies and ranked.status = 'unreviewed';

  get diagnostics moved = row_count;
  return moved;
end;
$$;

-- Server-only, like the tables they write: the functions use the service role.
revoke all on function public.bank_approve_expenses(text, text[], text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.bank_mark_reissued_duplicates(text, text[]) from public, anon, authenticated;
grant execute on function public.bank_approve_expenses(text, text[], text, text, text, text, text) to service_role;
grant execute on function public.bank_mark_reissued_duplicates(text, text[]) to service_role;
