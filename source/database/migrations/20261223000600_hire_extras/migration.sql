-- Hired extras: the smaller things that go out with a hire (a charger cable,
-- a trolley), each with a quantity.
--
-- An extra is priced per day or once per hire. `stock` is how many the
-- business owns; NULL means it never runs out. A booking keeps its own copy
-- of what was taken and at what price (hire_bookings.extras), so changing an
-- extra later never rewrites a hire that has already been agreed.
--
-- Used only by Clarity Booking. Re-runnable.

CREATE TABLE IF NOT EXISTS public.hire_extras (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  price_mode TEXT NOT NULL DEFAULT 'hire' CHECK (price_mode IN ('day', 'hire')),
  stock INTEGER CHECK (stock IS NULL OR stock >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hire_extras_account ON public.hire_extras (account_id);

ALTER TABLE public.hire_bookings ADD COLUMN IF NOT EXISTS extras JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Server-only, like every other table.
ALTER TABLE public.hire_extras ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
