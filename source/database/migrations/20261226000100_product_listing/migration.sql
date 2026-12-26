-- A product's listing on the website store: several photos and a longer
-- write-up, like a listing on any shop.
--
-- image_urls   the photos, in order; the first is the cover on the shelf.
--              Replaces the single image_url, whose picture is carried over.
-- listing_details   what the product's own page says about it. The short
--              description stays what it was: the line on the shelf card and
--              the invoice.
--
-- image_url is left in place, unread by Clarity Booking from here on, because
-- this database is shared with Clarity Caddy. Drop it once nothing reads it.
--
-- Re-runnable.

ALTER TABLE public.billing_products_services
  ADD COLUMN IF NOT EXISTS image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS listing_details TEXT NOT NULL DEFAULT '';

UPDATE public.billing_products_services
SET image_urls = jsonb_build_array(image_url)
WHERE image_url <> '' AND image_urls = '[]'::jsonb;

NOTIFY pgrst, 'reload schema';
