import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import type { DrawingArc } from "../models/Drawing";
import type { Dimensions } from "../engines/DrawingEngine";
import { BodyMaskTracker } from "../utils/bodyMask";
import { paintSwingArc } from "../utils/swingArc";

export interface SwingArcLayerProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  arcs: DrawingArc[];
  dimensions: Dimensions;
  /** How far the picture is zoomed, so the hoop is painted with enough pixels to stay crisp. */
  zoomScale: number;
  /** Handed the current cut-out of the player, for a screenshot or recording to use. */
  bodyMaskRef?: MutableRefObject<HTMLCanvasElement | null>;
}

/**
 * Swing arcs, painted so the player stands inside them.
 *
 * This is a canvas rather than part of the SVG the other markings live in
 * because of the one thing an arc does that they do not: part of it is hidden
 * by the player, and where the player is changes with every frame. The layer
 * reads the player's outline off whatever frame the video is showing and
 * repaints, so the hoop stays around them through the whole swing.
 */
export function SwingArcLayer({ videoRef, arcs, dimensions, zoomScale, bodyMaskRef }: SwingArcLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackerRef = useRef<BodyMaskTracker | null>(null);
  const latest = useRef({ arcs, dimensions, zoomScale });
  latest.current = { arcs, dimensions, zoomScale };

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { arcs: current, dimensions: size, zoomScale: zoom } = latest.current;
    const ratio = Math.min(3, (window.devicePixelRatio || 1) * Math.min(2, Math.max(1, zoom)));
    const width = Math.max(1, Math.round(size.width * ratio));
    const height = Math.max(1, Math.round(size.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const tracker = trackerRef.current;
    const mask = tracker?.hasMask ? tracker.mask : null;
    current.forEach((arc) => paintSwingArc(ctx, arc, width, height, ratio, mask));
  }, []);

  useEffect(paint, [paint, arcs, dimensions.width, dimensions.height, zoomScale]);

  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let lastTime = -1;
    let settlePasses = 0;
    const tracker = new BodyMaskTracker();

    const tick = () => {
      if (cancelled) return;
      const video = videoRef.current;
      if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const moved = video.currentTime !== lastTime;
        // The model steadies itself across frames, so the first read after a
        // jump lags behind. A frame the video has stopped on is read twice more.
        if (moved || (settlePasses > 0 && video.paused && !video.seeking)) {
          settlePasses = moved ? 2 : settlePasses - 1;
          lastTime = video.currentTime;
          try {
            tracker.update(video);
          } catch {
            tracker.hasMask = false;
          }
          if (bodyMaskRef) bodyMaskRef.current = tracker.hasMask ? tracker.mask : null;
          paint();
        }
      }
      raf = requestAnimationFrame(tick);
    };

    tracker
      .initialise()
      .then(() => {
        if (cancelled) {
          tracker.close();
          return;
        }
        trackerRef.current = tracker;
        tick();
      })
      .catch(() => {
        // Without the model the hoop is still drawn, just not tucked behind the player.
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (trackerRef.current === tracker) {
        trackerRef.current = null;
        tracker.close();
      }
      if (bodyMaskRef) bodyMaskRef.current = null;
    };
  }, [bodyMaskRef, paint, videoRef]);

  return <canvas ref={canvasRef} className="va-pose-canvas" aria-hidden="true" />;
}
