// Canvas drawing for the Field widget's route layer (topic kind 'route') and its legend.  Parsing and the plain
// text live in routePlan.ts (shared with the Autos page); this file only draws.  Every step kind has its own SHAPE
// (diamond, star, clock square, flag, checkered flag, pin) besides its color, and text says the rest (numbers, counts,
// labels, the hover tooltip), so color is never the only cue.
import type { ThemeName } from '../lib/theme';
import { readableInk } from './fieldInk';
import { chipBox, drawChipText, fitText, LABEL_MIN_PX } from './fieldText';
import { cornerAnchor, LEGEND_SIDE_INSET, fieldRect, frameHeadingToPedro, fromFrame, toScreen, type Frame, type View } from './fieldView';
import { aroundCands, aroundInto, putCand, ringCands } from './labelCands';
import { Placer, type BoxRect, type Circle } from './placer';
import { auditText } from '../lib/canvasAudit';
import { fmt1, fmtCount, ROUTE_KIND_LABEL, stepState, stepTimeText, type RoutePlanView, type RouteStepView, type StepState } from './routePlan';
import { hatch, uiFont, withAlpha, type Palette, type TokenReader } from '../lib/canvas';

// ------------------------------------------------------------------------------------------------ colors

export interface RouteColors {
  red: string;
  blue: string;
  intake: string;
  score: string;
  wait: string;
  error: string;
  fix: string;
  odo: string;
  /** Text and badge numbers (--text) on badge fills (--panel). */
  text: string;
  panel: string;
  /** The halo behind text and around filled shapes (--bg). */
  halo: string;
  muted: string;
}

/** brand.css "Route and pose source" values, used when a variable is missing. */
const FALLBACK: Record<'dark' | 'light', Omit<RouteColors, 'text' | 'panel' | 'halo' | 'muted'>> = {
  dark: { red: '#ff7b72', blue: '#7cb0ff', intake: '#5fd38c', score: '#ffc94a', wait: '#b0a8c0', error: '#ff9b3d', fix: '#3ddc97', odo: '#ffa24c' },
  light: { red: '#b3261e', blue: '#2a58b8', intake: '#1d6b3f', score: '#7f5700', wait: '#5c566b', error: '#a14800', fix: '#0b6e4b', odo: '#9a4a00' },
};

/** The last colors per token reader (cssVar on screen; an export's reader is new per export, so it never sticks). */
const colorCache = new WeakMap<TokenReader, { key: string; colors: RouteColors }>();

/**
 * The route and pose-source colors: the --route-* and --pose-* tokens read through `read` (cssVar on screen,
 * exportPalette(theme, accent).read in an export), the brand.css values of `theme` where one is missing, and the text,
 * badge, and halo colors from `P`.  Cached per reader, theme, and palette, so the draw loop does not read the tokens
 * every frame.
 */
export function routeColors(P: Palette, read: TokenReader, theme: ThemeName): RouteColors {
  const key = `${theme}|${P.text}|${P.panel}|${P.bg}|${P.muted}`;
  const hit = colorCache.get(read);
  if (hit && hit.key === key) return hit.colors;
  const f = FALLBACK[theme];
  const v = (name: string, fb: string) => read(name).trim() || fb;
  const colors: RouteColors = {
    red: v('--route-red', f.red),
    blue: v('--route-blue', f.blue),
    intake: v('--route-intake', f.intake),
    score: v('--route-score', f.score),
    wait: v('--route-wait', f.wait),
    error: v('--route-error', f.error),
    fix: v('--pose-fix', f.fix),
    odo: v('--pose-odo', f.odo),
    text: P.text,
    panel: P.panel,
    halo: P.bg,
    muted: P.muted,
  };
  colorCache.set(read, { key, colors });
  return colors;
}

/** Mixes two #rrggbb colors (k = 0 -> a, 1 -> b); any other color format switches at the halfway point. */
export function mixColor(a: string, b: string, k: number): string {
  if (k >= 1 || a === b) return b;
  if (k <= 0) return a;
  const pa = hex(a);
  const pb = hex(b);
  if (!pa || !pb) return k < 0.5 ? a : b;
  const c = pa.map((x, i) => Math.round(x + (pb[i] - x) * k));
  return '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('');
}

function hex(c: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((ch) => ch + ch).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

// ------------------------------------------------------------------------------------------------ shapes

type Ctx = CanvasRenderingContext2D;

export function diamondPath(ctx: Ctx, x: number, y: number, d: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - d);
  ctx.lineTo(x + d, y);
  ctx.lineTo(x, y + d);
  ctx.lineTo(x - d, y);
  ctx.closePath();
}

export function starPath(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.47 : r;
    if (i === 0) ctx.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    else ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
  }
  ctx.closePath();
}

/** A rounded square with a clock face (the wait shape). */
export function clockGlyph(ctx: Ctx, x: number, y: number, s: number, color: string, fill: string) {
  ctx.beginPath();
  ctx.roundRect(x - s / 2, y - s / 2, s, s, Math.max(2, s * 0.22));
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  const r = s * 0.28;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.moveTo(x, y - r * 0.7);
  ctx.lineTo(x, y);
  ctx.lineTo(x + r * 0.6, y);
  ctx.stroke();
}

/** A flag on a pole whose foot is at (x, y): plain pennant (park) or checkered (end). */
export function flagGlyph(ctx: Ctx, x: number, y: number, size: number, ink: string, fill: string, checkered: boolean, halo: string) {
  const top = y - size;
  const fw = size * 0.8;
  const fh = size * 0.5;
  ctx.lineCap = 'round';
  // halo so the flag reads on any route line under it
  ctx.strokeStyle = halo;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, top);
  ctx.stroke();
  ctx.strokeRect(x, top, fw, fh);
  ctx.fillStyle = fill;
  ctx.fillRect(x, top, fw, fh);
  if (checkered) {
    ctx.fillStyle = ink;
    const cols = 4;
    const rows = 2;
    const cw = fw / cols;
    const rh = fh / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if ((i + j) % 2 === 0) ctx.fillRect(x + i * cw, top + j * rh, cw, rh);
  }
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, top, fw, fh);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, top);
  ctx.stroke();
}

/** A downward triangle pin whose tip is at (x, y). */
export function pinPath(ctx: Ctx, x: number, y: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - s * 0.5, y - s);
  ctx.lineTo(x + s * 0.5, y - s);
  ctx.closePath();
}

function arrowHead(ctx: Ctx, x: number, y: number, ang: number, size: number) {
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(ang) * size * 0.35, y + Math.sin(ang) * size * 0.35);
  ctx.lineTo(x - size * Math.cos(ang - 0.5), y - size * Math.sin(ang - 0.5));
  ctx.lineTo(x - size * Math.cos(ang + 0.5), y - size * Math.sin(ang + 0.5));
  ctx.closePath();
  ctx.fill();
}

/** A small AprilTag glyph (square in square) centered at (x, y), for the tag-fix pose. */
export function tagGlyph(ctx: Ctx, x: number, y: number, s: number, color: string, fill: string, halo: string) {
  ctx.save();
  ctx.fillStyle = halo;
  ctx.fillRect(x - s / 2 - 1.5, y - s / 2 - 1.5, s + 3, s + 3);
  ctx.fillStyle = color;
  ctx.fillRect(x - s / 2, y - s / 2, s, s);
  const i = s * 0.62;
  ctx.fillStyle = fill;
  ctx.fillRect(x - i / 2, y - i / 2, i, i);
  const d = s * 0.26;
  ctx.fillStyle = color;
  ctx.fillRect(x - i / 2, y - i / 2, d, d);
  ctx.fillRect(x + i / 2 - d, y + i / 2 - d, d, d);
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------ placement

// The one label layout of a frame (placer.ts): route shapes, lines, badges, and labels register there with
// the field's own structure, tile labels, and robot labels, so nothing collides.

/** Label priorities in the frame's placer (higher is placed first; see placer.ts). */
const PRIO = { badge: 60, tag: 58, label: 55, count: 45 } as const;

/** Steps whose shapes are at most this far apart (px) stand at one place: they share one badge ("2, 5, 9"). */
const SAME_PLACE_PX = 6;
/** The most step numbers on one badge; more end in an ellipsis (the hover line names them all). */
const BADGE_NUMBERS = 4;

// ------------------------------------------------------------------------------------------------ route

export interface RouteDrawInput {
  topic: string;
  plan: RoutePlanView;
  /** The plan's frame, else the topic's meta.frame, else the widget's frame (positions and headings are converted). */
  frame: Frame;
  /** Path ink: plan.color, else the alliance color, else the topic or accent color. */
  ink: string;
  /** Footprint when the plan has no robot {w, l} of its own (the widget's effective robot size). */
  robotW: number;
  robotL: number;
  /** The "<route>Step" progress value (undefined or < 0 = not running). */
  current: number | undefined;
  /** 0..1 phase of the current step's pulse, or null (no pulse: reduced motion, or the pulse is over). */
  pulse: number | null;
}

export interface RouteDrawOptions {
  view: View;
  colors: RouteColors;
  placer: Placer;
  /** Step labels (field large enough and labels on). */
  labels: boolean;
  /** Field under about 220 px: smaller shapes, no numbers on drive legs, no counts. */
  small: boolean;
}

/** 'nogo': the project's no-go areas (route sheets list it when they draw one). */
export type LegendKind = 'drive' | 'start' | 'intake' | 'score' | 'wait' | 'park' | 'end' | 'marker' | 'error' | 'nominal' | 'fix' | 'odo' | 'nogo';

/** Something the pointer can hover: a step's shape or badge (the first step of a shared one), or the route's inferred end. */
export interface RouteHit {
  x: number;
  y: number;
  r: number;
  topic: string;
  step: RouteStepView | null;
  /** The tooltip line: "Step 4 · Score 3 at the UP cell · t 6.2–8.0 s". */
  text: string;
}

const DONE_ALPHA = 0.4;

/** The tooltip line for a step. */
export function stepTooltip(step: RouteStepView, state: StepState): string {
  const parts = [`Step ${step.number}`, step.text];
  const t = stepTimeText(step);
  if (t) parts.push(t);
  if (state === 'current') parts.push('now');
  else if (state === 'done') parts.push('done');
  if (step.nominal) parts.push('approximate pose');
  if (step.error) parts.push('flagged by the checker');
  return parts.join(' · ');
}

/** The hover line of the steps that share a place: the current step (else the first) in full, and the others' numbers. */
export function placeTooltip(steps: readonly RouteStepView[], stateOf: (s: RouteStepView) => StepState): string {
  const main = steps.find((s) => stateOf(s) === 'current') ?? steps[0];
  const others = steps.filter((s) => s !== main).map((s) => String(s.number));
  const tip = stepTooltip(main, stateOf(main));
  if (!others.length) return tip;
  return `${tip} · also here: ${others.length === 1 ? 'step' : 'steps'} ${listText(others)}`;
}

/** "5", "5 and 9", "5, 7, and 9". */
function listText(items: readonly string[]): string {
  if (items.length < 3) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/** The step numbers of one badge: "4", "2, 5, 9", "2, 5, 9, 12…". */
export function badgeText(steps: readonly Pick<RouteStepView, 'kind' | 'number'>[]): string {
  const t = steps.map((s) => (s.kind === 'start' ? 'S' : String(s.number)));
  return t.slice(0, BADGE_NUMBERS).join(', ') + (t.length > BADGE_NUMBERS ? '…' : '');
}

/** The items by place: each goes to the first group whose first item is at most SAME_PLACE_PX away, in item order. */
export function byPlace<T extends { x: number; y: number }>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (const it of items) {
    const g = out.find((q) => Math.hypot(q[0].x - it.x, q[0].y - it.y) <= SAME_PLACE_PX);
    if (g) g.push(it);
    else out.push([it]);
  }
  return out;
}

function kindColor(kind: RouteStepView['kind'], ink: string, C: RouteColors): string {
  return kind === 'intake' ? C.intake : kind === 'score' ? C.score : kind === 'wait' ? C.wait : ink;
}

/** Polyline length (in) and the point + direction at a fraction of it, in field inches. */
function along(p: readonly number[], f: number): { x: number; y: number; dx: number; dy: number; len: number } {
  let total = 0;
  for (let i = 2; i < p.length; i += 2) total += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  let want = total * f;
  for (let i = 2; i < p.length; i += 2) {
    const dx = p[i] - p[i - 2];
    const dy = p[i + 1] - p[i - 1];
    const seg = Math.hypot(dx, dy);
    if (seg > 0 && (seg >= want || i === p.length - 2)) {
      const k = Math.min(1, want / seg);
      return { x: p[i - 2] + dx * k, y: p[i - 1] + dy * k, dx, dy, len: total };
    }
    want -= seg;
  }
  return { x: p[0], y: p[1], dx: 1, dy: 0, len: total };
}

/**
 * Draws one route plan.  Order inside the layer: drive lines, footprints, step shapes, then numbered badges and
 * labels (placed so they do not overlap).  Returns the hover targets and the kinds it drew (for the legend).
 */
export function drawRoute(ctx: Ctx, input: RouteDrawInput, o: RouteDrawOptions): { hits: RouteHit[]; kinds: Set<LegendKind> } {
  const { plan, frame, ink, current } = input;
  const { view: v, colors: C, placer, small } = o;
  const S = v.S;
  const hits: RouteHit[] = [];
  const kinds = new Set<LegendKind>();
  const scr = (x: number, y: number) => toScreen(v, ...fromFrame(frame, S, x, y));
  const robotW = plan.robot?.w ?? input.robotW;
  const robotL = plan.robot?.l ?? input.robotL;
  const robotR = (Math.hypot(robotW, robotL) / 2) * v.scale;
  const shape = small ? 5 : 7.5; // half-size of the step shapes, px
  const badgeR = small ? 7 : 8.5;
  const steps = plan.steps;
  const stateOf = (s: RouteStepView) => stepState(s.index, current);
  const alphaOf = (s: RouteStepView) => (stateOf(s) === 'done' ? DONE_ALPHA : 1);

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // ---- footprint helper (pose in the plan frame)
  const footprint = (pose: readonly number[], style: { color: string; fill?: number; dash?: number[]; width: number; alpha: number; heading?: boolean; front?: boolean }) => {
    const [px, py] = fromFrame(frame, S, pose[0], pose[1]);
    const h = frameHeadingToPedro(frame, pose[2] ?? 0);
    const c = Math.cos(h);
    const s = Math.sin(h);
    const hl = robotL / 2;
    const hw = robotW / 2;
    const corner = (f: number, l: number) => toScreen(v, px + f * c - l * s, py + f * s + l * c);
    const pts = [corner(hl, hw), corner(hl, -hw), corner(-hl, -hw), corner(-hl, hw)];
    ctx.save();
    ctx.globalAlpha = style.alpha;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    if (style.fill) {
      ctx.fillStyle = withAlpha(style.color, style.fill);
      ctx.fill();
    }
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.setLineDash(style.dash ?? []);
    ctx.stroke();
    ctx.setLineDash([]);
    if (style.front) {
      ctx.lineWidth = style.width + 1.5;
      ctx.beginPath();
      ctx.moveTo(...pts[0]);
      ctx.lineTo(...pts[1]);
      ctx.stroke();
    }
    if (style.heading) {
      const [sx, sy] = toScreen(v, px, py);
      const [ex, ey] = toScreen(v, px + c * hl * 0.85, py + s * hl * 0.85);
      ctx.lineWidth = 2;
      ctx.fillStyle = style.color;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      arrowHead(ctx, ex, ey, Math.atan2(ey - sy, ex - sx), 6);
      placer.block(ex, ey, 4);
    }
    ctx.restore();
    // labels would rather not cover a footprint (a soft area: they may when there is no other room)
    placer.soft(...toScreen(v, px, py), robotR, 1);
  };

  // ---- 1. drive lines with direction arrows (registered in the placer: labels and badges keep off them)
  for (const s of steps) {
    if (s.kind !== 'drive' || !s.path || s.path.length < 4) continue;
    kinds.add('drive');
    const a = alphaOf(s);
    ctx.globalAlpha = a;
    const pts: number[] = [];
    ctx.beginPath();
    for (let i = 0; i + 1 < s.path.length; i += 2) {
      const [x, y] = scr(s.path[i], s.path[i + 1]);
      pts.push(x, y);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    placer.path(pts, false, 0.7);
    if (s.error) {
      kinds.add('error');
      ctx.strokeStyle = withAlpha(C.error, 0.7);
      ctx.lineWidth = 8;
      ctx.setLineDash([]);
      ctx.stroke();
    }
    ctx.strokeStyle = ink;
    ctx.lineWidth = small ? 2.5 : 3;
    ctx.setLineDash(s.nominal ? [4, 6] : [10, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = ink;
    const head = small ? 7 : 9;
    const end = along(s.path, 1);
    const marks = end.len > 24 ? [0.5, 1] : [1];
    for (const f of marks) {
      const p = f === 1 ? end : along(s.path, f);
      const [x0, y0] = scr(p.x, p.y);
      const [x1, y1] = scr(p.x + p.dx, p.y + p.dy);
      arrowHead(ctx, x0, y0, Math.atan2(y1 - y0, x1 - x0), head);
      placer.block(x0, y0, head * 0.6);
    }
  }
  ctx.globalAlpha = 1;

  // ---- 2. footprints
  let parkPose: readonly number[] | null = null;
  for (const s of steps) {
    if (!s.pose) continue;
    const a = alphaOf(s);
    if (s.kind === 'start') {
      footprint(s.pose, { color: ink, fill: 0.14, width: 2, alpha: a, heading: true, dash: s.nominal ? [5, 4] : undefined });
    } else if (s.kind === 'intake') {
      footprint(s.pose, { color: C.intake, width: 1.5, alpha: a * 0.6, dash: [4, 4] });
    } else if (s.kind === 'score') {
      footprint(s.pose, { color: C.score, width: 1.5, alpha: a * 0.6, dash: s.nominal ? [4, 4] : undefined });
    } else if (s.kind === 'park') {
      parkPose = s.pose;
      footprint(s.pose, { color: ink, width: 3, alpha: a, dash: [9, 4], front: true });
    } else if (s.kind === 'end') {
      footprint(s.pose, { color: ink, width: 3, alpha: a, dash: [9, 4], front: true });
    }
  }
  const endPose = plan.endPose;
  const inferredEnd = !plan.hasExplicitEnd && endPose;
  let endAtPark = false;
  if (inferredEnd && endPose) {
    endAtPark = !!parkPose && Math.hypot(parkPose[0] - endPose[0], parkPose[1] - endPose[1]) < 0.5;
    if (!endAtPark) footprint(endPose, { color: ink, width: 3, alpha: 1, dash: [9, 4], front: true });
  }

  // A word tag beside a flag ("End", "Park"): right of the pennant, else left of the pole, else under its foot.
  const tagFont = uiFont(LABEL_MIN_PX, 700);
  const flagTag = (text: string, x: number, y: number, fs: number, alpha: number) => {
    const b = chipBox(ctx, tagFont, text, 4, 1);
    const top = y - fs - 1;
    const cands = placer.list();
    putCand(cands, 0, x + fs * 0.8 + 3, top);
    putCand(cands, 1, x - b.w - 4, top);
    putCand(cands, 2, x + 4, y + 2);
    putCand(cands, 3, x - b.w - 4, y - b.h / 2);
    putCand(cands, 4, x + fs * 0.8 + 3, top - b.h - 2);
    putCand(cands, 5, x - b.w / 2, y + b.h + 4);
    cands.length = 6;
    placer.label({
      prio: PRIO.tag,
      w: b.w,
      h: b.h,
      text: b.text,
      em: LABEL_MIN_PX,
      group: 'route:tag',
      cands,
      lineCost: 0.4,
      softCost: 0.2,
      maxCost: 3,
      draw: (box) => drawChipText(ctx, text, box, { font: tagFont, color: alpha < 1 ? C.muted : C.text, bg: C.panel, border: ink, padX: 4, padY: 1, radius: 4, src: 'route:tag', alpha }),
    });
  };

  // ---- 3. step shapes (and the obstacles the badges must avoid)
  const shapeAt: (Circle | null)[] = [];
  const textRows: { x: number; y: number; r: number; text: string; color: string; alpha: number }[] = [];
  for (const s of steps) {
    const a = alphaOf(s);
    ctx.globalAlpha = a;
    let at: Circle | null = null;
    const pose = s.pose;
    const [sx, sy] = pose ? scr(pose[0], pose[1]) : s.anchor ? scr(s.anchor[0], s.anchor[1]) : [NaN, NaN];
    if (s.nominal) kinds.add('nominal');
    switch (s.kind) {
      case 'start':
        kinds.add('start');
        if (pose) at = { x: sx, y: sy, r: Math.min(robotR, 14) };
        break;
      case 'intake': {
        kinds.add('intake');
        if (s.target) {
          const [tx, ty] = scr(s.target[0], s.target[1]);
          const rr = Math.max(small ? 5 : 8, 4 * v.scale);
          ctx.strokeStyle = C.intake;
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(tx, ty, rr, 0, Math.PI * 2);
          ctx.stroke();
          if (pose && Math.hypot(tx - sx, ty - sy) > rr + shape + 4) {
            ctx.lineWidth = 1.5;
            ctx.setLineDash([2, 4]);
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(tx, ty);
            ctx.stroke();
            placer.line(sx, sy, tx, ty, 0.5);
          }
          ctx.setLineDash([]);
          placer.block(tx, ty, Math.min(rr, 10));
        }
        if (pose) {
          diamondPath(ctx, sx, sy, shape + 1.5);
          ctx.fillStyle = s.nominal ? C.panel : C.intake;
          ctx.fill();
          ctx.strokeStyle = s.nominal ? C.intake : C.halo;
          ctx.lineWidth = 1.5;
          if (s.nominal) ctx.setLineDash([3, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
          at = { x: sx, y: sy, r: shape + 2 };
          if (!small && s.count != null) textRows.push({ x: sx, y: sy, r: shape + 2, text: `+${fmtCount(s.count)}`, color: C.intake, alpha: a });
        }
        break;
      }
      case 'score': {
        kinds.add('score');
        if (pose && s.target) {
          const [tx, ty] = scr(s.target[0], s.target[1]);
          const d = Math.hypot(tx - sx, ty - sy);
          if (d > shape * 2) {
            const ux = (tx - sx) / d;
            const uy = (ty - sy) / d;
            ctx.strokeStyle = C.score;
            ctx.fillStyle = C.score;
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(sx + ux * (shape + 3), sy + uy * (shape + 3));
            ctx.lineTo(tx - ux * 4, ty - uy * 4);
            ctx.stroke();
            ctx.setLineDash([]);
            arrowHead(ctx, tx, ty, Math.atan2(uy, ux), small ? 7 : 9);
            placer.line(sx + ux * (shape + 3), sy + uy * (shape + 3), tx - ux * 4, ty - uy * 4, 0.7);
            placer.block(tx, ty, small ? 5 : 6);
          }
        }
        if (pose) {
          starPath(ctx, sx, sy, shape + 3);
          ctx.fillStyle = s.nominal ? C.panel : C.score;
          ctx.fill();
          ctx.strokeStyle = s.nominal ? C.score : C.halo;
          ctx.lineWidth = 1.5;
          if (s.nominal) ctx.setLineDash([3, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
          at = { x: sx, y: sy, r: shape + 3 };
          if (!small && s.count != null) textRows.push({ x: sx, y: sy, r: shape + 3, text: `×${fmtCount(s.count)}`, color: C.score, alpha: a });
        }
        break;
      }
      case 'wait':
        kinds.add('wait');
        if (pose || s.anchor) {
          const size = small ? 11 : 15;
          clockGlyph(ctx, sx, sy, size, C.wait, C.panel);
          at = { x: sx, y: sy, r: size * 0.72 };
          if (!small && s.seconds != null) textRows.push({ x: sx, y: sy, r: size * 0.72, text: `${fmt1(s.seconds)} s`, color: C.wait, alpha: a });
        }
        break;
      case 'park':
        kinds.add('park');
        if (pose) {
          const fs = small ? 12 : 16;
          // A plain pennant (the end is checkered); its "Park" tag says it in words where there is room.
          flagGlyph(ctx, sx, sy, fs, ink, C.panel, false, C.halo);
          if (!small) flagTag('Park', sx, sy, fs, a);
          at = { x: sx + fs * 0.3, y: sy - fs * 0.5, r: fs * 0.62 };
        }
        break;
      case 'end':
        kinds.add('end');
        if (pose) {
          at = endFlag(ctx, sx, sy, ink, C, small);
          if (!small) flagTag('End', sx, sy, 16, a);
        }
        break;
      case 'marker':
        kinds.add('marker');
        if (pose) {
          const ps = small ? 9 : 12;
          pinPath(ctx, sx, sy, ps);
          ctx.fillStyle = ink;
          ctx.fill();
          ctx.strokeStyle = C.halo;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          at = { x: sx, y: sy - ps * 0.6, r: ps * 0.6 };
        }
        break;
      case 'drive':
        break;
    }
    if (s.error && at) {
      kinds.add('error');
      ctx.strokeStyle = C.error;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(at.x, at.y, at.r + 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (at) placer.block(at.x, at.y, s.error ? at.r + 5 : at.r);
    shapeAt.push(at);
  }
  ctx.globalAlpha = 1;
  if (inferredEnd && endPose) {
    if (!endAtPark) kinds.add('end');
    const [ex, ey] = scr(endPose[0], endPose[1]);
    const at = endFlag(ctx, ex, ey, ink, C, small, !endAtPark);
    placer.block(at.x, at.y, at.r);
    if (!small) flagTag('End', ex, ey, 16, 1);
    hits.push({ x: at.x, y: at.y, r: Math.max(10, at.r), topic: input.topic, step: null, text: `End of route at (${fmt1(endPose[0])}, ${fmt1(endPose[1])})` });
  }

  // ---- 4. current-step pulse (under the badges)
  steps.forEach((s, i) => {
    if (stateOf(s) !== 'current') return;
    const at = shapeAt[i] ?? (s.anchor ? toCircle(scr(s.anchor[0], s.anchor[1]), 6) : null);
    if (!at) return;
    const col = kindColor(s.kind, ink, C);
    if (input.pulse != null) {
      const p = input.pulse;
      ctx.save();
      ctx.globalAlpha = (1 - p) * 0.85;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(at.x, at.y, at.r + 4 + p * 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // the static highlight (also the whole effect under reduced motion): a double ring around the shape
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(at.x, at.y, at.r + 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  });

  // ---- 5. counts ("+3", "×4", "2.0 s") beside their shapes, on small chips (the step's hover tooltip has them too)
  if (textRows.length) {
    const font = uiFont(LABEL_MIN_PX, 700);
    for (const rows of byPlace(textRows)) {
      // the counts of one place on one chip, each once ("×3, ×2")
      const t = { ...rows[0], text: [...new Set(rows.map((r) => r.text))].join(', '), alpha: Math.max(...rows.map((r) => r.alpha)) };
      const b = chipBox(ctx, font, t.text, 3, 0);
      const color = readableInk(t.color, C.panel, C.text);
      // below, right, left, and above the shape, then its corners: beside the shape or not at all
      const cands = placer.list();
      putCand(cands, 0, t.x - b.w / 2, t.y + t.r + 2);
      putCand(cands, 1, t.x + t.r + 3, t.y - b.h / 2);
      putCand(cands, 2, t.x - t.r - 3 - b.w, t.y - b.h / 2);
      putCand(cands, 3, t.x - b.w / 2, t.y - t.r - 2 - b.h);
      cands.length = Math.min(8, aroundInto(cands, 4, t.x, t.y, t.r, b.w, b.h, 3, 4));
      placer.label({
        prio: PRIO.count,
        w: b.w,
        h: b.h,
        text: b.text,
        em: LABEL_MIN_PX,
        group: 'route:count',
        cands,
        lineCost: 0.4,
        softCost: 0.2,
        maxCost: 3,
        draw: (box) => drawChipText(ctx, t.text, box, { font, color: t.alpha < 1 ? C.muted : color, bg: C.panel, padX: 3, padY: 0, radius: 4, src: 'route:count' }),
      });
    }
  }

  // ---- 6. numbered badges (S for the start), the "!" badges, and the hover targets.  Steps at one place share one
  // badge.  Each badge goes to the free spot nearest its shape or leg (a thin leader line ties a far one to it); a
  // badge with no free spot is left out (the shape's hover tooltip still names the step).
  const badgeAt = (
    text: string,
    cx: number,
    cy: number,
    baseR: number,
    ring: string,
    o2: { prio: number; current: boolean; alpha: number; textColor?: string; from?: Circle; placed?: (x: number, y: number, r: number) => void; dropped?: () => void },
  ) => {
    ctx.font = badgeFont();
    // a circle for one number, a pill as high as it for the numbers of a shared place
    const tw = ctx.measureText(text).width;
    const pill = text.includes(',');
    const r = pill ? baseR : Math.max(baseR, tw / 2 + 3);
    const hw = pill ? tw / 2 + 6 : r;
    const from = o2.from;
    placer.label({
      prio: o2.prio,
      round: !pill,
      w: 2 * hw,
      h: 2 * r,
      cands: pill && from ? aroundCands(from.x, from.y, Math.max(from.r, 8), 2 * hw, 2 * r, 3, placer) : ringCands(cx, cy, r, 3, placer),
      lineCost: 0.6,
      softCost: 0.3,
      // a badge on the route's own line is better than no number
      maxCost: Infinity,
      leader: from ? [from.x, from.y] : undefined,
      draw: (box) => {
        const x = box.x + hw;
        const y = box.y + r;
        ctx.save();
        ctx.globalAlpha = o2.alpha;
        ctx.setLineDash([]);
        if (from) {
          // to the nearest point on the badge's middle line (its center when it is a circle)
          const px = Math.max(box.x + r, Math.min(from.x, box.x + box.w - r));
          const d = Math.hypot(px - from.x, y - from.y);
          if (d > from.r + r + 6) {
            const ux = (px - from.x) / d;
            const uy = (y - from.y) / d;
            ctx.globalAlpha = o2.alpha * 0.8;
            ctx.strokeStyle = C.muted;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(from.x + ux * from.r, from.y + uy * from.r);
            ctx.lineTo(px - ux * r, y - uy * r);
            ctx.stroke();
            ctx.globalAlpha = o2.alpha;
          }
        }
        ctx.globalAlpha = 1;
        badge(ctx, x, y, r, text, ring, C, o2.current, o2.textColor, o2.alpha, hw);
        ctx.restore();
      },
      placed: (box) => {
        if (box) o2.placed?.(box.x + hw, box.y + r, hw);
        else o2.dropped?.();
      },
    });
  };
  const errR = small ? 6 : 6.5;
  // where each step's number belongs: the middle of a leg, or the point a shape stands on
  const spots: { x: number; y: number; step: RouteStepView; at: Circle | null }[] = [];
  steps.forEach((s, i) => {
    const xy = s.kind === 'drive' ? s.anchor : (s.pose ?? s.anchor);
    if (!xy) return;
    const [x, y] = scr(xy[0], xy[1]);
    spots.push({ x, y, step: s, at: shapeAt[i] });
  });
  const isDrive = (p: { step: RouteStepView }) => p.step.kind === 'drive';
  for (const group of [...byPlace(spots.filter((p) => !isDrive(p))), ...byPlace(spots.filter(isDrive))]) {
    const here = group.map((p) => p.step);
    const cur = here.find((q) => stateOf(q) === 'current');
    const s = cur ?? here[0];
    const at = group.find((p) => p.at)?.at ?? null;
    const a = here.every((q) => stateOf(q) === 'done') ? DONE_ALPHA : 1;
    const col = kindColor(s.kind, ink, C);
    const tip = placeTooltip(here, stateOf);
    const error = here.some((q) => q.error);
    // the same for every step, so the numbers stay where they are while the robot works through the route
    const prio = PRIO.badge;
    const text = badgeText(here);
    const placed = (x: number, y: number, r: number) => {
      hits.push({ x, y, r: r + 2, topic: input.topic, step: s, text: tip });
      if (error) badgeAt('!', x + r + errR + 1, y, errR, C.error, { prio: prio - 1, current: false, alpha: a, textColor: C.error });
    };
    // No room for the number: a flagged step still gets its "!" (the amber glow must not be the only cue).
    const dropped = (x: number, y: number) => () => {
      if (error) badgeAt('!', x, y, errR, C.error, { prio: prio - 1, current: false, alpha: a, textColor: C.error });
    };
    if (s.kind === 'drive') {
      const { x: mx, y: my } = group[0];
      hits.push({ x: mx, y: my, r: 10, topic: input.topic, step: s, text: tip });
      // beside the line (not on the middle arrow): offset to the left of travel
      let nx = 0;
      let ny = -1;
      if (s.path) {
        const p = along(s.path, 0.5);
        const [x0, y0] = scr(p.x, p.y);
        const [x1, y1] = scr(p.x + p.dx, p.y + p.dy);
        const d = Math.hypot(x1 - x0, y1 - y0) || 1;
        nx = (y1 - y0) / d;
        ny = -(x1 - x0) / d;
      }
      if (small) {
        // Tiny fields: no numbers on drive legs, but a flagged leg keeps its "!" so the amber glow is not the only cue.
        if (error) badgeAt('!', mx + nx * (errR + 4), my + ny * (errR + 4), errR, C.error, { prio, current: false, alpha: a, textColor: C.error });
        continue;
      }
      badgeAt(text, mx + nx * (badgeR + 5), my + ny * (badgeR + 5), badgeR, col, {
        prio,
        current: !!cur,
        alpha: a,
        from: { x: mx, y: my, r: 0 },
        placed,
        dropped: dropped(mx + nx * (errR + 4), my + ny * (errR + 4)),
      });
      continue;
    }
    const base = at ?? toCircle([group[0].x, group[0].y], 4);
    hits.push({ x: base.x, y: base.y, r: Math.max(10, base.r + 3), topic: input.topic, step: s, text: tip });
    const off = base.r + badgeR + 2;
    badgeAt(text, base.x + off * 0.72, base.y - off * 0.72, badgeR, col, {
      prio,
      current: !!cur,
      alpha: a,
      from: base,
      placed,
      dropped: dropped(base.x + (base.r + errR + 2) * 0.72, base.y - (base.r + errR + 2) * 0.72),
    });
  }

  // ---- 7. labels right beside the shapes on chips, only where they fit there: a name farther off would look like the
  // name of something else (the hover tooltip and the route card have them too).  One place says each name once.
  if (o.labels) {
    const font = uiFont(LABEL_MIN_PX, 600);
    const named: { x: number; y: number; text: string }[] = [];
    steps.forEach((s, i) => {
      if (s.kind === 'drive' && !s.label) return;
      const text = s.kind === 'marker' ? s.label ?? 'Marker' : s.label;
      if (!text) return;
      const at = shapeAt[i] ?? (s.anchor ? toCircle(scr(s.anchor[0], s.anchor[1]), 6) : null);
      if (!at) return;
      if (named.some((q) => q.text === text && Math.hypot(q.x - at.x, q.y - at.y) <= SAME_PLACE_PX)) return;
      named.push({ x: at.x, y: at.y, text });
      const t = fitText(ctx, text, 220, font);
      if (!t) return;
      const b = chipBox(ctx, font, t, 4, 1);
      // right of the shape first, then left, below, above, and the corners
      const ac = aroundCands(at.x, at.y, at.r, b.w, b.h, 4, placer);
      const a0 = ac[0];
      const a1 = ac[1];
      ac[0] = ac[2];
      ac[1] = ac[3];
      ac[2] = a1;
      ac[3] = a0;
      ac.length = 8;
      const state = stateOf(s);
      const edge = withAlpha(kindColor(s.kind, ink, C), 0.6);
      placer.label({
        prio: PRIO.label,
        w: b.w,
        h: b.h,
        text: b.text,
        em: LABEL_MIN_PX,
        group: 'route:label',
        cands: ac,
        lineCost: 0.5,
        softCost: 0.4,
        maxCost: 3,
        draw: (box) =>
          drawChipText(ctx, t, box, { font, color: state === 'done' ? C.muted : C.text, bg: C.panel, border: edge, padX: 4, padY: 1, radius: 5, src: 'route:label', alpha: state === 'done' ? 0.5 : 1 }),
      });
    });
  }
  ctx.restore();
  return { hits, kinds };
}

function toCircle([x, y]: [number, number], r: number): Circle {
  return { x, y, r };
}

/** Badge text: never under the smallest label size (the circle grows to fit it). */
const badgeFont = () => uiFont(LABEL_MIN_PX, 800);

/**
 * A circular badge (a pill when `hw`, half its width, is more than r): opaque panel fill, colored ring, --text number (AA as text: --text on --panel).  A done step's
 * badge (alpha < 1) fades its ring and shows its number in --muted, so the number stays readable and nothing under the
 * badge shows through.
 */
function badge(ctx: Ctx, x: number, y: number, r: number, text: string, ring: string, C: RouteColors, current: boolean, textColor = C.text, alpha = 1, hw = r) {
  const a0 = ctx.globalAlpha;
  ctx.beginPath();
  if (hw > r) ctx.roundRect(x - hw, y - r, 2 * hw, 2 * r, r);
  else ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = C.panel;
  ctx.fill();
  ctx.globalAlpha = a0 * alpha;
  ctx.strokeStyle = ring;
  ctx.lineWidth = current ? 3 : 2;
  ctx.stroke();
  ctx.globalAlpha = a0;
  ctx.font = badgeFont();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = alpha < 1 ? C.muted : textColor;
  ctx.fillText(text, x, y + 0.5);
  auditText(ctx, text, x, y + 0.5, 'route:badge');
}

/** The end marker: a checkered flag planted at the end pose (the caller places its "End" tag).  Returns its bounds. */
function endFlag(ctx: Ctx, x: number, y: number, ink: string, C: RouteColors, small: boolean, flag = true): Circle {
  const fs = small ? 12 : 16;
  // Without the flag (the route ends where it parks): only the "End" tag beside the park flag.
  if (flag) flagGlyph(ctx, x, y, fs, ink, C.panel, true, C.halo);
  return { x: x + fs * 0.35, y: y - fs * 0.5, r: fs * 0.62 };
}

// ------------------------------------------------------------------------------------------------ legend

const LEGEND_ORDER: LegendKind[] = ['drive', 'start', 'intake', 'score', 'wait', 'park', 'end', 'marker', 'nominal', 'error', 'fix', 'odo', 'nogo'];
const LEGEND_TEXT: Record<LegendKind, string> = {
  ...ROUTE_KIND_LABEL,
  nominal: 'Approximate',
  error: 'Flagged',
  fix: 'Tag fix',
  odo: 'Odometry',
  nogo: 'No-go area',
};

function legendGlyph(ctx: Ctx, k: LegendKind, x: number, y: number, ink: string, C: RouteColors, P: Palette) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (k) {
    case 'drive':
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(x - 8, y);
      ctx.lineTo(x + 4, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ink;
      arrowHead(ctx, x + 8, y, 0, 6);
      break;
    case 'start':
      badge(ctx, x, y, 8, 'S', ink, C, false);
      break;
    case 'intake':
      diamondPath(ctx, x, y, 6);
      ctx.fillStyle = C.intake;
      ctx.fill();
      break;
    case 'score':
      starPath(ctx, x, y, 7);
      ctx.fillStyle = C.score;
      ctx.fill();
      break;
    case 'wait':
      clockGlyph(ctx, x, y, 12, C.wait, C.panel);
      break;
    case 'park':
      flagGlyph(ctx, x - 4, y + 6, 12, ink, C.panel, false, C.panel);
      break;
    case 'end':
      flagGlyph(ctx, x - 4, y + 6, 12, ink, C.panel, true, C.panel);
      break;
    case 'marker':
      pinPath(ctx, x, y + 5, 10);
      ctx.fillStyle = ink;
      ctx.fill();
      break;
    case 'nominal':
      diamondPath(ctx, x, y, 6);
      ctx.strokeStyle = C.text;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 2]);
      ctx.stroke();
      break;
    case 'error':
      badge(ctx, x, y, 8, '!', C.error, C, false, C.error);
      break;
    case 'fix':
      ctx.fillStyle = withAlpha(C.fix, 0.24);
      ctx.fillRect(x - 8, y - 5, 13, 10);
      ctx.strokeStyle = C.fix;
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 8, y - 5, 13, 10);
      tagGlyph(ctx, x + 6, y - 5, 6, C.fix, C.panel, C.panel);
      break;
    case 'odo':
      ctx.strokeStyle = C.odo;
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(x - 5, y - 4, 10, 8);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'nogo':
      // as field/keepOutDraw.ts draws an area that applies: a light fill, the hatch, and a solid outline in --stop
      ctx.beginPath();
      ctx.rect(x - 8, y - 6, 16, 12);
      ctx.fillStyle = withAlpha(P.stop, 0.1);
      ctx.fill();
      ctx.fillStyle = hatch(ctx, P.stop, 0.55);
      ctx.fill();
      ctx.strokeStyle = P.stop;
      ctx.lineWidth = 2;
      ctx.stroke();
      break;
  }
  ctx.restore();
}

function overlaps(a: BoxRect, b: BoxRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * The legend box: one row per kind on the field (and the pose sources), in one or two columns.  Tries the given
 * corners in order and draws at the first where it fits inside the canvas without covering `avoid` boxes.  Draws
 * nothing (and returns null) when it cannot fit, so it never clips.
 */
export function drawLegend(
  ctx: Ctx,
  kinds: Set<LegendKind>,
  ink: string,
  C: RouteColors,
  P: Palette,
  w: number,
  h: number,
  avoid: (BoxRect | null)[],
  /** placer: the frame's label layout (the legend picks its least crowded corner and is registered there); view: the
   *  field, so the legend stays off the tile label bands, and beside the field where there is room; memory: the corner
   *  of the last frame, kept until another is clearly freer. */
  opts: { placer?: Placer; view?: View; memory?: { corner: number } } = {},
): BoxRect | null {
  const items = LEGEND_ORDER.filter((k) => kinds.has(k));
  if (!items.length) return null;
  ctx.save();
  ctx.font = uiFont(11, 600);
  const rowH = 18;
  const pad = 7;
  const glyphW = 22;
  const textW = Math.max(...items.map((k) => ctx.measureText(LEGEND_TEXT[k]).width));
  const colW = glyphW + textW + 8;
  let cols = 1;
  if (items.length * rowH + pad * 2 > h * 0.5) cols = 2;
  const rows = Math.ceil(items.length / cols);
  const bw = cols * colW + pad * 2 - 8;
  const bh = rows * rowH + pad * 2 - 2;
  // A legend that would hide a fifth of the canvas covers the route and robots it explains: leave it out (the
  // Legend tool and a larger card bring it back).
  if (bw * bh > w * h * 0.2) {
    ctx.restore();
    return null;
  }
  // The corners of the canvas (or, with a view, of the field where the tile labels have a band outside it, so the
  // legend never covers them).  With a placer: the least crowded corner (shapes, robots, boxes under it), the order
  // breaking ties; without: the first that fits.
  const v = opts.view;
  const corners: [number, number][] = v
    ? (['tl', 'bl', 'tr', 'br'] as const).map((k): [number, number] => {
        const [ax, ay] = cornerAnchor(v, w, h, k, 8, LEGEND_SIDE_INSET);
        return [k[1] === 'l' ? ax : ax - bw, k[0] === 't' ? ay : ay - bh];
      })
    : [
        [8, 8],
        [8, h - 8 - bh],
      ];
  let box: BoxRect | null = null;
  let bestCost = Infinity;
  let bestCorner = -1;
  corners.forEach(([x, y], i) => {
    const r = { x, y, w: bw, h: bh };
    if (x < 4 || x + bw > w - 4 || y < 4 || y + bh > h - 4) return;
    if (avoid.some((a) => a && overlaps(r, a))) return;
    // off the field whenever it fits there: on it the legend hides zones and pieces
    const onField = v ? overlaps(r, fieldRect(v)) : false;
    const cost = (opts.placer ? opts.placer.areaCost(r) : 0) + i * 0.5 + (onField ? 20 : 0) - (opts.memory?.corner === i ? 2 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      box = r;
      bestCorner = i;
    }
  });
  if (opts.memory) opts.memory.corner = bestCorner;
  if (!box) {
    ctx.restore();
    return null;
  }
  const at: BoxRect = box;
  ctx.fillStyle = withAlpha(P.panel, 0.94);
  ctx.strokeStyle = P.borderStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(at.x, at.y, at.w, at.h, P.radius);
  ctx.fill();
  ctx.stroke();
  items.forEach((k, i) => {
    const col = Math.floor(i / rows);
    const row = i % rows;
    const gx = at.x + pad + col * colW + 10;
    const gy = at.y + pad + row * rowH + rowH / 2 - 1;
    legendGlyph(ctx, k, gx, gy, ink, C, P);
    ctx.font = uiFont(11, 600);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = P.text;
    ctx.fillText(LEGEND_TEXT[k], at.x + pad + col * colW + glyphW, gy + 0.5);
  });
  ctx.restore();
  opts.placer?.box(at, 4);
  return at;
}
