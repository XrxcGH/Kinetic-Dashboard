// Dev-only layout hook for the UI audit (item 7 plan S11d; scripts/ui-audit/audit.mjs visitDriveTuning).  Loaded only in
// dev builds (DriveTuningPage.tsx imports it behind import.meta.env.DEV) and only registered while the audit runs
// (globalThis.__kineticAudit).  window.__kineticDriveTuningSeed(step) fills the page's session with one made-up
// session on the Kinetic follower profile: a forward ramp run (synthetic samples from a simple drivetrain model, analyzed
// by analyze.ts like a real run), its values accepted and applied live, and a Line validation run before and after the
// apply.  Then it opens `step`.  Confirm (item 10 S46) gets a Pedro Pathing 3 session instead, so the path picker shows
// the team's own follower: a top-speed run accepted and applied, a Kinetic-follower Line run before and after, and a
// team-follower Curve run before and after (TeamValidate-shaped results, so the along-track and heading rows read "Not
// measured"); the Curve is the latest run, so Confirm opens on it.  The audit uses it to lay out the result card,
// Apply, and Confirm in every window size and theme without moving a robot; the real flow is walked on the simulator.
// Nothing is sent to a robot and nothing is written; generic names only.
import type { DriveTestKind } from '@shared/protocol';
import { analyzeRun, type TestRun } from './analyze';
import { validationMetrics } from './confirmModel';
import type { DriveStepId } from './pageState';
import { drivePage, useDrivePage } from './pageStore';
import { blankSetup } from './setupModel';

const RAMP_COLUMNS = ['t', 'phase', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'x', 'y', 'h', 'vx', 'vy', 'w'];

/** A forward ramp: power rises 0.1 per second, the robot follows kS = 1 V and kV = 0.19 V per in/s with some lag. */
function rampRun(): TestRun {
  const rows: number[][] = [];
  const V = 12.9;
  let v = 0;
  let x = 0;
  for (let i = 0; i <= 275; i++) {
    const t = i * 0.02;
    const p = Math.min(0.9, 0.1 * t);
    const target = Math.max(0, (p * V - 1.0) / 0.19);
    v += (target - v) * 0.25;
    x += v * 0.02;
    rows.push([t, 1, p, p, p, p, V - 0.01 * t, x, 0, 0, v, 0, 0]);
    if (x > 72) break;
  }
  return { test: 'RAMP_FORWARD', ok: true, message: null, values: { test: 'RAMP_FORWARD', endReason: 'distance', distanceIn: x }, columns: RAMP_COLUMNS, rows };
}

/** A Line validation run: along, cross, and heading errors that shrink with better gains (`scale`). */
function lineRun(scale: number): TestRun {
  const rows: number[][] = [];
  for (let i = 0; i <= 200; i++) {
    const t = i * 0.02;
    rows.push([t, scale * Math.sin(t * 2) * 1.2, scale * Math.sin(t * 3) * 0.5, scale * Math.cos(t * 2.5) * 1.5]);
  }
  const values = {
    run: 'Line',
    segments: [
      { errorXIn: 0.4 * scale, errorYIn: -0.2 * scale, errorHeadingDeg: 0.8 * scale },
      { errorXIn: -0.3 * scale, errorYIn: 0.1 * scale, errorHeadingDeg: -0.5 * scale },
    ],
    peakAlongIn: 1.2 * scale,
    rmsAlongIn: 0.85 * scale,
    peakCrossIn: 0.5 * scale,
    rmsCrossIn: 0.35 * scale,
    peakHeadingDeg: 1.5 * scale,
    rmsHeadingDeg: 1.06 * scale,
  };
  return { test: 'VALIDATE', ok: true, message: null, values, columns: ['t', 'ea', 'ec', 'eh'], rows };
}

/** A team-follower Curve run (DriveFollowTests.TeamValidate's result shape): smaller errors with better values (`scale`). */
function teamCurveRun(scale: number): TestRun {
  const rows: number[][] = [];
  for (let i = 0; i <= 200; i++) {
    const t = i * 0.02;
    const leg = t < 2 ? 0 : 1;
    rows.push([t, 0, leg, scale * Math.cos(t * 1.6) * 0.9, scale * Math.sin(t * 2.2) * 0.6, scale * Math.sin(t * 1.3) * 2.0, scale * Math.sin(t * 2.6) * 0.7]);
  }
  const leg = (k: number, sign: number) => ({
    leg: k,
    type: 'curve',
    endErrorXIn: 0.35 * scale * sign,
    endErrorYIn: -0.25 * scale,
    endErrorHeadingDeg: 1.4 * scale * sign,
    moveS: 1.9 + 0.1 * k,
    peakCrossIn: 0.9 * scale,
    rmsCrossIn: 0.42 * scale,
    overshootIn: 0.3 * scale,
    settleS: 2.1 + 0.4 * scale,
    samples: 100,
  });
  const values = {
    run: 'Curve',
    sizeIn: 48,
    legs: [leg(0, 1), leg(1, -1)],
    plannedEnd: { xIn: 0, yIn: 0, headingDeg: 0 },
    follower: 'pedro3',
    followerClass: 'Follower',
  };
  return { test: 'VALIDATE', ok: true, message: null, values, columns: ['t', 'phase', 'leg', 'ex', 'ey', 'eh', 'cross'], rows };
}

/** The setup every made-up session uses (generic names). */
function seedSetup() {
  const setup = blankSetup('mecanum', 'pinpoint', false);
  setup.motors = {
    fl: { name: 'frontLeft', direction: 'REVERSE' },
    fr: { name: 'frontRight', direction: 'FORWARD' },
    bl: { name: 'backLeft', direction: 'REVERSE' },
    br: { name: 'backRight', direction: 'FORWARD' },
  };
  setup.locNames = { device: 'pinpoint' };
  setup.imu.name = 'imu';
  return setup;
}

/** Confirm with the path picker: a Pedro Pathing 3 session, its top speeds applied, and Line and Curve runs before and after. */
function seedConfirm(): string {
  drivePage.reset();
  drivePage.chooseProfile('pedro3', false);
  drivePage.update({ setup: seedSetup(), safetyChecked: true, setupDone: true }, false);
  const vmax: TestRun = {
    test: 'VMAX',
    ok: true,
    message: null,
    values: { test: 'VMAX', forward: { maxVelocity: 61.5, samples: 40, batteryV: 12.8 }, left: { maxVelocity: 47.2, samples: 52, batteryV: 12.7 }, distanceIn: 48 },
    columns: null,
    rows: [],
  };
  const a = analyzeRun(vmax, { profile: 'pedro3', drive: 'mecanum', localizer: 'pinpoint' });
  if (!a.ok) return `The made-up top-speed run did not analyze: ${a.reason ?? 'no reason'}`;
  drivePage.addRun({ test: 'VMAX', variant: 'both', run: vmax, params: {}, stopReason: null });
  drivePage.accept(a, 'both', [], false);

  const now = Date.now();
  const runs: { run: TestRun; params: Record<string, unknown>; time: number }[] = [
    { run: lineRun(1), params: { run: 'Line' }, time: now - 80_000 },
    { run: teamCurveRun(1), params: { run: 'Curve', follower: 'pedro3' }, time: now - 60_000 },
    { run: lineRun(0.5), params: { run: 'Line' }, time: now - 10_000 },
    { run: teamCurveRun(0.45), params: { run: 'Curve', follower: 'pedro3' }, time: now },
  ];
  const ids = new Map<number, number>();
  for (const r of runs) {
    const rec = drivePage.addRun({ test: 'VALIDATE', variant: r.params.run as string, run: r.run, params: r.params, stopReason: null });
    ids.set(rec.id, r.time);
    const m = validationMetrics(r.run.values);
    if (!m) return `A made-up ${String(r.params.run)} run gave no metrics`;
    drivePage.addValidation({ run: m.run, time: r.time, metrics: m });
  }
  for (const v of a.values) drivePage.logTarget(`ForesightConfig.${v.key}`, { liveBefore: 0, liveApplied: v.value, readBack: v.value, liveTime: now - 40_000 });
  drivePage.update({ applied: true, applyTime: now - 40_000 }, false);
  useDrivePage.setState((s) => ({ runs: s.runs.map((r) => (ids.has(r.id) ? { ...r, time: ids.get(r.id)! } : r)) }));
  const reason = drivePage.goTo('confirm', false);
  if (reason) useDrivePage.setState({ step: 'confirm' });
  return 'ok';
}

function seed(step: DriveStepId): string {
  if (step === 'confirm') return seedConfirm();
  drivePage.reset();
  const setup = seedSetup();
  drivePage.chooseProfile('kinetic', false);
  drivePage.update({ setup, safetyChecked: true, setupDone: true }, false);

  const test: DriveTestKind = 'RAMP_FORWARD';
  const run = rampRun();
  const rec = drivePage.addRun({ test, variant: 'default', run, params: {}, stopReason: null });
  const a = analyzeRun(run, { profile: 'kinetic', drive: 'mecanum', localizer: 'pinpoint' });
  useDrivePage.setState({ selectedTest: test });
  if (!a.ok) return `The made-up ramp did not analyze: ${a.reason ?? 'no reason'}`;
  drivePage.accept(a, 'default', [], false);

  const now = Date.now();
  const before = lineRun(1);
  const after = lineRun(0.45);
  const mb = validationMetrics(before.values);
  const ma = validationMetrics(after.values);
  drivePage.addRun({ test: 'VALIDATE', variant: 'Line', run: before, params: { run: 'Line' }, stopReason: null });
  if (mb) drivePage.addValidation({ run: 'Line', time: now - 60_000, metrics: mb });
  for (const v of a.values) {
    const id = v.key === 'kS' ? 'controller.feedforward.kStatic' : `controller.feedforward.${v.key}`;
    drivePage.logTarget(id, { liveBefore: 0, liveApplied: v.value, readBack: v.value, liveTime: now - 30_000 });
  }
  drivePage.update({ applied: true, applyTime: now - 30_000 }, false);
  drivePage.addRun({ test: 'VALIDATE', variant: 'Line', run: after, params: { run: 'Line' }, stopReason: null });
  if (ma) drivePage.addValidation({ run: 'Line', time: now, metrics: ma });
  // The run records carry their own time; keep "before" before the apply.
  useDrivePage.setState((s) => ({
    runs: s.runs.map((r) => (r.id === rec.id ? { ...r, time: now - 90_000 } : r.test === 'VALIDATE' && r.run === before ? { ...r, time: now - 60_000 } : r)),
  }));
  const reason = drivePage.goTo(step, false);
  if (reason) useDrivePage.setState({ step });
  return 'ok';
}

// --- d2-refine (item 10 S47; audit.mjs visitDriveResults) ---
// window.__kineticDriveResultsSeed(state) lays out the FEEDBACK and Pedro Pathing 2.x result cards and the gain history
// on Run tests, from made-up runs (nothing is sent to a robot): "rr1-feedback", Road Runner 1.0's FEEDBACK through the
// team's drive (TeamFeedback-shaped results, along-track "Not measured") with three trials and the refine's proposal;
// "kinetic-feedback", the Kinetic follower's FEEDBACK with three trials whose overshoot and settling come from the
// samples, before the refine starts; "pedro2-loop", a Pedro Pathing 2.x PIDF_LOOP drive-loop result (read-only until H3).

/** A TeamFeedback run: smaller overshoot and quicker settling with better gains (`q`, 1 = the first trial). */
function rrFeedbackRun(gains: Record<string, number>, q: number): TestRun {
  const rows: number[][] = [];
  for (let i = 0; i <= 240; i++) {
    const t = i * 0.02;
    const leg = t < 2.4 ? 0 : 1;
    rows.push([t, 0, leg, q * 0.6 * Math.cos(t * 1.7), q * 0.3 * Math.sin(t * 2.3), q * 1.4 * Math.sin(t * 1.2), q * 0.4 * Math.sin(t * 2.9)]);
  }
  const pass = (k: number, direction: 'out' | 'back') => ({
    leg: k,
    direction,
    endErrorXIn: (direction === 'out' ? 0.3 : -0.3) * q,
    endErrorYIn: -0.1 * q,
    endErrorHeadingDeg: 0.6 * q,
    moveS: 2.2,
    peakCrossIn: 0.9 * q,
    rmsCrossIn: 0.38 * q,
    peakHeadingDeg: 2.4 * q,
    rmsHeadingDeg: 1.1 * q,
    overshootIn: 0.8 * q,
    settleS: q > 0.9 && direction === 'back' ? null : 0.9 + 0.7 * q,
    samples: 110,
  });
  const values = { follower: 'rr1', followerClass: 'MecanumDrive', drive: 'mecanum', gains, gainsBefore: gains, passes: [pass(0, 'out'), pass(1, 'back')], poseReset: true };
  return { test: 'FEEDBACK', ok: true, message: null, values, columns: ['t', 'phase', 'leg', 'ex', 'ey', 'eh', 'cross'], rows };
}

/** A Kinetic follower FEEDBACK run: out 64 in and back; each pass passes its end by `over` in and settles. */
function kineticFeedbackRun(over: number): TestRun {
  const rows: number[][] = [];
  const D = 64;
  const dur = 2.2;
  const hold = 0.6;
  let t = 0;
  const passes: Record<string, number>[] = [];
  for (let k = 0; k < 2; k++) {
    const from = k === 0 ? 0 : D;
    const to = k === 0 ? D : 0;
    for (let j = 0; j <= (dur + hold) / 0.02; j++) {
      const tp = j * 0.02;
      const u = Math.min(1, tp / dur);
      const ref = from + (to - from) * (u * u * (3 - 2 * u));
      const bump = tp > dur ? over * Math.exp(-(tp - dur) * 5) * Math.sign(to - from) : 0;
      const meas = from + (to - from) * u + bump;
      rows.push([t, 0, 0, ref, 0, 0, ref - meas, 0.3 * over * Math.sin(tp * 3), 0.8 * over * Math.sin(tp * 2)]);
      t += 0.02;
    }
    passes.push({ pass: k, peakAlongIn: 3.4 + over, rmsAlongIn: 1.6 + over / 2, peakCrossIn: 0.3 * over, rmsCrossIn: 0.2 * over, peakHeadingDeg: 0.8 * over, rmsHeadingDeg: 0.55 * over, samples: 140 });
  }
  return { test: 'FEEDBACK', ok: true, message: null, values: { test: 'FEEDBACK', passes, profileS: dur }, columns: ['t', 'phase', 'seg', 'rx', 'ry', 'rh', 'ea', 'ec', 'eh'], rows };
}

/** A Pedro Pathing 2.x drive-loop PIDF_LOOP run (DriveLoopTests' result shape). */
function pidfDriveRun(): TestRun {
  const pass = (k: number, direction: 'out' | 'back') => ({ pass: k, direction, endOffsetIn: 0.4, overshootIn: 0.7, peakCrossIn: 0.5, peakHeadingDeg: 1.8, moveS: 1.9 });
  return { test: 'PIDF_LOOP', ok: true, message: null, values: { test: 'PIDF_LOOP', loop: 'drive', passes: [pass(0, 'out'), pass(1, 'back')] }, columns: null, rows: [] };
}

type ResultsSeedState = 'rr1-feedback' | 'kinetic-feedback' | 'pedro2-loop';

function seedResults(state: ResultsSeedState): string {
  drivePage.reset();
  const now = Date.now();
  const setup = seedSetup();
  const runs: { run: TestRun; params: Record<string, unknown>; typed?: Record<string, number> }[] = [];
  let test: DriveTestKind = 'FEEDBACK';
  if (state === 'rr1-feedback') {
    drivePage.chooseProfile('rr1', false);
    const base = { axialGain: 2, lateralGain: 2, headingGain: 3, axialVelGain: 0, lateralVelGain: 0, headingVelGain: 0 };
    const sets = [base, { ...base, axialGain: 3 }, { ...base, axialGain: 4 }];
    sets.forEach((g, i) => runs.push({ run: rrFeedbackRun(g, 1 - i * 0.22), params: { follower: 'rr1', gains: g }, typed: g }));
  } else if (state === 'kinetic-feedback') {
    drivePage.chooseProfile('kinetic', false);
    const base = { 'translation.kP': 3, 'translation.kI': 0, 'translation.kD': 0, 'rotation.kP': 3, 'rotation.kI': 0, 'rotation.kD': 0 };
    const sets = [base, { ...base, 'translation.kP': 4 }, { ...base, 'translation.kP': 4, 'translation.kD': 0.1 }];
    sets.forEach((g, i) => runs.push({ run: kineticFeedbackRun(2.4 - i * 0.7), params: {}, typed: g }));
  } else if (state === 'pedro2-loop') {
    drivePage.chooseProfile('pedro2', false);
    setup.pedro2Mode = 'pidf';
    test = 'PIDF_LOOP';
    runs.push({ run: pidfDriveRun(), params: { loop: 'drive' } });
  } else return `Unknown state ${String(state)}`;
  drivePage.update({ setup, safetyChecked: true, setupDone: true }, false);
  const ids: number[] = [];
  for (const r of runs) {
    const rec = drivePage.addRun({ test, variant: test === 'PIDF_LOOP' ? 'drive' : 'default', run: r.run, params: r.params, stopReason: null, inputs: r.typed ? { typedGains: r.typed } : undefined });
    ids.push(rec.id);
  }
  // Oldest first, a minute apart.
  useDrivePage.setState((s) => ({ runs: s.runs.map((r) => (ids.includes(r.id) ? { ...r, time: now - (ids.length - 1 - ids.indexOf(r.id)) * 60_000 } : r)), selectedTest: test }));
  if (state === 'rr1-feedback') drivePage.startRefine(ids[ids.length - 1]);
  const reason = drivePage.goTo('run', false);
  if (reason) useDrivePage.setState({ step: 'run' });
  return 'ok';
}
// --- end d2-refine ---

const G = globalThis as typeof globalThis & {
  __kineticAudit?: unknown;
  __kineticDriveTuningSeed?: (step: DriveStepId) => string;
  __kineticDriveResultsSeed?: (state: ResultsSeedState) => string;
};
if (G.__kineticAudit) G.__kineticDriveTuningSeed = seed;
if (G.__kineticAudit) G.__kineticDriveResultsSeed = seedResults;
