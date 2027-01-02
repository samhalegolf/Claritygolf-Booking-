import type { DrawingArc } from "../models/Drawing";

/**
 * The geometry of a swing arc.
 *
 * The hoop is a true circle in space, drawn flat onto the picture the way a
 * long lens down the line would see it. Its centre is the sternum pin and it
 * always passes through the ball pin, so however it is tilted it stays
 * anchored to the two things the coach pointed at. Depth runs away from the
 * camera, which down the line is toward the target.
 */

export const MAX_ARC_TURN = (80 * Math.PI) / 180;
export const MAX_ARC_TILT = (60 * Math.PI) / 180;
export const MAX_ARC_SLIDE = 1;
export const DEFAULT_ARC_TURN = (32 * Math.PI) / 180;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const clampArcShape = (shape: { turn: number; tilt: number; slide: number }) => ({
  turn: clamp(Number.isFinite(shape.turn) ? shape.turn : DEFAULT_ARC_TURN, -MAX_ARC_TURN, MAX_ARC_TURN),
  tilt: clamp(Number.isFinite(shape.tilt) ? shape.tilt : 0, -MAX_ARC_TILT, MAX_ARC_TILT),
  slide: clamp(Number.isFinite(shape.slide) ? shape.slide : 0, -MAX_ARC_SLIDE, MAX_ARC_SLIDE),
});

interface ArcFrame {
  cx: number;
  cy: number;
  /** Sternum to ball, in pixels. */
  reach: number;
  /** Unit vector from the sternum to the ball, and the one square to it. */
  ux: number;
  uy: number;
  px: number;
  py: number;
  turn: number;
  tilt: number;
  slide: number;
}

const frameOf = (arc: DrawingArc, width: number, height: number): ArcFrame => {
  const cx = arc.cx * width;
  const cy = arc.cy * height;
  const dx = arc.bx * width - cx;
  const dy = arc.by * height - cy;
  const reach = Math.hypot(dx, dy);
  const ux = reach > 0 ? dx / reach : 0;
  const uy = reach > 0 ? dy / reach : 1;
  return { cx, cy, reach, ux, uy, px: -uy, py: ux, ...clampArcShape(arc) };
};

export interface ArcPoint {
  x: number;
  y: number;
  /** Depth relative to the player, in sternum-to-ball lengths. Positive is behind them. */
  depth: number;
}

const pointAt = (frame: ArcFrame, angle: number): ArcPoint => {
  const cosT = Math.cos(angle);
  const sinT = Math.sin(angle);
  const cosTilt = Math.cos(frame.tilt);
  const sinTilt = Math.sin(frame.tilt);
  const cosTurn = Math.cos(frame.turn);
  const sinTurn = Math.sin(frame.turn);
  // Tilting tips the ball side of the hoop into the picture, which would pull
  // it short of the ball; the radius grows to keep it on the pin.
  const radius = frame.reach / cosTilt;
  const along = radius * (cosT * cosTilt - sinT * cosTurn * sinTilt);
  const across = radius * sinT * sinTurn;
  return {
    x: frame.cx + along * frame.ux + across * frame.px,
    y: frame.cy + along * frame.uy + across * frame.py,
    depth: (cosT * sinTilt + sinT * cosTurn * cosTilt) / cosTilt + frame.slide,
  };
};

/** The hoop as a closed run of points, starting and ending at the ball. */
export const swingArcPoints = (
  arc: DrawingArc,
  width: number,
  height: number,
  segments = 96
): ArcPoint[] => {
  const frame = frameOf(arc, width, height);
  const points: ArcPoint[] = [];
  for (let index = 0; index <= segments; index += 1) {
    points.push(pointAt(frame, (index / segments) * Math.PI * 2));
  }
  return points;
};

/** Where the handle that tilts the hoop sits: the point a quarter turn round from the ball. */
export const swingArcTiltHandle = (arc: DrawingArc, width: number, height: number) =>
  pointAt(frameOf(arc, width, height), Math.PI / 2);

/**
 * The two tilts that put the tilt handle under the cursor.
 *
 * Dragging the handle across the sternum-to-ball line opens the hoop left or
 * right; dragging it along that line tips the hoop toward or away from the
 * target. The two are tangled together in where the handle lands, and this
 * untangles them exactly.
 */
export const swingArcTiltFromHandle = (
  arc: DrawingArc,
  cursor: { x: number; y: number },
  width: number,
  height: number
): { turn: number; tilt: number } => {
  const frame = frameOf(arc, width, height);
  if (frame.reach < 1) return { turn: frame.turn, tilt: frame.tilt };
  const dx = cursor.x - frame.cx;
  const dy = cursor.y - frame.cy;
  const across = (dx * frame.px + dy * frame.py) / frame.reach;
  const back = -(dx * frame.ux + dy * frame.uy) / frame.reach;
  const sum = 1 + across * across + back * back;
  const sinTurnSq = clamp((sum - Math.sqrt(Math.max(0, sum * sum - 4 * across * across))) / 2, 0, 1);
  const tanTiltSq = Math.max(0, across * across + back * back - sinTurnSq);
  const turn = Math.sign(across || 1) * Math.asin(Math.sqrt(sinTurnSq));
  const tilt = Math.sign(back) * Math.atan(Math.sqrt(tanTiltSq));
  // Dead flat to the camera the hoop is a line and its handle sits on the
  // sternum pin, where it could not be picked up again.
  const minTurn = (6 * Math.PI) / 180;
  const opened = Math.abs(turn) < minTurn ? Math.sign(turn || 1) * minTurn : turn;
  return { turn: clamp(opened, -MAX_ARC_TURN, MAX_ARC_TURN), tilt: clamp(tilt, -MAX_ARC_TILT, MAX_ARC_TILT) };
};

/** Distance in pixels from a point to the drawn hoop. */
export const distanceToSwingArc = (
  arc: DrawingArc,
  cursor: { x: number; y: number },
  width: number,
  height: number
) => {
  const points = swingArcPoints(arc, width, height, 48);
  let best = Infinity;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const length = vx * vx + vy * vy;
    const t = length ? clamp(((cursor.x - a.x) * vx + (cursor.y - a.y) * vy) / length, 0, 1) : 0;
    best = Math.min(best, Math.hypot(cursor.x - (a.x + t * vx), cursor.y - (a.y + t * vy)));
  }
  return best;
};

let scratch: HTMLCanvasElement | null = null;

const strokeHalf = (
  ctx: CanvasRenderingContext2D,
  points: ArcPoint[],
  behind: boolean,
  lineWidth: number
) => {
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const depth = (a.depth + b.depth) / 2;
    if (depth > 0 !== behind) continue;
    // Nearer is thicker: a small cue, but it is what makes a flat ellipse
    // read as a hoop standing in the picture.
    ctx.lineWidth = Math.max(1, lineWidth * (1 - 0.3 * clamp(depth, -1, 1)));
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
};

/**
 * Paints a swing arc into a box of the given size.
 *
 * The half of the hoop behind the player is painted first and then rubbed out
 * wherever the body mask says the player is standing; the near half goes over
 * the top untouched. That is the whole trick that puts the player inside the
 * hoop. Without a mask the hoop is simply drawn whole.
 */
export const paintSwingArc = (
  ctx: CanvasRenderingContext2D,
  arc: DrawingArc,
  width: number,
  height: number,
  strokeScale: number,
  bodyMask: CanvasImageSource | null
) => {
  const points = swingArcPoints(arc, width, height);
  const reach = Math.hypot((arc.bx - arc.cx) * width, (arc.by - arc.cy) * height);
  const lineWidth = Math.max(1, arc.strokeWidth * 1.3 * strokeScale);
  ctx.save();
  ctx.globalAlpha = arc.opacity;
  ctx.strokeStyle = arc.color;
  ctx.fillStyle = arc.color;
  ctx.lineCap = "round";

  if (reach > 2) {
    if (bodyMask && typeof document !== "undefined") {
      scratch = scratch ?? document.createElement("canvas");
      const w = Math.max(1, Math.ceil(width));
      const h = Math.max(1, Math.ceil(height));
      if (scratch.width !== w || scratch.height !== h) {
        scratch.width = w;
        scratch.height = h;
      }
      const back = scratch.getContext("2d");
      if (back) {
        back.globalCompositeOperation = "source-over";
        back.clearRect(0, 0, w, h);
        back.strokeStyle = arc.color;
        back.lineCap = "round";
        strokeHalf(back, points, true, lineWidth);
        back.globalCompositeOperation = "destination-out";
        back.imageSmoothingEnabled = true;
        back.drawImage(bodyMask, 0, 0, width, height);
        ctx.drawImage(scratch, 0, 0);
      }
    } else {
      strokeHalf(ctx, points, true, lineWidth);
    }
    strokeHalf(ctx, points, false, lineWidth);
  }

  // The two pins, so the hoop always shows what it was fitted to.
  const pin = Math.max(2, 3.2 * strokeScale);
  ctx.beginPath();
  ctx.arc(arc.cx * width, arc.cy * height, pin, 0, Math.PI * 2);
  ctx.fill();
  if (reach > 2) {
    ctx.beginPath();
    ctx.arc(arc.bx * width, arc.by * height, pin, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
};
