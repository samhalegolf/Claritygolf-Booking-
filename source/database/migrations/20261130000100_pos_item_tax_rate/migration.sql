-- A sale line keeps the tax rate it was sold at.
--
-- A receipt has to say how much tax is in its total. The line already keeps
-- the name and price it was sold at; the rate was only ever on the product,
-- so a product re-rated later would have rewritten the tax on every receipt
-- that came before.
--
--   billing_pos_transaction_items.tax_rate   percent, as sold. Null: the
--                                            business's own rate (a lesson, or
--                                            a line whose product has gone).
--
-- Lines already sold take their product's rate as it stands today, which is
-- the best that is known about them.
--
-- Re-runnable.

ALTER TABLE public.billing_pos_transaction_items
  ADD COLUMN IF NOT EXISTS tax_rate NUMERIC;

UPDATE public.billing_pos_transaction_items AS item
SET tax_rate = product.tax_rate
FROM public.billing_products_services AS product
WHERE item.tax_rate IS NULL
  AND product.account_id = item.account_id
  AND product.id = item.product_id;
