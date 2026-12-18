-- The Stripe payment behind a paid invoice.
--
-- An invoice paid through Stripe (a lesson paid at booking, or a pay link)
-- kept no record of the payment unless it happened to be the invoice's
-- reference, so the app could not tell it from one marked paid by hand. This
-- column holds the payment's id, so a paid invoice can say how it was paid
-- and link to the payment in Stripe.
--
-- Lessons paid at booking already carry the id as their reference; those are
-- copied across.
--
-- Re-runnable.

ALTER TABLE public.billing_invoices
  ADD COLUMN IF NOT EXISTS stripe_payment_intent_id TEXT;

COMMENT ON COLUMN public.billing_invoices.stripe_payment_intent_id IS
  'The Stripe payment (pi_...) that paid this invoice, when one did.';

UPDATE public.billing_invoices
   SET stripe_payment_intent_id = reference
 WHERE stripe_payment_intent_id IS NULL
   AND reference LIKE 'pi\_%';
