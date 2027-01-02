// Zooming into the picture.
//
// A zoom is a window onto the clip: how much bigger it is drawn (`scale`) and
// where the window's top-left corner sits on the picture (`x`, `y`, as
// fractions of the whole frame). Keeping it in fractions means it survives the
// panel being resized, and everything that is stored against the picture --
// drawings, the capture box, a focus crop -- stays in the picture's own
// coordinates whatever the zoom is.

export type PictureZoom = { scale: number; x: number; y: number };
export type UnitRect = { x: number; y: number; width: number; height: number };

export const MIN_PICTURE_ZOOM = 1;
export const MAX_PICTURE_ZOOM = 5;
export const IDENTITY_ZOOM: PictureZoom = { scale: 1, x: 0, y: 0 };

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** A zoom that never shows anything beyond the edge of the picture. */
export function clampZoom(zoom: PictureZoom): PictureZoom {
  const scale = clamp(Number.isFinite(zoom.scale) ? zoom.scale : 1, MIN_PICTURE_ZOOM, MAX_PICTURE_ZOOM);
  const room = 1 - 1 / scale;
  return { scale, x: clamp(zoom.x, 0, room), y: clamp(zoom.y, 0, room) };
}

export const isZoomed = (zoom: PictureZoom) => zoom.scale > 1.001;

/**
 * Change the scale while holding one spot still.
 *
 * `anchor` is where that spot is in the window, 0..1 each way: the cursor for
 * a click or the wheel, the middle for the slider.
 */
export function zoomAt(zoom: PictureZoom, nextScale: number, anchor = { x: 0.5, y: 0.5 }): PictureZoom {
  const scale = clamp(nextScale, MIN_PICTURE_ZOOM, MAX_PICTURE_ZOOM);
  const pictureX = zoom.x + anchor.x / zoom.scale;
  const pictureY = zoom.y + anchor.y / zoom.scale;
  return clampZoom({ scale, x: pictureX - anchor.x / scale, y: pictureY - anchor.y / scale });
}

/** Drag the picture by a fraction of the window. */
export function panBy(zoom: PictureZoom, deltaX: number, deltaY: number): PictureZoom {
  return clampZoom({ scale: zoom.scale, x: zoom.x - deltaX / zoom.scale, y: zoom.y - deltaY / zoom.scale });
}

/** The part of the picture the window is showing. */
export function visibleRect(zoom: PictureZoom): UnitRect {
  return { x: zoom.x, y: zoom.y, width: 1 / zoom.scale, height: 1 / zoom.scale };
}

/** A press in the window, in pixels, as the same spot on the unzoomed picture. */
export function toPicturePoint(
  zoom: PictureZoom,
  point: { x: number; y: number },
  size: { width: number; height: number }
) {
  return {
    x: point.x / zoom.scale + zoom.x * size.width,
    y: point.y / zoom.scale + zoom.y * size.height,
  };
}

/** A rectangle on the picture, as where it appears in the window. */
export function toWindowRect(zoom: PictureZoom, rect: UnitRect): UnitRect {
  return {
    x: (rect.x - zoom.x) * zoom.scale,
    y: (rect.y - zoom.y) * zoom.scale,
    width: rect.width * zoom.scale,
    height: rect.height * zoom.scale,
  };
}

type Pixels = { data: Uint8ClampedArray; width: number; height: number };

/**
 * Crisp up edges in place (an unsharp mask against the four neighbours).
 *
 * It cannot add detail the camera never recorded. What it does is undo some of
 * the softness a magnified frame picks up, so a club shaft or a wrist line
 * reads a little cleaner.
 */
export function sharpenPixels(pixels: Pixels, amount = 0.7) {
  const { data, width, height } = pixels;
  if (width < 3 || height < 3 || amount <= 0) return;
  const source = new Uint8ClampedArray(data);
  const row = width * 4;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * row + x * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const at = index + channel;
        const around = (source[at - 4] + source[at + 4] + source[at - row] + source[at + row]) / 4;
        data[at] = source[at] + (source[at] - around) * amount;
      }
    }
  }
}
