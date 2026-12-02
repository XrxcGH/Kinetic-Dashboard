// The widget grid of one tab: react-grid-layout with square cells whose pitch is the 'gridSize' app setting.  The
// column count follows the window width but never cuts widgets off (narrow windows scroll sideways instead, so
// widgets keep their x / y / w / h).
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
import {
  GAP,
  LIST_LAYOUT_TYPE,
  addWidget,
  applyPositions,
  ensureUnlocked,
  findFreeSpot,
  findWidget,
  isFree,
  minCellsOf,
  moveIntoContainer,
  moveOutOfContainer,
  setSelection,
  setVisibleSize,
  updateWidget,
  useGridSize,
  useLayout,
  useShowGrid,
} from './layoutStore';
import { WidgetFrame, useStableCallback, type ChildDrop, type MenuAnchor } from './WidgetFrame';
import { getDragPayload, onDragPayloadChange, setDragPayload } from './dragState';
import { fittingWidgets, listLayoutSize, makeInstance, makeListLayout, scheduleDefaultLayoutFit, sizeOf, topicInfoFor } from './widgetFactory';
import { CARD_KEYS_HINT_ID, onGridAnnounce } from './a11y';
import { DashIcon } from './icons';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { notify } from '../components/toast';
import { leafName } from '../components/format';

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

const PICK_BEST_KEY = 'kinetic.dropPickBest';
const ALL_HANDLES: ('s' | 'w' | 'e' | 'n' | 'sw' | 'nw' | 'se' | 'ne')[] = ['s', 'w', 'e', 'n', 'sw', 'nw', 'se', 'ne'];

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

export function Grid({ tab, locked, onSettings, onContextMenu, transformScale, onAddWidget, onShowTopics, onWidgetCreated }: GridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cell = useGridSize();
  const gap = GAP;
  const [showGrid] = useShowGrid();
  const [view, setView] = useState({ w: 0, h: 0 });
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
    const update = () => setView((v) => (v.w === el.clientWidth && v.h === el.clientHeight ? v : { w: el.clientWidth, h: el.clientHeight }));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitCols = Math.max(4, Math.floor((view.w - gap) / cell));
  const fitRows = Math.max(2, Math.floor((view.h - gap) / cell));
  const usedCols = tab.widgets.reduce((m, w) => Math.max(m, w.x + w.w), 0);
  const cols = Math.max(fitCols, usedCols);
  const gridWidth = cols * cell + gap;

  useEffect(() => {
    if (view.w <= 0) return;
    setVisibleSize(fitCols, fitRows);
    // An untouched default layout follows the grid's size, so it never scrolls sideways (a layout the user changed
    // is never touched).
    scheduleDefaultLayoutFit();
  }, [fitCols, fitRows, view.w]);

  // Visual px per CSS px (CSS zoom from the UI scale setting); used for drag math.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el || !el.offsetWidth) return;
    const r = el.getBoundingClientRect().width / el.offsetWidth;
    if (Number.isFinite(r) && r > 0 && Math.abs(r - ratio) > 0.001) setRatio(r);
  }, [view.w, transformScale, ratio, gridWidth]);

  // The grid lines brighten as soon as something is dragged from the side panel (before it reaches the grid).
  useEffect(() => onDragPayloadChange((p) => setPanelDrag(!!p)), []);

  const layout: Layout[] = useMemo(
    () =>
      tab.widgets.map((w) => {
        // In cells of the current grid size.  Loading a layout enlarges widgets below the minimum; a widget that is
        // still smaller (after a grid size change) keeps its size until the user resizes it.
        const min = minCellsOf(w.type);
        return { i: w.id, x: w.x, y: w.y, w: w.w, h: w.h, minW: Math.min(min.w, w.w), minH: Math.min(min.h, w.h) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tab.widgets, cell],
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
    return { cx: Math.max(0, Math.floor((x - gap / 2) / cell)), cy: Math.max(0, Math.floor((y - gap / 2) / cell)) };
  };

  /** The cells an element covers right now (a card that follows the pointer). */
  const cellsOf = (el: HTMLElement): Rect => {
    const { r, k } = wrapScale();
    const b = el.getBoundingClientRect();
    return {
      x: Math.round(((b.left - r.left) / k - gap) / cell),
      y: Math.round(((b.top - r.top) / k - gap) / cell),
      w: Math.max(1, Math.round((b.width / k + gap) / cell)),
      h: Math.max(1, Math.round((b.height / k + gap) / cell)),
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
      const rect = placeNear(tab.widgets, clientX, clientY, size.w, size.h);
      if (rect) return { rect, ok: true, label: cands[0].def.name };
      return { rect: ghost(size.w, size.h), ok: false, label: 'No room here' };
    }

    if (p.kind === 'widget') {
      const isList = p.type === LIST_LAYOUT_TYPE;
      const def = isList ? undefined : widgetDef(p.type);
      if (!isList && !def) return null;
      if (hit) {
        const container = (hit.closest('[data-container-id]') as HTMLElement | null)?.dataset.containerId;
        if (container && !isList) return { rect: null, ok: true, containerId: container, label: 'Add to this list' };
        return { rect: null, ok: false, widgetId: hit.dataset.widgetId, label: 'Taken: drop on an empty spot' };
      }
      const size = isList ? listLayoutSize() : sizeOf(def);
      const rect = placeNear(tab.widgets, clientX, clientY, size.w, size.h);
      if (rect) return { rect, ok: true, label: isList ? 'List layout' : def!.name };
      return { rect: ghost(size.w, size.h), ok: false, label: 'No room here' };
    }

    // A list child being dragged out.
    if (hit) {
      const container = (hit.closest('[data-container-id]') as HTMLElement | null)?.dataset.containerId;
      if (container && container !== p.parentId) return { rect: null, ok: true, containerId: container, label: 'Move to this list' };
      if (container === p.parentId) return null;
      return { rect: null, ok: false, widgetId: hit.dataset.widgetId, label: 'Taken: drop on an empty spot' };
    }
    const child = findWidget(tab, p.widgetId);
    const min = child ? minCellsOf(child.type) : { w: 2, h: 2 };
    const w = Math.max(2, min.w, child?.w ?? 3);
    const h = Math.max(2, min.h, child?.h ?? 2);
    const rect = placeNear(tab.widgets, clientX, clientY, w, h);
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
      if (!isFree(tab.widgets, { ...pos, ...size })) pos = findFreeSpot(tab.widgets, size.w, size.h, Math.max(fitCols, pos.x + size.w));
      addWidget(tab.id, makeInstance(def, topic, pos));
    },
    [tab, fitCols, addToContainer],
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
      else if (pv.rect) moveOutOfContainer(tab.id, p.widgetId, pv.rect.x, pv.rect.y, pv.rect.w, pv.rect.h);
      return;
    }
    if (p.kind === 'widget') {
      const def = widgetDef(p.type);
      const inst = p.type === LIST_LAYOUT_TYPE ? makeListLayout() : def ? makeInstance(def) : null;
      if (!inst) return;
      if (pv.containerId) addToContainer(pv.containerId, inst);
      else if (pv.rect) addWidget(tab.id, { ...inst, x: pv.rect.x, y: pv.rect.y });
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
    let pickBest = false;
    try {
      pickBest = localStorage.getItem(PICK_BEST_KEY) === '1';
    } catch {
      /* ignore */
    }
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
      const dragged = tab.widgets.find((w) => w.id === itemId);
      if (!dragged || dragged.type === LIST_LAYOUT_TYPE) return null;
      const p = pointOf(e);
      const hit = p ? widgetUnder(p.x, p.y, el) : null;
      return (hit?.closest('[data-container-id]') as HTMLElement | null)?.dataset.containerId ?? null;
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

  const onRglDragStop = (l: Layout[], _o: Layout, item: Layout, _p: Layout, e: MouseEvent | TouchEvent, el: HTMLElement) => {
    const container = containerUnder(item.i, e, el);
    setRglHover(null);
    setActive(null);
    if (container) {
      moveIntoContainer(tab.id, item.i, container);
      return;
    }
    applyPositions(tab.id, l);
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

  const onRglResizeStop = (l: Layout[]) => {
    setActive(null);
    applyPositions(tab.id, l);
  };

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
          icon: i === 0 ? <DashIcon name="star" /> : <span aria-hidden>{c.def.icon ?? ''}</span>,
          onSelect: () => createFromTopic(c.def, pick.topic, pick.target),
        })),
        { kind: 'sep' },
        {
          label: 'Always use the best fit',
          text: 'Always',
          desc: 'Skip this menu next time. Turn it back on in Settings → Layouts. Alt+drop also skips it.',
          checked: false,
          onSelect: () => {
            try {
              localStorage.setItem(PICK_BEST_KEY, '1');
            } catch {
              /* ignore */
            }
            createFromTopic(pick.candidates[0].def, pick.topic, pick.target);
          },
        },
      ]
    : [];

  const px = (r: Rect) => ({
    transform: `translate(${gap + r.x * cell}px, ${gap + r.y * cell}px)`,
    width: r.w * cell - gap,
    height: r.h * cell - gap,
  });

  const busy = !!active || !!preview || panelDrag;
  const wrapClass = [
    'grid-wrap',
    editing ? 'editing' : 'locked',
    showGrid ? 'show-grid' : '',
    busy ? 'is-arranging' : '',
    active?.blocked ? 'is-blocked' : '',
    active ? `is-${active.mode}` : '',
    // Room under the last row only while the selection bar floats there (or while arranging, to drop below).
    editing && selection.length > 0 ? 'has-selection' : '',
    relayout ? 'is-relayout' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="grid-scroll" ref={scrollRef}>
      <div
        ref={wrapRef}
        className={wrapClass}
        style={{ width: gridWidth, '--cell': `${cell}px`, '--gap': `${gap}px` } as React.CSSProperties}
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
            rowHeight={cell - gap}
            margin={[gap, gap]}
            containerPadding={[gap, gap]}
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
            {tab.widgets.map((w) => {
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
