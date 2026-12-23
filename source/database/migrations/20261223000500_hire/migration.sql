-- Hire: things a business rents out by the day (a van), and the bookings of
-- them.
--
-- Hire is deliberately not a kind of calendar item. A calendar item sits
-- inside one day, belongs to a staff member, and is priced, confirmed,
-- reminded and cancelled one at a time. A hire runs for whole days, belongs
-- to the thing hired and to nobody's diary, and is one booking however long
-- it lasts. Keeping it in its own tables leaves the booking core alone.
--
-- start_date and end_date are both days the item is out. The exclusion
-- constraint is what stops one item being hired twice over the same day:
-- two bookings racing each other cannot both be written.
--
-- Used only by Clarity Booking. Re-runnable.

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS public.hire_items (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  day_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (day_price >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hire_items_account ON public.hire_items (account_id);

CREATE TABLE IF NOT EXISTS public.hire_bookings (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES public.hire_items(id) ON DELETE RESTRICT,
  item_name TEXT NOT NULL DEFAULT '',
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  customer_name TEXT NOT NULL DEFAULT '',
  customer_email TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  day_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'NZD',
  source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'online')),
  invoice_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT hire_bookings_dates CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_hire_bookings_account ON public.hire_bookings (account_id, start_date);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hire_bookings_no_overlap') THEN
    ALTER TABLE public.hire_bookings
      ADD CONSTRAINT hire_bookings_no_overlap
      EXCLUDE USING gist (item_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
      WHERE (status = 'booked');
  END IF;
END $$;

-- Server-only, like every other table.
ALTER TABLE public.hire_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hire_bookings ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
