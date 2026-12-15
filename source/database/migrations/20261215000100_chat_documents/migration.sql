-- Private reading for the website chat: a book, a handout, anything the coach
-- wants the assistant to answer from that is not on the public site
-- (netlify/functions/_shared/chat/documents.mts).
--
-- Only the words are kept, never the file. The chat searches them for the
-- passages that answer a visitor's question and is told to answer in its own
-- words, so a paid book is drawn on without being handed out.
--
-- Server-only: RLS on, no grants to anon/authenticated. Re-runnable.

CREATE TABLE IF NOT EXISTS public.chat_documents (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  title TEXT NOT NULL,
  -- Where a visitor can get it, if anywhere. Shown with an answer drawn from it.
  link TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  characters INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS chat_documents_account_idx ON public.chat_documents (account_id, created_at);

ALTER TABLE public.chat_documents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.chat_documents FROM anon, authenticated;
