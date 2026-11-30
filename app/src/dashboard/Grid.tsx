// The widget grid of one tab: react-grid-layout with fixed 64 px cells.  The column count follows the window
// width but never cuts widgets off (narrow windows scroll sideways instead, so widgets keep their x/y/w/h).
// Topic drops (from the topic tree) are handled here, with green / red drop outlines:
//   - on an empty spot: a new best-fitting widget (a picker appears when several widgets fit),
//   - on a widget that can take the topic (graph, boolean grid): adds it as a series / cell,
//   - on a list layout: adds a widget to the list.
// Dragging a grid widget onto a list layout moves it into the list; dragging a list child out moves it back.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import GridLayout, { type Layout } from 'react-grid-layout';
import type { TopicInfo } from '@shared/protocol';
import type { DashboardTab, WidgetDefinition, WidgetInstance } from './types';
import { widgetDef } from './registry';
import {
  CELL,
  GAP,
  LIST_LAYOUT_TYPE,
  addWidget,
  applyPositions,
  findFreeSpot,
  findWidget,
  isFree,
  moveIntoContainer,
  moveOutOfContainer,
  setSelection,
  setVisibleCols,
  updateWidget,
  useLayout,
} from './layoutStore';
import { WidgetFrame, useStableCallback } from './WidgetFrame';
import { getDragPayload, setDragPayload } from './dragState';
import { fittingWidgets, makeInstance, sizeOf, topicInfoFor } from './widgetFactory';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { notify } from '../components/toast';
import { leafName } from '../components/format';

interface DropPreview {
  /** Placeholder rectangle on the grid (cells), or null when the drop targets a widget. */
  rect: { x: number; y: number; w: number; h: number } | null;
  ok: boolean;
  /** Widget under the cursor that would take the drop (or refuse it). */
  widgetId?: string;
  /** The topic goes into this list layout. */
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

const PICK_BEST_KEY = 'kinetic.dropPickBest';

export interface GridProps {
  tab: DashboardTab;
  editing: boolean;
  onSettings(inst: WidgetInstance): void;
  onContextMenu(e: React.MouseEvent, inst: WidgetInstance): void;
  transformScale: number;
}

export function Grid({ tab, editing, onSettings, onContextMenu, transformScale }: GridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [viewWidth, setViewWidth] = useState(0);
  const selection = useLayout((s) => s.selection);
  const fresh = useLayout((s) => s.fresh);
  const [preview, setPreview] = useState<DropPreview | null>(null);
  const [rglHover, setRglHover] = useState<string | null>(null);
  const [pick, setPick] = useState<PickState | null>(null);
  const [ratio, setRatio] = useState(transformScale);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitCols = Math.max(4, Math.floor((viewWidth - GAP) / CELL));
  const usedCols = tab.widgets.reduce((m, w) => Math.max(m, w.x + w.w), 0);
  const cols = Math.max(fitCols, usedCols);
  const gridWidth = cols * CELL + GAP;

  useEffect(() => setVisibleCols(fitCols), [fitCols]);

  // Visual px per CSS px (CSS zoom from the UI scale setting); used for drag math.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el || !el.offsetWidth) return;
    const r = el.getBoundingClientRect().width / el.offsetWidth;
    if (Number.isFinite(r) && r > 0 && Math.abs(r - ratio) > 0.001) setRatio(r);
  }, [viewWidth, transformScale, ratio]);

  const layout: Layout[] = useMemo(
    () =>
      tab.widgets.map((w) => {
        const def = w.type === LIST_LAYOUT_TYPE ? undefined : widgetDef(w.type);
        const min = w.type === LIST_LAYOUT_TYPE ? { w: 2, h: 2 } : def?.minSize ?? { w: 1, h: 1 };
        return { i: w.id, x: w.x, y: w.y, w: w.w, h: w.h, minW: min.w, minH: min.h };
      }),
    [tab.widgets],
  );

  // ---------------------------------------------------------------------------------------- HTML5 drops

  const cellAt = (clientX: number, clientY: number) => {
    const el = wrapRef.current!;
    const r = el.getBoundingClientRect();
    const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
    const x = (clientX - r.left) / k;
    const y = (clientY - r.top) / k;
    return { cx: Math.max(0, Math.floor((x - GAP / 2) / CELL)), cy: Math.max(0, Math.floor((y - GAP / 2) / CELL)) };
  };

  const widgetUnder = (clientX: number, clientY: number, skip?: Element | null) => {
    const els = document.elementsFromPoint(clientX, clientY);
    for (const el of els) {
      if (skip && skip.contains(el)) continue;
      const w = (el as HTMLElement).closest?.('[data-widget-id]') as HTMLElement | null;
      if (w && wrapRef.current?.contains(w) && !(skip && skip.contains(w))) return w;
    }
    return null;
  };

  const computePreview = (clientX: number, clientY: number): DropPreview | null => {
    const p = getDragPayload();
    if (!p) return null;
    const hit = widgetUnder(clientX, clientY);
    if (p.kind === 'topic') {
      const topic = topicInfoFor(p.name);
      if (hit) {
        const id = hit.dataset.widgetId!;
        const inst = findWidget(tab, id);
        if (!inst) return null;
        if (inst.type === LIST_LAYOUT_TYPE) return { rect: null, ok: fittingWidgets(topic).length > 0, containerId: id, label: 'Add to list' };
        const def = widgetDef(inst.type);
        let accepts = false;
        try {
          accepts = !!def?.acceptTopic?.(inst.config, topic);
        } catch {
          accepts = false;
        }
        if (accepts) return { rect: null, ok: true, widgetId: id, label: `Add ${leafName(topic.name)} to ${inst.title || def?.name}` };
        // A widget inside a list that cannot take it: add to the list instead.
        const parent = hit.dataset.parentId;
        if (parent) return { rect: null, ok: fittingWidgets(topic).length > 0, containerId: parent, label: 'Add to list' };
        return { rect: null, ok: false, widgetId: id, label: `${inst.title || def?.name || 'This widget'} cannot show this topic` };
      }
      const cands = fittingWidgets(topic);
      if (!cands.length) {
        const { cx, cy } = cellAt(clientX, clientY);
        return { rect: { x: cx, y: cy, w: 2, h: 1 }, ok: false, label: 'No widget can show this topic' };
      }
      const size = sizeOf(cands[0].def);
      const rect = placeNear(tab.widgets, clientX, clientY, size.w, size.h);
      if (rect) return { rect, ok: true, label: cands[0].def.name };
      const { cx, cy } = cellAt(clientX, clientY);
      return { rect: { x: cx, y: cy, w: size.w, h: size.h }, ok: false, label: 'No room here' };
    }
    // A list child being dragged out.
    if (hit) {
      const container = (hit.closest('[data-container-id]') as HTMLElement | null)?.dataset.containerId;
      if (container && container !== p.parentId) return { rect: null, ok: true, containerId: container, label: 'Move to this list' };
      if (container === p.parentId) return null;
      return { rect: null, ok: false, widgetId: hit.dataset.widgetId, label: 'Occupied' };
    }
    const child = findWidget(tab, p.widgetId);
    const w = Math.max(2, child?.w ?? 3);
    const h = Math.max(1, child?.h ?? 2);
    const rect = placeNear(tab.widgets, clientX, clientY, w, h);
    return rect ? { rect, ok: true } : null;
  };

  /** A free w x h rectangle containing (or near) the cell under the cursor. */
  const placeNear = (widgets: WidgetInstance[], clientX: number, clientY: number, w: number, h: number) => {
    const { cx, cy } = cellAt(clientX, clientY);
    for (let dy = 0; dy < h; dy++)
      for (let dx = 0; dx < w; dx++) {
        const r = { x: cx - dx, y: cy - dy, w, h };
        if (r.x >= 0 && r.y >= 0 && isFree(widgets, r)) return r;
      }
    return null;
  };

  const lastPreviewKey = useRef('');
  const onDragOver = (e: React.DragEvent) => {
    const p = getDragPayload();
    if (!p) return;
    e.preventDefault();
    const pv = computePreview(e.clientX, e.clientY);
    e.dataTransfer.dropEffect = pv?.ok ? (p.kind === 'child' ? 'move' : 'copy') : 'none';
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

  const createFromTopic = useCallback(
    (def: WidgetDefinition, topic: TopicInfo, target: DropTarget) => {
      if (target.kind === 'container') {
        const inst = makeInstance(def, topic);
        const container = findWidget(tab, target.id);
        updateWidget(tab.id, target.id, { children: [...(container?.children ?? []), { ...inst, x: 0, y: 0 }] });
        return;
      }
      const size = sizeOf(def);
      let pos = { x: target.x, y: target.y };
      if (!isFree(tab.widgets, { ...pos, ...size })) pos = findFreeSpot(tab.widgets, size.w, size.h, Math.max(fitCols, pos.x + size.w));
      addWidget(tab.id, makeInstance(def, topic, pos));
    },
    [tab, fitCols],
  );

  const onDrop = (e: React.DragEvent) => {
    const p = getDragPayload();
    const pv = computePreview(e.clientX, e.clientY);
    clearPreview();
    setDragPayload(null);
    if (!p) return;
    e.preventDefault();
    if (!pv || !pv.ok) {
      if (pv?.label) notify(pv.label, 'warn', { timeoutMs: 2500 });
      return;
    }
    if (p.kind === 'child') {
      if (pv.containerId) moveIntoContainer(tab.id, p.widgetId, pv.containerId);
      else if (pv.rect) moveOutOfContainer(tab.id, p.widgetId, pv.rect.x, pv.rect.y);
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
    let pickBest = false;
    try {
      pickBest = localStorage.getItem(PICK_BEST_KEY) === '1';
    } catch {
      /* ignore */
    }
    if (candidates.length === 1 || pickBest || e.altKey) createFromTopic(candidates[0].def, topic, target);
    else setPick({ x: e.clientX, y: e.clientY, topic, candidates, target });
  };

  // ---------------------------------------------------------------------------------------- RGL drags into lists

  const draggingEl = useRef<HTMLElement | null>(null);
  const onRglDrag = (_l: Layout[], _o: Layout, item: Layout, _p: Layout, e: MouseEvent, el: HTMLElement) => {
    draggingEl.current = el;
    const dragged = tab.widgets.find((w) => w.id === item.i);
    if (!dragged || dragged.type === LIST_LAYOUT_TYPE) return;
    const hit = widgetUnder(e.clientX, e.clientY, el);
    const container = (hit?.closest('[data-container-id]') as HTMLElement | null)?.dataset.containerId ?? null;
    if (container !== rglHover) setRglHover(container);
  };
  const onRglDragStop = (l: Layout[], _o: Layout, item: Layout, _p: Layout, e: MouseEvent, el: HTMLElement) => {
    const dragged = tab.widgets.find((w) => w.id === item.i);
    const hit = dragged && dragged.type !== LIST_LAYOUT_TYPE ? widgetUnder(e.clientX, e.clientY, el) : null;
    const container = (hit?.closest('[data-container-id]') as HTMLElement | null)?.dataset.containerId;
    setRglHover(null);
    draggingEl.current = null;
    if (container) {
      moveIntoContainer(tab.id, item.i, container);
      return;
    }
    applyPositions(tab.id, l);
  };
  const onResizeStop = (l: Layout[]) => applyPositions(tab.id, l);

  const stableSettings = useStableCallback(onSettings);
  const stableContext = useStableCallback(onContextMenu);

  // Drop feedback for children of list layouts.
  const childDrop = useMemo(() => {
    if (!preview?.widgetId) return undefined;
    return { [preview.widgetId]: preview.ok ? 'accept' : 'reject' } as Record<string, 'accept' | 'reject'>;
  }, [preview]);

  const pickItems: MenuEntry[] = pick
    ? [
        { kind: 'title', label: `Show ${leafName(pick.topic.name)} as…` },
        ...pick.candidates.map((c, i) => ({
          label: c.def.name,
          text: c.def.name,
          desc: i === 0 ? `Best fit · ${c.def.description}` : c.def.description,
          icon: i === 0 ? '★' : '',
          onSelect: () => createFromTopic(c.def, pick.topic, pick.target),
        })),
        { kind: 'sep' },
        {
          label: 'Always use the best fit',
          text: 'Always',
          desc: 'Skip this menu next time (change it in Settings). Alt+drop also skips it.',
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

  return (
    <div className="grid-scroll" ref={scrollRef}>
      <div
        ref={wrapRef}
        className={`grid-wrap ${editing ? 'editing' : ''} ${preview ? 'dragging-over' : ''}`}
        style={{ width: gridWidth }}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onMouseDown={(e) => {
          if (editing && e.target === e.currentTarget) setSelection([]);
        }}
      >
        {viewWidth > 0 && (
          <GridLayout
            className="grid-rgl"
            layout={layout}
            cols={cols}
            width={gridWidth}
            rowHeight={CELL - GAP}
            margin={[GAP, GAP]}
            containerPadding={[GAP, GAP]}
            compactType={null}
            preventCollision
            isDraggable={editing}
            isResizable={editing}
            isBounded={false}
            draggableHandle=".wf-drag"
            draggableCancel=".wf-nodrag"
            resizeHandles={['se', 'e', 's']}
            transformScale={ratio}
            onDrag={onRglDrag}
            onDragStop={onRglDragStop}
            onResizeStop={onResizeStop}
            useCSSTransforms
          >
            {tab.widgets.map((w) => (
              <div key={w.id} className="grid-item">
                <WidgetFrame
                  tabId={tab.id}
                  inst={w}
                  editing={editing}
                  selected={selection.includes(w.id)}
                  fresh={fresh.includes(w.id)}
                  drop={
                    rglHover === w.id
                      ? 'accept'
                      : preview && (preview.widgetId === w.id || preview.containerId === w.id)
                        ? preview.ok
                          ? 'accept'
                          : 'reject'
                        : null
                  }
                  onSettings={stableSettings}
                  onContextMenu={stableContext}
                  childDrop={w.type === LIST_LAYOUT_TYPE ? childDrop : undefined}
                />
              </div>
            ))}
          </GridLayout>
        )}
        {preview?.rect && (
          <div
            className={`drop-ghost ${preview.ok ? 'ok' : 'bad'}`}
            style={{
              left: GAP + preview.rect.x * CELL,
              top: GAP + preview.rect.y * CELL,
              width: preview.rect.w * CELL - GAP,
              height: preview.rect.h * CELL - GAP,
            }}
            aria-hidden
          >
            <span>{preview.ok ? '✓ ' : '✕ '}{preview.label}</span>
          </div>
        )}
        {!tab.widgets.length && !preview && (
          <div className="grid-empty">
            <div className="grid-empty-title">This tab is empty</div>
            <div>
              Drag a topic from the <strong>Topics</strong> panel onto the grid, or use <strong>Add widget</strong>.
            </div>
          </div>
        )}
      </div>
      {pick && <PopupMenu x={pick.x} y={pick.y} items={pickItems} onClose={() => setPick(null)} label="Choose a widget" minWidth={260} />}
    </div>
  );
}
