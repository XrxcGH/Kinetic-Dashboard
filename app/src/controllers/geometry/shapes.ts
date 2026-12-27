// Shape helpers and builders shared by the controller geometry tables.  Pure data: SVG
// path strings in diagram units (also fed to Path2D for the PNG), no JSX and no DOM, so node --test loads them.
import type { ControlId } from '@shared/protocol';

export type ControlKind = 'button' | 'face' | 'dpad' | 'bumper' | 'trigger' | 'stick' | 'touchpad' | 'center';
export type GlyphShape = 'cross' | 'circle' | 'square' | 'triangle';

export interface ControlGeom {
  id: ControlId;
  kind: ControlKind;
  /** SVG path data in diagram units (the body's own frame: 0,0 is the top left of the viewBox). */
  d: string;
  /** Where the callout leader line ends (on the control's edge). */
  anchor: [number, number];
  glyph?: { text?: string; shape?: GlyphShape; at: [number, number] };
  /** Sticks: the travel circle. */
  well?: { cx: number; cy: number; r: number };
  /** Triggers: the fill-level rectangle. */
  bar?: { x: number; y: number; w: number; h: number };
  /** Callout column. */
  side: 'left' | 'right';
  /** Bounding box of d (the pressed ring is drawn around it). */
  box: { x: number; y: number; w: number; h: number };
  /** d is a circle (the ring is a circle too). */
  round?: boolean;
}

/** One drawn geometry (variants of a family reuse it and change only the names). */
export interface FamilyGeom {
  viewBox: [number, number];
  /** Outline, grip, and decoration paths (not controls). */
  body: string[];
  controls: ControlGeom[];
}

const n = (v: number): string => String(Math.round(v * 100) / 100);

/** Rounded rectangle. */
export function rr(x: number, y: number, w: number, h: number, r: number): string {
  const q = Math.min(r, w / 2, h / 2);
  return (
    `M${n(x + q)} ${n(y)}H${n(x + w - q)}A${n(q)} ${n(q)} 0 0 1 ${n(x + w)} ${n(y + q)}` +
    `V${n(y + h - q)}A${n(q)} ${n(q)} 0 0 1 ${n(x + w - q)} ${n(y + h)}` +
    `H${n(x + q)}A${n(q)} ${n(q)} 0 0 1 ${n(x)} ${n(y + h - q)}` +
    `V${n(y + q)}A${n(q)} ${n(q)} 0 0 1 ${n(x + q)} ${n(y)}Z`
  );
}

/** Circle as a path (two arcs). */
export function circle(cx: number, cy: number, r: number): string {
  return `M${n(cx - r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)}Z`;
}

/** A PlayStation-style symbol drawn as a plain outline (no brand colors), centered on (cx, cy), size s. */
export function glyphPath(shape: GlyphShape, cx: number, cy: number, s: number): string {
  const h = s / 2;
  switch (shape) {
    case 'circle':
      return circle(cx, cy, h);
    case 'square':
      return `M${n(cx - h)} ${n(cy - h)}H${n(cx + h)}V${n(cy + h)}H${n(cx - h)}Z`;
    case 'triangle':
      return `M${n(cx)} ${n(cy - h)}L${n(cx + h)} ${n(cy + h * 0.8)}H${n(cx - h)}Z`;
    case 'cross':
      return `M${n(cx - h)} ${n(cy - h)}L${n(cx + h)} ${n(cy + h)}M${n(cx + h)} ${n(cy - h)}L${n(cx - h)} ${n(cy + h)}`;
  }
}

/** Gamepad outline with two grips.  a and b: x of the top edge's ends; top: top y; bot: grip bottom y; innerY: the edge between the grips. */
export function padBody(o: { a: number; b: number; top: number; bot: number; innerY: number; innerL?: number; innerR?: number }): string {
  const { a, b, top, bot, innerY } = o;
  const innerL = o.innerL ?? a + 35;
  const innerR = o.innerR ?? b - 35;
  return (
    `M${n(a)} ${n(top)}L${n(b)} ${n(top)}` +
    `C${n(b + 70)} ${n(top)} ${n(b + 110)} ${n(top + 32)} ${n(b + 125)} ${n(top + 92)}` +
    `L${n(b + 140)} ${n(bot - 100)}` +
    `C${n(b + 148)} ${n(bot - 35)} ${n(b + 110)} ${n(bot)} ${n(b + 70)} ${n(bot)}` +
    `C${n(b + 35)} ${n(bot)} ${n(b + 15)} ${n(bot - 20)} ${n(b - 5)} ${n(bot - 50)}` +
    `L${n(innerR)} ${n(innerY)}L${n(innerL)} ${n(innerY)}L${n(a + 5)} ${n(bot - 50)}` +
    `C${n(a - 15)} ${n(bot - 20)} ${n(a - 35)} ${n(bot)} ${n(a - 70)} ${n(bot)}` +
    `C${n(a - 110)} ${n(bot)} ${n(a - 148)} ${n(bot - 35)} ${n(a - 140)} ${n(bot - 100)}` +
    `L${n(a - 125)} ${n(top + 92)}` +
    `C${n(a - 110)} ${n(top + 32)} ${n(a - 70)} ${n(top)} ${n(a)} ${n(top)}Z`
  );
}

// ------------------------------------------------------------------------------------------------ builders

type GlyphFor = (id: 'a' | 'b' | 'x' | 'y') => { text?: string; shape?: GlyphShape };

/** Four face buttons around (cx, cy): y top, a bottom, x left, b right (SDK positions).  Callouts on the right. */
export function faceButtons(cx: number, cy: number, s: number, r: number, glyph: GlyphFor): ControlGeom[] {
  const k = r * 0.71;
  const at: Record<'a' | 'b' | 'x' | 'y', [number, number]> = { y: [cx, cy - s], a: [cx, cy + s], x: [cx - s, cy], b: [cx + s, cy] };
  const anchor: Record<'a' | 'b' | 'x' | 'y', [number, number]> = {
    y: [cx + k, cy - s - k],
    x: [cx - s + k, cy - k],
    b: [cx + s + r, cy],
    a: [cx + k, cy + s + k],
  };
  return (['y', 'x', 'b', 'a'] as const).map((id) => ({
    id,
    kind: 'face' as const,
    d: circle(at[id][0], at[id][1], r),
    box: { x: at[id][0] - r, y: at[id][1] - r, w: 2 * r, h: 2 * r },
    round: true,
    anchor: anchor[id],
    glyph: { ...glyph(id), at: at[id] },
    side: 'right' as const,
  }));
}

/** D-pad around (cx, cy) with arms w wide and len long.  Callouts on the left. */
export function dpad(cx: number, cy: number, w = 26, len = 30): ControlGeom[] {
  const h = w / 2;
  const g = h - 2; // the arms start just outside the hub
  const arm = (id: ControlGeom['id'], x: number, y: number, aw: number, ah: number, anchor: [number, number]): ControlGeom => ({
    id,
    kind: 'dpad',
    d: rr(x, y, aw, ah, 5),
    box: { x, y, w: aw, h: ah },
    anchor,
    side: 'left',
  });
  return [
    arm('dpad_up', cx - h, cy - g - len, w, len, [cx - h, cy - g - len / 2]),
    arm('dpad_left', cx - g - len, cy - h, len, w, [cx - g - len, cy]),
    arm('dpad_right', cx + g, cy - h, len, w, [cx + g + len / 2, cy + h]),
    arm('dpad_down', cx - h, cy + g, w, len, [cx - h, cy + g + len / 2]),
  ];
}

/** The D-pad's center hub (decorative). */
export function dpadHub(cx: number, cy: number, w = 26): string {
  return rr(cx - w / 2, cy - w / 2, w, w, 3);
}

/** A stick (well + the whole-stick control) and its click (the cap). */
export function stick(which: 'left' | 'right', cx: number, cy: number, r: number, side: 'left' | 'right'): ControlGeom[] {
  const cap = r * 0.55;
  const dir = side === 'left' ? -1 : 1;
  return [
    {
      id: which === 'left' ? 'left_stick' : 'right_stick',
      kind: 'stick',
      d: circle(cx, cy, r),
      box: { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r },
      round: true,
      anchor: [cx + dir * r * 0.87, cy - r * 0.5],
      well: { cx, cy, r },
      side,
    },
    {
      id: which === 'left' ? 'left_stick_button' : 'right_stick_button',
      kind: 'button',
      d: circle(cx, cy, cap),
      box: { x: cx - cap, y: cy - cap, w: 2 * cap, h: 2 * cap },
      round: true,
      anchor: [cx + dir * cap * 0.87, cy + cap * 0.5],
      side,
    },
  ];
}

/** A trigger (rounded rectangle with a fill bar, or its name on paper); the anchor is on the outer edge. */
export function trigger(id: 'left_trigger' | 'right_trigger', x: number, y: number, w: number, h: number, text: string): ControlGeom {
  const left = id === 'left_trigger';
  return {
    id,
    kind: 'trigger',
    d: rr(x, y, w, h, 10),
    box: { x, y, w, h },
    anchor: [left ? x : x + w, y + h / 2],
    glyph: { text, at: [x + w / 2, y + h / 2] },
    bar: { x: x + 8, y: y + 5, w: w - 16, h: h - 10 },
    side: left ? 'left' : 'right',
  };
}

/** A bumper; the anchor is on the outer edge. */
export function bumper(id: 'left_bumper' | 'right_bumper', x: number, y: number, w: number, h: number, text: string): ControlGeom {
  const left = id === 'left_bumper';
  return {
    id,
    kind: 'bumper',
    d: rr(x, y, w, h, h / 2),
    box: { x, y, w, h },
    anchor: [left ? x : x + w, y + h / 2],
    glyph: { text, at: [x + w / 2, y + h / 2] },
    side: left ? 'left' : 'right',
  };
}

/** A small center button (pill), anchored on the side its callout uses. */
export function pill(id: 'back' | 'start', x: number, y: number, w: number, h: number, side: 'left' | 'right'): ControlGeom {
  return {
    id,
    kind: 'center',
    d: rr(x, y, w, h, Math.min(w, h) / 2),
    box: { x, y, w, h },
    anchor: [side === 'left' ? x : x + w, y + h / 2],
    side,
  };
}

/** The guide button: a plain circle, no logo. */
export function guide(cx: number, cy: number, r: number, side: 'left' | 'right'): ControlGeom {
  return {
    id: 'guide',
    kind: 'center',
    d: circle(cx, cy, r),
    box: { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r },
    round: true,
    anchor: [side === 'left' ? cx - r : cx + r, cy],
    side,
  };
}
