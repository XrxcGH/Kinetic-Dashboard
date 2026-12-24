// The widget grid of one tab: react-grid-layout with square cells whose pitch is the 'gridSize' app setting.  Cards
// keep their x / y / w / h at every window size.
//
// Fit to window (the 'fitToWindow' app setting, on by default; user 2026-12-18): every layout (the default tabs, and
// layouts from the robot or a file) is drawn at one scale, text included, that fills the dashboard area:
// min(area width / layout width, area height / layout height), smaller to fit down to FIT_MIN_SCALE, and larger to
// fill up to FIT_MAX_SCALE (1.35; user 2026-12-21), centered across with the spare width as two gutters and
// top-aligned (layoutGeometry.cardScale and fitOffset).  A layout that does not fit at that scale scrolls down, never
// sideways: the cards past the columns that fit are shown under the others (reflowIntoCols; saved as below), and on a
// default tab the match time, the battery, and the OpMode control stay in the first screen (showFirst).  One
// scale for every tab (the widest and the tallest tab count, layoutGeometry.layoutExtents; a layout smaller than
// FIT_MIN_EXTENTS counts as that size), so a card keeps its size from tab to tab.  The side panel lies over the right
// of the grid instead of narrowing it (user 2026-12-18), so opening it never changes the scale; new cards go in the
// columns left of it (the covered width is measured from the panel, `cover`).  It is a CSS transform on .grid-wrap inside a box of the area's
// size, so the layout, its cells, and the saved positions do not change; it stays while the layout is unlocked (the
// spare cells right of and under the layout take new cards).  Pointer math measures the wrap on screen (wrapScale, and
// react-grid-layout's transformScale), so dragging, resizing, and drops from the side panel land on the right cells at
// any scale; cards that measure themselves on screen (getBoundingClientRect) see the scaled size, and their clicks
// match what they draw.
//
// Fit to window off: the grid at its own size, which scrolls.  While the side panel is open (it is opened for a moment,
// to add a widget or drag a topic in), a layout wider than the grid beside it does not scroll sideways: the cards past
// the visible columns are shown in free cells inside them (reflowIntoCols), near their own rows.  Only the view moves: the saved layout keeps every card's place, so closing
// the panel puts them back.  A card the user moves, resizes, or drops while the panel is open is saved where it is
// shown, and so is a shown-elsewhere card whose saved cells it then covers (settleOver, which follows on to the cards
// that one covers), so the saved layout never overlaps.
//
// While the layout is unlocked, cards move by their title bar and resize from every edge and corner.  Collisions are
// prevented: the dashed outline shows where the card will land, and a red outline plus a "No room" tag appears while
// the pointer is over cells that are taken.
//
// Drops from the side panel are handled here, with green / red outlines:
//   - a topic on an empty spot: a new best-fitting widget (a picker appears when several widgets fit),
//   - a topic on a widget that can take it (graph, boolean grid): adds it as a series / cell,
//   - a widget from the Widgets tab on an empty spot: a new widget at its default size,
//   - either one on a list layout: adds a widget to the list.
// Dragging a grid widget onto a list layout moves it into the list; dragging a list child out moves it back.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import GridLayout, { type Layout } from 'react-grid-layout';
import type { TopicInfo } from '@shared/protocol';
import type { DashboardTab, WidgetDefinition, WidgetInstance } from './types';
import { widgetDef } from './registry';
import { FIRST_SLOTS, atSlotPlace } from './defaultTabDefs';
import {
  GAP,
  LIST_LAYOUT_TYPE,
  addWidget,
  applyPositions,
  cardScale,
  ensureUnlocked,
  findFreeSpot,
  findWidget,
  fitExtents,
  fitOffset,
  heightWithoutLane,
  isFree,
  layoutExtents,
  minCellsOf,
  moveIntoContainer,
  moveOutOfContainer,
  nudgeWidget,
  reflowIntoCols,
  scrollToShow,
  setSelection,
  setVisibleSize,
  showFirst,
  updateWidget,
  useFitToWindow,
  useGridSize,
  useLayout,
  useShowGrid,
} from './layoutStore';
import { WidgetFrame, type ChildDrop, type MenuAnchor } from './WidgetFrame';
import { getDragPayload, onDragPayloadChange, setDragPayload } from './dragState';
import { fittingWidgets, listLayoutSize, makeInstance, makeListLayout, sizeOf, topicInfoFor } from './widgetFactory';
import { CARD_KEYS_HINT_ID, onGridAnnounce } from '../lib/a11y';
import { Icon } from '../components/icons';
import { DashIcon } from './icons';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { notify } from '../components/toast';
import { leafName } from '../lib/format';
import { shortcutLabel } from '../lib/platform';
import { DROP_PICK_BEST_KEY, readLS, writeLS } from '../lib/storage';
import { SIDE_PANEL_VISIBLE_KEY, onSidePanelChange } from './layoutSettings';
import { useStableCallback } from '../lib/hooks';
import { useUiScale } from '../lib/uiScale';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DropPreview {
  /** Outline on the grid (cells), or null when the drop targets a widget. */
  rect: Rect | null;
  ok: boolean;
  /** Widget under the cursor that would take the drop (or refuse it). */
  widgetId?: string;
  /** The topic or widget goes into this list layout. */
  containerId?: string;
  label?: string;
}

type DropTarget = { kind: 'grid'; x: number; y: number } | { kind: 'container'; id: string };

interface PickState {
  x: number;
  y: number;
  topic: TopicInfo;
  candidates: { def: WidgetDefinition; score: number }[];
  target: DropTarget;
}

/** A card being moved or resized with the mouse. */
interface ActiveMove {
  id: string;
  mode: 'drag' | 'resize';
  /** Size the card will have (cells). */
  w: number;
  h: number;
  /** Cells under the pointer that are taken: the card will not go there. */
  blocked: Rect | null;
}

const ALL_HANDLES: ('s' | 'w' | 'e' | 'n' | 'sw' | 'nw' | 'se' | 'ne')[] = ['s', 'w', 'e', 'n', 'sw', 'nw', 'se', 'ne'];

const rectsOverlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * What to save when cards land on `rects` while the view is reflowed: every card shown elsewhere whose saved cells
 * overlap a landed card is saved at its shown place, and so on for the cards that place then covers (the shown places
 * are free of each other and of the cards that fit, so the saved layout never overlaps).  `skip` is the card that
 * moved (it is saved by the caller).  Positions for applyPositions; pure, exported for tests.
 */
export function settleOver(widgets: readonly ({ id: string } & Rect)[], shown: ReadonlyMap<string, Rect>, rects: readonly Rect[], skip?: string) {
  const out: ({ i: string } & Rect)[] = [];
  const landed = rects.slice();
  const left = widgets.filter((w) => shown.has(w.id) && w.id !== skip);
  for (let changed = true; changed; ) {
    changed = false;
    for (let k = 0; k < left.length; k++) {
      const w = left[k];
      if (!landed.some((r) => rectsOverlap(r, w))) continue;
      const at = shown.get(w.id)!;
      out.push({ i: w.id, ...at });
      landed.push(at);
      left.splice(k--, 1);
      changed = true;
    }
  }
  return out;
}

let toldWideMove = false;

/** Says, once per run of the app, that a move in a window that shows cards elsewhere also counts in a larger one. */
function tellWideMove() {
  if (toldWideMove) return;
  toldWideMove = true;
  notify(shortcutLabel('This window is too small for the whole tab. Moving or resizing a card here also changes its place, and sometimes other cards, in a larger window. Ctrl+Z undoes it.'), 'info', { timeoutMs: 8000 });
}

/**
 * The pointer position of a mouse or touch event.  react-grid-layout passes the raw event, and a touch event has no
 * clientX / clientY of its own (changedTouches still has the finger on touchend, when touches is empty).
 */
function pointOf(e: MouseEvent | TouchEvent | null | undefined): { x: number; y: number } | null {
  if (!e) return null;
  const t = 'changedTouches' in e ? (e.changedTouches[0] ?? e.touches[0]) : e;
  return t && Number.isFinite(t.clientX) && Number.isFinite(t.clientY) ? { x: t.clientX, y: t.clientY } : null;
}

export interface GridProps {
  tab: DashboardTab;
  /** true = cards cannot be moved, resized, added, or removed. */
  locked: boolean;
  onSettings(inst: WidgetInstance): void;
  onContextMenu(at: MenuAnchor, inst: WidgetInstance): void;
  transformScale: number;
  /** Empty-tab actions. */
  onAddWidget(): void;
  onShowTopics(): void;
  /** A widget was dropped from the Widgets tab (the page opens its settings when it has any). */
  onWidgetCreated?(inst: WidgetInstance): void;
}

/** The list layout (its id) that `el` is inside, if any. */
function containerIdOf(el: Element | null | undefined): string | undefined {
  return (el?.closest('[data-container-id]') as HTMLElement | null | undefined)?.dataset.containerId;
}

export function Grid({ tab, locked, onSettings, onContextMenu, transformScale, onAddWidget, onShowTopics, onWidgetCreated }: GridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cell = useGridSize();
  const [showGrid] = useShowGrid();
  const [fitOn] = useFitToWindow();
  const wholeLayout = useLayout((s) => s.layout);
  // The grid's visible size, and whether the side panel is open beside it (read when the size changes: opening or
  // closing the panel is what changes it).
  const [view, setView] = useState({ w: 0, h: 0, fitH: 0, panel: false, winW: 0, winH: 0, ui: 1 });
  /** Px of the grid's width (from the right) that the side panel covers while it lies over the grid; 0 otherwise. */
  const [cover, setCover] = useState(0);
  const selection = useLayout((s) => s.selection);
  const fresh = useLayout((s) => s.fresh);
  const removing = useLayout((s) => s.removing);
  const [preview, setPreview] = useState<DropPreview | null>(null);
  const [panelDrag, setPanelDrag] = useState(false);
  const [rglHover, setRglHover] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveMove | null>(null);
  const [pick, setPick] = useState<PickState | null>(null);
  const [ratio, setRatio] = useState(transformScale);
  const [announce, setAnnounce] = useState('');
  const [relayout, setRelayout] = useState(false);
  /** The wrap's own height in layout px (its box before the Fit to window scale), for the scaled scroll area. */
  const [wrapH, setWrapH] = useState(0);
  const editing = !locked;

  // Keyboard moves and resizes are announced here (one live region that stays mounted).  Clearing it first lets the
  // same message be read again.
  useEffect(() => {
    let raf = 0;
    const off = onGridAnnounce((msg) => {
      setAnnounce('');
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setAnnounce(msg));
    });
    return () => {
      off();
      cancelAnimationFrame(raf);
    };
  }, []);

  // react-grid-layout places the cards with left and top at first, then with transforms: that change would glide every
  // card in from the top left.  So nothing glides until the cards have been painted at their places.
  const measured = view.w > 0;
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (!measured) return;
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => setPlaced(true));
    });
    return () => cancelAnimationFrame(raf);
  }, [measured]);

  // A grid size change moves and resizes every card at once: let the cards glide to their places, but skip the size
  // animation (each frame of it would re-render every widget).
  const firstCell = useRef(true);
  useEffect(() => {
    if (firstCell.current) {
      firstCell.current = false;
      return;
    }
    setRelayout(true);
    const t = window.setTimeout(() => setRelayout(false), 320);
    return () => clearTimeout(t);
  }, [cell]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const panel = readLS(SIDE_PANEL_VISIBLE_KEY) === '1';
      const lane = document.querySelector<HTMLElement>('.toast-lane')?.offsetHeight ?? 0;
      setView((v) => {
        // The full width with Fit to window on: a scrollbar that comes or goes must not change the scale or the columns.
        const w = fitOn ? el.offsetWidth : el.clientWidth;
        const h = el.clientHeight;
        const { scale: ui, cssZoom } = useUiScale.getState();
        const next = { w, h, fitH: heightWithoutLane(h, lane, v.fitH), panel, winW: window.innerWidth / cssZoom, winH: window.innerHeight / cssZoom, ui };
        return (Object.keys(next) as (keyof typeof next)[]).every((k) => v[k] === next[k]) ? v : next;
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitOn]);

  // The side panel over the grid (Fit to window on): how far it reaches over the grid's right side, from the layout
  // boxes (offsetLeft / offsetTop are not moved by its slide-in transform).  Beside the grid, under it (a narrow
  // window), hidden, or sliding out, it covers nothing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const area = el.offsetParent as HTMLElement | null;
      const p = el.closest('.dash-body')?.querySelector<HTMLElement>('.side-panel:not(.closing)');
      let c = 0;
      if (area && p && p.offsetParent === area.offsetParent) {
        const left = area.offsetLeft + el.offsetLeft;
        const top = area.offsetTop + el.offsetTop;
        const overlaps = p.offsetTop < top + el.clientHeight && p.offsetTop + p.offsetHeight > top && p.offsetLeft < left + el.clientWidth;
        if (overlaps) c = Math.max(0, Math.round(left + el.clientWidth - p.offsetLeft));
      }
      setCover((v) => (v === c ? v : c));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const off = onSidePanelChange(measure);
    return () => {
      ro.disconnect();
      off();
    };
  }, []);

  // Fit to window: one scale for the whole layout, centered across and top-aligned in the area (see the top of this
  // file).  An empty layout is not scaled (its "This tab is empty" card stays at its own size).
  const usedExtents = useMemo(() => layoutExtents(wholeLayout), [wholeLayout]);
  const extents = useMemo(() => fitExtents(usedExtents, cell), [usedExtents, cell]);
  const scaled = fitOn && view.w > 0 && view.h > 0 && usedExtents.cols > 0;
  /** What the layout is scaled to: the area as it is without a message, so an open message never shrinks the cards. */
  const area = scaled ? { w: view.w, h: view.fitH } : view;
  const scale = scaled ? cardScale(extents, area, { w: view.winW, h: view.winH }, view.ui, cell, GAP) : 1;
  /** The spare room left of the scaled layout (layout px), so it is centered across; 0 x 0 when not scaled. */
  const offset = scaled ? fitOffset(extents, area, cell, GAP, scale) : { x: 0, y: 0 };

  // The columns and rows on screen at this scale (where new cards go): right of the centered layout, the spare room
  // holds more cells, up to the side panel when it lies over the grid.
  const fitCols = Math.max(4, Math.floor(((view.w - cover) / scale - offset.x - GAP) / cell));
  const fitRows = Math.max(2, Math.floor((area.h / scale - offset.y - GAP) / cell));
  const savedCols = tab.widgets.reduce((m, w) => Math.max(m, w.x + w.w), 0);
  // At its scale the layout is wider or taller than the area (half a px is rounding): the grid scrolls down.
  const tooWide = scaled && (extents.cols * cell + GAP) * scale > view.w + 0.5;
  const tooTall = scaled && (extents.rows * cell + GAP) * scale > area.h + 0.5;
  // The columns the cards are shown in: those that fit the area when the scaled layout is too wide (the side panel over
  // it does not count, so opening it moves nothing), and with Fit to window off those beside the open side panel.
  const intoCols = tooWide ? Math.max(4, Math.floor((view.w / scale - GAP) / cell)) : !scaled && view.panel && view.w > 0 ? fitCols : Infinity;
  // The default tabs' most important cards stay in the first screen of a window that is too small for the tab.
  const first = useMemo(() => {
    if (!tooWide && !tooTall) return null;
    const byId = new Map(tab.widgets.map((w) => [w.id, w]));
    const ids = FIRST_SLOTS.flatMap((slot) => tab.widgets.filter((w) => w.config?.slot === slot).map((w) => w.id));
    if (!ids.length) return null;
    const own = (id: string) => !atSlotPlace(byId.get(id)!.config?.slot, byId.get(id)!, cell);
    return showFirst(tab.widgets, Math.min(intoCols, extents.cols), fitRows, ids, own, (id) => minCellsOf(byId.get(id)!.type), 64 / cell);
  }, [tooWide, tooTall, tab.widgets, intoCols, extents.cols, fitRows, cell]);
  const reflowed = useMemo(
    () => first ?? (savedCols > intoCols ? reflowIntoCols(tab.widgets, intoCols, scaled) : null),
    [first, scaled, savedCols, intoCols, tab.widgets],
  );
  /** The cards in the order they are read and tabbed through: the saved one, or that of the places `first` gives them. */
  const inOrder = useMemo(() => (first ? [...first.keys()].map((id) => tab.widgets.find((w) => w.id === id)!) : tab.widgets), [first, tab.widgets]);
  /** The cards where they are shown: the saved places, or the reflowed ones for the cards past the columns. */
  const shown = useMemo(() => (reflowed?.size ? tab.widgets.map((w) => (reflowed.has(w.id) ? { ...w, ...reflowed.get(w.id)! } : w)) : tab.widgets), [reflowed, tab.widgets]);
  const usedCols = shown.reduce((m, w) => Math.max(m, w.x + w.w), 0);
  const cols = Math.max(fitCols, usedCols);
  const gridWidth = cols * cell + GAP;
  /** Positions that save the cards shown elsewhere whose saved cells `rects` now cover (none without a reflow). */
  const settle = (rects: Rect[], skip?: string) => (reflowed?.size ? settleOver(tab.widgets, reflowed, rects, skip) : []);

  useEffect(() => {
    if (view.w <= 0) return;
    // The grid on screen at this scale: where new cards go.
    setVisibleSize(fitCols, fitRows);
  }, [fitCols, fitRows, view.w]);

  // Visual px per CSS px (CSS zoom from the UI scale setting, times the Fit to window scale); used for drag math.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el || !el.offsetWidth) return;
    const r = el.getBoundingClientRect().width / el.offsetWidth;
    if (Number.isFinite(r) && r > 0 && Math.abs(r - ratio) > 0.001) setRatio(r);
  }, [view.w, transformScale, ratio, gridWidth, scale]);

  // The wrap's layout height (a transform does not change it), for the scroll area of a scaled grid.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setWrapH((h) => (h === el.offsetHeight ? h : el.offsetHeight));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The grid lines brighten as soon as something is dragged from the side panel (before it reaches the grid).
  useEffect(() => onDragPayloadChange((p) => setPanelDrag(!!p)), []);

  const layout: Layout[] = useMemo(
    () =>
      shown.map((w) => {
        // In cells of the current grid size.  Loading a layout enlarges widgets below the minimum; a widget that is
        // still smaller (after a grid size change) keeps its size until the user resizes it.
        const min = minCellsOf(w.type);
        return { i: w.id, x: w.x, y: w.y, w: w.w, h: w.h, minW: Math.min(min.w, w.w), minH: Math.min(min.h, w.h) };
      }),
    // `cell` on purpose: minCellsOf() answers in cells of the current grid size.
    [shown, cell],
  );

  // ---------------------------------------------------------------------------------------- geometry

  /** Scale between the wrap's layout px and the screen (UI zoom). */
  const wrapScale = () => {
    const el = wrapRef.current!;
    const r = el.getBoundingClientRect();
    return { r, k: el.offsetWidth ? r.width / el.offsetWidth : 1 };
  };

  const cellAt = (clientX: number, clientY: number) => {
    const { r, k } = wrapScale();
    const x = (clientX - r.left) / k;
    const y = (clientY - r.top) / k;
    return { cx: Math.max(0, Math.floor((x - GAP / 2) / cell)), cy: Math.max(0, Math.floor((y - GAP / 2) / cell)) };
  };

  /** The cells an element covers right now (a card that follows the pointer). */
  const cellsOf = (el: HTMLElement): Rect => {
    const { r, k } = wrapScale();
    const b = el.getBoundingClientRect();
    return {
      x: Math.round(((b.left - r.left) / k - GAP) / cell),
      y: Math.round(((b.top - r.top) / k - GAP) / cell),
      w: Math.max(1, Math.round((b.width / k + GAP) / cell)),
      h: Math.max(1, Math.round((b.height / k + GAP) / cell)),
    };
  };

  const widgetUnder = (clientX: number, clientY: number, skip?: Element | null) => {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const els = document.elementsFromPoint(clientX, clientY);
    for (const el of els) {
      if (skip && skip.contains(el)) continue;
      const w = (el as HTMLElement).closest?.('[data-widget-id]') as HTMLElement | null;
      if (w && wrapRef.current?.contains(w) && !(skip && skip.contains(w))) return w;
    }
    return null;
  };

  /**
   * A free w x h rectangle that contains the cell under the cursor, as centered on it as possible, and inside the
   * visible columns (a drop near the right edge never hangs off the grid).
   */
  const placeNear = (widgets: WidgetInstance[], clientX: number, clientY: number, w: number, h: number): Rect | null => {
    const { cx, cy } = cellAt(clientX, clientY);
    const maxX = Math.max(0, cols - w);
    const offsets: { dx: number; dy: number; d: number }[] = [];
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) offsets.push({ dx, dy, d: Math.abs(dx - (w - 1) / 2) + Math.abs(dy - (h - 1) / 2) });
    offsets.sort((a, b) => a.d - b.d);
    for (const o of offsets) {
      const r = { x: cx - o.dx, y: cy - o.dy, w, h };
      if (r.x >= 0 && r.x <= maxX && r.y >= 0 && isFree(widgets, r)) return r;
    }
    // Wider than the grid: start it at the left edge.
    if (w > cols) {
      for (let dy = 0; dy < h; dy++) {
        const r = { x: 0, y: cy - dy, w, h };
        if (r.y >= 0 && isFree(widgets, r)) return r;
      }
    }
    return null;
  };

  // ---------------------------------------------------------------------------------------- HTML5 drops

  const computePreview = (clientX: number, clientY: number): DropPreview | null => {
    const p = getDragPayload();
    if (!p) return null;
    const { cx, cy } = cellAt(clientX, clientY);
    // A refused drop's outline also stays inside the grid (no sideways scrollbar flashes during the drag).
    const ghost = (w: number, h: number): Rect => ({ x: Math.min(cx, Math.max(0, cols - w)), y: cy, w, h });
    if (locked) return { rect: ghost(3, 2), ok: false, label: 'The layout is locked' };
    const hit = widgetUnder(clientX, clientY);

    if (p.kind === 'topic') {
      const topic = topicInfoFor(p.name);
      if (hit) {
        const id = hit.dataset.widgetId!;
        const inst = findWidget(tab, id);
        if (!inst) return null;
        if (inst.type === LIST_LAYOUT_TYPE) return { rect: null, ok: fittingWidgets(topic).length > 0, containerId: id, label: 'Add to this list' };
        const def = widgetDef(inst.type);
        let accepts = false;
        try {
          accepts = !!def?.acceptTopic?.(inst.config, topic);
        } catch {
          accepts = false;
        }
        if (accepts) return { rect: null, ok: true, widgetId: id, label: `Add ${leafName(topic.name)} here` };
        // A widget inside a list that cannot take it: add to the list instead.
        const parent = hit.dataset.parentId;
        if (parent) return { rect: null, ok: fittingWidgets(topic).length > 0, containerId: parent, label: 'Add to this list' };
        return { rect: null, ok: false, widgetId: id, label: `${inst.title || def?.name || 'This widget'} cannot show this topic` };
      }
      const cands = fittingWidgets(topic);
      if (!cands.length) return { rect: ghost(3, 2), ok: false, label: 'No widget can show this topic' };
      const size = sizeOf(cands[0].def);
      const rect = placeNear(shown, clientX, clientY, size.w, size.h);
      if (rect) return { rect, ok: true, label: cands[0].def.name };
      return { rect: ghost(size.w, size.h), ok: false, label: 'No room here' };
    }

    if (p.kind === 'widget') {
      const isList = p.type === LIST_LAYOUT_TYPE;
      const def = isList ? undefined : widgetDef(p.type);
      if (!isList && !def) return null;
      if (hit) {
        const container = containerIdOf(hit);
        if (container && !isList) return { rect: null, ok: true, containerId: container, label: 'Add to this list' };
        return { rect: null, ok: false, widgetId: hit.dataset.widgetId, label: 'Taken: drop on an empty spot' };
      }
      const size = isList ? listLayoutSize() : sizeOf(def);
      const rect = placeNear(shown, clientX, clientY, size.w, size.h);
      if (rect) return { rect, ok: true, label: isList ? 'List layout' : def!.name };
      return { rect: ghost(size.w, size.h), ok: false, label: 'No room here' };
    }

    // A list child being dragged out.
    if (hit) {
      const container = containerIdOf(hit);
      if (container && container !== p.parentId) return { rect: null, ok: true, containerId: container, label: 'Move to this list' };
      if (container === p.parentId) return null;
      return { rect: null, ok: false, widgetId: hit.dataset.widgetId, label: 'Taken: drop on an empty spot' };
    }
    const child = findWidget(tab, p.widgetId);
    const min = child ? minCellsOf(child.type) : { w: 2, h: 2 };
    const w = Math.max(2, min.w, child?.w ?? 3);
    const h = Math.max(2, min.h, child?.h ?? 2);
    const rect = placeNear(shown, clientX, clientY, w, h);
    return rect ? { rect, ok: true, label: child?.title || 'Move here' } : { rect: ghost(w, h), ok: false, label: 'No room here' };
  };

  const lastPreviewKey = useRef('');
  const onDragOver = (e: React.DragEvent) => {
    const p = getDragPayload();
    if (!p) return;
    e.preventDefault();
    const pv = computePreview(e.clientX, e.clientY);
    // The drop stays allowed even when it will be refused, so the user gets a message that says why.
    e.dataTransfer.dropEffect = p.kind === 'child' ? 'move' : 'copy';
    const key = JSON.stringify(pv);
    if (key !== lastPreviewKey.current) {
      lastPreviewKey.current = key;
      setPreview(pv);
    }
  };

  const clearPreview = () => {
    lastPreviewKey.current = '';
    setPreview(null);
  };

  const onDragLeave = (e: React.DragEvent) => {
    if (!wrapRef.current?.contains(e.relatedTarget as Node)) clearPreview();
  };

  const addToContainer = useCallback(
    (containerId: string, inst: WidgetInstance) => {
      const container = findWidget(tab, containerId);
      updateWidget(tab.id, containerId, { children: [...(container?.children ?? []), { ...inst, x: 0, y: 0 }] });
    },
    [tab],
  );

  const createFromTopic = useCallback(
    (def: WidgetDefinition, topic: TopicInfo, target: DropTarget) => {
      if (target.kind === 'container') {
        addToContainer(target.id, makeInstance(def, topic));
        return;
      }
      const size = sizeOf(def);
      let pos = { x: target.x, y: target.y };
      if (!isFree(shown, { ...pos, ...size })) pos = findFreeSpot(shown, size.w, size.h, Math.max(fitCols, pos.x + size.w));
      const moved = reflowed?.size ? settleOver(tab.widgets, reflowed, [{ ...pos, ...size }]) : [];
      if (moved.length) applyPositions(tab.id, moved);
      addWidget(tab.id, makeInstance(def, topic, pos));
    },
    [tab, fitCols, addToContainer, shown, reflowed],
  );

  const onDrop = (e: React.DragEvent) => {
    const p = getDragPayload();
    const pv = computePreview(e.clientX, e.clientY);
    clearPreview();
    setDragPayload(null);
    if (!p) return;
    e.preventDefault();
    if (locked) {
      ensureUnlocked(p.kind === 'child' ? 'move widgets' : 'add widgets');
      return;
    }
    if (!pv || !pv.ok) {
      if (pv?.label) notify(`${pv.label}.`, 'warn', { timeoutMs: 2500 });
      return;
    }
    if (p.kind === 'child') {
      if (pv.containerId) moveIntoContainer(tab.id, p.widgetId, pv.containerId);
      else if (pv.rect) {
        const moved = settle([pv.rect]);
        if (moved.length) applyPositions(tab.id, moved);
        moveOutOfContainer(tab.id, p.widgetId, pv.rect.x, pv.rect.y, pv.rect.w, pv.rect.h);
      }
      return;
    }
    if (p.kind === 'widget') {
      const def = widgetDef(p.type);
      const inst = p.type === LIST_LAYOUT_TYPE ? makeListLayout() : def ? makeInstance(def) : null;
      if (!inst) return;
      if (pv.containerId) addToContainer(pv.containerId, inst);
      else if (pv.rect) {
        const moved = settle([pv.rect]);
        if (moved.length) applyPositions(tab.id, moved);
        addWidget(tab.id, { ...inst, x: pv.rect.x, y: pv.rect.y });
      }
      onWidgetCreated?.(inst);
      return;
    }
    const topic = topicInfoFor(p.name);
    if (pv.widgetId) {
      const inst = findWidget(tab, pv.widgetId);
      const def = inst && widgetDef(inst.type);
      const next = inst && def?.acceptTopic?.(inst.config, topic);
      if (inst && next) {
        updateWidget(tab.id, inst.id, { config: next as Record<string, unknown> });
        notify(`Added ${leafName(topic.name)} to ${inst.title || def?.name}.`, 'ok', { timeoutMs: 2000 });
      }
      return;
    }
    const target: DropTarget = pv.containerId ? { kind: 'container', id: pv.containerId } : { kind: 'grid', x: pv.rect!.x, y: pv.rect!.y };
    const candidates = fittingWidgets(topic);
    if (!candidates.length) return;
    const pickBest = readLS(DROP_PICK_BEST_KEY) === '1';
    if (candidates.length === 1 || pickBest || e.altKey) createFromTopic(candidates[0].def, topic, target);
    else setPick({ x: e.clientX, y: e.clientY, topic, candidates, target });
  };

  // ---------------------------------------------------------------------------------------- moving and resizing cards

  const setActiveIfChanged = (next: ActiveMove) =>
    setActive((cur) => (cur && cur.id === next.id && cur.mode === next.mode && cur.w === next.w && cur.h === next.h && sameRect(cur.blocked, next.blocked) ? cur : next));

  /**
   * The list layout under the pointer while a card is dragged (the card would go into it).  Never throws: an error
   * here would escape into react-grid-layout before it updates its own state and leave the grid stuck mid-drag.
   */
  const containerUnder = (itemId: string, e: MouseEvent | TouchEvent, el: HTMLElement): string | null => {
    try {
      const dragged = shown.find((w) => w.id === itemId);
      if (!dragged || dragged.type === LIST_LAYOUT_TYPE) return null;
      const p = pointOf(e);
      const hit = p ? widgetUnder(p.x, p.y, el) : null;
      return containerIdOf(hit) ?? null;
    } catch {
      return null;
    }
  };

  const onRglDrag = (_l: Layout[], _o: Layout, item: Layout, _p: Layout, e: MouseEvent | TouchEvent, el: HTMLElement) => {
    // Over a list layout: the card would go into the list.
    const container = containerUnder(item.i, e, el);
    if (container !== rglHover) setRglHover(container);
    try {
      // The grid keeps the card on its last free cells; when the pointer is over taken cells, say so.
      const at = cellsOf(el);
      const want = { x: Math.min(Math.max(0, at.x), Math.max(0, cols - item.w)), y: Math.max(0, at.y), w: item.w, h: item.h };
      const blocked = !container && (want.x !== item.x || want.y !== item.y) ? want : null;
      setActiveIfChanged({ id: item.i, mode: 'drag', w: item.w, h: item.h, blocked });
    } catch {
      /* feedback only */
    }
  };

  const onRglDragStop = (l: Layout[], o: Layout, item: Layout, _p: Layout, e: MouseEvent | TouchEvent, el: HTMLElement) => {
    const container = containerUnder(item.i, e, el);
    setRglHover(null);
    setActive(null);
    if (container) {
      moveIntoContainer(tab.id, item.i, container);
      return;
    }
    // Reflowed: only the card that moved is saved (the others are where they were), with the shown-elsewhere cards
    // whose saved cells it now covers.  A click on a title bar without a move saves nothing (a card shown elsewhere
    // keeps its saved place).
    if (!reflowed?.size) applyPositions(tab.id, l);
    else if (!sameRect(item, o)) {
      applyPositions(tab.id, [item, ...settle([item], item.i)]);
      if (scaled) tellWideMove();
    }
  };

  const onRglResize = (_l: Layout[], _o: Layout, item: Layout, _p: Layout, _e: MouseEvent | TouchEvent, el: HTMLElement) => {
    try {
      // `el` is the handle; the card is its grid item.
      const card = (el.closest('.react-grid-item') as HTMLElement | null) ?? el;
      const at = cellsOf(card);
      const blocked = at.w > item.w || at.h > item.h ? { x: item.x, y: item.y, w: at.w, h: at.h } : null;
      setActiveIfChanged({ id: item.i, mode: 'resize', w: item.w, h: item.h, blocked: blocked ? { ...blocked, x: Math.min(item.x, at.x), y: Math.min(item.y, at.y) } : null });
    } catch {
      /* feedback only */
    }
  };

  const onRglResizeStop = (l: Layout[], o: Layout, item: Layout) => {
    setActive(null);
    if (!reflowed?.size) applyPositions(tab.id, l);
    else if (!sameRect(item, o)) {
      applyPositions(tab.id, [item, ...settle([item], item.i)]);
      if (scaled) tellWideMove();
    }
  };

  /** Keyboard moves work on the cards as shown, inside the columns the mouse has, and keep the card in view. */
  const nudge = useStableCallback((id: string, delta: Parameters<typeof nudgeWidget>[2], min: { w: number; h: number }) => {
    const focused = document.activeElement as HTMLElement | null;
    const r = nudgeWidget(tab.id, id, delta, min, scaled || reflowed ? { widgets: shown, cols, settle: (rect) => settle([rect], id) } : undefined);
    if (r.ok) {
      if (scaled && reflowed?.size) tellWideMove();
      const { y, h } = r.rect;
      // Two frames: the grid has its new height by then.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const el = scrollRef.current;
          // The move can change the order of the cards, which takes the focus off a card that is put elsewhere in it.
          if (document.activeElement === document.body && focused?.isConnected) focused.focus({ preventScroll: true });
          if (el) el.scrollTop = scrollToShow(y * cell * scale, ((y + h) * cell + GAP) * scale, el.scrollTop, el.clientHeight);
        }),
      );
    }
    return r;
  });

  const stableSettings = useStableCallback(onSettings);
  const stableContext = useStableCallback(onContextMenu);

  // Drop feedback (ring and words) for a child of a list layout, given only to the list that holds it.
  const childDrop = useMemo(() => {
    if (!preview?.widgetId) return undefined;
    const parent = tab.widgets.find((w) => w.children?.some((c) => c.id === preview.widgetId));
    if (!parent) return undefined;
    const drop: ChildDrop = { id: preview.widgetId, state: preview.ok ? 'accept' : 'reject', label: preview.label ?? '' };
    return { parentId: parent.id, drop };
  }, [preview, tab.widgets]);

  const pickItems: MenuEntry[] = pick
    ? [
        { kind: 'title', label: `Show ${leafName(pick.topic.name)} as` },
        ...pick.candidates.map((c, i) => ({
          label: c.def.name,
          text: c.def.name,
          desc: i === 0 ? `Best fit · ${c.def.description}` : c.def.description,
          icon: i === 0 ? <DashIcon name="star" /> : c.def.icon && <Icon name={c.def.icon} />,
          onSelect: () => createFromTopic(c.def, pick.topic, pick.target),
        })),
        { kind: 'sep' },
        {
          label: 'Always use the best fit',
          text: 'Always',
          desc: 'Skip this menu next time. Turn it back on in Settings > Layouts. Alt+drop also skips it.',
          checked: false,
          onSelect: () => {
            writeLS(DROP_PICK_BEST_KEY, '1');
            createFromTopic(pick.candidates[0].def, pick.topic, pick.target);
          },
        },
      ]
    : [];

  const px = (r: Rect) => ({
    transform: `translate(${GAP + r.x * cell}px, ${GAP + r.y * cell}px)`,
    width: r.w * cell - GAP,
    height: r.h * cell - GAP,
  });

  const busy = !!active || !!preview || panelDrag;
  const wrapClass = [
    'grid-wrap',
    editing ? 'editing' : 'locked',
    showGrid ? 'show-grid' : '',
    busy ? 'is-arranging' : '',
    active?.blocked ? 'is-blocked' : '',
    active ? `is-${active.mode}` : '',
    relayout ? 'is-relayout' : '',
    placed ? '' : 'is-placing',
  ]
    .filter(Boolean)
    .join(' ');

  // Scaled: the wrap starts where the centered layout starts and fills the rest of the view at its scale (its min size
  // is that rest in layout px), drawn from its top-left corner, inside a box of the view's size that clips its unscaled
  // layout box.  The grid scrolls (.can-scroll) only when the layout does not fit, or a message takes part of its height.
  const wrapStyle = {
    width: gridWidth,
    '--cell': `${cell}px`,
    '--gap': `${GAP}px`,
    '--fit-scale': scale,
    ...(scaled
      ? {
          minWidth: view.w / scale - offset.x,
          minHeight: area.h / scale - offset.y,
          transform: `translate(${offset.x * scale}px, ${offset.y * scale}px) scale(${scale})`,
          transformOrigin: '0 0',
        }
      : null),
  } as React.CSSProperties;
  const onScreen = (layoutPx: number, viewPx: number) => (layoutPx * scale <= viewPx + 0.5 ? viewPx : Math.ceil(layoutPx * scale));
  const fitBox: React.CSSProperties | null = scaled
    ? {
        width: onScreen(offset.x + Math.max(gridWidth, view.w / scale - offset.x), view.w),
        height: onScreen(offset.y + Math.max(wrapH, area.h / scale - offset.y), area.h),
        overflow: 'clip',
      }
    : null;

  const wrap = (
    <div
      ref={wrapRef}
      className={wrapClass}
      style={wrapStyle}
      data-fit-scale={scaled ? scale : undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onMouseDown={(e) => {
        // A click on the empty canvas clears the selection.
        if (editing && !(e.target as HTMLElement).closest('.react-grid-item, .grid-empty-card')) setSelection([]);
      }}
    >
      <div className="grid-lines" aria-hidden />
      {view.w > 0 && (
        <GridLayout
          className="grid-rgl"
          layout={layout}
          cols={cols}
          width={gridWidth}
          rowHeight={cell - GAP}
          margin={[GAP, GAP]}
          containerPadding={[GAP, GAP]}
          compactType={null}
          preventCollision
          isDraggable={editing}
          isResizable={editing}
          isBounded={false}
          draggableHandle=".wf-drag"
          draggableCancel=".wf-nodrag"
          resizeHandles={ALL_HANDLES}
          transformScale={ratio}
          onDrag={onRglDrag}
          onDragStop={onRglDragStop}
          onResize={onRglResize}
          onResizeStop={onRglResizeStop}
          useCSSTransforms
        >
          {inOrder.map((w) => {
            const mine = active?.id === w.id ? active : null;
            const dropState =
              rglHover === w.id
                ? 'accept'
                : preview && (preview.widgetId === w.id || preview.containerId === w.id)
                  ? preview.ok
                    ? 'accept'
                    : 'reject'
                  : null;
            return (
              <div key={w.id} className={`grid-item${removing.includes(w.id) ? ' is-removing' : ''}`}>
                <WidgetFrame
                  tabId={tab.id}
                  inst={w}
                  editing={editing}
                  selected={selection.includes(w.id)}
                  fresh={fresh.includes(w.id)}
                  removing={removing.includes(w.id)}
                  drop={dropState}
                  dropLabel={rglHover === w.id ? 'Move into this list' : dropState ? preview?.label : undefined}
                  onSettings={stableSettings}
                  onContextMenu={stableContext}
                  onNudge={nudge}
                  childDrop={childDrop?.parentId === w.id ? childDrop.drop : undefined}
                />
                {mine && (mine.mode === 'resize' || mine.blocked) && (
                  <div className={`size-badge${mine.blocked ? ' bad' : ''}`} role="status">
                    {mine.mode === 'resize' ? `${mine.blocked ? '✕ No room · ' : ''}${mine.w} × ${mine.h}` : '✕ These cells are taken'}
                  </div>
                )}
              </div>
            );
          })}
        </GridLayout>
      )}
      {active?.blocked && <div className="drop-ghost bad under" style={px(active.blocked)} aria-hidden />}
      {preview?.rect && (
        <div className={`drop-ghost ${preview.ok ? 'ok' : 'bad'}`} style={px(preview.rect)} aria-hidden>
          <span className="drop-ghost-label">
            {preview.ok ? '✓ ' : '✕ '}
            {preview.label}
            {preview.ok && <span className="drop-ghost-size">{` ${preview.rect.w} × ${preview.rect.h}`}</span>}
          </span>
        </div>
      )}
      {!tab.widgets.length && !preview && (
        <div className="grid-empty">
          <div className="grid-empty-card empty">
            <div className="empty-icon" aria-hidden>
              <DashIcon name="widgets" size={26} />
            </div>
            <div className="empty-title">This tab is empty</div>
            <p className="empty-hint">
              {locked
                ? 'The layout is locked. Unlock it (press L) to add widgets to this tab.'
                : 'Add a widget from the Widgets tab of the side panel, or drag a robot value from the Topics tab onto the grid. Widgets move by their title bar and resize from any edge.'}
            </p>
            <div className="empty-actions">
              <button className="btn primary" onClick={onAddWidget}>
                <DashIcon name="plus" /> Add a widget
              </button>
              <button className="btn" onClick={onShowTopics}>
                <DashIcon name="topics" /> Show topics
              </button>
            </div>
            <p className="grid-empty-tip hint">
              Shortcuts: <span className="kbd">A</span> widgets, <span className="kbd">T</span> topics, <span className="kbd">?</span> all shortcuts.
            </p>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className={`grid-scroll${scaled ? ' is-fit' : ''}${scaled && (tooWide || tooTall || area.h > view.h) ? ' can-scroll' : ''}${fitOn ? ' fit-window' : ''}`} ref={scrollRef}>
      {/* Always rendered (a box of no layout of its own while unscaled), so the cards never mount again when the
          scale starts or ends (a graph keeps its history). */}
      <div className="grid-fit" style={fitBox ?? { display: 'contents' }}>
        {wrap}
      </div>
      {pick && <PopupMenu x={pick.x} y={pick.y} items={pickItems} onClose={() => setPick(null)} label="Choose a widget" minWidth={280} />}
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>
      <div className="sr-only" id={CARD_KEYS_HINT_ID}>
        Space selects the widget. Then the arrow keys move it and Shift with the arrow keys resizes it. Enter opens its settings, F2 renames it, and
        Delete removes the selected widgets.
      </div>
    </div>
  );
}

function sameRect(a: Rect | null, b: Rect | null) {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}
