-- A member is a client the coach works with: the Clients list filters on it
-- and the member profile opens from it. Notes, videos and portal access make
-- someone a member without this flag; this column records the coach making
-- someone a member by hand, which used to be remembered per device only.
-- booking-core's ensureSchema() carries the same ADD COLUMN.
ALTER TABLE public.people
  ADD COLUMN IF NOT EXISTS member BOOLEAN NOT NULL DEFAULT FALSE;
