-- One invoice per online payment.
--
-- A lesson paid online is invoiced when Stripe says it was paid, and the
-- payment's own id is the invoice's reference. Three things can notice the
-- payment (the webhook, the booking page's poll, the sweep), so two of them
-- can arrive in the same moment. This index lets only one write the invoice;
-- the other finds it already there.
--
-- Only Stripe payment references (pi_ / cs_). Other references are free text
-- the coach types and may repeat.
--
-- Re-runnable.

CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_payment_reference_unique
  ON public.billing_invoices (account_id, reference)
  WHERE reference LIKE 'pi\_%' OR reference LIKE 'cs\_%';
