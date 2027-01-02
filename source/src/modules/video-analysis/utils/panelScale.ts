import type { ComparisonSide } from "./localPersistence";

// How big each video panel is drawn, as a multiple of the size that fits the
// window. It belongs to the workstation, not to a clip: a coach who has made
// an upright phone video big enough to read wants it to stay that size for the
// next swing, and when a second video goes up beside it.

export type PanelScales = Record<ComparisonSide, number>;

export const MIN_PANEL_SCALE = 0.6;
export const MAX_PANEL_SCALE = 2.5;
export const DEFAULT_PANEL_SCALES: PanelScales = { left: 1, right: 1 };

const STORAGE_KEY = "clarity.videoAnalysis.panelScale";

export const clampPanelScale = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_PANEL_SCALE, Math.max(MIN_PANEL_SCALE, Math.round(value * 100) / 100))
    : 1;

export function loadPanelScales(): PanelScales {
  if (typeof window === "undefined") return DEFAULT_PANEL_SCALES;
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
    return { left: clampPanelScale(stored?.left), right: clampPanelScale(stored?.right) };
  } catch {
    return DEFAULT_PANEL_SCALES;
  }
}

export function savePanelScales(scales: PanelScales) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(scales));
  } catch {
    // A blocked store only means the size is not remembered next time.
  }
}
