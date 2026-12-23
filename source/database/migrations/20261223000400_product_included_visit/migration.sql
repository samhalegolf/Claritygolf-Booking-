-- A product that comes with a visit: an EV charger sold with its installation.
--
-- includes_item_id names the service by its till id ("lesson:<service id>"),
-- the same form voucher_item_id uses. Each one sold issues a voucher for that
-- service, which the buyer books with and which pays for the visit. NULL for
-- every product that is just a product.
--
-- Used only by Clarity Booking. Re-runnable.

ALTER TABLE public.billing_products_services ADD COLUMN IF NOT EXISTS includes_item_id TEXT;

NOTIFY pgrst, 'reload schema';
