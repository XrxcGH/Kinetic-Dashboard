// One mechanism on the Mechanism view card: its drawing and its words.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useRobot } from '../../robot/store';
import { formatNumber } from '../../lib/format';
import {
  dragValue, drawMechanism, polar, rollerDirection, type Drawing, type Range, type Shape, type Tone,
} from './mechanismDrawing';
import { mechStatus, type MechStatus } from './mechanismStatus';
import { drawTree, treeErrors, type TreeLayout } from './mechanismTree';
import type { ResolvedItem } from './mechanismView';

const ICON_AT = '✓';
const ICON_MOVING = '…';

/** A number with units ("12.5 in"; degrees glued: "45°"). */
export function withUnits(v: number | null, units: string): string {
  if (v == null) return '—';
  const abs = Math.abs(v);
  const text = formatNumber(v, abs >= 1000 ? 0 : abs >= 10 ? 1 : 2);
  if (!units) return text;
  return units === '°' || units === 'deg' ? `${text}°` : `${text} ${units}`;
}

/** The status words for AtTarget, with their icon (never color alone): a mechanism view (tree) only. */
function atWords(at: boolean | null): MechStatus | null {
  if (at == null) return null;
  return at ? { kind: 'at', icon: ICON_AT, text: 'At target' } : { kind: 'moving', icon: ICON_MOVING, text: 'Moving' };
}

const ROLLER_WORDS: Record<-1 | 0 | 1, { icon: string; text: string }> = {
  1: { icon: '↺', text: 'Forward' },
  [-1]: { icon: '↻', text: 'Reverse' },
  0: { icon: '■', text: 'Stopped' },
};

export interface CellData {
  r: ResolvedItem;
  value: number | null;
  target: number | null;
  at: boolean | null;
  error: number | null;
  range: Range;
  tree: TreeLayout | null;
  /** Seconds since any of its topics last changed (null: not known, or not live). */
  ageS: number | null;
}

// ------------------------------------------------------------------------------------------------ drawing

function toneColor(t: Tone): string {
  if (t === 'main') return 'var(--accent)';
  if (t === 'ghost') return 'var(--text-2)';
  if (t === 'track') return 'var(--border-strong)';
  if (t === 'hatch') return 'var(--muted)';
  if (t === 'at') return 'var(--go)';
  return t;
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  const sweep = ((a1 - a0) % 360 + 360) % 360;
  if (sweep < 0.01 && a1 !== a0) {
    // a full turn: two halves
    const [xm, ym] = polar(cx, cy, r, a0 + 180);
    return `M${x0},${y0} A${r},${r} 0 1 0 ${xm},${ym} A${r},${r} 0 1 0 ${x0},${y0}`;
  }
  return `M${x0},${y0} A${r},${r} 0 ${sweep > 180 ? 1 : 0} 0 ${x1},${y1}`;
}

function markerKey(t: Tone): string {
  return t.replace(/[^a-zA-Z0-9]/g, '');
}

function ShapeEl({ s, ids }: { s: Shape; ids: { hatch: string; arrow: (t: Tone) => string } }) {
  const stroke = toneColor(s.tone);
  const ghost = s.tone === 'ghost';
  const dash = 'dash' in s && s.dash ? '6 4' : undefined;
  const common = { stroke, strokeDasharray: dash, opacity: ghost ? 0.8 : 1, vectorEffect: 'non-scaling-stroke' as const };
  switch (s.t) {
    case 'line':
      return <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} strokeWidth={s.w} strokeLinecap="round" markerEnd={s.arrow ? `url(#${ids.arrow(s.tone)})` : undefined} {...common} />;
    case 'rect':
      return (
        <rect
          x={s.x}
          y={s.y}
          width={Math.max(0, s.w)}
          height={Math.max(0, s.h)}
          rx={s.hatch ? 0 : 3}
          fill={s.hatch ? `url(#${ids.hatch})` : s.fill ? stroke : 'none'}
          fillOpacity={s.fill && !s.hatch ? 0.35 : 1}
          strokeWidth={s.fill ? 0 : 1.5}
          {...common}
        />
      );
    case 'circle':
      return <circle cx={s.cx} cy={s.cy} r={Math.max(0, s.r)} strokeWidth={s.w} fill={s.fill ? stroke : 'none'} {...common} />;
    case 'arc':
      return (
        <path
          d={arcPath(s.cx, s.cy, s.r, s.a0, s.a1)}
          strokeWidth={s.w}
          fill="none"
          strokeLinecap="round"
          markerEnd={s.arrow === 'end' ? `url(#${ids.arrow(s.tone)})` : undefined}
          markerStart={s.arrow === 'start' ? `url(#${ids.arrow(s.tone)}-r)` : undefined}
          {...common}
        />
      );
    case 'wedge': {
      const [x0, y0] = polar(s.cx, s.cy, s.r, s.a0);
      const [x1, y1] = polar(s.cx, s.cy, s.r, s.a1);
      const [i1, j1] = polar(s.cx, s.cy, s.r0, s.a1);
      const [i0, j0] = polar(s.cx, s.cy, s.r0, s.a0);
      const large = ((s.a1 - s.a0) % 360 + 360) % 360 > 180 ? 1 : 0;
      const d = s.r0 > 0
        ? `M${x0},${y0} A${s.r},${s.r} 0 ${large} 0 ${x1},${y1} L${i1},${j1} A${s.r0},${s.r0} 0 ${large} 1 ${i0},${j0} Z`
        : `M${s.cx},${s.cy} L${x0},${y0} A${s.r},${s.r} 0 ${large} 0 ${x1},${y1} Z`;
      return <path d={d} fill={`url(#${ids.hatch})`} strokeWidth={1} {...common} />;
    }
  }
}

function DrawingSvg({ drawing, w, h }: { drawing: Drawing; w: number; h: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const hatch = `mvh${uid}`;
  const tones = [...new Set(drawing.shapes.filter((s) => ('arrow' in s && s.arrow) || false).map((s) => s.tone))];
  const arrow = (t: Tone) => `mva${uid}${markerKey(t)}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <pattern id={hatch} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width={6} height={6} fill="var(--panel-2)" />
          <line x1={0} y1={0} x2={0} y2={6} stroke="var(--muted)" strokeWidth={2} />
        </pattern>
        {tones.map((t) => (
          <g key={t}>
            <marker id={arrow(t)} viewBox="0 0 10 10" refX={6} refY={5} markerWidth={3.2} markerHeight={3.2} orient="auto">
              <path d="M0,0 L10,5 L0,10 z" fill={toneColor(t)} />
            </marker>
            <marker id={`${arrow(t)}-r`} viewBox="0 0 10 10" refX={4} refY={5} markerWidth={3.2} markerHeight={3.2} orient="auto">
              <path d="M10,0 L0,5 L10,10 z" fill={toneColor(t)} />
            </marker>
          </g>
        ))}
      </defs>
      {drawing.shapes.map((s, i) => (
        <ShapeEl key={i} s={s} ids={{ hatch, arrow }} />
      ))}
    </svg>
  );
}

// ------------------------------------------------------------------------------------------------ one mechanism

const LINE_H = 17;

/** The words of a cell's margin (also its screen-reader name). */
export function cellWords(c: CellData): { line2: string; line3: string; status: MechStatus | null; badge: string | null; label: string } {
  const { r, value, target } = c;
  const u = r.units;
  let line2: string;
  let line3 = '';
  let status =
    r.kind === 'tree'
      ? atWords(c.at)
      : mechStatus({ kind: r.kind, at: c.at, value, target, hi: Math.max(Math.abs(c.range.hi), Math.abs(c.range.lo)), ageS: c.ageS });
  if (r.kind === 'tree') {
    const parts = c.tree ? treeErrors(c.tree) : [];
    const p = parts[0];
    if (!c.tree) line2 = 'Waiting for its shape';
    else if (!p) line2 = `${c.tree.parts.length} ${c.tree.parts.length === 1 ? 'part' : 'parts'}, no targets set`;
    else {
      line2 = `${p.name} ${withUnits(p.value, p.units)}, target ${withUnits(p.target, p.units)}`;
      line3 = `Error ${withUnits(p.error, p.units)}${parts.length > 1 ? ` (+${parts.length - 1} more)` : ''}`;
    }
  } else if (r.kind === 'roller') {
    const dir = rollerDirection(value, Math.max(Math.abs(c.range.hi), Math.abs(c.range.lo)));
    const w = ROLLER_WORDS[dir];
    line2 = value == null ? 'No data' : `${w.icon} ${w.text}, ${withUnits(value, u)}`;
    if (target != null) line3 = `Target ${withUnits(target, u)}`;
  } else {
    line2 = value == null ? 'No data' : target != null ? `${withUnits(value, u)}, target ${withUnits(target, '')}` : withUnits(value, u);
    if (c.error != null) line3 = `Error ${withUnits(c.error, u)}`;
    else if (r.commanded) status = null;
  }
  const badge = r.commanded ? 'Commanded' : null;
  const label = [r.label, badge ? 'commanded position' : '', line2, line3, status?.text ?? ''].filter(Boolean).join(', ');
  return { line2, line3, status, badge, label };
}

/** The pixel size of an element, kept current with a ResizeObserver (0 x 0 until it is laid out). */
function useBoxSize<T extends HTMLElement>(): [RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

export function Cell({
  c,
  h,
  selected,
  onSelect,
  canDrag,
}: {
  c: CellData;
  h: number;
  selected: boolean;
  onSelect?(): void;
  canDrag: boolean;
}) {
  const words = cellWords(c);
  // the words wrap as needed; the drawing gets what is left of the cell
  const [drawRef, box] = useBoxSize<HTMLDivElement>();
  const drawW = Math.max(0, box.w);
  const drawH = Math.max(0, box.h);
  const drawing = useMemo(
    () => (c.r.kind === 'tree' ? (c.tree ? drawTree(c.tree, { w: drawW, h: drawH }, c.range) : { shapes: [] }) : drawMechanism(c.r, c.value, c.target, { w: drawW, h: drawH }, c.range)),
    [c, drawW, drawH],
  );
  const drag = canDrag && c.r.dragGroup && drawing.drag ? drawing.drag : null;
  const dragging = useRef<{ last: number; group: string } | null>(null);
  const sendDrag = (e: ReactPointerEvent<HTMLDivElement>, done: boolean) => {
    if (!drag || !dragging.current) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    // Screen px to the drawing's CSS px (the UI zoom and the Dashboard's Fit to window scale).
    const k = el.offsetWidth > 0 && rect.width > 0 ? rect.width / el.offsetWidth : 1;
    const value = dragValue(drag, (e.clientX - rect.left) / k, (e.clientY - rect.top) / k);
    const now = performance.now();
    if (!done && now - dragging.current.last < 50) return;
    dragging.current.last = now;
    useRobot.getState().send({ t: 'simDrag', group: dragging.current.group, value, ...(done ? { done: true } : {}) });
    if (done) dragging.current = null;
  };
  const lineStyle: CSSProperties = { lineHeight: `${LINE_H}px`, minWidth: 0, overflowWrap: 'anywhere' };
  return (
    <div
      className="sp-col"
      role="group"
      aria-label={words.label}
      aria-current={selected ? 'true' : undefined}
      tabIndex={0}
      data-mech-view-cell={c.r.item.id}
      data-mech-view-kind={c.r.kind}
      onClick={onSelect}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && onSelect) {
          e.preventDefault();
          onSelect();
        }
      }}
      style={{
        gap: 2,
        minWidth: 0,
        height: h,
        padding: 4,
        borderRadius: 6,
        boxShadow: selected ? 'inset 0 0 0 2px var(--border-strong)' : undefined,
      }}
    >
      <div style={{ ...lineStyle, fontSize: 13, flex: 'none' }}>
        <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}>
          <span style={{ fontWeight: 700, minWidth: 0 }}>{c.r.label}</span>
          {words.badge && (
            <span className="badge" title="A standard servo reports the position it was told to go to, not a measured one." style={{ flex: 'none' }} data-mech-view-commanded>
              {words.badge}
            </span>
          )}
        </div>
        <div className="mono" style={{ fontSize: 12 }}>
          {words.line2}
        </div>
        {(words.line3 || words.status) && (
          <div className="row" style={{ columnGap: 8, rowGap: 0, flexWrap: 'wrap', minWidth: 0 }}>
            {words.line3 && (
              <span className="mono" style={{ fontSize: 12, minWidth: 0 }}>
                {words.line3}
              </span>
            )}
            {words.status && (
              <span
                className={words.status.kind === 'at' ? undefined : 'muted'}
                style={words.status.kind === 'at' ? { color: 'var(--go)', flex: 'none' } : { flex: 'none' }}
                data-mech-view-at={words.status.kind === 'at' ? 'yes' : 'no'}
                data-mech-view-status={words.status.kind}
              >
                <span aria-hidden="true">{words.status.icon}</span> {words.status.text}
              </span>
            )}
          </div>
        )}
      </div>
      <div
        ref={drawRef}
        style={{ flex: '1 1 0', minHeight: 0, minWidth: 0, cursor: drag ? 'grab' : undefined, touchAction: drag ? 'none' : undefined }}
        title={drag ? 'Drag to move it (simulator only)' : undefined}
        data-mech-view-drag={drag ? '' : undefined}
        onPointerDown={(e) => {
          if (!drag || !c.r.dragGroup || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = { last: 0, group: c.r.dragGroup };
          sendDrag(e, false);
        }}
        onPointerMove={(e) => sendDrag(e, false)}
        onPointerUp={(e) => sendDrag(e, true)}
        onPointerCancel={(e) => sendDrag(e, true)}
      >
        {drawW > 8 && drawH > 8 && <DrawingSvg drawing={drawing} w={drawW} h={drawH} />}
      </div>
    </div>
  );
}
