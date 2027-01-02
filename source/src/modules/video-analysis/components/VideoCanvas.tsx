import React, { useCallback, useEffect, useRef, useState } from "react";
import { DrawingAngle, DrawingArc, DrawingObject } from "../models/Drawing";
import { SwingArcLayer } from "./SwingArcLayer";
import { swingArcTiltHandle } from "../utils/swingArc";
import { Dimensions, DrawingEngine } from "../engines/DrawingEngine";
import { DrawingPoint } from "../models/Drawing";
import { t } from "../../../lib/i18n";
import { getVideoVisualPreset, type VideoVisualPresetId } from "../utils/videoVisualPreset";
import {
  IDENTITY_ZOOM,
  isZoomed,
  panBy,
  sharpenPixels,
  toPicturePoint,
  zoomAt,
  type PictureZoom,
} from "../utils/pictureZoom";

export interface VideoCanvasProps {
  sourceUrl: string | null;
  /** When set, the canvas becomes the recorder preview without changing its layout. */
  liveStream?: MediaStream | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onLoadMetadata: () => void;
  objects: DrawingObject[];
  draftObject: DrawingObject | null;
  /** The one object drawn with its handles: what a press would pick up. */
  activeObjectId: string | null;
  /** Draws the grab cursor while the select tool is over something movable. */
  hoverGrabbable?: boolean;
  /** Draws the crosshair: a press here starts a shape, whatever is under it. */
  drawingToolActive?: boolean;
  /**
   * The free capture box, in the same normalized space as the drawings.
   *
   * It is drawn in here rather than beside the canvas because `.video-frame`
   * shrink-wraps the picture while the shell around it does not -- a
   * percentage rect measured against the shell sits off the video by however
   * much the clip is narrower than the panel.
   */
  captureBox?: { x: number; y: number; width: number; height: number } | null;
  draggedObjectId?: string | null;
  onTrashDrop?: (objectId: string) => boolean;
  onPointerDown: (point: DrawingPoint, meta: { pointerType: string }) => void;
  onPointerMove: (point: DrawingPoint) => void;
  onPointerUp: (point: DrawingPoint) => void;
  /** Pointer moving with nothing pressed; null once it leaves the picture. */
  onPointerHover?: (point: DrawingPoint | null) => void;
  overlayDimensions: Dimensions;
  onDimensionsChange: (dimensions: Dimensions) => void;
  onTogglePlay?: () => void;
  /** Drawn under the markings, inside the box that hugs the picture. */
  underlay?: React.ReactNode;
  /** Non-destructive viewing enhancement. Never changes the source media. */
  visualPreset?: VideoVisualPresetId;
  /** The window onto the picture. Everything handed back out of here -- every
   *  press, every hover -- is already in the unzoomed picture's coordinates. */
  zoom?: PictureZoom;
  /** The zoom tool is in hand: a click zooms in, a drag moves the picture, the
   *  wheel zooms at the cursor. Nothing is drawn while it is. */
  zoomToolActive?: boolean;
  onZoomChange?: (zoom: PictureZoom) => void;
  /** Kept pointing at the current cut-out of the player while a swing arc is up. */
  bodyMaskRef?: React.MutableRefObject<HTMLCanvasElement | null>;
}

/** A press has to travel this far before it is a drag rather than a click. */
const ZOOM_PAN_SLOP = 4;
const ZOOM_CLICK_STEP = 1.5;
/** The sharpened still is capped here so settling on a frame stays instant. */
const SHARP_MAX_PIXELS = 3_000_000;

const toPath = (points: DrawingPoint[], width: number, height: number) => {
  if (!points.length) return "";
  const [first, ...rest] = points;
  return `M ${first.x * width} ${first.y * height} ${rest
    .map((point) => `L ${point.x * width} ${point.y * height}`)
    .join(" ")}`;
};

const toScreen = (point: DrawingPoint, dimensions: Dimensions) => ({
  x: point.x * dimensions.width,
  y: point.y * dimensions.height,
});

const HANDLE_VISUAL_RADIUS = 5.4;
const SELECT_OUTLINE = 3;
const ANGLE_ARC_RADIUS = 20;
const ANGLE_LABEL_OFFSET = 34;
const TRASH_ZONE_SIZE = 64;
const TRASH_ZONE_MARGIN = 14;
const TRASH_HIT_PADDING = 20;

// A flick only counts if it is fast, travels a real distance, and is actually
// aimed at the bin. All three together keep an ordinary quick drag from
// deleting something the coach meant to keep.
const FLICK_SAMPLE_WINDOW_MS = 130;
const FLICK_MIN_SPEED_PX_PER_MS = 1.1;
const FLICK_MIN_TRAVEL_PX = 44;
// Dot product of the flick direction against the direction to the bin.
// 0.72 is roughly a 44 degree cone.
const FLICK_MIN_AIM = 0.72;

type PointerSample = { x: number; y: number; t: number };

const HandlePoint = ({
  point,
  color,
}: {
  point: { x: number; y: number };
  color: string;
}) => (
  <circle
    cx={point.x}
    cy={point.y}
    r={HANDLE_VISUAL_RADIUS}
    fill="white"
    stroke={color}
    strokeWidth={1.2}
    className="drawing-handle"
  />
);

/**
 * The number an angle is for: a small arc in the corner and the degrees just
 * beyond it, on the bisector so the label sits inside the angle rather than
 * on either arm. Nothing is drawn until both arms point somewhere.
 */
const AngleReadout = ({
  angle,
  dimensions,
}: {
  angle: DrawingAngle;
  dimensions: Dimensions;
}) => {
  const degrees = DrawingEngine.angleDegrees(angle, dimensions);
  if (degrees === null) return null;
  const vertex = toScreen({ x: angle.x1, y: angle.y1 }, dimensions);
  const a = toScreen({ x: angle.x2, y: angle.y2 }, dimensions);
  const b = toScreen({ x: angle.x3, y: angle.y3 }, dimensions);
  const la = Math.hypot(a.x - vertex.x, a.y - vertex.y);
  const lb = Math.hypot(b.x - vertex.x, b.y - vertex.y);
  const ua = { x: (a.x - vertex.x) / la, y: (a.y - vertex.y) / la };
  const ub = { x: (b.x - vertex.x) / lb, y: (b.y - vertex.y) / lb };
  // Bisector of the two unit vectors. Arms pointing opposite ways have none,
  // so fall back to the normal of the first arm.
  let bx = ua.x + ub.x;
  let by = ua.y + ub.y;
  const bl = Math.hypot(bx, by);
  if (bl < 0.01) {
    bx = -ua.y;
    by = ua.x;
  } else {
    bx /= bl;
    by /= bl;
  }
  // Short way round from arm A to arm B. SVG's y runs down, so a positive
  // cross product is a clockwise sweep.
  const sweep = ua.x * ub.y - ua.y * ub.x > 0 ? 1 : 0;
  const arc = `M ${vertex.x + ua.x * ANGLE_ARC_RADIUS} ${vertex.y + ua.y * ANGLE_ARC_RADIUS} A ${ANGLE_ARC_RADIUS} ${ANGLE_ARC_RADIUS} 0 0 ${sweep} ${vertex.x + ub.x * ANGLE_ARC_RADIUS} ${vertex.y + ub.y * ANGLE_ARC_RADIUS}`;
  const label = { x: vertex.x + bx * ANGLE_LABEL_OFFSET, y: vertex.y + by * ANGLE_LABEL_OFFSET };
  return (
    <>
      <path d={arc} fill="none" stroke={angle.color} strokeWidth={1.2} opacity={angle.opacity} />
      <text
        x={label.x}
        y={label.y}
        className="drawing-angle-readout"
        fill={angle.color}
        textAnchor="middle"
        dominantBaseline="middle"
      >
        {`${Math.round(degrees)}°`}
      </text>
    </>
  );
};

export function VideoCanvas({
  sourceUrl,
  liveStream = null,
  videoRef,
  onLoadMetadata,
  objects,
  draftObject,
  activeObjectId,
  hoverGrabbable = false,
  drawingToolActive = false,
  captureBox = null,
  draggedObjectId,
  onTrashDrop,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerHover,
  overlayDimensions,
  onDimensionsChange,
  onTogglePlay,
  underlay,
  visualPreset = "original",
  zoom = IDENTITY_ZOOM,
  zoomToolActive = false,
  onZoomChange,
  bodyMaskRef,
}: VideoCanvasProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const sharpRef = useRef<HTMLCanvasElement>(null);
  const [sharpReady, setSharpReady] = useState(false);
  const zoomed = isZoomed(zoom);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const panRef = useRef<{ x: number; y: number; zoom: PictureZoom; moved: boolean } | null>(null);
  const canZoomByHand = zoomToolActive && Boolean(onZoomChange);
  const dimensionsRef = useRef(overlayDimensions);
  dimensionsRef.current = overlayDimensions;
  const pointerSamplesRef = useRef<PointerSample[]>([]);
  // Whether this surface is currently under a press. Read rather than
  // `event.buttons`, which is not something every touch stack reports the same
  // way -- and a move mistaken for a hover is a stroke that never happens.
  const isPressedRef = useRef(false);
  const [isTrashHovered, setIsTrashHovered] = useState(false);
  const isTrashDropEnabled = !!draggedObjectId;

  const trashTarget = {
    size: TRASH_ZONE_SIZE,
    x: TRASH_ZONE_MARGIN,
    y: Math.max(TRASH_ZONE_MARGIN, overlayDimensions.height - TRASH_ZONE_SIZE - TRASH_ZONE_MARGIN),
  };
  const trashCenter = {
    x: trashTarget.x + trashTarget.size / 2,
    y: trashTarget.y + trashTarget.size / 2,
  };

  const isPointOverTrash = (point: { x: number; y: number }) => {
    const hitRadius = TRASH_ZONE_SIZE / 2 + TRASH_HIT_PADDING;
    return Math.hypot(point.x - trashCenter.x, point.y - trashCenter.y) <= hitRadius;
  };

  const trackPointerSample = (point: { x: number; y: number }) => {
    const samples = pointerSamplesRef.current;
    const now = Date.now();
    samples.push({ x: point.x, y: point.y, t: now });
    while (samples.length > 2 && now - samples[0].t > FLICK_SAMPLE_WINDOW_MS) {
      samples.shift();
    }
  };

  const isFlickTowardTrash = () => {
    const samples = pointerSamplesRef.current;
    if (samples.length < 2) return false;
    const last = samples[samples.length - 1];
    const first = samples.find((sample) => last.t - sample.t <= FLICK_SAMPLE_WINDOW_MS) ?? samples[0];
    const elapsed = last.t - first.t;
    if (elapsed <= 0) return false;
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    const travel = Math.hypot(dx, dy);
    if (travel < FLICK_MIN_TRAVEL_PX) return false;
    if (travel / elapsed < FLICK_MIN_SPEED_PX_PER_MS) return false;
    const toTrashX = trashCenter.x - last.x;
    const toTrashY = trashCenter.y - last.y;
    const toTrashLength = Math.hypot(toTrashX, toTrashY);
    if (toTrashLength < 1) return true;
    const aim = (dx * toTrashX + dy * toTrashY) / (travel * toTrashLength);
    return aim >= FLICK_MIN_AIM;
  };

  const measure = useCallback(() => {
    const element = overlayRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const next = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    if (next.width === dimensionsRef.current.width && next.height === dimensionsRef.current.height) return;
    dimensionsRef.current = next;
    onDimensionsChange(next);
  }, [onDimensionsChange]);

  useEffect(() => {
    measure();
    const element = overlayRef.current;
    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    if (resizeObserver && element) {
      resizeObserver.observe(element);
    }
    window.addEventListener("resize", measure);
    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      window.removeEventListener("resize", measure);
    };
  }, [measure, onDimensionsChange]);

  /**
   * Bind the live camera to the element, and -- just as importantly -- unbind
   * it again.
   *
   * `srcObject` outranks `src`: an element still holding a MediaStream ignores
   * whatever `src` is set afterwards. When a recording finishes this same
   * element stops being the camera preview and becomes the player for the file
   * just captured, so leaving the dead stream attached leaves a black 2x2
   * frame that never loads the clip -- and the `play()` racing it rejects with
   * AbortError.
   *
   * The element is captured in a local rather than read back through the ref,
   * because the ref this component is handed changes at exactly that moment.
   */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!liveStream) {
      if (video.srcObject) {
        video.srcObject = null;
        video.load();
      }
      return;
    }

    video.srcObject = liveStream;
    void video.play().catch(() => {
      // Browsers may wait for a user gesture; the video element remains ready.
    });
    return () => {
      if (video.srcObject === liveStream) {
        video.srcObject = null;
        video.load();
      }
    };
  }, [liveStream, videoRef]);

  // While an existing object is dragged, draftObject is the edited copy and
  // carries the same id. Render only the copy, otherwise the original draws
  // underneath it and React sees two nodes sharing a key.
  const allObjects = draftObject
    ? [...objects.filter((entry) => entry.id !== draftObject.id), draftObject]
    : objects;
  const arcs = allObjects.filter((entry): entry is DrawingArc => entry.type === "arc");

  // Where the wheel zooms. React's own wheel handler is passive, so it could
  // not stop the page scrolling underneath.
  useEffect(() => {
    const element = overlayRef.current;
    if (!element || !canZoomByHand) return;
    const onWheel = (event: WheelEvent) => {
      const change = onZoomChangeRef.current;
      if (!change) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const current = zoomRef.current;
      change(
        zoomAt(current, current.scale * Math.exp(-event.deltaY * 0.0025), {
          x: (event.clientX - rect.left) / Math.max(1, rect.width),
          y: (event.clientY - rect.top) / Math.max(1, rect.height),
        })
      );
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [canZoomByHand]);

  /**
   * A sharpened still of the part being looked at.
   *
   * Zooming with a transform already shows the clip's real pixels, which is
   * most of the gain. This adds the rest: once the picture has stopped on a
   * frame, that part of it is redrawn from the source and its edges crisped.
   * While the video is playing or being scrubbed it steps aside, so moving
   * through the swing is never held up by it.
   */
  useEffect(() => {
    const video = videoRef.current;
    const canvas = sharpRef.current;
    setSharpReady(false);
    if (!video || !canvas || liveStream || !zoomed) return;
    let timer = 0;
    const render = () => {
      const frame = overlayRef.current;
      if (!frame || !video.paused || video.seeking || video.readyState < 2 || !video.videoWidth) return;
      const current = zoomRef.current;
      const cropWidth = video.videoWidth / current.scale;
      const cropHeight = video.videoHeight / current.scale;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      // Never more pixels than the source has for this crop: sharpening works
      // on what was recorded, and the browser scales the result up.
      let width = Math.min(cropWidth, frame.clientWidth * ratio);
      let height = (width * cropHeight) / cropWidth;
      const oversize = Math.sqrt((width * height) / SHARP_MAX_PIXELS);
      if (oversize > 1) {
        width /= oversize;
        height /= oversize;
      }
      canvas.width = Math.max(1, Math.round(width));
      canvas.height = Math.max(1, Math.round(height));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      try {
        context.imageSmoothingQuality = "high";
        context.drawImage(
          video,
          current.x * video.videoWidth,
          current.y * video.videoHeight,
          cropWidth,
          cropHeight,
          0,
          0,
          canvas.width,
          canvas.height
        );
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        sharpenPixels(pixels);
        context.putImageData(pixels, 0, 0);
        setSharpReady(true);
      } catch {
        // A clip the browser will not let us read stays on the plain video.
        setSharpReady(false);
      }
    };
    const hide = () => {
      window.clearTimeout(timer);
      setSharpReady(false);
    };
    const settle = () => {
      hide();
      timer = window.setTimeout(render, 140);
    };
    settle();
    video.addEventListener("seeking", hide);
    video.addEventListener("play", hide);
    video.addEventListener("seeked", settle);
    video.addEventListener("pause", settle);
    video.addEventListener("loadeddata", settle);
    return () => {
      window.clearTimeout(timer);
      video.removeEventListener("seeking", hide);
      video.removeEventListener("play", hide);
      video.removeEventListener("seeked", settle);
      video.removeEventListener("pause", settle);
      video.removeEventListener("loadeddata", settle);
    };
  }, [
    liveStream,
    videoRef,
    sourceUrl,
    zoomed,
    zoom.scale,
    zoom.x,
    zoom.y,
    overlayDimensions.width,
    overlayDimensions.height,
  ]);

  /** Where the pointer is in the frame, and the same spot on the picture. */
  const readPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const raw = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const size = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    return { raw, size, point: zoomed ? toPicturePoint(zoom, raw, size) : raw };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const { raw, point } = readPointer(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (canZoomByHand) {
      panRef.current = { x: raw.x, y: raw.y, zoom, moved: false };
      event.preventDefault();
      return;
    }
    isPressedRef.current = true;
    pointerSamplesRef.current = [];
    trackPointerSample(raw);
    onPointerDown(point, { pointerType: event.pointerType });
    event.preventDefault();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const { raw, size, point } = readPointer(event);
    const pan = panRef.current;
    if (pan) {
      const deltaX = raw.x - pan.x;
      const deltaY = raw.y - pan.y;
      if (!pan.moved && Math.hypot(deltaX, deltaY) < ZOOM_PAN_SLOP) return;
      pan.moved = true;
      onZoomChange?.(panBy(pan.zoom, deltaX / size.width, deltaY / size.height));
      event.preventDefault();
      return;
    }
    // Nothing pressed: this is a cursor crossing the picture, and the only
    // thing that cares is whether it is over something it could pick up.
    if (!isPressedRef.current) {
      onPointerHover?.(canZoomByHand ? null : point);
      return;
    }
    trackPointerSample(raw);
    onPointerMove(point);
    if (isTrashDropEnabled) {
      const isOverTrash = isPointOverTrash(raw);
      setIsTrashHovered(isOverTrash);
    } else if (isTrashHovered) {
      setIsTrashHovered(false);
    }
    event.preventDefault();
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const { raw, size, point } = readPointer(event);
    const pan = panRef.current;
    if (pan) {
      panRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      // A press that never became a drag is a click: in one step, or back out
      // one with Shift or Alt held.
      if (!pan.moved) {
        const out = event.shiftKey || event.altKey;
        onZoomChange?.(
          zoomAt(zoom, out ? zoom.scale / ZOOM_CLICK_STEP : zoom.scale * ZOOM_CLICK_STEP, {
            x: raw.x / size.width,
            y: raw.y / size.height,
          })
        );
      }
      event.preventDefault();
      return;
    }
    trackPointerSample(raw);
    isPressedRef.current = false;
    const wantsTrash = isPointOverTrash(raw) || isFlickTowardTrash();
    if (isTrashDropEnabled && draggedObjectId && onTrashDrop && wantsTrash) {
      const wasDeleted = onTrashDrop(draggedObjectId);
      if (wasDeleted) {
        setIsTrashHovered(false);
        pointerSamplesRef.current = [];
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        event.preventDefault();
        return;
      }
    }
    onPointerUp(point);
    pointerSamplesRef.current = [];
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (isTrashHovered) {
      setIsTrashHovered(false);
    }
    event.preventDefault();
  };

  return (
    <div
      className={`video-frame${hoverGrabbable ? " is-grabbable" : ""}${
        drawingToolActive ? " is-drawing" : ""
      }${canZoomByHand ? " is-zoom-tool" : ""}`}
      ref={overlayRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        panRef.current = null;
      }}
      onPointerLeave={() => onPointerHover?.(null)}
      onDoubleClick={onTogglePlay}
    >
      {/* Video and markings are zoomed as one, so a line drawn on the shaft
          stays on the shaft. The frame around them is the window and clips. */}
      <div
        className="video-zoom-layer"
        style={
          zoomed
            ? {
                transform: `translate(${-zoom.x * zoom.scale * 100}%, ${-zoom.y * zoom.scale * 100}%) scale(${zoom.scale})`,
              }
            : undefined
        }
      >
      <video
        ref={videoRef}
        src={liveStream ? undefined : sourceUrl ?? undefined}
        controls={false}
        autoPlay={Boolean(liveStream)}
        muted={Boolean(liveStream)}
        playsInline
        preload="metadata"
        onLoadedMetadata={liveStream ? undefined : onLoadMetadata}
        style={{ filter: getVideoVisualPreset(visualPreset).cssFilter }}
        data-visual-preset={visualPreset}
      />
      {/* Laid over exactly the part of the picture the window shows, so once
          the layer is scaled it fills the frame. */}
      <canvas
        ref={sharpRef}
        className="video-zoom-sharp"
        aria-hidden="true"
        style={{
          display: sharpReady && zoomed ? "block" : "none",
          left: `${zoom.x * 100}%`,
          top: `${zoom.y * 100}%`,
          width: `${100 / zoom.scale}%`,
          height: `${100 / zoom.scale}%`,
          filter: getVideoVisualPreset(visualPreset).cssFilter,
        }}
      />
      <div className="video-overlay">
        {underlay}
        {captureBox ? (
          <div
            className="capture-box"
            style={{
              left: `${captureBox.x * 100}%`,
              top: `${captureBox.y * 100}%`,
              width: `${captureBox.width * 100}%`,
              height: `${captureBox.height * 100}%`,
            }}
            aria-hidden="true"
          >
            <span className="capture-box-hint">{t("Space")}</span>
          </div>
        ) : null}
        {arcs.length ? (
          <SwingArcLayer
            videoRef={videoRef}
            arcs={arcs}
            dimensions={overlayDimensions}
            zoomScale={zoom.scale}
            bodyMaskRef={bodyMaskRef}
          />
        ) : null}
        <svg
          width={overlayDimensions.width}
          height={overlayDimensions.height}
          style={{ pointerEvents: "none" }}
        >
          {allObjects.map((obj) => {
            if (obj.type === "line") {
              const start = toScreen({ x: obj.x1, y: obj.y1 }, overlayDimensions);
              const end = toScreen({ x: obj.x2, y: obj.y2 }, overlayDimensions);
              const isSelected = obj.id === activeObjectId;
              return (
                <g key={obj.id}>
                  {isSelected ? (
                    <line
                      x1={start.x}
                      y1={start.y}
                      x2={end.x}
                      y2={end.y}
                      stroke={obj.color}
                      strokeWidth={obj.strokeWidth + SELECT_OUTLINE}
                      opacity={0.26}
                    />
                  ) : null}
                  <line
                    x1={start.x}
                    y1={start.y}
                    x2={end.x}
                    y2={end.y}
                    stroke={obj.color}
                    strokeWidth={obj.strokeWidth}
                    opacity={obj.opacity}
                  />
                  {isSelected && (
                    <>
                      <HandlePoint point={start} color={obj.color} />
                      <HandlePoint point={end} color={obj.color} />
                    </>
                  )}
                </g>
              );
            }
            if (obj.type === "angle") {
              const p1 = toScreen({ x: obj.x1, y: obj.y1 }, overlayDimensions);
              const p2 = toScreen({ x: obj.x2, y: obj.y2 }, overlayDimensions);
              const p3 = toScreen({ x: obj.x3, y: obj.y3 }, overlayDimensions);
              const isSelected = obj.id === activeObjectId;
              return (
                <g key={obj.id}>
                  {isSelected ? (
                    <>
                      <line
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke={obj.color}
                        strokeWidth={obj.strokeWidth + SELECT_OUTLINE}
                        opacity={0.24}
                      />
                      <line
                        x1={p1.x}
                        y1={p1.y}
                        x2={p3.x}
                        y2={p3.y}
                        stroke={obj.color}
                        strokeWidth={obj.strokeWidth + SELECT_OUTLINE}
                        opacity={0.24}
                      />
                    </>
                  ) : null}
                  <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={obj.color} strokeWidth={obj.strokeWidth} opacity={obj.opacity} />
                  <line x1={p1.x} y1={p1.y} x2={p3.x} y2={p3.y} stroke={obj.color} strokeWidth={obj.strokeWidth} opacity={obj.opacity} />
                  <AngleReadout angle={obj} dimensions={overlayDimensions} />
                  {isSelected && (
                    <>
                      <HandlePoint point={p1} color={obj.color} />
                      <HandlePoint point={p2} color={obj.color} />
                      <HandlePoint point={p3} color={obj.color} />
                    </>
                  )}
                </g>
              );
            }
            if (obj.type === "circle") {
              const center = toScreen({ x: obj.cx, y: obj.cy }, overlayDimensions);
              const rx = obj.rx * overlayDimensions.width;
              const ry = obj.ry * overlayDimensions.height;
              const isSelected = obj.id === activeObjectId;
              const rightHandle = { x: center.x + Math.max(1, rx), y: center.y };
              const bottomHandle = { x: center.x, y: center.y + Math.max(1, ry) };
              return (
                <g key={obj.id}>
                  {isSelected ? (
                    <ellipse
                      cx={center.x}
                      cy={center.y}
                      rx={Math.max(0.5, rx)}
                      ry={Math.max(0.5, ry)}
                      fill="none"
                      stroke={obj.color}
                      strokeWidth={obj.strokeWidth + SELECT_OUTLINE}
                      opacity={0.22}
                    />
                  ) : null}
                  <ellipse
                    cx={center.x}
                    cy={center.y}
                    rx={rx}
                    ry={ry}
                    fill="none"
                    stroke={obj.color}
                    strokeWidth={obj.strokeWidth}
                    opacity={obj.opacity}
                  />
                  <line
                    x1={center.x}
                    y1={center.y}
                    x2={rightHandle.x}
                    y2={rightHandle.y}
                    stroke={obj.color}
                    strokeWidth={0.9}
                    opacity={obj.opacity}
                    strokeDasharray="3 3"
                    className="drawing-guide"
                  />
                  <line
                    x1={center.x}
                    y1={center.y}
                    x2={bottomHandle.x}
                    y2={bottomHandle.y}
                    stroke={obj.color}
                    strokeWidth={0.9}
                    opacity={obj.opacity}
                    strokeDasharray="3 3"
                    className="drawing-guide"
                  />
                  {isSelected && (
                    <>
                      <HandlePoint point={rightHandle} color={obj.color} />
                      <HandlePoint point={bottomHandle} color={obj.color} />
                    </>
                  )}
                </g>
              );
            }
            if (obj.type === "arc") {
              // The hoop itself is painted by SwingArcLayer, which can hide it
              // behind the player. Only what it is held by is drawn here.
              if (obj.id !== activeObjectId) return null;
              const centre = toScreen({ x: obj.cx, y: obj.cy }, overlayDimensions);
              const ball = toScreen({ x: obj.bx, y: obj.by }, overlayDimensions);
              const tilt = swingArcTiltHandle(obj, overlayDimensions.width, overlayDimensions.height);
              return (
                <g key={obj.id}>
                  <line
                    x1={centre.x}
                    y1={centre.y}
                    x2={ball.x}
                    y2={ball.y}
                    stroke={obj.color}
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                    className="drawing-guide"
                  />
                  <line
                    x1={centre.x}
                    y1={centre.y}
                    x2={tilt.x}
                    y2={tilt.y}
                    stroke={obj.color}
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                    className="drawing-guide"
                  />
                  <HandlePoint point={centre} color={obj.color} />
                  <HandlePoint point={ball} color={obj.color} />
                  <HandlePoint point={tilt} color={obj.color} />
                </g>
              );
            }
            const path = toPath(obj.points, overlayDimensions.width, overlayDimensions.height);
            const isSelected = obj.id === activeObjectId;
            return (
              <g key={obj.id}>
                {isSelected ? (
                  <path
                    d={path}
                    fill="none"
                    stroke={obj.color}
                    strokeWidth={obj.strokeWidth + SELECT_OUTLINE}
                    opacity={0.22}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ) : null}
                <path
                  d={path}
                  fill="none"
                  stroke={obj.color}
                  strokeWidth={obj.strokeWidth}
                  opacity={obj.opacity}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {isSelected && (
                  <circle
                    cx={obj.points.length ? obj.points[0].x * overlayDimensions.width : 0}
                    cy={obj.points.length ? obj.points[0].y * overlayDimensions.height : 0}
                    r={HANDLE_VISUAL_RADIUS}
                    fill="white"
                    stroke={obj.color}
                    strokeWidth={1.2}
                    className="drawing-handle"
                  />
                )}
              </g>
            );
          })}
        </svg>
      </div>
      </div>
      {isTrashDropEnabled ? (
        <div
          className={`video-trash-target ${isTrashHovered ? "is-active" : ""}`}
          style={{
            width: `${trashTarget.size}px`,
            height: `${trashTarget.size}px`,
            left: `${trashTarget.x}px`,
            top: `${trashTarget.y}px`,
            zIndex: 3,
          }}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="M4 6.5h12M7 6.5V5.5c0-.7.5-1.2 1.1-1.2h1.8c.6 0 1.1.5 1.1 1.2v1M8 6.5V17m4-10.5V17M11 6.5V17"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M6.4 6.5 6.8 17m6.4-10.5 0.4 10.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              opacity="0.6"
            />
            <path
              d="M6.5 5.5h7M8.4 2.8h3.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      ) : null}
    </div>
  );
}
