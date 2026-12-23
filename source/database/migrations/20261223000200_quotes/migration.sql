-- Quotes: a priced offer made to a lead, before there is anything to invoice.
--
-- A quote is deliberately not a row in billing_invoices. Invoices are read by
-- revenue reports, overdue lists, bank matching and outbound webhooks, and a
-- quote nobody has accepted must never appear in any of them. Keeping quotes
-- in their own table makes that separation structural rather than a filter
-- someone can forget. An accepted quote becomes a real invoice (invoice_id).
--
-- items holds the priced lines as the invoice code computes them. token is
-- the customer's link to the quote. deposit_percent is what they are asked to
-- pay to accept it; 0 means accepting needs no payment.
--
-- Used only by Clarity Booking. Re-runnable.

CREATE TABLE IF NOT EXISTS public.quotes (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  lead_id TEXT REFERENCES public.leads(id) ON DELETE SET NULL,
  quote_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'accepted', 'declined')),
  customer_name TEXT NOT NULL DEFAULT '',
  customer_email TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_address TEXT NOT NULL DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  tax_inclusive BOOLEAN NOT NULL DEFAULT true,
  currency TEXT NOT NULL DEFAULT 'NZD',
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tax_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deposit_percent NUMERIC(5, 2) NOT NULL DEFAULT 0
    CHECK (deposit_percent >= 0 AND deposit_percent <= 100),
  customer_note TEXT NOT NULL DEFAULT '',
  valid_until DATE,
  token TEXT NOT NULL,
  invoice_id TEXT,
  sent_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quotes_account_number
  ON public.quotes (account_id, quote_number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_quotes_token ON public.quotes (token);
CREATE INDEX IF NOT EXISTS idx_quotes_lead ON public.quotes (account_id, lead_id);

-- Server-only, like every other table: nothing in the browser reads it.
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
