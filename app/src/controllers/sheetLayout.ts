// Controller PNG sheet layout (CONTROLLERS-SPEC section 7.3), pure: node --test loads it with a fake measure.
//   sheetInput     the export options and the page's data → what the sheet shows (pads, title, subtitle)
//   layoutSheet    every band of the sheet in logical units: the header (title, subtitle, accent rule), one panel per
//                  pad (role heading, the diagram from buildDiagramScene with screen: false, notes, the binding table),
//                  and the footer (mode legend, "Made with Kinetic").  Text arrives wrapped (wrapLabel); nothing clips,
//                  the height grows instead.
//   paintSheet     draws a layout on any 2D context (renderSheet.ts passes the export or preview canvas; the tests pass
//                  a recording fake).  Colors are CSS variable names resolved by the caller (exportPalette().read), the
//                  diagram roles through diagramStyle.ts styleVar(role, 'export').
// renderSheet.ts is the browser side (fonts, canvas, palette, the SheetAdapter).
import type { Binding } from './types';
import type { FamilyDef } from './families.ts';
import { comboName, drawnControl } from './families.ts';
import { formatCombo } from './controlIds.ts';
import { buildDiagramScene, wrapLabel, type DiagramScene, type Measure, type Primitive } from './diagramScene.ts';
import { styleVar, type StyleRole } from './diagramStyle.ts';
import { actionText, joinList } from './text.ts';
import { exportFileName } from '../lib/pngBytes.ts';

// ------------------------------------------------------------------------------------------------ options and data

/** auto = both pads when gamepad 2 has any label shown, otherwise gamepad 1. */
export type SheetPads = 'auto' | '1' | '2' | 'both';

/** The adapter's own options (kinetic.export.controllers); the theme, scale, and team line are shared by every export. */
export interface ControllerSheetOptions {
  pads: SheetPads;
  /** '' = "<map name> controls". */
  title: string;
  /** '' = the robot name and the map's OpMode, when known. */
  robotLine: string;
  /** The long en-US date in the subtitle ("December 1, 2026"). */
  date: boolean;
  /** The controller type in the subtitle ("Xbox One / Series"). */
  familyInSubtitle: boolean;
  /** The binding table under each diagram. */
  table: boolean;
  /** Callouts for unbound controls too ("Not used"). */
  showUnbound: boolean;
  /** Unconfirmed guesses (tunable and scan suggestions) are left out unless this is on. */
  includeUnconfirmed: boolean;
}

export const CONTROLLER_SHEET_DEFAULTS: Readonly<ControllerSheetOptions> = Object.freeze({
  pads: 'auto',
  title: '',
  robotLine: '',
  date: true,
  familyInSubtitle: true,
  table: true,
  showUnbound: false,
  includeUnconfirmed: false,
});

/** One gamepad as the page shows it: its role, the family drawn (resolveFamily), and its merged bindings. */
export interface SheetPadData {
  role: string;
  family: FamilyDef;
  bindings: readonly Binding[];
}

/** What the Controllers page hands the sheet (setControllerSheetSource in renderSheet.ts). */
export interface ControllerSheetData {
  /** The map shown ("All TeleOps", "Driver TeleOp"). */
  mapName: string;
  /** The map's OpMode, or the running one. */
  opMode?: string | null;
  /** hello.robot.name */
  robotName?: string | null;
  pads: { 1: SheetPadData; 2: SheetPadData };
}

export interface SheetPadInput extends SheetPadData {
  slot: 1 | 2;
}

/** Everything the layout needs. */
export interface SheetInput {
  title: string;
  /** The parts already joined with " · " ('' = no subtitle). */
  subtitle: string;
  pads: SheetPadInput[];
  table: boolean;
  showUnbound: boolean;
}

/** "December 1, 2026" */
export function longDate(d: Date): string {
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

/** The title: the option when it is not blank, else "<map name> controls". */
export function sheetTitle(title: string, mapName: string): string {
  const t = title.replace(/\s+/g, ' ').trim();
  if (t) return t;
  const m = mapName.replace(/\s+/g, ' ').trim();
  return m ? `${m} controls` : 'Controls';
}

/** The bindings a pad shows on the sheet (unconfirmed guesses only when asked for). */
export function shownBindings(bindings: readonly Binding[], includeUnconfirmed: boolean): Binding[] {
  return bindings.filter((b) => includeUnconfirmed || b.confirmed);
}

/** Which pads the sheet shows. */
export function sheetSlots(pads: SheetPads, pad2Count: number): (1 | 2)[] {
  if (pads === '1') return [1];
  if (pads === '2') return [2];
  if (pads === 'both') return [1, 2];
  return pad2Count > 0 ? [1, 2] : [1];
}

/** The sheet's file name: the title and the team line ("Driver TeleOp controls - Team 12345 Robo Rangers.png"). */
export function sheetFileName(title: string, team: string): string {
  return exportFileName([title, team], 'png');
}

/**
 * The options and the page's data as what the sheet shows.  team: teamLine() of the teamIdentity setting; date: null
 * leaves the date out (tests pass a fixed one).
 */
export function sheetInput(o: ControllerSheetOptions, data: ControllerSheetData, ctx: { team: string; date: Date | null }): SheetInput {
  const bound = { 1: shownBindings(data.pads[1].bindings, o.includeUnconfirmed), 2: shownBindings(data.pads[2].bindings, o.includeUnconfirmed) };
  const slots = sheetSlots(o.pads, bound[2].length);
  const pads: SheetPadInput[] = slots.map((slot) => ({ slot, role: data.pads[slot].role, family: data.pads[slot].family, bindings: bound[slot] }));
  const robotLine = o.robotLine.replace(/\s+/g, ' ').trim() || [data.robotName, data.opMode].map((s) => (s ?? '').trim()).filter(Boolean).join(' · ');
  const families = [...new Set(pads.map((p) => p.family.name))];
  const parts = [ctx.team.trim(), robotLine, o.familyInSubtitle ? joinList(families) : '', o.date && ctx.date ? longDate(ctx.date) : ''];
  return {
    title: sheetTitle(o.title, data.mapName),
    subtitle: parts.filter(Boolean).join(' · '),
    pads,
    table: o.table,
    showUnbound: o.showUnbound,
  };
}

// ------------------------------------------------------------------------------------------------ layout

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

/** Logical width: one pad 1400 units; two pads 2700 (two panels and a gutter of 100). */
export const SHEET_W = { one: 1400, two: 2700 } as const;
export const SHEET_MARGIN = 50;
export const SHEET_GUTTER = 100;
export const PANEL_PAD = 24;
export const HEADER_MIN_H = 96;
const BAND_GAP = 32;
const RULE_H = 4;

/** Text sizes in sheet units (header 36 and 18, footer 13). */
export const SHEET_TEXT = {
  title: { size: 36, weight: 800, font: 'head', lineH: 44 },
  subtitle: { size: 18, weight: 400, font: 'ui', lineH: 24 },
  heading: { size: 22, weight: 700, font: 'ui', lineH: 28 },
  note: { size: 15, weight: 400, font: 'ui', lineH: 20 },
  noteHead: { size: 15, weight: 600, font: 'ui', lineH: 20 },
  tableHead: { size: 13, weight: 600, font: 'ui', lineH: 18 },
  cellName: { size: 15, weight: 600, font: 'ui', lineH: 20 },
  cell: { size: 15, weight: 400, font: 'ui', lineH: 20 },
  sdk: { size: 13, weight: 400, font: 'mono', lineH: 18 },
  legend: { size: 15, weight: 400, font: 'ui', lineH: 20 },
  footer: { size: 13, weight: 400, font: 'ui', lineH: 18 },
} as const satisfies Record<string, { size: number; weight: number; font: SheetFont; lineH: number }>;
type TextStyle = (typeof SHEET_TEXT)[keyof typeof SHEET_TEXT];

/** Binding table columns: control, action, mode, and note (shares of the panel's inner width). */
const TABLE_COLS = [0.26, 0.34, 0.14, 0.26] as const;
const TABLE_GAP = 12;
const ROW_PAD = 8;
/** Line limits per cell; wrapLabel ellipsizes past them (the action is at most 80 characters, the note 200). */
const CELL_LINES = { name: 3, sdk: 2, action: 6, mode: 3, note: 7 } as const;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Sheet chrome.  Colors are CSS variable NAMES (resolved with exportPalette().read). */
export type SheetItem =
  | { k: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill?: string; stroke?: string; width?: number; part: string }
  | { k: 'line'; pts: [number, number][]; stroke: string; width: number; part: string }
  | {
      k: 'text';
      /** align left: the left edge; right: the right edge. */
      x: number;
      /** Top of the first line box; each line is centered in its box of height lineH (middle baseline). */
      y: number;
      lines: string[];
      size: number;
      weight: number;
      font: SheetFont;
      color: string;
      align: 'left' | 'right';
      lineH: number;
      /** The width the lines were wrapped to. */
      maxW: number;
      part: string;
    };

/** One pad's diagram, drawn at (x, y) at `scale` (scene units → sheet units). */
export interface PlacedDiagram {
  slot: 1 | 2;
  x: number;
  y: number;
  scale: number;
  scene: DiagramScene;
}

export interface SheetLayout {
  width: number;
  height: number;
  /** Background first, then the header, the panels, and the footer; diagrams are drawn after their panel's rect. */
  items: SheetItem[];
  diagrams: PlacedDiagram[];
  header: Box;
  panels: Box[];
  /** One per panel when the table is on and the pad has bindings. */
  tables: Box[];
  footer: Box;
}

/** "Press", "Hold · INIT only", "Toggle · Unconfirmed guess". */
export function modeText(b: Pick<Binding, 'mode' | 'initOnly' | 'confirmed'>): string {
  const mode = b.mode.charAt(0).toUpperCase() + b.mode.slice(1);
  return [mode, b.initOnly ? 'INIT only' : '', b.confirmed ? '' : 'Unconfirmed guess'].filter(Boolean).join(' · ');
}

const LEGEND: readonly [string, string][] = [
  ['hold', 'hold = keep pressed'],
  ['press', 'press = once per press'],
  ['toggle', 'toggle = press to switch on/off'],
];

/** The mode legend for the modes used ('' when none of hold, press, and toggle is used). */
export function legendText(bindings: readonly Pick<Binding, 'mode'>[]): string {
  const used = new Set(bindings.map((b) => b.mode));
  return LEGEND.filter(([m]) => used.has(m as Binding['mode'])).map(([, t]) => t).join(' · ');
}

/** Table order: the family's control order (axis labels with their stick), then modifiers, unknown controls last. */
export function tableOrder(family: FamilyDef, bindings: readonly Binding[]): Binding[] {
  const rank = (b: Binding) => {
    const g = drawnControl(family, b.control);
    return g ? family.controls.indexOf(g) : family.controls.length;
  };
  return bindings
    .map((b, i) => ({ b, i, r: rank(b) }))
    .sort((p, q) => p.r - q.r || (p.b.with?.length ?? 0) - (q.b.with?.length ?? 0) || p.i - q.i)
    .map((p) => p.b);
}

export const NO_LABELS_TEXT = 'No action labels yet. Add them on the Controllers page.';
export const MADE_WITH = 'Made with Kinetic';

/** Lays out the whole sheet.  measure: the export context's measureText in the bundled fonts (a fixed fake in tests). */
export function layoutSheet(input: SheetInput, measure: SheetMeasure): SheetLayout {
  const two = input.pads.length > 1;
  const width = two ? SHEET_W.two : SHEET_W.one;
  const M = SHEET_MARGIN;
  const contentW = width - 2 * M;
  const items: SheetItem[] = [];
  const diagrams: PlacedDiagram[] = [];
  const background: SheetItem = { k: 'rect', x: 0, y: 0, w: width, h: 0, fill: '--bg', part: 'background' };
  items.push(background);

  const wrap = (st: TextStyle, text: string, maxW: number, maxLines: number) => wrapLabel((t, s, w) => measure(t, s, w, st.font), text, st.size, st.weight, maxW, maxLines);
  const text = (st: TextStyle, x: number, y: number, lines: string[], color: string, maxW: number, part: string, align: 'left' | 'right' = 'left'): number => {
    if (!lines.length) return 0;
    items.push({ k: 'text', x, y, lines, size: st.size, weight: st.weight, font: st.font, color, align, lineH: st.lineH, maxW, part });
    return lines.length * st.lineH;
  };

  // Header: the title (up to 2 lines), the subtitle (up to 2), and the accent rule; at least 96 units.
  let y = M;
  y += text(SHEET_TEXT.title, M, y, wrap(SHEET_TEXT.title, input.title, contentW, 2), '--text', contentW, 'title');
  const sub = wrap(SHEET_TEXT.subtitle, input.subtitle, contentW, 2);
  if (sub.length) y += 4 + text(SHEET_TEXT.subtitle, M, y + 4, sub, '--text-2', contentW, 'subtitle');
  const ruleY = Math.max(M + HEADER_MIN_H - RULE_H, y + 12);
  items.push({ k: 'rect', x: M, y: ruleY, w: contentW, h: RULE_H, rx: RULE_H / 2, fill: '--export-accent-fill', part: 'rule' });
  const header: Box = { x: M, y: M, w: contentW, h: ruleY + RULE_H - M };

  // Pad panels, side by side; both as tall as the taller one.
  const top = ruleY + RULE_H + BAND_GAP;
  const panelW = two ? (contentW - SHEET_GUTTER) / 2 : contentW;
  const sceneMeasure: Measure = (t, s, w) => measure(t, s, w, 'ui');
  const panelRects: SheetItem[] = [];
  const panels: Box[] = [];
  const tables: Box[] = [];
  const bodies: { items: SheetItem[]; bottom: number }[] = [];
  input.pads.forEach((pad, i) => {
    const x = M + i * (panelW + SHEET_GUTTER);
    const inner = panelW - 2 * PANEL_PAD;
    const cx = x + PANEL_PAD;
    const own: SheetItem[] = [];
    const put = (st: TextStyle, yy: number, lines: string[], color: string, part: string, at = cx, maxW = inner): number => {
      if (!lines.length) return 0;
      own.push({ k: 'text', x: at, y: yy, lines, size: st.size, weight: st.weight, font: st.font, color, align: 'left', lineH: st.lineH, maxW, part });
      return lines.length * st.lineH;
    };
    let cy = top + PANEL_PAD;
    cy += put(SHEET_TEXT.heading, cy, wrap(SHEET_TEXT.heading, `Gamepad ${pad.slot} · ${pad.role.trim() || (pad.slot === 1 ? 'Driver' : 'Operator')}`, inner, 1), '--text', 'heading');
    cy += 12;

    const scene = buildDiagramScene(pad.family, pad.bindings, { showUnbound: input.showUnbound, compact: false, screen: false }, sceneMeasure);
    const scale = Math.min(1, inner / scene.width);
    diagrams.push({ slot: pad.slot, x: cx + (inner - scene.width * scale) / 2, y: cy, scale, scene });
    cy += scene.height * scale;

    if (!pad.bindings.length) cy += 12 + put(SHEET_TEXT.note, cy + 12, wrap(SHEET_TEXT.note, NO_LABELS_TEXT, inner, 2), '--muted', 'empty');
    if (pad.family.sdkNote) cy += 12 + put(SHEET_TEXT.note, cy + 12, wrap(SHEET_TEXT.note, pad.family.sdkNote, inner, 3), '--muted', 'sdk-note');

    if (scene.offDiagram.length) {
      cy += 16;
      cy += put(SHEET_TEXT.noteHead, cy, wrap(SHEET_TEXT.noteHead, 'Not on the diagram', inner, 1), '--text-2', 'off-head');
      for (const b of scene.offDiagram) {
        cy += put(SHEET_TEXT.note, cy, wrap(SHEET_TEXT.note, `${comboName(pad.family, b.control, b.with)} · ${actionText(b)}`, inner, 2), '--text', 'off-item');
      }
    }

    if (input.table && pad.bindings.length) {
      cy += 20;
      const tableTop = cy;
      const usable = inner - TABLE_GAP * (TABLE_COLS.length - 1);
      const colW = TABLE_COLS.map((f) => Math.floor(usable * f));
      const colX = colW.map((_, k) => cx + colW.slice(0, k).reduce((s, w) => s + w, 0) + k * TABLE_GAP);
      ['Control', 'Action', 'Mode', 'Note'].forEach((h, k) => put(SHEET_TEXT.tableHead, cy, wrap(SHEET_TEXT.tableHead, h, colW[k], 1), '--muted', 'table-head', colX[k], colW[k]));
      cy += SHEET_TEXT.tableHead.lineH + 6;
      own.push({ k: 'line', pts: [[cx, cy], [cx + inner, cy]], stroke: '--border-strong', width: 1, part: 'table-rule' });
      const rows = tableOrder(pad.family, pad.bindings);
      rows.forEach((b, r) => {
        const ry = cy + ROW_PAD;
        const shown = comboName(pad.family, b.control, b.with);
        const sdkName = formatCombo(b.control, b.with);
        const name = wrap(SHEET_TEXT.cellName, shown, colW[0], CELL_LINES.name);
        // the SDK name under the control, unless it is the same text (an unknown control such as paddle_1)
        const sdk = sdkName === shown ? [] : wrap(SHEET_TEXT.sdk, sdkName, colW[0], CELL_LINES.sdk);
        const action = wrap(SHEET_TEXT.cell, b.action.trim() || 'Unnamed action', colW[1], CELL_LINES.action);
        const mode = wrap(SHEET_TEXT.cell, modeText(b), colW[2], CELL_LINES.mode);
        const note = wrap(SHEET_TEXT.cell, b.note ?? '', colW[3], CELL_LINES.note);
        const nameH = put(SHEET_TEXT.cellName, ry, name, '--text', 'cell-control', colX[0], colW[0]);
        const sdkH = put(SHEET_TEXT.sdk, ry + nameH, sdk, '--muted', 'cell-sdk', colX[0], colW[0]);
        const h = Math.max(
          nameH + sdkH,
          put(SHEET_TEXT.cell, ry, action, '--text', 'cell-action', colX[1], colW[1]),
          put(SHEET_TEXT.cell, ry, mode, '--text-2', 'cell-mode', colX[2], colW[2]),
          put(SHEET_TEXT.cell, ry, note, '--text-2', 'cell-note', colX[3], colW[3]),
        );
        cy = ry + h + ROW_PAD;
        if (r < rows.length - 1) own.push({ k: 'line', pts: [[cx, cy], [cx + inner, cy]], stroke: '--border', width: 1, part: 'row-rule' });
      });
      tables.push({ x: cx, y: tableTop, w: inner, h: cy - tableTop });
    }
    bodies.push({ items: own, bottom: cy + PANEL_PAD });
    panels.push({ x, y: top, w: panelW, h: 0 });
  });
  const panelBottom = Math.max(top, ...bodies.map((b) => b.bottom));
  panels.forEach((p, i) => {
    p.h = panelBottom - top;
    panelRects.push({ k: 'rect', x: p.x, y: p.y, w: p.w, h: p.h, rx: 12, fill: '--panel', stroke: '--border', width: 1, part: 'panel' });
    items.push(panelRects[i], ...bodies[i].items);
  });

  // Footer: the mode legend (when hold, press, or toggle is used) and "Made with Kinetic".
  let fy = panelBottom + 24;
  const footerTop = fy;
  const legend = legendText(input.pads.flatMap((p) => p.bindings));
  if (legend) fy += 6 + text(SHEET_TEXT.legend, M, fy, wrap(SHEET_TEXT.legend, legend, contentW, 2), '--muted', contentW, 'legend');
  fy += text(SHEET_TEXT.footer, M, fy, [MADE_WITH], '--muted', contentW, 'made-with');
  const footer: Box = { x: M, y: footerTop, w: contentW, h: fy - footerTop };

  const height = Math.ceil(fy + M);
  if (background.k === 'rect') background.h = height;
  return { width, height, items, diagrams, header, panels, tables, footer };
}

// ------------------------------------------------------------------------------------------------ painting

/** The part of a 2D context the sheet uses (CanvasRenderingContext2D in the browser; a recording fake in tests). */
export type SheetContext = Pick<
  CanvasRenderingContext2D,
  | 'save'
  | 'restore'
  | 'translate'
  | 'scale'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'arcTo'
  | 'arc'
  | 'closePath'
  | 'fill'
  | 'stroke'
  | 'fillText'
  | 'setLineDash'
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'lineJoin'
  | 'lineCap'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
>;

export interface PaintHooks {
  /** A Path2D for SVG path data (new Path2D(d) in the browser). */
  path(d: string): Path2D;
  /** Called after each fillText with the same arguments and the current transform (auditText). */
  onText?(text: string, x: number, y: number, src: string): void;
  /** Called for each badge circle (auditDot). */
  onDot?(x: number, y: number, r: number, src: string): void;
}

/** A resolved color for a CSS variable name. */
export type ColorOf = (cssVar: string) => string;

function roundRect(ctx: SheetContext, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

function fillStroke(ctx: SheetContext, fill: string | undefined, stroke: string | undefined, width: number | undefined, dash: number[] | undefined, color: ColorOf, path?: Path2D) {
  if (fill) {
    ctx.fillStyle = color(fill);
    if (path) ctx.fill(path);
    else ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = color(stroke);
    ctx.lineWidth = width ?? 1;
    ctx.setLineDash(dash ?? []);
    if (path) ctx.stroke(path);
    else ctx.stroke();
    ctx.setLineDash([]);
  }
}

function paintText(
  ctx: SheetContext,
  t: { x: number; y: number; lines: string[]; size: number; weight: number; align: 'left' | 'right' | 'center'; lineH: number },
  font: SheetFont,
  fill: string,
  src: string,
  hooks: PaintHooks,
) {
  ctx.font = sheetFont(t.size, t.weight, font);
  ctx.fillStyle = fill;
  ctx.textAlign = t.align;
  ctx.textBaseline = 'middle';
  t.lines.forEach((line, i) => {
    const ly = t.y + i * t.lineH + t.lineH / 2;
    ctx.fillText(line, t.x, ly);
    hooks.onText?.(line, t.x, ly, src);
  });
}

/** The export color of a diagram role (the badge pair is the export accent; see diagramStyle.ts). */
export const roleVar = (role: StyleRole): string => styleVar(role, 'export');

/** Draws one diagram primitive in scene units.  Returns false for a hidden (screen-only live) primitive. */
export function paintPrimitive(ctx: SheetContext, p: Primitive, color: ColorOf, hooks: PaintHooks): boolean {
  if (p.hidden) return false;
  const c = (r: StyleRole | undefined) => (r ? roleVar(r) : undefined);
  const src = `ctl:${p.part ?? p.k}`;
  switch (p.k) {
    case 'path':
      fillStroke(ctx, c(p.fill), c(p.stroke), p.width, p.dash, color, hooks.path(p.d));
      break;
    case 'circle':
      ctx.beginPath();
      ctx.arc(p.cx, p.cy, p.r, 0, Math.PI * 2);
      fillStroke(ctx, c(p.fill), c(p.stroke), p.width, p.dash, color);
      if (p.part === 'badge') hooks.onDot?.(p.cx, p.cy, p.r, src);
      break;
    case 'rect':
      roundRect(ctx, p.x, p.y, p.w, p.h, p.rx ?? 0);
      fillStroke(ctx, c(p.fill), c(p.stroke), p.width, p.dash, color);
      break;
    case 'line':
      ctx.beginPath();
      p.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      fillStroke(ctx, undefined, c(p.stroke), p.width, p.dash, color);
      break;
    case 'text':
      paintText(ctx, p, 'ui', color(roleVar(p.role)), src, hooks);
      break;
  }
  return true;
}

/** Draws one sheet item in sheet units. */
export function paintItem(ctx: SheetContext, it: SheetItem, color: ColorOf, hooks: PaintHooks): void {
  switch (it.k) {
    case 'rect':
      roundRect(ctx, it.x, it.y, it.w, it.h, it.rx ?? 0);
      fillStroke(ctx, it.fill, it.stroke, it.width, undefined, color);
      break;
    case 'line':
      ctx.beginPath();
      it.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      fillStroke(ctx, undefined, it.stroke, it.width, undefined, color);
      break;
    case 'text':
      paintText(ctx, it, it.font, color(it.color), `ctl-sheet:${it.part}`, hooks);
      break;
  }
}

/**
 * Draws a laid-out sheet in sheet units (the caller sets the scale transform).  Each diagram is drawn right after the
 * panel it sits in.  Returns, per diagram, the primitives drawn, in order (renderSheet's dev assertion compares this
 * with the builder's list).
 */
export function paintSheet(ctx: SheetContext, layout: SheetLayout, color: ColorOf, hooks: PaintHooks): Primitive[][] {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const drawn: Primitive[][] = layout.diagrams.map(() => []);
  let panel = 0;
  const drawDiagram = (i: number) => {
    const d = layout.diagrams[i];
    if (!d) return;
    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.scale(d.scale, d.scale);
    for (const p of d.scene.prims) if (paintPrimitive(ctx, p, color, hooks)) drawn[i].push(p);
    ctx.restore();
  };
  for (const it of layout.items) {
    paintItem(ctx, it, color, hooks);
    if (it.k === 'rect' && it.part === 'panel') drawDiagram(panel++);
  }
  return drawn;
}

/** True when the drawn list is exactly the builder's list (same primitives, same order). */
export function drewSceneExactly(drawn: readonly Primitive[], scene: DiagramScene): boolean {
  return drawn.length === scene.prims.length && drawn.every((p, i) => p === scene.prims[i]);
}

/** Every CSS variable name a layout reads (sheet items and the diagram roles it uses), for the contrast tests. */
export function sheetVarNames(layout: SheetLayout): string[] {
  const out = new Set<string>();
  for (const it of layout.items) {
    if (it.k === 'text') out.add(it.color);
    else {
      if (it.k === 'rect' && it.fill) out.add(it.fill);
      if (it.stroke) out.add(it.stroke);
    }
  }
  for (const d of layout.diagrams) {
    for (const p of d.scene.prims) {
      if (p.k === 'text') out.add(roleVar(p.role));
      else {
        if (p.k !== 'line' && p.fill) out.add(roleVar(p.fill));
        if (p.stroke) out.add(roleVar(p.stroke));
      }
    }
  }
  return [...out];
}
