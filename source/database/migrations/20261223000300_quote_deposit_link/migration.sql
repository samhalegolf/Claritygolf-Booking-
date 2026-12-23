-- The card payment link for a quote's deposit, minted when the customer
-- accepts and kept so the same link is offered if they come back to pay.
-- Kept on the quote, not on the invoice: the invoice's own link is for
-- whatever is still owed, and must not be the deposit's.
--
-- Used only by Clarity Booking. Re-runnable.

ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS deposit_link_url TEXT;

NOTIFY pgrst, 'reload schema';
