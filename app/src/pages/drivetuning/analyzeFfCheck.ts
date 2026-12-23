// Drive Tuning analysis of FF_CHECK: kA from the residual volts of a straight run, and from the turn variant angular kA and
// the moment of inertia.  The turn variant is not yet robot-tested.
import { fitThroughOrigin } from '../../tuning/characterize/fit.ts';
import { moiEstimate, turnLeverIn } from '../../tuning/drive/estimators.ts';
import { NOMINAL_VOLTS } from '../../tuning/drive/units.ts';
import type { AnalyzeContext, MeasuredValue, ScatterSpec, TestAnalysis, TestRun } from './analysisTypes.ts';
import {
  analysis,
  appliedVolts,
  column,
  finite,
  fmtValue,
  KINETIC,
  kineticFf,
  kineticFfUnits,
  mergeMask,
  num,
  obj,
  objs,
  plotted,
  powerColumns,
  poweredEnd,
  refused,
} from './analysisHelpers.ts';

export function analyzeFfCheck(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  if (isFfTurn(run, ctx)) return analyzeFfTurn(run, ctx, exclude);
  const n = run.rows.length;
  const ra = column(run, 'ra');
  const rv = column(run, 'rv');
  const mv = column(run, 'mv') ?? column(run, 'vx');
  const volts = appliedVolts(run, n, (p) => {
    const f = p.filter(finite);
    return f.length ? f.reduce((s, x) => s + x, 0) / f.length : NaN;
  });
  const kS = num(ctx.known?.['kS.V']);
  const kV = num(ctx.known?.['kV.Vin']);
  const passes = objs(run.values.passes);
  const notes = passes.map((p, i) => `Pass ${i + 1}: RMS velocity error ${fmtValue(num(p.rmsVelocityError), 3)} in/s, peak ${fmtValue(num(p.peakVelocityError), 3)} in/s.`);
  if (!ra || !rv || !mv || !volts || n < 5) return refused('FF_CHECK', 'Too few samples were recorded. Run the check again.', { notes });
  if (!(kV > 0) || !finite(kS)) return refused('FF_CHECK', 'Needs kS and kV from a ramp first.', { notes });
  // kA: residual voltage (V − kS·sgn(v) − kV·v) against the reference acceleration, through the origin.
  const resid = run.rows.map((_, r) => volts[r] - kS * Math.sign(rv[r]) - kV * mv[r]);
  // A check that ends at its time cap keeps recording its last reference acceleration at zero power.
  const end = poweredEnd(run);
  const left = ra.map((a, r) => r >= end || !(Math.abs(a) > 1));
  const fit = fitThroughOrigin(ra, resid, { exclude: mergeMask(left, exclude) });
  const scatter: ScatterSpec = { x: plotted(ra, left), y: resid, xLabel: 'Reference acceleration (in/s²)', yLabel: 'Residual voltage (V)', model: 'origin', slopeLabel: 'kA' };
  if (!fit.ok) return refused('FF_CHECK', fit.reason ?? 'The kA fit failed.', { notes, scatter });
  const kA = Math.max(0, fit.slope);
  const values: MeasuredValue[] = [];
  const inches = `${fmtValue(kA, 4)} V per in/s²`;
  if (ctx.profile === 'rr1') {
    const ipt = num(ctx.known?.inPerTick);
    if (!(ipt > 0)) return refused('FF_CHECK', 'Road Runner needs inches per tick first.', { notes, scatter });
    values.push({ key: 'kA', label: 'kA (acceleration)', value: kA * ipt, units: 'V per tick/s²', estimator: "Kinetic's residual fit, written", r2: fit.r2, n: fit.n, inches });
  } else if (ctx.profile === 'kinetic' || ctx.profile === 'measure') {
    values.push({ key: 'kA', label: 'kA (acceleration)', value: kineticFf(kA, ctx.ffUnits), units: kineticFfUnits('per in/s²', ctx.ffUnits), estimator: "Kinetic's residual fit, written", r2: fit.r2, n: fit.n, inches });
  } else if (ctx.profile === 'rr05') {
    // Road Runner 0.5.x: withRr05Values adds kA in power units from the canonical volts.
  } else {
    values.push({ key: 'kA', label: 'kA (acceleration)', value: kA, units: 'V per in/s²', estimator: KINETIC, r2: fit.r2, n: fit.n });
  }
  if (fit.slope < 0) notes.push('The fit gave a negative kA; Kinetic uses 0.');
  return analysis('FF_CHECK', { values, produces: ['kA'], notes, scatter, canon: { 'kA.Vin2': kA } });
}

/** True for a run of FF_CHECK's turn variant (the library's result says so; the params and the columns agree). */
export function isFfTurn(run: Pick<TestRun, 'values' | 'columns'>, ctx?: Pick<AnalyzeContext, 'params'>): boolean {
  return run.values.variant === 'turn' || ctx?.params?.variant === 'turn' || !!run.columns?.includes('rw');
}

/** The turn command of each sample, as a power: mecanum (−fl + fr − bl + br) / 4; tank (right − left) / 2. */
function turnPowers(run: TestRun, n: number, tank: boolean): number[] | null {
  const ps = powerColumns(run);
  if (ps.length < 2 || (!tank && ps.length !== 4)) return null;
  const out: number[] = new Array(n);
  const half = ps.length / 2;
  for (let r = 0; r < n; r++) {
    if (tank) {
      let left = 0;
      let right = 0;
      for (let i = 0; i < ps.length; i++) {
        if (i < half) left += ps[i][r] / half;
        else right += ps[i][r] / (ps.length - half);
      }
      out[r] = (right - left) / 2;
    } else {
      out[r] = (-ps[0][r] + ps[1][r] - ps[2][r] + ps[3][r]) / 4;
    }
  }
  return out;
}

function rms(xs: readonly number[]): number {
  const f = xs.filter(finite);
  return f.length ? Math.sqrt(f.reduce((s, x) => s + x * x, 0) / f.length) : NaN;
}

/**
 * FF_CHECK turn variant: the residual volts V − kS·sgn(ω) − kV·(ω × lever), with V the
 * turn command times the battery, regressed through the origin on the reference wheel-surface angular acceleration
 * (α × lever), as the linear check fits kA.  The RMS angular velocity error is shown before (as run) and after (with the
 * fitted kA in place of the one applied, estimated as (kA fit − kA applied)·α / kV).  The MOI follows from the linear
 * kA and the robot's mass (moiEstimate).
 */
function analyzeFfTurn(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const n = run.rows.length;
  const rw = column(run, 'rw');
  const rwa = column(run, 'rwa');
  const mw = column(run, 'mw') ?? column(run, 'w');
  const vb = column(run, 'vbatt');
  const tank = ctx.drive === 'tank';
  const tp = turnPowers(run, n, tank);
  const passes = objs(run.values.passes);
  const notes = passes.map((p, i) => `Pass ${i + 1}: RMS angular velocity error ${fmtValue(num(p.rmsAngularVelocityError), 3)} rad/s, peak ${fmtValue(num(p.peakAngularVelocityError), 3)} rad/s.`);
  if (!rw || !rwa || !mw || !tp || n < 5) return refused('FF_CHECK', 'Too few samples were recorded. Run the turn check again.', { notes });
  const kS = num(ctx.known?.['kS.V']);
  const kV = num(ctx.known?.['kV.Vin']);
  if (!(kV > 0) || !finite(kS)) return refused('FF_CHECK', 'Needs kS and kV from a ramp first.', { notes });
  const robot = obj(obj(ctx.params?.project).robot);
  const trackWidthIn = num(robot.trackWidthIn) > 0 ? num(robot.trackWidthIn) : num(ctx.known?.trackWidthIn);
  const wheelbaseIn = num(robot.wheelbaseIn) > 0 ? num(robot.wheelbaseIn) : num(ctx.known?.wheelbaseIn);
  // The lever the robot turned the wheels with; the project's when an older result lacks it.
  const lever = num(run.values.leverIn) > 0 ? num(run.values.leverIn) : turnLeverIn(trackWidthIn, wheelbaseIn, tank);
  if (!(lever > 0)) return refused('FF_CHECK', "Set the track width and the wheelbase in the Auto Builder's Project settings (Robot tab) first.", { notes });
  const volts = tp.map((p, r) => p * (vb && finite(vb[r]) && vb[r] > 0 ? vb[r] : NOMINAL_VOLTS));
  const resid = run.rows.map((_, r) => volts[r] - kS * Math.sign(rw[r]) - kV * mw[r] * lever);
  const x = rwa.map((a) => a * lever);
  const end = poweredEnd(run);
  const left = x.map((a, r) => r >= end || !(Math.abs(a) > 1) || !finite(resid[r]));
  const fit = fitThroughOrigin(x, resid, { exclude: mergeMask(left, exclude) });
  const scatter: ScatterSpec = { x: plotted(x, left), y: resid, xLabel: 'Reference wheel-surface acceleration in the turn (in/s²)', yLabel: 'Residual voltage (V)', model: 'origin', slopeLabel: 'Angular kA' };
  if (!fit.ok) return refused('FF_CHECK', fit.reason ?? 'The angular kA fit failed.', { notes, scatter });
  const kAAngular = Math.max(0, fit.slope);
  // Before: as run.  After: the error the fitted kA would have removed, (kA fit − kA applied)·α / kV, taken off.
  const appliedRaw = num(run.values.kA);
  const kAApplied = finite(appliedRaw) ? (run.values.units === 'power' ? appliedRaw * NOMINAL_VOLTS : appliedRaw) : 0;
  const moving = run.rows.map((_, r) => r < end && (rw[r] !== 0 || rwa[r] !== 0));
  const before = rms(run.rows.map((_, r) => (moving[r] ? rw[r] - mw[r] : NaN)));
  const after = rms(run.rows.map((_, r) => (moving[r] ? rw[r] - mw[r] - ((kAAngular - kAApplied) * rwa[r]) / kV : NaN)));
  notes.unshift(
    `Angular kA ${fmtValue(kAAngular, 4)} V per in/s² at the wheel surface (R² ${fmtValue(fit.r2, 4)}), turning with a ${fmtValue(lever, 4)} in lever.`,
    `RMS angular velocity error: ${fmtValue(before, 3)} rad/s as run, about ${fmtValue(after, 3)} rad/s with this kA.`,
  );
  if (fit.slope < 0) notes.push('The fit gave a negative angular kA; Kinetic uses 0.');
  const canon = { 'kAAngular.Vin2': kAAngular };
  const kALinear = num(ctx.known?.['kA.Vin2']);
  const massLb = num(robot.massLb) > 0 ? num(robot.massLb) : num(ctx.known?.massLb);
  const moi = moiEstimate({ kALinear, kAAngular, massLb, trackWidthIn, wheelbaseIn, tank, leverIn: lever });
  if (!moi.ok) return refused('FF_CHECK', moi.reason ?? 'The moment of inertia could not be estimated.', { notes, scatter, canon });
  notes.push(`From kA ${fmtValue(kALinear, 4)} V per in/s² straight ahead and a mass of ${fmtValue(massLb, 4)} lb: the radius of gyration is ${fmtValue(moi.gyrationIn, 3)} in.`);
  const values: MeasuredValue[] = [];
  if (ctx.profile === 'kinetic') {
    values.push({ key: 'moiLbIn2', label: 'Moment of inertia', value: moi.moiLbIn2, units: 'lb·in²', estimator: "Kinetic's estimate from the two kA values, written", r2: fit.r2, n: fit.n });
  }
  return analysis('FF_CHECK', { values, produces: ['moi'], notes, scatter, canon: { ...canon, moiLbIn2: moi.moiLbIn2 } });
}
