// Canvas painters for the Auto Builder field editor (layers are composed in editorController.ts).  Every color comes
// from the theme (palette(), cssVar(), seriesColor()) at draw time; every meaning has a shape or text as well as a
// color (hatch + outline + name for no-go areas, "!" badges for collisions, numbers in anchors, pins for markers,
// a legend with numbers for the speed colors).
import type { KRobotConfig } from '@shared/protocol';
import { cssVar, seriesColors } from '../../lib/theme';
import { speedColor } from '../../field/fieldInk';
import { fitText } from '../../field/fieldText';
import type { BoxRect } from '../../field/placer';
import { diamondPath } from '../../field/routeShapes';
import { monoFont, uiFont, withAlpha, type Palette } from '../../lib/canvas';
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

/**
 * A chip's text rectangle grown by 1 px on each side: a line that only grazes the glyphs still counts as crossing
 * them (the audit measures the ink, which can start a pixel before the advance box).
 */
export const inkMargin = (r: BoxRect): BoxRect => ({ x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 });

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

// The hatch pattern lives in lib/canvas.ts (the Field widget draws no-go areas with it too).
export { hatch } from '../../lib/canvas';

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
    // small padlock at the lower right, clear of the number
    const lx = x + r * 1.35;
    const ly = y + r * 1.35;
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
  diamondPath(ctx, x, y, d);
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

const SPEED_BAR_W = 96;
const SPEED_BAR_W_COMPACT = 56;

/**
 * The box drawSpeedLegend draws at (x, y), without drawing: the editor reserves it before the field's labels are
 * placed, since the legend (part of the HUD) draws over them.
 */
export function speedLegendBox(ctx: Ctx, x: number, y: number, vMax: number, anchor: LegendAnchor = 'bl', compact = false): BoxRect {
  ctx.save();
  let w: number;
  if (compact) {
    ctx.font = uiFont(10, 600);
    const lw = ctx.measureText('Speed').width;
    ctx.font = monoFont(10, 500);
    w = 6 + lw + 6 + ctx.measureText('0').width + 4 + SPEED_BAR_W_COMPACT + 4 + ctx.measureText(`${Math.round(vMax)} in/s`).width + 6;
  } else {
    ctx.font = uiFont(11, 600);
    w = 8 * 2 + ctx.measureText('Slow').width + 6 + SPEED_BAR_W + 6 + ctx.measureText('Fast').width;
  }
  ctx.restore();
  const h = compact ? 22 : 40;
  return { x: anchor[1] === 'r' ? x - w : x, y: anchor[0] === 'b' ? y - h : y, w, h };
}

/**
 * Speed legend: "Slow", a gradient bar, and "Fast", with "0" and the max (in/s) under the bar's ends.  anchor: the corner
 * of the box at (x, y) ('br' / 'tr': x is its right edge).  Returns its box (speedLegendBox).
 */
export function drawSpeedLegend(ctx: Ctx, x: number, y: number, vMax: number, C: EditorColors, anchor: LegendAnchor = 'bl', compact = false): BoxRect {
  if (compact) return drawSpeedLegendCompact(ctx, x, y, vMax, C, anchor);
  const barW = SPEED_BAR_W;
  const pad = 8;
  const { x: bx, y: by, w, h } = speedLegendBox(ctx, x, y, vMax, anchor);
  ctx.save();
  ctx.font = uiFont(11, 600);
  const maxText = `${Math.round(vMax)} in/s`;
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

type LegendAnchor = 'bl' | 'tl' | 'br' | 'tr';

/** One-row legend for small canvases: "Speed 0 [bar] 67 in/s". */
function drawSpeedLegendCompact(ctx: Ctx, x0: number, y: number, vMax: number, C: EditorColors, anchor: LegendAnchor): BoxRect {
  const barW = SPEED_BAR_W_COMPACT;
  const pad = 6;
  const { x, y: by, w, h } = speedLegendBox(ctx, x0, y, vMax, anchor, true);
  ctx.save();
  ctx.font = uiFont(10, 600);
  const label = 'Speed';
  const lw = ctx.measureText(label).width;
  ctx.font = monoFont(10, 500);
  const maxText = `${Math.round(vMax)} in/s`;
  const zw = ctx.measureText('0').width;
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

export type NoteLine = { text: string; color: string; icon?: 'warn' };
const NOTE_PAD = 9;
const NOTE_LH = 18;
const NOTE_ICON_W = 18;

/** The lines that fit and the box drawNotes would draw at (x, y), or null when nothing fits. */
export function notesLayout(ctx: Ctx, lines: NoteLine[], x: number, y: number, maxW: number): { box: BoxRect; fitted: NoteLine[] } | null {
  if (!lines.length || maxW < 60) return null;
  ctx.save();
  ctx.font = uiFont(12, 600);
  const fitted = lines.map((l) => ({ ...l, text: fitText(ctx, l.text, maxW - NOTE_PAD * 2 - (l.icon ? NOTE_ICON_W : 0)) })).filter((l) => l.text);
  const w = fitted.length ? Math.max(...fitted.map((l) => ctx.measureText(l.text).width + (l.icon ? NOTE_ICON_W : 0))) + NOTE_PAD * 2 : 0;
  ctx.restore();
  if (!fitted.length) return null;
  return { box: { x, y, w, h: fitted.length * NOTE_LH + 10 }, fitted };
}

/**
 * Notes in the top-left corner (tool hints, the flipped-alliance note, trajectory errors), in the UI font, each line
 * cut with an ellipsis to the canvas width.  Returns the box drawn (null when nothing was drawn).
 */
export function drawNotes(ctx: Ctx, lines: NoteLine[], x: number, y: number, maxW: number, C: EditorColors): BoxRect | null {
  const lay = notesLayout(ctx, lines, x, y, maxW);
  if (!lay) return null;
  const { fitted } = lay;
  const { w, h } = lay.box;
  const pad = NOTE_PAD;
  const lh = NOTE_LH;
  const iconW = NOTE_ICON_W;
  ctx.save();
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
