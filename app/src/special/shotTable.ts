// Shot table math (same as the robot's ShotTable.java: straight-line interpolation between rows, clamped to the
// first / last row outside the table) plus a shared draft store, so the shot table widget and the shot session
// panel edit the same rows.
import { create } from 'zustand';

export interface ShotRow {
  d: number; // distance (in)
  v: number; // flywheel speed (ticks/s)
}

/** double[][] tunable value -> rows (bad rows are kept as NaN so the editor can flag them). */
export function parseRows(value: unknown): ShotRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((r) => (Array.isArray(r) ? { d: Number(r[0]), v: Number(r[1]) } : { d: NaN, v: NaN }));
}

export function rowsToValue(rows: ShotRow[]): number[][] {
  return rows.map((r) => [r.d, r.v]);
}

export function sortRows(rows: ShotRow[]): ShotRow[] {
  return [...rows].sort((a, b) => a.d - b.d);
}

export function isSorted(rows: ShotRow[]): boolean {
  for (let i = 1; i < rows.length; i++) if (!(rows[i].d > rows[i - 1].d)) return false;
  return true;
}

/** Interpolated speed at a distance, exactly like ShotTable.velocityAt (rows must be sorted). NaN for an empty table. */
export function velocityAt(rows: ShotRow[], d: number): number {
  if (!rows.length) return NaN;
  if (d <= rows[0].d) return rows[0].v;
  const last = rows.length - 1;
  if (d >= rows[last].d) return rows[last].v;
  let i = 1;
  while (rows[i].d < d) i++;
  const t = (d - rows[i - 1].d) / (rows[i].d - rows[i - 1].d);
  return rows[i - 1].v + t * (rows[i].v - rows[i - 1].v);
}

/** True between the first and last rows (inclusive), shrunk by margin. */
export function inRange(rows: ShotRow[], d: number, margin = 0): boolean {
  return rows.length > 0 && d >= rows[0].d + margin && d <= rows[rows.length - 1].d - margin;
}

export interface RowProblem {
  row: number; // -1 = whole table
  level: 'err' | 'warn';
  text: string;
}

/** Problems the robot would refuse at INIT (errors) and suspicious values (warnings). */
export function checkRows(rows: ShotRow[], minV: number, maxV: number): RowProblem[] {
  const out: RowProblem[] = [];
  if (!rows.length) out.push({ row: -1, level: 'err', text: 'The table needs at least one row.' });
  rows.forEach((r, i) => {
    if (!Number.isFinite(r.d) || !Number.isFinite(r.v)) out.push({ row: i, level: 'err', text: `Row ${i + 1}: not a number.` });
    else {
      if (!(r.d > 0) || !(r.v > 0)) out.push({ row: i, level: 'err', text: `Row ${i + 1}: distance and speed must be positive.` });
      if (r.v < minV || r.v > maxV) out.push({ row: i, level: 'warn', text: `Row ${i + 1}: speed ${r.v} is outside ${minV} to ${maxV} ticks/s.` });
    }
  });
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].d === rows[i - 1].d) out.push({ row: i, level: 'err', text: `Rows ${i} and ${i + 1} have the same distance.` });
    else if (rows[i].d < rows[i - 1].d) {
      out.push({ row: -1, level: 'err', text: 'Rows are not sorted by distance (the robot refuses an unsorted table). Press Sort.' });
      break;
    }
  }
  if (isSorted(rows)) {
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].v < rows[i - 1].v) {
        out.push({ row: i, level: 'warn', text: `Row ${i + 1}: speed goes down as the distance goes up. Usually farther needs faster.` });
      }
    }
  }
  return out;
}

/**
 * Inserts {d, v}: replaces the nearest row when it is within `replaceWithin` inches, otherwise adds a row.
 * Returns the sorted rows and the index of the new/replaced row.
 */
export function recordRow(rows: ShotRow[], d: number, v: number, replaceWithin: number): { rows: ShotRow[]; index: number; replaced: boolean } {
  let near = -1;
  let best = Infinity;
  rows.forEach((r, i) => {
    const dist = Math.abs(r.d - d);
    if (dist < best) {
      best = dist;
      near = i;
    }
  });
  const row = { d: Math.round(d * 10) / 10, v: Math.round(v) };
  let next: ShotRow[];
  let replaced = false;
  if (near >= 0 && best <= replaceWithin) {
    next = rows.map((r, i) => (i === near ? row : r));
    replaced = true;
  } else next = [...rows, row];
  next = sortRows(next);
  return { rows: next, index: next.indexOf(row), replaced };
}

/** Rows as Java source: {30.0, 1150.0}, ... */
export function rowsToJava(rows: ShotRow[]): string {
  return rows.map((r) => `{${r.d.toFixed(1)}, ${r.v.toFixed(1)}}`).join(',\n');
}

// ------------------------------------------------------------------------------------------------ shared drafts

interface Draft {
  rows: ShotRow[];
  /** Robot value the draft started from (JSON) - when it changes and the draft is clean, the draft follows it. */
  base: string;
  dirty: boolean;
  /** Index of the last recorded row (highlight). */
  flash: number;
  flashKey: number;
}

interface DraftStore {
  drafts: Record<string, Draft>;
  /** Syncs a draft with the robot's value (keeps local edits). */
  sync(id: string, value: unknown): void;
  setRows(id: string, rows: ShotRow[], flash?: number): void;
  reset(id: string, value: unknown): void;
  markClean(id: string, value: unknown): void;
}

const LS_KEY = 'kinetic.shotDrafts';
function loadSaved(): Record<string, { rows: ShotRow[]; base: string }> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}') ?? {};
  } catch {
    return {};
  }
}
function persist(drafts: Record<string, Draft>) {
  const out: Record<string, { rows: ShotRow[]; base: string }> = {};
  for (const id in drafts) if (drafts[id].dirty) out[id] = { rows: drafts[id].rows, base: drafts[id].base };
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(out));
  } catch {
    /* ignore */
  }
}

export const useShotDrafts = create<DraftStore>((set, get) => ({
  drafts: {},
  sync(id, value) {
    const base = JSON.stringify(value ?? null);
    const d = get().drafts[id];
    if (d && (d.base === base || d.dirty)) return;
    // an unsent draft from before a reload, made from the same robot value, comes back
    const saved = !d ? loadSaved()[id] : undefined;
    if (saved && saved.base === base) {
      set((s) => ({ drafts: { ...s.drafts, [id]: { rows: saved.rows, base, dirty: true, flash: -1, flashKey: 0 } } }));
      return;
    }
    set((s) => ({ drafts: { ...s.drafts, [id]: { rows: parseRows(value), base, dirty: false, flash: -1, flashKey: d?.flashKey ?? 0 } } }));
  },
  setRows(id, rows, flash = -1) {
    set((s) => {
      const d = s.drafts[id];
      return {
        drafts: {
          ...s.drafts,
          [id]: { rows, base: d?.base ?? 'null', dirty: true, flash, flashKey: (d?.flashKey ?? 0) + (flash >= 0 ? 1 : 0) },
        },
      };
    });
  },
  reset(id, value) {
    set((s) => ({ drafts: { ...s.drafts, [id]: { rows: parseRows(value), base: JSON.stringify(value ?? null), dirty: false, flash: -1, flashKey: 0 } } }));
  },
  markClean(id, value) {
    set((s) => {
      const d = s.drafts[id];
      if (!d) return s;
      return { drafts: { ...s.drafts, [id]: { ...d, base: JSON.stringify(value ?? null), dirty: false } } };
    });
  },
}));

useShotDrafts.subscribe((s, p) => {
  if (s.drafts !== p.drafts) persist(s.drafts);
});
