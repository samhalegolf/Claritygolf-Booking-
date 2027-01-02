import { Download, Share2, ZoomIn } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { DRAWING_COLORS, DrawingTool } from "../models/Drawing";
import type { PhaseDetectionState } from "../hooks/useSwingPhaseMarkers";
import {
  IconFile,
  IconFocus,
  IconLibrary,
  IconModeCompare,
  IconPause,
  IconSecondAngle,
  IconPlay,
  IconSettings,
  IconToolAngle,
  IconToolArc,
  IconToolCircle,
  IconToolLine,
  IconToolPen,
  IconToolSelect,
  IconTrash,
  IconUndo,
  IconUpload,
} from "./VideoIcons";
import { t } from "../../../lib/i18n";

// The player's half of the workspace chrome.
//
// The coach console is a console: every mode, tool and destination is on
// screen because a coach is at a desk with a mouse and uses all of them. A
// player is holding a phone, looking at one swing, and wants three things --
// move through it, mark one thing on it, send it. So this file is not a
// smaller Toolbar; it is a different shape:
//
//   - the rail of drawing tools is tucked off the video until asked for, and
//     while it is away the video surface is a scrubber rather than a canvas
//   - the button that fetches it sits on the video, in the corner the rail
//     comes out of, not out in the row of transport
//   - what is left is one row: step, play, step, and the send action
//
// Nothing here is a box around other boxes. The rail and the bar are surfaces
// the buttons sit on; the separators inside them are hairlines.

const TOOLS: { id: DrawingTool; label: string; icon: React.ReactNode }[] = [
  { id: "select", label: t("Select"), icon: <IconToolSelect /> },
  { id: "line", label: t("Line"), icon: <IconToolLine /> },
  { id: "angle", label: t("Angle"), icon: <IconToolAngle /> },
  { id: "circle", label: t("Circle"), icon: <IconToolCircle /> },
  { id: "pen", label: t("Draw"), icon: <IconToolPen /> },
  { id: "arc", label: t("Swing arc"), icon: <IconToolArc /> },
];

/** The pencil glyph on the rail toggle. Its own icon rather than reusing the
 *  pen tool's, so "open the tools" never reads as "the pen is selected". */
const IconTools = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M4 20h4l10-10a2.8 2.8 0 0 0-4-4L4 16v4Z" strokeLinejoin="round" />
    <path d="m13.5 6.5 4 4" />
  </svg>
);

export type PlayerToolRailToggleProps = {
  open: boolean;
  onToggle: () => void;
};

/**
 * The button that fetches the rail.
 *
 * It sits in the top-left corner of the video rather than out on the action
 * bar. Two reasons: it is the only bar control that acts on the picture
 * instead of the playhead, so it was the odd one out in a row of transport;
 * and on the coach console the bar sits on the app's white page card, where a
 * near-white icon button had nothing to read against. Over the video it has a
 * surface of its own, and it stands where the rail it opens comes out.
 */
export function PlayerToolRailToggle({ open, onToggle }: PlayerToolRailToggleProps) {
  return (
    <button
      type="button"
      className={`va-rail-toggle${open ? " is-active" : ""}`}
      aria-label={open ? t("Hide drawing tools") : t("Show drawing tools")}
      aria-pressed={open}
      onClick={onToggle}
    >
      <IconTools />
    </button>
  );
}

const IconStepBack = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M16 5 8 12l8 7V5Z" strokeLinejoin="round" />
    <path d="M5 5v14" strokeLinecap="round" />
  </svg>
);

const IconStepForward = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M8 5l8 7-8 7V5Z" strokeLinejoin="round" />
    <path d="M19 5v14" strokeLinecap="round" />
  </svg>
);

const IconSnapshot = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M4 8.5h3l1.5-2h7l1.5 2h3v10H4v-10Z" strokeLinejoin="round" />
    <circle cx="12" cy="13.5" r="3.2" />
  </svg>
);

export type PlayerToolRailProps = {
  open: boolean;
  selectedTool: DrawingTool;
  onToolChange: (tool: DrawingTool) => void;
  /** The colour new markings get, and the one a selected marking is repainted in. */
  strokeColor: string;
  onStrokeColorChange: (color: string) => void;
  onUndo: () => void;
  canUndo: boolean;
  onClear: () => void;
  canClear: boolean;
  /** Coach-only. The player has no focus palette, so this stays unset there. */
  onFocusOpen?: () => void;
  /** Coach-only. The rail's half of the Space key: one button that takes the
   *  box if one has been dragged over the video, and the whole frame if not.
   *  It is also the only way to reach a capture from a tablet. */
  onCapture?: () => void;
  captureTooltip?: string;
  /** Coach-only. Puts the zoom tool in hand: click the picture to zoom in,
   *  drag to move around it. The slider by the timeline sets the amount. */
  onToggleZoom?: () => void;
  zoomActive?: boolean;
};

/**
 * The rail, tucked against the edge of the video.
 *
 * It stays mounted while closed and slides out of frame instead, so opening
 * it costs nothing and never flashes. Closing it puts the tool down (the
 * workspace does that): a tool the rail is not there to show is a tool the
 * coach cannot see they are holding. It is also an overlay rather than a
 * column in the layout, so opening it never resizes the video underneath.
 */
export function PlayerToolRail({
  open,
  selectedTool,
  onToolChange,
  strokeColor,
  onStrokeColorChange,
  onUndo,
  canUndo,
  onClear,
  canClear,
  onFocusOpen,
  onCapture,
  captureTooltip = "Screenshot (Space)",
  onToggleZoom,
  zoomActive = false,
}: PlayerToolRailProps) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  // A palette left open behind a closed rail would be the first thing seen
  // when the rail comes back, with nothing having asked for it.
  useEffect(() => {
    if (!open) setPaletteOpen(false);
  }, [open]);
  const currentColor =
    DRAWING_COLORS.find((entry) => entry.value === strokeColor) ?? DRAWING_COLORS[0];
  return (
    <div
      className={`va-tool-rail${open ? " is-open" : ""}`}
      aria-hidden={!open}
      // A rail slid out of frame is still in the tree, so without this its
      // buttons stay tabbable and a screen reader still walks them.
      inert={!open}
    >
      {TOOLS.map((tool) => (
        <button
          key={tool.id}
          type="button"
          className={`va-rail-btn${selectedTool === tool.id ? " is-active" : ""}`}
          aria-label={`${tool.label} tool`}
          title={tool.label}
          aria-pressed={selectedTool === tool.id}
          // Drawing tools stay in hand once picked, so the lit button is also
          // the way to put one down: tap it again and the hand is empty.
          onClick={() =>
            onToolChange(selectedTool === tool.id && tool.id !== "select" ? "select" : tool.id)
          }
        >
          {tool.icon}
        </button>
      ))}
      <span className="va-rail-rule" aria-hidden="true" />
      <div className="va-rail-color">
        <button
          type="button"
          className={`va-rail-btn${paletteOpen ? " is-active" : ""}`}
          aria-label={t("Colour: {name}", { name: currentColor.label })}
          aria-expanded={paletteOpen}
          style={{ color: currentColor.value }}
          onClick={() => setPaletteOpen((previous) => !previous)}
        >
          <span className="va-rail-swatch" aria-hidden="true" />
        </button>
        {paletteOpen ? (
          <div className="va-color-palette" role="group" aria-label={t("Marking colour")}>
            {DRAWING_COLORS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                className={`va-rail-btn${entry.value === strokeColor ? " is-active" : ""}`}
                aria-label={entry.label}
                aria-pressed={entry.value === strokeColor}
                style={{ color: entry.value }}
                onClick={() => {
                  onStrokeColorChange(entry.value);
                  setPaletteOpen(false);
                }}
              >
                <span className="va-rail-swatch" aria-hidden="true" />
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="va-rail-btn"
        aria-label={t("Undo")}
        disabled={!canUndo}
        onClick={onUndo}
      >
        <IconUndo />
      </button>
      <button
        type="button"
        className="va-rail-btn"
        aria-label={t("Clear markings")}
        disabled={!canClear}
        onClick={onClear}
      >
        <IconTrash />
      </button>
      {onToggleZoom ? (
        <>
          <span className="va-rail-rule" aria-hidden="true" />
          <button
            type="button"
            className={`va-rail-btn${zoomActive ? " is-active" : ""}`}
            aria-label={t("Zoom: click to zoom in, drag to move")}
            title={t("Zoom: click to zoom in, drag to move")}
            aria-pressed={zoomActive}
            onClick={onToggleZoom}
          >
            <ZoomIn />
          </button>
        </>
      ) : null}
      {onFocusOpen ? (
        <>
          <span className="va-rail-rule" aria-hidden="true" />
          <button
            type="button"
            className="va-rail-btn"
            aria-label={t("Focus palette")}
            onClick={onFocusOpen}
          >
            <IconFocus />
          </button>
        </>
      ) : null}
      {onCapture ? (
        <>
          <span className="va-rail-rule" aria-hidden="true" />
          <button
            type="button"
            className="va-rail-btn"
            aria-label={captureTooltip}
            title={captureTooltip}
            onClick={onCapture}
          >
            <IconSnapshot />
          </button>
        </>
      ) : null}
    </div>
  );
}

const IconMarkers = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <circle cx="12" cy="4.5" r="1.8" />
    <path d="M12 7.5v6.5M7 10l5-1.5 5 1.5M12 14l-3.5 6M12 14l3.5 6" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="7" cy="10" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="17" cy="10" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="8.5" cy="20" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="20" r="1.1" fill="currentColor" stroke="none" />
  </svg>
);

const IconGroundForce = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M8 3.5c2 0 3 1.8 3 4.3 0 2.2-.9 3.6-.9 5.6s.6 3.2.3 4.9c-.3 1.6-1.4 2.2-2.6 2.2S5.5 19.6 5.5 18c0-1.8.6-3 .3-5C5.4 11 5 9.7 5.2 7.6 5.5 5 6.6 3.5 8 3.5Z" />
    <path d="M16 3.5c-2 0-3 1.8-3 4.3 0 2.2.9 3.6.9 5.6s-.6 3.2-.3 4.9c.3 1.6 1.4 2.2 2.6 2.2s2.3-.9 2.3-2.5c0-1.8-.6-3-.3-5 .4-2 .8-3.3.6-5.4C18.5 5 17.4 3.5 16 3.5Z" />
    <path d="M7.5 15.5h1M15.5 15.5h1" strokeLinecap="round" />
  </svg>
);

/** Timeline ticks snapping onto a swing arc: "put the markers on the swing". */
const IconSwingPhases = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M4 15c2-7 6-10 8-10s6 3 8 10" strokeLinecap="round" />
    <path d="M4 20h16" strokeLinecap="round" />
    <path d="M6 17.5V20M12 17.5V20M18 17.5V20" strokeLinecap="round" />
    <circle cx="12" cy="5" r="1.4" fill="currentColor" stroke="none" />
  </svg>
);

const phaseTitle = (state: PhaseDetectionState) => {
  switch (state.kind) {
    case "running":
      return t("Finding the swing… {percent}%", { percent: Math.round(state.progress * 100) });
    case "failed":
      return t("Swing not found: {message}", { message: state.message });
    case "ready":
      return state.placed
        ? t("Markers are on the swing. Press to snap them back.")
        : t("Snap the markers to the swing");
    default:
      return t("Snap the markers to the swing");
  }
};

export type AnalysisRailProps = {
  onExportVideo?: () => void;
  onShareVideo?: () => void;
  onPrepareShareVideo?: () => void;
  fileActionBusy?: boolean;
  /** Choose a file to put on this panel, replacing the clip on it. */
  onUpload: () => void;
  /** Unset where there is no saved-video library. */
  onOpenLibrary?: () => void;
  /** Two clips side by side: on in Split View, off back to one. */
  splitView: boolean;
  onToggleSplitView: () => void;
  /** Put the other camera's take of this same swing beside it. */
  onOpenSecondAngle: () => void;
  secondAngleBusy?: boolean;
  /** Unset where the 3D lab cannot run (the native shell). */
  onOpen3D?: () => void;
  motionLabOpen: boolean;
  motionLabDisabled?: boolean;
  showMarkers: boolean;
  onToggleMarkers: () => void;
  showGroundForce: boolean;
  onToggleGroundForce: () => void;
  /** Moves every timeline marker onto the swing the lab found. */
  onSnapPhases?: () => void;
  phaseState?: PhaseDetectionState;
};

/**
 * The drawing rail's mirror on the right edge: the reads of the body rather
 * than marks on the picture, and the way to a second video beside this one.
 * Always out -- each is a state worth seeing at a glance.
 */
export function AnalysisRail({
  onExportVideo,
  onShareVideo,
  onPrepareShareVideo,
  fileActionBusy,
  onUpload,
  onOpenLibrary,
  splitView,
  onToggleSplitView,
  onOpenSecondAngle,
  secondAngleBusy,
  onOpen3D,
  motionLabOpen,
  motionLabDisabled,
  showMarkers,
  onToggleMarkers,
  showGroundForce,
  onToggleGroundForce,
  onSnapPhases,
  phaseState = { kind: "idle" },
}: AnalysisRailProps) {
  const phaseLabel = phaseTitle(phaseState);
  const running = phaseState.kind === "running";
  const [filesOpen, setFilesOpen] = useState(false);
  const filesRef = useRef<HTMLDivElement>(null);
  // The file menu closes on any press outside it, like any other menu.
  useEffect(() => {
    if (!filesOpen) return;
    const close = (event: PointerEvent) => {
      if (!filesRef.current?.contains(event.target as Node)) setFilesOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [filesOpen]);
  const chooseFile = (action: () => void) => {
    setFilesOpen(false);
    action();
  };
  return (
    <div className="va-analysis-rail" role="toolbar" aria-label={t("Body analysis")}>
      {onExportVideo ? <button type="button" className="va-rail-btn" aria-label={t("Export")} title={t("Export")} disabled={fileActionBusy} onClick={onExportVideo}><Download /></button> : null}
      {onShareVideo ? <button type="button" className="va-rail-btn" aria-label={t("Share")} title={t("Share")} disabled={fileActionBusy} onPointerEnter={onPrepareShareVideo} onFocus={onPrepareShareVideo} onClick={onShareVideo}><Share2 /></button> : null}
      {onExportVideo || onShareVideo ? <span className="va-rail-rule" aria-hidden="true" /> : null}
      {/* The other way in to a new clip: with a video already up, whatever
          comes in through here replaces it. */}
      <div className="va-rail-files" ref={filesRef}>
        <button
          type="button"
          className={`va-rail-btn${filesOpen ? " is-active" : ""}`}
          aria-label={t("Files")}
          title={t("Files")}
          aria-haspopup="menu"
          aria-expanded={filesOpen}
          onClick={() => (onOpenLibrary ? setFilesOpen((open) => !open) : onUpload())}
        >
          <IconFile />
        </button>
        {filesOpen && onOpenLibrary ? (
          <div className="va-rail-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => chooseFile(onUpload)}>
              <IconUpload />{t("From this device")}
            </button>
            <button type="button" role="menuitem" onClick={() => chooseFile(onOpenLibrary)}>
              <IconLibrary />{t("From library")}
            </button>
          </div>
        ) : null}
      </div>
      <span className="va-rail-rule" aria-hidden="true" />
      {/* A second video beside this one: any clip, or the same swing from
          the other camera. */}
      <button
        type="button"
        className={`va-rail-btn${splitView ? " is-active" : ""}`}
        aria-label={t("Split screen compare")}
        title={t("Split screen compare")}
        aria-pressed={splitView}
        onClick={onToggleSplitView}
      >
        <IconModeCompare />
      </button>
      <button
        type="button"
        className="va-rail-btn"
        aria-label={t("Second angle, same swing")}
        title={t("Second angle, same swing")}
        aria-busy={secondAngleBusy}
        disabled={secondAngleBusy}
        onClick={onOpenSecondAngle}
      >
        <IconSecondAngle />
      </button>
      <span className="va-rail-rule" aria-hidden="true" />
      {onOpen3D ? (
        <>
          <button
            type="button"
            className={`va-rail-btn va-rail-btn-3d${motionLabOpen ? " is-active" : ""}`}
            aria-label={t("3D motion")}
            title={t("3D motion")}
            aria-pressed={motionLabOpen}
            disabled={motionLabDisabled}
            onClick={onOpen3D}
          >
            3D
          </button>
          <span className="va-rail-rule" aria-hidden="true" />
        </>
      ) : null}
      <button
        type="button"
        className={`va-rail-btn${showMarkers ? " is-active" : ""}`}
        aria-label={t("Live body markers")}
        title={t("Live body markers")}
        aria-pressed={showMarkers}
        onClick={onToggleMarkers}
      >
        <IconMarkers />
      </button>
      <button
        type="button"
        className={`va-rail-btn${showGroundForce ? " is-active" : ""}`}
        aria-label={t("Ground force heat map")}
        title={t("Ground force heat map")}
        aria-pressed={showGroundForce}
        onClick={onToggleGroundForce}
      >
        <IconGroundForce />
      </button>
      {onSnapPhases ? (
        <>
          <span className="va-rail-rule" aria-hidden="true" />
          <button
            type="button"
            className={`va-rail-btn va-rail-btn-phases is-${phaseState.kind}`}
            aria-label={phaseLabel}
            title={phaseLabel}
            aria-busy={running}
            disabled={running}
            onClick={onSnapPhases}
            style={
              running
                ? ({ "--va-phase-progress": `${Math.round(phaseState.progress * 100)}%` } as React.CSSProperties)
                : undefined
            }
          >
            <IconSwingPhases />
          </button>
        </>
      ) : null}
    </div>
  );
}

export type PlayerActionBarProps = {
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStepFrame: (direction: -1 | 1) => void;
  onSave: () => void;
  onSend?: () => void;
  canSend: boolean;
  busy: boolean;
  saving: boolean;
  sending: boolean;
  status: string;
  statusTone: "idle" | "saved" | "error";
  /** Coach-only. Everything that isn't drawing or transport lives behind
   *  this gear, so it stays unset on the player's bar. */
  settingsOpen?: boolean;
  onSettingsToggle?: () => void;
};

/**
 * The one row of controls under the video.
 *
 * Transport sits centred under the picture because it is used constantly; the
 * destination sits right because it is used once. The save state is a line of text under the
 * row, not a third button and not a box.
 */
export function PlayerActionBar({
  isPlaying,
  onTogglePlay,
  onStepFrame,
  onSave,
  onSend,
  canSend,
  busy,
  saving,
  sending,
  status,
  statusTone,
  settingsOpen,
  onSettingsToggle,
}: PlayerActionBarProps) {
  return (
    <div className="va-player-bar">
      <div className="va-player-bar-row">
        <div className="va-transport">
          <button
            type="button"
            className="va-bar-btn"
            aria-label={t("Previous frame")}
            onClick={() => onStepFrame(-1)}
          >
            <IconStepBack />
          </button>
          <button
            type="button"
            className="va-bar-btn is-play"
            aria-label={isPlaying ? t("Pause") : t("Play")}
            onClick={onTogglePlay}
          >
            {isPlaying ? <IconPause /> : <IconPlay />}
          </button>
          <button
            type="button"
            className="va-bar-btn"
            aria-label={t("Next frame")}
            onClick={() => onStepFrame(1)}
          >
            <IconStepForward />
          </button>
        </div>

        <div className="va-player-destinations">
          {onSettingsToggle ? (
            <button
              type="button"
              className={`va-bar-btn${settingsOpen ? " is-active" : ""}`}
              aria-label={settingsOpen ? t("Hide settings") : t("Show settings")}
              aria-pressed={Boolean(settingsOpen)}
              onClick={onSettingsToggle}
            >
              <IconSettings />
            </button>
          ) : null}
          <button type="button" className="va-bar-text-btn" onClick={onSave} disabled={busy}>
            {saving ? t("Saving…") : t("Save")}
          </button>
          {canSend && onSend ? (
            <button type="button" className="va-bar-send" onClick={onSend} disabled={busy}>
              {sending ? t("Sending…") : t("Send to coach")}
            </button>
          ) : null}
        </div>
      </div>
      {status ? (
        <p className={`va-player-status is-${statusTone}`} role="status">
          {status}
        </p>
      ) : null}
    </div>
  );
}
