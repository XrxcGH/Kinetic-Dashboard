/**
 * The one marker renderer: draws marks (robot/events.ts) on graphs.
 *   - `layoutMarkLabels`: the one collision-aware label layout for mark labels (no second copy anywhere).
 *   - `MARK_KIND_COLORS` / `MARK_KIND_PRIORITY`: how each kind is drawn (a color token with 3:1 on every plot surface in
 *     both themes, and which labels win when they compete for room). A mark is never shown by color alone: it has a
 *     label on the plot (when there is room) and a row with icon plus text in the Events list.
 *   - `planMarkDrawing` (pure: ticks, phase bands, and label boxes through `layoutMarkLabels`) and `marksPlugin`, the
 *     uPlot plugin that draws that plan; `RecordingPlot` (Logs) and `ResponseGraph` (tuning) use it.
 *   - `marksToXMarks`: the adapter that feeds marks to `TimeChart`'s `xMarks` (TimeChart draws them itself, with the
 *     same label layout).
 *
 * Node-importable: the plugin reads the document only while uPlot draws.
 */
import type uPlot from 'uplot';
import type { ChartXMark } from '../widgets/basic/TimeChart';
import { type MarkKind, type Mark, markPhase, PHASE_END_IDS, phaseBands } from './events.ts';

/** One label to place: centered on `x` (pixels), `width` pixels wide. */
export interface MarkLabelInput {
  x: number;
  width: number;
  /** Higher places first when labels compete for room (default 0). Ties go left to right. */
  priority?: number;
}

export interface MarkLabelOptions {
  /** Left and right edges of the drawing area in pixels; labels never cross them. */
  left: number;
  right: number;
  /** Rows of labels stacked above or below the plot (default 2). */
  rows?: number;
  /** Minimum space between two labels in the same row, in pixels (default 4). */
  gap?: number;
}

/** Where one label goes. Labels that did not fit are `shown: false` (list them elsewhere, such as a tooltip). */
export interface MarkLabelPlacement {
  shown: boolean;
  /** Left edge in pixels (meaningful only when shown). */
  left: number;
  /** Row index from 0 (meaningful only when shown). */
  row: number;
}

/**
 * The one collision-aware label layout for marks. Each label is centered on its mark, except near the edges, where it
 * is pushed inside the drawing area (an end label hugs the end, like the axis tick labels). Labels are placed in
 * priority order, then left to right, in the first row where they keep `gap` pixels from every label already there; a
 * label that fits in no row is hidden, never drawn over another. Returns one placement per input, in input order.
 */
export function layoutMarkLabels(labels: readonly MarkLabelInput[], opts: MarkLabelOptions): MarkLabelPlacement[] {
  const rows = Math.max(1, Math.floor(opts.rows ?? 2));
  const gap = Math.max(0, opts.gap ?? 4);
  const out: MarkLabelPlacement[] = labels.map(() => ({ shown: false, left: 0, row: 0 }));
  const span = opts.right - opts.left;
  const order = labels
    .map((_, i) => i)
    .filter((i) => Number.isFinite(labels[i].x) && Number.isFinite(labels[i].width) && labels[i].width >= 0)
    .sort((a, b) => (labels[b].priority ?? 0) - (labels[a].priority ?? 0) || labels[a].x - labels[b].x || a - b);
  // Placed intervals per row, kept sorted by left edge (binary search finds the neighbors).
  const placed: { l: number; r: number }[][] = Array.from({ length: rows }, () => []);
  const fits = (row: { l: number; r: number }[], l: number, r: number): number => {
    let lo = 0;
    let hi = row.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (row[mid].l < l) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && row[lo - 1].r + gap > l) return -1;
    if (lo < row.length && r + gap > row[lo].l) return -1;
    return lo;
  };
  for (const i of order) {
    const { x, width } = labels[i];
    if (!(span >= width)) continue;
    const l = Math.min(Math.max(x - width / 2, opts.left), opts.right - width);
    const r = l + width;
    for (let row = 0; row < rows; row++) {
      const at = fits(placed[row], l, r);
      if (at < 0) continue;
      placed[row].splice(at, 0, { l, r });
      out[i] = { shown: true, left: l, row };
      break;
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the one renderer

/**
 * How each mark kind is drawn on a plot: a color token. Every one has at least 3:1 against the plot surfaces (--bg-2,
 * --panel) in both themes, so a tick is visible without its label (WCAG 1.4.11). Kinds are told apart by their label and
 * the Events list's icon plus text, never by color alone.
 */
export const MARK_KIND_COLORS: Record<MarkKind, string> = {
  practice: 'var(--accent)',
  cue: 'var(--warn)',
  shot: 'var(--go)',
  note: 'var(--text-2)',
  gain: 'var(--series-6)',
  test: 'var(--series-2)',
  robot: 'var(--series-5)',
  diag: 'var(--stop)',
};

/** Which labels are placed first when they compete for room (higher first): faults, then the match, then the rest. */
export const MARK_KIND_PRIORITY: Record<MarkKind, number> = {
  diag: 3,
  practice: 2,
  shot: 1,
  gain: 1,
  test: 1,
  robot: 1,
  cue: 0,
  note: 0,
};

/** The color phase bands are shaded with (their edges are the phase marks' ticks, in the `practice` color). */
export const PHASE_BAND_COLOR = MARK_KIND_COLORS.practice;

/** Labels on a plot are cut to this many characters (with an ellipsis); the Events list always has the whole text. */
export const MARK_LABEL_MAX = 32;

/** `text` cut to `max` characters with an ellipsis, on one line. */
export function shortLabel(text: string, max: number = MARK_LABEL_MAX): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length <= max ? one : one.slice(0, Math.max(1, max - 1)).trimEnd() + '…';
}

/** One mark to draw on a plot, on the plot's own x axis. */
export interface PlotMark {
  t: number;
  /** Text at the top of the plot (cut with `shortLabel`); none for a bare tick (a phase mark, whose band has the text). */
  label?: string;
  /** A color or 'var(--token)' (`MARK_KIND_COLORS`). */
  color: string;
  /** Higher places its label first when labels compete (default 0). */
  priority?: number;
  /** The selected mark (the Events list row the user picked): a solid, wider line and its label first. */
  active?: boolean;
}

/** One shaded span with a text label (a match phase), on the plot's own x axis. */
export interface PlotBand {
  start: number;
  end: number;
  label: string;
  color?: string;
}

/** What `marksPlugin` draws. */
export interface MarkPlotData {
  marks: readonly PlotMark[];
  bands?: readonly PlotBand[];
}

/** Sizes of the label boxes in CSS px (the plugin scales them to the canvas). Matches TimeChart's mark labels. */
export const MARK_FONT_PX = 11;
export const MARK_BOX_H = 15;
export const MARK_PAD_X = 4;

/** The geometry `planMarkDrawing` works in (any unit: the plugin passes canvas pixels). */
export interface MarkPlanArea {
  left: number;
  top: number;
  width: number;
  height: number;
  /** x position of a time on the plot. */
  xOf(t: number): number;
  /** Width of `text` in the label font. */
  measure(text: string): number;
  /** Label box height and inner padding, and the space between boxes (default MARK_BOX_H, MARK_PAD_X, and 4). */
  boxH?: number;
  padX?: number;
  gap?: number;
}

export interface PlannedTick {
  x: number;
  color: string;
  active: boolean;
}

export interface PlannedBand {
  x1: number;
  x2: number;
  color: string;
  /** Position in time order: neighboring bands are shaded a little differently. */
  index: number;
}

export interface PlannedLabel {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
  /** The border color (the mark's or the band's). */
  color: string;
  /** A band label (bottom row) or a mark label (top rows). */
  band: boolean;
}

export interface MarkDrawPlan {
  bands: PlannedBand[];
  ticks: PlannedTick[];
  labels: PlannedLabel[];
}

/**
 * Where everything goes, without drawing: band rectangles and ticks inside the area (marks outside it are left out),
 * mark labels in up to two rows along the top, and band labels in one row along the bottom, all through
 * `layoutMarkLabels` (a label with no room is left out, never drawn over another). A mark label is centered on its tick;
 * a band label starts at the band's left edge and is shown only while it fits inside its band. Labels are left out on
 * plots too short for them.
 */
export function planMarkDrawing(data: MarkPlotData, area: MarkPlanArea): MarkDrawPlan {
  const { left, top, width: w, height: h } = area;
  const right = left + w;
  const boxH = area.boxH ?? MARK_BOX_H;
  const padX = area.padX ?? MARK_PAD_X;
  const gap = area.gap ?? 4;
  const plan: MarkDrawPlan = { bands: [], ticks: [], labels: [] };
  if (!(w > 0) || !(h > 0)) return plan;

  // bands
  const bandItems: { b: PlotBand; x1: number; x2: number }[] = [];
  (data.bands ?? []).forEach((b, index) => {
    if (!Number.isFinite(b.start) || !Number.isFinite(b.end)) return;
    const a = area.xOf(Math.min(b.start, b.end));
    const z = area.xOf(Math.max(b.start, b.end));
    const x1 = Math.max(left, a);
    const x2 = Math.min(right, z);
    if (!(x2 > x1)) return;
    const color = b.color ?? PHASE_BAND_COLOR;
    plan.bands.push({ x1, x2, color, index });
    bandItems.push({ b, x1, x2 });
  });

  // ticks
  const markItems: { m: PlotMark; x: number }[] = [];
  for (const m of data.marks) {
    if (!Number.isFinite(m.t)) continue;
    const x = area.xOf(m.t);
    if (!(x >= left - 0.5 && x <= right + 0.5)) continue;
    plan.ticks.push({ x, color: m.color, active: !!m.active });
    markItems.push({ m, x });
  }

  // label rows: as many as fit (the band row first when there are band labels), mark labels at most two
  const step = boxH + 2;
  const fit = Math.floor((h - 6) / step);
  const bandRow = bandItems.length > 0 && fit >= 2 ? 1 : 0;
  const markRows = Math.max(0, Math.min(2, fit - bandRow));

  if (markRows > 0) {
    const items = markItems
      .filter((it) => !!it.m.label)
      .map((it) => {
        const text = shortLabel(it.m.label!);
        return { it, text, width: Math.ceil(area.measure(text)) + padX * 2 };
      });
    const placed = layoutMarkLabels(
      items.map(({ it, width }) => ({ x: it.x, width, priority: (it.m.priority ?? 0) + (it.m.active ? 100 : 0) })),
      { left: left + 3, right: right - 3, rows: markRows, gap },
    );
    items.forEach(({ it, text, width }, i) => {
      const p = placed[i];
      if (!p.shown) return;
      plan.labels.push({ text, left: p.left, top: top + 3 + p.row * step, width, height: boxH, color: it.m.color, band: false });
    });
  }

  if (bandRow) {
    const items = bandItems.map(({ b, x1, x2 }) => {
      const text = shortLabel(b.label);
      const width = Math.ceil(area.measure(text)) + padX * 2;
      return { b, x1, x2, text, width };
    });
    // starts at the band's left edge (3 px in); a label wider than its band is left out
    const placed = layoutMarkLabels(
      items.map(({ x1, x2, width }) => ({ x: width + 6 <= x2 - x1 ? x1 + 3 + width / 2 : NaN, width })),
      { left: left + 3, right: right - 3, rows: 1, gap },
    );
    items.forEach(({ b, text, width }, i) => {
      const p = placed[i];
      if (!p.shown) return;
      plan.labels.push({ text, left: p.left, top: top + h - 3 - boxH, width, height: boxH, color: b.color ?? PHASE_BAND_COLOR, band: true });
    });
  }
  return plan;
}

/** Options of `marksPlugin`. */
export interface MarksPluginOptions {
  /** Reads a CSS variable ('--accent'); default: the document's computed style. */
  readVar?(name: string): string;
}

/** 'var(--x, fallback)' or a plain color, resolved with `read`. */
function resolveVarWith(read: (name: string) => string, c: string): string {
  const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/.exec(c.trim());
  if (!m) return c;
  return read(m[1]).trim() || (m[2] ?? '').trim() || '#888';
}

function documentVar(): (name: string) => string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return () => '';
  const cs = getComputedStyle(document.documentElement);
  return (name) => cs.getPropertyValue(name);
}

/**
 * The uPlot plugin that draws marks and phase bands (the one marker renderer for uPlot plots: `RecordingPlot` and
 * `ResponseGraph`). `get` is read on every redraw, so the owner keeps its data in a ref and calls `u.redraw(false)`
 * after changing it; nothing is rebuilt. Bands are shaded and ticks drawn under the series (after the grid), and the
 * label boxes on top of everything: the panel color behind the text, a border in the mark's color, and the text in the
 * strong ink, like TimeChart's mark labels.
 */
export function marksPlugin(get: () => MarkPlotData | null | undefined, opts: MarksPluginOptions = {}): uPlot.Plugin {
  let plan: MarkDrawPlan | null = null;
  let pr = 1;
  let read: (name: string) => string = () => '';
  const color = (c: string) => resolveVarWith(read, c);

  const makePlan = (u: uPlot) => {
    plan = null;
    const data = get();
    if (!data || (!data.marks.length && !data.bands?.length)) return;
    read = opts.readVar ?? documentVar();
    const { left, top, width, height } = u.bbox;
    const cssW = (u.over as HTMLElement | undefined)?.clientWidth ?? 0;
    pr = cssW > 0 ? width / cssW : typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const ctx = u.ctx;
    ctx.save();
    ctx.font = `${MARK_FONT_PX * pr}px ${read('--font-mono').trim() || 'monospace'}`;
    plan = planMarkDrawing(data, {
      left,
      top,
      width,
      height,
      xOf: (t) => u.valToPos(t, 'x', true),
      measure: (text) => ctx.measureText(text).width,
      boxH: MARK_BOX_H * pr,
      padX: MARK_PAD_X * pr,
      gap: 4 * pr,
    });
    ctx.restore();
  };

  const drawUnder = (u: uPlot) => {
    makePlan(u);
    if (!plan) return;
    const ctx = u.ctx;
    const { top, height } = u.bbox;
    ctx.save();
    for (const b of plan.bands) {
      ctx.globalAlpha = b.index % 2 ? 0.16 : 0.09;
      ctx.fillStyle = color(b.color);
      ctx.fillRect(b.x1, top, b.x2 - b.x1, height);
    }
    ctx.globalAlpha = 1;
    for (const t of plan.ticks) {
      const x = Math.round(t.x) + 0.5;
      ctx.strokeStyle = color(t.color);
      ctx.lineWidth = (t.active ? 2.5 : 1.5) * pr;
      ctx.setLineDash(t.active ? [] : [2 * pr, 3 * pr]);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + height);
      ctx.stroke();
    }
    ctx.restore();
  };

  const drawLabels = (u: uPlot) => {
    if (!plan || !plan.labels.length) return;
    const ctx = u.ctx;
    const panel = color('var(--panel)');
    const ink = color('var(--text)');
    ctx.save();
    ctx.font = `${MARK_FONT_PX * pr}px ${read('--font-mono').trim() || 'monospace'}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const l of plan.labels) {
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(l.left + 0.5, l.top + 0.5, l.width - 1, l.height - 1, 4 * pr);
      else ctx.rect(l.left + 0.5, l.top + 0.5, l.width - 1, l.height - 1);
      ctx.fillStyle = panel;
      ctx.fill();
      ctx.strokeStyle = color(l.color);
      ctx.lineWidth = pr;
      ctx.setLineDash([]);
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.fillText(l.text, l.left + MARK_PAD_X * pr, l.top + l.height / 2 + 0.5 * pr);
    }
    ctx.restore();
  };

  return { hooks: { drawAxes: [drawUnder], draw: [drawLabels] } };
}

/**
 * true for a phase mark that starts a band (any phase but `PHASE_END_IDS`): while the bands are drawn, its tick is bare
 * because the band carries the text. An end mark ("Match ended", "Match aborted") keeps its label: no band says it.
 */
export function startsPhaseBand(m: Mark): boolean {
  const phase = markPhase(m);
  return phase != null && !PHASE_END_IDS.includes(phase);
}

/**
 * The marks as plot marks: each tick in its kind's color and priority, with its label, except marks that start a phase
 * band while the bands are drawn (`startsPhaseBand`). `toT` gives a mark's position on the plot's x axis.
 */
export function marksToPlotMarks<M extends Mark>(marks: readonly M[], toT: (m: M) => number, opts: { bands?: boolean } = {}): PlotMark[] {
  const bands = opts.bands ?? true;
  return marks.map((m) => ({
    t: toT(m),
    ...(bands && startsPhaseBand(m) ? {} : { label: m.label }),
    color: MARK_KIND_COLORS[m.kind],
    priority: MARK_KIND_PRIORITY[m.kind],
  }));
}

/** The match phase bands of `marks` as plot bands (see `phaseBands`), on the axis `toT` gives. */
export function marksToPlotBands<M extends Mark>(marks: readonly M[], toT: (m: M) => number, end?: number): PlotBand[] {
  return phaseBands(marks.map((m) => ({ ...m, t: toT(m) })), end).map((b) => ({ start: b.start, end: b.end, label: b.label, color: PHASE_BAND_COLOR }));
}

/**
 * The marks as `TimeChart` `xMarks` (the adapter for the TimeChart overlay; TimeChart draws them with the same
 * label layout). `toT` gives a mark's time in robot seconds, the chart's axis (`robotSecondsOf` for live marks). Each
 * mark is a tick in its kind's color with its label; with `bands` (default true) the match phases are shaded spans with
 * their labels, the phase in progress still open (it runs to the right edge), and the marks that start them are bare.
 */
export function marksToXMarks<M extends Mark>(marks: readonly M[], toT: (m: M) => number, opts: { bands?: boolean } = {}): ChartXMark[] {
  const bands = opts.bands ?? true;
  const out: ChartXMark[] = [];
  if (bands) {
    for (const b of phaseBands(marks.map((m) => ({ ...m, t: toT(m) })))) {
      out.push({ t: b.start, to: b.open ? null : b.end, label: shortLabel(b.label), color: PHASE_BAND_COLOR, priority: MARK_KIND_PRIORITY.practice });
    }
  }
  for (const p of marksToPlotMarks(marks, toT, { bands })) {
    if (!Number.isFinite(p.t)) continue;
    out.push({ t: p.t, ...(p.label ? { label: shortLabel(p.label) } : {}), color: p.color, priority: p.priority });
  }
  return out;
}
