import { DrawingObject } from "../models/Drawing";
import { paintSwingArc } from "./swingArc";
import { t } from "../../../lib/i18n";

// Recording the analysis view means redrawing what the coach sees onto a
// canvas: the current video frame, then the drawing objects on top. We redraw
// the objects with Canvas2D rather than rasterising the SVG overlay each frame,
// which keeps the loop cheap enough to hold frame rate on long recordings.

const RECORDING_FRAME_RATE = 30;
const MAX_RECORDING_WIDTH = 1280;
const RECORDER_TIMESLICE_MS = 250;

export interface AnalysisRecorderFrame {
  video: HTMLVideoElement | null;
  objects: DrawingObject[];
  /** Display size of the overlay, used to scale stroke widths to the canvas. */
  overlay: { width: number; height: number };
  /** The cut-out of the player on this frame, if a swing arc has one going. */
  bodyMask?: CanvasImageSource | null;
}

export interface AnalysisRecording {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  width: number;
  height: number;
}

export const getPreferredRecordingMimeType = () => {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  return (
    // MP4 first: it plays everywhere a player might open it, older iPhones
    // included, which WebM does not. Browsers disagree on how to spell H.264,
    // so each spelling is asked for before settling for WebM.
    [
      "video/mp4;codecs=h264",
      "video/mp4;codecs=avc1",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ].find((mimeType) => MediaRecorder.isTypeSupported(mimeType)) || ""
  );
};

const recordingTimestamp = () =>
  new Date().toISOString().replace(/[:.]/g, "-").replace("T", "-").replace("Z", "");

export const getRecordingFileName = (label: string, mimeType: string) => {
  const extension = mimeType.includes("mp4") ? "mp4" : "webm";
  return `${label}-${recordingTimestamp()}.${extension}`;
};

/** Paints one drawing object; shared by the screen recorder and the video export. */
export const drawAnalysisObject = (
  ctx: CanvasRenderingContext2D,
  object: DrawingObject,
  width: number,
  height: number,
  strokeScale: number,
  bodyMask: CanvasImageSource | null = null
) => {
  if (object.type === "arc") {
    paintSwingArc(ctx, object, width, height, strokeScale, bodyMask);
    return;
  }
  ctx.save();
  ctx.strokeStyle = object.color;
  ctx.globalAlpha = object.opacity;
  ctx.lineWidth = Math.max(1, object.strokeWidth * strokeScale);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (object.type === "line") {
    ctx.beginPath();
    ctx.moveTo(object.x1 * width, object.y1 * height);
    ctx.lineTo(object.x2 * width, object.y2 * height);
    ctx.stroke();
  } else if (object.type === "angle") {
    ctx.beginPath();
    ctx.moveTo(object.x2 * width, object.y2 * height);
    ctx.lineTo(object.x1 * width, object.y1 * height);
    ctx.lineTo(object.x3 * width, object.y3 * height);
    ctx.stroke();
  } else if (object.type === "circle") {
    const cx = object.cx * width;
    const cy = object.cy * height;
    const rx = Math.max(0.5, object.rx * width);
    const ry = Math.max(0.5, object.ry * height);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    // The faint centre guides are part of how a circle reads on screen, so the
    // recording keeps them.
    ctx.save();
    ctx.lineWidth = Math.max(1, 0.9 * strokeScale);
    ctx.setLineDash([3 * strokeScale, 3 * strokeScale]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + rx, cy);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + ry);
    ctx.stroke();
    ctx.restore();
  } else if (object.points.length) {
    ctx.beginPath();
    object.points.forEach((point, index) => {
      const x = point.x * width;
      const y = point.y * height;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  ctx.restore();
};

/**
 * What the widgets that are up on a picture add to a screenshot of it.
 *
 * A screenshot is a record of what the coach was looking at, and a read that
 * was on screen at the time -- body markers, the ground-force card -- is part
 * of that. Each widget says how to paint itself; nothing here knows what any
 * of them are, so the next widget only has to describe itself the same way.
 */
export interface FrameWidgets {
  /** Drawn over the picture. The box is the whole frame, whatever the crop. */
  paintOverPicture?: (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    strokeScale: number
  ) => void;
  /** Cards docked beside the picture, sized in screen pixels. */
  cards?: Array<{ width: number; height: number; paint: (ctx: CanvasRenderingContext2D) => void }>;
}

export type CapturedFrame = { dataUrl: string; width: number; height: number };

const CARD_GAP = 12;

/**
 * Captures the current review frame with the coach's drawn overlays and any
 * widgets that are up. Cards go beside the picture, as they sit on screen,
 * so they never cover the swing they describe.
 */
export const captureAnalysisFrame = (
  frame: AnalysisRecorderFrame,
  crop?: { x: number; y: number; width: number; height: number },
  widgets?: FrameWidgets | null
): CapturedFrame | null => {
  const { video, objects, overlay, bodyMask = null } = frame;
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  const sourceCrop = crop || { x: 0, y: 0, width: sourceWidth, height: sourceHeight };
  const maxWidth = 1280;
  const scale = Math.min(1, maxWidth / Math.max(1, sourceCrop.width));
  const pictureWidth = Math.max(1, Math.round(sourceCrop.width * scale));
  const pictureHeight = Math.max(1, Math.round(sourceCrop.height * scale));
  const strokeScale = overlay.width > 0 ? (sourceWidth * scale) / overlay.width : scale;

  // Cards keep the size they have next to the picture on screen, within
  // reason: never smaller than life, never so big they dwarf a small crop.
  const cards = widgets?.cards ?? [];
  const cardScale = Math.min(4, Math.max(1, strokeScale));
  const gap = Math.round(CARD_GAP * cardScale);
  const cardsWidth = cards.length
    ? Math.round(Math.max(...cards.map((card) => card.width)) * cardScale) + gap * 2
    : 0;
  const cardsHeight = cards.length
    ? Math.round(cards.reduce((sum, card) => sum + card.height * cardScale + gap, gap))
    : 0;

  const canvas = document.createElement("canvas");
  canvas.width = pictureWidth + cardsWidth;
  canvas.height = Math.max(pictureHeight, cardsHeight);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const pictureTop = Math.round((canvas.height - pictureHeight) / 2);
  if (cards.length) {
    ctx.fillStyle = "#101010";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(
    video,
    sourceCrop.x,
    sourceCrop.y,
    sourceCrop.width,
    sourceCrop.height,
    0,
    pictureTop,
    pictureWidth,
    pictureHeight
  );
  ctx.save();
  // A line running off the edge of the crop must not spill onto the cards.
  ctx.beginPath();
  ctx.rect(0, pictureTop, pictureWidth, pictureHeight);
  ctx.clip();
  ctx.translate(-sourceCrop.x * scale, pictureTop - sourceCrop.y * scale);
  widgets?.paintOverPicture?.(ctx, sourceWidth * scale, sourceHeight * scale, strokeScale);
  objects.forEach((object) => drawAnalysisObject(ctx, object, sourceWidth * scale, sourceHeight * scale, strokeScale, bodyMask));
  ctx.restore();

  // Stacked against the bottom-right, where they dock on screen.
  let cardTop = canvas.height - cardsHeight + gap;
  cards.forEach((card) => {
    ctx.save();
    ctx.translate(pictureWidth + gap, cardTop);
    ctx.scale(cardScale, cardScale);
    card.paint(ctx);
    ctx.restore();
    cardTop += card.height * cardScale + gap;
  });
  return { dataUrl: canvas.toDataURL("image/jpeg", 0.86), width: canvas.width, height: canvas.height };
};

export class AnalysisViewRecorder {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private frameHandle = 0;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private micStream: MediaStream | null = null;
  private canvasStream: MediaStream | null = null;
  private startedAt = 0;
  private mimeType = "";
  private pending: Promise<AnalysisRecording> | null = null;

  constructor(private readonly getFrame: () => AnalysisRecorderFrame) {}

  get isRecording() {
    return this.recorder?.state === "recording";
  }

  async start(): Promise<void> {
    if (this.recorder) {
      throw new Error(t("A recording is already running."));
    }
    if (typeof MediaRecorder === "undefined") {
      throw new Error(t("Recording is not supported in this browser."));
    }
    const { video } = this.getFrame();
    if (!video) {
      throw new Error(t("Load a video before recording."));
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(t("Microphone access is not available in this browser."));
    }

    const sourceWidth = video.videoWidth || video.clientWidth || 1280;
    const sourceHeight = video.videoHeight || video.clientHeight || 720;
    const scale = Math.min(1, MAX_RECORDING_WIDTH / sourceWidth);
    // Even dimensions keep H.264 encoders happy.
    const width = Math.max(2, Math.round((sourceWidth * scale) / 2) * 2);
    const height = Math.max(2, Math.round((sourceHeight * scale) / 2) * 2);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error(t("Could not prepare the recording canvas."));
    }

    let micStream: MediaStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error(t("Microphone permission is needed to record commentary."));
    }

    try {
      const canvasStream = canvas.captureStream(RECORDING_FRAME_RATE);
      const stream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...micStream.getAudioTracks(),
      ]);
      const mimeType = getPreferredRecordingMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);

      this.canvas = canvas;
      this.ctx = ctx;
      this.micStream = micStream;
      this.canvasStream = canvasStream;
      this.recorder = recorder;
      this.mimeType = mimeType;
      this.chunks = [];

      this.pending = new Promise<AnalysisRecording>((resolve, reject) => {
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) this.chunks.push(event.data);
        };
        recorder.onerror = () => {
          this.teardown();
          reject(new Error(t("Recording failed.")));
        };
        recorder.onstop = () => {
          const durationMs = Date.now() - this.startedAt;
          const blobType =
            this.mimeType || this.chunks.find((chunk) => chunk.type)?.type || "video/webm";
          const blob = new Blob(this.chunks, { type: blobType });
          this.teardown();
          if (!blob.size) {
            reject(new Error(t("Recording did not capture any video.")));
            return;
          }
          resolve({ blob, mimeType: blob.type || blobType, durationMs, width, height });
        };
      });

      this.startedAt = Date.now();
      this.frameHandle = requestAnimationFrame(this.renderLoop);
      recorder.start(RECORDER_TIMESLICE_MS);
    } catch (error) {
      micStream.getTracks().forEach((track) => track.stop());
      this.teardown();
      throw error instanceof Error ? error : new Error(t("Could not start recording."));
    }
  }

  stop(): Promise<AnalysisRecording> {
    const recorder = this.recorder;
    const pending = this.pending;
    if (!recorder || !pending) {
      return Promise.reject(new Error(t("No recording is running.")));
    }
    if (recorder.state !== "inactive") {
      recorder.stop();
    }
    return pending;
  }

  cancel() {
    const recorder = this.recorder;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }
    this.teardown();
  }

  private renderLoop = () => {
    this.frameHandle = requestAnimationFrame(this.renderLoop);
    const ctx = this.ctx;
    const canvas = this.canvas;
    if (!ctx || !canvas) return;
    const { video, objects, overlay, bodyMask = null } = this.getFrame();
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (video && video.readyState >= 2) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    const strokeScale = overlay.width > 0 ? canvas.width / overlay.width : 1;
    objects.forEach((object) => drawAnalysisObject(ctx, object, canvas.width, canvas.height, strokeScale, bodyMask));
  };

  private teardown() {
    if (this.frameHandle) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = 0;
    }
    this.canvasStream?.getTracks().forEach((track) => track.stop());
    this.micStream?.getTracks().forEach((track) => track.stop());
    this.canvasStream = null;
    this.micStream = null;
    this.recorder = null;
    this.canvas = null;
    this.ctx = null;
    this.chunks = [];
    this.pending = null;
  }
}
