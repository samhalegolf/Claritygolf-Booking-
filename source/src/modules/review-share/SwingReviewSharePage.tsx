import "../../appStyles";
import { Loading } from "../shared/Loading";
import { useCallback, useEffect, useState } from "react";
import { SnapshotFrameViewer, type FrameViewerShot } from "../shared/SnapshotFrameViewer";

import { reviewShareToken } from "../shared/bookingHandoff";
import { ReviewBlocksView, ReviewPracticeCard } from "../swing-review/ReviewBlockViews";
import type { ReviewBlock, ReviewPractice } from "../../../netlify/functions/_shared/review-document.mts";
import { t, readerLocale } from "../../lib/i18n";

// The player's view of a swing review their coach sent them.
//
// Genuinely no-login, on the same terms as the coach's guest-video page: the
// token in the URL is the whole credential, so forwarding the email forwards
// the review. That is a deliberate trade, bounded by the link expiring and by
// there being exactly one review behind it -- and it is the right trade here,
// because the alternative is a player who has never signed in being asked to
// remember a password before they can watch what was made for them.
//
// The email offers this page and the portal together. This page says so again
// at the bottom rather than pretending it is the only way in: the portal keeps
// every review for good, and this link does not.
//
// Styling is the existing .login-shell / .login-card pair from styles.css, the
// same shell VideoSharePage uses, so this needs no stylesheet of its own.

type ReviewVideo = {
  savedVideoId: string;
  title: string;
  sizeBytes: number;
  mimeType: string;
  durationSeconds: number | null;
  createdAt: string;
  notes: Array<{ id: string; text: string; time: number }>;
  screenshots: Array<{
    id: string;
    title: string;
    note: string;
    currentTime: number;
    captureKind?: "frame" | "area";
    cropRect?: { x: number; y: number; width: number; height: number } | null;
    /** Reviews sent before pictures travelled have captions only. */
    hasImage?: boolean;
  }>;
};

type ReviewResponse = {
  ok?: boolean;
  review?: {
    /** The page as the coach laid it out; empty for reviews sent before pages. */
    title?: string;
    blocks?: ReviewBlock[];
    playerName: string;
    coachName: string;
    businessName: string;
    reviewAt: string;
    coachMessage: string;
    expiresAt: string;
    videos: ReviewVideo[];
    notes: Array<{ id: string; title: string; body: string; createdAt: string }>;
    practice: ReviewPractice[];
  };
};

const reviewUrl = (token: string, path = "") =>
  `/api/video-transfer/review/share/${encodeURIComponent(token)}${path}`;

const videoUrl = (token: string, savedVideoId: string) =>
  reviewUrl(token, `/video/${encodeURIComponent(savedVideoId)}`);

const photoUrl = (token: string, photoId: string) => reviewUrl(token, `/photo/${encodeURIComponent(photoId)}`);

const practicePhotoUrl = (token: string, practiceBlockId: string, photoId: string) =>
  reviewUrl(token, `/practice-photo/${encodeURIComponent(practiceBlockId)}/${encodeURIComponent(photoId)}`);

const snapshotUrl = (token: string, savedVideoId: string, snapshotId: string) =>
  reviewUrl(token, `/snapshot/${encodeURIComponent(savedVideoId)}/${encodeURIComponent(snapshotId)}`);

function formatClock(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function formatDate(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(readerLocale(), { year: "numeric", month: "short", day: "numeric" });
}

/* The page is one column of cards on every width. A swing review is read top to
 * bottom -- video, what the coach said about it, then the next video -- and the
 * phone in a car park is the screen it is actually opened on. */
const cardStyle: React.CSSProperties = {
  border: "1px solid var(--c-border)",
  borderRadius: 12,
  padding: 14,
  display: "grid",
  gap: 10,
};

const noteStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  gap: 10,
  alignItems: "baseline",
};

/* .primary-button is shaped for a <button>; on an <a> the browser adds its own
   underline on top of a filled pill, which reads as a broken link rather than a
   button. */
const linkButtonStyle: React.CSSProperties = { textDecoration: "none" };

const shotButtonStyle: React.CSSProperties = {
  display: "grid",
  gap: 8,
  padding: 0,
  border: 0,
  background: "none",
  font: "inherit",
  color: "inherit",
  textAlign: "left",
  cursor: "pointer",
};

const shotImageStyle: React.CSSProperties = {
  width: "100%",
  maxHeight: 240,
  objectFit: "contain",
  borderRadius: 9,
  background: "var(--c-surface-soft)",
};

const shotLinkStyle: React.CSSProperties = {
  display: "block",
  marginTop: 2,
  fontSize: "0.85em",
  fontWeight: 600,
  textDecoration: "underline",
};

const markerStripStyle: React.CSSProperties = {
  position: "relative",
  height: 14,
  borderRadius: 999,
  background: "var(--c-surface-soft)",
  border: "1px solid var(--c-border)",
};

const markerStyle: React.CSSProperties = {
  position: "absolute",
  top: "50%",
  width: 12,
  height: 12,
  marginLeft: -6,
  transform: "translateY(-50%)",
  padding: 0,
  border: "2px solid var(--c-surface)",
  borderRadius: "50%",
  background: "var(--c-accent)",
  cursor: "pointer",
};

const stampStyle: React.CSSProperties = {
  fontVariantNumeric: "tabular-nums",
  opacity: 0.65,
  fontSize: "0.85em",
};

export default function SwingReviewSharePage() {
  const [token] = useState(reviewShareToken);
  const [state, setState] = useState<"loading" | "ready" | "gone">("loading");
  const [review, setReview] = useState<ReviewResponse["review"] | null>(null);
  const [frameViewKey, setFrameViewKey] = useState<string | null>(null);
  // Streamed straight from the review route: the token is in the path, so the
  // <video> element can carry it without a header.
  const resolveVideoUrl = useCallback(
    async (savedVideoId: string) => videoUrl(token, savedVideoId),
    [token],
  );
  const photoSource = useCallback((photoId: string) => photoUrl(token, photoId), [token]);
  const practicePhotoSource = useCallback(
    (practiceBlockId: string) => (photoId: string) => practicePhotoUrl(token, practiceBlockId, photoId),
    [token],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(reviewUrl(token), { cache: "no-store" });
        if (!response.ok) throw new Error("gone");
        const data = (await response.json()) as ReviewResponse;
        if (cancelled) return;
        if (!data.review) throw new Error("gone");
        setReview(data.review);
        setState("ready");
      } catch {
        if (!cancelled) setState("gone");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (state === "loading") return <Loading size="screen" what={t("your review")} />;

  // One message for expired, revoked, wrong and never-existed alike -- the
  // server does not distinguish them either, and neither should this.
  if (state === "gone" || !review) {
    return (
      <main className="login-shell">
        <div className="login-card">
          <h1>{t("This link has expired")}</h1>
          <p>{t("Review links are good for a limited time. Your player portal keeps every review for good — sign in there, or ask your coach to send it again.")}</p>
          <a className="primary-button" href="/" style={linkButtonStyle}>{t("Go to your portal")}</a>
        </div>
      </main>
    );
  }

  const sentBy = review.coachName || review.businessName;
  const shots: FrameViewerShot[] = review.videos.flatMap((video) =>
    video.screenshots.map((snapshot) => ({
      key: `${video.savedVideoId}-${snapshot.id}`,
      savedVideoId: video.savedVideoId,
      videoTitle: video.title,
      title: snapshot.title,
      note: snapshot.note,
      currentTime: snapshot.currentTime,
      captureKind: snapshot.captureKind,
      cropRect: snapshot.cropRect,
      imageUrl: snapshot.hasImage ? snapshotUrl(token, video.savedVideoId, snapshot.id) : undefined,
    })),
  );

  // With a page, the page decides what is shown and where. A review sent
  // before pages existed has none, and shows its videos in turn.
  const blocks = review.blocks || [];
  const looseVideos = blocks.length ? [] : review.videos;

  /* One video: the swing, then everything the coach said about moments in
   * it, in the order they happen. */
  const renderVideoCard = (video: ReviewVideo) => (
    <section key={video.savedVideoId} style={cardStyle}>
      <strong>{video.title}</strong>
      {/* preload="metadata" rather than "auto": these are phone-recorded
       *  swings of 20-150 MB and a review can hold three of them. The
       *  <video> element issues its own Range requests once played. */}
      <video
        controls
        playsInline
        preload="metadata"
        src={videoUrl(token, video.savedVideoId)}
        style={{ width: "100%", borderRadius: 9, background: "#000" }}
      />
      {video.screenshots.length ? (
        /* Where the coach stopped the swing, along its length. Each marker
         * opens the frame viewer at that moment. */
        <div style={markerStripStyle} aria-label={t("Snapshot markers")}>
          {video.screenshots.map((snapshot) => {
            const length =
              video.durationSeconds ||
              Math.max(1, ...video.screenshots.map((shot) => shot.currentTime), ...video.notes.map((note) => note.time)) + 0.5;
            return (
              <button
                key={snapshot.id}
                type="button"
                onClick={() => setFrameViewKey(`${video.savedVideoId}-${snapshot.id}`)}
                style={{ ...markerStyle, left: `${Math.min(100, (snapshot.currentTime / length) * 100)}%` }}
                aria-label={t("Show {title} in the video", { title: snapshot.title })}
                title={`${formatClock(snapshot.currentTime)} ${snapshot.title}`}
              />
            );
          })}
        </div>
      ) : null}
      {(() => {
        /* One timeline, not two lists.
         *
         * A typed note and a screenshot caption are the same thing to the
         * player -- something the coach said about a moment in this swing
         * -- and they arrive as separate arrays. Rendering them as
         * separate blocks made the timestamps run 0:01, 0:04, then 0:03,
         * 0:06 down the page, which reads as a bug rather than as two
         * kinds of note. Merged and sorted, they read as the commentary
         * they are, and each stamp says where to scrub the video above.
         *
         * A screenshot also carries its picture, when it has one, and
         * opens the frame viewer: the video wound to that instant with a
         * box where the coach cropped. */
        const moments = [
          ...video.notes.map((note) => ({
            key: `note-${note.id}`,
            time: note.time,
            title: "",
            text: note.text,
            shotKey: "",
            image: "",
          })),
          ...video.screenshots.map((snapshot) => ({
            key: `snapshot-${snapshot.id}`,
            time: snapshot.currentTime,
            title: snapshot.title,
            text: snapshot.note,
            shotKey: `${video.savedVideoId}-${snapshot.id}`,
            image: snapshot.hasImage ? snapshotUrl(token, video.savedVideoId, snapshot.id) : "",
          })),
        ].sort((left, right) => left.time - right.time);
        if (!moments.length) return null;
        return (
          <div style={{ display: "grid", gap: 8 }}>
            {moments.map((moment) =>
              moment.shotKey ? (
                <button
                  type="button"
                  key={moment.key}
                  onClick={() => setFrameViewKey(moment.shotKey)}
                  style={shotButtonStyle}
                  aria-label={t("Show {title} in the video", { title: moment.title })}
                >
                  {moment.image ? (
                    <img src={moment.image} alt="" style={shotImageStyle} loading="lazy" />
                  ) : null}
                  <span style={noteStyle}>
                    <span style={stampStyle}>{formatClock(moment.time)}</span>
                    <span>
                      <strong>{moment.title}</strong>
                      {moment.text ? ` — ${moment.text}` : ""}
                      <span style={shotLinkStyle}>{t("View in video ›")}</span>
                    </span>
                  </span>
                </button>
              ) : (
                <div key={moment.key} style={noteStyle}>
                  <span style={stampStyle}>{formatClock(moment.time)}</span>
                  <span>{moment.text}</span>
                </div>
              ),
            )}
          </div>
        );
      })()}
    </section>
  );

  return (
    <main className="login-shell">
      <div className="login-card" style={{ display: "grid", gap: 18, maxWidth: 640 }}>
        <div>
          <p className="eyebrow">{t("Swing review")}</p>
          <h1>
            {review.title ||
              (review.playerName ? t("{playerName}'s swing review", { playerName: review.playerName }) : t("Your swing review"))}
          </h1>
          <p>
            {sentBy ? t("From {sentBy}.", { sentBy }) : ""}
            {formatDate(review.reviewAt) ? ` ${formatDate(review.reviewAt)}.` : ""}
          </p>
        </div>

        {review.coachMessage && (
          <div style={cardStyle}>
            <strong>{t("A note from your coach")}</strong>
            <p style={{ margin: 0 }}>{review.coachMessage}</p>
          </div>
        )}

        {/* The page in the coach's order. */}
        {blocks.length ? (
          <ReviewBlocksView
            blocks={blocks}
            photoSource={photoSource}
            practice={review.practice}
            practicePhotoSource={practicePhotoSource}
            renderVideo={(savedVideoId) => {
              const video = review.videos.find((entry) => entry.savedVideoId === savedVideoId);
              return video ? renderVideoCard(video) : null;
            }}
          />
        ) : null}
        {looseVideos.map((video) => renderVideoCard(video))}

        {review.notes.map((note) => (
          <section key={note.id} style={cardStyle}>
            <strong>{note.title}</strong>
            <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{note.body}</p>
          </section>
        ))}

        {/* Practice filed against this review's videos. One the page already
            shows in place is not repeated. */}
        {review.practice
          .filter((block) => !blocks.some((entry) => entry.type === "practice" && entry.practiceBlockId === block.id))
          .map((block) => (
            <ReviewPracticeCard key={block.id} practice={block} photoSource={practicePhotoSource(block.id)} />
          ))}

        {frameViewKey ? (
          <SnapshotFrameViewer
            shots={shots}
            initialKey={frameViewKey}
            resolveVideoUrl={resolveVideoUrl}
            onClose={() => setFrameViewKey(null)}
          />
        ) : null}

        <div>
          <a className="primary-button" href="/" style={linkButtonStyle}>{t("Sign in to your player portal")}</a>
          <p style={{ marginTop: 10 }}>{t("Your portal keeps every review, video and practice block for good, and it is where you send your own swings in.")}{formatDate(review.expiresAt) ? t(" This link stops working on {expiresAt}.", { expiresAt: formatDate(review.expiresAt) }) : ""}
          </p>
        </div>
      </div>
    </main>
  );
}
