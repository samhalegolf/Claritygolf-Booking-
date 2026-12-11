-- The website chat: an assistant on a business's public site that answers
-- questions and takes bookings (netlify/functions/_shared/chat/).
--
--   chat_sessions   one conversation in one visitor's browser. The browser
--                   holds a random token; only its hash is kept. The row holds
--                   the conversation so far, the email address the visitor has
--                   proved is theirs (a six-digit code sent to it), and what
--                   they have booked, so a repeated request cannot book twice.
--   chat_usage      messages and tokens per business per day: the ceiling on
--                   what one business's chat can cost, and the record of it.
--
-- Everything is server-only: RLS on, no grants to anon/authenticated.
-- Re-runnable.

CREATE TABLE IF NOT EXISTS public.chat_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL,
  messages JSONB NOT NULL DEFAULT '[]'::jsonb,
  message_count INTEGER NOT NULL DEFAULT 0,
  -- Set once the visitor has typed back the code sent to this address.
  verified_email TEXT,
  verified_at TIMESTAMPTZ,
  -- The code waiting to be typed back. Only its hash is kept.
  code_hash TEXT,
  code_email TEXT,
  code_expires_at TIMESTAMPTZ,
  code_attempts INTEGER NOT NULL DEFAULT 0,
  codes_sent INTEGER NOT NULL DEFAULT 0,
  code_sent_at TIMESTAMPTZ,
  bookings JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- One message is answered at a time; a second waits for this to pass.
  busy_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS chat_sessions_updated_idx ON public.chat_sessions (updated_at);
CREATE INDEX IF NOT EXISTS chat_sessions_code_email_idx ON public.chat_sessions (code_email, code_sent_at);

CREATE TABLE IF NOT EXISTS public.chat_usage (
  account_id TEXT NOT NULL,
  day DATE NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
);

ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_usage ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.chat_sessions FROM anon, authenticated;
REVOKE ALL ON TABLE public.chat_usage FROM anon, authenticated;
