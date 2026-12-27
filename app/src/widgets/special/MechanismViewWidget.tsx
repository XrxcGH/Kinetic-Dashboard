// The Mechanism view card: each mechanism the robot sends, drawn from
// its meta.mech (lift bar, arm angle, turret pointer, flywheel speed arc, roller arrow, servo with a "Commanded" badge)
// or from a KineticMechanismView tree (meta.kind "mechanism2d"), with the target as a dashed ghost, the error in units,
// hatched soft limits, and AtTarget as icon plus words.  A details strip gives value, target, error, AtTarget, an error
// histogram, and mean, RMS, and max error over Visible, AUTO, TELEOP, or the last 10 or 30 s.  Several mechanisms per
// card (eye toggle, reorder, and remove in the settings), app-only bars on any numeric topic with scale and offset,
// "Copy as Java" (KineticMechanismView builder code), and, on the simulator only (hello.features.simDrag), dragging a
// lift, arm, or turret.  The pure parts (discovery, shapes, statistics, Java) are mechanismView.ts and the files it names.  The Mechanisms
// wizard's Calibrate step embeds one mechanism through MechanismViewPanel.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { roleMetaOf, type TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { BIND_HELP } from '../../dashboard/slotHelp';
import { useTopicValues } from '../../dashboard/widgetEnv';
import type { RobotStore } from '../../robot/storeTypes';
import { robotNowMs, useRobot } from '../../robot/store';
import { isTestActive, testSession } from '../../robot/testSession';
import { useRobotLive } from '../../robot/selectors';
import { getSeries, latestTime } from '../../robot/history';
import { opModeKind } from '../../robot/opMode';
import { WidgetState, useOpModeSeen } from '../basic/common';
import { formatNumber } from '../../lib/format';
import { Row, Seg, NumberInput } from '../../components/pickers';
import { Switch } from '../../components/Switch';
import { Icon } from '../../components/icons';
import { notify } from '../../components/toast';
import { PAGER_H, STRIP_HEADER_H, STRIP_ROW_H, cellLayout, stripLayout } from './mechanismCells';
import { dragValue, drawMechanism, growRange, polar, rollerDirection, type Drawing, type Range, type Shape, type Tone } from './mechanismDrawing';
import { copyAsJava } from './mechanismJava';
import { errorSeries, errorStats, trackPhase, windowRange, type ErrorStats, type Phase, type Series } from './mechanismStats';
import { ageOf, mechStatus, type MechStatus } from './mechanismStatus';
import { drawTree, layoutTree, treeErrors, type TreeLayout } from './mechanismTree';
import {
  KIND_LABELS,
  MECHANISM_VIEW_DEFAULTS,
  STATS_WINDOWS,
  VIEW_KINDS,
  bindItemId,
  bindingCandidates,
  discoverItems,
  groupItemId,
  listedItems,
  parseViewMeta,
  resolveItem,
  shown,
  truthy,
  viewConfig,
  viewItemId,
  type MechanismViewConfig,
  type ResolvedItem,
  type StatsWindow,
  type ViewItem,
  type ViewKind,
} from './mechanismView';
import '../../components/panelKit.css';

// ------------------------------------------------------------------------------------------------ shared state

/** AUTO and TELEOP runs seen while the app is open (robot seconds), shared by every card. */
let phases: Phase[] = [];
let phaseWatch: (() => void) | null = null;

function watchPhases() {
  if (phaseWatch) return;
  let last: 'auto' | 'teleop' | null = null;
  const check = (s: RobotStore) => {
    const kind = opModeKind(s.opModeState, s.opModes);
    if (kind === last) return;
    last = kind;
    const now = latestTime();
    // runs from before the robot restarted (its clock went back) no longer match the history
    if (phases.length && now < phases[phases.length - 1].t0) phases = [];
    phases = trackPhase(phases, kind, now);
  };
  check(useRobot.getState());
  phaseWatch = useRobot.subscribe(check);
}

/** Errors of mechanism views (their first part with a target), sampled while a card shows them; robot seconds. */
const treeSeries = new Map<string, Series & { last: number }>();
const TREE_KEEP_S = 600;

function sampleTree(topic: string, t: number, err: number) {
  let s = treeSeries.get(topic);
  if (!s) treeSeries.set(topic, (s = { t: [], v: [], last: -Infinity }));
  // the robot restarted (its clock went back) or a replay moved back: start over
  if (t < s.last - 1) {
    s.t.length = 0;
    s.v.length = 0;
    s.last = -Infinity;
  }
  if (!(t > s.last)) return;
  s.last = t;
  s.t.push(t);
  s.v.push(err);
  if (s.t.length > 20000 || t - s.t[0] > TREE_KEEP_S + 60) {
    let drop = 0;
    while (drop < s.t.length && (s.t[drop] < t - TREE_KEEP_S || s.t.length - drop > 20000)) drop++;
    s.t.splice(0, drop);
    s.v.splice(0, drop);
  }
}

/** Keeps the error samples of the shown mechanism views (one store subscription per card). */
function useTreeSampling(topics: readonly string[]) {
  const key = topics.join('\n');
  useEffect(() => {
    if (!topics.length) return;
    const last = new Map<string, unknown>();
    const take = (s: RobotStore) => {
      for (const name of topics) {
        const v = s.values[name];
        if (v === last.get(name)) continue;
        last.set(name, v);
        const meta = parseViewMeta(roleMetaOf(s.topics[name]).mech);
        const tree = meta ? layoutTree(meta, v) : null;
        const first = tree ? treeErrors(tree)[0] : undefined;
        const ts = s.valueTs[name];
        if (first && typeof ts === 'number') sampleTree(name, ts / 1000, first.error);
      }
    };
    take(useRobot.getState());
    return useRobot.subscribe(take);
    // keyed on the names' values
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ------------------------------------------------------------------------------------------------ helpers

const ICON_AT = '✓';
const ICON_MOVING = '…';

/** A number with units ("12.5 in"; degrees glued: "45°"). */
function withUnits(v: number | null, units: string): string {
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

/** Copies the Copy as Java text, with a toast either way. */
function copyJava(text: string) {
  if (!text) {
    notify('Nothing to copy yet: the robot has not sent these mechanisms.', 'warn');
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => notify('Copied KineticMechanismView code. Paste it into your OpMode.', 'ok'),
    () => notify('Could not copy to the clipboard.', 'err'),
  );
}

const ROLLER_WORDS: Record<-1 | 0 | 1, { icon: string; text: string }> = {
  1: { icon: '↺', text: 'Forward' },
  [-1]: { icon: '↻', text: 'Reverse' },
  0: { icon: '■', text: 'Stopped' },
};

interface CellData {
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
function cellWords(c: CellData): { line2: string; line3: string; status: MechStatus | null; badge: string | null; label: string } {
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

function Cell({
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

// ------------------------------------------------------------------------------------------------ details strip

function Histogram({ stats, w, h }: { stats: ErrorStats | null; w: number; h: number }) {
  const bins = stats?.bins ?? [];
  const top = Math.max(1, ...bins);
  const bw = bins.length ? (w - 4) / bins.length : 0;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={stats ? `Error histogram over ${formatNumber(stats.seconds, 1)} s` : 'Error histogram: no data yet'} style={{ display: 'block', flex: 'none' }}>
      <line x1={w / 2} y1={2} x2={w / 2} y2={h - 2} stroke="var(--border-strong)" strokeWidth={1} strokeDasharray="3 3" />
      <line x1={2} y1={h - 1} x2={w - 2} y2={h - 1} stroke="var(--border-strong)" strokeWidth={1} />
      {bins.map((b, i) => {
        const bh = (b / top) * (h - 6);
        return <rect key={i} x={2 + i * bw + 1} y={h - 1 - bh} width={Math.max(1, bw - 2)} height={bh} fill="var(--accent)" fillOpacity={0.7} />;
      })}
    </svg>
  );
}

function Stat({ k, v, title }: { k: string; v: string; title?: string }) {
  return (
    <div className="sp-stat" title={title ?? `${k}: ${v}`} style={{ minWidth: 0, height: STRIP_ROW_H - 2, padding: '1px 2px', gap: 0, background: 'none', border: 'none' }}>
      <div className="k sp-ellipsis">{k}</div>
      <div className="v sp-ellipsis" style={{ fontSize: 13, fontFamily: 'var(--font-ui)' }}>
        {v}
      </div>
    </div>
  );
}

function DetailsStrip({
  cells,
  sel,
  onSelect,
  win,
  onWindow,
  stats,
  layout,
  onCopy,
}: {
  cells: CellData[];
  sel: CellData;
  onSelect(id: string): void;
  win: StatsWindow;
  onWindow(w: StatsWindow): void;
  stats: ErrorStats | null | 'none';
  layout: ReturnType<typeof stripLayout>;
  onCopy(): void;
}) {
  const words = cellWords(sel);
  const u = sel.r.kind === 'tree' ? (sel.tree ? treeErrors(sel.tree)[0]?.units ?? sel.r.units : sel.r.units) : sel.r.units;
  const s = stats === 'none' ? null : stats;
  const tree0 = sel.r.kind === 'tree' && sel.tree ? treeErrors(sel.tree)[0] : undefined;
  const value = tree0 ? tree0.value : sel.value;
  const target = tree0 ? tree0.target : sel.target;
  const error = tree0 ? tree0.error : sel.error;
  const winTitle = STATS_WINDOWS.find((x) => x.value === win)?.title ?? '';
  const windowSeg = <Seg ariaLabel="Error statistics over" value={win} onChange={onWindow} options={STATS_WINDOWS.map((x) => ({ value: x.value, label: x.label, title: x.title }))} />;
  const choice =
    cells.length > 1 ? (
      <select className="input" aria-label="Details for" value={sel.r.item.id} onChange={(e) => onSelect(e.target.value)} style={{ width: 'auto', minWidth: 0, maxWidth: 180, flex: '0 1 auto' }}>
        {cells.map((c) => (
          <option key={c.r.item.id} value={c.r.item.id}>
            {c.r.label}
          </option>
        ))}
      </select>
    ) : null;
  const copyButton = (
    <button type="button" className="btn small" onClick={onCopy} title="Copy KineticMechanismView code for these mechanisms" data-mech-view-copy style={{ flex: 'none' }}>
      <Icon name="copy" size={14} /> Copy as Java
    </button>
  );
  const empty = stats === 'none' ? (win === 'auto' ? 'No AUTO run seen yet' : win === 'teleop' ? 'No TELEOP run seen yet' : 'No samples yet') : null;
  return (
    <div className="sp-col" style={{ gap: 6, flex: 'none', height: layout.h, minWidth: 0, borderTop: '1px solid var(--border)', paddingTop: 6, overflow: 'hidden' }} data-mech-view-details>
      {layout.headerRows > 1 ? (
        <>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0, height: STRIP_HEADER_H - 6 }}>
            {windowSeg}
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0, height: STRIP_HEADER_H - 6 }}>
            {choice}
            <span style={{ flex: '1 1 0', minWidth: 0 }} />
            {copyButton}
          </div>
        </>
      ) : (
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0, height: STRIP_HEADER_H - 6 }}>
          {windowSeg}
          {choice}
          <span style={{ flex: '1 1 0', minWidth: 0 }} />
          {copyButton}
        </div>
      )}
      <div className="row" style={{ gap: 10, alignItems: 'stretch', flexWrap: 'nowrap', minWidth: 0, minHeight: 0, flex: 1 }}>
        {layout.histogram && <Histogram stats={s} w={120} h={layout.rows * STRIP_ROW_H - 4} />}
        <div
          role="group"
          aria-label={`${sel.r.label} details, ${winTitle.toLowerCase()}`}
          style={{ display: 'grid', gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`, gap: '2px 6px', flex: 1, minWidth: 0, alignContent: 'start' }}
        >
          {[
            <Stat key="value" k="Value" v={withUnits(value, u)} />,
            <Stat key="target" k="Target" v={withUnits(target, u)} />,
            <Stat key="error" k="Error" v={withUnits(error, u)} />,
            <Stat key="at" k="At target" v={words.status ? `${words.status.icon} ${words.status.text}` : '—'} />,
            <Stat key="mean" k="Mean error" v={s ? withUnits(s.mean, u) : '—'} title={empty ?? undefined} />,
            <Stat key="rms" k="RMS error" v={s ? withUnits(s.rms, u) : '—'} title={empty ?? undefined} />,
            <Stat key="max" k="Max error" v={s ? withUnits(s.max, u) : '—'} title={empty ?? undefined} />,
            <Stat key="time" k="Time" v={s ? `${formatNumber(s.seconds, 1)} s` : empty ? 'None yet' : '—'} title={empty ?? `${winTitle}: the seconds with an error to measure`} />,
          ].slice(0, layout.count)}
        </div>
      </div>
      <span className="sp-sr-only" aria-live="polite">
        {empty ?? ''}
      </span>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the body

/** The values, ranges, and trees of the resolved items (one throttled subscription). */
function useCells(resolved: ResolvedItem[]): CellData[] {
  const names = resolved.flatMap((r) => [r.value, r.target, r.atTarget, r.error]);
  const values = useTopicValues(names);
  const ranges = useRef(new Map<string, Range>());
  // How long since each item's topics changed (live only: a replay's history runs ahead of its cursor; and not while a
  // tuning test runs, whose steady hold on the simulator can repeat one value).  The body renders every half second, so
  // the age keeps moving while nothing arrives.
  const st = useRobot.getState();
  const live = st.source === 'live' && st.status === 'connected' && !isTestActive(testSession.getState());
  const now = live ? Math.max(latestTime(), robotNowMs() / 1000) : 0;
  return resolved.map((r, i) => {
    const raw = values.slice(i * 4, i * 4 + 4);
    let tree: TreeLayout | null = null;
    let value: number | null = null;
    let target: number | null = null;
    let error: number | null = null;
    const speeds: (number | null)[] = [];
    if (r.kind === 'tree') {
      tree = r.tree ? layoutTree(r.tree, raw[0]) : null;
      for (const p of tree?.parts ?? []) if (p.type === 'wheel') speeds.push(p.speed, p.targetSpeed);
    } else {
      value = shown(r, raw[0]);
      target = shown(r, raw[1]);
      const e = raw[3];
      error = typeof e === 'number' && Number.isFinite(e) ? e : value != null && target != null ? target - value : null;
    }
    const prev = ranges.current.get(r.item.id) ?? null;
    const range = growRange(prev, r.kind === 'tree' ? speeds : [value, target]);
    if (range !== prev) ranges.current.set(r.item.id, range);
    const ageS = live ? ageOf(st.valueTs, [r.value, r.target, r.atTarget, r.error], now) : null;
    return { r, value, target, at: truthy(raw[2]), error, range, tree, ageS };
  });
}

/** The error series of one item for the statistics (history for topics, the card's own samples for views). */
function errorSeriesOf(r: ResolvedItem): Series | undefined {
  if (r.kind === 'tree') return r.value ? treeSeries.get(r.value) : undefined;
  if (r.error) {
    const s = getSeries(r.error);
    if (s && s.t.length) return s;
  }
  const raw = errorSeries(r.target ? getSeries(r.target) : undefined, r.value ? getSeries(r.value) : undefined);
  if (r.scale === 1) return raw;
  return { t: raw.t, v: raw.v.map((v) => v * r.scale) };
}

interface BodyProps {
  items: ViewItem[];
  width: number;
  height: number;
  win: StatsWindow;
  details: boolean;
  selected: string;
  onSelect(id: string): void;
  onWindow(w: StatsWindow): void;
  /** Soft limits that replace the robot's (the wizard's own, when its units match). */
  limits?: { min: number; max: number; units: string } | null;
}

function MechanismViewBody({ items, width, height, win, details, selected, onSelect, onWindow, limits }: BodyProps) {
  const topics = useRobot((s) => s.topics);
  const simDrag = useRobot((s) => s.source === 'live' && s.status === 'connected' && s.hello?.features?.simDrag === true);
  const resolved = useMemo(
    () =>
      items
        .filter((i) => !i.hidden)
        .map((i) => {
          const r = resolveItem(topics, i);
          if (limits && r.kind !== 'tree' && limits.max > limits.min && limits.units === r.units) return { ...r, limits: { min: limits.min, max: limits.max } };
          return r;
        }),
    [items, topics, limits],
  );
  useTreeSampling(resolved.filter((r) => r.kind === 'tree' && r.value).map((r) => r.value as string));
  const cells = useCells(resolved);
  const [page, setPage] = useState(0);
  const visibleSince = useRef(0);
  if (!visibleSince.current && latestTime() > 0) visibleSince.current = latestTime();
  useEffect(() => watchPhases(), []);
  // the statistics every half second (the series can hold thousands of samples)
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const h = window.setInterval(() => setTick((t) => t + 1), 500);
    return () => clearInterval(h);
  }, []);

  const strip = details ? stripLayout(width, height, cells.length > 1) : stripLayout(0, 0);
  const sel = cells.find((c) => c.r.item.id === selected) ?? cells[0];
  const selR = sel?.r;
  const stats = useMemo<ErrorStats | null | 'none'>(() => {
    if (!strip.show || !selR) return null;
    const now = latestTime();
    const range = windowRange(win, now, visibleSince.current || now, phases);
    if (!range) return 'none';
    return errorStats(errorSeriesOf(selR), range[0], range[1]) ?? 'none';
  }, [tick, selR, win, strip.show]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = () => copyJava(copyAsJava(cells.map((c) => ({ r: c.r, layout: c.tree }))));

  const bodyH = height - (strip.show ? strip.h + 8 : 0);
  const lay = cellLayout(cells.length, width, bodyH);
  const pages = Math.max(1, Math.ceil(cells.length / lay.perPage));
  const p = Math.min(page, pages - 1);
  const shownCells = cells.slice(p * lay.perPage, (p + 1) * lay.perPage);
  const GAP = 8;
  const gridH = bodyH - (lay.pager ? PAGER_H + GAP : 0);
  const cellH = (gridH - GAP * (lay.rows - 1)) / lay.rows;
  const first = p * lay.perPage + 1;
  const last = p * lay.perPage + shownCells.length;
  return (
    <div className="sp-col" style={{ gap: 8, width, height, minWidth: 0 }} data-mech-view-body>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${lay.cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${lay.rows}, minmax(0, 1fr))`,
          gap: GAP,
          height: gridH,
          minHeight: 0,
          flex: 'none',
        }}
      >
        {shownCells.map((c) => (
          <Cell key={c.r.item.id} c={c} h={cellH} selected={strip.show && cells.length > 1 && c === sel} onSelect={cells.length > 1 ? () => onSelect(c.r.item.id) : undefined} canDrag={simDrag} />
        ))}
      </div>
      {lay.pager && (
        <div className="row" style={{ justifyContent: 'flex-start', alignItems: 'center', gap: 12, height: PAGER_H, flex: 'none', flexWrap: 'nowrap' }}>
          <button type="button" className="btn icon small" aria-label="Previous mechanisms" title="Previous" disabled={p === 0} onClick={() => setPage(p - 1)}>
            ‹
          </button>
          <span className="muted mono" style={{ fontSize: 12, whiteSpace: 'nowrap' }} aria-live="polite">
            {first === last ? first : `${first}–${last}`} of {cells.length}
          </span>
          <button type="button" className="btn icon small" aria-label="Next mechanisms" title="Next" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>
            ›
          </button>
        </div>
      )}
      {strip.show && sel && <DetailsStrip cells={cells} sel={sel} onSelect={onSelect} win={win} onWindow={onWindow} stats={stats} layout={strip} onCopy={copy} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the card

function MechanismViewCard({ config: raw, setConfig, width, height }: WidgetProps<MechanismViewConfig>) {
  const config = viewConfig(raw);
  const topics = useRobot((s) => s.topics);
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const opModeSeen = useOpModeSeen();
  const items = useMemo(() => listedItems(config, topics), [config.items, topics]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = items.filter((i) => !i.hidden);
  if (!visible.length) {
    const help = BIND_HELP.mechanism;
    if (config.items && items.length) return <WidgetState kind="empty" icon="gauge" title="Every mechanism is hidden" hint="Show one again in this card's settings." />;
    if (!live) return <WidgetState kind="offline" hint="Connect to the robot, or replay a recording, to see your mechanisms." />;
    if (!listed) return <WidgetState kind="waiting" icon="gauge" title="Looking for mechanisms" hint="Connected. Waiting for the robot's list of topics." />;
    if (!opModeSeen) return <WidgetState kind="empty" icon="gauge" title="Your mechanisms aren't sent yet" hint="Many robots send these only while an OpMode runs. INIT one to see them." action={null} />;
    return <WidgetState kind="empty" icon="gauge" title={help.notFound} hint="Send each mechanism's target and measured value, or a KineticMechanismView, and it is drawn here." action={null} />;
  }
  return (
    <MechanismViewBody
      items={items}
      width={width}
      height={height}
      win={config.window}
      details={config.details}
      selected={config.selected ?? ''}
      onSelect={(selected) => setConfig({ selected })}
      onWindow={(window) => setConfig({ window })}
    />
  );
}

/**
 * One mechanism, sized to its container: the Mechanisms wizard's Calibrate step (no details strip).  `limits` are the
 * setup's soft limits, drawn instead of the robot's when their units match.
 */
export function MechanismViewPanel({ group, label, limits: given, height = 220 }: { group: string; label: string; limits?: { min: number; max: number; units: string } | null; height?: number }) {
  // a new object each render from the caller: keep one per value, so the drawing is not resolved again every render
  const limits = useMemo(() => (given ? { min: given.min, max: given.max, units: given.units } : null), [given?.min, given?.max, given?.units]); // eslint-disable-line react-hooks/exhaustive-deps
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const topics = useRobot((s) => s.topics);
  const items = useMemo<ViewItem[]>(() => [{ id: groupItemId(group), source: 'group', ref: group }], [group]);
  const missing = resolveItem(topics, items[0]).missing;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setWidth(Math.floor(el.clientWidth));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} style={{ width: '100%', minWidth: 0 }} data-mech-view-panel={group}>
      {missing ? (
        <p className="mx-note">
          <span>
            The {label} is drawn here, with its target and soft limits, while the robot sends {group}&rsquo;s target and position (INIT an OpMode that uses it).
          </span>
        </p>
      ) : (
        width > 0 && (
          <MechanismViewBody items={items} width={Math.min(width, 420)} height={height} win="last10" details={false} selected="" onSelect={() => {}} onWindow={() => {}} limits={limits} />
        )
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ settings

function itemLabel(topics: Record<string, TopicInfo>, i: ViewItem): string {
  const r = resolveItem(topics, i);
  const what = r.kind === 'tree' ? 'view' : i.source === 'bind' ? `${KIND_LABELS[r.kind].toLowerCase()} on ${i.ref}` : KIND_LABELS[r.kind].toLowerCase();
  return `${r.label} (${what})`;
}

function AddBar({ onAdd }: { onAdd(item: Omit<ViewItem, 'id'>): void }) {
  const id = useId();
  const topics = useRobot((s) => s.topics);
  const names = useMemo(() => bindingCandidates(topics), [topics]);
  const [topic, setTopic] = useState('');
  const [kind, setKind] = useState<ViewKind>('lift');
  const [label, setLabel] = useState('');
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState(0);
  const [units, setUnits] = useState('');
  const [min, setMin] = useState(NaN);
  const [max, setMax] = useState(NaN);
  const [target, setTarget] = useState('');
  const ok = topic.trim() !== '';
  const field: CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2, minWidth: 0 };
  return (
    <div className="col" style={{ gap: 8, minWidth: 0 }} data-mech-view-add data-own-enter>
      <label style={field}>
        <span className="hint">Topic</span>
        <input className="input mono" list={`${id}-topics`} value={topic} placeholder="Any number topic" onChange={(e) => setTopic(e.target.value)} spellCheck={false} />
      </label>
      <datalist id={`${id}-topics`}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <label style={field}>
        <span className="hint">Draw it as</span>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as ViewKind)}>
          {VIEW_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8, minWidth: 0 }}>
        <label style={field}>
          <span className="hint">Name</span>
          <input className="input" value={label} placeholder="Topic's name" onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label style={field}>
          <span className="hint">Units</span>
          <input className="input" value={units} placeholder="in, deg" onChange={(e) => setUnits(e.target.value)} />
        </label>
        <label style={field}>
          <span className="hint">Scale</span>
          <NumberInput value={scale} onChange={(v) => setScale(v === 0 ? 1 : v)} width="100%" ariaLabel="Scale" />
        </label>
        <label style={field}>
          <span className="hint">Offset</span>
          <NumberInput value={offset} onChange={setOffset} width="100%" ariaLabel="Offset" />
        </label>
        <label style={field}>
          <span className="hint">Lower limit</span>
          <NumberInput value={min} onChange={setMin} width="100%" ariaLabel="Lower limit" />
        </label>
        <label style={field}>
          <span className="hint">Upper limit</span>
          <NumberInput value={max} onChange={setMax} width="100%" ariaLabel="Upper limit" />
        </label>
      </div>
      <label style={field}>
        <span className="hint">Target topic (optional, drawn as the ghost)</span>
        <input className="input mono" list={`${id}-topics`} value={target} placeholder="Any number topic" onChange={(e) => setTarget(e.target.value)} spellCheck={false} />
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn small"
          disabled={!ok}
          onClick={() => {
            onAdd({
              source: 'bind',
              ref: topic.trim(),
              kind,
              ...(label.trim() ? { label: label.trim() } : {}),
              ...(scale !== 1 ? { scale } : {}),
              ...(offset !== 0 ? { offset } : {}),
              ...(units.trim() ? { units: units.trim() } : {}),
              ...(Number.isFinite(min) && Number.isFinite(max) && max > min ? { min, max } : {}),
              ...(target.trim() ? { target: target.trim() } : {}),
            });
            setTopic('');
            setLabel('');
            setTarget('');
          }}
        >
          <Icon name="plus" size={14} /> Add the bar
        </button>
      </div>
    </div>
  );
}

function MechanismViewSettings({ config: raw, setConfig }: WidgetSettingsProps<MechanismViewConfig>) {
  const config = viewConfig(raw);
  const topics = useRobot((s) => s.topics);
  const auto = useMemo(() => discoverItems(topics), [topics]);
  const chosen = config.items;
  const list = chosen ?? auto;
  const set = (items: ViewItem[]) => setConfig({ items });
  const move = (i: number, d: -1 | 1) => {
    const next = list.slice();
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    set(next);
  };
  const copy = () => {
    const resolved = list.filter((i) => !i.hidden).map((i) => resolveItem(topics, i));
    copyJava(copyAsJava(resolved.map((r) => ({ r, layout: r.kind === 'tree' && r.tree ? layoutTree(r.tree, useRobot.getState().values[r.value ?? '']) : null }))));
  };
  return (
    <div className="form-grid">
      <Row label="Show" hint="Every mechanism follows the robot: a new mechanism or view in the robot code is drawn by itself.">
        <Seg
          ariaLabel="Mechanisms to show"
          value={chosen ? 'chosen' : 'all'}
          onChange={(v) => setConfig({ items: v === 'all' ? null : auto.slice() })}
          options={[
            { value: 'all', label: 'Every mechanism' },
            { value: 'chosen', label: 'Chosen ones' },
          ]}
        />
      </Row>
      <Row label="Mechanisms" hint={list.length ? (chosen ? undefined : 'Choose "Chosen ones" to hide, reorder, or remove them.') : 'None yet. Connect to the robot and run an OpMode to list them.'}>
        <div className="col" style={{ gap: 4, minWidth: 0 }} data-mech-view-list>
          {list.map((i, n) => {
            const name = itemLabel(topics, i);
            return (
              <div key={i.id} className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0 }}>
                <Switch checked={!i.hidden} disabled={!chosen} onChange={(on) => set(list.map((x) => (x.id === i.id ? { ...x, hidden: !on } : x)))} ariaLabel={`Show ${name}`} title={i.hidden ? 'Hidden' : 'Shown'} />
                <Icon name="eye" size={14} />
                <span className="sp-ellipsis" title={name} style={{ flex: 1, minWidth: 0 }}>
                  {name}
                </span>
                {chosen && (
                  <>
                    <button type="button" className="btn icon small" aria-label={`Move ${name} up`} title="Move up" disabled={n === 0} onClick={() => move(n, -1)}>
                      ↑
                    </button>
                    <button type="button" className="btn icon small" aria-label={`Move ${name} down`} title="Move down" disabled={n === list.length - 1} onClick={() => move(n, 1)}>
                      ↓
                    </button>
                    <button type="button" className="btn icon small" aria-label={`Remove ${name}`} title="Remove" onClick={() => set(list.filter((x) => x.id !== i.id))}>
                      <Icon name="trash" size={14} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </Row>
      <Row label="Add a drawn bar" hint="Draws any number topic in this card only (nothing is sent to the robot): shown value = topic × scale + offset.">
        <AddBar onAdd={(item) => set([...list, { ...item, id: bindItemId(item.ref, list) } as ViewItem])} />
      </Row>
      <Row label="Details strip" hint="Value, target, error, at target, an error histogram, and mean, RMS, and max error, when the card is big enough.">
        <Switch checked={config.details} onChange={(details) => setConfig({ details })} label="Show the details strip" />
      </Row>
      <Row label="Error statistics over">
        <Seg ariaLabel="Error statistics over" value={config.window} onChange={(window) => setConfig({ window })} options={STATS_WINDOWS.map((x) => ({ value: x.value, label: x.label, title: x.title }))} />
      </Row>
      <Row label="Java" hint="KineticMechanismView builder code that draws these mechanisms, to paste into your OpMode.">
        <div className="row">
          <button type="button" className="btn small" onClick={copy}>
            <Icon name="copy" size={14} /> Copy as Java
          </button>
        </div>
      </Row>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ definition

/** The item a dropped topic starts the card with: a mechanism view, or the mechanism of a role topic. */
function itemForTopic(t: TopicInfo | undefined): ViewItem | null {
  if (!t) return null;
  const m = roleMetaOf(t);
  if (m.role === 'mechanismView' || (t.meta as Record<string, unknown> | undefined)?.kind === 'mechanism2d') return { id: viewItemId(t.name), source: 'view', ref: t.name };
  if (typeof m.group === 'string' && m.group && ['setpoint', 'measured', 'atTarget', 'error', 'goal'].includes(String(m.role))) return { id: groupItemId(m.group), source: 'group', ref: m.group };
  return null;
}

export const mechanismViewWidget: WidgetDefinition<MechanismViewConfig> = {
  type: 'mechanismView',
  name: 'Mechanism view',
  category: 'Robot',
  description: 'Draws each mechanism: a lift, arm, turret, flywheel, roller, or servo, or a mechanism view from the robot code, with its target, error, and soft limits.',
  icon: 'gear',
  defaultSize: { w: 6, h: 6 },
  minSize: { w: 3, h: 3 },
  defaultConfig: (t) => {
    const item = itemForTopic(t);
    return { ...MECHANISM_VIEW_DEFAULTS, items: item ? [item] : null };
  },
  fit: (t) => {
    const m = roleMetaOf(t);
    if (m.role === 'mechanismView' || (t.meta as Record<string, unknown> | undefined)?.kind === 'mechanism2d') return 10;
    return m.role === 'setpoint' && m.mech ? 2 : 0;
  },
  topicsOf: (c) => (Array.isArray(c?.items) ? c.items.flatMap((i) => (i.source === 'group' ? [] : [i.ref, ...(i.target ? [i.target] : [])])) : []),
  component: MechanismViewCard,
  settings: MechanismViewSettings,
};
