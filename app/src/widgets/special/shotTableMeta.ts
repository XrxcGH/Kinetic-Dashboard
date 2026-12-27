// What the app keeps beside the robot's shot table: the hardware setup the rows were captured on, each row's battery
// volts and setup, and the shot log read from this laptop's storage.
import { useEffect } from 'react';
import { create } from 'zustand';
import { readJSON, readLS, writeJSON } from '../../lib/storage';
import { listText } from '../../lib/text';
import { hasSetup, SETUP_FIELDS, type SetupField, type ShotRow, type ShotSetup, type ShotTableRow } from '../../tuning/shotTable';
import { finite, logShots, type LogShot } from './shotBins';

/** The shot log's localStorage key (the shot session's SHOT_SESSION_KEY; a widget does not import a page). */
export const SHOT_LOG_KEY = 'kinetic.shotSession';
/** The app-side extras of each shot table: the current setup, when it was set, and each row's volts and setup. */
export const SHOT_META_KEY = 'kinetic.shotTableMeta';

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

/** The rows with their app-side extras, ready for the shot table model (evidence, stale rows, battery spread). */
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

/** Plain names of the setup fields, for the setup dialog and the setup line. */
export const SETUP_NAME: Record<SetupField, string> = { compression: 'Compression', wheel: 'Wheel', hood: 'Hood' };

/** "compression 1.5 in, wheel gray 72A, and hood 2" for a setup, or '' when none is set. */
export function setupText(s: ShotSetup | null | undefined): string {
  if (!s) return '';
  return listText(SETUP_FIELDS.filter((f) => s[f]).map((f) => `${SETUP_NAME[f].toLowerCase()} ${s[f]}`));
}
