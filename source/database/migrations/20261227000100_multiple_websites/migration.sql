-- A business can have more than one website.
--
-- Until now `sites` held one row per business, keyed by the account. Now a
-- site has its own id, a name, and an address part (`slug`):
--
--   the main site   id = the account's id, slug ''. It is the site every
--                   business already has, served where it always was:
--                   /<business>/site.
--   any other site  id 'site-…', a slug unique within the business, served
--                   at /<business>/sites/<slug>.
--
-- Pages and domains each belong to one site (`site_id`). Everything that
-- exists today is carried onto the business's main site, so nothing moves.
--
-- Re-runnable.

-- A business with pages but no sites row gets its row, so every page has a site to belong to.
INSERT INTO public.sites (account_id)
SELECT DISTINCT pages.account_id
FROM public.site_pages pages
WHERE NOT EXISTS (SELECT 1 FROM public.sites WHERE sites.account_id = pages.account_id);

ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS id TEXT;
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS slug TEXT NOT NULL DEFAULT '';
UPDATE public.sites SET id = account_id WHERE id IS NULL;
ALTER TABLE public.sites ALTER COLUMN id SET NOT NULL;

-- The key moves from the account to the site.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.sites'::regclass AND c.contype = 'p' AND a.attname = 'id'
  ) THEN
    ALTER TABLE public.sites DROP CONSTRAINT IF EXISTS sites_pkey;
    ALTER TABLE public.sites ADD CONSTRAINT sites_pkey PRIMARY KEY (id);
  END IF;
END
$$;

-- One site per address within a business; '' is the main site, so there is only ever one of those.
CREATE UNIQUE INDEX IF NOT EXISTS idx_sites_account_slug
  ON public.sites (account_id, slug);

ALTER TABLE public.site_pages ADD COLUMN IF NOT EXISTS site_id TEXT;
UPDATE public.site_pages SET site_id = account_id WHERE site_id IS NULL;
ALTER TABLE public.site_pages ALTER COLUMN site_id SET NOT NULL;

ALTER TABLE public.site_pages DROP CONSTRAINT IF EXISTS site_pages_site_id_fkey;
ALTER TABLE public.site_pages
  ADD CONSTRAINT site_pages_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;

-- A page's address is unique within its site, not within the business.
DROP INDEX IF EXISTS public.idx_site_pages_account_slug;
CREATE UNIQUE INDEX IF NOT EXISTS idx_site_pages_site_slug
  ON public.site_pages (site_id, slug);

ALTER TABLE public.site_domains ADD COLUMN IF NOT EXISTS site_id TEXT;
UPDATE public.site_domains SET site_id = account_id WHERE site_id IS NULL;
ALTER TABLE public.site_domains ALTER COLUMN site_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_site_domains_site
  ON public.site_domains (site_id);

NOTIFY pgrst, 'reload schema';
