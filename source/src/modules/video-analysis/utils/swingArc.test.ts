import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DrawingArc } from "../models/Drawing";
import {
  distanceToSwingArc,
  swingArcPoints,
  swingArcTiltFromHandle,
  swingArcTiltHandle,
} from "./swingArc";

const arc = (patch: Partial<DrawingArc> = {}): DrawingArc => ({
  id: "arc-1",
  type: "arc",
  cx: 0.4,
  cy: 0.35,
  bx: 0.6,
  by: 0.8,
  turn: 0.5,
  tilt: 0,
  slide: 0,
  color: "#fff",
  strokeWidth: 2.4,
  opacity: 1,
  layer: 1,
  createdAt: "",
  updatedAt: "",
  ...patch,
});

const W = 900;
const H = 1600;

describe("swing arc", () => {
  it("always passes through the ball pin, however it is tilted", () => {
    for (const tilt of [-0.8, 0, 0.6]) {
      for (const turn of [-1.1, 0.3, 1.2]) {
        const [ball] = swingArcPoints(arc({ tilt, turn }), W, H);
        assert.ok(Math.abs(ball.x - 0.6 * W) < 1e-6);
        assert.ok(Math.abs(ball.y - 0.8 * H) < 1e-6);
      }
    }
  });

  it("puts half the hoop behind the player and half in front", () => {
    const points = swingArcPoints(arc(), W, H, 96).slice(0, 96);
    const behind = points.filter((point) => point.depth > 0).length;
    assert.ok(behind > 40 && behind < 56);
  });

  it("slides toward the target to put more of the hoop behind the player", () => {
    const behind = (slide: number) =>
      swingArcPoints(arc({ slide }), W, H).filter((point) => point.depth > 0).length;
    assert.ok(behind(0.6) > behind(0));
    assert.ok(behind(-0.6) < behind(0));
  });

  it("reads both tilts back from where the tilt handle sits", () => {
    for (const shape of [
      { turn: 0.6, tilt: 0.4 },
      { turn: -0.9, tilt: -0.3 },
      { turn: 0.3, tilt: 0 },
    ]) {
      const subject = arc(shape);
      const handle = swingArcTiltHandle(subject, W, H);
      const solved = swingArcTiltFromHandle(arc(), handle, W, H);
      assert.ok(Math.abs(solved.turn - shape.turn) < 1e-6);
      assert.ok(Math.abs(solved.tilt - shape.tilt) < 1e-6);
    }
  });

  it("is picked up on its line and not inside it", () => {
    const subject = arc({ turn: 1 });
    const onLine = swingArcPoints(subject, W, H)[20];
    assert.ok(distanceToSwingArc(subject, onLine, W, H) < 1);
    assert.ok(distanceToSwingArc(subject, { x: 0.4 * W + 40, y: 0.35 * H }, W, H) > 20);
  });
});
