-- Photos on practice blocks.
--
-- A block keeps the ids and shapes of the photos attached to it:
--   [{ "id": "<16 chars>.jpg", "width": 1200, "height": 900 }]
-- The bytes live in the private `review-photos` storage bucket, in a folder
-- per business and per player, and are only served through a route that has
-- checked who is asking.
--
-- Additive only: the default makes every existing row valid as it stands.
-- The booking backend also adds this column itself on first use
-- (ensurePracticeBlocksTable), so a deploy ahead of this migration still works.

ALTER TABLE public.practice_blocks
  ADD COLUMN IF NOT EXISTS photos JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.practice_blocks.photos IS
  'Photos attached to the block: [{ id, width, height }]. Bytes are in private storage.';
