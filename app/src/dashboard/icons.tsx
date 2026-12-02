// Line icons for the dashboard chrome (16 px grid, drawn with currentColor so they follow the text color).
// They are decorative: every icon sits next to a word, or inside a button that has an aria-label.
//   <DashIcon name="lock" />   <DashIcon name="plus" size={18} />
import type { ReactNode } from 'react';

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const F = { fill: 'currentColor', stroke: 'none' } as const;

const ICONS = {
  plus: <path {...S} strokeWidth={1.9} d="M8 3.4v9.2M3.4 8h9.2" />,
  close: <path {...S} strokeWidth={1.9} d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" />,
  check: <path {...S} strokeWidth={2} d="M3.2 8.6l3.1 3.1 6.5-7" />,
  gear: (
    <>
      <circle {...S} cx="8" cy="8" r="2.1" />
      <path
        {...S}
        d="M8 1.9v1.6M8 12.5v1.6M1.9 8h1.6M12.5 8h1.6M3.7 3.7l1.1 1.1M11.2 11.2l1.1 1.1M12.3 3.7l-1.1 1.1M4.8 11.2l-1.1 1.1"
      />
    </>
  ),
  more: (
    <>
      <circle {...F} cx="3.4" cy="8" r="1.25" />
      <circle {...F} cx="8" cy="8" r="1.25" />
      <circle {...F} cx="12.6" cy="8" r="1.25" />
    </>
  ),
  lock: (
    <>
      <rect {...S} x="3.4" y="7.2" width="9.2" height="6.4" rx="1.6" />
      <path {...S} d="M5.4 7.2V5.3a2.6 2.6 0 0 1 5.2 0v1.9" />
    </>
  ),
  unlock: (
    <>
      <rect {...S} x="3.4" y="7.2" width="9.2" height="6.4" rx="1.6" />
      <path {...S} d="M5.4 7.2V5.1a2.6 2.6 0 0 1 5-1" />
    </>
  ),
  grip: (
    <>
      <circle {...F} cx="6" cy="4" r="1.1" />
      <circle {...F} cx="10" cy="4" r="1.1" />
      <circle {...F} cx="6" cy="8" r="1.1" />
      <circle {...F} cx="10" cy="8" r="1.1" />
      <circle {...F} cx="6" cy="12" r="1.1" />
      <circle {...F} cx="10" cy="12" r="1.1" />
    </>
  ),
  search: (
    <>
      <circle {...S} cx="7" cy="7" r="4.1" />
      <path {...S} strokeWidth={1.9} d="M10.2 10.2l3.2 3.2" />
    </>
  ),
  panel: (
    <>
      <rect {...S} x="2.2" y="3" width="11.6" height="10" rx="2" />
      <path {...S} d="M9.8 3v10" />
    </>
  ),
  topics: <path {...S} d="M3 3.6h3.4M3 3.6v8.8h3.4M3 8h3.4M8.6 3.6h4.6M8.6 8h4.6M8.6 12.4h4.6" />,
  widgets: (
    <>
      <rect {...S} x="2.4" y="2.4" width="4.6" height="4.6" rx="1.2" />
      <rect {...S} x="9" y="2.4" width="4.6" height="4.6" rx="1.2" />
      <rect {...S} x="2.4" y="9" width="4.6" height="4.6" rx="1.2" />
      <path {...S} strokeWidth={1.8} d="M11.3 9.2v4.2M9.2 11.3h4.2" />
    </>
  ),
  grid: (
    <>
      <rect {...S} x="2.4" y="2.4" width="11.2" height="11.2" rx="2" />
      <path {...S} d="M6.1 2.4v11.2M9.9 2.4v11.2M2.4 6.1h11.2M2.4 9.9h11.2" />
    </>
  ),
  layout: (
    <>
      <rect {...S} x="2.2" y="2.6" width="11.6" height="10.8" rx="2" />
      <path {...S} d="M2.2 6.2h11.6M6.6 6.2v7.2" />
    </>
  ),
  arrange: <path {...S} d="M8 2.2v11.6M8 2.2L6 4.2M8 2.2l2 2M8 13.8l-2-2M8 13.8l2-2M2.2 8h11.6M2.2 8l2-2M2.2 8l2 2M13.8 8l-2-2M13.8 8l-2 2" />,
  help: (
    <>
      <circle {...S} cx="8" cy="8" r="5.8" />
      <path {...S} d="M6.3 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.4-.9.8-.9 1.4" />
      <circle {...F} cx="8" cy="11.3" r="0.9" />
    </>
  ),
  follow: (
    <>
      <path {...S} d="M12.9 6.2A5.2 5.2 0 0 0 3.4 5.4M3.1 9.8a5.2 5.2 0 0 0 9.5.8" />
      <path {...S} d="M3.2 2.8v2.8H6M12.8 13.2v-2.8H10" />
    </>
  ),
  save: (
    <>
      <path {...S} d="M3.9 2.6h6.6l2.9 2.9v6.6a1.3 1.3 0 0 1-1.3 1.3H3.9a1.3 1.3 0 0 1-1.3-1.3V3.9a1.3 1.3 0 0 1 1.3-1.3z" />
      <path {...S} d="M5.4 2.8v3h4.4v-3M5.2 13.2V9.6h5.6v3.6" />
    </>
  ),
  folder: <path {...S} d="M2 4.6A1.6 1.6 0 0 1 3.6 3h2.5l1.5 1.7h4.8A1.6 1.6 0 0 1 14 6.3v5.1a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.4z" />,
  export: <path {...S} d="M8 10.2V2.6M5 5.4l3-2.8 3 2.8M3 9.6v2.5a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V9.6" />,
  import: <path {...S} d="M8 2.6v7.6M5 7.4l3 2.8 3-2.8M3 9.6v2.5a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V9.6" />,
  fromRobot: (
    <>
      <rect {...S} x="3" y="2.4" width="10" height="5.6" rx="1.6" />
      <path {...S} d="M6 5.2h.01M10 5.2h.01M8 9.4v4.2M5.9 11.6L8 13.7l2.1-2.1" />
    </>
  ),
  toRobot: (
    <>
      <rect {...S} x="3" y="8" width="10" height="5.6" rx="1.6" />
      <path {...S} d="M6 10.8h.01M10 10.8h.01M8 6.6V2.4M5.9 4.4L8 2.3l2.1 2.1" />
    </>
  ),
  list: <path {...S} d="M5.6 4h7.6M5.6 8h7.6M5.6 12h7.6M2.8 4h.01M2.8 8h.01M2.8 12h.01" />,
  reset: <path {...S} d="M3 8a5 5 0 1 0 1.6-3.7M3 2.8v2.9h2.9" />,
  undo: <path {...S} d="M5.6 3.4L2.8 6.2l2.8 2.8M3 6.2h6.3a3.7 3.7 0 0 1 0 7.4H6.4" />,
  redo: <path {...S} d="M10.4 3.4l2.8 2.8-2.8 2.8M13 6.2H6.7a3.7 3.7 0 0 0 0 7.4h2.9" />,
  selectAll: (
    <>
      <rect {...S} strokeDasharray="2.2 2" x="2.4" y="2.4" width="11.2" height="11.2" rx="2" />
      <path {...S} strokeWidth={1.8} d="M5.4 8.2l1.8 1.8 3.5-3.8" />
    </>
  ),
  trash: <path {...S} d="M3 4.4h10M6.2 4.4V3a.8.8 0 0 1 .8-.8h2a.8.8 0 0 1 .8.8v1.4M4.4 4.4l.6 8.2a1.1 1.1 0 0 0 1.1 1h3.8a1.1 1.1 0 0 0 1.1-1l.6-8.2M6.8 7v4M9.2 7v4" />,
  copy: (
    <>
      <rect {...S} x="5.4" y="5.4" width="8" height="8" rx="1.6" />
      <path {...S} d="M10.6 5.2V4a1.4 1.4 0 0 0-1.4-1.4H4A1.4 1.4 0 0 0 2.6 4v5.2A1.4 1.4 0 0 0 4 10.6h1.2" />
    </>
  ),
  duplicate: (
    <>
      <rect {...S} x="2.6" y="2.6" width="8" height="8" rx="1.6" />
      <path {...S} d="M12.6 6.2v6a1.4 1.4 0 0 1-1.4 1.4h-6M6.6 4.8v3.6M4.8 6.6h3.6" />
    </>
  ),
  rename: <path {...S} d="M2.8 13.2l.6-2.9 7-7a1.4 1.4 0 0 1 2 0l.3.3a1.4 1.4 0 0 1 0 2l-7 7zM9.4 4.3l2.3 2.3" />,
  moveLeft: <path {...S} d="M8.6 3.6L4.2 8l4.4 4.4M4.6 8h7.6" />,
  moveRight: <path {...S} d="M7.4 3.6L11.8 8l-4.4 4.4M11.4 8H3.8" />,
  keyboard: (
    <>
      <rect {...S} x="1.8" y="4" width="12.4" height="8" rx="1.8" />
      <path {...S} d="M4.4 6.6h.01M6.8 6.6h.01M9.2 6.6h.01M11.6 6.6h.01M5.4 9.4h5.2" />
    </>
  ),
  book: (
    <>
      <path {...S} d="M8 4.2C6.7 3.2 5 2.9 2.6 3v8.8c2.4-.1 4.1.2 5.4 1.2 1.3-1 3-1.3 5.4-1.2V3c-2.4-.1-4.1.2-5.4 1.2z" />
      <path {...S} d="M8 4.2V13" />
    </>
  ),
  info: (
    <>
      <circle {...S} cx="8" cy="8" r="5.8" />
      <path {...S} strokeWidth={1.8} d="M8 7.4v3.6" />
      <circle {...F} cx="8" cy="5" r="0.95" />
    </>
  ),
  offline: (
    <>
      <path {...S} d="M2.6 6.3a8 8 0 0 1 3-1.8M13.4 6.3a8 8 0 0 0-3.9-2.1M4.9 8.9a4.7 4.7 0 0 1 2-1.2M11.1 8.9a4.7 4.7 0 0 0-1-.7" />
      <circle {...F} cx="8" cy="11.6" r="1.1" />
      <path {...S} strokeWidth={1.8} d="M3 2.6l10 10.8" />
    </>
  ),
  caret: <path {...S} strokeWidth={1.8} d="M4.4 6.4L8 10l3.6-3.6" />,
  chevron: <path {...S} strokeWidth={1.8} d="M6.2 4.2L10 8l-3.8 3.8" />,
  pencil: <path {...S} d="M3 13l.5-2.6 6.8-6.8a1.3 1.3 0 0 1 1.9 0l.2.2a1.3 1.3 0 0 1 0 1.9L5.6 12.5z" />,
  star: <path {...F} d="M8 2.2l1.7 3.6 3.9.5-2.9 2.7.8 3.9L8 11l-3.5 1.9.8-3.9L2.4 6.3l3.9-.5z" />,
  pause: <path {...S} strokeWidth={2} d="M5.6 3.6v8.8M10.4 3.6v8.8" />,
  /** A planned route: a start dot, a dashed leg, and an arrowhead (topics of kind 'route'). */
  route: (
    <>
      <circle {...F} cx="3.6" cy="12.4" r="1.7" />
      <path {...S} strokeDasharray="2 1.9" strokeLinecap="butt" d="M5.4 11.2c2.6-.6 3.4-2.4 3.8-4.2.4-1.6 1.2-2.6 3-2.9" />
      <path {...S} d="M10.6 2.6l2.4 1.4-1.5 2.3" />
    </>
  ),
  stack: <path {...S} d="M8 2.6l5.4 2.7L8 8 2.6 5.3zM2.6 8L8 10.7 13.4 8M2.6 10.7L8 13.4l5.4-2.7" />,
  warning: (
    <>
      <path {...S} d="M8 2.6l5.8 10.2H2.2z" />
      <path {...S} strokeWidth={1.8} d="M8 6.6v3" />
      <circle {...F} cx="8" cy="11.3" r="0.85" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type DashIconName = keyof typeof ICONS;

export function DashIcon({ name, size = 16, className }: { name: DashIconName; size?: number; className?: string }) {
  return (
    <svg className={`dash-icon${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false">
      {ICONS[name]}
    </svg>
  );
}
