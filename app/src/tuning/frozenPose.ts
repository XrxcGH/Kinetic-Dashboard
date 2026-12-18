// The frozen-position watchdog and the stalled-stream stop (SOLO-TESTING-SPEC §2.5), app side.  It replaces the person
// who used to let go of the button when the localizer froze.  It reads the streamed test samples of a latched powered
// run (DriveTests.Proc columns: t, p0..pN, x, y, h, pos0..pN, gz; NaN where the robot has no value).
//   Motion     the pose moved over the window: x or y by moveIn or more, or the heading (h, or gz integrated when h is
//              NaN) by turnDeg or more.
//   Encoders   (primary; works for team-follower runs whose p is NaN) any wheel encoder moved more than movedTicks, or
//              more than movedIn inches when inPerTick is known, over the window while the pose did not move: stop.
//   Power      (Kinetic-driven runs, when the encoder columns are NaN) max |p| >= powerMin for the whole window while the
//              pose did not move: stop.  With armAfterMotion (the ramps) it arms only after the pose first moved 1 in or 5°.
//   No pose    (needsPose only) x or y NaN for the whole window while the encoder or power rule says it drives: stop.
//   Stalled    after the first rows, no new rows for staleS: stop.  Samples go robot to app and heartbeats app to robot,
//              so a one-way stall would otherwise leave the watchdog blind.
// Pure: node tests load it directly.
import { STOP_REASON_FROZEN_POSE, STOP_REASON_NO_POSE, STOP_REASON_STREAM } from './runModel.ts';

export interface FrozenPoseOptions {
  powerMin?: number;
  windowS?: number;
  moveIn?: number;
  turnDeg?: number;
  movedTicks?: number;
  movedIn?: number;
  /** Inches per encoder tick when the profile already has it (the pushes measure it). */
  inPerTick?: number | null;
  /** The robot procedure needs a pose (not IMU, DIRECTIONS, or RAMP_ANGULAR). */
  needsPose?: boolean;
  /** The ramps: the power rule arms only after the pose first moves (a high kS sits still at 0.3 and above). */
  armAfterMotion?: boolean;
  /** No pose rules at all (DIRECTIONS, hand tests, band-view mechanism runs); the stalled-stream stop still applies. */
  exempt?: boolean;
  /** Seconds without new rows before the stalled-stream stop (0 turns it off). */
  staleS?: number;
}

/** What guards the run: the encoder rule, the power rule, nothing yet known, or nothing (team follower, no encoders). */
export type FrozenPoseGuard = 'encoder' | 'power' | 'pending' | 'none' | 'exempt';

export interface FrozenPoseWatch {
  /** New rows arrived (rows: every row so far; the watch reads only the ones it has not seen).  A stop reason or null. */
  push(columns: readonly string[] | null, rows: readonly (readonly number[])[], nowS: number): string | null;
  /** The clock moved on (call a few times a second): the stalled-stream stop.  A stop reason or null. */
  tick(nowS: number): string | null;
  /** What guards this run so far. */
  guard(): FrozenPoseGuard;
}

export const FROZEN_POSE_DEFAULTS = {
  powerMin: 0.3,
  windowS: 0.75,
  moveIn: 0.5,
  turnDeg: 2,
  movedTicks: 200,
  movedIn: 3,
  staleS: 1,
  armMoveIn: 1,
  armTurnDeg: 5,
} as const;

interface Sample {
  t: number;
  x: number;
  y: number;
  h: number;
  power: number;
  pos: number[];
}

const fin = Number.isFinite;

function wrapRad(a: number): number {
  let r = a % (2 * Math.PI);
  if (r > Math.PI) r -= 2 * Math.PI;
  if (r < -Math.PI) r += 2 * Math.PI;
  return r;
}

export function createFrozenPoseWatch(o: FrozenPoseOptions = {}): FrozenPoseWatch {
  const D = FROZEN_POSE_DEFAULTS;
  const powerMin = o.powerMin ?? D.powerMin;
  const windowS = o.windowS ?? D.windowS;
  const moveIn = o.moveIn ?? D.moveIn;
  const turnRad = ((o.turnDeg ?? D.turnDeg) * Math.PI) / 180;
  const movedTicks = o.movedTicks ?? D.movedTicks;
  const movedIn = o.movedIn ?? D.movedIn;
  const inPerTick = o.inPerTick != null && fin(o.inPerTick) && o.inPerTick > 0 ? o.inPerTick : null;
  const staleS = o.staleS ?? D.staleS;
  const exempt = !!o.exempt;

  let seen = 0;
  let lastRowAt: number | null = null;
  let tripped: string | null = null;
  let cols: { t: number; x: number; y: number; h: number; gz: number; p: number[]; pos: number[] } | null = null;
  let colsKey = '';
  const hist: Sample[] = [];
  let gzHeading = 0;
  let prevGzT: number | null = null;
  let start: Sample | null = null;
  let armed = !o.armAfterMotion;
  let powerSince: number | null = null;
  let noPoseSince: number | null = null;
  let anyEncoder = false;
  let anyPower = false;
  let rowsRead = 0;

  function index(columns: readonly string[]) {
    const at = (n: string) => columns.indexOf(n);
    const many = (prefix: string) => {
      const out: number[] = [];
      for (let i = 0; ; i++) {
        const k = at(`${prefix}${i}`);
        if (k < 0) break;
        out.push(k);
      }
      return out;
    };
    cols = { t: at('t'), x: at('x'), y: at('y'), h: at('h'), gz: at('gz'), p: many('p'), pos: many('pos') };
  }

  const val = (row: readonly number[], i: number) => (i >= 0 && i < row.length && typeof row[i] === 'number' ? row[i] : NaN);

  /** The newest sample at or before t - windowS (the start of the window), or null when the history is shorter. */
  function windowStart(t: number): Sample | null {
    let best: Sample | null = null;
    for (const s of hist) {
      if (s.t <= t - windowS + 1e-9) best = s;
      else break;
    }
    return best;
  }

  function poseMoved(a: Sample, b: Sample, minIn: number, minRad: number): boolean | null {
    const posOk = fin(a.x) && fin(a.y) && fin(b.x) && fin(b.y);
    const hOk = fin(a.h) && fin(b.h);
    if (!posOk && !hOk) return null;
    if (posOk && Math.hypot(b.x - a.x, b.y - a.y) >= minIn) return true;
    if (hOk && Math.abs(wrapRad(b.h - a.h)) >= minRad) return true;
    return false;
  }

  function encodersMoved(a: Sample, b: Sample): boolean | null {
    let known = false;
    for (let i = 0; i < Math.min(a.pos.length, b.pos.length); i++) {
      if (!fin(a.pos[i]) || !fin(b.pos[i])) continue;
      known = true;
      const d = Math.abs(b.pos[i] - a.pos[i]);
      if (d > movedTicks) return true;
      if (inPerTick != null && d * inPerTick > movedIn) return true;
    }
    return known ? false : null;
  }

  function onSample(s: Sample): string | null {
    // A chunk that arrived late (asked for again) lands among rows already read: skip anything not newer than the last.
    if (hist.length && !(s.t > hist[hist.length - 1].t)) return null;
    hist.push(s);
    // keep a little more than one window
    while (hist.length > 2 && hist[1].t <= s.t - windowS - 0.5) hist.shift();
    if (!start) start = s;
    if (!armed) {
      const m = poseMoved(start, s, D.armMoveIn, (D.armTurnDeg * Math.PI) / 180);
      if (m) armed = true;
    }
    if (s.pos.some(fin)) anyEncoder = true;
    if (fin(s.power)) anyPower = true;
    // power continuously at or above powerMin
    if (fin(s.power) && s.power >= powerMin) {
      if (powerSince == null) powerSince = s.t;
    } else powerSince = null;
    const posNaN = !fin(s.x) || !fin(s.y);
    if (posNaN) {
      if (noPoseSince == null) noPoseSince = s.t;
    } else noPoseSince = null;

    const w = windowStart(s.t);
    if (!w) return null;
    const enc = encodersMoved(w, s);
    const powerDriving = powerSince != null && s.t - powerSince >= windowS - 1e-9;
    const driving = enc === true || (enc == null && powerDriving);
    if (o.needsPose && driving && noPoseSince != null && s.t - noPoseSince >= windowS - 1e-9) return STOP_REASON_NO_POSE;
    const moved = poseMoved(w, s, moveIn, turnRad);
    if (moved !== false) return null; // moved, or no pose to judge by (the no-pose rule covers that)
    if (enc === true) return STOP_REASON_FROZEN_POSE;
    if (enc == null && armed && powerDriving) return STOP_REASON_FROZEN_POSE;
    return null;
  }

  return {
    push(columns, rows, nowS) {
      if (tripped) return tripped;
      if (rows.length < seen) seen = 0; // a new stream
      if (rows.length > seen) lastRowAt = nowS;
      if (exempt || !columns) {
        seen = rows.length;
        return null;
      }
      const key = columns.join(',');
      if (key !== colsKey) {
        colsKey = key;
        index(columns);
      }
      const c = cols!;
      for (; seen < rows.length; seen++) {
        const r = rows[seen];
        rowsRead++;
        const t = c.t >= 0 && fin(val(r, c.t)) ? val(r, c.t) : nowS;
        let h = val(r, c.h);
        if (!fin(h)) {
          const gz = val(r, c.gz);
          if (fin(gz) && prevGzT != null) gzHeading += gz * Math.max(0, t - prevGzT);
          prevGzT = t;
          h = fin(gz) ? gzHeading : NaN;
        }
        let power = NaN;
        for (const i of c.p) {
          const p = val(r, i);
          if (fin(p)) power = fin(power) ? Math.max(power, Math.abs(p)) : Math.abs(p);
        }
        const s: Sample = { t, x: val(r, c.x), y: val(r, c.y), h, power, pos: c.pos.map((i) => val(r, i)) };
        const why = onSample(s);
        if (why) {
          tripped = why;
          seen = rows.length;
          return why;
        }
      }
      return null;
    },
    tick(nowS) {
      if (tripped) return tripped;
      if (staleS > 0 && lastRowAt != null && nowS - lastRowAt >= staleS) {
        tripped = STOP_REASON_STREAM;
        return tripped;
      }
      return null;
    },
    guard() {
      if (exempt) return 'exempt';
      if (rowsRead === 0) return 'pending';
      if (anyEncoder) return 'encoder';
      if (anyPower) return 'power';
      return 'none';
    },
  };
}
