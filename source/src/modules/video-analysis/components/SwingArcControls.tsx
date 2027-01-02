import type { DrawingArc } from "../models/Drawing";
import { t } from "../../../lib/i18n";
import { MAX_ARC_SLIDE, MAX_ARC_TILT, MAX_ARC_TURN } from "../utils/swingArc";

export interface SwingArcControlsProps {
  arc: DrawingArc;
  onChange: (shape: Partial<Pick<DrawingArc, "turn" | "tilt" | "slide">>) => void;
}

const toDegrees = (radians: number) => Math.round((radians * 180) / Math.PI);
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/**
 * The three ways a swing arc is seated around the player, as the coach
 * names them. The pins say where the hoop is; these say how it stands.
 */
export function SwingArcControls({ arc, onChange }: SwingArcControlsProps) {
  const rows = [
    {
      label: t("Toward / away from target"),
      value: Math.round(arc.slide * 100),
      limit: MAX_ARC_SLIDE * 100,
      set: (value: number) => onChange({ slide: value / 100 }),
    },
    {
      label: t("Tilt toward / away from target"),
      value: toDegrees(arc.tilt),
      limit: toDegrees(MAX_ARC_TILT),
      set: (value: number) => onChange({ tilt: toRadians(value) }),
    },
    {
      label: t("Tilt left / right"),
      value: toDegrees(arc.turn),
      limit: toDegrees(MAX_ARC_TURN),
      set: (value: number) => onChange({ turn: toRadians(value) }),
    },
  ];
  return (
    <div className="va-arc-controls" role="group" aria-label={t("Swing arc")}>
      {rows.map((row) => (
        <label key={row.label} className="va-arc-control">
          <span>{row.label}</span>
          <input
            type="range"
            min={-row.limit}
            max={row.limit}
            step={1}
            value={row.value}
            onChange={(event) => row.set(Number(event.target.value))}
            onDoubleClick={() => row.set(0)}
          />
        </label>
      ))}
    </div>
  );
}
