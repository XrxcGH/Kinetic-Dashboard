// Line icons of the Auto Builder shell (24 x 24, stroke = currentColor).  Decorative: the button or label next to an
// icon carries the words (aria-label or visible text).
const PATHS = {
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  send: 'M12 19V6M6 11l6-6 6 6M5 21h14',
  download: 'M12 4v12M6 11l6 6 6-6M5 21h14',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  play: 'M8 5v14l11-7z',
  pause: 'M8 5v14M16 5v14',
  restart: 'M5 5v14M19 5 9 12l10 7z',
  plus: 'M12 5v14M5 12h14',
  folder: 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  path: 'M4 18c4 0 4-12 8-12s4 12 8 12M4 18h.01M20 18h.01',
  auto: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  robot: 'M6 8h12v11H6zM9 8V5h6v3M9 13h.01M15 13h.01M4 12v4M20 12v4',
  warn: 'M12 4 2.5 20h19zM12 10v4M12 17h.01',
  check: 'M5 12.5 10 17 19 7',
  refresh: 'M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1',
  close: 'M6 6l12 12M18 6 6 18',
  chevronDown: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  sidebar: 'M4 5h16v14H4zM9 5v14',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  importFile: 'M12 3v12M7 10l5 5 5-5M4 15v5h16v-5',
  exportFile: 'M12 15V3M7 8l5-5 5 5M4 15v5h16v-5',
  cursor: 'M5 3l14 8-6 2-2 6z',
  waypoint: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 12h6M15 12h6',
  rotate: 'M20 12a8 8 0 1 1-3-6.2M20 4v4h-4',
  pin: 'M12 21s-6-6.2-6-11a6 6 0 1 1 12 0c0 4.8-6 11-6 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  zone: 'M3 17c4-8 14-8 18 0M3 17h.01M21 17h.01',
  aim: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 2v5M12 17v5M2 12h5M17 12h5',
  rect: 'M4 6h16v12H4zM4 6l6 6M10 6l10 10M16 6l4 4',
  circle: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
  polygon: 'M12 3l8 6-3 11H7L4 9z',
  ruler: 'M4 20 20 4M4 15v5h5M15 4h5v5',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  sparkle: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  compare: 'M8 4v16M16 4v16M4 8h4M16 16h4M4 16h4M16 8h4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
} as const;

export type AbIconName = keyof typeof PATHS;

const FILLED = new Set<AbIconName>(['play']);

export function AbIcon({ name, size = 16, className }: { name: AbIconName; size?: number; className?: string }) {
  const filled = FILLED.has(name);
  return (
    <svg
      className={`ab-icon${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 1.5 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
