-- The website header's name is now words the business types, not a switch.
--
-- Until now a header had `showName` (on or off) and always drew the
-- business's name. Now it has `name`: the words beside the logo, empty for
-- none. Every website that exists gets its starting words here, in the draft
-- and in the published copy:
--
--   the switch was off        ''            (the logo stands alone, as before)
--   a named website           its own name  (e.g. a second site, "Active Van Hire")
--   an unnamed main website   '{business}'  (the marker that follows the business's name)
--
-- `showName` is left where it is: nothing reads it any more, and the next
-- save of a website drops it.
--
-- Re-runnable: a header that already has a name is left alone.

UPDATE public.sites
SET document = jsonb_set(
  jsonb_set(document, '{header}', COALESCE(document->'header', '{}'::jsonb)),
  '{header,name}',
  to_jsonb(CASE
    WHEN document->'header'->>'showName' = 'false' THEN ''
    WHEN name <> '' THEN name
    ELSE '{business}'
  END)
)
WHERE NOT (COALESCE(document->'header', '{}'::jsonb) ? 'name');

UPDATE public.sites
SET published_document = jsonb_set(
  jsonb_set(published_document, '{header}', COALESCE(published_document->'header', '{}'::jsonb)),
  '{header,name}',
  to_jsonb(CASE
    WHEN published_document->'header'->>'showName' = 'false' THEN ''
    WHEN name <> '' THEN name
    ELSE '{business}'
  END)
)
WHERE published_document IS NOT NULL
  AND NOT (COALESCE(published_document->'header', '{}'::jsonb) ? 'name');
