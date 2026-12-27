// Shot table widget: edits a double[][] {distance_in, speed_tps} tunable (by default the first one named SHOT_TABLE),
// charts it with the robot's interpolation, marks the live range and speeds, records rows from the robot's live
// values, sends them live, saves them on the robot, and writes them back into the code.  It also has each row's evidence from the shot log (shots and hits near it), the hardware
// setup the rows were captured on (a row from another setup is tagged stale), the battery-spread warning, an advisory
// line or curve fit drawn over the chart with its residuals and leave-one-out error, and the shot log's distance bins
// with "promote this bin to a row" for a bin that reaches the hit-rate threshold (mounted on the Shooter & Vision page).
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { resolveRoleTopic } from '@shared/protocol';
import { resultsFor, type SeasonPack } from '@shared/season';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { notify } from '../../components/toast';
import { askConfirm, Modal } from '../../components/Modal';
import { revertField } from '../../components/tunables/revertAll';
import {
  batterySpread, compareShotFits, distanceTargetTopic, fillOutputs, FIT_NOTE, fitAt, goalDistance, hasSetup, inRange, isSorted, liveGoalDistance, markStale, outputCount, recordRow, rowBattery, rowEvidence, rowsToJava, rowsToValue,
  SETUP_FIELDS, SHOT_TABLE_DEFAULTS, sortRows, staleText, useShotDrafts, useShotTable, velocityAt,
  type RowEvidence, type ShotFit, type ShotRow, type ShotSetup, type ShotTableConfig, type ShotTableRow, type SetupField,
} from '../../tuning/shotTable';
import { DEFAULT_BIN_IN, makeRates, resolveResult, shotDistance, type DistanceBin, type StatShot } from '../../practice/shotStats';
import { useWriteToCode } from '../../tuning/writeCode';
import { useOpenSettings, useTopicValues } from '../../dashboard/widgetEnv';
import { MissingState, WidgetState } from '../basic/common';
import { NumberInput, Row, Seg, TopicInput, TunablePicker } from '../../components/pickers';
import { AXIS_TITLE_MIN_H, AXIS_TITLE_ROOM, monoFont, palette, prepCanvas, uiFont, useCanvasLoop, useElementSize, useFitScale, useStyleVersion, withAlpha } from '../../lib/canvas';
import { fx, num } from '../../lib/num';
import { readJSON, readLS, writeJSON } from '../../lib/storage';
import { listText, plural } from '../../lib/text';
import { useActiveSeason } from '../../lib/season';
import { Icon, InlineState } from '../../components/panelKit';
import { useShooterTopic } from '../../tuning/shooterTopics';
import { DEFAULT_SPEED_UNITS, roundSpeed, speedScale, unitsSent, type SpeedScale } from '../../tuning/speedUnits';
import { MechanismRow } from './TunerWidgets';
import '../../components/panelKit.css';

// ------------------------------------------------------------------------------------------------ shot log and bins

/** The shot log's localStorage key (the shot session's SHOT_SESSION_KEY; a widget does not import a page). */
export const SHOT_LOG_KEY = 'kinetic.shotSession';
/** The app-side extras of each shot table: the current setup, when it was set, and each row's volts and setup. */
export const SHOT_META_KEY = 'kinetic.shotTableMeta';

/** The shot log fields the table reads: the statistics fields plus when the shot was taken and its target speed. */
export interface LogShot extends StatShot {
  time: number;
  targetTps: number | null;
  /** The unit of targetTps; missing in shots that 1.9.25 and older recorded. */
  speedUnit?: string;
}

/** The shots whose speed is in the table's unit: a speed in another one would be a wrong row. */
export const shotsInUnit = (shots: readonly LogShot[], units: string): LogShot[] =>
  shots.filter((s) => s.targetTps === null || !s.speedUnit || s.speedUnit === units);

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The stored shot log as LogShots (anything that is not a shot is skipped; older shots load as they are). */
export function logShots(raw: unknown): LogShot[] {
  if (!Array.isArray(raw)) return [];
  const out: LogShot[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const s = r as Record<string, unknown>;
    const time = finite(s.time) ?? finite(s.id);
    if (time === null) continue;
    out.push({
      time,
      result: typeof s.result === 'string' ? s.result : '',
      rangeIn: finite(s.rangeIn),
      tapedIn: finite(s.tapedIn),
      targetTps: finite(s.targetTps),
      ...(typeof s.speedUnit === 'string' && s.speedUnit ? { speedUnit: s.speedUnit } : {}),
      batteryV: finite(s.batteryV),
      legal: typeof s.legal === 'boolean' ? s.legal : null,
    });
  }
  return out;
}

/**
 * "Promote this bin to a row" needs at least PROMOTE_MIN_SHOTS rated shots in the bin, and at least PROMOTE_MIN_RATE of
 * them scored, since the current setup was set.  Kinetic design values chosen from the binomial odds, not sourced: a
 * distance that truly scores half its shots reaches 8 of 10 only about 5% of the time (56 of 1024 outcomes), while one
 * that truly scores 90% reaches it about 93% of the time, so a promoted row is very rarely a lucky streak.
 */
export const PROMOTE_MIN_SHOTS = 10;
export const PROMOTE_MIN_RATE = 0.8;

export type BinStatus = 'ready' | 'stale' | 'few' | 'low' | 'noSpeed' | 'inTable';

export interface ShotBin {
  fromIn: number;
  toIn: number;
  /** "36–42 in", as the shot log labels it. */
  label: string;
  /** Rated shots since the current setup was set, and how many scored. */
  n: number;
  hits: number;
  rate: number | null;
  /** Rated shots from before the current setup (they never count toward promoting). */
  older: number;
  /** The row a promotion writes: the median distance (0.5 in) and target speed (the robot's units) of the scoring shots. */
  d: number | null;
  v: number | null;
  /** Median battery volts of the scoring shots (null without readings). */
  batteryV: number | null;
  status: BinStatus;
  /** The row a promotion replaces (index in the sorted rows), or -1 when it adds a row. */
  row: number;
  /** One plain sentence: why the bin can or cannot become a row. */
  why: string;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * The shot log's distance bins (the same bins and counts as `makeRates`) for the table: shots from before the current
 * setup (`setupAt`) count apart, as older; a bin with only older shots is stale.  A bin is ready to promote when it has
 * PROMOTE_MIN_SHOTS rated shots since the setup, scores PROMOTE_MIN_RATE or better, its scoring shots recorded a target
 * speed, and the table does not already hold that speed at that distance (`rows` sorted by distance).
 */
export function shotBins(
  log: readonly LogShot[],
  rows: readonly ShotRow[],
  opts: { pack?: SeasonPack | null; setupAt?: number | null; replaceWithin?: number; binIn?: number; units?: string } = {},
): ShotBin[] {
  const binIn = opts.binIn && opts.binIn > 0 ? opts.binIn : DEFAULT_BIN_IN;
  const pack = opts.pack ?? null;
  const since = opts.setupAt ?? null;
  const within = opts.replaceWithin ?? SHOT_TABLE_DEFAULTS.replaceWithin;
  const units = opts.units ?? DEFAULT_SPEED_UNITS;
  const shots = shotsInUnit(log, units);
  const digits = speedScale(units).digits;
  const results = resultsFor(pack);
  const fresh = since === null ? [...shots] : shots.filter((s) => s.time >= since);
  const old = since === null ? [] : shots.filter((s) => s.time < since);
  const key = (b: DistanceBin) => Math.round(b.fromIn / binIn);
  const bins = new Map<number, { fresh?: DistanceBin; old?: DistanceBin }>();
  for (const b of makeRates(fresh, { binIn, pack }).byDistance) bins.set(key(b), { fresh: b });
  for (const b of makeRates(old, { binIn, pack }).byDistance) bins.set(key(b), { ...bins.get(key(b)), old: b });
  return [...bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, e]) => {
      const ref = (e.fresh ?? e.old)!;
      const n = e.fresh?.n ?? 0;
      const hits = e.fresh?.hits ?? 0;
      const rate = e.fresh?.rate ?? null;
      const older = e.old?.n ?? 0;
      // the scoring shots of this bin since the setup (the same bin rule as makeRates: floor(d / width))
      const scoring = fresh.filter((s) => {
        const d = shotDistance(s);
        return d !== null && Math.floor(d / binIn + 1e-9) === k && !!resolveResult(s.result, results)?.vocab.hit;
      });
      const dMid = median(scoring.map((s) => shotDistance(s)!));
      const vMid = median(scoring.map((s) => s.targetTps).filter((v): v is number => v !== null && v > 0));
      const bMid = median(scoring.map((s) => s.batteryV).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)));
      const d = dMid === null ? null : Math.round(dMid * 2) / 2;
      const v = vMid === null ? null : roundSpeed(vMid, digits);
      let row = -1;
      if (d !== null) {
        let gap = Infinity;
        rows.forEach((r, i) => {
          const g = Math.abs(r.d - d);
          if (g < gap) {
            gap = g;
            row = i;
          }
        });
        if (gap > within) row = -1;
      }
      let status: BinStatus;
      let why: string;
      if (!n && older) {
        status = 'stale';
        why = `${older === 1 ? 'The one shot here is' : `All ${older} shots here are`} from before the setup changed. Shoot this distance again.`;
      } else if (n < PROMOTE_MIN_SHOTS) {
        status = 'few';
        why = `Needs ${PROMOTE_MIN_SHOTS} shots since the setup changed; it has ${n}.`;
      } else if ((rate ?? 0) < PROMOTE_MIN_RATE - 1e-9) {
        status = 'low';
        why = `Scores ${pct(rate ?? 0)}; a row needs ${pct(PROMOTE_MIN_RATE)} or better.`;
      } else if (d === null || v === null) {
        status = 'noSpeed';
        why = 'The scoring shots have no target speed recorded.';
      } else if (row >= 0 && Math.abs(rows[row].v - v) < 0.5 / 10 ** digits) {
        status = 'inTable';
        why = `Row ${row + 1} already has ${v} ${units} near ${d} in.`;
      } else {
        status = 'ready';
        why = row >= 0 ? `Replaces row ${row + 1} (${rows[row].d} in, ${rows[row].v} ${units}) with ${d} in, ${v} ${units}.` : `Adds a row: ${d} in, ${v} ${units}.`;
      }
      return { fromIn: ref.fromIn, toIn: ref.toIn, label: ref.label, n, hits, rate, older, d, v, batteryV: bMid, status, row, why };
    });
}

// ------------------------------------------------------------------------------------------------ setup and row extras

/** One row's app-side extras, keyed by its distance (`metaKey`). */
export interface RowMeta {
  batteryV: number | null;
  setup: ShotSetup | null;
  /** When the row was recorded or promoted (ms). */
  at: number;
}

/** A shot table's app-side extras: the current hardware setup, when it was set, and each row's extras. */
export interface TableMeta {
  setup: ShotSetup | null;
  /** When the current setup was set (ms); shots before it count as older. */
  setupAt: number | null;
  rows: Record<string, RowMeta>;
}

/** A row's key in `TableMeta.rows`: its distance to 0.1 in (editing a row's distance leaves it untagged). */
export const metaKey = (d: number) => (Number.isFinite(d) ? d.toFixed(1) : '');

function cleanSetup(raw: unknown): ShotSetup | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const out: ShotSetup = {};
  for (const f of SETUP_FIELDS) if (typeof r[f] === 'string' && (r[f] as string).trim()) out[f] = (r[f] as string).trim();
  return hasSetup(out) ? out : null;
}

/** Stored extras, keeping only well-formed parts. */
export function normalizeMeta(raw: unknown): Record<string, TableMeta> {
  const out: Record<string, TableMeta> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const t = v as Record<string, unknown>;
    const rows: Record<string, RowMeta> = {};
    if (t.rows && typeof t.rows === 'object') {
      for (const [k, rv] of Object.entries(t.rows as Record<string, unknown>)) {
        if (!rv || typeof rv !== 'object') continue;
        const m = rv as Record<string, unknown>;
        rows[k] = { batteryV: finite(m.batteryV), setup: cleanSetup(m.setup), at: finite(m.at) ?? 0 };
      }
    }
    out[id] = { setup: cleanSetup(t.setup), setupAt: finite(t.setupAt), rows };
  }
  return out;
}

/** The rows with their app-side extras, ready for the S35 model (evidence, stale rows, battery spread). */
export function withMeta(rows: readonly ShotRow[], meta: TableMeta | undefined): ShotTableRow[] {
  return rows.map((r) => {
    const m = meta?.rows[metaKey(r.d)];
    return m ? { ...r, batteryV: m.batteryV, setup: m.setup } : { ...r };
  });
}

const normText = (x: string | null | undefined) => (x ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const sameSetup = (a: ShotSetup | null, b: ShotSetup | null) => SETUP_FIELDS.every((f) => normText(a?.[f]) === normText(b?.[f]));

const EMPTY_META: TableMeta = { setup: null, setupAt: null, rows: {} };

interface MetaStore {
  tables: Record<string, TableMeta>;
  /** Sets the current setup; a change from one named setup to another (case and spacing ignored) restarts the clock older shots are judged by. */
  setSetup(id: string, setup: ShotSetup | null, now?: number): void;
  /** Tags rows (by distance) with volts and the current setup. */
  tagRows(id: string, rows: { d: number; batteryV?: number | null }[], now?: number): void;
}

let lastMetaRaw: string | null = null;
function saveMeta(tables: Record<string, TableMeta>) {
  writeJSON(SHOT_META_KEY, tables);
  lastMetaRaw = JSON.stringify(tables);
}

export const useShotMeta = create<MetaStore>((set, get) => ({
  tables: normalizeMeta(readJSON<unknown>(SHOT_META_KEY, {})),
  setSetup(id, setup, now = Date.now()) {
    const cur = get().tables[id] ?? EMPTY_META;
    const next = cleanSetup(setup);
    if (sameSetup(cur.setup, next)) return;
    // Only a change from one named setup to another restarts the clock: naming the setup for the first time (or
    // clearing it) says nothing about the hardware changing, so the shots already taken keep counting.
    const changed = hasSetup(cur.setup) && hasSetup(next);
    const tables = { ...get().tables, [id]: { ...cur, setup: next, setupAt: changed ? now : cur.setupAt } };
    set({ tables });
    saveMeta(tables);
  },
  tagRows(id, rows, now = Date.now()) {
    const cur = get().tables[id] ?? EMPTY_META;
    const out = { ...cur.rows };
    for (const r of rows) {
      const k = metaKey(r.d);
      if (!k) continue;
      out[k] = { batteryV: r.batteryV ?? out[k]?.batteryV ?? null, setup: cur.setup, at: now };
    }
    const tables = { ...get().tables, [id]: { ...cur, rows: out } };
    set({ tables });
    saveMeta(tables);
  },
}));

const useShotLog = create<{ shots: LogShot[] }>(() => ({ shots: logShots(readJSON<unknown>(SHOT_LOG_KEY, [])) }));

let lastShotRaw: string | null = null;
/** Reads the shot log and the extras again when another panel or window changed them (they have no shared store). */
function pollShotStorage() {
  const s = readLS(SHOT_LOG_KEY) ?? '[]';
  if (s !== lastShotRaw) {
    lastShotRaw = s;
    useShotLog.setState({ shots: logShots(readJSON<unknown>(SHOT_LOG_KEY, [])) });
  }
  const m = readLS(SHOT_META_KEY) ?? '{}';
  if (m !== lastMetaRaw) {
    lastMetaRaw = m;
    useShotMeta.setState({ tables: normalizeMeta(readJSON<unknown>(SHOT_META_KEY, {})) });
  }
}

let pollUsers = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
/** The shot log's shots, kept current while a shot table is on screen (read every 1.5 s and on storage events). */
export function useLogShots(): LogShot[] {
  useEffect(() => {
    if (pollUsers++ === 0) {
      pollShotStorage();
      pollTimer = setInterval(pollShotStorage, 1500);
      window.addEventListener('storage', pollShotStorage);
    }
    return () => {
      if (--pollUsers === 0) {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = null;
        window.removeEventListener('storage', pollShotStorage);
      }
    };
  }, []);
  return useShotLog((s) => s.shots);
}

/** The robot's battery volts now (role batteryVolts, else Robot/Battery), or null. */
function batteryNow(): number | null {
  const st = useRobot.getState();
  const t = resolveRoleTopic(st.topics, 'batteryVolts');
  const v = t ? num(st.values[t]) : null;
  return v != null && v > 0 ? Math.round(v * 100) / 100 : null;
}

/** Plain names of the setup fields, for the setup dialog and the setup line. */
const SETUP_NAME: Record<SetupField, string> = { compression: 'Compression', wheel: 'Wheel', hood: 'Hood' };

/** "compression 1.5 in, wheel gray 72A, and hood 2" for a setup, or '' when none is set. */
export function setupText(s: ShotSetup | null | undefined): string {
  if (!s) return '';
  return listText(SETUP_FIELDS.filter((f) => s[f]).map((f) => `${SETUP_NAME[f].toLowerCase()} ${s[f]}`));
}

/** Why there is no table to edit: offline, or no double[][] tunable named SHOT_TABLE (or the chosen one) on the robot. */
function NoShotTable({ tunableId, onSettings, page }: { tunableId: string | null; onSettings?: () => void; page?: boolean }) {
  const connected = useRobot((s) => s.status === 'connected');
  const cardSettings = useOpenSettings();
  const openSettings = onSettings ?? cardSettings;
  // On a page (no card around it) the state gets a box of its own.
  const box = page ? { height: 220 } : undefined;
  if (!connected)
    return (
      <div className="sp-fill ws-host" style={box}>
        <WidgetState kind="offline" hint="Connect to the robot to edit its shot table." />
      </div>
    );
  return (
    <div className="sp-fill ws-host" style={box}>
      <WidgetState
        kind="missing"
        icon="list"
        title={tunableId ? `${tunableId.split('.').pop()} isn't on this robot` : 'No shot table on this robot'}
        hint={
          tunableId
            ? `The robot has no tunable ${tunableId}. Pick another table in the settings.`
            : 'Make a double[][] of distance and speed rows named SHOT_TABLE tunable, or pick your table in the settings.'
        }
        action={openSettings ? { label: 'Choose table', onClick: openSettings, icon: 'gear' } : null}
      />
    </div>
  );
}

/** One line under the live strip when a topic Record row needs is not on this robot. */
function ShotTopicsNote({ rangeTopic, targetTopic }: { rangeTopic: string; targetTopic: string }) {
  const missing = useRobot((s) => {
    if (!s.topicsListed || s.source !== 'live') return '';
    const out: string[] = [];
    for (const t of [rangeTopic, targetTopic]) if (t && !(t in s.topics) && s.values[t] === undefined) out.push(t);
    return out.join('\n');
  });
  if (!missing) return null;
  const names = missing.split('\n');
  return (
    <MissingState
      topic={names}
      name={names.length > 1 ? 'Goal distance or target speed' : names[0] === rangeTopic ? 'Goal distance' : 'Target speed'}
      row
      compact
      hint={`Record row needs the live goal distance and target speed. The robot does not send ${listText(names.map((n) => `"${n}"`))}; choose your topics in the settings.`}
    />
  );
}

/** The shot table card's settings: the shared table settings plus the mechanism group its topics are found in. */
export interface ShotTableWidgetConfig extends ShotTableConfig {
  /** The mechanism group whose range, target, and actual topics are found by role ('' or absent = the shooter's). */
  group?: string;
  /** The advisory fit drawn over the chart (absent = off). */
  fit?: FitMode;
}

/** The fit overlay: none, a line, or a quadratic curve. */
export type FitMode = 'off' | 'linear' | 'quadratic';

/**
 * The table settings with the topics found by role in the chosen mechanism group.  With no group chosen the table
 * hook finds them itself (automatic: the shooter's group); a topic found here reaches it as a chosen name.
 */
function useGroupTopics(raw: ShotTableWidgetConfig): ShotTableConfig {
  const group = (raw.group ?? '').trim();
  const d = SHOT_TABLE_DEFAULTS;
  const range = useShooterTopic(group ? (raw.rangeTopic ?? d.rangeTopic) : '', d.rangeTopic, 'range', group);
  const target = useShooterTopic(group ? (raw.targetTopic ?? d.targetTopic) : '', d.targetTopic, 'target', group);
  const actual = useShooterTopic(group ? (raw.actualTopic ?? d.actualTopic) : '', d.actualTopic, 'actual', group);
  if (!group) return raw;
  return { ...raw, rangeTopic: range.name, targetTopic: target.name, actualTopic: actual.name };
}

export function ShotTableEditor({
  config: raw,
  setConfig,
  onSettings,
  page,
}: {
  config: ShotTableWidgetConfig;
  setConfig?(p: Partial<ShotTableWidgetConfig>): void;
  /** Opens the shot table settings (pages); on a dashboard card the card's own settings are used. */
  onSettings?: () => void;
  /** On a page: the empty state gets a box of its own. */
  page?: boolean;
}) {
  const st = useShotTable(useGroupTopics(raw));
  const { config, field, rows, sorted, problems, draft, units, scale } = st;
  const wc = useWriteToCode();
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const [busy, setBusy] = useState<'' | 'send' | 'save' | 'restore'>('');
  const [setupOpen, setSetupOpen] = useState(false);
  // The fit overlay is saved with the card (or page) settings; without a setter it is this view's own choice.
  const [ownFit, setOwnFit] = useState<FitMode>('off');
  const fitMode: FitMode = setConfig ? (raw.fit ?? 'off') : ownFit;
  const setFitMode = (m: FitMode) => (setConfig ? setConfig({ fit: m }) : setOwnFit(m));
  // Each row's evidence from the shot log, its setup status, and the battery spread (the S35 model).
  const meta = useShotMeta((s) => (st.id ? s.tables[st.id] : undefined));
  const shots = useLogShots();
  const pack = useActiveSeason().pack;
  const extras = useMemo(() => {
    const tableRows = withMeta(rows, meta);
    const evidence = rowEvidence(tableRows, shots, { pack });
    return { tableRows, evidence, status: markStale(tableRows, meta?.setup), spread: batterySpread(tableRows, evidence) };
  }, [rows, meta, shots, pack]);
  const fits = useMemo(() => compareShotFits(sorted), [sorted]);
  const fit = fitMode === 'linear' ? fits.linear : fitMode === 'quadratic' ? fits.quadratic : null;
  // narrow subscription: re-render only when the nearest row changes (not at 50 Hz)
  const nearIdx = useRobot((state) => {
    const range = liveGoalDistance(state, config.rangeTopic);
    if (range == null || !rows.length) return -1;
    let best = -1;
    let bd = Infinity;
    rows.forEach((r, i) => {
      const d = Math.abs(r.d - range);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return bd <= Math.max(config.replaceWithin, 0.5) ? best : -1;
  });
  // side by side (rows at the left, chart at the right) when there is room; otherwise stacked, and the card scrolls
  // (the rows with their Shots column need about 312 px, and the chart about 200 px beside them); the table's other
  // columns, such as a hood angle, take 64 px each (more than two scroll sideways)
  const outputs = outputCount(rows);
  const more = 64 * Math.min(outputs, 2);
  const narrow = box.width < 530 + more;

  if (!field) return <NoShotTable tunableId={config.tunableId} onSettings={onSettings} page={page} />;

  const run = async (what: 'send' | 'save') => {
    setBusy(what);
    try {
      if (what === 'send') await st.send();
      else await st.save();
    } finally {
      setBusy('');
    }
  };

  // Once the robot is back on the code's rows it sends them, and the rows here follow.
  const restore = async () => {
    const ok = await askConfirm({
      title: "Restore the code's rows?",
      message: 'The robot goes back to the rows in its code. The rows you tried live or kept on the robot are removed.',
      okLabel: 'Restore',
      danger: true,
    });
    if (!ok) return;
    setBusy('restore');
    try {
      await revertField(field);
    } finally {
      setBusy('');
    }
  };

  const update = (i: number, patch: Partial<ShotRow>) => st.setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const addRow = () => {
    const last = sorted[sorted.length - 1];
    const d = last ? last.d + 5 : 36;
    const v = last ? roundSpeed(velocityAt(sorted, d), scale.digits) : scale.start;
    st.setRows([...rows, ...fillOutputs([{ d, v }], rows)], rows.length);
  };
  const sortedNow = isSorted(rows);
  const rowErr = new Set(problems.filter((p) => p.row >= 0 && p.level === 'err').map((p) => p.row));
  const allProblems = extras.spread.text ? [...problems, { row: -1, level: 'warn' as const, text: extras.spread.text }] : problems;

  return (
    <div ref={boxRef} className="sp-fill" data-shot-table={field.id}>
      <div className={`sp-col ${narrow ? 'sp-bleed' : 'sp-fill'}`} style={{ gap: 10 }}>
        <div className="sp-toolbar">
          <span className="mono sp-ellipsis" title={field.id} style={{ fontWeight: 700, maxWidth: narrow ? '100%' : '34%' }}>
            {field.name}
          </span>
          {draft?.dirty ? (
            <span className="badge warn" title="The rows here differ from the robot's. Try (live) sends them to the robot.">
              ● Draft, not sent
            </span>
          ) : (
            <span className="badge ok" title="The rows here are what the robot is using.">
              ✓ Same as robot
            </span>
          )}
          {field.saved && (
            <span className="badge info" title="An override is saved on the robot">
              Saved on robot
            </span>
          )}
          {field.readOnly && (
            <span className="badge err" title={field.readOnlyReason}>
              Read-only
            </span>
          )}
          <span className="spacer" />
          <button
            className="btn small primary"
            onClick={() => {
              const r = st.record();
              if (!r) return;
              // the row's battery volts and the current setup stay in the app (the robot's table is distance and speed)
              useShotMeta.getState().tagRows(st.id, [{ d: r.d, batteryV: batteryNow() }]);
              notify(`${r.replaced ? 'Replaced' : 'Added'} row {${r.d.toFixed(1)}, ${r.v.toFixed(scale.digits)}}. Press Try (live) to use it.`, 'ok');
            }}
            title={`Take the current goal distance (${config.rangeTopic}) and target speed (${config.targetTopic}) as a row`}
          >
            <Icon name="record" size={13} /> Record row
          </button>
          <button className={`btn small go ${busy === 'send' ? 'busy' : ''}`} disabled={!draft?.dirty || !!busy || st.hasErrors || field.readOnly} onClick={() => run('send')} title="Send these rows to the robot now (live)">
            <Icon name="send" size={14} /> Try (live)
          </button>
          <button className={`btn small ${busy === 'save' ? 'busy' : ''}`} disabled={!!busy || field.readOnly} onClick={() => run('save')} title="Keep these rows on the robot across restarts">
            <Icon name="save" size={14} /> Keep on robot
          </button>
          <button
            className={`btn small ${wc.busy ? 'busy' : ''}`}
            disabled={wc.busy || st.hasErrors}
            onClick={() => wc.start([{ field, value: rowsToValue(sortRows(rows)) }])}
            title="Write these rows into the Java source (shows the change first)"
          >
            <Icon name="code" size={14} /> Write to code
          </button>
          <button
            className="btn small ghost"
            onClick={() => setSetupOpen(true)}
            title={meta?.setup ? `Hardware setup: ${setupText(meta.setup)}` : 'Name the compression, wheel, and hood the rows are captured on'}
          >
            <Icon name="sliders" size={14} /> Hardware
          </button>
        </div>

        <ShotLive config={config} rows={sorted} narrow={narrow} units={units} />
        <ShotTopicsNote rangeTopic={config.rangeTopic} targetTopic={config.targetTopic} />

        <div style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', gap: 12, flex: narrow ? 'none' : 1, minHeight: 0, minWidth: 0 }}>
          <div className="sp-col" style={narrow ? { flex: 'none' } : { flex: '0 0 auto', width: `clamp(${312 + more}px, 44%, ${400 + more}px)`, overflow: 'auto', padding: 4, margin: -4 }}>
            {/* Beside the chart the box hugs its rows (and scrolls when the card is shorter): stretched to the chart's
                height it left a few pixels under the last row (the audit's padding check, 3 px at 1920x1080). */}
            <div className="table-box" style={narrow ? { maxHeight: 264 } : { flex: '0 1 auto', minHeight: 96 }}>
              <table className="table sp-edit-table" aria-label="Shot table rows">
                <thead>
                  <tr>
                    <th style={{ width: 30 }}>#</th>
                    {/* The unit sits on its own line under the name, so both headers keep one even height. */}
                    <th>
                      Distance <span className="th-unit">in</span>
                    </th>
                    <th>
                      Speed <span className="th-unit">{units}</span>
                    </th>
                    {Array.from({ length: outputs }, (_, k) => (
                      <th key={k} style={{ width: 64 }} title={`Column ${k + 3} of the table in your robot code`}>
                        Column <span className="th-unit">{k + 3}</span>
                      </th>
                    ))}
                    <th style={{ width: 64 }} title="Shots near the row in the shot log that scored, of those with a result">
                      Shots
                    </th>
                    <th style={{ width: 36 }}>
                      <span className="sp-sr-only">Delete</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="stagger">
                  {rows.map((r, i) => (
                    <tr
                      key={`${i}-${draft?.flash === i ? draft.flashKey : 0}`}
                      className={`${i === nearIdx ? 'sp-row-near' : ''} ${draft?.flash === i ? 'sp-row-flash' : ''}`}
                      title={i === nearIdx ? 'Closest row to the live goal distance' : undefined}
                    >
                      <td className="muted mono">{i + 1}</td>
                      <td>
                        <NumberInput className={`sp-cell-input ${rowErr.has(i) ? 'bad' : ''}`} value={r.d} onChange={(v) => update(i, { d: v })} step={0.5} width="100%" title="Distance (in)" ariaLabel={`Row ${i + 1} distance (in)`} />
                      </td>
                      <td>
                        <NumberInput className={`sp-cell-input ${rowErr.has(i) ? 'bad' : ''}`} value={r.v} onChange={(v) => update(i, { v })} step={scale.nudge} width="100%" title={`Speed (${units})`} ariaLabel={`Row ${i + 1} speed (${units})`} />
                      </td>
                      {Array.from({ length: outputs }, (_, k) => (
                        <td key={k} className="mono" title={r.out?.[k] == null ? undefined : String(r.out[k])}>
                          {outputText(r.out?.[k])}
                        </td>
                      ))}
                      <EvidenceCell evidence={extras.evidence[i]} row={extras.tableRows[i]} stale={staleText(extras.status[i])} />
                      <td>
                        <button className="btn ghost small icon" aria-label={`Delete row ${i + 1}`} title="Delete row" onClick={() => st.setRows(rows.filter((_, k) => k !== i))}>
                          <Icon name="x" size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5 + outputs} className="muted" style={{ textAlign: 'center', padding: '14px 8px' }}>
                        No rows yet. Add one, or record one from the live values.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {outputs > 0 && (
              <p className="hint" style={{ flex: 'none', margin: 0 }}>
                {outputs === 1 ? 'Column 3 is' : 'The columns from 3 on are'} from your robot code and cannot be edited here. A new row gets values between its neighbors.
              </p>
            )}
            <div className="row" style={{ flex: 'none', gap: 6 }}>
              <button className="btn small" onClick={addRow}>
                <Icon name="plus" size={14} /> Add row
              </button>
              {!sortedNow && (
                <button className="btn small warn" onClick={() => st.setRows(sortRows(rows))}>
                  <Icon name="sort" size={14} /> Sort by distance
                </button>
              )}
              <button
                className="btn small ghost"
                onClick={() => {
                  navigator.clipboard?.writeText(rowsToJava(sortRows(rows))).then(
                    () => notify('Rows copied as Java.', 'ok'),
                    () => notify('Could not copy.', 'err'),
                  );
                }}
                title="Copy the rows as Java ({24.0, 1000.0}, …)"
              >
                <Icon name="copy" size={14} /> Copy as Java
              </button>
              {/* One or the other, here: the buttons above then keep to one line, and the rows keep their height. */}
              {draft?.dirty && (
                <button className="btn small ghost" onClick={() => useShotDrafts.getState().reset(field.id, field.value)} title="Throw away the draft and show the robot's rows">
                  <Icon name="undo" size={14} /> Revert
                </button>
              )}
              {!draft?.dirty && (field.modified || field.saved) && !field.readOnly && (
                <button className={`btn small ghost ${busy === 'restore' ? 'busy' : ''}`} disabled={!!busy} onClick={restore} title="Put the robot back on the rows in its code">
                  <Icon name="undo" size={14} /> Restore rows
                </button>
              )}
            </div>
            {allProblems.length > 0 && (
              <ul className="col" style={{ gap: 4, margin: 0, padding: 0, listStyle: 'none', flex: 'none' }} aria-label="Problems">
                {allProblems.map((p, i) => (
                  <li key={i} className={`sp-warn ${p.level === 'err' ? 'err' : ''}`}>
                    <span aria-hidden>{p.level === 'err' ? '✕' : '▲'}</span>
                    <span>
                      <b>{p.level === 'err' ? 'Error' : 'Warning'}:</b> {p.text}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {config.showChart && (
            <div className="sp-col" style={narrow ? { flex: 'none', minWidth: 0, gap: 6 } : { flex: 1, minWidth: 0, minHeight: 0, gap: 6, overflow: 'auto', padding: 4, margin: -4 }}>
              <ShotFitBar mode={fitMode} onMode={setFitMode} fit={fit} better={fits.better} units={units} />
              {/* In a low card the column scrolls, like the rows beside it: the chart keeps room for its axis labels. */}
              <div style={narrow ? { flex: 'none', height: 220, minWidth: 0 } : { flex: 1, minWidth: 0, minHeight: 132 }}>
                <ShotChart rows={sorted} rangeTopic={config.rangeTopic} targetTopic={config.targetTopic} actualTopic={config.actualTopic} fit={fit} scale={scale} units={units} />
              </div>
            </div>
          )}
        </div>
      </div>
      {wc.dialog}
      {setupOpen && <ShotSetupDialog id={st.id} rows={extras.tableRows} meta={meta} onClose={() => setSetupOpen(false)} />}
    </div>
  );
}

/** A row's evidence (scored of rated shots near it) and, for a row captured on another setup, the stale tag. */
function EvidenceCell({ evidence, row, stale }: { evidence?: RowEvidence; row?: ShotTableRow; stale: string | null }) {
  const n = evidence?.n ?? 0;
  const volts = row ? rowBattery(row, evidence) : null;
  const title = [
    n ? `${evidence!.hits} of ${n} shots near this row scored.` : 'No shots with a result near this row in the shot log.',
    volts != null ? `Battery ${volts.toFixed(1)} V.` : '',
    stale ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <td className="mono" title={title}>
      <div className="col" style={{ gap: 3, alignItems: 'flex-start' }}>
        {n ? (
          <span>
            <span aria-hidden>
              {evidence!.hits}/{n}
            </span>
            <span className="sp-sr-only">{`${evidence!.hits} of ${plural(n, 'shot')} scored`}</span>
          </span>
        ) : (
          <span>
            <span className="muted" aria-hidden>
              —
            </span>
            <span className="sp-sr-only">No shots</span>
          </span>
        )}
        {stale && (
          <span className="badge warn" style={{ whiteSpace: 'nowrap' }} data-shot-stale>
            <span aria-hidden>▲</span> Stale
          </span>
        )}
        {/* the tooltip's reason, spoken too (a table cell's title is not read reliably and cannot be hovered by keyboard) */}
        {stale && <span className="sp-sr-only">{stale}</span>}
      </div>
    </td>
  );
}

/** The fit overlay switch and what the chosen fit says (advisory: the robot follows the rows, not the curve). */
function ShotFitBar({ mode, onMode, fit, better, units }: { mode: FitMode; onMode(m: FitMode): void; fit: ShotFit | null; better: 1 | 2 | null; units: string }) {
  useStyleVersion(); // the legend swatch follows the theme
  const P = palette();
  const { digits } = speedScale(units);
  let text = '';
  if (fit && !fit.ok) text = fit.reason ?? 'This fit could not be made from these rows.';
  else if (fit) {
    text = `RMS error ${fx(fit.rmse, digits)} ${units}`;
    text += fit.loo ? `, leave-one-out ${fx(fit.loo.rmse, digits)} ${units}` : '; leave-one-out needs one more row';
    if (fit.loo && better === fit.degree) text += ` (the ${fit.degree === 1 ? 'line' : 'curve'} predicts unseen rows better)`;
    text += '.';
  }
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap', flex: 'none', minWidth: 0 }} data-shot-fit>
      <span className="label">Fit</span>
      <Seg<FitMode>
        ariaLabel="Fit overlay"
        value={mode}
        onChange={onMode}
        options={[
          { value: 'off', label: 'Off', title: 'No fit over the chart' },
          { value: 'linear', label: 'Line', title: 'A straight-line fit over the rows (a guide only)' },
          { value: 'quadratic', label: 'Curve', title: 'A quadratic fit over the rows (a guide only)' },
        ]}
      />
      {fit && (
        <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 220px' }} title={FIT_NOTE}>
          {fit.ok && (
            <span className="sp-legend" aria-hidden style={{ flex: 'none' }}>
              <span className="swatch dash" style={{ color: P.text2 }} />
            </span>
          )}
          <span>
            <b>Guide only:</b> {text}
          </span>
        </span>
      )}
    </div>
  );
}

/** The hardware setup the rows are captured on: compression, wheel, and hood (free text), saved on this laptop. */
function ShotSetupDialog({ id, rows, meta, onClose }: { id: string; rows: ShotTableRow[]; meta: TableMeta | undefined; onClose(): void }) {
  const [draft, setDraft] = useState<ShotSetup>(() => ({ ...(meta?.setup ?? {}) }));
  const untagged = rows.filter((r) => !hasSetup(r.setup) && Number.isFinite(r.d));
  const [tagAll, setTagAll] = useState(untagged.length > 0 && !hasSetup(meta?.setup));
  const save = () => {
    const store = useShotMeta.getState();
    store.setSetup(id, draft);
    if (tagAll && untagged.length) store.tagRows(id, untagged.map((r) => ({ d: r.d })));
    onClose();
  };
  return (
    <Modal
      title="Hardware setup"
      onClose={onClose}
      width={560}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={save}>
            Save setup
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }} data-shot-setup>
        <p className="hint" style={{ margin: 0 }}>
          New and promoted rows are tagged with this setup. After a change, rows from the old setup show a stale tag, and shots from before the change no
          longer count toward promoting a distance.
        </p>
        <div className="form-grid">
          {SETUP_FIELDS.map((f) => (
            <Row key={f} label={SETUP_NAME[f]} hint={SETUP_HINT[f]}>
              <input className="input" value={draft[f] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [f]: e.target.value }))} aria-label={SETUP_NAME[f]} spellCheck={false} />
            </Row>
          ))}
        </div>
        {untagged.length > 0 && (
          <label className="checkbox">
            <input type="checkbox" checked={tagAll} onChange={(e) => setTagAll(e.target.checked)} />{' '}
            {untagged.length === 1 ? 'Tag the untagged row with this setup' : `Tag the ${untagged.length} untagged rows with this setup`}
          </label>
        )}
      </div>
    </Modal>
  );
}

const SETUP_HINT: Record<SetupField, string> = {
  compression: 'How far the wheel squeezes the game piece, for example 0.5 in.',
  wheel: 'The wheel or its tread, for example a durometer or a part name.',
  hood: 'The hood angle or position, for example 35°.',
};

/** Each bin status as an icon and words (never color alone); the tone only adds the badge color. */
const BIN_STATUS: Record<BinStatus, { icon: string; text: string; tone: 'ok' | 'warn' | 'info' | '' }> = {
  ready: { icon: '✓', text: 'Ready', tone: 'ok' },
  inTable: { icon: '✓', text: 'In the table', tone: 'info' },
  stale: { icon: '▲', text: 'Stale', tone: 'warn' },
  few: { icon: '○', text: 'More shots needed', tone: '' },
  low: { icon: '✕', text: 'Scores too low', tone: '' },
  noSpeed: { icon: '○', text: 'No speed recorded', tone: '' },
};

/**
 * The shot log's distance bins for the shot table, each with its shots since the setup changed, make rate, speed, and
 * status, and "Promote" for a bin that reaches the hit-rate threshold (it adds the row to the draft, or replaces the
 * nearest row; Try (live) then uses it).  Shown on the Shooter & Vision page under the shot table.
 */
export function ShotBinsTable({ config: raw }: { config: ShotTableWidgetConfig }) {
  const st = useShotTable(useGroupTopics(raw));
  const connected = useRobot((s) => s.status === 'connected');
  const meta = useShotMeta((s) => (st.id ? s.tables[st.id] : undefined));
  const shots = useLogShots();
  const pack = useActiveSeason().pack;
  const bins = useMemo(
    () => shotBins(shots, st.sorted, { pack, setupAt: meta?.setupAt ?? null, replaceWithin: st.config.replaceWithin, units: st.units }),
    [shots, st.sorted, pack, meta?.setupAt, st.config.replaceWithin, st.units],
  );
  const left = shots.length - shotsInUnit(shots, st.units).length;
  const leftText = left ? ` The table is in ${st.units}: ${plural(left, 'shot')} with a speed in another unit ${left === 1 ? 'is' : 'are'} left out.` : '';
  const rule = `A distance is ready at ${PROMOTE_MIN_SHOTS} or more shots that score ${pct(PROMOTE_MIN_RATE)} or better since the setup last changed.`;
  // Promoting writes into the robot's table: without one, say why instead of leaving the panel empty.
  if (!st.field) {
    return (
      <div className="ws-host" style={{ minHeight: 150 }} data-shot-bins>
        {connected ? (
          <WidgetState
            kind="missing"
            icon="list"
            title="No shot table to promote into"
            hint="Choose the table in the shot table's settings above. Then a distance that scores can become a row."
            action={null}
          />
        ) : (
          <WidgetState kind="offline" hint="Connect to the robot to promote a distance to its shot table." />
        )}
      </div>
    );
  }
  if (!bins.length) {
    return (
      <div data-shot-bins>
        <InlineState kind="empty" icon="target" title={left ? 'No shots with a speed in this unit' : 'No shots with a distance yet'} hint={`Record shots in the shot session below, and choose each result. ${rule}${leftText}`} />
      </div>
    );
  }
  const promote = (b: ShotBin) => {
    if (b.status !== 'ready' || b.d === null || b.v === null) return;
    const res = recordRow(st.sorted, b.d, b.v, st.config.replaceWithin, st.scale.digits);
    st.setRows(res.rows, res.index);
    useShotMeta.getState().tagRows(st.id, [{ d: res.rows[res.index].d, batteryV: b.batteryV }]);
    notify(`${res.replaced ? 'Replaced' : 'Added'} row {${b.d.toFixed(1)}, ${b.v.toFixed(st.scale.digits)}} from ${b.label}. Press Try (live) to use it.`, 'ok');
  };
  return (
    <div className="col" style={{ gap: 10, minWidth: 0 }} data-shot-bins>
      <p className="hint" style={{ margin: 0 }}>
        {rule} {meta?.setup ? `Current setup: ${setupText(meta.setup)}.` : 'Name the hardware setup in the shot table to mark older shots stale after a change.'}
        {leftText}
      </p>
      {/* minWidth 0: in this column the box takes its card's width, not its table's (narrow windows wrap the cells) */}
      <div className="table-box" style={{ maxHeight: 320, minWidth: 0 }}>
        <table className="table" aria-label="Shot log by distance">
          <thead>
            <tr>
              <th>Distance</th>
              <th>Shots</th>
              {/* the unit on a line of its own, so the table fits a narrow window without scrolling sideways */}
              <th>
                Speed
                <br />
                ({st.units})
              </th>
              <th>Battery</th>
              <th>Status</th>
              <th>
                <span className="sp-sr-only">Promote</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {bins.map((b) => {
              const s = BIN_STATUS[b.status];
              return (
                <tr key={b.label} data-shot-bin={b.status}>
                  <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                    {b.label}
                  </td>
                  <td>
                    {b.n ? `${b.hits} of ${b.n} (${pct(b.rate ?? 0)})` : 'None since the change'}
                    {b.older > 0 && <span className="muted">{` · ${b.older} older`}</span>}
                  </td>
                  <td className="mono">{b.v != null ? b.v : '—'}</td>
                  <td className="mono">{b.batteryV != null ? `${b.batteryV.toFixed(1)} V` : '—'}</td>
                  <td>
                    <span className={s.tone ? `badge ${s.tone}` : 'muted'} title={b.why} style={{ whiteSpace: 'nowrap' }}>
                      <span aria-hidden>{s.icon}</span> {s.text}
                    </span>
                    <span className="sp-sr-only">{`: ${b.why}`}</span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {b.status === 'ready' && (
                      <button
                        type="button"
                        className="btn small primary"
                        onClick={() => promote(b)}
                        title={b.why}
                        aria-label={`Promote ${b.label} to a table row: ${b.why}`}
                        disabled={st.field?.readOnly}
                      >
                        <Icon name="plus" size={13} /> {b.row >= 0 ? `Replace row ${b.row + 1}` : 'Add as row'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A value of the table's other columns: up to four digits after the point, and a dash for one that is missing. */
function outputText(v: number | undefined): string {
  return v != null && Number.isFinite(v) ? String(Math.round(v * 1e4) / 1e4) : '—';
}

/** ' <unit>' after a shown number; nothing after the dash placeholder. */
function unitAfter(v: number | null | undefined, unit: string): string {
  return v != null && Number.isFinite(v) ? ` ${unit}` : '';
}

/** Live range and speeds (its own component so only this line re-renders at the data rate). */
function ShotLive({ config, rows, narrow, units }: { config: ShotTableConfig; rows: ShotRow[]; narrow?: boolean; units: string }) {
  const { digits } = speedScale(units);
  // One throttled subscription (the widget's update period) for the three fast topics.
  const validTopic = useRobot((s) => distanceTargetTopic(s.topics, config.rangeTopic));
  const [rangeRaw, targetRaw, actualRaw, validRaw] = useTopicValues([config.rangeTopic, config.targetTopic, config.actualTopic, validTopic]);
  const noTarget = validRaw === false || validRaw === 0;
  const range = noTarget ? undefined : goalDistance(rangeRaw);
  const target = num(targetRaw);
  const actual = num(actualRaw);
  const tableV = range != null ? velocityAt(rows, range) : NaN;
  const inside = range != null && rows.length > 0 ? inRange(rows, range) : null;
  return (
    // In a narrow card the values wrap onto more lines: each line spreads to both edges, so the strip's inner space is
    // the same on the left and the right.
    <div className="sp-strip" aria-label="Live shooter values" style={narrow ? { justifyContent: 'space-between' } : undefined}>
      {/* A unit follows a number only, never the dash placeholder. */}
      <span className="kv1" title="From the robot to the goal: the distance the table is keyed on">
        Goal distance <b>{fx(range)}</b>
        {unitAfter(range, 'in')}
      </span>
      <span className="kv1" title="Speed the table gives for this distance (same math as the robot)">
        Table <b>{fx(tableV, digits)}</b>
        {unitAfter(tableV, units)}
      </span>
      <span className="kv1">
        Target <b>{fx(target, digits)}</b>
        {unitAfter(target, units)}
      </span>
      <span className="kv1">
        Actual <b>{fx(actual, digits)}</b>
        {unitAfter(actual, units)}
      </span>
      {/* At the right edge, like the tuner's at-speed badge, so a one-line strip has even inner space on both sides. */}
      {inside != null && (
        <span className={`badge ${inside ? 'ok' : 'warn'}`} style={{ marginLeft: 'auto' }}>
          {inside ? '✓ Inside table' : range! < rows[0].d ? '▲ Too close: using the first row' : '▲ Too far: using the last row'}
        </span>
      )}
    </div>
  );
}

/** Speed vs distance: rows, the robot's interpolation (flat beyond the ends), live range and speeds, and the fit overlay. */
export function ShotChart({
  rows,
  rangeTopic,
  targetTopic,
  actualTopic,
  fit = null,
  scale = speedScale(DEFAULT_SPEED_UNITS),
  units = DEFAULT_SPEED_UNITS,
}: {
  rows: ShotRow[];
  rangeTopic: string;
  targetTopic: string;
  actualTopic: string;
  /** The advisory fit drawn between the first and last rows, with each row's residual as a thin line (null = none). */
  fit?: ShotFit | null;
  /** The sizes that go with the speeds' unit. */
  scale?: SpeedScale;
  /** The speeds' unit, for the axis title. */
  units?: string;
}) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  // A new Fit to window scale redraws the chart at it (prepCanvas), so it stays sharp at every scale.
  const fitK = useFitScale(ref);
  const topicsRef = useRef({ rangeTopic, targetTopic, actualTopic });
  topicsRef.current = { rangeTopic, targetTopic, actualTopic };
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const unitsRef = useRef(units);
  unitsRef.current = units;

  const markDirty = useCanvasLoop(() => {
    const c = canvasRef.current;
    const { width: sw, height: sh } = sizeRef.current;
    if (!c || sw < 20 || sh < 20) return;
    // Lay out in the canvas's own CSS px; the backing store follows its size on screen (larger under a browser's CSS
    // zoom from the UI scale), so the labels grow with the UI scale like the rest of the page.
    const w = c.clientWidth || sw;
    const h = c.clientHeight || sh;
    const ctx = prepCanvas(c, sw, sh);
    if (!ctx) return;
    if (Math.abs(sw - w) > 0.5 || Math.abs(sh - h) > 0.5) ctx.scale(sw / w, sh / h);
    ctx.clearRect(0, 0, w, h);
    const P = palette();
    const rs = rowsRef.current;
    const robot = useRobot.getState();
    const vals = robot.values;
    const t = topicsRef.current;
    const range = liveGoalDistance(robot, t.rangeTopic);
    const target = num(vals[t.targetTopic]);
    const actual = num(vals[t.actualTopic]);
    const ds = rs.map((r) => r.d);
    const vs = rs.map((r) => r.v);
    if (range != null) ds.push(range);
    // live speeds widen the chart only when they are near the table (not while spinning up from 0)
    const minRow = rs.length ? Math.min(...rs.map((r) => r.v)) : 0;
    if (target != null && target > minRow * 0.6) vs.push(target);
    if (actual != null && actual > minRow * 0.6) vs.push(actual);
    if (!ds.length || !vs.length) {
      ctx.fillStyle = P.muted;
      ctx.font = uiFont(13, 500);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No rows yet', w / 2, h / 2);
      return;
    }
    let d0 = Math.min(...ds);
    let d1 = Math.max(...ds);
    let v0 = Math.min(...vs);
    let v1 = Math.max(...vs);
    const dp = Math.max(4, (d1 - d0) * 0.12);
    const vp = Math.max(scaleRef.current.minStep, (v1 - v0) * 0.15);
    d0 -= dp;
    d1 += dp;
    v0 -= vp;
    v1 += vp;
    const L = 54;
    const R = 12;
    // the speed axis's title gets a line over the plot, except on a chart too low to give it one
    const titled = h >= AXIS_TITLE_MIN_H;
    const T = titled ? AXIS_TITLE_ROOM : 12;
    const B = 39;
    const X = (d: number) => L + ((d - d0) / (d1 - d0)) * (w - L - R);
    const Y = (v: number) => T + (1 - (v - v0) / (v1 - v0)) * (h - T - B);
    // rounded plot area, then grid + axes
    ctx.fillStyle = withAlpha(P.panel, 0.7);
    ctx.strokeStyle = P.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(L, T, w - L - R, h - T - B, P.radius);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = P.muted;
    ctx.font = monoFont(11);
    const ticks = (a: number, b: number, n: number) => {
      const step = Math.pow(10, Math.floor(Math.log10((b - a) / n)));
      const m = [1, 2, 5, 10].find((k) => (b - a) / (k * step) <= n) ?? 10;
      const s = m * step;
      const out: number[] = [];
      for (let x = Math.ceil(a / s) * s; x <= b; x += s) out.push(x);
      return out;
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const d of ticks(d0, d1, Math.max(2, Math.floor((w - L) / 70)))) {
      ctx.strokeStyle = P.border;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(X(d), T);
      ctx.lineTo(X(d), h - B);
      ctx.stroke();
      ctx.globalAlpha = 1;
      // A distance label at the plot's left edge would sit on the bottom speed label in the corner: grid line only.
      if (X(d) - L >= 14) ctx.fillText(String(Math.round(d * 10) / 10), X(d), h - B + 5);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of ticks(v0, v1, Math.max(2, Math.floor((h - T - B) / 36)))) {
      ctx.strokeStyle = P.border;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(L, Y(v));
      ctx.lineTo(w - R, Y(v));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(roundSpeed(v, scaleRef.current.digits)), L - 7, Y(v));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.font = uiFont(11, 500);
    ctx.fillText('Distance (in)', L + (w - L - R) / 2, h - 4);
    if (titled) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`Speed (${unitsRef.current})`, 4, 4);
    }
    // interpolation (clipped to the rounded plot area)
    const accent = P.accent;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(L, T, w - L - R, h - T - B, P.radius);
    ctx.clip();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // the fit (a guide only): a dotted curve between the first and last rows, and each row's residual as a thin line
    const f = fitRef.current;
    if (f?.ok && rs.length >= 2) {
      const a = rs[0].d;
      const b = rs[rs.length - 1].d;
      ctx.strokeStyle = P.text2;
      ctx.lineWidth = 1.25;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (const r of rs) {
        ctx.moveTo(X(r.d), Y(r.v));
        ctx.lineTo(X(r.d), Y(fitAt(f, r.d)));
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const d = a + ((b - a) * i) / 48;
        if (i) ctx.lineTo(X(d), Y(fitAt(f, d)));
        else ctx.moveTo(X(d), Y(fitAt(f, d)));
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (rs.length) {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(X(d0), Y(rs[0].v));
      ctx.lineTo(X(rs[0].d), Y(rs[0].v));
      ctx.moveTo(X(rs[rs.length - 1].d), Y(rs[rs.length - 1].v));
      ctx.lineTo(X(d1), Y(rs[rs.length - 1].v));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      rs.forEach((r, i) => (i ? ctx.lineTo(X(r.d), Y(r.v)) : ctx.moveTo(X(r.d), Y(r.v))));
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.strokeStyle = P.bg2;
      ctx.lineWidth = 2;
      for (const r of rs) {
        ctx.beginPath();
        ctx.arc(X(r.d), Y(r.v), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    // live
    if (range != null) {
      const x = X(range);
      ctx.strokeStyle = P.text2;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x, T);
      ctx.lineTo(x, h - B);
      ctx.stroke();
      ctx.setLineDash([]);
      if (rs.length) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, Y(velocityAt(rs, range)), 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = P.bg2;
      ctx.lineWidth = 1.5;
      if (target != null && target > 0) {
        ctx.fillStyle = P.warn;
        const y = Y(target);
        ctx.beginPath();
        ctx.moveTo(x, y - 7);
        ctx.lineTo(x + 7, y);
        ctx.lineTo(x, y + 7);
        ctx.lineTo(x - 7, y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      if (actual != null && actual > 0) {
        ctx.fillStyle = P.alt;
        ctx.beginPath();
        ctx.arc(x, Y(actual), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  });

  useEffect(
    () =>
      useRobot.subscribe((s, p) => {
        const t = topicsRef.current;
        if (liveGoalDistance(s, t.rangeTopic) !== liveGoalDistance(p, t.rangeTopic) || s.values[t.targetTopic] !== p.values[t.targetTopic] || s.values[t.actualTopic] !== p.values[t.actualTopic]) markDirty();
      }),
    [markDirty],
  );
  useEffect(markDirty, [rows, fit, scale, units, size.width, size.height, fitK, markDirty]);

  useStyleVersion(); // re-render the legend after a theme or team-color change
  const P = palette();
  return (
    <div className="sp-col sp-fill" style={{ gap: 6 }}>
      <div className="sp-plot sp-grow">
        <div ref={ref} className="sp-abs">
          <canvas
            ref={canvasRef}
            className="sp-canvas"
            role="img"
            aria-label={`Shot table chart: ${plural(rows.length, 'row')} from ${rows[0]?.d ?? '-'} to ${rows[rows.length - 1]?.d ?? '-'} in, with the live range and speeds${
              fit?.ok ? ` and a ${fit.degree === 1 ? 'line' : 'curve'} fit (a guide only)` : ''
            }.`}
          />
        </div>
      </div>
      <div className="sp-legend" aria-hidden>
        <span className="item">
          <span className="swatch" style={{ color: P.accent }} />
          Table (robot math)
        </span>
        <span className="item">
          <span className="swatch ring" style={{ color: P.accent }} />
          Table at this distance
        </span>
        <span className="item">
          <span className="swatch diamond" style={{ color: P.warn }} />
          Target
        </span>
        <span className="item">
          <span className="swatch dot" style={{ color: P.alt }} />
          Actual
        </span>
      </div>
    </div>
  );
}

function ShotTableWidget({ config, setConfig }: WidgetProps<ShotTableWidgetConfig>) {
  return <ShotTableEditor config={config} setConfig={setConfig} />;
}

export function ShotTableSettings({ config: raw, setConfig }: WidgetSettingsProps<ShotTableWidgetConfig>) {
  const config: ShotTableWidgetConfig = { ...SHOT_TABLE_DEFAULTS, ...raw };
  const byRole = 'Leave empty to find it automatically.';
  const d = SHOT_TABLE_DEFAULTS;
  const group = (config.group ?? '').trim();
  const range = useShooterTopic(config.rangeTopic, d.rangeTopic, 'range', group).name;
  const target = useShooterTopic(config.targetTopic, d.targetTopic, 'target', group).name;
  const actual = useShooterTopic(config.actualTopic, d.actualTopic, 'actual', group).name;
  const units = useRobot((s) => unitsSent(s.topics, [target, actual]));
  return (
    <div className="form-grid">
      <Row label="Table tunable" hint="A list of rows, each with a distance (in) and a speed. In the code: a double[][].">
        <TunablePicker value={config.tunableId} onChange={(v) => setConfig({ tunableId: v })} accept={(f) => f.type === 'double[][]' || f.type === 'int[][]'} autoLabel="(Automatic: SHOT_TABLE)" />
      </Row>
      <MechanismRow value={config.group} onChange={(g) => setConfig({ group: g })} />
      <Row label="Range topic" hint={byRole}>
        <TopicInput value={config.rangeTopic} onChange={(v) => setConfig({ rangeTopic: v })} reads={range} />
      </Row>
      <Row label="Target speed topic" hint={byRole}>
        <TopicInput value={config.targetTopic} onChange={(v) => setConfig({ targetTopic: v })} reads={target} />
      </Row>
      <Row label="Actual speed topic" hint={byRole}>
        <TopicInput value={config.actualTopic} onChange={(v) => setConfig({ actualTopic: v })} reads={actual} />
      </Row>
      <Row label="Robot record button" hint="When on, Record row also presses this robot button so the robot logs the row.">
        <div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}>
          <input type="checkbox" checked={config.pressRobotButton} onChange={(e) => setConfig({ pressRobotButton: e.target.checked })} aria-label="Also press the robot button" />
          <TopicInput value={config.recordButtonTopic} onChange={(v) => setConfig({ recordButtonTopic: v })} reads={config.pressRobotButton ? undefined : ''} />
        </div>
      </Row>
      <Row label={`Speed limits (${units})`} hint={units === DEFAULT_SPEED_UNITS ? 'Rows outside get a warning.' : `Rows outside get a warning. The built-in limits are for ${DEFAULT_SPEED_UNITS} and do not count here: type your own.`}>
        <div className="row">
          <NumberInput value={config.minSpeed} onChange={(v) => setConfig({ minSpeed: v })} ariaLabel={`Lowest speed (${units})`} /> to{' '}
          <NumberInput value={config.maxSpeed} onChange={(v) => setConfig({ maxSpeed: v })} ariaLabel={`Highest speed (${units})`} />
        </div>
      </Row>
      <Row label="Replace within (in)" hint="Record row replaces the nearest row closer than this; otherwise it adds a row.">
        <NumberInput value={config.replaceWithin} onChange={(v) => setConfig({ replaceWithin: v })} min={0} step={0.5} ariaLabel="Replace within (in)" />
      </Row>
      <Row label="Chart">
        <label className="checkbox">
          <input type="checkbox" checked={config.showChart} onChange={(e) => setConfig({ showChart: e.target.checked })} /> Show the chart
        </label>
      </Row>
    </div>
  );
}

export const shotTableWidget: WidgetDefinition<ShotTableWidgetConfig> = {
  type: 'shotTable',
  name: 'Shot table',
  category: 'Tuning',
  description: 'Edit the distance-to-speed shot table, record rows from live values, chart it, try it live, keep it on the robot, and write it to code.',
  defaultSize: { w: 9, h: 7 },
  minSize: { w: 4, h: 4 },
  icon: 'clipboard',
  defaultConfig: () => ({ ...SHOT_TABLE_DEFAULTS }),
  fit: (t) => (/range/i.test(t.name) && /shoot/i.test(t.name) ? 3 : 0),
  component: ShotTableWidget,
  settings: ShotTableSettings,
};
