import { MediaPipePoseProvider } from "./mediaPipePoseProvider";

/** The model works on a small picture; an outline does not need more. */
const INPUT_MAX_SIDE = 256;
// Below the first the pixel is background, above the second it is the player,
// and between them the edge fades so the cut-out is not a staircase.
const EDGE_START = 0.35;
const EDGE_END = 0.65;

/**
 * Keeps a cut-out of the player for whatever frame a video is showing.
 *
 * `mask` is a small canvas that is opaque where the player is and clear
 * everywhere else. Stretched over the picture it is the stencil that lets a
 * marking pass behind the player instead of across them.
 */
export class BodyMaskTracker {
  readonly mask: HTMLCanvasElement = document.createElement("canvas");
  /** False until a player has been found on the current frame. */
  hasMask = false;
  private readonly provider = new MediaPipePoseProvider({ bodyMask: true });
  private readonly input: HTMLCanvasElement = document.createElement("canvas");
  private lastStamp = 0;

  initialise() {
    return this.provider.initialise();
  }

  /** Reads the frame the video is on. Returns whether a player was found. */
  update(video: HTMLVideoElement): boolean {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) {
      this.hasMask = false;
      return false;
    }
    return this.updateFromFrame(video, video.videoWidth, video.videoHeight);
  }

  /** Reads one picture of the given size: a video frame, or a frame decoded for export. */
  updateFromFrame(frame: CanvasImageSource, frameWidth: number, frameHeight: number): boolean {
    this.hasMask = false;
    if (!frameWidth || !frameHeight) return false;
    const scale = INPUT_MAX_SIDE / Math.max(frameWidth, frameHeight);
    const width = Math.max(1, Math.round(frameWidth * scale));
    const height = Math.max(1, Math.round(frameHeight * scale));
    if (this.input.width !== width || this.input.height !== height) {
      this.input.width = width;
      this.input.height = height;
    }
    const inputContext = this.input.getContext("2d");
    if (!inputContext) return false;
    inputContext.drawImage(frame, 0, 0, width, height);
    // The model insists on rising timestamps; a scrub backwards is still a later call.
    const stamp = Math.max(performance.now(), this.lastStamp + 1);
    this.lastStamp = stamp;
    const found = this.provider.detectBodyMask(this.input, stamp);
    if (!found) return false;

    if (this.mask.width !== found.width || this.mask.height !== found.height) {
      this.mask.width = found.width;
      this.mask.height = found.height;
    }
    const maskContext = this.mask.getContext("2d");
    if (!maskContext) return false;
    const image = maskContext.createImageData(found.width, found.height);
    for (let index = 0; index < found.data.length; index += 1) {
      const edge = (found.data[index] - EDGE_START) / (EDGE_END - EDGE_START);
      image.data[index * 4 + 3] = edge <= 0 ? 0 : edge >= 1 ? 255 : Math.round(edge * 255);
    }
    maskContext.putImageData(image, 0, 0);
    this.hasMask = true;
    return true;
  }

  close() {
    this.provider.close();
    this.hasMask = false;
  }
}
