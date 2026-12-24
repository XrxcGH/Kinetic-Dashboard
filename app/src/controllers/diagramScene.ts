// The controller diagram as a flat list of drawing primitives, shared by the
// on-screen SVG (ui/ControllerDiagram.tsx) and the PNG sheet (renderSheet.ts).  Text arrives already wrapped; neither
// renderer wraps or measures again.  Live layers (pressed ring, stick dot, deadzone ring, trigger fill, value text) are
// screen only and found by each primitive's control and part.  Pure: node --test loads it with a fake measure.
import type { ControlId } from '@shared/protocol';
import type { Binding } from './types';
import type { ControlGeom, FamilyDef } from './families.ts';
import { comboName, controlName, drawnControl } from './families.ts';
import { CALLOUT_METRICS, LEADER_STUB, layoutCallouts, leaderRoutes, type CalloutIn, type CalloutOut } from './calloutLayout.ts';
import { glyphPath } from './geometry/shapes.ts';
import { actionText } from './text.ts';
import type { StyleRole } from './diagramStyle.ts';

export type { StyleRole } from './diagramStyle.ts';

interface Live {
  control?: ControlId;
  /**
   * shape, glyph, tag, ring, bar, tick, value, well, deadzone, crosshair, dot, badge, modifier, callout, leader, name,
   * action, more, and body.  ring, bar, value, deadzone, crosshair, and dot are screen-only live layers.
   */
  part?: string;
  /** Not drawn until the live value turns it on (the pressed ring and the trigger fill). */
  hidden?: boolean;
}

export type Primitive =
  | ({ k: 'path'; d: string; fill?: StyleRole; stroke?: StyleRole; width?: number; dash?: number[] } & Live)
  | ({ k: 'circle'; cx: number; cy: number; r: number; fill?: StyleRole; stroke?: StyleRole; width?: number; dash?: number[] } & Live)
  | ({ k: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill?: StyleRole; stroke?: StyleRole; width?: number; dash?: number[] } & Live)
  | ({ k: 'line'; pts: [number, number][]; stroke: StyleRole; width: number; dash?: number[] } & Live)
  | ({
      k: 'text';
      /** align left: the left edge; right: the right edge; center: the middle. */
      x: number;
      /** Top of the first line box; each line is centered in its own box of height lineH (draw with a middle baseline). */
      y: number;
      lines: string[];
      size: number;
      weight: 400 | 600 | 700;
      role: StyleRole;
      align: 'left' | 'right' | 'center';
      lineH: number;
    } & Live);

/** Width of text in diagram units at this size and weight (the page: an offscreen canvas; the PNG: its own context). */
export type Measure = (text: string, size: number, weight: number) => number;

/** One callout column is this wide (diagram units). */
export const COL_W = 300;
/** Space between two callouts in a column. */
export const CALLOUT_GAP = 8;
/**
 * Text sizes in diagram units (section 4.3: names 15, actions 18).  placeholder: the unbound "Add label" / "Not used"
 * line, no larger than the name (compact mode keys off the name, still the smallest callout text).
 */
export const TEXT_SIZE = { name: 15, action: 18, placeholder: 15, more: 15, glyph: 16, bumper: 13, value: 14, badge: 14, modifier: 16 } as const;
/** Compact mode: the radius of a numbered badge. */
const BADGE_R = 12;
/** Below this on-screen size (CSS px) for the smallest callout text, the card switches to compact mode. */
export const LABEL_MIN_PX = 11;
/** Callout text wraps inside the box minus 8 units of padding on each side. */
export const CALLOUT_TEXT_W = COL_W - LEADER_STUB - 16;

const ELLIPSIS = '…';

function ellipsize(measure: Measure, text: string, size: number, weight: number, maxW: number): string {
  let t = text.trimEnd();
  while (t && measure(t + ELLIPSIS, size, weight) > maxW) t = t.slice(0, -1).trimEnd();
  return t + ELLIPSIS;
}

/**
 * Wraps text at spaces into at most maxLines lines no wider than maxW (a word longer than a line is split); when it
 * does not fit, the last line ends with an ellipsis.  Blank text gives [].
 */
export function wrapLabel(measure: Measure, text: string, size: number, weight: number, maxW: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || maxLines < 1) return [];
  const fits = (s: string) => measure(s, size, weight) <= maxW;
  const out: string[] = [];
  let cur = '';
  for (const word of words) {
    const cand = cur ? `${cur} ${word}` : word;
    if (fits(cand)) {
      cur = cand;
      continue;
    }
    if (cur) out.push(cur);
    let w = word;
    while (!fits(w) && w.length > 1) {
      let k = w.length - 1;
      while (k > 1 && !fits(w.slice(0, k))) k--;
      out.push(w.slice(0, k));
      w = w.slice(k);
    }
    cur = w;
  }
  if (cur) out.push(cur);
  if (out.length <= maxLines && out.every(fits)) return out;
  const kept = out.slice(0, maxLines - 1);
  kept.push(ellipsize(measure, out.slice(maxLines - 1).join(' '), size, weight, maxW));
  return kept;
}

export interface SceneOptions {
  /** Export only: draw callouts for unbound controls too ("Show unbound controls").  The screen always does. */
  showUnbound: boolean;
  /** Compact mode: no callout columns; numbered badges on bound controls and the HTML list under the diagram. */
  compact: boolean;
  /** true = the page (live layers, "Add label" callouts); false = the PNG sheet. */
  screen: boolean;
}

export interface SceneCallout {
  control: ControlId;
  side: 'left' | 'right';
  box: { x: number; y: number; w: number; h: number };
  leader: [number, number][];
  /** The whole name line ("A", or "LB + A" when every binding here shares those modifiers), for the title and aria-label. */
  name: string;
  /** The bindings drawn here (axis bindings are drawn at their stick). */
  bindings: Binding[];
  /** The full text of every binding (what the name does not already say), for the title and the aria-label. */
  full: string[];
}

export interface CompactItem {
  /** The badge number. */
  n: number;
  control: ControlId;
  /** "A · Reverse intake", "LB + A · Reset heading", one per binding. */
  lines: string[];
}

export interface DiagramScene {
  width: number;
  height: number;
  /** Where the body's (0, 0) sits in the diagram. */
  bodyX: number;
  bodyY: number;
  prims: Primitive[];
  /** In layout order: the left column top to bottom, then the right column (the keyboard order). */
  callouts: SceneCallout[];
  /** Compact mode: the numbered list (bound controls only, same order). */
  compactItems: CompactItem[];
  /** Bindings whose control the family does not draw ("Not on the diagram"). */
  offDiagram: Binding[];
}

const AXIS_WORD: Partial<Record<ControlId, string>> = {
  left_stick_x: 'Left/right',
  left_stick_y: 'Up/down',
  right_stick_x: 'Left/right',
  right_stick_y: 'Up/down',
};

function sameWith(bs: Binding[]): string[] | null {
  const first = bs[0]?.with ?? [];
  for (const b of bs) {
    const w = b.with ?? [];
    if (w.length !== first.length || w.some((v, i) => v !== first[i])) return null;
  }
  return [...first];
}

/** The full text of one binding at its callout, with what the name line does not already say. */
function fullText(family: FamilyDef, geom: ControlGeom, b: Binding, sharedWith: boolean): string {
  const parts: string[] = [];
  if (!sharedWith && b.with?.length) parts.push(`${comboName(family, b.control, b.with)}:`);
  else if (b.control !== geom.id && AXIS_WORD[b.control as ControlId]) parts.push(`${AXIS_WORD[b.control as ControlId]}:`);
  parts.push(actionText(b));
  return parts.join(' ');
}

interface CalloutContent {
  geom: ControlGeom;
  bindings: Binding[];
  /** The name line as drawn (one line, ellipsized when too long). */
  name: string;
  /** The whole name ("LB + A" when every binding here shares those modifiers). */
  nameFull: string;
  actions: string[];
  more: string | null;
  full: string[];
}

function calloutContent(family: FamilyDef, geom: ControlGeom, bs: Binding[], screen: boolean, measure: Measure): CalloutContent {
  const shared = sameWith(bs);
  const nameText = shared && shared.length ? comboName(family, geom.id, shared) : controlName(family, geom.id);
  const name = wrapLabel(measure, nameText, TEXT_SIZE.name, 600, CALLOUT_TEXT_W, 1)[0] ?? '';
  const full = bs.map((b) => fullText(family, geom, b, !!shared && shared.length > 0));
  let actions: string[];
  if (!bs.length) actions = [screen ? 'Add label' : 'Not used'];
  else if (bs.length === 1) actions = wrapLabel(measure, full[0], TEXT_SIZE.action, 400, CALLOUT_TEXT_W, 2);
  else actions = full.slice(0, 2).map((t) => wrapLabel(measure, t, TEXT_SIZE.action, 400, CALLOUT_TEXT_W, 1)[0] ?? '');
  const more = bs.length > 2 ? `+${bs.length - 2} more` : null;
  return { geom, bindings: bs, name, nameFull: nameText, actions, more, full };
}

const lineH = (size: number) => Math.round(size * 1.25);

/** The base layer of one control, and its overlay (drawn after every control: stick marks and the pressed ring). */
function controlPrims(g: ControlGeom, screen: boolean, compact: boolean, bodyX: number, bodyY: number): { base: Primitive[]; overlay: Primitive[] } {
  const ox = (x: number) => x + bodyX;
  const oy = (y: number) => y + bodyY;
  const out: Primitive[] = [];
  const overlay: Primitive[] = [];
  const c = g.id;
  if (g.well) {
    const { cx, cy, r } = g.well;
    out.push({ k: 'circle', cx: ox(cx), cy: oy(cy), r, fill: 'well', stroke: 'controlStroke', width: 2, control: c, part: 'well' });
    if (screen) {
      // the deadzone ring's radius is deadzone x the well radius; the page sets it (default 0.06)
      overlay.push({ k: 'line', pts: [[ox(cx - r), oy(cy)], [ox(cx + r), oy(cy)]], stroke: 'deadzone', width: 1, control: c, part: 'crosshair' });
      overlay.push({ k: 'line', pts: [[ox(cx), oy(cy - r)], [ox(cx), oy(cy + r)]], stroke: 'deadzone', width: 1, control: c, part: 'crosshair' });
      overlay.push({ k: 'circle', cx: ox(cx), cy: oy(cy), r: r * 0.06, stroke: 'deadzone', width: 1.5, dash: [4, 3], control: c, part: 'deadzone' });
      overlay.push({ k: 'circle', cx: ox(cx), cy: oy(cy), r: 6, fill: 'stickDot', control: c, part: 'dot' });
    }
  } else {
    out.push({ k: 'path', d: shift(g.d, bodyX, bodyY), fill: 'control', stroke: 'controlStroke', width: 2, control: c, part: 'shape' });
  }
  if (g.bar && screen) {
    const b = g.bar;
    out.push({ k: 'rect', x: ox(b.x), y: oy(b.y), w: b.w, h: b.h, rx: 4, fill: 'triggerBar', control: c, part: 'bar', hidden: true });
    const tickY = oy(b.y + b.h / 2);
    out.push({ k: 'line', pts: [[ox(b.x - 4), tickY], [ox(b.x + b.w + 4), tickY]], stroke: 'controlStroke', width: 1.5, control: c, part: 'tick' });
    const left = g.anchor[0] <= g.box.x + g.box.w / 2;
    const size = TEXT_SIZE.value;
    out.push({
      k: 'text',
      x: left ? ox(g.box.x + g.box.w + 8) : ox(g.box.x - 8),
      // in compact mode the trigger's name stands over its value
      y: oy(g.box.y + g.box.h / 2) - (compact ? 0 : lineH(size) / 2),
      lines: ['0.00'],
      size,
      weight: 600,
      role: 'mutedText',
      align: left ? 'left' : 'right',
      lineH: lineH(size),
      control: c,
      part: 'value',
    });
  }
  // on screen a trigger shows its fill bar instead of its name
  if (g.glyph && !(screen && g.kind === 'trigger')) {
    const [gx, gy] = g.glyph.at;
    if (g.glyph.shape) {
      const s = Math.min(g.box.w, g.box.h) * 0.45;
      out.push({ k: 'path', d: glyphPath(g.glyph.shape, ox(gx), oy(gy), s), stroke: 'glyph', width: 2, control: c, part: 'glyph' });
    } else if (g.glyph.text) {
      const size = g.kind === 'bumper' || g.kind === 'trigger' ? TEXT_SIZE.bumper : TEXT_SIZE.glyph;
      out.push({
        k: 'text',
        x: ox(gx),
        y: oy(gy) - lineH(size) / 2,
        lines: [g.glyph.text],
        size,
        weight: 700,
        role: 'glyph',
        align: 'center',
        lineH: lineH(size),
        control: c,
        part: 'glyph',
      });
    }
  }
  if (screen) {
    // The pressed ring: a shape change that shows in grayscale; a 2-unit stroke 3 units out leaves a 2-unit gap
    // between the control and the ring (section 4.2).
    const pad = 3;
    if (g.round) {
      overlay.push({ k: 'circle', cx: ox(g.box.x + g.box.w / 2), cy: oy(g.box.y + g.box.h / 2), r: g.box.w / 2 + pad, stroke: 'ring', width: 2, control: c, part: 'ring', hidden: true });
    } else {
      overlay.push({ k: 'rect', x: ox(g.box.x - pad), y: oy(g.box.y - pad), w: g.box.w + 2 * pad, h: g.box.h + 2 * pad, rx: 8, stroke: 'ring', width: 2, control: c, part: 'ring', hidden: true });
    }
  }
  return { base: out, overlay };
}

/** Moves every coordinate of an absolute path (M, L, H, V, C, A, Z only, as the geometry writes them) by (dx, dy). */
export function shift(d: string, dx: number, dy: number): string {
  if (!dx && !dy) return d;
  const r = (v: number) => String(Math.round(v * 100) / 100);
  return d.replace(/([MLHVCA])([^MLHVCAZ]*)/g, (_m, cmd: string, args: string) => {
    const nums = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    let out: number[];
    switch (cmd) {
      case 'H':
        out = nums.map((v) => v + dx);
        break;
      case 'V':
        out = nums.map((v) => v + dy);
        break;
      case 'A':
        // rx ry rotation large sweep x y
        out = nums.map((v, i) => (i % 7 === 5 ? v + dx : i % 7 === 6 ? v + dy : v));
        break;
      default:
        out = nums.map((v, i) => (i % 2 === 0 ? v + dx : v + dy));
    }
    return cmd + out.map(r).join(' ');
  });
}

type Box = { x: number; y: number; w: number; h: number };

const boxesHit = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function textBox(p: Extract<Primitive, { k: 'text' }>, measure: Measure): Box {
  const w = Math.max(0, ...p.lines.map((l) => measure(l, p.size, p.weight)));
  const x = p.align === 'left' ? p.x : p.align === 'right' ? p.x - w : p.x - w / 2;
  return { x, y: p.y, w, h: p.lines.length * p.lineH };
}

/**
 * Compact mode: where every control's number badge and "+" modifier marker go, in body units.  Each spot is clear of
 * every other control, every glyph and value text, every other spot, and the edges of the view box; the first free candidate
 * wins (face buttons point away from their cluster, other controls outward past their anchor, then above, below, and
 * to either side).  Spots are found for every control of the family, so a badge never moves when another control is
 * bound.  prims: the body and control layers already built (offset by bodyX, bodyY = 0 in compact mode).
 */
function compactSpots(family: FamilyDef, prims: readonly Primitive[], measure: Measure): Map<ControlId, { badge: [number, number]; plus: [number, number] }> {
  const [W, H] = family.viewBox;
  const GAP = 2;
  const textBoxes = prims.filter((p): p is Extract<Primitive, { k: 'text' }> => p.k === 'text').map((p) => textBox(p, measure));
  const plusW = measure('+', TEXT_SIZE.modifier, 700);
  const plusH = lineH(TEXT_SIZE.modifier);
  const taken: Box[] = [];
  const faces = family.controls.filter((g) => g.kind === 'face');
  const fx = faces.reduce((s, g) => s + g.box.x + g.box.w / 2, 0) / (faces.length || 1);
  const fy = faces.reduce((s, g) => s + g.box.y + g.box.h / 2, 0) / (faces.length || 1);
  // beside the control, then one badge further out (past a badge already there)
  const around = (g: ControlGeom, hw: number, hh: number): [number, number][] => {
    const cx = g.box.x + g.box.w / 2;
    const cy = g.box.y + g.box.h / 2;
    const out = g.side === 'left' ? -1 : 1;
    return [0, 2 * BADGE_R + GAP].flatMap((e): [number, number][] => {
      const side = (dir: number): [number, number] => [dir < 0 ? g.box.x - hw - GAP - e : g.box.x + g.box.w + hw + GAP + e, cy];
      return [side(out), [cx, g.box.y - hh - GAP - e], [cx, g.box.y + g.box.h + hh + GAP + e], side(-out)];
    });
  };
  const free = (g: ControlGeom, p: [number, number], hw: number, hh: number): boolean => {
    const b = { x: p[0] - hw, y: p[1] - hh, w: 2 * hw, h: 2 * hh };
    if (b.x < 0 || b.y < 0 || b.x + b.w > W || b.y + b.h > H) return false;
    // a stick click sits inside its stick's well: that well does not count against it
    const well = g.id === 'left_stick_button' ? 'left_stick' : g.id === 'right_stick_button' ? 'right_stick' : null;
    if (family.controls.some((o) => o.id !== g.id && o.id !== well && boxesHit(b, o.box))) return false;
    if (textBoxes.some((t) => boxesHit(b, t))) return false;
    return !taken.some((t) => boxesHit(b, t));
  };
  const pick = (g: ControlGeom, cands: [number, number][], hw: number, hh: number): [number, number] => {
    const p = cands.find((c) => free(g, c, hw, hh)) ?? cands[0];
    taken.push({ x: p[0] - hw, y: p[1] - hh, w: 2 * hw, h: 2 * hh });
    return p;
  };
  const badges = new Map<ControlId, [number, number]>();
  for (const g of family.controls) {
    const cx = g.box.x + g.box.w / 2;
    const cy = g.box.y + g.box.h / 2;
    let first: [number, number];
    if (g.kind === 'face') {
      const ux = cx - fx;
      const uy = cy - fy;
      const len = Math.hypot(ux, uy) || 1;
      const d = g.box.w / 2 + BADGE_R + GAP;
      first = [cx + (ux / len) * d, cy + (uy / len) * d];
    } else {
      const ux = g.anchor[0] - cx;
      const uy = g.anchor[1] - cy;
      const len = Math.hypot(ux, uy) || 1;
      first = [g.anchor[0] + (ux / len) * BADGE_R, g.anchor[1] + (uy / len) * BADGE_R];
    }
    badges.set(g.id, pick(g, [first, ...around(g, BADGE_R, BADGE_R)], BADGE_R, BADGE_R));
  }
  const spots = new Map<ControlId, { badge: [number, number]; plus: [number, number] }>();
  for (const g of family.controls) spots.set(g.id, { badge: badges.get(g.id)!, plus: pick(g, around(g, plusW / 2, plusH / 2), plusW / 2, plusH / 2) });
  return spots;
}

/**
 * Compact mode has no callouts, so the controls without a letter on them get their short name: beside a trigger (over its
 * value), and under Back, Start, Guide, the touchpad, and the D-pad.
 */
function compactNames(family: FamilyDef): Primitive[] {
  const size = TEXT_SIZE.value;
  const h = lineH(size);
  const out: Primitive[] = [];
  const add = (control: ControlId, name: string, x: number, y: number, align: 'left' | 'right' | 'center') =>
    out.push({ k: 'text', x, y, lines: [name], size, weight: 600, role: 'nameText', align, lineH: h, control, part: 'tag' });
  for (const g of family.controls) {
    const { x, y, w, h: gh } = g.box;
    const name = controlName(family, g.id).replace(/ \(.*\)$/, '');
    if (g.kind === 'trigger') add(g.id, name, g.side === 'left' ? x + w + 8 : x - 8, y + gh / 2 - h, g.side === 'left' ? 'left' : 'right');
    else if (g.id === 'back' || g.id === 'start' || g.id === 'guide') add(g.id, name, x + w / 2, y + gh + 3, 'center');
    else if (g.id === 'touchpad') add(g.id, name, x + w / 2, y + gh / 2 - h / 2, 'center');
    else if (g.id === 'dpad_down') add(g.id, 'D-pad', x + w / 2, y + gh + 4, 'center');
  }
  return out;
}

/** The leaders' ways over each drawing, found once (variants share their family's controls). */
const ROUTES = new WeakMap<ControlGeom[], ReturnType<typeof leaderRoutes>>();
function routesFor(family: FamilyDef): ReturnType<typeof leaderRoutes> {
  let r = ROUTES.get(family.controls);
  if (!r) ROUTES.set(family.controls, (r = leaderRoutes(family.controls, family.viewBox[1])));
  return r;
}

/**
 * Builds the diagram for one pad: the body, every control, and one callout per drawn control (the screen always shows
 * them; the PNG only bound ones unless showUnbound).  bindings are this pad's; a binding whose control the family does
 * not draw goes to offDiagram.
 */
export function buildDiagramScene(family: FamilyDef, bindings: readonly Binding[], opts: SceneOptions, measure: Measure): DiagramScene {
  const [bodyW, bodyH] = family.viewBox;
  const groups = new Map<ControlId, Binding[]>();
  const offDiagram: Binding[] = [];
  for (const b of bindings) {
    const g = drawnControl(family, b.control);
    if (!g) {
      offDiagram.push(b);
      continue;
    }
    const list = groups.get(g.id) ?? [];
    list.push(b);
    groups.set(g.id, list);
  }
  const contents = family.controls
    .filter((g) => opts.screen || opts.showUnbound || (groups.get(g.id)?.length ?? 0) > 0)
    .map((g) => calloutContent(family, g, groups.get(g.id) ?? [], opts.screen, measure));

  const bodyX = opts.compact ? 0 : COL_W;
  let bodyY = 0;
  let placed: CalloutOut[] = [];
  let height = bodyH;
  if (!opts.compact) {
    const routes = routesFor(family);
    const inputs = (by: number): CalloutIn[] =>
      contents.map((c) => ({
        key: c.geom.id,
        route: routes.get(c.geom.id)!.map(([x, y]): [number, number] => [x + bodyX, y + by]),
        side: c.geom.side,
        actionLines: Math.min(2, c.actions.length) as 0 | 1 | 2,
        more: !!c.more,
      }));
    const o = { bodyX, bodyW, colW: COL_W, gap: CALLOUT_GAP, top: 0 };
    const first = layoutCallouts(inputs(0), { ...o, bodyH });
    // center the body when the columns are taller than it
    bodyY = Math.round(Math.max(0, (first.height - bodyH) / 2));
    const second = bodyY ? layoutCallouts(inputs(bodyY), { ...o, bodyH: bodyY + bodyH }) : first;
    placed = second.items;
    height = Math.max(second.height, bodyY + bodyH);
  }
  const width = opts.compact ? bodyW : COL_W + bodyW + COL_W;

  const prims: Primitive[] = [];
  family.body.forEach((d, i) => prims.push({ k: 'path', d: shift(d, bodyX, bodyY), fill: i === 0 ? 'body' : 'control', stroke: 'bodyStroke', width: 2, part: 'body' }));
  const layers = family.controls.map((g) => controlPrims(g, opts.screen, opts.compact, bodyX, bodyY));
  for (const l of layers) prims.push(...l.base);
  if (opts.compact) prims.push(...compactNames(family));
  for (const l of layers) prims.push(...l.overlay);

  const byKey = new Map(contents.map((c) => [c.geom.id as string, c]));
  const callouts: SceneCallout[] = [];
  for (const p of placed) {
    const c = byKey.get(p.key)!;
    const unbound = !c.bindings.length;
    const control = c.geom.id;
    const { box } = p;
    prims.push({ k: 'line', pts: p.leader, stroke: 'leader', width: 1.5, control, part: 'leader' });
    prims.push({
      k: 'rect',
      ...box,
      rx: 6,
      fill: unbound ? 'calloutBoxUnbound' : 'calloutBox',
      stroke: unbound ? 'calloutStrokeUnbound' : 'leader',
      width: 1.5,
      ...(unbound ? { dash: [5, 4] } : {}),
      control,
      part: 'callout',
    });
    const left = p.side === 'left';
    const tx = left ? box.x + box.w - 8 : box.x + 8;
    const align = left ? ('right' as const) : ('left' as const);
    const m = CALLOUT_METRICS;
    let y = box.y + m.padY;
    prims.push({ k: 'text', x: tx, y, lines: [c.name], size: TEXT_SIZE.name, weight: 600, role: 'nameText', align, lineH: m.nameH, control, part: 'name' });
    y += m.nameH;
    const actions = c.actions.slice(0, 2);
    prims.push({
      k: 'text',
      x: tx,
      y,
      lines: actions,
      size: unbound ? TEXT_SIZE.placeholder : TEXT_SIZE.action,
      weight: 400,
      role: unbound ? 'mutedText' : 'actionText',
      align,
      lineH: m.actionH,
      control,
      part: 'action',
    });
    y += actions.length * m.actionH;
    if (c.more) {
      prims.push({ k: 'text', x: tx, y, lines: [c.more], size: TEXT_SIZE.more, weight: 600, role: 'mutedText', align, lineH: m.moreH, control, part: 'more' });
    }
    callouts.push({ control, side: p.side, box, leader: p.leader, name: c.nameFull, bindings: c.bindings, full: c.full });
  }

  const compactItems: CompactItem[] = [];
  if (opts.compact) {
    const order = contents
      .filter((c) => c.bindings.length)
      .sort((a, b) => (a.geom.side === b.geom.side ? a.geom.anchor[1] - b.geom.anchor[1] || a.geom.anchor[0] - b.geom.anchor[0] : a.geom.side === 'left' ? -1 : 1));
    const spots = compactSpots(family, prims, measure);
    order.forEach((c, i) => {
      const n = i + 1;
      const [bx, by] = spots.get(c.geom.id)!.badge;
      const size = TEXT_SIZE.badge;
      prims.push({ k: 'circle', cx: bx + bodyX, cy: by + bodyY, r: BADGE_R, fill: 'badge', control: c.geom.id, part: 'badge' });
      prims.push({
        k: 'text',
        x: bx + bodyX,
        y: by + bodyY - lineH(size) / 2,
        lines: [String(n)],
        size,
        weight: 700,
        role: 'badgeText',
        align: 'center',
        lineH: lineH(size),
        control: c.geom.id,
        part: 'badge',
      });
      compactItems.push({ n, control: c.geom.id, lines: c.full.map((t) => `${c.nameFull} · ${t}`) });
    });
    // Section 6.5: a control held as a modifier ("LB + A") gets a small "+" beside it, compact mode only.
    const modifiers = new Set<ControlId>();
    for (const c of order) {
      for (const b of c.bindings) {
        for (const w of b.with ?? []) {
          const g = drawnControl(family, w);
          if (g) modifiers.add(g.id);
        }
      }
    }
    for (const g of family.controls) {
      if (!modifiers.has(g.id)) continue;
      const [px, py] = spots.get(g.id)!.plus;
      const size = TEXT_SIZE.modifier;
      prims.push({
        k: 'text',
        x: px + bodyX,
        y: py + bodyY - lineH(size) / 2,
        lines: ['+'],
        size,
        weight: 700,
        role: 'actionText',
        align: 'center',
        lineH: lineH(size),
        control: g.id,
        part: 'modifier',
      });
    }
  }

  return { width, height, bodyX, bodyY, prims, callouts, compactItems, offDiagram };
}
