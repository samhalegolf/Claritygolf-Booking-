// A sent review's page, read-only, as the player meets it -- on the emailed
// link and in their portal. Each host draws its own videos (they stream from
// different places), so a video arrives here as a render function; everything
// else on the page looks the same wherever it is read.

import { useEffect, useState, type ReactNode } from "react";
import { Dumbbell, ExternalLink, ListChecks, X } from "lucide-react";
import { t } from "../../lib/i18n";
import {
  visibleReviewBlocks,
  youtubeEmbedUrl,
  type ReviewBlock,
  type ReviewPhoto,
  type ReviewPractice,
} from "../../../netlify/functions/_shared/review-document.mts";
import type { ReviewPhotoSource } from "./reviewDocumentApi";
import { practiceSteps } from "../practice/practiceModel";
import { formatClock } from "./clock";
import "./reviewBlocks.css";

export type ReviewBlocksViewProps = {
  blocks: ReviewBlock[];
  /** Draws one saved video, or null when this reader cannot reach it. */
  renderVideo: (savedVideoId: string) => ReactNode;
  /** Where this reader's note photos come from. */
  photoSource: ReviewPhotoSource;
  /** The practice blocks the page may link to, as they stand now. */
  practice: ReviewPractice[];
  /** Where this reader's photos for one practice block come from. */
  practicePhotoSource: (practiceBlockId: string) => ReviewPhotoSource;
  /** Drawn at the foot of a practice block: the portal's way onto the wall. */
  practiceFooter?: (practice: ReviewPractice) => ReactNode;
};

function ReviewPhotoImage({ photo, source, onOpen }: { photo: ReviewPhoto; source: ReviewPhotoSource; onOpen: (src: string) => void }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setSrc("");
    setFailed(false);
    Promise.resolve()
      .then(() => source(photo.id))
      .then((address) => live && setSrc(address))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [photo.id, source]);
  // The photo's own shape holds its place, so the page does not jump as
  // pictures arrive.
  const shape = photo.width && photo.height ? { aspectRatio: `${photo.width} / ${photo.height}` } : undefined;
  if (failed) {
    return (
      <span className="rbv-photo is-missing" style={shape}>
        {t("Photo unavailable")}
      </span>
    );
  }
  return (
    <button type="button" className="rbv-photo" style={shape} onClick={() => src && onOpen(src)} aria-label={t("Open photo")}>
      {src ? <img src={src} alt="" loading="lazy" /> : null}
    </button>
  );
}

/**
 * The photos on a note. Press one to see it full size; press again to close.
 * The coach's page passes `onRemove` and gets a cross on each.
 */
export function ReviewPhotoStrip({
  photos,
  source,
  onRemove,
}: {
  photos: ReviewPhoto[];
  source: ReviewPhotoSource;
  onRemove?: (photoId: string) => void;
}) {
  const [open, setOpen] = useState("");
  if (!photos.length) return null;
  return (
    <>
      <ul className="rbv-photos">
        {photos.map((photo) => (
          <li key={photo.id}>
            <ReviewPhotoImage photo={photo} source={source} onOpen={setOpen} />
            {onRemove ? (
              <button type="button" className="rbv-photo-remove" onClick={() => onRemove(photo.id)} aria-label={t("Remove photo")} title={t("Remove photo")}>
                <X size={14} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {open ? (
        <button type="button" className="rbv-photo-full" onClick={() => setOpen("")} aria-label={t("Close photo")}>
          <img src={open} alt="" />
        </button>
      ) : null}
    </>
  );
}

/**
 * A practice block on a review page: what to do, how much of it, and any
 * photos. The same card for the coach laying the page out and the player
 * reading it.
 */
export function ReviewPracticeCard({
  practice,
  photoSource,
  footer,
}: {
  practice: ReviewPractice;
  photoSource: ReviewPhotoSource;
  footer?: ReactNode;
}) {
  const steps = practiceSteps(practice.content);
  return (
    <section className="rbv-card rbv-practice">
      <span className="rbv-eyebrow">
        <ListChecks size={13} /> {t("Practice")}
        {practice.dose ? ` · ${practice.dose}` : ""}
        {practice.status === "completed" ? ` · ${t("Completed")}` : ""}
      </span>
      <strong>{practice.title}</strong>
      {steps.length > 1 ? (
        <ol className="rbv-steps">
          {steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>
      ) : steps.length ? (
        <p className="rbv-text">{steps[0]}</p>
      ) : null}
      <ReviewPhotoStrip photos={practice.photos || []} source={photoSource} />
      {footer}
    </section>
  );
}

export function ReviewBlocksView({
  blocks,
  renderVideo,
  photoSource,
  practice,
  practicePhotoSource,
  practiceFooter,
}: ReviewBlocksViewProps) {
  return (
    <>
      {visibleReviewBlocks(blocks).map((block) => {
        if (block.type === "video") {
          const video = renderVideo(block.savedVideoId);
          return video ? <div key={block.id}>{video}</div> : null;
        }
        if (block.type === "note") {
          return (
            <section className="rbv-card" key={block.id}>
              {block.title ? <strong>{block.title}</strong> : null}
              {block.body ? <p className="rbv-text">{block.body}</p> : null}
              <ReviewPhotoStrip photos={block.photos || []} source={photoSource} />
            </section>
          );
        }
        if (block.type === "practice") {
          // A block the coach has since removed from the wall leaves the page too.
          const linked = practice.find((entry) => entry.id === block.practiceBlockId);
          return linked ? (
            <ReviewPracticeCard
              key={block.id}
              practice={linked}
              photoSource={practicePhotoSource(linked.id)}
              footer={practiceFooter?.(linked)}
            />
          ) : null;
        }
        if (block.type === "link") {
          let host = "";
          try {
            host = new URL(block.url).hostname;
          } catch {
            return null;
          }
          return (
            <a className="rbv-card rbv-link" key={block.id} href={block.url} target="_blank" rel="noopener noreferrer">
              <strong>{block.label || host}</strong>
              <span>
                <ExternalLink size={13} /> {host}
              </span>
            </a>
          );
        }
        const video = block.savedVideoId ? renderVideo(block.savedVideoId) : null;
        return (
          <section className="rbv-card rbv-drill" key={block.id}>
            <span className="rbv-eyebrow">
              <Dumbbell size={13} /> {t("Drill")}
            </span>
            {block.title ? <strong>{block.title}</strong> : null}
            {block.youtubeId ? (
              <div className="rbv-embed">
                <iframe
                  src={youtubeEmbedUrl(block.youtubeId, block.start, block.end)}
                  title={block.title || t("Drill video")}
                  allow="encrypted-media; picture-in-picture; fullscreen"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                  loading="lazy"
                />
              </div>
            ) : (
              video
            )}
            {block.markers.length ? (
              <ul className="rbv-moments">
                {block.markers.map((marker) => (
                  <li key={marker.id}>
                    <em>{formatClock(marker.time)}</em>
                    <span>{marker.note}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {block.notes ? <p className="rbv-text">{block.notes}</p> : null}
          </section>
        );
      })}
    </>
  );
}
