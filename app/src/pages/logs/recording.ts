// Recording files: JSONL, one {"lt": localMs, "m": ServerMsg} object per line (see robot/recorder.ts).
import { roleMetaOf, type ServerMsg, type TopicInfo } from '@shared/protocol';
import type { ReplayEntry } from '../../robot/store';
import { toNumber } from '../../robot/history';
import { buildLabel, visibleOpModeName } from '../../robot/selectors';

export interface ParsedRecording {
  name: string;
  entries: ReplayEntry[];
  badLines: number;
  durationMs: number;
}

export function parseRecording(name: string, text: string): ParsedRecording {
  const entries: ReplayEntry[] = [];
  let bad = 0;
  let start = 0;
  const n = text.length;
  while (start < n) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = n;
    const raw = text.slice(start, end).trim();
    start = end + 1;
    if (!raw) continue;
    try {
      const o = JSON.parse(raw) as { lt?: unknown; m?: unknown };
      if (typeof o.lt === 'number' && o.m && typeof o.m === 'object' && typeof (o.m as { t?: unknown }).t === 'string') {
        entries.push({ lt: o.lt, m: o.m as ServerMsg });
      } else bad++;
    } catch {
      bad++;
    }
  }
  entries.sort((a, b) => a.lt - b.lt);
  const durationMs = entries.length ? entries[entries.length - 1].lt - entries[0].lt : 0;
  return { name, entries, badLines: bad, durationMs };
}

export interface TopicStat {
  name: string;
  type: string;
  units?: string;
  samples: number;
  /** Samples that convert to a number (plottable). */
  numeric: number;
  /** The recorded topic's meta.role (what the value means), when the robot code set one. */
  role?: string;
  /** The recorded topic's meta.group (which mechanism, camera, or drive it belongs to), when set. */
  group?: string;
}

export interface RecordingSummary {
  messages: number;
  durationMs: number;
  byType: Record<string, number>;
  topics: TopicStat[];
  opModes: string[];
  logs: number;
  robotName?: string;
  sim?: boolean;
  build?: string;
}

function scalarType(v: unknown): string {
  if (typeof v === 'number') return 'double';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return 'string';
  if (Array.isArray(v)) return typeof v[0] === 'string' ? 'string[]' : typeof v[0] === 'boolean' ? 'boolean[]' : 'double[]';
  return 'json';
}

export function summarize(rec: ParsedRecording): RecordingSummary {
  const byType: Record<string, number> = {};
  const infos = new Map<string, TopicInfo>();
  const stats = new Map<string, TopicStat>();
  const opModes = new Set<string>();
  let logs = 0;
  let robotName: string | undefined;
  let sim: boolean | undefined;
  let build: string | undefined;
  const stat = (name: string, v: unknown) => {
    let s = stats.get(name);
    if (!s) {
      s = { name, type: scalarType(v), samples: 0, numeric: 0 };
      stats.set(name, s);
    }
    s.samples++;
    if (!Array.isArray(v) && Number.isFinite(toNumber(v))) s.numeric++;
  };
  for (const { m } of rec.entries) {
    byType[m.t] = (byType[m.t] ?? 0) + 1;
    switch (m.t) {
      case 'hello':
        robotName = m.robot?.name;
        sim = m.robot?.sim;
        build = buildLabel(m.build) ?? build;
        break;
      case 'topics':
      case 'announce':
        for (const t of m.topics ?? []) infos.set(t.name, t);
        break;
      case 'values':
        for (const name in m.v) stat(name, m.v[name]);
        if (m.h) {
          for (const name in m.h) {
            const extra = (m.h[name]?.length ?? 1) - 1;
            const s = stats.get(name);
            if (s && extra > 0) {
              s.samples += extra;
              s.numeric += extra;
            }
          }
        }
        break;
      case 'opmodeState': {
        const name = visibleOpModeName(m);
        if (name) opModes.add(name);
        break;
      }
      case 'log':
        logs++;
        break;
    }
  }
  for (const [name, info] of infos) {
    let s = stats.get(name);
    if (s) {
      s.type = info.type;
      s.units = info.meta?.units;
    } else {
      s = { name, type: info.type, units: info.meta?.units, samples: 0, numeric: 0 };
      stats.set(name, s);
    }
    const meta = roleMetaOf(info);
    if (typeof meta.role === 'string' && meta.role) s.role = meta.role;
    if (typeof meta.group === 'string' && meta.group.trim()) s.group = meta.group.trim();
  }
  const topics = Array.from(stats.values()).sort((a, b) => a.name.localeCompare(b.name));
  return { messages: rec.entries.length, durationMs: rec.durationMs, byType, topics, opModes: Array.from(opModes), logs, robotName, sim, build };
}

export interface ExtractedSeries {
  /** Seconds from the start of the recording. */
  times: number[];
  /** One column per requested topic, aligned with times (null = no sample at that time). */
  columns: (number | null)[][];
}

/**
 * Numeric samples of the given topics, aligned on a shared time axis (ms resolution).  Times come from the local
 * arrival time of each values batch plus the robot-time offset of each loop-rate sample inside it, so a robot
 * restart during the recording does not break the time axis.
 */
export function extractSeries(rec: ParsedRecording, names: string[]): ExtractedSeries {
  if (!rec.entries.length || !names.length) return { times: [], columns: names.map(() => []) };
  const t0 = rec.entries[0].lt;
  const col = new Map<string, number>();
  names.forEach((n, i) => col.set(n, i));
  const rows = new Map<number, (number | null)[]>();
  const put = (tMs: number, c: number, v: number) => {
    const key = Math.round(tMs);
    let row = rows.get(key);
    if (!row) {
      row = new Array(names.length).fill(null);
      rows.set(key, row);
    }
    row[c] = v;
  };
  for (const { lt, m } of rec.entries) {
    if (m.t !== 'values') continue;
    const rel = lt - t0;
    for (const name of names) {
      const c = col.get(name)!;
      const hist = m.h?.[name];
      if (hist && hist.length) {
        for (const [ts, val] of hist) {
          if (Number.isFinite(val)) put(rel + (ts - m.ts), c, val);
        }
      } else if (name in m.v) {
        const v = m.v[name];
        if (Array.isArray(v)) continue;
        const n = toNumber(v);
        if (Number.isFinite(n)) put(rel, c, n);
      }
    }
  }
  const keys = Array.from(rows.keys()).sort((a, b) => a - b);
  const times = keys.map((k) => k / 1000);
  const columns = names.map((_, c) => keys.map((k) => rows.get(k)![c]));
  return { times, columns };
}

function csvCell(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with a time column and one column per topic; empty cells are filled with the last known value. */
export function seriesToCsv(names: string[], data: ExtractedSeries): string {
  const out: string[] = [['time_s', ...names].map(csvCell).join(',')];
  const last: (number | null)[] = names.map(() => null);
  for (let i = 0; i < data.times.length; i++) {
    const cells: string[] = [data.times[i].toFixed(3)];
    for (let c = 0; c < names.length; c++) {
      const v = data.columns[c][i];
      if (v != null) last[c] = v;
      cells.push(last[c] == null ? '' : String(last[c]));
    }
    out.push(cells.join(','));
  }
  return out.join('\n') + '\n';
}
