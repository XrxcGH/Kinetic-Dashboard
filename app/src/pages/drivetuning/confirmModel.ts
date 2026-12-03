// Drive Tuning Confirm model (item 7 plan S11d; DRIVE-TUNING-SPEC §3.7, §5.7): the checklist (updated on the robot,
// written to the code, deployed), each validation run's tracking errors from its testResult values, and the before and
// after table.  "Before" is the last run of a kind made before the latest apply; "after" the last one made since.
//
// Works for any team and any drive library.  Pure module (node tests import it): `import type` only from @shared;
// runtime imports use .ts suffixes.
import type { ValidationRun } from '../../tuning/drive/order.ts';
import { fmtValue } from './analyze.ts';

// ------------------------------------------------------------------------------------------------ checklist

export type CheckState = 'done' | 'todo' | 'partial' | 'notNeeded';

export interface ConfirmItem {
  id: 'live' | 'written' | 'deployed';
  label: string;
  state: CheckState;
  /** One sentence. */
  text: string;
}

export interface ConfirmFacts {
  /** Accepted values that have a live path, and how many of them the robot holds now. */
  liveTotal: number;
  liveDone: number;
  /** Accepted values that have a place in the code (Java or kinetic.project.json), and how many were written. */
  writeTotal: number;
  writeDone: number;
  /** Values that take effect only after a build (source only, or written while the robot ran the old code). */
  deployNeeded: boolean;
  deployed: boolean;
  /** The robot is Kinetic's simulator: it compiles the team's code itself, so no deploy. */
  simulator: boolean;
}

const count = (n: number, total: number, what: string) => (total === 1 ? `The ${what}` : `${n} of ${total} ${what}s`);

/** The three checklist rows, with an icon state and words each (never color alone). */
export function confirmChecklist(f: ConfirmFacts): ConfirmItem[] {
  const live: ConfirmItem =
    f.liveTotal === 0
      ? { id: 'live', label: 'Updated on the robot', state: 'notNeeded', text: 'None of these values can change on the running robot; they take effect after a build.' }
      : f.liveDone >= f.liveTotal
        ? { id: 'live', label: 'Updated on the robot', state: 'done', text: `${count(f.liveDone, f.liveTotal, 'value')} ${f.liveTotal === 1 ? 'is' : 'are'} on the robot now.` }
        : {
            id: 'live',
            label: 'Updated on the robot',
            state: f.liveDone ? 'partial' : 'todo',
            text: `${f.liveDone} of ${f.liveTotal} values are on the robot. Use Update on robot in Apply.`,
          };
  const written: ConfirmItem =
    f.writeTotal === 0
      ? { id: 'written', label: 'Written to your code', state: 'notNeeded', text: 'Nothing to write to your code.' }
      : f.writeDone >= f.writeTotal
        ? { id: 'written', label: 'Written to your code', state: 'done', text: `${count(f.writeDone, f.writeTotal, 'value')} ${f.writeTotal === 1 ? 'is' : 'are'} in your code, with a backup of each file.` }
        : {
            id: 'written',
            label: 'Written to your code',
            state: f.writeDone ? 'partial' : 'todo',
            text: `${f.writeDone} of ${f.writeTotal} values are written. Until they are, the robot goes back to the old values when it restarts.`,
          };
  const deployed: ConfirmItem = f.simulator
    ? { id: 'deployed', label: 'Deployed', state: 'notNeeded', text: 'Deploy: simulator, not needed. The simulator builds your code itself when it starts.' }
    : !f.deployNeeded
      ? { id: 'deployed', label: 'Deployed', state: f.deployed ? 'done' : 'notNeeded', text: f.deployed ? 'Built and deployed.' : 'Nothing waits for a build: every value is live on the robot.' }
      : f.deployed
        ? { id: 'deployed', label: 'Deployed', state: 'done', text: 'Built and deployed with the new values.' }
        : { id: 'deployed', label: 'Deployed', state: 'todo', text: 'Some values take effect only after Build & deploy (Code & Deploy).' };
  return [live, written, deployed];
}

// ------------------------------------------------------------------------------------------------ validation runs

export interface ValidationMetrics {
  run: ValidationRun;
  peakAlongIn: number;
  rmsAlongIn: number;
  peakCrossIn: number;
  rmsCrossIn: number;
  peakHeadingDeg: number;
  rmsHeadingDeg: number;
  /** End error of each segment: along x and y (in), heading (deg). */
  segments: { xIn: number; yIn: number; headingDeg: number }[];
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
}

/** The metrics of one VALIDATE testResult (values as the robot sends them), or null when it has none. */
export function validationMetrics(values: Record<string, unknown> | null | undefined): ValidationMetrics | null {
  if (!values) return null;
  const run = values.run;
  if (run !== 'Line' && run !== 'Strafe' && run !== 'Square' && run !== 'Turn') return null;
  const segs = Array.isArray(values.segments) ? (values.segments as unknown[]) : [];
  return {
    run,
    peakAlongIn: Math.abs(num(values.peakAlongIn)),
    rmsAlongIn: num(values.rmsAlongIn),
    peakCrossIn: Math.abs(num(values.peakCrossIn)),
    rmsCrossIn: num(values.rmsCrossIn),
    peakHeadingDeg: Math.abs(num(values.peakHeadingDeg)),
    rmsHeadingDeg: num(values.rmsHeadingDeg),
    segments: segs.map((s) => {
      const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
      return { xIn: num(o.errorXIn), yIn: num(o.errorYIn), headingDeg: num(o.errorHeadingDeg) };
    }),
  };
}

/** One validation run the page kept. */
export interface ValidationRecord {
  run: ValidationRun;
  /** ms since the epoch. */
  time: number;
  metrics: ValidationMetrics;
}

/** The last run of `kind` before `applyTime` and the last one at or after it (applyTime null: every run is "after"). */
export function beforeAfter(records: readonly ValidationRecord[], kind: ValidationRun, applyTime: number | null): { before: ValidationRecord | null; after: ValidationRecord | null } {
  let before: ValidationRecord | null = null;
  let after: ValidationRecord | null = null;
  for (const r of records) {
    if (r.run !== kind) continue;
    if (applyTime != null && r.time < applyTime) {
      if (!before || r.time >= before.time) before = r;
    } else if (!after || r.time >= after.time) after = r;
  }
  return { before, after };
}

export interface CompareRow {
  label: string;
  units: string;
  before: string;
  after: string;
  /** "Better", "Worse", "About the same", or "" when one side is missing (words, never color alone). */
  verdict: string;
}

const METRICS: { key: keyof ValidationMetrics; label: string; units: string }[] = [
  { key: 'rmsAlongIn', label: 'Along the path, RMS', units: 'in' },
  { key: 'peakAlongIn', label: 'Along the path, peak', units: 'in' },
  { key: 'rmsCrossIn', label: 'Off the path, RMS', units: 'in' },
  { key: 'peakCrossIn', label: 'Off the path, peak', units: 'in' },
  { key: 'rmsHeadingDeg', label: 'Heading, RMS', units: 'deg' },
  { key: 'peakHeadingDeg', label: 'Heading, peak', units: 'deg' },
];

/** The before and after table rows (smaller errors are better; within 10% or 0.1 is about the same). */
export function compareRows(before: ValidationMetrics | null, after: ValidationMetrics | null): CompareRow[] {
  return METRICS.map((m) => {
    const b = before ? (before[m.key] as number) : NaN;
    const a = after ? (after[m.key] as number) : NaN;
    const t = (v: number) => (Number.isFinite(v) ? fmtValue(Math.abs(v) < 5e-4 ? 0 : v, 3) : '—');
    let verdict = '';
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const d = a - b;
      verdict = Math.abs(d) <= Math.max(0.1, 0.1 * Math.abs(b)) ? 'About the same' : d < 0 ? 'Better' : 'Worse';
    }
    return { label: m.label, units: m.units, before: t(b), after: t(a), verdict };
  });
}

/** A one-line summary of a run ("Off the path 0.4 in RMS, heading 1.2 deg RMS"). */
export function metricsSummary(m: ValidationMetrics): string {
  const f = (v: number) => fmtValue(Math.abs(v) < 5e-4 ? 0 : v, 3);
  if (m.run === 'Turn') return `Heading ${f(m.rmsHeadingDeg)} deg RMS (peak ${f(m.peakHeadingDeg)} deg).`;
  return `Along the path ${f(m.rmsAlongIn)} in RMS, off the path ${f(m.rmsCrossIn)} in RMS, heading ${f(m.rmsHeadingDeg)} deg RMS.`;
}

/** One trace of an overlay (a column of one run against its own time). */
export interface Trace {
  t: readonly number[];
  y: readonly number[];
}

/**
 * Puts traces with their own times on one shared time axis (each trace starts at 0 s): x is every time in order, and
 * each trace has its value at its own times and null elsewhere (the graph spans the gaps).
 */
export function alignTraces(traces: readonly Trace[]): { x: number[]; ys: (number | null)[][] } {
  const rel = traces.map((tr) => {
    const t0 = tr.t.length ? tr.t[0] : 0;
    return tr.t.map((v) => Math.round((v - t0) * 1000) / 1000);
  });
  const x = [...new Set(rel.flat().filter(Number.isFinite))].sort((a, b) => a - b);
  const index = new Map(x.map((v, i) => [v, i]));
  const ys = traces.map((tr, k) => {
    const out: (number | null)[] = new Array(x.length).fill(null);
    rel[k].forEach((v, i) => {
      const at = index.get(v);
      const y = tr.y[i];
      if (at !== undefined && Number.isFinite(y)) out[at] = y;
    });
    return out;
  });
  return { x, ys };
}

// ------------------------------------------------------------------------------------------------ validation geometry

/** The Kinetic project's default wheelbase (KineticRobotConfig, autobuilder defaultRobot), inches. */
export const KINETIC_DEFAULT_WHEELBASE_IN = 13;

/**
 * The robot.trackWidthIn and robot.wheelbaseIn a validation run's mecanum follower (KineticMecanum, which turns a wheel
 * at ω × (trackWidth + wheelbase) / 2) needs to turn like the measured robot, from its turn diameter 2r
 * (setupModel.headingLengths): the wheelbase stays the project's (or the default) and the track width is 2r minus it;
 * when that is not positive, 2r is split evenly (only the sum sets the turn). Null without a positive diameter.
 */
export function validationTurnGeometry(turnDiameterIn: number | undefined, wheelbaseIn: number | undefined): { trackWidthIn: number; wheelbaseIn: number } | null {
  if (!(typeof turnDiameterIn === 'number' && Number.isFinite(turnDiameterIn) && turnDiameterIn > 0)) return null;
  const wb = typeof wheelbaseIn === 'number' && Number.isFinite(wheelbaseIn) && wheelbaseIn > 0 ? wheelbaseIn : KINETIC_DEFAULT_WHEELBASE_IN;
  if (turnDiameterIn - wb > 0) return { trackWidthIn: turnDiameterIn - wb, wheelbaseIn: wb };
  return { trackWidthIn: turnDiameterIn / 2, wheelbaseIn: turnDiameterIn / 2 };
}
