/* The coach's calls for a review's page and the drill library.
 *
 * Thin on purpose: the server cleans every write (review-document.mts), so the
 * only judgement here is turning a failed response into a sentence. */

import { apiFetch } from "../auth/apiFetch";
import { t } from "../../lib/i18n";
import { prepareImageBlob } from "../site-builder/imagePrep";
import type {
  Drill,
  ReviewBlock,
  ReviewDocument,
  ReviewPhoto,
} from "../../../netlify/functions/_shared/review-document.mts";

export type { Drill, ReviewBlock, ReviewDocument, ReviewPhoto };

/**
 * Where a note's photo can be shown from: an address, or the promise of one.
 * The emailed page has a plain address; the coach and the signed-in player
 * have to fetch the picture with their session and show it from memory.
 */
export type ReviewPhotoSource = (photoId: string) => string | Promise<string>;

const base = "/api/video-transfer";

/** Where a drill's own video is filed in the saved video library and Clarity
 *  Cloud. Not a person, so it never shows in a player's videos. */
export const DRILL_LIBRARY_PLAYER_ID = "drill-library";
/** The lesson id a drill's video is saved under: `drill-<drill id>`. */
export const DRILL_LESSON_PREFIX = "drill-";

async function failure(response: Response, fallback: string) {
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  return new Error(body.message || fallback);
}

export function newBlockId() {
  return `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export async function fetchReviewDocuments(playerId: string): Promise<ReviewDocument[]> {
  const response = await apiFetch(`${base}/review/docs?playerId=${encodeURIComponent(playerId)}`);
  if (!response.ok) throw await failure(response, t("Could not load this player's review pages."));
  const body = (await response.json()) as { documents?: ReviewDocument[] };
  return Array.isArray(body.documents) ? body.documents : [];
}

export async function saveReviewDocument(input: {
  lessonId: string;
  playerId: string;
  title: string;
  blocks: ReviewBlock[];
}): Promise<ReviewDocument> {
  const response = await apiFetch(`${base}/review/doc`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await failure(response, t("Could not save this review."));
  const body = (await response.json()) as { document: ReviewDocument };
  return body.document;
}

/** Throw away a review that was started and never sent. */
export async function discardReviewDocument(lessonId: string): Promise<void> {
  const response = await apiFetch(`${base}/review/doc?lessonId=${encodeURIComponent(lessonId)}`, { method: "DELETE" });
  if (!response.ok) throw await failure(response, t("Could not discard this review."));
}

export type DrillDraft = {
  title: string;
  notes: string;
  /** A YouTube link (or id). Empty for a drill with its own video. */
  youtubeUrl: string;
  start: number;
  end: number | null;
  savedVideoId: string;
  thumbnailDataUrl: string;
  authorName: string;
};

export async function fetchDrills(): Promise<Drill[]> {
  const response = await apiFetch(`${base}/drills`);
  if (!response.ok) throw await failure(response, t("Could not load the drill library."));
  const body = (await response.json()) as { drills?: Drill[] };
  return Array.isArray(body.drills) ? body.drills : [];
}

export async function saveDrill(draft: DrillDraft, drillId?: string): Promise<Drill> {
  const response = await apiFetch(drillId ? `${base}/drills/${encodeURIComponent(drillId)}` : `${base}/drills`, {
    method: drillId ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draft),
  });
  if (!response.ok) throw await failure(response, t("Could not save this drill."));
  const body = (await response.json()) as { drill: Drill };
  return body.drill;
}

export async function deleteDrill(drillId: string): Promise<void> {
  const response = await apiFetch(`${base}/drills/${encodeURIComponent(drillId)}`, { method: "DELETE" });
  if (!response.ok) throw await failure(response, t("Could not delete this drill."));
}

// A photo fetched once is kept for the life of the page, so scrolling a review
// or reopening it does not download its pictures again.
const photoAddresses = new Map<string, Promise<string>>();
const photoSources = new Map<string, ReviewPhotoSource>();

function sessionPhotoSource(path: string): ReviewPhotoSource {
  let source = photoSources.get(path);
  if (!source) {
    source = (photoId) => {
      const url = `${path}/${encodeURIComponent(photoId)}`;
      let address = photoAddresses.get(url);
      if (!address) {
        address = apiFetch(url).then(async (response) => {
          if (!response.ok) throw new Error(t("Could not load this photo."));
          return URL.createObjectURL(await response.blob());
        });
        // A failure is not remembered: the next look tries again.
        address.catch(() => photoAddresses.delete(url));
        photoAddresses.set(url, address);
      }
      return address;
    };
    photoSources.set(path, source);
  }
  return source;
}

const coachPhotoPath = (lessonId: string) => `${base}/review/photo/${encodeURIComponent(lessonId)}`;

/** A review's note photos, for the coach who is laying the page out. */
export const coachReviewPhotoSource = (lessonId: string) => sessionPhotoSource(coachPhotoPath(lessonId));

/** A review's note photos, for the signed-in player it was sent to. */
export const playerReviewPhotoSource = (lessonId: string) =>
  sessionPhotoSource(`${base}/player/review-photo/${encodeURIComponent(lessonId)}`);

/**
 * Attach a photo to a review. It is shrunk first, stored privately, and comes
 * back as the id a note keeps. Nothing shows it until the note is saved with it.
 */
export const attachReviewPhoto = (lessonId: string, file: File) => attachPhoto(coachPhotoPath(lessonId), file);

// Practice blocks keep photos the same way, in a folder per player.
const practicePhotoPath = (playerId: string) => `/api/practice-blocks/photo/${encodeURIComponent(playerId)}`;

/** Photos on a player's practice blocks, for the coach. */
export const coachPracticePhotoSource = (playerId: string) => sessionPhotoSource(practicePhotoPath(playerId));

/** Photos on one of the signed-in player's own practice blocks. */
export const playerPracticePhotoSource = (practiceBlockId: string) =>
  sessionPhotoSource(`/api/practice-blocks/player-photo/${encodeURIComponent(practiceBlockId)}`);

/** Attach a photo to a practice block being written for this player. */
export const attachPracticePhoto = (playerId: string, file: File) => attachPhoto(practicePhotoPath(playerId), file);

async function attachPhoto(path: string, file: File): Promise<ReviewPhoto> {
  let prepared;
  try {
    // JPEG or PNG: every mail client and browser a player might open it in.
    prepared = await prepareImageBlob(file, { printable: true });
  } catch {
    throw new Error(t("Could not read that picture. Try a JPG or PNG."));
  }
  const response = await apiFetch(path, {
    method: "POST",
    headers: { "Content-Type": prepared.type },
    body: prepared.blob,
  });
  if (!response.ok) throw await failure(response, t("Could not attach this photo."));
  const body = (await response.json()) as { photoId: string };
  // Already in hand, so it shows at once instead of being downloaded back.
  photoAddresses.set(
    `${path}/${encodeURIComponent(body.photoId)}`,
    Promise.resolve(URL.createObjectURL(prepared.blob)),
  );
  return { id: body.photoId, width: prepared.width, height: prepared.height };
}
