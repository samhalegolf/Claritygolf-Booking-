import React from "react";

// Themed icon set derived from the Clarity Video Analysis icon pack (v1).
// Shapes come from the pack; colors are intentionally `currentColor` so each
// icon inherits the button's text color and its hover / active / disabled
// states from CSS (per the pack's "active state via CSS" guidance). The raw
// palette SVGs are kept under ./assets/icons for reference.

type IconProps = { className?: string };

const Svg = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <g
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </g>
  </svg>
);

export const IconModeCompare = ({ className }: IconProps) => (
  <Svg className={className}>
    <rect x="3.5" y="6" width="7" height="12" rx="2" />
    <rect x="13.5" y="6" width="7" height="12" rx="2" />
    <path d="M6 9h2M16 9h2" />
  </Svg>
);

/** One swing seen by two cameras, face-on from below and down the line from the side. */
export const IconSecondAngle = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="14" cy="9.5" r="2.6" />
    <rect x="11" y="17" width="6" height="4" rx="1" />
    <rect x="2.5" y="6.5" width="4" height="6" rx="1" />
    <path d="M14 17v-4.4M6.5 9.5h4.9" strokeDasharray="1.6 2" />
  </Svg>
);

export const IconLinked = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M9.5 8.5H8a4 4 0 0 0 0 8h2.2" />
    <path d="M14.5 15.5H16a4 4 0 0 0 0-8h-2.2" />
    <path d="M9 12h6" />
  </Svg>
);

export const IconSync = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M7 7h7a4 4 0 0 1 4 4v1" />
    <path d="M16 9l2 3 2-3" />
    <path d="M17 17h-7a4 4 0 0 1-4-4v-1" />
    <path d="M8 15l-2-3-2 3" />
  </Svg>
);

export const IconToolSelect = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M6 4.5 17.5 12 12 13.3l-2.2 5.2L6 4.5z" />
  </Svg>
);

export const IconToolLine = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M6 18 18 6" />
    <circle cx="6" cy="18" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="18" cy="6" r="1.4" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconToolCircle = ({ className }: IconProps) => (
  <Svg className={className}>
    <ellipse cx="12" cy="12" rx="6.5" ry="5.2" />
  </Svg>
);

export const IconToolArc = ({ className }: IconProps) => (
  <Svg className={className}>
    <ellipse cx="12" cy="12" rx="4.2" ry="8.6" transform="rotate(24 12 12)" />
    <circle cx="12" cy="12" r="1.1" fill="currentColor" />
  </Svg>
);

export const IconToolPen = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M5 17c2-5 5-5 7-2s4 3 7-3" />
    <path d="M15.5 5.5 18.5 8.5" />
    <path d="M14 7l3 3" />
  </Svg>
);

export const IconToolAngle = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M6 18h12" />
    <path d="M6 18 15 7" />
    <path d="M9.5 18a4.5 4.5 0 0 1 1.3-3.2" />
  </Svg>
);

export const IconFocus = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="10.5" cy="10.5" r="5.5" />
    <path d="M15 15l4 4" />
    <path d="M10.5 7.5v6M7.5 10.5h6" />
  </Svg>
);

export const IconFocusArea = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M5 9V6h3" />
    <path d="M16 6h3v3" />
    <path d="M19 15v3h-3" />
    <path d="M8 18H5v-3" />
    <rect x="8" y="9" width="8" height="6" rx="1" />
  </Svg>
);

export const IconPlay = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M9 6.5v11l8-5.5-8-5.5z" fill="currentColor" />
  </Svg>
);

export const IconPause = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M9 6.5v11M15 6.5v11" />
  </Svg>
);

export const IconUpload = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M12 15V5" />
    <path d="M8 9l4-4 4 4" />
    <path d="M5 15v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" />
  </Svg>
);

export const IconRecord = ({ className }: IconProps) => (
  <Svg className={className}>
    <rect x="4.5" y="7" width="11.5" height="10" rx="2" />
    <path d="M16 10.2 20 8v8l-4-2.2" />
    <circle cx="10.25" cy="12" r="2.4" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconExport = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M14 4h6v6" />
    <path d="M20 4l-8.5 8.5" />
    <path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" />
  </Svg>
);

export const IconCamera = ({ className }: IconProps) => (
  <Svg className={className}>
    <rect x="3" y="7" width="18" height="12.5" rx="2.4" />
    <path d="M8.6 7 10 4.5h4L15.4 7" />
    <circle cx="12" cy="13.2" r="3.4" />
  </Svg>
);

export const IconOrientation = ({ className }: IconProps) => (
  <Svg className={className}>
    <rect x="8.5" y="3" width="7" height="18" rx="1.8" />
    <path d="M3.4 9.2h2.2M3.4 14.8h2.2M18.4 9.2h2.2M18.4 14.8h2.2" />
  </Svg>
);

export const IconBack = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M10 6 4 12l6 6" />
    <path d="M5 12h15" />
  </Svg>
);

export const IconUndo = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M9 8H5V4" />
    <path d="M5 8a8 8 0 1 1-1.2 6" />
  </Svg>
);

export const IconTrash = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M8 8h8" />
    <path d="M10 8V6h4v2" />
    <path d="M9 10l.6 8h4.8l.6-8" />
    <path d="M11 12v4M13 12v4" />
  </Svg>
);

export const IconSettings = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="12" cy="12" r="3.2" />
    <path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
  </Svg>
);

export const IconFile = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5Z" />
    <path d="M14 3v4.5h4.5" />
  </Svg>
);

export const IconLibrary = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M12 3v12M6 11l6 6 6-6" />
    <path d="M5 21h14" />
  </Svg>
);

export const IconDiagnostics = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v5M12 16h.01" />
  </Svg>
);

export const IconEdit = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M4 20h4l10-10a2.4 2.4 0 0 0-3.4-3.4L4.6 16.6 4 20Z" />
    <path d="M14.2 7.4 16.6 9.8" />
  </Svg>
);
