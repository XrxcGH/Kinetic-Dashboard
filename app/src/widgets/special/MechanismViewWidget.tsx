// The Mechanism view card: each mechanism the robot sends, drawn from
// its meta.mech (lift bar, arm angle, turret pointer, flywheel speed arc, roller arrow, servo with a "Commanded" badge)
// or from a KineticMechanismView tree (meta.kind "mechanism2d"), with the target as a dashed ghost, the error in units,
// hatched soft limits, and AtTarget as icon plus words.  A details strip gives value, target, error, AtTarget, an error
// histogram, and mean, RMS, and max error over Visible, AUTO, TELEOP, or the last 10 or 30 s.  Several mechanisms per
// card (eye toggle, reorder, and remove in the settings), app-only bars on any numeric topic with scale and offset,
// "Copy as Java" (KineticMechanismView builder code), and, on the simulator only (hello.features.simDrag), dragging a
// lift, arm, or turret.  The pure parts (discovery, shapes, statistics, Java) are mechanismView.ts and the files it names.  The Mechanisms
// wizard's Calibrate step embeds one mechanism through MechanismViewPanel.
import { useEffect, useMemo, useRef, useState } from 'react';
import { roleMetaOf, type TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { BIND_HELP } from '../../dashboard/slotHelp';
import { useTopicValues } from '../../dashboard/widgetEnv';
import type { RobotStore } from '../../robot/storeTypes';
import { robotNowMs, useRobot } from '../../robot/store';
import { isTestActive, testSession } from '../../robot/testSession';
import { useRobotLive } from '../../robot/selectors';
import { getSeries, latestTime } from '../../robot/history';
import { opModeKind } from '../../robot/opMode';
import { WidgetState, useOpModeSeen } from '../basic/common';
import { PAGER_H, cellLayout, stripLayout } from './mechanismCells';
import { growRange, type Range } from './mechanismDrawing';
import { copyAsJava } from './mechanismJava';
import { errorSeries, errorStats, trackPhase, windowRange, type ErrorStats, type Phase, type Series } from './mechanismStats';
import { ageOf } from './mechanismStatus';
import { layoutTree, treeErrors, type TreeLayout } from './mechanismTree';
import {
  MECHANISM_VIEW_DEFAULTS, groupItemId, listedItems, parseViewMeta, resolveItem, shown, truthy, viewConfig,
  viewItemId, type MechanismViewConfig, type ResolvedItem, type StatsWindow, type ViewItem,
} from './mechanismView';
import { type CellData, Cell } from './MechanismCell';
import { copyJava, MechanismViewSettings } from './MechanismViewSettings';
import { DetailsStrip } from './MechanismDetails';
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
