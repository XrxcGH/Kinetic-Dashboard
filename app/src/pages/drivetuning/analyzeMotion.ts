// Drive Tuning analysis of top speed, coasting, and braking: VMAX, DECEL, HEADING_BRAKE, and BRAKE.
import { holonomicDrive } from '../../tuning/drive/targetMap.ts';
import { brakingCurve, maxVelocity, naturalDeceleration, trialStats } from '../../tuning/drive/estimators.ts';
import { plural } from '../../lib/text.ts';
import type { AnalyzeContext, CatalogCheck, MeasuredValue, ScatterSpec, TestAnalysis, TestRun } from './analysisTypes.ts';
import {
  analysis,
  brakeTrials,
  column,
  finite,
  fmtPct,
  fmtValue,
  KINETIC_SUGGEST,
  num,
  obj,
  objs,
  PEDRO,
  refused,
  runFailed,
} from './analysisHelpers.ts';

export function analyzeVmax(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const fwd = obj(run.values.forward);
  const left = obj(run.values.left);
  const vf = Math.abs(num(fwd.maxVelocity));
  const vl = Math.abs(num(left.maxVelocity));
  if (!(vf > 0) && !(vl > 0)) return refused('VMAX', 'No top speed was measured. Give the robot a longer lane and run it again.');
  const values: MeasuredValue[] = [];
  const notes: string[] = [];
  const warnings: string[] = [];
  const canon: Record<string, number> = {};
  // Kinetic check: the plateau over the forward run's samples.
  const t = column(run, 't');
  const vx = column(run, 'vx');
  const x = column(run, 'x');
  const trial = column(run, 'trial');
  const phase = column(run, 'phase');
  if (t && vx && x && trial && phase) {
    const idx = run.rows.map((_, i) => i).filter((i) => trial[i] === 0 && phase[i] === 0);
    if (idx.length >= 10) {
      const x0 = x[idx[0]];
      const r = maxVelocity({ t: idx.map((i) => t[i]), v: idx.map((i) => vx[i]), pos: idx.map((i) => x[i] - x0), distance: num(run.values.distanceIn) || 48 });
      if (r.ok) notes.push(r.plateau ? `Kinetic check: the forward speed reached a plateau (${fmtValue(r.value, 4)} in/s).` : 'Kinetic check: no plateau within the lane; the robot was still speeding up.');
      warnings.push(...r.warnings);
    }
  }
  if (vf > 0) {
    canon.vmaxForward = vf;
    notes.push(`Forward: ${fmtValue(vf, 4)} in/s over ${fmtValue(num(fwd.samples), 3)} samples at ${fmtValue(num(fwd.batteryV), 3)} V.`);
  }
  if (vl > 0) {
    canon.vmaxStrafe = vl;
    notes.push(`Strafe: ${fmtValue(vl, 4)} in/s at ${fmtValue(num(left.batteryV), 3)} V.`);
  }
  if (ctx.profile === 'pedro3') {
    if (vf > 0) values.push({ key: 'maxAchievableForwardVelocity', label: 'Max forward velocity', value: vf, units: 'in/s', estimator: PEDRO });
    if (vl > 0) values.push({ key: 'maxAchievableStrafeVelocity', label: 'Max strafe velocity', value: vl, units: 'in/s', estimator: PEDRO });
  } else if (ctx.profile === 'pedro2') {
    // Pedro Pathing 2.x MecanumConstants .xVelocity(v) and .yVelocity(v): the same last-10 estimator.
    if (vf > 0) values.push({ key: 'xVelocity', label: 'Forward top speed', value: vf, units: 'in/s', estimator: PEDRO });
    if (vl > 0) values.push({ key: 'yVelocity', label: 'Strafe top speed', value: vl, units: 'in/s', estimator: PEDRO });
    if (vf > 0 && !(vl > 0) && holonomicDrive(ctx.drive)) notes.push('Run it again forward, then left, for the strafe top speed.');
  } else if (ctx.profile === 'rr1') {
    if (vf > 0) values.push({ key: 'maxWheelVel', label: 'Max wheel velocity', value: Number((vf * 0.85).toFixed(1)), units: 'in/s', estimator: KINETIC_SUGGEST, suggestion: true, inches: `85% of ${fmtValue(vf, 4)} in/s` });
  } else if (vf > 0) {
    values.push({ key: 'maxWheelSpeedIn', label: 'Max wheel speed', value: Number(vf.toFixed(1)), units: 'in/s', estimator: KINETIC_SUGGEST, suggestion: true });
  }
  // The catalog cross-check: the measured top speed beside the drive motor's free wheel speed.  Information
  // only: a loaded robot is slower than free speed, and the 5% threshold is for ticks.
  const ref = ctx.catalog;
  const free = ref?.freeSpeedInPerS;
  const checks: CatalogCheck[] = ref && ref.motorId && vf > 0 && typeof free === 'number' && free > 0
    ? [{ label: 'Forward top speed', measured: vf, catalog: free, units: 'in/s', basis: ref.motorId, diff: (vf - free) / free, flag: false }]
    : [];
  return analysis('VMAX', { values, produces: ['vmax'], notes, warnings, checks, canon });
}

export function analyzeDecel(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const trials = objs(run.values.trials);
  const per = trials
    .map((tr) => {
      const v0 = Math.abs(num(tr.cutoffSpeed));
      const s = num(tr.coastS);
      return v0 > 1 && s > 0 ? (v0 - 1) / s : NaN;
    })
    .filter(finite);
  if (!per.length) return refused('DECEL', 'No coast was measured. Give the robot about one tile of room and run it again.');
  const st = trialStats(per);
  const dir = (ctx.params?.direction ?? run.values.direction) === 'left' ? 'left' : 'forward';
  if (ctx.profile === 'pedro2') return analyzeDecelPedro2(run, ctx, trials, dir, st.mean);
  const values: MeasuredValue[] = [];
  const key = dir === 'left' ? 'naturalStrafeDeceleration' : 'naturalForwardDeceleration';
  const label = dir === 'left' ? 'Strafe coast deceleration' : 'Forward coast deceleration';
  if (ctx.profile === 'pedro3') values.push({ key, label, value: st.mean, units: 'in/s²', estimator: PEDRO, spread: st.n > 1 ? st.spread : undefined, n: st.n });
  const notes = [`${label}: ${fmtValue(st.mean, 4)} in/s² over ${plural(st.n, 'trial')}${st.n > 1 ? ` (spread ${fmtPct(st.spread)})` : ''}.`];
  if (dir === 'forward' && ctx.profile === 'pedro3' && !ctx.doneVariants?.includes('left')) notes.push('Run it again with the direction set to left for the strafe value.');
  return analysis('DECEL', { values, produces: ['decel'], notes, canon: { [dir === 'left' ? 'decelStrafe' : 'decelForward']: st.mean } });
}

/**
 * Pedro Pathing 2.x zero-power accelerations: the mean finite-difference acceleration of each
 * trial's coast along its travel, signed (estimators.ts DecelMode 'pedro2', so negative), averaged over the trials.
 * Each trial's coast is read from the samples (phase 1, robot-frame vx forward or vy left, times the trial's sign);
 * without samples, the speed lost over the coast time ((cutoff − 1 in/s) / coast time) stands in, negated.
 */
function analyzeDecelPedro2(run: TestRun, ctx: AnalyzeContext, trials: Record<string, unknown>[], dir: 'forward' | 'left', fallbackMagnitude: number): TestAnalysis {
  const t = column(run, 't');
  const phase = column(run, 'phase');
  const trialCol = column(run, 'trial');
  const vel = column(run, dir === 'left' ? 'vy' : 'vx');
  const per: number[] = [];
  const lineR2: number[] = [];
  let fromSamples = 0;
  for (const [k, tr] of trials.entries()) {
    const index = finite(num(tr.trial)) ? num(tr.trial) : k;
    const sgn = Math.sign(num(tr.cutoffSpeed)) || Math.sign(num(tr.sign)) || 1;
    let value = NaN;
    if (t && phase && trialCol && vel) {
      const rows = run.rows.map((_, i) => i).filter((i) => trialCol[i] === index && phase[i] === 1);
      if (rows.length >= 3) {
        const r = naturalDeceleration({ t: rows.map((i) => t[i]), v: rows.map((i) => vel[i] * sgn), mode: 'pedro2' });
        if (r.ok) {
          value = r.value;
          if (finite(r.lineR2)) lineR2.push(r.lineR2);
          fromSamples++;
        }
      }
    }
    if (!finite(value)) {
      const v0 = Math.abs(num(tr.cutoffSpeed));
      const sec = num(tr.coastS);
      if (v0 > 1 && sec > 0) value = -(v0 - 1) / sec;
    }
    if (finite(value)) per.push(value);
  }
  if (!per.length && finite(fallbackMagnitude)) per.push(-Math.abs(fallbackMagnitude));
  const st = trialStats(per);
  const key = dir === 'left' ? 'lateralZeroPowerAcceleration' : 'forwardZeroPowerAcceleration';
  const label = dir === 'left' ? 'Lateral zero-power acceleration' : 'Forward zero-power acceleration';
  const values: MeasuredValue[] = [
    { key, label, value: st.mean, units: 'in/s²', estimator: PEDRO, spread: st.n > 1 ? Math.abs(st.spread) : undefined, n: st.n, r2: lineR2.length ? Math.min(...lineR2) : undefined },
  ];
  const notes = [
    `${label}: ${fmtValue(st.mean, 4)} in/s² over ${plural(st.n, 'trial')}${st.n > 1 ? ` (spread ${fmtPct(Math.abs(st.spread))})` : ''}. Negative: Pedro Pathing 2.x keeps the slowdown as a signed acceleration.`,
  ];
  if (fromSamples < st.n) notes.push('Some trials had no coast samples, so their value comes from the speed lost over the coast time.');
  if (dir === 'forward' && holonomicDrive(ctx.drive) && !ctx.doneVariants?.includes('left')) notes.push('Run it again with the direction set to left for the lateral value.');
  return analysis('DECEL', { values, produces: ['decel'], notes, canon: { [dir === 'left' ? 'decelStrafe' : 'decelForward']: Math.abs(st.mean) } });
}

export function analyzeHeadingBrake(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const trials = brakeTrials(run, 'omega', 'angle');
  if (trials.length < 3) return refused('HEADING_BRAKE', 'Fewer than three trials finished. Run it again with room to spin in place.');
  const fit = brakingCurve(trials, exclude);
  const scatter: ScatterSpec = { x: trials.map((t) => t.speed), y: trials.map((t) => t.distance), xLabel: 'Turn rate (rad/s)', yLabel: 'Angle while braking (rad)', model: 'origin' };
  if (!fit.ok) return refused('HEADING_BRAKE', fit.reason ?? 'The braking fit failed.', { scatter });
  const values: MeasuredValue[] = [];
  if (ctx.profile === 'pedro3') {
    values.push({ key: 'headingBrakeCoefficients.a', label: 'Heading brake a', value: fit.linear, units: 'rad per rad/s', estimator: PEDRO, r2: fit.r2, n: fit.n });
    values.push({ key: 'headingBrakeCoefficients.b', label: 'Heading brake b', value: fit.quadratic, units: 'rad per (rad/s)²', estimator: PEDRO, r2: fit.r2, n: fit.n });
  }
  return analysis('HEADING_BRAKE', {
    values,
    produces: ['headingBrake'],
    notes: [`angle = ${fmtValue(fit.linear, 4)}·ω + ${fmtValue(fit.quadratic, 4)}·ω² (R² ${fmtValue(fit.r2, 4)}, ${fit.n} trials).`],
    canon: { headingBrakeA: fit.linear, headingBrakeB: fit.quadratic },
  });
}

/** BRAKE's guidance where it fails (found on the simulator's defaults). */
export const BRAKE_ROOM_HINT =
  'A robot that coasts more than 24 in from a full-power strafe passes the overrun limit on the default settings, and the test stops with a fault. Give it a longer lane (raise the distance) or lower the first power, then run it again.';

export function analyzeBrake(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const trials = brakeTrials(run, 'speed', 'brakeIn');
  const dir = (ctx.params?.direction ?? run.values.direction) === 'left' ? 'left' : 'forward';
  if (trials.length < 3) {
    const why = runFailed(run);
    return refused('BRAKE', `Fewer than three trials finished${why ? ` (${why.replace(/\.$/, '')})` : ''}. ${BRAKE_ROOM_HINT}`);
  }
  const fit = brakingCurve(trials, exclude);
  const scatter: ScatterSpec = { x: trials.map((t) => t.speed), y: trials.map((t) => t.distance), xLabel: 'Speed (in/s)', yLabel: 'Braking distance (in)', model: 'origin' };
  if (!fit.ok) return refused('BRAKE', fit.reason ?? 'The braking fit failed.', { scatter });
  const values: MeasuredValue[] = [];
  const suffix = dir === 'left' ? 'strafe' : 'forward';
  if (ctx.profile === 'pedro3') {
    values.push({ key: `linearBrakeCoefficients.${suffix}`, label: `Linear brake, ${suffix}`, value: fit.linear, units: 'in per in/s', estimator: PEDRO, r2: fit.r2, n: fit.n });
    values.push({ key: `quadraticBrakeCoefficients.${suffix}`, label: `Quadratic brake, ${suffix}`, value: fit.quadratic, units: 'in per (in/s)²', estimator: PEDRO, r2: fit.r2, n: fit.n });
  }
  const notes = [`distance = ${fmtValue(fit.linear, 4)}·v + ${fmtValue(fit.quadratic, 5)}·v² (R² ${fmtValue(fit.r2, 4)}, ${fit.n} trials).`];
  if (dir === 'forward' && ctx.profile === 'pedro3' && !ctx.doneVariants?.includes('left')) notes.push('Run it again with the direction set to left for the strafe values.');
  return analysis('BRAKE', { values, produces: ['brake'], notes, scatter });
}
