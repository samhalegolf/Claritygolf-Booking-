/**
 * Photos on a review's notes.
 *
 * They are pictures of a player, so what is worth pinning down is that a photo
 * can only ever be stored in, and read from, its own business's own review.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_REVIEW_PHOTO_BYTES,
  ReviewPhotoError,
  readReviewPhoto,
  safeReviewPhotoId,
  sweepReviewPhotos,
  uploadReviewPhoto,
} from "./review-photos.mts";

process.env.SUPABASE_URL = "https://project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";

type Call = { url: string; method: string; body: string };
function storage(answers: Array<{ status?: number; json?: unknown; text?: string }>) {
  const calls: Call[] = [];
  const doFetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method || "GET", body: typeof init?.body === "string" ? init.body : "" });
    const answer = answers.shift() || {};
    return new Response(answer.json === undefined ? answer.text ?? "" : JSON.stringify(answer.json), {
      status: answer.status ?? 200,
    });
  };
  return { calls, doFetch };
}

const bucket = "https://project.supabase.co/storage/v1/object/review-photos";

test("only an id the server issued is a photo id", () => {
  assert.equal(safeReviewPhotoId("abcdefgh12345678.jpg"), "abcdefgh12345678.jpg");
  assert.equal(safeReviewPhotoId("../acct-2/abcdefgh12345678.jpg"), "");
  assert.equal(safeReviewPhotoId("abcdefgh12345678.svg"), "");
  assert.equal(safeReviewPhotoId("ABCDEFGH12345678.jpg"), "");
});

test("a photo is stored under its business and its review", async () => {
  const { calls, doFetch } = storage([{}]);
  const photo = await uploadReviewPhoto(
    "acct-1",
    "swing-review-1700000000000",
    { contentType: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) },
    doFetch,
  );
  assert.match(photo.id, /^[a-z0-9]{16}\.jpg$/);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, `${bucket}/acct-1/swing-review-1700000000000/${photo.id}`);
});

test("the first photo makes the private bucket and tries again", async () => {
  const { calls, doFetch } = storage([{ status: 404, text: "Bucket not found" }, {}, {}]);
  await uploadReviewPhoto("acct-1", "swing-review-1", { contentType: "image/png", bytes: new Uint8Array([1]) }, doFetch);
  assert.equal(calls[1].url, "https://project.supabase.co/storage/v1/bucket");
  assert.equal(JSON.parse(calls[1].body).public, false);
  assert.equal(calls.length, 3);
});

test("anything that is not a reasonable photo is refused before storage is touched", async () => {
  const { calls, doFetch } = storage([]);
  const upload = (contentType: string, bytes: Uint8Array) =>
    uploadReviewPhoto("acct-1", "swing-review-1", { contentType, bytes }, doFetch);
  await assert.rejects(upload("image/svg+xml", new Uint8Array([1])), ReviewPhotoError);
  await assert.rejects(upload("image/jpeg", new Uint8Array()), ReviewPhotoError);
  await assert.rejects(upload("image/jpeg", new Uint8Array(MAX_REVIEW_PHOTO_BYTES + 1)), ReviewPhotoError);
  assert.equal(calls.length, 0);
});

test("reading stays inside the review's folder and a missing photo is null", async () => {
  const none = storage([]);
  assert.equal(await readReviewPhoto("acct-1", "swing-review-1", "../acct-2/x.jpg", none.doFetch), null);
  assert.equal(none.calls.length, 0);

  const missing = storage([{ status: 404, text: "not found" }]);
  assert.equal(await readReviewPhoto("acct-1", "swing-review-1", "abcdefgh12345678.jpg", missing.doFetch), null);

  const found = storage([{ text: "bytes" }]);
  const photo = await readReviewPhoto("acct-1", "swing-review-1", "abcdefgh12345678.webp", found.doFetch);
  assert.equal(photo?.contentType, "image/webp");
  assert.equal(found.calls[0].url, `${bucket}/acct-1/swing-review-1/abcdefgh12345678.webp`);
});

test("the sweep drops photos the page no longer shows, but not one just attached", async () => {
  const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  const fresh = new Date().toISOString();
  const listing = [
    { name: "keepkeepkeepkeep.jpg", created_at: old },
    { name: "goneGoneGoneGone.jpg".toLowerCase(), created_at: old },
    { name: "justattached0000.jpg", created_at: fresh },
  ];
  const { calls, doFetch } = storage([{ json: listing }, {}]);
  const removed = await sweepReviewPhotos("acct-1", "swing-review-1", ["keepkeepkeepkeep.jpg"], {}, doFetch);
  assert.equal(removed, 1);
  assert.equal(calls[1].method, "DELETE");
  assert.deepEqual(JSON.parse(calls[1].body).prefixes, ["acct-1/swing-review-1/gonegonegonegone.jpg"]);

  const all = storage([{ json: listing }, {}]);
  assert.equal(await sweepReviewPhotos("acct-1", "swing-review-1", [], { everything: true }, all.doFetch), 3);
});
