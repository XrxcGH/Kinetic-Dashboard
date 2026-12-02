// The Mechanisms card (DEFAULT-TABS-SPEC §6.5): one dial per mechanism the robot sends (role measured or setpoint, by
// meta.group, then the older Shooter/... names), with the measured value, a notch at the setpoint, and "✓ At target" or
// "… Moving" when the mechanism sends atTarget.  As many dials as fit at about 150 px each; a pager for the rest.
// Also the growing nice range that the Robot speed card (DriveWidgets.tsx) shares.
import { useMemo, useRef, useState } from 'react';
import { ROLE_FALLBACK_NAMES, findTopicByRole, roleGroups, roleMetaOf, type RoleName, type TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { BIND_HELP } from '../../dashboard/slotHelp';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { useRobot } from '../../robot/store';
import { useRobotLive } from '../../robot/selectors';
import { WidgetState, useOpModeSeen } from '../basic/common';
import { GaugeDial } from '../basic/graphs';
import { niceTicks } from '../basic/ticks';
import { formatNumber } from '../../lib/format';
import { Row, Seg } from '../../components/pickers';
import { Switch } from '../../components/Switch';
import '../../components/panelKit.css';

type TopicMap = Record<string, TopicInfo>;

// ------------------------------------------------------------------------------------------------ ranges

/**
 * The smallest round number at or above `x` (x > 0): a multiple of the 1-2-5 step that splits 0..x into at most ten
 * parts (66 -> 70, 110 -> 120, 3080 -> 3500).  0 or less, or not finite: 0.
 */
export function niceCeil(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 0;
  const { step } = niceTicks(0, x, 10);
  if (!(step > 0)) return x;
  return Math.ceil(x / step - 1e-9) * step;
}

export interface GrowingRange {
  lo: number;
  hi: number;
}

/**
 * A range that only grows: the high end becomes the nice ceiling of 1.1 x the largest value seen, and the low end the
 * nice floor of 1.1 x the lowest negative value seen.  Values that are not finite are ignored.
 */
export function growRange(prev: GrowingRange, values: readonly (number | undefined)[]): GrowingRange {
  let { lo, hi } = prev;
  for (const v of values) {
    if (v == null || !Number.isFinite(v)) continue;
    if (v * 1.1 > hi) hi = niceCeil(v * 1.1);
    if (v < 0 && v * 1.1 < lo) lo = -niceCeil(-v * 1.1);
  }
  return lo === prev.lo && hi === prev.hi ? prev : { lo, hi };
}

/** Decimals for a dial's value: none from 100 up, one from 10, else two. */
export function dialPrecision(lo: number, hi: number): number {
  const span = Math.max(Math.abs(lo), Math.abs(hi));
  return span >= 100 ? 0 : span >= 10 ? 1 : 2;
}

// ------------------------------------------------------------------------------------------------ topics

export interface MechanismsConfig {
  /** The mechanism groups to show; null = every group the robot sends. */
  groups: string[] | null;
  scale: 'nice' | 'even';
}

export const MECHANISMS_DEFAULTS: MechanismsConfig = { groups: null, scale: 'nice' };

/** What one mechanism dial reads. */
export interface MechanismTopics {
  group: string;
  measured?: string;
  setpoint?: string;
  atTarget?: string;
  units?: string;
  /** The measured topic's meta.min and meta.max, when both are set and max > min. */
  range?: { min: number; max: number };
}

function folderOf(name: string): string {
  const i = name.indexOf('/');
  return i > 0 ? name.slice(0, i) : '';
}

/** An older name for a mechanism role (Shooter/VelocityTps, ...) in this group's name folder, when published. */
function legacyTopic(topics: TopicMap, role: RoleName, group: string): string | undefined {
  const names = (ROLE_FALLBACK_NAMES as Record<string, readonly string[] | undefined>)[role] ?? [];
  return names.find((n) => !!topics[n] && folderOf(n).toLowerCase() === group.toLowerCase());
}

/**
 * Every mechanism group the robot sends: meta.group of the measured and setpoint topics (A-Z), then the folder of each
 * older measured name that is published (the Shooter group of robots without roles), when no role group has that name.
 */
export function autoMechanismGroups(topics: TopicMap): string[] {
  const groups = roleGroups(topics, ['measured', 'setpoint']);
  const seen = new Set(groups.map((g) => g.toLowerCase()));
  for (const n of ROLE_FALLBACK_NAMES.measured ?? []) {
    const g = folderOf(n);
    if (topics[n] && g && !seen.has(g.toLowerCase())) {
      seen.add(g.toLowerCase());
      groups.push(g);
    }
  }
  return groups;
}

/** The topics of one mechanism group: by role in the group, else the older names in the group's folder. */
export function mechanismTopics(topics: TopicMap, group: string): MechanismTopics {
  const find = (role: RoleName) => findTopicByRole(topics, role, group) ?? legacyTopic(topics, role, group);
  const measured = find('measured');
  const setpoint = find('setpoint');
  const atTarget = find('atTarget');
  const m = roleMetaOf(topics[measured ?? setpoint ?? '']);
  const range = typeof m.min === 'number' && typeof m.max === 'number' && Number.isFinite(m.min) && Number.isFinite(m.max) && m.max > m.min ? { min: m.min, max: m.max } : undefined;
  return { group, measured, setpoint, atTarget, units: typeof m.units === 'string' && m.units ? m.units : undefined, range };
}

/** An atTarget value as yes, no, or not known. */
function truthy(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return v !== 0;
  return undefined;
}

function numberOf(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

// ------------------------------------------------------------------------------------------------ layout

const CELL_W = 150;
const CELL_H = 140;
const GAP = 8;
const PAGER_H = 32;
const LINE_H = 18;

/** How the dials of `n` mechanisms sit in a W x H box: columns, rows, dials per page, and whether a pager is needed. */
export function mechanismLayout(n: number, W: number, H: number): { cols: number; rows: number; perPage: number; pager: boolean } {
  const fitCols = Math.max(1, Math.floor((W + GAP) / (CELL_W + GAP)));
  const fitRows = Math.max(1, Math.floor((H + GAP) / (CELL_H + GAP)));
  if (n <= fitCols * fitRows) {
    const cols = Math.max(1, Math.min(n, fitCols));
    return { cols, rows: Math.max(1, Math.ceil(n / cols)), perPage: Math.max(1, n), pager: false };
  }
  const rows = Math.max(1, Math.floor((H - PAGER_H + GAP) / (CELL_H + GAP)));
  return { cols: fitCols, rows, perPage: fitCols * rows, pager: true };
}

// ------------------------------------------------------------------------------------------------ widget

function MechanismsWidget({ config: raw, width, height, updatePeriodMs }: WidgetProps<MechanismsConfig>) {
  const config = { ...MECHANISMS_DEFAULTS, ...raw };
  const topics = useRobot((s) => s.topics);
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const opModeSeen = useOpModeSeen();
  const chosen = Array.isArray(config.groups) ? config.groups.filter((g) => typeof g === 'string' && g.trim()) : null;
  const groups = useMemo(() => chosen ?? autoMechanismGroups(topics), [topics, JSON.stringify(chosen)]); // keyed on the list's values
  const mechs = useMemo(() => groups.map((g) => mechanismTopics(topics, g)), [groups, topics]);
  const names = mechs.flatMap((m) => [m.measured, m.setpoint, m.atTarget]);
  const values = useTopicValues(names);
  // The automatic ranges only grow during a session (per card), so the dials do not rescale back and forth.
  const ranges = useRef(new Map<string, GrowingRange>());
  const [page, setPage] = useState(0);

  if (!mechs.length) {
    const help = BIND_HELP.mechanism;
    if (!live) return <WidgetState kind="offline" icon="gauge" hint="Connect to the robot, or replay a recording, to see your mechanisms." />;
    if (!listed) return <WidgetState kind="waiting" icon="gauge" title="Looking for mechanisms" hint="Connected. Waiting for the robot's list of topics." />;
    if (!opModeSeen)
      return <WidgetState kind="empty" icon="gauge" title="Your mechanisms aren't sent yet" hint="Many robots send these only while an OpMode runs. INIT one to see them." action={null} />;
    return <WidgetState kind="empty" icon="gauge" title={help.notFound} hint={help.hint} action={null} />;
  }

  const rows = mechs.map((m, i) => {
    const measured = numberOf(values[i * 3]);
    const target = numberOf(values[i * 3 + 1]);
    const at = truthy(values[i * 3 + 2]);
    let lo: number;
    let hi: number;
    if (m.range) {
      lo = m.range.min;
      hi = m.range.max;
    } else {
      const key = m.group.toLowerCase();
      const prev = ranges.current.get(key) ?? { lo: 0, hi: 100 };
      const next = growRange(prev, [measured, target]);
      if (next !== prev || !ranges.current.has(key)) ranges.current.set(key, next);
      lo = next.lo;
      hi = next.hi;
    }
    return { m, measured, target, at, lo, hi };
  });
  if (!live && rows.every((r) => r.measured === undefined && r.target === undefined))
    return <WidgetState kind="offline" icon="gauge" hint="Connect to the robot, or replay a recording, to see your mechanisms." />;

  const lay = mechanismLayout(rows.length, width, height);
  const pages = Math.max(1, Math.ceil(rows.length / lay.perPage));
  const p = Math.min(page, pages - 1);
  const shown = rows.slice(p * lay.perPage, (p + 1) * lay.perPage);
  const withStatus = shown.some((r) => !!r.m.atTarget);
  const bodyH = height - (lay.pager ? PAGER_H : 0);
  const cellW = (width - GAP * (lay.cols - 1)) / lay.cols;
  const cellH = (bodyH - GAP * (lay.rows - 1)) / lay.rows;
  // A short cell (the 3 x 3 minimum with a pager) keeps the dial readable: the caption becomes one line, and the units
  // stay inside the dial.
  const oneLine = withStatus && cellH - LINE_H * 2 < 100;
  const captionH = withStatus && !oneLine ? LINE_H * 2 : LINE_H;
  const dialW = Math.max(40, Math.floor(cellW));
  const dialH = Math.max(40, Math.floor(cellH - captionH - 4));
  const first = p * lay.perPage + 1;
  const last = p * lay.perPage + shown.length;

  return (
    <div className="sp-col sp-fill" style={{ gap: 0 }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${lay.cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${lay.rows}, minmax(0, 1fr))`,
          gap: GAP,
          height: bodyH,
          minHeight: 0,
        }}
      >
        {shown.map(({ m, measured, target, at, lo, hi }) => {
          const units = m.units ?? '';
          const precision = dialPrecision(lo, hi);
          const status = m.atTarget ? (at === undefined ? '' : at ? 'at target' : 'moving') : '';
          const label = `${m.group}: ${measured === undefined ? 'no data' : `${formatNumber(measured, precision)}${units ? ` ${units}` : ''}`}${target !== undefined ? `, target ${formatNumber(target, precision)}` : ''}${status ? `, ${status}` : ''}`;
          return (
            <div key={m.group} className="sp-col" tabIndex={0} role="group" aria-label={label} style={{ gap: 4, alignItems: 'center', minWidth: 0, minHeight: 0 }}>
              <GaugeDial
                value={measured}
                min={lo}
                max={hi}
                units={units || undefined}
                precision={precision}
                options={{ scale: config.scale === 'even' ? 'even' : 'nice', target: m.setpoint ? (target ?? null) : undefined }}
                width={dialW}
                height={dialH}
                name={m.group}
                smooth={(updatePeriodMs ?? 50) >= 50}
              />
              <div style={{ width: '100%', minWidth: 0, textAlign: 'center', lineHeight: `${LINE_H}px`, fontSize: 12.5 }}>
                <div className="sp-ellipsis" title={units ? `${m.group} (${units})` : m.group}>
                  <span>{m.group}</span>
                  {units && !oneLine && <span className="muted"> ({units})</span>}
                  {oneLine && m.atTarget && (
                    <span className={at ? '' : 'muted'} style={at ? { color: 'var(--go)' } : undefined}>
                      {' · '}
                      {at === undefined ? '–' : at ? '✓ At target' : '… Moving'}
                    </span>
                  )}
                </div>
                {m.atTarget && !oneLine && (
                  <div className={`sp-ellipsis ${at ? '' : 'muted'}`} style={at ? { color: 'var(--go)' } : undefined}>
                    {at === undefined ? '–' : at ? '✓ At target' : '… Moving'}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {lay.pager && (
        <div className="row" style={{ justifyContent: 'center', alignItems: 'center', gap: 12, height: PAGER_H, flex: 'none', flexWrap: 'nowrap' }}>
          <button type="button" className="btn icon small" aria-label="Previous mechanisms" title="Previous" disabled={p === 0} onClick={() => setPage(p - 1)}>
            ‹
          </button>
          <span className="muted mono" style={{ fontSize: 12, whiteSpace: 'nowrap' }} aria-live="polite">
            {first === last ? first : `${first}–${last}`} of {rows.length}
          </span>
          <button type="button" className="btn icon small" aria-label="Next mechanisms" title="Next" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>
            ›
          </button>
        </div>
      )}
    </div>
  );
}

function MechanismsSettings({ config: raw, setConfig }: WidgetSettingsProps<MechanismsConfig>) {
  const config = { ...MECHANISMS_DEFAULTS, ...raw };
  const topics = useRobot((s) => s.topics);
  const auto = useMemo(() => autoMechanismGroups(topics), [topics]);
  const chosen = Array.isArray(config.groups) ? config.groups : null;
  const known = [...auto, ...(chosen ?? []).filter((g) => !auto.some((a) => a.toLowerCase() === g.toLowerCase()))];
  const has = (g: string) => !!chosen?.some((c) => c.toLowerCase() === g.toLowerCase());
  return (
    <div className="form-grid">
      <Row label="Show" hint="Every mechanism follows the robot: a new mechanism in the robot code gets a dial by itself.">
        <Seg
          ariaLabel="Mechanisms to show"
          value={chosen ? 'chosen' : 'all'}
          onChange={(v) => setConfig({ groups: v === 'all' ? null : [...auto] })}
          options={[
            { value: 'all', label: 'Every mechanism' },
            { value: 'chosen', label: 'Chosen ones' },
          ]}
        />
      </Row>
      {chosen && (
        <Row label="Mechanisms" hint={known.length ? undefined : 'No mechanisms yet. Connect to the robot and run an OpMode to list them.'}>
          {known.map((g) => (
            <Switch
              key={g}
              label={g}
              checked={has(g)}
              onChange={(on) => setConfig({ groups: on ? [...(chosen ?? []), g] : (chosen ?? []).filter((c) => c.toLowerCase() !== g.toLowerCase()) })}
            />
          ))}
        </Row>
      )}
      <Row label="Scale" hint="Nice numbers put the labels on round steps (for example 0, 500, 1000, and 1500).">
        <Seg
          ariaLabel="Scale"
          value={config.scale === 'even' ? 'even' : 'nice'}
          onChange={(scale) => setConfig({ scale })}
          options={[
            { value: 'nice', label: 'Nice numbers' },
            { value: 'even', label: 'Even' },
          ]}
        />
      </Row>
    </div>
  );
}

export const mechanismsWidget: WidgetDefinition<MechanismsConfig> = {
  type: 'mechanisms',
  name: 'Mechanisms',
  category: 'Robot',
  description: 'A dial for each mechanism the robot sends: its measured value, a notch at its target, and whether it is at the target.',
  icon: '⚙️',
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 3 },
  defaultConfig: (t) => {
    const m = roleMetaOf(t);
    const group = (m.role === 'measured' || m.role === 'setpoint') && typeof m.group === 'string' && m.group ? m.group : '';
    return { ...MECHANISMS_DEFAULTS, groups: group ? [group] : null };
  },
  fit: (t) => {
    const m = roleMetaOf(t);
    return (m.role === 'measured' || m.role === 'setpoint') && typeof m.group === 'string' && m.group ? 3 : 0;
  },
  component: MechanismsWidget,
  settings: MechanismsSettings,
};
