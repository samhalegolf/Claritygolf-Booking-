-- A client's address, for businesses that go to the customer (a job booked
-- "at the customer's address"). Filled from the first such booking and
-- editable on the client's profile. Additive and nullable: nothing else
-- reads it, and Clarity Caddy does not use this column.
alter table public.people add column if not exists address text;
