// Drive Tuning Confirm model: the checklist (updated on
// the robot, written to the code, deployed), the validation paths each follower takes (the path picker), each
// validation run's metrics from its testResult values, and the before and after table.  "Before" is the last run of a
// path and follower made before the latest apply; "after" the last one made since.
//
// Followers.  The Kinetic follower (DriveFollowTests.Validate) drives Line, Strafe, Square, and Turn over the team's
// localizer and sends along-track, cross-track, and heading peak and RMS errors.  The team's own follower
// (DriveTeamFollowTests.TeamValidate, params.follower "pedro3", "pedro2", or "rr1") drives the shapes FollowerBridge.runsFor
// lists and sends, per leg, the end pose error, the peak and RMS cross-track error, the overshoot, the settle time, and
// the move time (Hold: per push, the peak offset, the overshoot back, and the settle time).  It sends no along-track or
// heading tracking error: Road Runner follows a time-based reference Kinetic cannot see, and Pedro Pathing steers to the
// closest point on the path with no timed target at all.  A metric a run does not send reads "Not measured", never 0.
//
// Works for any team and any drive library.  Pure module (node tests import it): `import type` only from @shared;
// runtime imports use .ts suffixes.
import type { ValidationRun } from '../../tuning/drive/order.ts';
import { validationRuns } from '../../tuning/drive/order.ts';
import type { DriveKind, ProfileId } from '../../tuning/drive/targetMap.ts';
import type { TestRun } from './analysisTypes.ts';
import { column, fmtValue } from './analysisHelpers.ts';
import { plural } from '../../lib/text.ts';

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
            text: `${f.liveDone} of ${plural(f.liveTotal, 'value')} ${f.liveTotal === 1 ? 'is' : 'are'} on the robot. Use Update on robot in Apply.`,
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
            text: `${f.writeDone} of ${plural(f.writeTotal, 'value')} ${f.writeTotal === 1 ? 'is' : 'are'} written. Until ${f.writeTotal === 1 ? 'it is' : 'they are'}, the robot goes back to the old values when it restarts.`,
          };
  const deployed: ConfirmItem = f.simulator
    ? { id: 'deployed', label: 'Deployed', state: 'notNeeded', text: 'Deploy: simulator, not needed. The simulator builds your code itself when it starts.' }
    : !f.deployNeeded
      ? { id: 'deployed', label: 'Deployed', state: f.deployed ? 'done' : 'notNeeded', text: f.deployed ? 'Built and deployed.' : 'Nothing waits for a build: every value is live on the robot.' }
      : f.deployed
        ? { id: 'deployed', label: 'Deployed', state: 'done', text: 'Built and deployed with the new values.' }
        : { id: 'deployed', label: 'Deployed', state: 'todo', text: 'Some values take effect only after you build and deploy (Code & Deploy).' };
  return [live, written, deployed];
}

// ------------------------------------------------------------------------------------------------ followers and paths

/** Who drives a validation run: the Kinetic follower, or the team's own (testStart params.follower). */
export type ValidationFollower = 'kinetic' | 'pedro3' | 'pedro2' | 'rr1';

/** The shapes each team follower takes (DriveTeamFollowTests.TeamValidate through FollowerBridge.runsFor). */
export const TEAM_FOLLOWER_PATHS: Record<Exclude<ValidationFollower, 'kinetic'>, ValidationRun[]> = {
  pedro3: ['Line', 'Curve', 'Interpolation', 'Hold'],
  pedro2: ['Line', 'Hold', 'Circle', 'Triangle'],
  rr1: ['Line', 'RR spline'],
};

const KINETIC_PATHS: readonly ValidationRun[] = ['Line', 'Strafe', 'Square', 'Turn'];
const ALL_PATHS: readonly ValidationRun[] = ['Line', 'Strafe', 'Square', 'Turn', 'Curve', 'Interpolation', 'Hold', 'Circle', 'Triangle', 'RR spline'];

/** Follower names as the Confirm step says them. */
export const FOLLOWER_NAMES: Record<ValidationFollower, string> = {
  kinetic: 'The Kinetic follower',
  pedro3: 'Your Pedro Pathing 3 follower',
  pedro2: 'Your Pedro Pathing 2.x follower',
  rr1: 'Your Road Runner 1.0 drive',
};

/** A follower's name inside a sentence ("your Pedro Pathing 3 follower"): only the first letter changes. */
export function followerInText(f: ValidationFollower): string {
  const n = FOLLOWER_NAMES[f];
  return n.charAt(0).toLowerCase() + n.slice(1);
}

/** The team's own follower for a profile, or null (the Kinetic follower, Measure only, and later profiles). */
export function teamFollowerOf(profile: ProfileId | null | undefined): Exclude<ValidationFollower, 'kinetic'> | null {
  return profile === 'pedro3' || profile === 'pedro2' || profile === 'rr1' ? profile : null;
}

/**
 * The followers the Confirm step offers for a profile: the team's own first (its tuned constants and gains), then the
 * Kinetic follower over the team's localizer (it checks the localizer and drive constants, not the follower's gains).
 */
export function validationFollowers(profile: ProfileId | null | undefined): ValidationFollower[] {
  const team = teamFollowerOf(profile);
  return team ? [team, 'kinetic'] : ['kinetic'];
}

/** The paths a follower drives on this drive (the Kinetic follower's Strafe and Square need a holonomic drive). */
export function validationPaths(follower: ValidationFollower, drive: DriveKind): ValidationRun[] {
  return follower === 'kinetic' ? validationRuns(drive) : [...TEAM_FOLLOWER_PATHS[follower]];
}

/**
 * The validation run's own params: the path, and the team's follower when it is not the Kinetic follower.  The page
 * keeps the path in params.run; a robot that reads the solo run descriptor (library 1.9.3 or later) gets it as
 * params.path instead, with params.run the descriptor (tuning/soloRun.ts soloStartParams, DriveFollowTests.pathName).
 */
export function validationParams(follower: ValidationFollower, path: ValidationRun): Record<string, unknown> {
  return follower === 'kinetic' ? { run: path } : { run: path, follower };
}

/** Which way a path travels in its space (the Space card's drawing). */
export function pathTravel(path: ValidationRun): 'forward' | 'left' | 'both' {
  return path === 'Line' ? 'forward' : path === 'Strafe' ? 'left' : 'both';
}

/** The follower a kept run used (its params.follower; absent: the Kinetic follower). */
export function followerOfParams(params: Record<string, unknown> | null | undefined): ValidationFollower {
  const f = params?.follower;
  return f === 'pedro3' || f === 'pedro2' || f === 'rr1' ? f : 'kinetic';
}

// ------------------------------------------------------------------------------------------------ validation runs

/** A Hold run's numbers (team follower): the pushes and how the follower brought the robot back. */
export interface HoldMetrics {
  /** The farthest the robot was pushed from the hold pose (in). */
  peakIn: number;
  /** The largest heading change while held (deg). */
  peakHeadingDeg: number;
  /** The largest overshoot back past the pose after a push (in). */
  overshootIn: number;
  /** Mean time from a push's peak until the robot stayed back on the pose (s), over the pushes that settled. */
  settleS: number;
  pushes: number;
  settled: number;
}

export interface ValidationMetrics {
  run: ValidationRun;
  /** Who drove it (absent in older records: the Kinetic follower). */
  follower?: ValidationFollower;
  peakAlongIn: number;
  rmsAlongIn: number;
  peakCrossIn: number;
  rmsCrossIn: number;
  peakHeadingDeg: number;
  rmsHeadingDeg: number;
  /** End error of each segment: along x and y (in), heading (deg). */
  segments: { xIn: number; yIn: number; headingDeg: number }[];
  /** The last segment's end position error (in) and heading error (deg, its size). */
  endPosIn?: number;
  endHeadingDeg?: number;
  /** The largest overshoot past a leg's end (in); team followers only. */
  overshootIn?: number;
  /** Settling time of the last leg (s); team followers only. */
  settleS?: number;
  /** How long the robot moved (team: the legs' move times) or the planned time (Kinetic) (s). */
  durationS?: number;
  hold?: HoldMetrics;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
}
function objOf(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function maxOf(xs: number[]): number {
  const f = xs.filter(Number.isFinite);
  return f.length ? Math.max(...f) : NaN;
}

function isPath(v: unknown): v is ValidationRun {
  return typeof v === 'string' && (ALL_PATHS as readonly string[]).includes(v);
}

/** The metrics of one VALIDATE testResult (values as the robot sends them), or null when it has none. */
export function validationMetrics(values: Record<string, unknown> | null | undefined): ValidationMetrics | null {
  if (!values) return null;
  const run = values.run;
  if (!isPath(run)) return null;
  const follower = followerOfParams(values);
  if (follower !== 'kinetic') return teamMetrics(values, run, follower);
  if (!KINETIC_PATHS.includes(run)) return null;
  const segs = Array.isArray(values.segments) ? (values.segments as unknown[]) : [];
  const segments = segs.map((s) => {
    const o = objOf(s);
    return { xIn: num(o.errorXIn), yIn: num(o.errorYIn), headingDeg: num(o.errorHeadingDeg) };
  });
  const last = segments[segments.length - 1];
  return {
    run,
    follower: 'kinetic',
    peakAlongIn: Math.abs(num(values.peakAlongIn)),
    rmsAlongIn: num(values.rmsAlongIn),
    peakCrossIn: Math.abs(num(values.peakCrossIn)),
    rmsCrossIn: num(values.rmsCrossIn),
    peakHeadingDeg: Math.abs(num(values.peakHeadingDeg)),
    rmsHeadingDeg: num(values.rmsHeadingDeg),
    segments,
    endPosIn: last ? Math.hypot(last.xIn, last.yIn) : NaN,
    endHeadingDeg: last ? Math.abs(last.headingDeg) : NaN,
    overshootIn: NaN,
    settleS: NaN,
    durationS: num(values.plannedS),
  };
}

/** A TeamValidate result (legs, and for Hold the pushes); null when no leg finished. */
function teamMetrics(values: Record<string, unknown>, run: ValidationRun, follower: Exclude<ValidationFollower, 'kinetic'>): ValidationMetrics | null {
  const legs = (Array.isArray(values.legs) ? (values.legs as unknown[]) : []).map(objOf);
  if (!legs.length) return null;
  const moves = legs.filter((l) => l.type !== 'hold');
  const segments = legs.map((l) => ({ xIn: num(l.endErrorXIn), yIn: num(l.endErrorYIn), headingDeg: num(l.endErrorHeadingDeg) }));
  const last = segments[segments.length - 1];
  let sumSq = 0;
  let n = 0;
  for (const l of moves) {
    const r = num(l.rmsCrossIn);
    if (!Number.isFinite(r)) continue;
    const k = num(l.samples) > 0 ? num(l.samples) : 1;
    sumSq += r * r * k;
    n += k;
  }
  const lastMove = moves[moves.length - 1];
  const moveTimes = legs.map((l) => num(l.moveS)).filter(Number.isFinite);
  const m: ValidationMetrics = {
    run,
    follower,
    peakAlongIn: NaN,
    rmsAlongIn: NaN,
    peakCrossIn: maxOf(moves.map((l) => Math.abs(num(l.peakCrossIn)))),
    rmsCrossIn: n > 0 ? Math.sqrt(sumSq / n) : NaN,
    peakHeadingDeg: NaN,
    rmsHeadingDeg: NaN,
    segments,
    endPosIn: last ? Math.hypot(last.xIn, last.yIn) : NaN,
    endHeadingDeg: last ? Math.abs(last.headingDeg) : NaN,
    overshootIn: maxOf(moves.map((l) => num(l.overshootIn))),
    settleS: lastMove ? num(lastMove.settleS) : NaN,
    durationS: moveTimes.length ? moveTimes.reduce((a, b) => a + b, 0) : NaN,
  };
  if (legs.some((l) => l.type === 'hold')) {
    const pushes = (Array.isArray(values.disturbances) ? (values.disturbances as unknown[]) : []).map(objOf);
    const settled = pushes.filter((d) => d.settled === true && Number.isFinite(num(d.settleS)));
    m.hold = {
      peakIn: num(values.peakOffsetIn),
      peakHeadingDeg: num(values.peakHeadingDeg),
      overshootIn: pushes.length ? maxOf(pushes.map((d) => num(d.overshootIn))) : NaN,
      settleS: settled.length ? settled.reduce((a, d) => a + num(d.settleS), 0) / settled.length : NaN,
      pushes: pushes.length,
      settled: settled.length,
    };
  }
  return m;
}

/** One validation run the page kept. */
export interface ValidationRecord {
  run: ValidationRun;
  /** ms since the epoch. */
  time: number;
  metrics: ValidationMetrics;
}

/**
 * The last run of `kind` before `applyTime` and the last one at or after it (applyTime null: every run is "after").
 * With `follower`, only that follower's runs count (a record without one is the Kinetic follower's).
 */
export function beforeAfter(
  records: readonly ValidationRecord[],
  kind: ValidationRun,
  applyTime: number | null,
  follower?: ValidationFollower,
): { before: ValidationRecord | null; after: ValidationRecord | null } {
  let before: ValidationRecord | null = null;
  let after: ValidationRecord | null = null;
  for (const r of records) {
    if (r.run !== kind) continue;
    if (follower && (r.metrics.follower ?? 'kinetic') !== follower) continue;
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
  /** Why a side reads "Not measured" (one sentence), when one does. */
  note?: string;
}

/** A metric the run did not send. */
export const NOT_MEASURED = 'Not measured';

/**
 * Why a team follower's run has no along-track error (d2-follow's spec gap): Road Runner's reference moves with time and
 * Kinetic cannot see it; Pedro Pathing has no timed target, only the closest point on the path.
 */
export const ALONG_NOT_SENT: Record<Exclude<ValidationFollower, 'kinetic'>, string> = {
  rr1: 'Road Runner follows a time-based target Kinetic cannot see, so there is no along-track error.',
  pedro3: 'Pedro Pathing steers to the closest point on the path, not a timed target, so there is no along-track error.',
  pedro2: 'Pedro Pathing steers to the closest point on the path, not a timed target, so there is no along-track error.',
};
const HEADING_NOT_SENT = "Your follower's run sends the heading only at each end.";
const KINETIC_NOT_SENT = "The Kinetic follower's run does not send this.";

type Metric = {
  label: string;
  units: string;
  get: (m: ValidationMetrics) => number;
  /** Smaller is better (else no verdict). */
  better?: 'lower';
  /** The reason for "Not measured" on a side driven by this follower. */
  why?: (f: ValidationFollower) => string | undefined;
};

const team = (f: ValidationFollower) => f !== 'kinetic';
const ALONG_WHY = (f: ValidationFollower) => (f === 'kinetic' ? undefined : ALONG_NOT_SENT[f]);
const HEADING_WHY = (f: ValidationFollower) => (team(f) ? HEADING_NOT_SENT : undefined);
const KINETIC_WHY = (f: ValidationFollower) => (team(f) ? undefined : KINETIC_NOT_SENT);
const nz = (v: number | undefined) => (typeof v === 'number' ? v : NaN);

const M = {
  rmsAlong: { label: 'Along the path, RMS', units: 'in', get: (m) => m.rmsAlongIn, better: 'lower', why: ALONG_WHY },
  peakAlong: { label: 'Along the path, peak', units: 'in', get: (m) => m.peakAlongIn, better: 'lower', why: ALONG_WHY },
  rmsCross: { label: 'Off the path, RMS', units: 'in', get: (m) => m.rmsCrossIn, better: 'lower' },
  peakCross: { label: 'Off the path, peak', units: 'in', get: (m) => m.peakCrossIn, better: 'lower' },
  rmsHeading: { label: 'Heading, RMS', units: 'deg', get: (m) => m.rmsHeadingDeg, better: 'lower', why: HEADING_WHY },
  peakHeading: { label: 'Heading, peak', units: 'deg', get: (m) => m.peakHeadingDeg, better: 'lower', why: HEADING_WHY },
  endPos: { label: 'End position error', units: 'in', get: (m) => nz(m.endPosIn), better: 'lower' },
  endHeading: { label: 'End heading error', units: 'deg', get: (m) => nz(m.endHeadingDeg), better: 'lower' },
  overshoot: { label: 'Overshoot past the end', units: 'in', get: (m) => nz(m.overshootIn), better: 'lower', why: KINETIC_WHY },
  settle: { label: 'Settling time', units: 's', get: (m) => nz(m.settleS), better: 'lower', why: KINETIC_WHY },
  duration: { label: 'Duration', units: 's', get: (m) => nz(m.durationS) },
  holdPeak: { label: 'Farthest push from the pose', units: 'in', get: (m) => nz(m.hold?.peakIn) },
  holdOvershoot: { label: 'Overshoot coming back', units: 'in', get: (m) => nz(m.hold?.overshootIn), better: 'lower' },
  holdSettle: { label: 'Time to settle after a push', units: 's', get: (m) => nz(m.hold?.settleS), better: 'lower' },
  holdHeading: { label: 'Largest heading change', units: 'deg', get: (m) => nz(m.hold?.peakHeadingDeg) },
} satisfies Record<string, Metric>;

/** The six rows every path run has (compareRows). */
const BASE_ROWS: Metric[] = [M.rmsAlong, M.peakAlong, M.rmsCross, M.peakCross, M.rmsHeading, M.peakHeading];

/** The rows of a path's table (§3.7 metrics: end pose error, cross-track, overshoot, settling time, and duration). */
export function metricRowsFor(path: ValidationRun): readonly Metric[] {
  if (path === 'Hold') return [M.holdPeak, M.holdOvershoot, M.holdSettle, M.holdHeading];
  if (path === 'Turn') return [M.rmsHeading, M.peakHeading, M.endHeading, M.duration];
  return [...BASE_ROWS, M.endPos, M.endHeading, M.overshoot, M.settle, M.duration];
}

function rowsOf(metrics: readonly Metric[], before: ValidationMetrics | null, after: ValidationMetrics | null): CompareRow[] {
  return metrics.map((m) => {
    const b = before ? m.get(before) : NaN;
    const a = after ? m.get(after) : NaN;
    const t = (run: ValidationMetrics | null, v: number) => (!run ? '—' : Number.isFinite(v) ? fmtValue(Math.abs(v) < 5e-4 ? 0 : v, 3) : NOT_MEASURED);
    let verdict = '';
    if (m.better && Number.isFinite(a) && Number.isFinite(b)) {
      const d = a - b;
      verdict = Math.abs(d) <= Math.max(0.1, 0.1 * Math.abs(b)) ? 'About the same' : d < 0 ? 'Better' : 'Worse';
    }
    const why = [before && !Number.isFinite(b) ? before : null, after && !Number.isFinite(a) ? after : null]
      .map((r) => (r && m.why ? m.why(r.follower ?? 'kinetic') : undefined))
      .find(Boolean);
    const row: CompareRow = { label: m.label, units: m.units, before: t(before, b), after: t(after, a), verdict };
    if (why) row.note = why;
    return row;
  });
}

/** The before and after table rows (smaller errors are better; within 10% or 0.1 is about the same). */
export function compareRows(before: ValidationMetrics | null, after: ValidationMetrics | null): CompareRow[] {
  return rowsOf(BASE_ROWS, before, after);
}

/**
 * The Confirm step's table for a path: its rows (metricRowsFor) for the before and after runs.  A side with no run
 * reads "—"; a run that did not send a metric reads "Not measured" with the reason in `note`, never 0.
 */
export function compareTable(before: ValidationMetrics | null, after: ValidationMetrics | null, path: ValidationRun): CompareRow[] {
  return rowsOf(metricRowsFor(path), before, after);
}

/** A one-line summary of a run ("Off the path 0.4 in RMS, heading 1.2° RMS"). */
export function metricsSummary(m: ValidationMetrics): string {
  const f = (v: number) => fmtValue(Math.abs(v) < 5e-4 ? 0 : v, 3);
  if ((m.follower ?? 'kinetic') !== 'kinetic') {
    if (m.hold) {
      const h = m.hold;
      if (!h.pushes) return 'Held the pose; no push was measured (push the robot at least 1 in and let go).';
      return `${h.pushes === 1 ? 'One push' : `${h.pushes} pushes`}, up to ${f(h.peakIn)} in from the pose; ${h.settled ? `back on it in ${f(h.settleS)} s on average` : 'it did not settle'}.`;
    }
    const endPos = nz(m.endPosIn);
    return `Off the path ${f(m.rmsCrossIn)} in RMS (peak ${f(m.peakCrossIn)} in), ended ${Number.isFinite(endPos) ? `${f(endPos)} in` : 'an unknown distance'} from the end. Along the path: not measured.`;
  }
  if (m.run === 'Turn') return `Heading ${f(m.rmsHeadingDeg)}° RMS (peak ${f(m.peakHeadingDeg)}°).`;
  return `Along the path ${f(m.rmsAlongIn)} in RMS, off the path ${f(m.rmsCrossIn)} in RMS, heading ${f(m.rmsHeadingDeg)}° RMS.`;
}

/** The overlay's trace of a run: which column (or two, as a distance) and its words. */
export function overlaySeries(path: ValidationRun, follower: ValidationFollower): { cols: string[]; label: string; axis: string } {
  if (follower === 'kinetic') return path === 'Turn' ? { cols: ['eh'], label: 'heading error (rad)', axis: 'Heading error' } : { cols: ['ec'], label: 'off-path error (in)', axis: 'Error (in)' };
  if (path === 'Hold') return { cols: ['ex', 'ey'], label: 'distance from the pose (in)', axis: 'Distance (in)' };
  return { cols: ['cross'], label: 'off-path error (in)', axis: 'Error (in)' };
}

/** The overlay trace of a kept run (time and value), or null when its samples lack the columns. */
export function overlayTrace(run: Pick<TestRun, 'columns' | 'rows'>, path: ValidationRun, follower: ValidationFollower): { t: number[]; y: number[] } | null {
  const spec = overlaySeries(path, follower);
  const t = column(run, 't');
  const cols = spec.cols.map((c) => column(run, c));
  if (!t || cols.some((c) => !c)) return null;
  const [a, b] = cols as number[][];
  return { t, y: b ? a.map((v, i) => Math.hypot(v, b[i])) : a };
}

/** A kept run, as much of it as the Confirm step reads. */
export interface KeptValidationRun {
  test: string;
  variant: string;
  time: number;
  params: Record<string, unknown>;
  run: { ok: boolean; message?: string | null };
}

/**
 * The robot's one sentence when the latest run of this path and follower did not finish (a shape the follower refuses,
 * a missing member, or a follower that was not rebuilt), else null.
 */
export function lastRunProblem(runs: readonly KeptValidationRun[], path: ValidationRun, follower: ValidationFollower): string | null {
  let latest: KeptValidationRun | null = null;
  for (const r of runs) {
    if (r.test !== 'VALIDATE' || r.variant !== path || followerOfParams(r.params) !== follower) continue;
    if (!latest || r.time >= latest.time) latest = r;
  }
  if (!latest || latest.run.ok) return null;
  const msg = (latest.run.message ?? '').trim();
  return msg || 'The run did not finish.';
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
