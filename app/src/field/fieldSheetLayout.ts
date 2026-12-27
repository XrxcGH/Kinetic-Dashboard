// Route sheet layout, pure: node --test loads it with a fake measure.
//   routeSheetInput     a ready RoutePlan and the export options → what the sheet says (title, subtitle, start, steps)
//   layoutRouteSheet    every band of the sheet in logical units: the header (title, subtitle with the alliance chip,
//                       the accent rule), the 1080 x 1080 field panel on the left, the right column (legend slot, start
//                       line, numbered step list that moves to two columns and then grows the sheet, never clips), and
//                       the footer ("Field: built-in <preset> drawing · Made with Kinetic").
//   contactSheetLayout  the optional index.png of "Export all": thumbnails 3 per row with their names
//   routeFileName, uniqueFileNames, mergeRouteSources   file names per route and alliance; live + .kauto merge
// field/fieldSheet.ts is the browser side (canvas, export palette, drawFieldScene, glyphs).  Colors here are CSS
// variable NAMES (resolved with exportPalette().read) or 'route:red' / 'route:blue' (the route colors).
import { fmt1, fmtCount, ROUTE_KIND_LABEL, stepTimeText, planDurationSec, type FieldFrame, type RoutePlanView } from './routePlan.ts';
import { exportFileName } from '../lib/pngBytes.ts';
import type { RouteStepKind } from '@shared/protocol';
import type { FieldKeepOut } from './projectInfo.ts';

// ------------------------------------------------------------------------------------------------ options

export type Alliance = 'red' | 'blue';
/** Which alliance an Auto Builder auto is drawn for in a single export: as shown in the view, or red, or blue. */
export type SheetAlliance = 'shown' | Alliance;
/** "As on screen" keeps the view's rotation and mirror; "audience" is rotation 0, not mirrored. */
export type SheetOrientation = 'screen' | 'audience';

/** The route sheet's own options (kinetic.export.field); the theme, scale, and team line are shared by every export. */
export interface RouteSheetOptions {
  /** The route to draw when the view has several ('' = the first). */
  route: string;
  /** '' = the plan's name, else the topic or file name. */
  title: string;
  /** The long en-US date in the subtitle. */
  date: boolean;
  /** Auto Builder autos only. */
  alliance: SheetAlliance;
  /** Live views only: the robot's pose now, labeled "Robot now". */
  includeRobot: boolean;
  /** Live views only: the done and current steps as on screen. */
  includeProgress: boolean;
  orientation: SheetOrientation;
  /** "Show no-go areas": the project's no-go areas on the sheets of Auto Builder autos and paths (live views follow
   *  their Field view's own "No-go areas" setting instead). */
  showKeepOuts: boolean;
}

export const ROUTE_SHEET_DEFAULTS: Readonly<RouteSheetOptions> = Object.freeze({
  route: '',
  title: '',
  date: true,
  alliance: 'shown',
  includeRobot: false,
  includeProgress: false,
  orientation: 'screen',
  showKeepOuts: true,
});

// ------------------------------------------------------------------------------------------------ no-go areas

/** The project's no-go areas on one sheet (FieldScene.keepOuts, plus who decides whether they show). */
export interface SheetKeepOuts {
  /** In Pedro inches (field/projectInfo.ts); off areas (enabled false) are kept and skipped. */
  areas: readonly FieldKeepOut[];
  /** The alliance the sheet is drawn for (an area of the other alliance is muted and dashed, as on screen). */
  alliance: Alliance;
  /** AUTO is on: true for an auto's sheet; a live view passes its own (false during TeleOp). */
  autoNow: boolean;
  /**
   * true: the export's "Show no-go areas" option decides (Auto Builder autos and paths); false: the view already
   * decided with its own "No-go areas" setting (the Field widget), so the option is not read.
   */
  byOption: boolean;
}

/**
 * The no-go areas the sheet draws (the scene's keepOuts), or null: none given, none turned on, or "Show no-go areas"
 * off for a sheet that follows the option.  A sheet that draws any also lists "No-go area" in its legend.
 */
export function sheetKeepOutScene(
  ko: SheetKeepOuts | null | undefined,
  opts: Pick<RouteSheetOptions, 'showKeepOuts'>,
): { areas: readonly FieldKeepOut[]; alliance: Alliance; autoNow: boolean } | null {
  if (!ko || !ko.areas.some((k) => k.enabled)) return null;
  if (ko.byOption && !opts.showKeepOuts) return null;
  return { areas: ko.areas, alliance: ko.alliance, autoNow: ko.autoNow };
}

// ------------------------------------------------------------------------------------------------ text

/** "December 1, 2026" */
export function longDate(d: Date): string {
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

export const allianceWord = (a: Alliance): string => (a === 'red' ? 'Red' : 'Blue');

/** The sheet title: the option when it is not blank, else the plan's name or id, else the fallback, else "Field". */
export function routeSheetTitle(title: string, plan: Pick<RoutePlanView, 'name' | 'id'> | null, fallback: string): string {
  const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  return clean(title) || clean(plan?.name) || clean(plan?.id) || clean(fallback) || 'Field';
}

/** Degrees with at most one decimal ("90", "-12.5"), in (-180, 180]. */
function headingText(rad: number): string {
  let d = (rad * 180) / Math.PI;
  d = ((((d + 180) % 360) + 360) % 360) - 180;
  if (d === -180) d = 180;
  const r = Math.round(d * 10) / 10;
  return Number.isInteger(r) ? String(r === 0 ? 0 : r) : fmt1(r);
}

export const frameName = (f: FieldFrame): string => (f === 'ftc' ? 'FTC frame' : 'Pedro frame');

/** "Start: x 9.0 in, y 63.0 in, heading 90° (FTC frame)", in the plan's frame; '' when no step has a pose. */
export function startLine(plan: RoutePlanView | null, fallbackFrame: FieldFrame): string {
  if (!plan) return '';
  const s = plan.steps.find((x) => x.kind === 'start' && x.pose) ?? plan.steps.find((x) => x.pose);
  if (!s?.pose) return '';
  const [x, y, h] = s.pose;
  return `Start: x ${fmt1(x)} in, y ${fmt1(y)} in, heading ${headingText(h)}° (${frameName(plan.frame ?? fallbackFrame)})`;
}

/** One row of the step list. */
export interface SheetStep {
  number: number;
  kind: RouteStepKind;
  /** The step text, named commands as their names. */
  text: string;
  /** "t 2.6–6.2 s" ('' when the plan has no times). */
  time: string;
  error: boolean;
  nominal: boolean;
}

/** Everything the layout needs. */
export interface RouteSheetInput {
  title: string;
  /** The parts already joined with " · " (the alliance word first when there is one). */
  subtitle: string;
  alliance: Alliance | null;
  start: string;
  steps: SheetStep[];
  /** Rows of the route legend (drawLegend), 0 for none. */
  legendRows: number;
  /** Shown in the column when there is no route. */
  empty: string;
  footer: string;
}

export const NO_ROUTE_TEXT = 'No planned route in this view.';
export const MADE_WITH = 'Made with Kinetic';

/** "Field: built-in BioBuzz drawing · Made with Kinetic" (exports never use an imported field model). */
export function footerText(presetName: string): string {
  return `Field: built-in ${presetName.trim() || 'Plain tiles'} drawing · ${MADE_WITH}`;
}

/** The plan and the options as what the sheet says. */
export function routeSheetInput(
  plan: RoutePlanView | null,
  o: Pick<RouteSheetOptions, 'title' | 'date'>,
  ctx: { name: string; team: string; date: Date | null; frame: FieldFrame; presetName: string; legendRows: number },
): RouteSheetInput {
  const alliance = plan?.alliance ?? null;
  const parts: string[] = [];
  if (alliance) parts.push(`${allianceWord(alliance)} alliance`);
  if (plan) {
    const n = plan.steps.length;
    parts.push(`${fmtCount(n)} ${n === 1 ? 'step' : 'steps'}`);
    const dur = planDurationSec(plan);
    if (dur != null && dur > 0) parts.push(`about ${fmt1(dur)} s`);
  }
  if (ctx.team.trim()) parts.push(ctx.team.trim());
  if (o.date && ctx.date) parts.push(longDate(ctx.date));
  return {
    title: routeSheetTitle(o.title, plan, ctx.name),
    subtitle: parts.join(' · '),
    alliance,
    start: startLine(plan, ctx.frame),
    steps: (plan?.steps ?? []).map((s) => ({
      number: s.number,
      kind: s.kind,
      text: s.text.trim() || ROUTE_KIND_LABEL[s.kind],
      time: stepTimeText(s),
      error: !!s.error,
      nominal: !!s.nominal,
    })),
    legendRows: Math.max(0, Math.floor(ctx.legendRows)),
    empty: plan ? (plan.steps.length ? '' : 'This route has no steps.') : NO_ROUTE_TEXT,
    footer: footerText(ctx.presetName),
  };
}

// ------------------------------------------------------------------------------------------------ measure and wrap

export type SheetFont = 'head' | 'ui' | 'mono';
/** Width of text in sheet units at this size, weight, and font family. */
export type SheetMeasure = (text: string, size: number, weight: number, font: SheetFont) => number;

/** The bundled families (styles/fonts.css), with the same fallbacks as brand.css. */
export const SHEET_FONT_STACK: Readonly<Record<SheetFont, string>> = {
  head: "Archivo, Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif",
  ui: "Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, system-ui, 'Helvetica Neue', sans-serif",
  mono: "'Spline Sans Mono', 'Cascadia Mono', Consolas, 'SF Mono', Menlo, monospace",
};

/** A canvas font string ("600 15px Inter, …"). */
export function sheetFont(size: number, weight: number, font: SheetFont): string {
  return `${weight} ${size}px ${SHEET_FONT_STACK[font]}`;
}

/** The text cut to maxW with "…" (whole characters). */
function ellipsize(measure: (s: string) => number, text: string, maxW: number): string {
  if (measure(text) <= maxW) return text;
  let s = text;
  while (s.length > 1 && measure(s + '…') > maxW) s = s.slice(0, -1);
  return s.replace(/\s+$/, '') + '…';
}

/** Words wrapped to maxW (a word longer than a line is broken); past maxLines the last line ends with "…". */
export function wrapText(measure: (s: string) => number, text: string, maxW: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || maxLines < 1 || maxW <= 0) return [];
  const fits = (s: string) => measure(s) <= maxW;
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
  if (out.length <= maxLines) return out;
  const kept = out.slice(0, maxLines - 1);
  kept.push(ellipsize(measure, out.slice(maxLines - 1).join(' '), maxW));
  return kept;
}

// ------------------------------------------------------------------------------------------------ layout

/** Logical width (units); the height is at least 1200 and grows with the content. */
export const ROUTE_SHEET_W = 1800;
export const ROUTE_SHEET_MIN_H = 1200;
export const SHEET_MARGIN = 36;
/** The field panel: a square on the left. */
export const FIELD_PANEL = 1080;
/** The right column. */
export const COLUMN_W = 620;
const COLUMN_GAP = ROUTE_SHEET_W - 2 * SHEET_MARGIN - FIELD_PANEL - COLUMN_W;
export const HEADER_MIN_H = 110;
const COLUMN_PAD = 20;
const RULE_H = 4;
const ALLIANCE_DOT = 8;
const ALLIANCE_SQUARE = 14;
const ALLIANCE_INDENT = 2 * ALLIANCE_DOT + 8;

/** The legend (routeLegend drawLegend, 18 px rows, 7 px padding) is drawn at this scale in the column. */
export const LEGEND_SCALE = 1.5;
/** Height of the legend box for this many rows (one column), in sheet units. */
export function legendHeight(rows: number): number {
  return rows > 0 ? (rows * 18 + 12) * LEGEND_SCALE : 0;
}
/** The legend's own inset inside its slot (drawLegend places it 8 px from the corner), in sheet units. */
export const LEGEND_INSET = 8 * LEGEND_SCALE;

export const SHEET_TEXT = {
  title: { size: 38, weight: 800, font: 'head', lineH: 46 },
  subtitle: { size: 18, weight: 400, font: 'ui', lineH: 24 },
  heading: { size: 18, weight: 700, font: 'ui', lineH: 24 },
  start: { size: 16, weight: 500, font: 'ui', lineH: 22 },
  step: { size: 16, weight: 400, font: 'ui', lineH: 21 },
  time: { size: 14, weight: 400, font: 'mono', lineH: 19 },
  badge: { size: 14, weight: 700, font: 'ui', lineH: 18 },
  note: { size: 16, weight: 400, font: 'ui', lineH: 22 },
  footer: { size: 13, weight: 400, font: 'ui', lineH: 18 },
} as const satisfies Record<string, { size: number; weight: number; font: SheetFont; lineH: number }>;
type TextStyle = (typeof SHEET_TEXT)[keyof typeof SHEET_TEXT];

/** Step rows: the numbered badge, the kind glyph, then the text (and its time under it). */
export const STEP_BADGE_R = 13;
export const STEP_GLYPH = 22;
const STEP_TEXT_X = 2 * STEP_BADGE_R + 8 + STEP_GLYPH + 10;
const STEP_GAP = 10;
const STEP_LINES = 6;
const LIST_COL_GAP = 20;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Sheet chrome.  Colors are CSS variable NAMES, or 'route:red' / 'route:blue'. */
export type RouteSheetItem =
  | { k: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill?: string; stroke?: string; width?: number; part: string }
  | {
      k: 'text';
      /** align left: the left edge; center: the middle. */
      x: number;
      /** Top of the first line box; each line is centered in its box of height lineH (middle baseline). */
      y: number;
      lines: string[];
      size: number;
      weight: number;
      font: SheetFont;
      color: string;
      align: 'left' | 'center';
      lineH: number;
      maxW: number;
      part: string;
    }
  | { k: 'dot'; x: number; y: number; r: number; fill: string; part: string }
  | { k: 'glyph'; x: number; y: number; size: number; kind: RouteStepKind; error: boolean; part: string };

export interface RouteSheetLayout {
  width: number;
  height: number;
  /** Background first, then the header, the column panel and its contents, and the footer.  The field scene is drawn
   *  by the renderer into `field`, after the background and before the chrome text. */
  items: RouteSheetItem[];
  header: Box;
  /** The field panel (the scene's canvas area, square). */
  field: Box;
  column: Box;
  /** Where the legend goes (drawLegend in its own sub-rectangle), or null without one. */
  legend: Box | null;
  /** One box per step row (badge, glyph, and text), for the tests. */
  rows: Box[];
  /** 1 or 2. */
  listColumns: number;
  footer: Box;
}

/** Lays out the whole sheet.  measure: the export context's measureText in the bundled fonts (a fixed fake in tests). */
export function layoutRouteSheet(input: RouteSheetInput, measure: SheetMeasure): RouteSheetLayout {
  const width = ROUTE_SHEET_W;
  const M = SHEET_MARGIN;
  const contentW = width - 2 * M;
  const items: RouteSheetItem[] = [];
  const background: RouteSheetItem = { k: 'rect', x: 0, y: 0, w: width, h: 0, fill: '--bg', part: 'background' };
  items.push(background);

  const wrap = (st: TextStyle, text: string, maxW: number, maxLines: number) => wrapText((t) => measure(t, st.size, st.weight, st.font), text, maxW, maxLines);
  const put = (list: RouteSheetItem[], st: TextStyle, x: number, y: number, lines: string[], color: string, maxW: number, part: string, align: 'left' | 'center' = 'left'): number => {
    if (!lines.length) return 0;
    list.push({ k: 'text', x, y, lines, size: st.size, weight: st.weight, font: st.font, color, align, lineH: st.lineH, maxW, part });
    return lines.length * st.lineH;
  };

  // Header: the title (up to 2 lines), the subtitle (up to 2, after the alliance chip), and the accent rule.
  let y = M;
  y += put(items, SHEET_TEXT.title, M, y, wrap(SHEET_TEXT.title, input.title, contentW, 2), '--text', contentW, 'title');
  const indent = input.alliance ? ALLIANCE_INDENT : 0;
  const sub = wrap(SHEET_TEXT.subtitle, input.subtitle, contentW - indent, 2);
  if (sub.length) {
    const sy = y + 6;
    if (input.alliance) {
      // The app's alliance mark: a circle for red and a square for blue, so a black and white print still tells them apart.
      const cy = sy + SHEET_TEXT.subtitle.lineH / 2;
      const fill = `route:${input.alliance}`;
      if (input.alliance === 'red') items.push({ k: 'dot', x: M + ALLIANCE_DOT, y: cy, r: ALLIANCE_DOT, fill, part: 'alliance' });
      else items.push({ k: 'rect', x: M + ALLIANCE_DOT - ALLIANCE_SQUARE / 2, y: cy - ALLIANCE_SQUARE / 2, w: ALLIANCE_SQUARE, h: ALLIANCE_SQUARE, rx: 2, fill, part: 'alliance' });
    }
    y = sy + put(items, SHEET_TEXT.subtitle, M + indent, sy, sub, '--text-2', contentW - indent, 'subtitle');
  }
  const ruleY = Math.max(M + HEADER_MIN_H - RULE_H, y + 12);
  items.push({ k: 'rect', x: M, y: ruleY, w: contentW, h: RULE_H, rx: RULE_H / 2, fill: '--export-accent-fill', part: 'rule' });
  const header: Box = { x: M, y: M, w: contentW, h: ruleY + RULE_H - M };

  // The field panel and the right column, side by side.
  const top = ruleY + RULE_H + 24;
  const field: Box = { x: M, y: top, w: FIELD_PANEL, h: FIELD_PANEL };
  const colX = M + FIELD_PANEL + COLUMN_GAP;
  const inner = COLUMN_W - 2 * COLUMN_PAD;
  const cx = colX + COLUMN_PAD;
  const own: RouteSheetItem[] = [];
  let cy = top + COLUMN_PAD;

  // 1. the legend slot
  let legend: Box | null = null;
  if (input.legendRows > 0) {
    legend = { x: cx, y: cy, w: inner, h: legendHeight(input.legendRows) + 2 * LEGEND_INSET };
    cy += legend.h + 8;
  }

  // 2. the start line
  if (input.start) cy += 8 + put(own, SHEET_TEXT.start, cx, cy, wrap(SHEET_TEXT.start, input.start, inner, 3), '--text', inner, 'start') + 8;

  // 3. the numbered step list: one column; two when one runs past the field panel; then the sheet grows
  const rows: Box[] = [];
  let listColumns = 1;
  if (input.steps.length) {
    cy += 8 + put(own, SHEET_TEXT.heading, cx, cy, ['Steps'], '--text', inner, 'steps-head') + 6;
    const listTop = cy;
    const build = (colW: number) =>
      input.steps.map((s) => {
        const textW = colW - STEP_TEXT_X;
        const text = wrap(SHEET_TEXT.step, s.text, textW, STEP_LINES);
        const time = s.time ? wrap(SHEET_TEXT.time, s.time, textW, 1) : [];
        const h = Math.max(2 * STEP_BADGE_R, text.length * SHEET_TEXT.step.lineH + time.length * SHEET_TEXT.time.lineH);
        return { s, text, time, h };
      });
    const total = (list: { h: number }[]) => list.reduce((sum, r, i) => sum + r.h + (i ? STEP_GAP : 0), 0);
    let cols: { x: number; w: number; list: ReturnType<typeof build> }[];
    const one = build(inner);
    const fieldBottom = top + FIELD_PANEL - COLUMN_PAD;
    if (listTop + total(one) <= fieldBottom || one.length < 2) {
      cols = [{ x: cx, w: inner, list: one }];
    } else {
      listColumns = 2;
      const colW = (inner - LIST_COL_GAP) / 2;
      const both = build(colW);
      // the split that makes the taller column the shortest (steps stay in order: down the first column, then the second)
      let best = 1;
      let bestH = Infinity;
      for (let k = 1; k < both.length; k++) {
        const h = Math.max(total(both.slice(0, k)), total(both.slice(k)));
        if (h < bestH) {
          bestH = h;
          best = k;
        }
      }
      cols = [
        { x: cx, w: colW, list: both.slice(0, best) },
        { x: cx + colW + LIST_COL_GAP, w: colW, list: both.slice(best) },
      ];
    }
    let listBottom = listTop;
    for (const col of cols) {
      let ry = listTop;
      col.list.forEach((r, i) => {
        if (i) ry += STEP_GAP;
        const bx = col.x + STEP_BADGE_R;
        const by = ry + STEP_BADGE_R;
        own.push({ k: 'dot', x: bx, y: by, r: STEP_BADGE_R, fill: '--export-accent-fill', part: 'badge' });
        put(own, SHEET_TEXT.badge, bx, by - SHEET_TEXT.badge.lineH / 2, [String(r.s.number)], '--export-accent-fill-text', 2 * STEP_BADGE_R, 'badge-number', 'center');
        own.push({ k: 'glyph', x: col.x + 2 * STEP_BADGE_R + 8 + STEP_GLYPH / 2, y: by, size: STEP_GLYPH, kind: r.s.kind, error: r.s.error, part: 'glyph' });
        const tx = col.x + STEP_TEXT_X;
        const textW = col.w - STEP_TEXT_X;
        const th = put(own, SHEET_TEXT.step, tx, ry, r.text, '--text', textW, 'step');
        put(own, SHEET_TEXT.time, tx, ry + th, r.time, '--muted', textW, 'step-time');
        rows.push({ x: col.x, y: ry, w: col.w, h: r.h });
        ry += r.h;
      });
      listBottom = Math.max(listBottom, ry);
    }
    cy = listBottom;
  } else if (input.empty) {
    cy += 8 + put(own, SHEET_TEXT.note, cx, cy, wrap(SHEET_TEXT.note, input.empty, inner, 3), '--muted', inner, 'empty');
  }
  const columnBottom = Math.max(top + FIELD_PANEL, cy + COLUMN_PAD);
  const column: Box = { x: colX, y: top, w: COLUMN_W, h: columnBottom - top };
  items.push({ k: 'rect', x: column.x, y: column.y, w: column.w, h: column.h, rx: 12, fill: '--panel', stroke: '--border', width: 1, part: 'column' });
  items.push(...own);

  // Footer: what drawing the field is, and "Made with Kinetic".
  const footerTop = columnBottom + 24;
  const fh = put(items, SHEET_TEXT.footer, M, footerTop, wrap(SHEET_TEXT.footer, input.footer, contentW, 2), '--muted', contentW, 'footer');
  const footer: Box = { x: M, y: footerTop, w: contentW, h: fh };
  const height = Math.max(ROUTE_SHEET_MIN_H, Math.ceil(footerTop + fh + M));
  if (background.k === 'rect') background.h = height;
  return { width, height, items, header, field, column, legend, rows, listColumns, footer };
}

// ------------------------------------------------------------------------------------------------ contact sheet

export const CONTACT_PER_ROW = 3;
const CONTACT_GAP = 28;

export interface ContactSheetLayout {
  width: number;
  height: number;
  items: RouteSheetItem[];
  /** Where each thumbnail goes (its aspect kept), in the order given. */
  thumbs: Box[];
}

/**
 * The contact sheet (index.png): a title, then the sheets as thumbnails, 3 per row, each with its name under it.
 * sizes: each sheet's logical width and height.
 */
export function contactSheetLayout(title: string, subtitle: string, names: readonly string[], sizes: readonly { w: number; h: number }[], measure: SheetMeasure): ContactSheetLayout {
  const width = ROUTE_SHEET_W;
  const M = SHEET_MARGIN;
  const contentW = width - 2 * M;
  const items: RouteSheetItem[] = [];
  const background: RouteSheetItem = { k: 'rect', x: 0, y: 0, w: width, h: 0, fill: '--bg', part: 'background' };
  items.push(background);
  const wrap = (st: TextStyle, text: string, maxW: number, maxLines: number) => wrapText((t) => measure(t, st.size, st.weight, st.font), text, maxW, maxLines);
  const put = (st: TextStyle, x: number, y: number, lines: string[], color: string, maxW: number, part: string): number => {
    if (!lines.length) return 0;
    items.push({ k: 'text', x, y, lines, size: st.size, weight: st.weight, font: st.font, color, align: 'left', lineH: st.lineH, maxW, part });
    return lines.length * st.lineH;
  };
  let y = M;
  y += put(SHEET_TEXT.title, M, y, wrap(SHEET_TEXT.title, title, contentW, 2), '--text', contentW, 'title');
  const sub = wrap(SHEET_TEXT.subtitle, subtitle, contentW, 2);
  if (sub.length) y += 6 + put(SHEET_TEXT.subtitle, M, y + 6, sub, '--text-2', contentW, 'subtitle');
  const ruleY = y + 12;
  items.push({ k: 'rect', x: M, y: ruleY, w: contentW, h: RULE_H, rx: RULE_H / 2, fill: '--export-accent-fill', part: 'rule' });
  y = ruleY + RULE_H + 24;

  const cellW = (contentW - (CONTACT_PER_ROW - 1) * CONTACT_GAP) / CONTACT_PER_ROW;
  const thumbs: Box[] = [];
  for (let i = 0; i < names.length; i += CONTACT_PER_ROW) {
    let rowH = 0;
    for (let j = i; j < Math.min(names.length, i + CONTACT_PER_ROW); j++) {
      const x = M + (j - i) * (cellW + CONTACT_GAP);
      const s = sizes[j] ?? { w: ROUTE_SHEET_W, h: ROUTE_SHEET_MIN_H };
      const th = s.w > 0 ? (cellW * s.h) / s.w : cellW;
      const thumb = { x, y, w: cellW, h: th };
      thumbs.push(thumb);
      items.push({ k: 'rect', x: x - 1, y: y - 1, w: cellW + 2, h: th + 2, rx: 4, stroke: '--border', width: 1, part: 'thumb-frame' });
      const nh = put(SHEET_TEXT.step, x, y + th + 8, wrap(SHEET_TEXT.step, names[j], cellW, 2), '--text', cellW, 'thumb-name');
      rowH = Math.max(rowH, th + 8 + nh);
    }
    y += rowH + CONTACT_GAP;
  }
  const fh = put(SHEET_TEXT.footer, M, y, [MADE_WITH], '--muted', contentW, 'footer');
  const height = Math.ceil(y + fh + M);
  if (background.k === 'rect') background.h = height;
  return { width, height, items, thumbs };
}

// ------------------------------------------------------------------------------------------------ names and sources

/** "<route name> - <alliance>.png" (sanitized; no alliance part for a route without one). */
export function routeFileName(title: string, alliance: Alliance | null): string {
  return exportFileName([title, alliance ? allianceWord(alliance) : ''], 'png');
}

/**
 * The same names with " (2)", " (3)", … before the extension on repeats (case-insensitive, as Windows compares).  reserved:
 * names already taken in the folder (the contact sheet's index.png), which a route never gets.
 */
export function uniqueFileNames(names: readonly string[], reserved: readonly string[] = []): string[] {
  const seen = new Set<string>(reserved.map((r) => r.toLowerCase()));
  return names.map((n) => {
    const dot = n.lastIndexOf('.');
    const stem = dot > 0 ? n.slice(0, dot) : n;
    const ext = dot > 0 ? n.slice(dot) : '';
    let name = n;
    for (let i = 2; seen.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    seen.add(name.toLowerCase());
    return name;
  });
}

const nameKey = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The live routes and the project's files as one list, de-duplicated by name: when a live route and a .kauto share a
 * name, the .kauto wins (it is the saved source; the live topic may be mid-edit) and its row says "Also live on the
 * robot" (alsoLive).  Files come first, in their order, then the live routes no file matched.
 */
export function mergeRouteSources<T extends { name: string }>(live: readonly T[], files: readonly T[]): (T & { alsoLive: boolean })[] {
  const liveKeys = new Set(live.map((l) => nameKey(l.name)));
  const fileKeys = new Set(files.map((f) => nameKey(f.name)));
  const out: (T & { alsoLive: boolean })[] = files.map((f) => ({ ...f, alsoLive: liveKeys.has(nameKey(f.name)) }));
  const added = new Set<string>();
  for (const l of live) {
    const k = nameKey(l.name);
    if (fileKeys.has(k) || added.has(k)) continue;
    added.add(k);
    out.push({ ...l, alsoLive: false });
  }
  return out;
}
