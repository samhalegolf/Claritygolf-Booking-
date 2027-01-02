import type { PoseFrame, PosePoint } from "./poseSwingDetector";

interface LandmarkLike {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

interface MaskLike {
  width: number;
  height: number;
  getAsFloat32Array(): Float32Array;
  close(): void;
}

interface PoseResultLike {
  landmarks?: LandmarkLike[][];
  segmentationMasks?: MaskLike[];
}

interface PoseLandmarkerLike {
  detectForVideo(source: HTMLVideoElement | HTMLCanvasElement, timestampMs: number): PoseResultLike;
  close?: () => void;
}

interface PoseLandmarkerFactoryLike {
  createFromOptions(
    fileset: unknown,
    options: Record<string, unknown>
  ): Promise<PoseLandmarkerLike>;
}

interface FilesetResolverLike {
  forVisionTasks(wasmRoot: string): Promise<unknown>;
}

interface MediaPipeVisionModule {
  FilesetResolver: FilesetResolverLike;
  PoseLandmarker: PoseLandmarkerFactoryLike;
}

export interface PoseProviderOptions {
  wasmRoot?: string;
  modelAssetPath?: string;
  minPoseDetectionConfidence?: number;
  minPosePresenceConfidence?: number;
  minTrackingConfidence?: number;
  /** Also work out which pixels are the player. Costs a little per frame, so off unless asked for. */
  bodyMask?: boolean;
}

/** Which pixels are the player: one value per pixel, 0 (not) to 1 (certainly). */
export interface BodyMask {
  width: number;
  height: number;
  data: Float32Array;
}

// The same self-hosted WASM the motion lab loads (motion-lab/vite.plugins.ts
// serves it at this route in dev and emits it on build), and the package the
// lab pins -- not jsDelivr's @latest, which could change under a live clip.
const DEFAULT_WASM_ROOT = "/mediapipe-wasm";
const DEFAULT_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task";

export class MediaPipePoseProvider {
  private landmarker: PoseLandmarkerLike | null = null;

  constructor(private readonly options: PoseProviderOptions = {}) {}

  async initialise() {
    if (this.landmarker) return;

    const module = (await import("@mediapipe/tasks-vision")) as unknown as MediaPipeVisionModule;
    const fileset = await module.FilesetResolver.forVisionTasks(
      this.options.wasmRoot || DEFAULT_WASM_ROOT
    );

    this.landmarker = await module.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: this.options.modelAssetPath || DEFAULT_MODEL,
      },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: this.options.minPoseDetectionConfidence ?? 0.55,
      minPosePresenceConfidence: this.options.minPosePresenceConfidence ?? 0.55,
      minTrackingConfidence: this.options.minTrackingConfidence ?? 0.55,
      outputSegmentationMasks: Boolean(this.options.bodyMask),
    });
  }

  detect(video: HTMLVideoElement, timestampMs = performance.now()): PoseFrame | null {
    if (!this.landmarker || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;
    const result = this.landmarker.detectForVideo(video, timestampMs);
    const landmarks = result.landmarks?.[0];
    if (!landmarks?.length) return null;

    return {
      timestampMs,
      landmarks: landmarks.map((point): PosePoint => ({
        x: point.x,
        y: point.y,
        z: point.z,
        visibility: point.visibility,
      })),
    };
  }

  /** The player's outline in this picture, or null when nobody is found. */
  detectBodyMask(source: HTMLCanvasElement, timestampMs: number): BodyMask | null {
    if (!this.landmarker) return null;
    const masks = this.landmarker.detectForVideo(source, timestampMs).segmentationMasks ?? [];
    try {
      const mask = masks[0];
      if (!mask) return null;
      // Copied out: the mask's own memory is handed back below.
      return { width: mask.width, height: mask.height, data: mask.getAsFloat32Array().slice() };
    } finally {
      masks.forEach((mask) => mask.close());
    }
  }

  close() {
    this.landmarker?.close?.();
    this.landmarker = null;
  }
}
