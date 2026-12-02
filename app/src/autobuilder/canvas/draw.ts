// Canvas painters for the Auto Builder field editor (layers are composed in editorController.ts).  Every color comes
// from the theme (palette(), cssVar(), seriesColor()) at draw time; every meaning has a shape or text as well as a
// color (hatch + outline + name for no-go areas, "!" badges for collisions, numbers in anchors, pins for markers,
// a legend with numbers for the speed colors).  Owner: canvas agent.
import type { KRobotConfig } from '@shared/protocol';
import { cssVar, seriesColors } from '../../lib/theme';
import { fitText, speedColor, type BoxRect } from '../../special/fieldView';
import { monoFont, uiFont, withAlpha, type Palette } from '../../special/util';
import { footprintCorners } from '../math/collision';
import { DEG } from '../math/trajectory';

export type Ctx = CanvasRenderingContext2D;
/** Maps a point of the layer's frame (inches) to screen px. */
export type ToScreen = (x: number, y: number) => [number, number];

/** Editor colors of the current theme (read once per frame). */
export interface EditorColors {
  P: Palette;
  ink: string;
  muted: string;
  accent: string;
  halo: string;
  /** Rotation targets (teal). */
  rot: string;
  /** Event markers (apricot). */
  marker: string;
  /** Constraint zones (periwinkle). */
  zone: string;
  /** Point-towards zones and aim points (orchid). */
  aim: string;
  keepOut: string;
  warn: string;
  onWarn: string;
  robot: string;
  live: string;
}

export function editorColors(P: Palette): EditorColors {
  // the series set of the theme on <html> right now (not the cached array, which follows applyTheme)
  const series = seriesColors(typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  const seriesColor = (i: number) => series[i % series.length];
  return {
    P,
    ink: P.text,
    muted: P.muted,
    accent: P.accent,
    halo: P.bg,
    rot: seriesColor(1),
    marker: seriesColor(6),
    zone: seriesColor(5),
    aim: seriesColor(4),
    keepOut: P.stop,
    warn: P.warn,
    onWarn: cssVar('--on-warn') || P.bg,
    robot: P.accent,
    live: cssVar('--pose-fix') || P.go,
  };
}

// ------------------------------------------------------------------------------------------------ primitives

export function pathOf(ctx: Ctx, pts: readonly { x: number; y: number }[] | readonly [number, number][], close = false) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as { x: number; y: number } | [number, number];
    const x = Array.isArray(p) ? p[0] : (p as { x: number }).x;
    const y = Array.isArray(p) ? p[1] : (p as { y: number }).y;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  if (close) ctx.closePath();
}

/** Text with a halo in the background color (readable over any field drawing). */
export function haloText(ctx: Ctx, text: string, x: number, y: number, color: string, halo: string, font = uiFont(11, 600), align: CanvasTextAlign = 'center', base: CanvasTextBaseline = 'middle') {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = base;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = halo;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** Measured box of a halo label centered at (x, y) (for hit-testing and overlap checks). */
export function textBox(ctx: Ctx, text: string, x: number, y: number, font = uiFont(11, 600)): BoxRect {
  ctx.save();
  ctx.font = font;
  const w = ctx.measureText(text).width;
  ctx.restore();
  return { x: x - w / 2 - 3, y: y - 8, w: w + 6, h: 16 };
}

/** Selection / hover halo ring around a round handle. */
export function ring(ctx: Ctx, x: number, y: number, r: number, color: string, width = 2, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function hoverHalo(ctx: Ctx, x: number, y: number, r: number, C: EditorColors) {
  ctx.save();
  ctx.fillStyle = withAlpha(C.accent, 0.28);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const patternCache = new Map<string, CanvasPattern | null>();

/** 45° hatch pattern in `color` (crisp at the device pixel ratio). */
export function hatch(ctx: Ctx, color: string, alpha: number): CanvasPattern | string {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const key = `${color}|${alpha}|${dpr}`;
  let pat = patternCache.get(key);
  if (pat === undefined) {
    const size = Math.round(9 * dpr);
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    pat = null;
    if (g) {
      g.strokeStyle = withAlpha(color, alpha);
      g.lineWidth = 1.6 * dpr;
      g.beginPath();
      // three strokes so the diagonal tiles seamlessly
      g.moveTo(-size, size * 2);
      g.lineTo(size * 2, -size);
      g.moveTo(-size, size);
      g.lineTo(size, -size);
      g.moveTo(0, size * 2);
      g.lineTo(size * 2, 0);
      g.stroke();
      pat = ctx.createPattern(c, 'repeat');
      if (pat && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix().scale(1 / dpr, 1 / dpr));
    }
    if (patternCache.size > 32) patternCache.clear();
    patternCache.set(key, pat);
  }
  return pat ?? withAlpha(color, alpha * 0.5);
}

/** A round "!" badge (collisions): warn fill, dark "!" text, halo. */
export function alertBadge(ctx: Ctx, x: number, y: number, C: EditorColors, r = 8) {
  ctx.save();
  ctx.fillStyle = C.warn;
  ctx.strokeStyle = C.halo;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = C.onWarn;
  ctx.font = uiFont(Math.round(r * 1.5), 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', x, y + 0.5);
  ctx.restore();
}

/** A numbered round badge (auto path order). */
export function numberBadge(ctx: Ctx, x: number, y: number, n: number, fill: string, text: string, halo: string, r = 9) {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = halo;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = text;
  ctx.font = uiFont(n > 9 ? 9 : 11, 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), x, y + 0.5);
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------ path pieces

/** Waypoint anchor: a numbered disc (a square when locked), with a chain badge when linked. */
export function drawAnchor(ctx: Ctx, x: number, y: number, n: number, st: { selected: boolean; hovered: boolean; locked: boolean; linked: boolean; first: boolean; last: boolean; dim?: boolean }, C: EditorColors) {
  const r = 8;
  ctx.save();
  if (st.dim) ctx.globalAlpha = 0.45;
  if (st.hovered) hoverHalo(ctx, x, y, r + 6, C);
  ctx.fillStyle = C.accent;
  ctx.strokeStyle = C.halo;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (st.locked) ctx.roundRect(x - r, y - r, r * 2, r * 2, 2);
  else ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = C.halo;
  ctx.font = uiFont(n > 9 ? 8.5 : 10, 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), x, y + 0.5);
  if (st.selected) ring(ctx, x, y, r + 4, C.ink, 2);
  if (st.linked) {
    // two small linked rings at the upper right
    const bx = x + r * 0.9;
    const by = y - r * 0.9;
    ctx.fillStyle = C.halo;
    ctx.beginPath();
    ctx.arc(bx + 1, by - 1, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(bx - 1.2, by + 0.2, 2.6, 1.8, -0.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(bx + 2.2, by - 2, 2.6, 1.8, -0.6, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (st.locked) {
    // small padlock at the lower right
    const lx = x + r * 0.95;
    const ly = y + r * 0.95;
    ctx.fillStyle = C.halo;
    ctx.beginPath();
    ctx.arc(lx, ly, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.ink;
    ctx.fillRect(lx - 3, ly - 0.5, 6, 4.5);
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(lx, ly - 0.8, 2, Math.PI, 0);
    ctx.stroke();
  }
  ctx.restore();
}

/** Control handle: a small hollow disc on a thin line to its anchor. */
export function drawControl(ctx: Ctx, ax: number, ay: number, x: number, y: number, st: { selected: boolean; hovered: boolean; dim?: boolean }, C: EditorColors) {
  ctx.save();
  if (st.dim) ctx.globalAlpha = 0.45;
  ctx.strokeStyle = C.muted;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(x, y);
  ctx.stroke();
  if (st.hovered) hoverHalo(ctx, x, y, 11, C);
  ctx.fillStyle = st.selected ? C.accent : C.P.panel;
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  if (st.selected) ring(ctx, x, y, 9, C.ink, 1.5);
  ctx.restore();
}

/** Rotation knob: a line from the robot center to a filled disc with a curved-arrow tick. */
export function drawKnob(ctx: Ctx, cx: number, cy: number, kx: number, ky: number, color: string, st: { selected: boolean; hovered: boolean }, C: EditorColors) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(kx, ky);
  ctx.stroke();
  ctx.setLineDash([]);
  if (st.hovered) hoverHalo(ctx, kx, ky, 12, C);
  ctx.fillStyle = color;
  ctx.strokeStyle = C.halo;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(kx, ky, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // a small rotate arrow inside (shape cue)
  ctx.strokeStyle = C.halo;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(kx, ky, 3, -Math.PI * 0.9, Math.PI * 0.4);
  ctx.stroke();
  if (st.selected) ring(ctx, kx, ky, 10, C.ink, 1.5);
  ctx.restore();
}

/** Event marker pin with its tip on the path at (x, y). */
export function drawPin(ctx: Ctx, x: number, y: number, color: string, st: { selected: boolean; hovered: boolean; end?: boolean }, C: EditorColors) {
  const s = st.end ? 9 : 13;
  ctx.save();
  if (st.hovered) hoverHalo(ctx, x, y - s * 0.7, s * 0.9, C);
  ctx.fillStyle = st.end ? C.P.panel : color;
  ctx.strokeStyle = st.end ? color : C.halo;
  ctx.lineWidth = st.end ? 2 : 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x - s * 0.15, y - s * 0.35, x - s * 0.5, y - s * 0.55, x - s * 0.5, y - s * 0.85);
  ctx.arc(x, y - s * 0.85, s * 0.5, Math.PI, 0);
  ctx.bezierCurveTo(x + s * 0.5, y - s * 0.55, x + s * 0.15, y - s * 0.35, x, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  if (!st.end) {
    ctx.fillStyle = C.halo;
    ctx.beginPath();
    ctx.arc(x, y - s * 0.85, s * 0.18, 0, Math.PI * 2);
    ctx.fill();
  }
  if (st.selected) ring(ctx, x, y - s * 0.75, s * 0.75 + 3, C.ink, 1.5);
  ctx.restore();
}

/** Diamond on the path (rotation target position, drag along the path). */
export function drawDiamond(ctx: Ctx, x: number, y: number, color: string, st: { selected: boolean; hovered: boolean }, C: EditorColors, d = 6) {
  ctx.save();
  if (st.hovered) hoverHalo(ctx, x, y, d + 6, C);
  ctx.fillStyle = color;
  ctx.strokeStyle = C.halo;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y - d);
  ctx.lineTo(x + d, y);
  ctx.lineTo(x, y + d);
  ctx.lineTo(x - d, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  if (st.selected) ring(ctx, x, y, d + 4, C.ink, 1.5);
  ctx.restore();
}

/** Zone end handle: a bar across the path with a small square cap. */
export function drawZoneHandle(ctx: Ctx, x: number, y: number, dirRad: number, color: string, st: { selected: boolean; hovered: boolean }, C: EditorColors) {
  const nx = -Math.sin(dirRad);
  const ny = Math.cos(dirRad);
  ctx.save();
  if (st.hovered) hoverHalo(ctx, x, y, 12, C);
  ctx.strokeStyle = C.halo;
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - nx * 10, y - ny * 10);
  ctx.lineTo(x + nx * 10, y + ny * 10);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.strokeStyle = C.halo;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.rect(x + nx * 10 - 3.5, y + ny * 10 - 3.5, 7, 7);
  ctx.fill();
  ctx.stroke();
  if (st.selected) ring(ctx, x, y, 13, C.ink, 1.5);
  ctx.restore();
}

/** Point-towards aim point: a crosshair in a circle. */
export function drawCrosshair(ctx: Ctx, x: number, y: number, color: string, st: { selected: boolean; hovered: boolean }, C: EditorColors) {
  ctx.save();
  if (st.hovered) hoverHalo(ctx, x, y, 14, C);
  for (const [w, c] of [
    [4.5, C.halo],
    [2, color],
  ] as const) {
    ctx.strokeStyle = c;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.moveTo(x - 11, y);
    ctx.lineTo(x - 3, y);
    ctx.moveTo(x + 3, y);
    ctx.lineTo(x + 11, y);
    ctx.moveTo(x, y - 11);
    ctx.lineTo(x, y - 3);
    ctx.moveTo(x, y + 3);
    ctx.lineTo(x, y + 11);
    ctx.stroke();
  }
  if (st.selected) ring(ctx, x, y, 14, C.ink, 1.5);
  ctx.restore();
}

/** A thick translucent stretch along a screen polyline (zones), optionally dashed. */
export function drawStretch(ctx: Ctx, pts: readonly { x: number; y: number }[] | readonly [number, number][], color: string, width: number, alpha: number, dash?: number[]) {
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = withAlpha(color, alpha);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (dash) ctx.setLineDash(dash);
  pathOf(ctx, pts);
  ctx.stroke();
  ctx.restore();
}

/**
 * Trajectory colored by speed: consecutive states grouped into runs of the same color bucket (few stroke calls).
 * `pts` are screen points, `v` their speeds.
 */
export function drawSpeedBand(ctx: Ctx, pts: readonly [number, number][], v: readonly number[], vMax: number, width: number) {
  if (pts.length < 2) return;
  const BUCKETS = 24;
  const bucket = (s: number) => Math.max(0, Math.min(BUCKETS, Math.round((s / (vMax || 1)) * BUCKETS)));
  ctx.save();
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  let k = 0;
  while (k < pts.length - 1) {
    const b = bucket((v[k] + v[k + 1]) / 2);
    let e = k + 1;
    while (e < pts.length - 1 && bucket((v[e] + v[e + 1]) / 2) === b) e++;
    ctx.strokeStyle = speedColor((b / BUCKETS) * vMax, vMax);
    ctx.beginPath();
    ctx.moveTo(pts[k][0], pts[k][1]);
    for (let i = k + 1; i <= e; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
    k = e;
  }
  ctx.restore();
}

/** Speed legend: "Speed" + a gradient bar with "0" and the max (in/s) at its ends.  Returns its box. */
/** anchor: the corner of the box at (x, y) ('br' / 'tr': x is its right edge). */
export function drawSpeedLegend(ctx: Ctx, x: number, y: number, vMax: number, C: EditorColors, anchor: LegendAnchor = 'bl', compact = false): BoxRect {
  if (compact) return drawSpeedLegendCompact(ctx, x, y, vMax, C, anchor);
  const barW = 96;
  const pad = 8;
  ctx.save();
  ctx.font = uiFont(11, 600);
  const maxText = `${Math.round(vMax)} in/s`;
  const w = pad * 2 + ctx.measureText('Slow').width + 6 + barW + 6 + ctx.measureText('Fast').width;
  const h = 40;
  const bx = anchor[1] === 'r' ? x - w : x;
  const by = anchor[0] === 'b' ? y - h : y;
  ctx.fillStyle = withAlpha(C.P.panel, 0.92);
  ctx.strokeStyle = C.P.borderStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx, by, w, h, Math.min(C.P.radius, 8));
  ctx.fill();
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = C.P.text2;
  const ty = by + 13;
  ctx.fillText('Slow', bx + pad, ty);
  const barX = bx + pad + ctx.measureText('Slow').width + 6;
  for (let i = 0; i < barW; i += 2) {
    ctx.fillStyle = speedColor((i / barW) * vMax, vMax);
    ctx.fillRect(barX + i, ty - 4, 2.5, 8);
  }
  ctx.fillStyle = C.P.text2;
  ctx.fillText('Fast', barX + barW + 6, ty);
  ctx.font = monoFont(10, 500);
  ctx.fillStyle = C.P.muted;
  ctx.textAlign = 'left';
  ctx.fillText('0', barX, by + 29);
  ctx.textAlign = 'right';
  ctx.fillText(maxText, barX + barW, by + 29);
  ctx.restore();
  return { x: bx, y: by, w, h };
}

/** One-row legend for small canvases: "Speed 0 [bar] 67 in/s". */
type LegendAnchor = 'bl' | 'tl' | 'br' | 'tr';
function drawSpeedLegendCompact(ctx: Ctx, x: number, y: number, vMax: number, C: EditorColors, anchor: LegendAnchor): BoxRect {
  const barW = 56;
  const pad = 6;
  ctx.save();
  ctx.font = uiFont(10, 600);
  const label = 'Speed';
  const lw = ctx.measureText(label).width;
  ctx.font = monoFont(10, 500);
  const maxText = `${Math.round(vMax)} in/s`;
  const zw = ctx.measureText('0').width;
  const mw = ctx.measureText(maxText).width;
  const w = pad + lw + 6 + zw + 4 + barW + 4 + mw + pad;
  const h = 22;
  if (anchor[1] === 'r') x -= w;
  const by = anchor[0] === 'b' ? y - h : y;
  ctx.fillStyle = withAlpha(C.P.panel, 0.92);
  ctx.strokeStyle = C.P.borderStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, by, w, h, Math.min(C.P.radius, 6));
  ctx.fill();
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const ty = by + h / 2;
  ctx.font = uiFont(10, 600);
  ctx.fillStyle = C.P.text2;
  ctx.fillText(label, x + pad, ty);
  ctx.font = monoFont(10, 500);
  let cx = x + pad + lw + 6;
  ctx.fillText('0', cx, ty);
  cx += zw + 4;
  for (let i = 0; i < barW; i += 2) {
    ctx.fillStyle = speedColor((i / barW) * vMax, vMax);
    ctx.fillRect(cx + i, ty - 3.5, 2.5, 7);
  }
  ctx.fillStyle = C.P.text2;
  ctx.fillText(maxText, cx + barW + 4, ty);
  ctx.restore();
  return { x, y: by, w, h };
}

/**
 * Notes in the top-left corner (tool hints, the flipped-alliance note, trajectory errors), in the UI font, each line
 * cut with an ellipsis to the canvas width.  Returns the box drawn (null when nothing was drawn).
 */
export function drawNotes(ctx: Ctx, lines: { text: string; color: string; icon?: 'warn' }[], x: number, y: number, maxW: number, C: EditorColors): BoxRect | null {
  if (!lines.length || maxW < 60) return null;
  ctx.save();
  ctx.font = uiFont(12, 600);
  const pad = 9;
  const lh = 18;
  const iconW = 18;
  const fitted = lines.map((l) => ({ ...l, text: fitText(ctx, l.text, maxW - pad * 2 - (l.icon ? iconW : 0)) })).filter((l) => l.text);
  if (!fitted.length) {
    ctx.restore();
    return null;
  }
  const w = Math.max(...fitted.map((l) => ctx.measureText(l.text).width + (l.icon ? iconW : 0))) + pad * 2;
  const h = fitted.length * lh + 10;
  ctx.fillStyle = withAlpha(C.P.panel, 0.94);
  ctx.strokeStyle = C.P.borderStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(C.P.radius, 8));
  ctx.fill();
  ctx.stroke();
  fitted.forEach((l, i) => {
    const ty = y + 5 + lh / 2 + i * lh;
    let tx = x + pad;
    if (l.icon) {
      alertBadge(ctx, tx + 6, ty, C, 6.5);
      tx += iconW;
    }
    ctx.font = uiFont(12, 600);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, tx, ty);
  });
  ctx.restore();
  return { x, y, w, h };
}

// ------------------------------------------------------------------------------------------------ robot

export interface FootprintStyle {
  color: string;
  /** Dashed outline, light fill (rotation targets, start/end ghosts). */
  ghost?: boolean;
  alpha?: number;
  /** Draw mechanism points (and their names when `labels`). */
  mechanisms?: boolean;
  labels?: boolean;
  /** px per inch (label decisions). */
  scale: number;
  /** Line width multiplier. */
  weight?: number;
}

/**
 * The robot at a pose: bumper perimeter (incl. bumpers and the tracking offset), the frame inside it when bumpers are
 * set, a heavy front edge, a heading arrow from the tracking point, and the named mechanism points.
 * Coordinates are in the frame of `toScr` (rotation in the same frame).
 */
export function drawFootprint(ctx: Ctx, toScr: ToScreen, robot: KRobotConfig, x: number, y: number, rotationDeg: number, st: FootprintStyle, C: EditorColors) {
  const outer = footprintCorners(robot, x, y, rotationDeg).map((p) => toScr(p.x, p.y));
  const weight = st.weight ?? 1;
  ctx.save();
  ctx.globalAlpha = st.alpha ?? 1;
  ctx.lineJoin = 'round';
  pathOf(ctx, outer, true);
  ctx.fillStyle = withAlpha(st.color, st.ghost ? 0.08 : 0.2);
  ctx.fill();
  ctx.strokeStyle = st.color;
  ctx.lineWidth = 2 * weight;
  if (st.ghost) ctx.setLineDash([5, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  if (robot.bumperIn > 0.05 && !st.ghost) {
    const inner = footprintCorners({ ...robot, bumperIn: 0 }, x, y, rotationDeg).map((p) => toScr(p.x, p.y));
    pathOf(ctx, inner, true);
    ctx.lineWidth = 1;
    ctx.strokeStyle = withAlpha(st.color, 0.7);
    ctx.stroke();
  }
  // front edge (corners 0 = front-left, 3 = front-right)
  ctx.lineWidth = 4 * weight;
  ctx.lineCap = 'round';
  ctx.strokeStyle = st.color;
  ctx.beginPath();
  ctx.moveTo(outer[0][0], outer[0][1]);
  ctx.lineTo(outer[3][0], outer[3][1]);
  ctx.stroke();
  // heading arrow from the tracking point
  const r = rotationDeg * DEG;
  const hl = robot.lengthIn / 2;
  const [sx, sy] = toScr(x, y);
  const [ex, ey] = toScr(x + Math.cos(r) * hl * 0.7, y + Math.sin(r) * hl * 0.7);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(ex, ey);
  ctx.stroke();
  const a = Math.atan2(ey - sy, ex - sx);
  ctx.fillStyle = st.color;
  ctx.beginPath();
  ctx.moveTo(ex + Math.cos(a) * 2, ey + Math.sin(a) * 2);
  ctx.lineTo(ex - 7 * Math.cos(a - 0.45), ey - 7 * Math.sin(a - 0.45));
  ctx.lineTo(ex - 7 * Math.cos(a + 0.45), ey - 7 * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
  // tracking point
  ctx.beginPath();
  ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
  ctx.fill();
  if (st.mechanisms && robot.mechanisms.length) {
    const c = Math.cos(r);
    const s = Math.sin(r);
    const ox = robot.trackingOffset.xIn;
    const oy = robot.trackingOffset.yIn;
    const cx = x - (ox * c - oy * s);
    const cy = y - (ox * s + oy * c);
    for (const m of robot.mechanisms) {
      const mx = cx + m.xIn * c - m.yIn * s;
      const my = cy + m.xIn * s + m.yIn * c;
      const hr = r + m.headingDeg * DEG;
      const [px, py] = toScr(mx, my);
      const [qx, qy] = toScr(mx + Math.cos(hr) * 4, my + Math.sin(hr) * 4);
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(qx, qy);
      ctx.stroke();
      ctx.fillStyle = C.ink;
      ctx.strokeStyle = C.halo;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, py - 4);
      ctx.lineTo(px + 4, py);
      ctx.lineTo(px, py + 4);
      ctx.lineTo(px - 4, py);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (st.labels && st.scale * Math.max(robot.widthIn, robot.lengthIn) > 70) {
        const t = fitText(ctx, m.name, 90);
        haloText(ctx, t, px, py - 10, C.ink, C.halo, uiFont(10, 600));
      }
    }
  }
  ctx.restore();
}
