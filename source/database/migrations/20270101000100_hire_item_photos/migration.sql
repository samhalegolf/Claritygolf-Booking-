-- Photos of the things a business hires out, as a product in the shop has.
--
-- image_urls   the photos, in order; the first is the cover on the website's
--              hire catalogue, the rest show once the item is picked.
--
-- Used only by Clarity Booking. Re-runnable.

ALTER TABLE public.hire_items
  ADD COLUMN IF NOT EXISTS image_urls JSONB NOT NULL DEFAULT '[]'::jsonb;

NOTIFY pgrst, 'reload schema';
