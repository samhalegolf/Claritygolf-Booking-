import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IDENTITY_ZOOM,
  clampZoom,
  panBy,
  sharpenPixels,
  toPicturePoint,
  toWindowRect,
  visibleRect,
  zoomAt,
} from "./pictureZoom";

test("zooming at a spot keeps that spot under the cursor", () => {
  const anchor = { x: 0.75, y: 0.25 };
  const zoomed = zoomAt(IDENTITY_ZOOM, 2, anchor);
  assert.equal(zoomed.scale, 2);
  // The picture point under the anchor before and after.
  assert.ok(Math.abs(zoomed.x + anchor.x / 2 - 0.75) < 1e-9);
  assert.ok(Math.abs(zoomed.y + anchor.y / 2 - 0.25) < 1e-9);
});

test("the window never leaves the picture", () => {
  assert.deepEqual(clampZoom({ scale: 2, x: 0.9, y: -1 }), { scale: 2, x: 0.5, y: 0 });
  assert.deepEqual(clampZoom({ scale: 0.2, x: 0.4, y: 0.4 }), { scale: 1, x: 0, y: 0 });
  assert.deepEqual(panBy({ scale: 2, x: 0.25, y: 0.25 }, 5, 5), { scale: 2, x: 0, y: 0 });
});

test("zooming back out to 1 returns the whole frame", () => {
  const zoomed = zoomAt(IDENTITY_ZOOM, 4, { x: 1, y: 1 });
  assert.deepEqual(visibleRect(zoomAt(zoomed, 1)), { x: 0, y: 0, width: 1, height: 1 });
});

test("a press maps back to the unzoomed picture", () => {
  const zoom = { scale: 2, x: 0.5, y: 0.25 };
  const size = { width: 400, height: 800 };
  assert.deepEqual(toPicturePoint(zoom, { x: 0, y: 0 }, size), { x: 200, y: 200 });
  assert.deepEqual(toPicturePoint(zoom, { x: 400, y: 800 }, size), { x: 400, y: 600 });
});

test("the visible part of the picture fills the window", () => {
  const zoom = { scale: 4, x: 0.5, y: 0.25 };
  assert.deepEqual(toWindowRect(zoom, visibleRect(zoom)), { x: 0, y: 0, width: 1, height: 1 });
});

test("sharpening leaves flat colour alone and pushes an edge apart", () => {
  const width = 4;
  const height = 3;
  const flat = { data: new Uint8ClampedArray(width * height * 4).fill(120), width, height };
  sharpenPixels(flat);
  assert.ok(flat.data.every((value) => value === 120));

  const edge = { data: new Uint8ClampedArray(width * height * 4), width, height };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      edge.data.fill(x < 2 ? 100 : 160, (y * width + x) * 4, (y * width + x) * 4 + 4);
    }
  }
  sharpenPixels(edge);
  const middleRow = width * 4;
  assert.ok(edge.data[middleRow + 4] < 100, "dark side of the edge gets darker");
  assert.ok(edge.data[middleRow + 8] > 160, "light side of the edge gets lighter");
  assert.equal(edge.data[middleRow + 4 + 3], 100, "alpha is untouched");
});
