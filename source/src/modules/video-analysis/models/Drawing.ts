import { t } from "../../../lib/i18n";

export type DrawingTool = "select" | "line" | "angle" | "circle" | "pen" | "arc";

/** The colours a marking can be drawn in, named as the reader sees them. The first is the default. */
export const DRAWING_COLORS: { value: string; label: string }[] = [
  { value: "#9be8ba", label: t("Mint") },
  { value: "#ffffff", label: t("White") },
  { value: "#ffd166", label: t("Yellow") },
  { value: "#ff6b6b", label: t("Red") },
  { value: "#5ec8ff", label: t("Blue") },
];

export const DEFAULT_DRAWING_COLOR = DRAWING_COLORS[0].value;

export type DrawingHandle =
  | "move"
  | "start"
  | "end"
  | "center"
  | "radius"
  | "radiusX"
  | "radiusY"
  | "path"
  | "tilt";
// Keep legacy "radius" for backward compatibility with older serialized objects.

export interface DrawingPoint {
  x: number;
  y: number;
}

export interface DrawingObjectBase {
  id: string;
  type: "line" | "angle" | "circle" | "pen" | "arc";
  color: string;
  strokeWidth: number;
  opacity: number;
  layer: number;
  createdAt: string;
  updatedAt: string;
}

export interface DrawingLine extends DrawingObjectBase {
  type: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DrawingAngle extends DrawingObjectBase {
  type: "angle";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
}

export interface DrawingCircle extends DrawingObjectBase {
  type: "circle";
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export interface DrawingPen extends DrawingObjectBase {
  type: "pen";
  points: DrawingPoint[];
}

/**
 * A swing arc: a hoop standing in the picture around the player, seen from
 * down the line. It is pinned at the sternum (its centre) and at the ball
 * (a point on it); the rest is how the hoop sits in depth.
 */
export interface DrawingArc extends DrawingObjectBase {
  type: "arc";
  /** Sternum pin. */
  cx: number;
  cy: number;
  /** Ball pin. */
  bx: number;
  by: number;
  /** Tilt left to right, in radians: how far the hoop is turned open to the camera. */
  turn: number;
  /** Tilt toward or away from the target, in radians. */
  tilt: number;
  /** Slid toward (+) or away from (-) the target, as a share of the sternum-to-ball distance. */
  slide: number;
}

export type DrawingObject = DrawingLine | DrawingAngle | DrawingCircle | DrawingPen | DrawingArc;
