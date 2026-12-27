// Mechanism view: a KineticMechanismView tree laid out from its State slots, drawn as shapes, and its errors.
import type { MechanismViewMeta } from '../../../shared/protocol.ts';
import { clamp } from '../../lib/num.ts';
import { rollerDirection, type Box, type Drawing, type Range, type Shape, type Tone } from './mechanismDrawing.ts';
import { num } from './mechanismView.ts';

export interface TreePart {
  name: string;
  type: 'ligament' | 'wheel';
  /** Measured, canvas units (origin bottom left, y up). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** wheels: the radius; ligaments: the drawn length. */
  len: number;
  /** ligaments: the angle relative to the parent (deg). */
  ang: number;
  color?: string;
  weight?: number;
  /** The ghost (a target set on this part or a part above it), canvas units; null when none. */
  ghost: { x1: number; y1: number; x2: number; y2: number } | null;
  targetLen: number | null;
  targetAng: number | null;
  /** wheels: speed and target speed (null = not set). */
  speed: number | null;
  targetSpeed: number | null;
}

export interface TreeLayout {
  parts: TreePart[];
  roots: { name: string; x: number; y: number }[];
  /** The canvas (meta w and h, else the drawing's extent). */
  w: number;
  h: number;
  units: string;
}

/**
 * Lays out a KineticMechanismView tree: four State slots per ligament and wheel in node order (roots have none);
 * a missing, null, or NaN slot means "not set": the node's own length and angle are drawn and no target.  Angles chain
 * (a ligament on a ligament is relative to its parent's direction; on a root, to +x).  A node whose parent is unknown
 * or comes after it is skipped, so a malformed tree never throws.
 */
export function layoutTree(meta: MechanismViewMeta, state: unknown): TreeLayout {
  const s = Array.isArray(state) ? state : [];
  const at = new Map<string, { x: number; y: number; dir: number; gx: number; gy: number; gdir: number; ghost: boolean }>();
  const parts: TreePart[] = [];
  const roots: TreeLayout['roots'] = [];
  let slot = 0;
  let maxX = 0;
  let maxY = 0;
  const see = (x: number, y: number) => {
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const n of meta.nodes) {
    if (n.type === 'root') {
      const x = n.x ?? 0;
      const y = n.y ?? 0;
      at.set(n.name, { x, y, dir: 0, gx: x, gy: y, gdir: 0, ghost: false });
      roots.push({ name: n.name, x, y });
      see(x, y);
      continue;
    }
    const base = slot;
    slot += 4;
    const p = n.parent != null ? at.get(n.parent) : undefined;
    if (!p) continue;
    const v = (i: number) => num(s[base + i]);
    if (n.type === 'wheel') {
      const r = Math.abs(n.len);
      parts.push({ name: n.name, type: 'wheel', x1: p.x, y1: p.y, x2: p.x, y2: p.y, len: r, ang: 0, color: n.color, weight: n.weight, ghost: null, targetLen: null, targetAng: null, speed: v(0), targetSpeed: v(2) });
      at.set(n.name, { ...p });
      see(p.x + r, p.y + r);
      continue;
    }
    const len = v(0) ?? n.len;
    const ang = v(1) ?? n.ang;
    const tLen = v(2);
    const tAng = v(3);
    const dir = p.dir + ang;
    const x2 = p.x + len * Math.cos((dir * Math.PI) / 180);
    const y2 = p.y + len * Math.sin((dir * Math.PI) / 180);
    const ghostOn = p.ghost || tLen != null || tAng != null;
    const gl = tLen ?? len;
    const gdir = p.gdir + (tAng ?? ang);
    const gx2 = p.gx + gl * Math.cos((gdir * Math.PI) / 180);
    const gy2 = p.gy + gl * Math.sin((gdir * Math.PI) / 180);
    parts.push({
      name: n.name,
      type: 'ligament',
      x1: p.x,
      y1: p.y,
      x2,
      y2,
      len,
      ang,
      color: n.color,
      weight: n.weight,
      ghost: ghostOn ? { x1: p.gx, y1: p.gy, x2: gx2, y2: gy2 } : null,
      targetLen: tLen,
      targetAng: tAng,
      speed: null,
      targetSpeed: null,
    });
    at.set(n.name, { x: x2, y: y2, dir, gx: gx2, gy: gy2, gdir, ghost: ghostOn });
    see(x2, y2);
    if (ghostOn) see(gx2, gy2);
  }
  return { parts, roots, w: meta.w > 0 ? meta.w : Math.max(1, maxX * 1.1), h: meta.h > 0 ? meta.h : Math.max(1, maxY * 1.1), units: meta.units };
}

/** A tree's shapes in a pixel box: the canvas fitted inside it (aspect kept, centered), y flipped. */
export function drawTree(layout: TreeLayout, box: Box, auto: Range): Drawing {
  const pad = 6;
  const W = Math.max(1, box.w);
  const H = Math.max(1, box.h);
  const k = Math.max(1e-6, Math.min((W - 2 * pad) / layout.w, (H - 2 * pad) / layout.h));
  const ox = (W - layout.w * k) / 2;
  const oy = (H + layout.h * k) / 2;
  const X = (x: number) => ox + x * k;
  const Y = (y: number) => oy - y * k;
  const shapes: Shape[] = [{ t: 'rect', x: X(0), y: Y(layout.h), w: layout.w * k, h: layout.h * k, tone: 'track', dash: true }];
  for (const p of layout.parts) {
    const tone: Tone = (p.color as Tone | undefined) ?? 'main';
    const w = p.weight ?? (p.type === 'wheel' ? 3 : 6);
    if (p.type === 'wheel') {
      const R = Math.max(3, p.len * k);
      shapes.push({ t: 'circle', cx: X(p.x1), cy: Y(p.y1), r: R, tone, w });
      const hi = Math.max(Math.abs(auto.hi), Math.abs(auto.lo)) || 1;
      if (p.speed != null && rollerDirection(p.speed, hi) !== 0) {
        const sweep = 40 + 260 * clamp(Math.abs(p.speed) / hi, 0, 1);
        shapes.push(p.speed > 0 ? { t: 'arc', cx: X(p.x1), cy: Y(p.y1), r: R + 5, a0: 90, a1: 90 + sweep, w: 3, tone, arrow: 'end' } : { t: 'arc', cx: X(p.x1), cy: Y(p.y1), r: R + 5, a0: 90 - sweep, a1: 90, w: 3, tone, arrow: 'start' });
      }
      if (p.targetSpeed != null) {
        const sweep = 40 + 260 * clamp(Math.abs(p.targetSpeed) / hi, 0, 1);
        shapes.push(p.targetSpeed >= 0 ? { t: 'arc', cx: X(p.x1), cy: Y(p.y1), r: R + 10, a0: 90, a1: 90 + sweep, w: 2, tone: 'ghost', dash: true } : { t: 'arc', cx: X(p.x1), cy: Y(p.y1), r: R + 10, a0: 90 - sweep, a1: 90, w: 2, tone: 'ghost', dash: true });
      }
      continue;
    }
    if (p.ghost) shapes.push({ t: 'line', x1: X(p.ghost.x1), y1: Y(p.ghost.y1), x2: X(p.ghost.x2), y2: Y(p.ghost.y2), w: Math.max(2, w * 0.6), tone: 'ghost', dash: true });
    shapes.push({ t: 'line', x1: X(p.x1), y1: Y(p.y1), x2: X(p.x2), y2: Y(p.y2), w, tone });
  }
  for (const r of layout.roots) shapes.push({ t: 'circle', cx: X(r.x), cy: Y(r.y), r: 4, tone: 'main', w: 2, fill: true });
  return { shapes };
}

/** One line per part with a target: "Stage 12 in, target 15" and its error, for the margin and the details strip. */
export interface PartError {
  name: string;
  value: number;
  target: number;
  error: number;
  units: string;
}

/** The parts of a tree with a target set (length first, then angle; wheels by speed), in node order. */
export function treeErrors(layout: TreeLayout): PartError[] {
  const out: PartError[] = [];
  for (const p of layout.parts) {
    if (p.type === 'wheel') {
      if (p.speed != null && p.targetSpeed != null) out.push({ name: p.name, value: p.speed, target: p.targetSpeed, error: p.targetSpeed - p.speed, units: '' });
      continue;
    }
    if (p.targetLen != null) out.push({ name: p.name, value: p.len, target: p.targetLen, error: p.targetLen - p.len, units: layout.units });
    if (p.targetAng != null) out.push({ name: p.name, value: p.ang, target: p.targetAng, error: p.targetAng - p.ang, units: '°' });
  }
  return out;
}
