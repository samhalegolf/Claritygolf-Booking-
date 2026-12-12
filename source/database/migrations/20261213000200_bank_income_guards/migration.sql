-- Bank feed: money in is counted once.
--
-- The "Money in the bank" report adds up every credit that is matched to an
-- invoice ('reconciled') or approved as income ('income'). These rules live in
-- the database so no code path, old or new, can make it count money twice.
--
-- 1. A credit is one thing or the other: income has no invoice, and a matched
--    credit always has one.
-- 2. An invoice takes credits only until it is covered. Part payments still
--    add up, but once the credits on an invoice reach its total, another
--    credit is refused. (Three own-account transfers once "paid" the same
--    invoice, and a weekly rent credit paid one invoice twice.)
-- 3. A re-issued copy of a credit that is already counted is set aside as a
--    'duplicate' instead of being counted again. Re-linking the bank hands the
--    same transactions back under a new bank account id with the same
--    txn_hash. Identical real transactions on one day share a hash too, but
--    they sit under one bank account, so the limit is the most copies any one
--    bank account holds.
--
-- Re-runnable.

alter table public.bank_transactions drop constraint if exists bank_transactions_income_has_no_invoice;
alter table public.bank_transactions add constraint bank_transactions_income_has_no_invoice
  check (matched_invoice_id is null or status = 'reconciled');

alter table public.bank_transactions drop constraint if exists bank_transactions_reconciled_has_invoice;
alter table public.bank_transactions add constraint bank_transactions_reconciled_has_invoice
  check (status <> 'reconciled' or matched_invoice_id is not null);

create or replace function public.bank_credit_counted_once()
returns trigger
language plpgsql
as $$
declare
  invoice_total numeric;
  already_matched numeric;
  copies_allowed integer;
  copies_counted integer;
begin
  if new.direction <> 'in' or new.status not in ('reconciled', 'income') then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.status = new.status
     and old.matched_invoice_id is not distinct from new.matched_invoice_id then
    return new;
  end if;

  -- 3. A second copy of a credit that is already counted.
  if coalesce(new.txn_hash, '') <> '' then
    select coalesce(max(copies), 0) into copies_allowed
      from (
        select count(*) as copies
          from public.bank_transactions
         where account_id = new.account_id and txn_hash = new.txn_hash
         group by akahu_account_id
      ) per_bank_account;
    select count(*) into copies_counted
      from public.bank_transactions
     where account_id = new.account_id and txn_hash = new.txn_hash
       and id <> new.id and direction = 'in' and status in ('reconciled', 'income');
    if copies_counted >= greatest(copies_allowed, 1) then
      new.status := 'duplicate';
      new.matched_invoice_id := null;
      new.income_label := null;
      new.income_category_id := null;
      new.income_category_name := null;
      return new;
    end if;
  end if;

  -- 2. An invoice that other credits already cover. Locking the invoice makes
  --    two matches at the same moment take turns.
  if new.status = 'reconciled' and new.matched_invoice_id is not null then
    select total into invoice_total
      from public.billing_invoices
     where id::text = new.matched_invoice_id::text
       for update;
    select coalesce(sum(abs(amount)), 0) into already_matched
      from public.bank_transactions
     where account_id = new.account_id and matched_invoice_id = new.matched_invoice_id
       and id <> new.id and status = 'reconciled';
    if already_matched > 0 and already_matched + 0.01 >= coalesce(invoice_total, 0) then
      raise exception 'Invoice is already covered by the bank credits matched to it.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists bank_credit_counted_once on public.bank_transactions;
create trigger bank_credit_counted_once
  before insert or update of status, matched_invoice_id on public.bank_transactions
  for each row execute function public.bank_credit_counted_once();

revoke all on function public.bank_credit_counted_once() from public, anon, authenticated;
