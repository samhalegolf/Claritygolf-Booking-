-- Hire: a refundable bond, and the hirer's driver licence number.
--
-- The bond is money held, not money earned, so it never goes on the hire's
-- invoice. It is charged alongside it on the same card payment and tracked
-- here: due (not taken yet), held, or returned. bond_payment_intent is the
-- card payment it sits in, which is what it is refunded from; a bond taken by
-- hand has none. bond_returned is what went back; the rest was kept, and
-- bond_note says why.
--
-- Used only by Clarity Booking. Re-runnable.

ALTER TABLE public.hire_items ADD COLUMN IF NOT EXISTS bond NUMERIC(12, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.hire_bookings ADD COLUMN IF NOT EXISTS bond NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.hire_bookings ADD COLUMN IF NOT EXISTS bond_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE public.hire_bookings ADD COLUMN IF NOT EXISTS bond_payment_intent TEXT;
ALTER TABLE public.hire_bookings ADD COLUMN IF NOT EXISTS bond_returned NUMERIC(12, 2);
ALTER TABLE public.hire_bookings ADD COLUMN IF NOT EXISTS bond_note TEXT NOT NULL DEFAULT '';
ALTER TABLE public.hire_bookings ADD COLUMN IF NOT EXISTS licence_number TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hire_bookings_bond_status') THEN
    ALTER TABLE public.hire_bookings
      ADD CONSTRAINT hire_bookings_bond_status CHECK (bond_status IN ('none', 'due', 'held', 'returned'));
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
