-- Business profiles: an alias can have an expense category of its own.
--
-- A business files its expenses under one category (the profile's). Some
-- businesses sell more than one kind of thing under different wordings: fuel
-- and food from the same service station, say. An alias with its own category
-- files what matches it there instead; an alias without one follows the
-- profile.
--
-- Additive and re-runnable.

alter table public.billing_business_aliases add column if not exists expense_category_id text;
alter table public.billing_business_aliases add column if not exists expense_category_name text;
