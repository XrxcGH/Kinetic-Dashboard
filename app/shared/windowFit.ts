// "Fit beside the Driver Station" (Settings > Appearance > Window): pure window-bounds math for the Electron main
// process.  Kinetic never looks for or moves another program's window; it only leaves a strip of the work area free
// for the FTC Driver Station (a mirrored Driver Hub or phone window, or a video feed).  No imports.

export type DsSide = 'right' | 'left' | 'bottom';
export interface Rect { x: number; y: number; width: number; height: number }

/** Space left for the FTC Driver Station by default (DIPs): a phone-width strip beside, or a band below. */
export const DS_SIZE_DEFAULT: Record<DsSide, number> = { right: 480, left: 480, bottom: 260 };
export const DS_SIZE_MIN = 200;
export const DS_SIZE_MAX = 1200;
/** Kinetic's smallest window (DIPs); electron/main.ts minWidth and minHeight use these. */
export const WINDOW_MIN = { width: 1000, height: 640 };

const SIDES: readonly DsSide[] = ['right', 'left', 'bottom'];

/** The side ('right' unless it is one of the three) and the size (finite → rounded → clamped, else the side's default). */
export function sanitizeDsFit(x: unknown): { side: DsSide; size: number } {
  const o = x && typeof x === 'object' ? (x as { side?: unknown; size?: unknown }) : {};
  const side: DsSide = SIDES.includes(o.side as DsSide) ? (o.side as DsSide) : 'right';
  const size =
    typeof o.size === 'number' && Number.isFinite(o.size)
      ? Math.max(DS_SIZE_MIN, Math.min(DS_SIZE_MAX, Math.round(o.size)))
      : DS_SIZE_DEFAULT[side];
  return { side, size };
}

/**
 * The window bounds that leave `size` DIPs of the work area free on `side`.  Kinetic keeps its minimum size, so on a
 * small screen the reserved space shrinks (`clamped`, with the space actually left in `reserve`).  When less than
 * DS_SIZE_MIN would be left (or the work area is smaller than the minimum), there is no useful room: the window fills
 * the work area, `reserve` is 0, and `tooSmall` is true.
 */
export function fitBesideDsBounds(
  work: Rect,
  side: DsSide,
  size: number,
  min: { width: number; height: number } = WINDOW_MIN,
): { bounds: Rect; reserve: number; clamped: boolean; tooSmall: boolean } {
  const w = { x: Math.round(work.x), y: Math.round(work.y), width: Math.round(work.width), height: Math.round(work.height) };
  const s = sanitizeDsFit({ side, size });
  const horizontal = s.side !== 'bottom';
  const span = horizontal ? w.width : w.height;
  const minSpan = horizontal ? min.width : min.height;
  const room = span - minSpan;
  if (room < DS_SIZE_MIN) return { bounds: w, reserve: 0, clamped: true, tooSmall: true };
  const reserve = Math.min(s.size, room);
  const clamped = reserve < s.size;
  let bounds: Rect;
  if (s.side === 'right') bounds = { ...w, width: w.width - reserve };
  else if (s.side === 'left') bounds = { ...w, x: w.x + reserve, width: w.width - reserve };
  else bounds = { ...w, height: w.height - reserve };
  return { bounds, reserve, clamped, tooSmall: false };
}
