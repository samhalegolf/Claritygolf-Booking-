/**
 * Photos attached to the notes in a swing review.
 *
 * They live in the `review-photos` storage bucket, one folder per business and
 * one per review inside it. The bucket is PRIVATE, under the same rule as a
 * review's videos and screenshots: nothing in it has a public address, and a
 * photo only ever leaves through a function route that has already checked who
 * is asking -- the coach, the player it was sent to, or the emailed link.
 *
 * A note block keeps only the photo's id and shape (review-document.mts). The
 * id carries the file extension, so the bucket path follows from the business,
 * the review and the id alone and there is nothing else to keep in step.
 *
 * The browser shrinks a picture before sending it, so what arrives is already
 * web-sized. The cap here is the backstop.
 */

import { trimmedEnv } from "./values.mts";

export const REVIEW_PHOTOS_BUCKET = "review-photos";
/** Well inside the function's ~6 MB request limit. */
export const MAX_REVIEW_PHOTO_BYTES = 4 * 1024 * 1024;

const PHOTO_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const TYPE_BY_EXTENSION: Record<string, string> = Object.fromEntries(
  Object.entries(PHOTO_TYPES).map(([type, extension]) => [extension, type]),
);

export class ReviewPhotoError extends Error {
  status = 400;
  code = "invalid_photo";
}

type StorageFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** A photo id is made here, never by a browser: 16 random characters and the
 *  extension. It ends up in a bucket path and a URL, so nothing else passes. */
export function safeReviewPhotoId(value: unknown): string {
  const id = String(value ?? "").trim();
  return /^[a-z0-9]{16}\.(jpg|png|webp)$/.test(id) ? id : "";
}

/** The lesson id is the coach app's `swing-review-<ms>`; it becomes a folder. */
const safeFolder = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, "");

export function reviewPhotoPath(accountId: string, lessonId: string, photoId: string): string {
  return `${safeFolder(accountId)}/${safeFolder(lessonId)}/${photoId}`;
}

function storageBase() {
  const url = trimmedEnv("SUPABASE_URL");
  const key = trimmedEnv("SUPABASE_SERVICE_ROLE_KEY") || trimmedEnv("SUPABASE_SERVICE_KEY");
  if (!url || !key) {
    throw Object.assign(new Error("Photo storage is not configured on this installation."), { status: 503, code: "photos_unavailable" });
  }
  return { base: `${url.replace(/\/$/, "")}/storage/v1`, key };
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

async function storageRequest(path: string, init: RequestInit, doFetch: StorageFetch) {
  const { base, key } = storageBase();
  const response = await doFetch(`${base}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${key}`, ...(init.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw Object.assign(new Error(`Photo storage answered ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`), {
      status: 502,
      code: "photos_failed",
      storageStatus: response.status,
    });
  }
  return response;
}

/** Make the private bucket. Already there is fine. */
async function ensureReviewPhotosBucket(doFetch: StorageFetch) {
  const { base, key } = storageBase();
  const response = await doFetch(`${base}/bucket`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      id: REVIEW_PHOTOS_BUCKET,
      name: REVIEW_PHOTOS_BUCKET,
      public: false,
      file_size_limit: MAX_REVIEW_PHOTO_BYTES,
      allowed_mime_types: Object.keys(PHOTO_TYPES),
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (response.ok || response.status === 409) return;
  const detail = await response.text().catch(() => "");
  if (/already exists/i.test(detail)) return;
  throw Object.assign(new Error(`Photo storage could not make its bucket: ${response.status}${detail ? ` ${detail.slice(0, 200)}` : ""}`), {
    status: 502,
    code: "photos_failed",
  });
}

function randomId() {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const values = new Uint8Array(16);
  globalThis.crypto.getRandomValues(values);
  return Array.from(values, (value) => alphabet[value % alphabet.length]).join("");
}

/** Store one photo under a review and hand back the id the note keeps. */
export async function uploadReviewPhoto(
  accountId: string,
  lessonId: string,
  input: { contentType: string | null; bytes: Uint8Array },
  doFetch: StorageFetch = fetch,
): Promise<{ id: string; bytes: number }> {
  const type = String(input.contentType ?? "").split(";")[0].trim().toLowerCase();
  const extension = PHOTO_TYPES[type];
  if (!extension) throw new ReviewPhotoError("Use a JPG, PNG or WebP photo.");
  if (!input.bytes.byteLength) throw new ReviewPhotoError("The photo arrived empty. Try choosing it again.");
  if (input.bytes.byteLength > MAX_REVIEW_PHOTO_BYTES) {
    throw Object.assign(new ReviewPhotoError("That photo is too large to attach."), { status: 413 });
  }
  const id = `${randomId()}.${extension}`;
  const path = reviewPhotoPath(accountId, lessonId, id);
  const put = () =>
    storageRequest(
      `/object/${REVIEW_PHOTOS_BUCKET}/${encodePath(path)}`,
      { method: "POST", headers: { "content-type": type, "x-upsert": "false" }, body: input.bytes as BodyInit },
      doFetch,
    );
  try {
    await put();
  } catch (error) {
    // The first photo anyone attaches makes the bucket, then tries again once.
    if (!/Bucket not found/i.test(error instanceof Error ? error.message : "")) throw error;
    await ensureReviewPhotosBucket(doFetch);
    await put();
  }
  return { id, bytes: input.bytes.byteLength };
}

/** A photo's bytes, or null when nothing is stored under that id. */
export async function readReviewPhoto(
  accountId: string,
  lessonId: string,
  photoIdRaw: string,
  doFetch: StorageFetch = fetch,
): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  const photoId = safeReviewPhotoId(photoIdRaw);
  if (!photoId) return null;
  try {
    const response = await storageRequest(
      `/object/${REVIEW_PHOTOS_BUCKET}/${encodePath(reviewPhotoPath(accountId, lessonId, photoId))}`,
      { method: "GET" },
      doFetch,
    );
    return { body: await response.arrayBuffer(), contentType: TYPE_BY_EXTENSION[photoId.split(".")[1]] };
  } catch (error) {
    const status = (error as { storageStatus?: number }).storageStatus;
    if (status === 400 || status === 404) return null;
    throw error;
  }
}

type StoredObject = { name: string; created_at?: string };

/**
 * Drop a review's photos that its page no longer shows.
 *
 * Runs after a page save, and with nothing to keep when a review is discarded.
 * A photo younger than an hour is left alone unless `everything` is set: the
 * coach may have just attached it and the save that puts it on the page may
 * not have landed yet. A failed sweep is logged and left -- storage that is a
 * little untidy is not a failed save.
 */
export async function sweepReviewPhotos(
  accountId: string,
  lessonId: string,
  keepIds: readonly string[],
  options: { everything?: boolean } = {},
  doFetch: StorageFetch = fetch,
): Promise<number> {
  const keep = new Set(keepIds);
  const folder = reviewPhotoPath(accountId, lessonId, "");
  try {
    const response = await storageRequest(
      `/object/list/${REVIEW_PHOTOS_BUCKET}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefix: folder, limit: 1000, offset: 0 }) },
      doFetch,
    );
    const objects = (await response.json()) as StoredObject[];
    const cutoff = Date.now() - 60 * 60 * 1000;
    const stale = objects
      .filter((object) => object.name && !keep.has(object.name))
      .filter((object) => options.everything || (Date.parse(object.created_at || "") || 0) < cutoff)
      .map((object) => `${folder}${object.name}`);
    if (!stale.length) return 0;
    await storageRequest(
      `/object/${REVIEW_PHOTOS_BUCKET}`,
      { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefixes: stale }) },
      doFetch,
    );
    return stale.length;
  } catch (error) {
    // No bucket yet simply means no photo has ever been attached.
    if (!/Bucket not found/i.test(error instanceof Error ? error.message : "")) {
      console.warn("review_photos:sweep_failed", accountId, lessonId, error instanceof Error ? error.message : error);
    }
    return 0;
  }
}
