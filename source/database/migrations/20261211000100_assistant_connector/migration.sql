-- Connected apps: an AI assistant (Claude, ChatGPT, Gemini...) signing in to a
-- business in Clarity, the way "Sign in with Google" works.
--
-- The coach adds Clarity's connector address in the assistant, is sent to
-- Clarity to sign in and say yes, and the assistant is handed tokens. That is
-- OAuth 2.1 with PKCE, which is what every assistant's connector expects.
--
--   oauth_clients   an app that has introduced itself (dynamic registration).
--                   It holds no secret and can do nothing until a coach says
--                   yes to it.
--   oauth_codes     the one-time code handed back after the coach says yes.
--                   Good for five minutes, usable once. Only its hash is kept.
--   oauth_tokens    what the app then holds: a short access token and a
--                   refresh token that changes every time it is used. Hashes
--                   only, like API keys.
--
-- The connection itself is an api_keys row (Settings › API & webhooks lists it
-- and Revoke disconnects it). Its tokens hang off that row, so the account,
-- the permissions and the off switch live in the one place they already did.
--
-- Everything is server-only: RLS on, no grants to anon/authenticated.
-- Re-runnable.

CREATE TABLE IF NOT EXISTS public.oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  redirect_uris TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES public.oauth_clients (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'test')),
  -- The coach who said yes.
  created_by TEXT NOT NULL DEFAULT '',
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scopes TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.oauth_tokens (
  id TEXT PRIMARY KEY,
  -- The connection. Revoking or deleting the key ends every token under it.
  key_id TEXT NOT NULL REFERENCES public.api_keys (id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE,
  access_expires_at TIMESTAMPTZ NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  refresh_expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Set when its refresh token was traded for the next pair.
  replaced_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS oauth_tokens_key_idx ON public.oauth_tokens (key_id);
CREATE INDEX IF NOT EXISTS oauth_codes_expires_idx ON public.oauth_codes (expires_at);

ALTER TABLE public.oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.oauth_clients FROM anon, authenticated;
REVOKE ALL ON TABLE public.oauth_codes FROM anon, authenticated;
REVOKE ALL ON TABLE public.oauth_tokens FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
