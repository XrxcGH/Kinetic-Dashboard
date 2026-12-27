import type { ReactNode } from 'react';

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const F = { fill: 'currentColor', stroke: 'none' } as const;

/** Kinetic's line icons for the left menu, one per page (16 px grid, currentColor), in the dashboard icon style. */
const NAV_ICONS: Record<string, ReactNode> = {
  dashboard: (
    <>
      <rect {...S} x="2.4" y="2.4" width="4.8" height="4.8" rx="1.2" />
      <rect {...S} x="8.8" y="2.4" width="4.8" height="4.8" rx="1.2" />
      <rect {...S} x="2.4" y="8.8" width="4.8" height="4.8" rx="1.2" />
      <rect {...S} x="8.8" y="8.8" width="4.8" height="4.8" rx="1.2" />
    </>
  ),
  // OpMode Control: a play sign on a screen (it runs OpModes; the gamepad is the Controllers page).
  driver: (
    <>
      <rect {...S} x="1.9" y="2.9" width="12.2" height="10.2" rx="2" />
      <path {...F} d="M6.4 5.7a.5.5 0 0 1 .76-.43l3.7 2.3a.5.5 0 0 1 0 .86l-3.7 2.3a.5.5 0 0 1-.76-.43z" />
    </>
  ),
  // Controllers: a gamepad with a check mark (tested and labeled).
  controllers: (
    <>
      <path {...S} d="M5.2 4.2h5.6a3.4 3.4 0 0 1 3.3 4.2l-.6 2.6a1.5 1.5 0 0 1-2.6.7L9.7 10.8H6.3l-1.2 1.3a1.5 1.5 0 0 1-2.6-.7l-.6-2.6a3.4 3.4 0 0 1 3.3-4.2z" />
      <path {...S} d="M3.9 7.5h2.4" />
      <path {...S} d="M9.2 7.5l1.2 1.2 2.1-2.4" />
    </>
  ),
  // Test Day: a checklist.
  testday: <path {...S} d="M7 4h6.2M7 8h6.2M7 12h6.2M2.4 4l1 1 1.7-1.9M2.4 8l1 1 1.7-1.9M2.4 12l1 1 1.7-1.9" />,
  // Practice Match: a stopwatch.
  practice: (
    <>
      <circle {...S} cx="8" cy="9.2" r="5" />
      <path {...S} d="M6.4 1.8h3.2M8 1.8v2.4M8 9.2V6.6M12 4.6l1-1" />
    </>
  ),
  // Hardware: a chip.
  hardware: (
    <>
      <rect {...S} x="4" y="4" width="8" height="8" rx="1.4" />
      <rect {...S} x="6.4" y="6.4" width="3.2" height="3.2" rx="0.5" />
      <path {...S} d="M6.2 1.8V4M9.8 1.8V4M6.2 12v2.2M9.8 12v2.2M1.8 6.2H4M1.8 9.8H4M12 6.2h2.2M12 9.8h2.2" />
    </>
  ),
  // Tunables: sliders.
  tunables: (
    <>
      <path {...S} d="M2.4 4h2.1M7.5 4h6.1M2.4 8h6.6M12 8h1.6M2.4 12h.6M6 12h7.6" />
      <circle {...S} cx="6" cy="4" r="1.5" />
      <circle {...S} cx="10.5" cy="8" r="1.5" />
      <circle {...S} cx="4.5" cy="12" r="1.5" />
    </>
  ),
  // Mechanisms: a lift carriage on its rails with an up-and-down arrow.
  mechanisms: (
    <>
      <path {...S} d="M3 14V2M9 14V2" />
      <rect {...S} x="3.8" y="6.6" width="4.4" height="3" rx="0.7" />
      <path {...S} d="M12.6 3.2v9.6M11 4.8l1.6-1.6 1.6 1.6M11 11.2l1.6 1.6 1.6-1.6" />
    </>
  ),
  // Shooter & Vision: a crosshair.
  shooter: (
    <>
      <circle {...S} cx="8" cy="8" r="5" />
      <path {...S} d="M8 1.6v3M8 11.4v3M1.6 8h3M11.4 8h3" />
      <circle {...F} cx="8" cy="8" r="0.9" />
    </>
  ),
  // Vision: an eye.
  vision: (
    <>
      <path {...S} d="M1.8 8c1.5-2.7 3.6-4.2 6.2-4.2s4.7 1.5 6.2 4.2c-1.5 2.7-3.6 4.2-6.2 4.2S3.3 10.7 1.8 8z" />
      <circle {...S} cx="8" cy="8" r="2" />
      <circle {...F} cx="8" cy="8" r="0.7" />
    </>
  ),
  // Autos & Field: a path between two points on the field.
  autos: (
    <>
      <rect {...S} x="2" y="2" width="12" height="12" rx="2" />
      <path {...S} d="M5 11c1.6 0 1.6-3 3-3s1.4-3 3-3" />
      <circle {...F} cx="5" cy="11" r="1.1" />
      <circle {...F} cx="11" cy="5" r="1.1" />
    </>
  ),
  // Auto Builder: a Bezier path with a handle.
  autobuilder: (
    <>
      <path {...S} d="M3 12.5C3 7 13 9 13 3.5" />
      <path {...S} d="M3 12.5h3.2" />
      <circle {...F} cx="3" cy="12.5" r="1.1" />
      <circle {...F} cx="13" cy="3.5" r="1.1" />
      <circle {...S} cx="7.4" cy="12.5" r="1" />
    </>
  ),
  // Drive Tuning: a wheel with a speed arc (the drivetrain, measured).
  drivetuning: (
    <>
      <circle {...S} cx="6.2" cy="9.8" r="3.6" />
      <circle {...F} cx="6.2" cy="9.8" r="1" />
      <path {...S} d="M8.6 3.2a6.2 6.2 0 0 1 5.4 5.6M11.8 8.2l2.2.6.6-2.2" />
    </>
  ),
  // 3D Field: a cube (the field and the robot in 3D).
  field3d: (
    <>
      <path {...S} d="M8 1.8 13.6 5v6L8 14.2 2.4 11V5L8 1.8Z" />
      <path {...S} d="M2.4 5 8 8.2 13.6 5M8 8.2v6" />
    </>
  ),
  // Code Editor: a code window with brackets.
  editor: (
    <>
      <rect {...S} x="1.8" y="2.6" width="12.4" height="10.8" rx="1.6" />
      <path {...S} d="M6.4 6.4 4.6 8l1.8 1.6M9.6 6.4 11.4 8 9.6 9.6" />
    </>
  ),
  // Code & Deploy: upload.
  code: <path {...S} d="M8 10.2V2.6M5 5.4l3-2.8 3 2.8M3 9.6v2.5a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V9.6" />,
  // Robot Web Apps: a browser window.
  integrations: (
    <>
      <rect {...S} x="2" y="3" width="12" height="10" rx="1.6" />
      <path {...S} d="M2 6.2h12M4.2 4.6h.01M5.9 4.6h.01" />
    </>
  ),
  // Logs & Recordings: a page of lines.
  logs: (
    <>
      <rect {...S} x="3" y="2" width="10" height="12" rx="1.4" />
      <path {...S} d="M5.6 5.4h4.8M5.6 8h4.8M5.6 10.6h3" />
    </>
  ),
  // Help: a question mark in a circle.
  docs: (
    <>
      <circle {...S} cx="8" cy="8" r="6" />
      <path {...S} d="M6.3 6.4a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.6-.8 1.1v.3M8 11.4h.01" />
    </>
  ),
  // Settings: the same gear the dashboard's Settings button uses.
  settings: (
    <>
      <circle {...S} cx="8" cy="8" r="1.8" />
      <path {...S} d="M6.4 3.7L6.6 1.9L9.4 1.9L9.6 3.7L10.9 4.4L12.6 3.7L14 6.2L12.5 7.3L12.5 8.7L14 9.8L12.6 12.3L10.9 11.6L9.6 12.3L9.4 14.1L6.6 14.1L6.4 12.3L5.1 11.6L3.4 12.3L2 9.8L3.5 8.7L3.5 7.3L2 6.2L3.4 3.7L5.1 4.4z" />
    </>
  ),
};

/** The mark of the collapse toggle: two chevrons, to the right while the menu is collapsed. */
export function CollapseIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg width={18} height={18} viewBox="0 0 16 16" aria-hidden focusable="false">
      <path {...S} d={collapsed ? 'M3.8 4.2L7.6 8l-3.8 3.8M8.6 4.2L12.4 8l-3.8 3.8' : 'M7.4 4.2L3.6 8l3.8 3.8M12.2 4.2L8.4 8l3.8 3.8'} />
    </svg>
  );
}

/** A page's icon: in the left menu (18 px), and on a button that opens the page (`size` 14 to 16). */
export function NavIcon({ id, fallback = '', size = 18 }: { id: string; fallback?: string; size?: number }) {
  const icon = NAV_ICONS[id];
  if (!icon) return <>{fallback}</>;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false">
      {icon}
    </svg>
  );
}
