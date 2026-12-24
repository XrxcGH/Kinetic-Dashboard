// Small line icons (16 px grid, drawn with currentColor) for the Code & Deploy, Robot Web Apps, Help, Logs & Recordings,
// and Test Day pages.  They are decorative: pair every icon with a word or an aria-label on its button.
//   <Icon name="check" />   <Icon name="folder" size={20} />
import type { ReactNode } from 'react';

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const F = { fill: 'currentColor', stroke: 'none' } as const;

const ICONS = {
  check: <path {...S} strokeWidth={2.1} d="M3.2 8.6l3.1 3.1 6.5-7" />,
  x: <path {...S} strokeWidth={2.1} d="M4 4l8 8M12 4l-8 8" />,
  skip: (
    <>
      <path {...F} d="M3.6 3.6a.6.6 0 0 1 .95-.49l5.6 3.9a.6.6 0 0 1 0 .98l-5.6 3.9a.6.6 0 0 1-.95-.49z" />
      <path {...S} strokeWidth={2} d="M12.4 3.6v8.8" />
    </>
  ),
  undo: <path {...S} d="M5.6 3.4L2.8 6.2l2.8 2.8M3 6.2h6.3a3.7 3.7 0 0 1 0 7.4H6.4" />,
  minus: <path {...S} strokeWidth={2.1} d="M3.8 8h8.4" />,
  plus: <path {...S} strokeWidth={1.9} d="M8 3.4v9.2M3.4 8h9.2" />,
  save: (
    <>
      <path {...S} d="M3.9 2.6h6.6l2.9 2.9v6.6a1.3 1.3 0 0 1-1.3 1.3H3.9a1.3 1.3 0 0 1-1.3-1.3V3.9a1.3 1.3 0 0 1 1.3-1.3z" />
      <path {...S} d="M5.4 2.8v3h4.4v-3M5.2 13.2V9.6h5.6v3.6" />
    </>
  ),
  collapse: <path {...S} strokeWidth={1.9} d="M4.2 2.6L8 6.2l3.8-3.6M4.2 13.4L8 9.8l3.8 3.6" />,
  chevron: <path {...S} strokeWidth={1.9} d="M6 3.8L10.2 8 6 12.2" />,
  chevronDown: <path {...S} strokeWidth={1.9} d="M3.8 6L8 10.2 12.2 6" />,
  more: (
    <>
      <circle {...F} cx="3.4" cy="8" r="1.25" />
      <circle {...F} cx="8" cy="8" r="1.25" />
      <circle {...F} cx="12.6" cy="8" r="1.25" />
    </>
  ),
  arrowLeft: <path {...S} d="M8.6 3.6L4.2 8l4.4 4.4M4.6 8h7.6" />,
  arrowRight: <path {...S} d="M7.4 3.6L11.8 8l-4.4 4.4M11.4 8H3.8" />,
  arrowDown: <path {...S} d="M3.6 8.4L8 12.8l4.4-4.4M8 12.4V3.2" />,
  lock: (
    <>
      <rect {...S} x="3.4" y="7" width="9.2" height="6.4" rx="1.4" />
      <path {...S} d="M5.4 7V5.3a2.6 2.6 0 0 1 5.2 0V7" />
    </>
  ),
  folder: <path {...S} d="M2 4.6A1.6 1.6 0 0 1 3.6 3h2.5l1.5 1.7h4.8A1.6 1.6 0 0 1 14 6.3v5.1a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.4z" />,
  file: (
    <>
      <path {...S} d="M9 2H4.9a1.4 1.4 0 0 0-1.4 1.4v9.2A1.4 1.4 0 0 0 4.9 14h6.2a1.4 1.4 0 0 0 1.4-1.4V5.5z" />
      <path {...S} d="M9 2v3.5h3.5M5.9 8.6h4.2M5.9 11h2.8" />
    </>
  ),
  book: (
    <>
      <path {...S} d="M8 4.2C6.7 3.2 5 2.9 2.6 3v8.8c2.4-.1 4.1.2 5.4 1.2 1.3-1 3-1.3 5.4-1.2V3c-2.4-.1-4.1.2-5.4 1.2z" />
      <path {...S} d="M8 4.2V13" />
    </>
  ),
  download: <path {...S} d="M8 2.6v7.6M4.8 7.2L8 10.4l3.2-3.2M3 13.2h10" />,
  upload: <path {...S} d="M8 10.4V2.8M4.8 6L8 2.8 11.2 6M3 13.2h10" />,
  cloud: <path {...S} d="M4.7 12.4a2.9 2.9 0 0 1-.4-5.8 3.9 3.9 0 0 1 7.5.9 2.5 2.5 0 0 1-.3 4.9z" />,
  box: (
    <>
      <path {...S} d="M8 1.9l5.3 2.9v6.4L8 14.1l-5.3-2.9V4.8z" />
      <path {...S} d="M2.9 4.9L8 7.8l5.1-2.9M8 7.8v6.1" />
    </>
  ),
  rocket: (
    <>
      <path {...S} d="M9.3 11.2l-4.5-4.5C6 3.9 8.7 2.2 13.7 2.3c.1 5-1.6 7.7-4.4 8.9z" />
      <path {...S} d="M5.2 6.9L2.8 7.5l1.6 1.6M9.1 10.8l-.6 2.4-1.6-1.6M3.3 12.7l1.5-1.5" />
      <circle {...S} cx="10.3" cy="5.7" r="1.05" />
    </>
  ),
  commit: (
    <>
      <circle {...S} cx="8" cy="8" r="2.7" />
      <path {...S} d="M1.6 8h3.7M10.7 8h3.7" />
    </>
  ),
  branch: (
    <>
      <circle {...S} cx="4.6" cy="3.9" r="1.5" />
      <circle {...S} cx="4.6" cy="12.1" r="1.5" />
      <circle {...S} cx="11.4" cy="5.4" r="1.5" />
      <path {...S} d="M4.6 5.4v5.2M11.4 6.9c0 2.2-2.2 2.6-6.8 3.1" />
    </>
  ),
  refresh: <path {...S} d="M13 8a5 5 0 1 1-1.47-3.53L13 5.8M13 3v2.8h-2.8" />,
  copy: (
    <>
      <rect {...S} x="5.6" y="5.6" width="7.6" height="7.6" rx="1.5" />
      <path {...S} d="M10.4 5.6V4.3a1.5 1.5 0 0 0-1.5-1.5H4.3a1.5 1.5 0 0 0-1.5 1.5v4.6a1.5 1.5 0 0 0 1.5 1.5h1.3" />
    </>
  ),
  trash: <path {...S} d="M2.9 4.4h10.2M6.3 4.4V3a.6.6 0 0 1 .6-.6h2.2a.6.6 0 0 1 .6.6v1.4M4.2 4.4l.6 8a1.2 1.2 0 0 0 1.2 1.1h4a1.2 1.2 0 0 0 1.2-1.1l.6-8M6.7 7v3.8M9.3 7v3.8" />,
  external: <path {...S} d="M9.4 2.8h3.8v3.8M13.2 2.8L7.6 8.4M11.3 9.4v2.5a1.3 1.3 0 0 1-1.3 1.3H4.1a1.3 1.3 0 0 1-1.3-1.3V6a1.3 1.3 0 0 1 1.3-1.3h2.5" />,
  search: (
    <>
      <circle {...S} cx="7" cy="7" r="4.1" />
      <path {...S} d="M10.1 10.1l3.1 3.1" />
    </>
  ),
  terminal: (
    <>
      <rect {...S} x="1.9" y="2.9" width="12.2" height="10.2" rx="1.8" />
      <path {...S} d="M4.6 6.4L6.7 8l-2.1 1.6M8.3 10h3" />
    </>
  ),
  play: <path {...F} d="M4.4 3.2a.7.7 0 0 1 1.06-.6l7 4.8a.7.7 0 0 1 0 1.2l-7 4.8a.7.7 0 0 1-1.06-.6z" />,
  pause: (
    <>
      <rect {...F} x="3.6" y="2.8" width="3.2" height="10.4" rx="0.9" />
      <rect {...F} x="9.2" y="2.8" width="3.2" height="10.4" rx="0.9" />
    </>
  ),
  stop: <rect {...F} x="3.4" y="3.4" width="9.2" height="9.2" rx="1.6" />,
  record: <circle {...F} cx="8" cy="8" r="4.6" />,
  wifi: (
    <>
      <path {...S} d="M1.9 6.3a9 9 0 0 1 12.2 0M4 8.6a5.9 5.9 0 0 1 8 0M6.1 10.8a2.8 2.8 0 0 1 3.8 0" />
      <circle {...F} cx="8" cy="12.9" r="0.95" />
    </>
  ),
  usb: (
    <>
      <path {...S} d="M8 14V3.2M6.4 4.6L8 2.4l1.6 2.2M8 11L4.6 9.2V7.4M8 9.4l3.4-1.6V6.4" />
      <circle {...F} cx="4.6" cy="6.6" r="1" />
      <rect {...F} x="10.5" y="4.6" width="1.8" height="1.8" rx="0.3" />
    </>
  ),
  cpu: (
    <>
      <rect {...S} x="4" y="4" width="8" height="8" rx="1.4" />
      <path {...S} d="M6.4 1.9V4M9.6 1.9V4M6.4 12v2.1M9.6 12v2.1M1.9 6.4H4M1.9 9.6H4M12 6.4h2.1M12 9.6h2.1" />
      <rect {...S} x="6.6" y="6.6" width="2.8" height="2.8" rx="0.4" />
    </>
  ),
  chart: <path {...S} d="M2.6 2.6v9.5a1.3 1.3 0 0 0 1.3 1.3h9.5M5.2 10.2l2.4-3.3 2.1 1.8 3.1-4.3" />,
  grid: (
    <>
      <rect {...S} x="2.4" y="2.4" width="4.6" height="4.6" rx="1" />
      <rect {...S} x="9" y="2.4" width="4.6" height="4.6" rx="1" />
      <rect {...S} x="2.4" y="9" width="4.6" height="4.6" rx="1" />
      <rect {...S} x="9" y="9" width="4.6" height="4.6" rx="1" />
    </>
  ),
  route: (
    <>
      <circle {...S} cx="3.9" cy="12.1" r="1.5" />
      <circle {...S} cx="12.1" cy="3.9" r="1.5" />
      <path {...S} d="M5.4 12.1h3.3a2.1 2.1 0 0 0 0-4.2H7.3a2.1 2.1 0 0 1 0-4.2h3.3" />
    </>
  ),
  eye: (
    <>
      <path {...S} d="M1.6 8S3.9 3.6 8 3.6 14.4 8 14.4 8 12.1 12.4 8 12.4 1.6 8 1.6 8z" />
      <circle {...S} cx="8" cy="8" r="1.9" />
    </>
  ),
  video: (
    <>
      <rect {...S} x="1.8" y="4" width="8.8" height="8" rx="1.5" />
      <path {...S} d="M10.6 7l3.6-2v6l-3.6-2" />
    </>
  ),
  camera: (
    <>
      <path {...S} d="M2 5.9a1.4 1.4 0 0 1 1.4-1.4h1.5l1-1.6h4.2l1 1.6h1.5A1.4 1.4 0 0 1 14 5.9v5.6a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.5z" />
      <circle {...S} cx="8" cy="8.5" r="2.3" />
    </>
  ),
  globe: (
    <>
      <circle {...S} cx="8" cy="8" r="5.9" />
      <path {...S} d="M2.1 8h11.8M8 2.1c1.7 1.7 2.5 3.7 2.5 5.9S9.7 12.2 8 13.9C6.3 12.2 5.5 10.2 5.5 8S6.3 3.8 8 2.1z" />
    </>
  ),
  desktop: (
    <>
      <rect {...S} x="1.8" y="2.8" width="12.4" height="8.4" rx="1.5" />
      <path {...S} d="M5.6 13.6h4.8M8 11.2v2.4" />
    </>
  ),
  code: <path {...S} d="M5.4 4.6L2 8l3.4 3.4M10.6 4.6L14 8l-3.4 3.4M9.1 3l-2.2 10" />,
  pencil: <path {...S} d="M2.8 13.2l.7-2.9 7.3-7.3a1.55 1.55 0 0 1 2.2 2.2l-7.3 7.3zM9.7 4.1l2.2 2.2" />,
  clock: (
    <>
      <circle {...S} cx="8" cy="8" r="5.9" />
      <path {...S} d="M8 4.7V8l2.2 1.4" />
    </>
  ),
  list: <path {...S} d="M5.6 4h7.8M5.6 8h7.8M5.6 12h7.8M2.6 4h.1M2.6 8h.1M2.6 12h.1" />,
  clipboard: (
    <>
      <rect {...S} x="3.2" y="3.1" width="9.6" height="11" rx="1.5" />
      <path {...S} d="M6 3.1V2.5a.7.7 0 0 1 .7-.7h2.6a.7.7 0 0 1 .7.7v.6M5.7 9l1.6 1.6 3-3.3" />
    </>
  ),
  robot: (
    <>
      <rect {...S} x="2.8" y="5.4" width="10.4" height="7.8" rx="1.8" />
      <path {...S} d="M8 5.4V3M5.9 11h4.2M1.3 8.6v2M14.7 8.6v2" />
      <circle {...F} cx="8" cy="2.5" r="0.95" />
      <circle {...F} cx="5.9" cy="8.5" r="0.95" />
      <circle {...F} cx="10.1" cy="8.5" r="0.95" />
    </>
  ),
  battery: (
    <>
      <rect {...S} x="1.8" y="4.8" width="10.8" height="6.4" rx="1.5" />
      <path {...S} d="M14.3 7v2" />
      <rect {...F} x="3.5" y="6.5" width="5" height="3" rx="0.5" />
    </>
  ),
  info: (
    <>
      <circle {...S} cx="8" cy="8" r="5.9" />
      <path {...S} strokeWidth={1.8} d="M8 7.4v3.5" />
      <circle {...F} cx="8" cy="5.2" r="0.95" />
    </>
  ),
  alert: (
    <>
      <path {...S} d="M8 2.3l6.1 10.6a.5.5 0 0 1-.4.8H2.3a.5.5 0 0 1-.4-.8z" />
      <path {...S} strokeWidth={1.8} d="M8 6.4v3.1" />
      <circle {...F} cx="8" cy="11.5" r="0.9" />
    </>
  ),
  stopSign: (
    <>
      <path {...S} d="M5.5 2h5L14 5.5v5L10.5 14h-5L2 10.5v-5z" />
      <path {...S} strokeWidth={1.9} d="M8 5v3.6" />
      <circle {...F} cx="8" cy="10.9" r="0.95" />
    </>
  ),
  filter: <path {...S} d="M2.4 3.4h11.2L9.4 8.3v4.1l-2.8 1.2V8.3z" />,
  wrap: <path {...S} d="M2.6 4h10.8M2.6 8h8.3a2.1 2.1 0 0 1 0 4.2H8.8M10 10.6l-1.6 1.6 1.6 1.6M2.6 12h3" />,
  gauge: (
    <>
      <path {...S} d="M3.6 12.6a5.9 5.9 0 1 1 8.8 0M8 8.8l2.5-3.1" />
      <circle {...F} cx="8" cy="8.9" r="1.1" />
    </>
  ),
  compass: (
    <>
      <circle {...S} cx="8" cy="8" r="5.9" />
      <path {...S} d="M10.7 5.3L9.2 9.2l-3.9 1.5 1.5-3.9z" />
    </>
  ),
  ruler: <path {...S} d="M1.9 5.2h12.2v5.6H1.9zM4.9 5.4v2M8 5.4v2.8M11.1 5.4v2" />,
  bolt: <path {...S} d="M8.9 1.9L3.7 9h3.7l-.4 5.1L12.3 7H8.5z" />,
  sliders: (
    <>
      <path {...S} d="M2.4 4.8h5.3M11.1 4.8h2.5M2.4 11.2h2.5M8.3 11.2h5.3" />
      <circle {...S} cx="9.4" cy="4.8" r="1.7" />
      <circle {...S} cx="6.6" cy="11.2" r="1.7" />
    </>
  ),
  toggle: (
    <>
      <rect {...S} x="1.8" y="4.5" width="12.4" height="7" rx="3.5" />
      <circle {...F} cx="10.7" cy="8" r="1.9" />
    </>
  ),
  button: (
    <>
      <rect {...S} x="1.8" y="4.8" width="12.4" height="6.4" rx="2" />
      <path {...S} d="M5.4 8h5.2" />
    </>
  ),
  dropdown: (
    <>
      <rect {...S} x="1.8" y="4.3" width="12.4" height="7.4" rx="1.6" />
      <path {...S} d="M8.6 7.2l1.6 1.6 1.6-1.6" />
    </>
  ),
  hash: <path {...S} d="M6.4 2.8L5 13.2M11 2.8L9.6 13.2M2.9 6h10.6M2.5 10h10.6" />,
  text: <path {...S} d="M3.4 4.9V3.2h9.2v1.7M8 3.2v9.6M6.3 12.8h3.4" />,
  drop: <path {...S} d="M8 2.1s4.1 4.4 4.1 7.5a4.1 4.1 0 0 1-8.2 0C3.9 6.5 8 2.1 8 2.1z" />,
  palette: (
    <>
      <circle {...S} cx="8" cy="8" r="5.9" />
      <circle {...F} cx="8" cy="5" r="1" />
      <circle {...F} cx="5.4" cy="9.4" r="1" />
      <circle {...F} cx="10.6" cy="9.4" r="1" />
    </>
  ),
  bell: <path {...S} d="M3.2 11.4h9.6c-.9-.9-1.3-2-1.3-4a3.5 3.5 0 0 0-7 0c0 2-.4 3.1-1.3 4zM6.7 13.5a1.5 1.5 0 0 0 2.6 0" />,
  pin: (
    <>
      <path {...S} d="M8 14s4.5-4.3 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.7 8 14 8 14z" />
      <circle {...S} cx="8" cy="6.5" r="1.5" />
    </>
  ),
  target: (
    <>
      <circle {...S} cx="8" cy="8" r="5.9" />
      <circle {...S} cx="8" cy="8" r="2.8" />
      <circle {...F} cx="8" cy="8" r="0.9" />
    </>
  ),
  gear: (
    <>
      <circle {...S} cx="8" cy="8" r="1.8" />
      <path {...S} d="M6.4 3.7L6.6 1.9L9.4 1.9L9.6 3.7L10.9 4.4L12.6 3.7L14 6.2L12.5 7.3L12.5 8.7L14 9.8L12.6 12.3L10.9 11.6L9.6 12.3L9.4 14.1L6.6 14.1L6.4 12.3L5.1 11.6L3.4 12.3L2 9.8L3.5 8.7L3.5 7.3L2 6.2L3.4 3.7L5.1 4.4z" />
    </>
  ),
  wheel: (
    <>
      <circle {...S} cx="8" cy="8" r="5.9" />
      <circle {...S} cx="8" cy="8" r="1.7" />
      <path {...S} d="M8 2.1v4.2M8 9.7v4.2M2.1 8h4.2M9.7 8h4.2" />
    </>
  ),
  arc: (
    <>
      <path {...S} strokeDasharray="2.2 2" d="M2.4 12.6C3.6 5.4 9.6 2.6 13 9.2" />
      <path {...S} d="M13.6 6.4L13.2 9.6l-2.9-1.2" />
    </>
  ),
  pulse: <path {...S} d="M1.8 8.6h2.7l1.8-5 3.1 8.8 1.8-3.8h3" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `kicon ${className}` : 'kicon'}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      style={{ flex: 'none', display: 'inline-block', verticalAlign: '-0.16em' }}
    >
      {ICONS[name]}
    </svg>
  );
}
