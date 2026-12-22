-- Leads: people who have asked about work but not booked it yet.
--
-- A lead moves through lead > contacted > quoted > accepted > booked >
-- review_requested. Website contact-form messages become leads as they
-- arrive; staff add the rest by hand (a phone call, an email). A lead is not
-- a client: it gets a person_id only once it is turned into one.
--
-- source_ref names the thing a lead came from (a site_form_messages id), so
-- the same message can never become two leads.
--
-- Used only by Clarity Booking. Re-runnable.

CREATE TABLE IF NOT EXISTS public.leads (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'lead'
    CHECK (stage IN ('lead', 'contacted', 'quoted', 'accepted', 'booked', 'review_requested')),
  source TEXT NOT NULL DEFAULT 'manual',
  source_ref TEXT,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  person_id TEXT,
  archived_at TIMESTAMPTZ,
  stage_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leads_account
  ON public.leads (account_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_source_ref
  ON public.leads (account_id, source, source_ref)
  WHERE source_ref IS NOT NULL;

-- Server-only, like every other table: nothing in the browser reads it.
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

-- Website messages already received become leads, so the inbox does not
-- start empty for a business that has been getting them by email.
INSERT INTO public.leads (id, account_id, source, source_ref, name, email, phone, message, created_at, updated_at, stage_changed_at)
SELECT 'lead-' || m.id, m.account_id, 'website', m.id, m.name, m.email, m.phone, m.message, m.created_at, m.created_at, m.created_at
FROM public.site_form_messages m
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';
