// Drive Tuning analysis of Pedro Pathing 2.x's loops: PREDICTIVE_BRAKE, PIDF_LOOP, and CENTRIPETAL.  Read-only: they
// report what they measured, with no value to accept, until the 2.x library is checked.
import { brakingCurve } from '../../tuning/drive/estimators.ts';
import { plural } from '../../lib/text.ts';
import type { ScatterSpec, TestAnalysis, TestRun } from './analysisTypes.ts';
import { analysis, brakeTrials, finite, fmtValue, num, objs, refused, runFailed } from './analysisHelpers.ts';

/** Why these results write nothing (profiles/pedro2.ts MEASURED_READ_ONLY). */
export const PEDRO2_READ_ONLY_NOTE =
  'Read-only for now: Kinetic has not checked these settings against the Pedro Pathing 2.x library yet, so it writes nothing. Change them in your code by hand, then run the test again to compare.';

/** "1 push", "3 pushes" (a word whose plural is not just an added s). */
function countWord(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * PREDICTIVE_BRAKE (Pedro 2.1): braking distance (start to end of the braking) against the speed at the cut, fitted
 * through the origin as distance = kLinear·v + kQuadratic·v².
 */
export function analyzePredictiveBrake(run: TestRun, exclude?: ArrayLike<boolean>): TestAnalysis {
  const trials = brakeTrials(run, 'speed', 'brakeIn');
  if (trials.length < 3) {
    const why = runFailed(run);
    return refused('PREDICTIVE_BRAKE', `Fewer than three braking trials finished${why ? ` (${why.replace(/\.$/, '')})` : ''}. Give the robot 72 in each way plus room to brake, then run it again.`);
  }
  const fit = brakingCurve(trials, exclude);
  const scatter: ScatterSpec = { x: trials.map((t) => t.speed), y: trials.map((t) => t.distance), xLabel: 'Speed (in/s)', yLabel: 'Braking distance (in)', model: 'origin' };
  if (!fit.ok) return refused('PREDICTIVE_BRAKE', fit.reason ?? 'The braking fit failed.', { scatter });
  const capped = trials.filter((t) => t.end === 'timeCap').length;
  const notes = [
    `Predictive braking: kLinear ${fmtValue(fit.linear, 4)} in per in/s and kQuadratic ${fmtValue(fit.quadratic, 4)} in per (in/s)² (R² ${fmtValue(fit.r2, 4)}, ${plural(fit.n, 'trial')}).`,
    'Keep kP from your code (start near 0.1, usually 0.05 to 0.3) and tune it on the Line validation run.',
    "Pedro's docs pair Predictive Braking with .centripetalScaling(0) and a parametric end constraint of 0.95 to 0.97 (not below 0.9).",
    PEDRO2_READ_ONLY_NOTE,
  ];
  const warnings = capped ? [`${plural(capped, 'trial')} reached the braking time cap before the robot stopped; the braking power may be too low.`] : [];
  return analysis('PREDICTIVE_BRAKE', { values: [], produces: ['predictiveBraking'], notes, warnings, scatter, canon: { predictiveKLinear: fit.linear, predictiveKQuadratic: fit.quadratic } });
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

/**
 * PIDF_LOOP (Pedro 2): one loop alone.  Hold loops (translational, heading): per push the peak offset, the overshoot on
 * the way back, and the settle time; the drive loop: per pass the end offset, the overshoot, and the peak cross-track
 * and heading offsets.
 */
export function analyzePidfLoop(run: TestRun): TestAnalysis {
  const loop = run.values.loop === 'heading' ? 'heading' : run.values.loop === 'drive' ? 'drive' : 'translational';
  const name = loop === 'heading' ? 'Heading loop' : loop === 'drive' ? 'Drive loop' : 'Translational loop';
  const notes: string[] = [];
  const warnings: string[] = [];
  const canon: Record<string, number> = {};
  if (loop === 'drive') {
    const passes = objs(run.values.passes);
    if (!passes.length) return refused('PIDF_LOOP', runFailed(run) ?? 'No pass finished. Give the robot 40 in of room and run it again.');
    for (const [i, p] of passes.entries()) {
      notes.push(
        `Pass ${i + 1} (${p.direction === 'back' ? 'back' : 'out'}): ended ${fmtValue(num(p.endOffsetIn), 3)} in from the end, overshoot ${fmtValue(num(p.overshootIn), 3)} in, off the path up to ${fmtValue(num(p.peakCrossIn), 3)} in, heading up to ${fmtValue(num(p.peakHeadingDeg), 3)}°, in ${fmtValue(num(p.moveS), 3)} s.`,
      );
    }
    canon.pidfDriveOvershootIn = Math.max(...passes.map((p) => num(p.overshootIn)).filter(finite), 0);
  } else {
    const heading = loop === 'heading';
    const pushes = objs(run.values.disturbances);
    if (!pushes.length) {
      const why = runFailed(run);
      return refused(
        'PIDF_LOOP',
        `${why && !/stop/i.test(why) ? `${why} ` : ''}No ${heading ? 'twist' : 'push'} was measured. ${heading ? 'Twist the robot at least 3°' : 'Push the robot at least 1 in'} while the loop holds it, let go, and wait for it to come back before you let go of the run button.`,
      );
    }
    const unit = heading ? '°' : ' in';
    const peaks = pushes.map((d) => num(heading ? d.peakDeg : d.peakIn)).filter(finite);
    const overs = pushes.map((d) => num(heading ? d.overshootDeg : d.overshootIn)).filter(finite);
    const settled = pushes.filter((d) => d.settled === true && finite(num(d.settleS)));
    const settle = settled.map((d) => num(d.settleS));
    notes.push(
      `${name}: ${countWord(pushes.length, heading ? 'twist' : 'push', heading ? 'twists' : 'pushes')}, up to ${fmtValue(Math.max(...peaks, 0), 3)}${unit} away; it came back with up to ${fmtValue(Math.max(...overs, 0), 3)}${unit} of overshoot${settle.length ? ` and settled in ${fmtValue(mean(settle), 3)} s on average` : ''}.`,
    );
    if (settled.length < pushes.length) warnings.push(`${countWord(pushes.length - settled.length, heading ? 'twist' : 'push', heading ? 'twists' : 'pushes')} did not settle before the run ended.`);
    if (run.values.holdScaling === 'followerDefault') notes.push("Your follower has no holdPoint(pose, false), so it held with its own scaling: the loop's response is a little softer than the loop alone.");
    if (settle.length) canon[heading ? 'pidfHeadingSettleS' : 'pidfTranslationalSettleS'] = mean(settle);
  }
  notes.push(PEDRO2_READ_ONLY_NOTE);
  return analysis('PIDF_LOOP', { values: [], produces: ['pidf'], notes, warnings, canon });
}

/** Within this mean offset (in) of the curve, the centripetal scaling looks right. */
const CENTRIPETAL_OK_IN = 0.25;

/**
 * CENTRIPETAL (Pedro 2): the signed mean offset from the curve over every pass (positive inside the turn, negative
 * outside), weighted by each pass's samples, turned into a direction for the scaling (Kinetic's suggestion: running
 * wide means too little centripetal correction).
 */
export function analyzeCentripetal(run: TestRun): TestAnalysis {
  const passes = objs(run.values.passes).filter((p) => finite(num(p.meanInsideIn)));
  if (!passes.length) return refused('CENTRIPETAL', runFailed(run) ?? 'No pass along the curve finished. Give the robot room for the 20 in curve and run it again.');
  let w = 0;
  let sum = 0;
  for (const p of passes) {
    const n = num(p.samples) > 0 ? num(p.samples) : 1;
    sum += num(p.meanInsideIn) * n;
    w += n;
  }
  const m = sum / w;
  const peakOut = Math.max(...passes.map((p) => num(p.peakOutsideIn)).filter(finite), 0);
  const peakIn = Math.max(...passes.map((p) => num(p.peakInsideIn)).filter(finite), 0);
  const side = m >= 0 ? 'inside' : 'outside';
  const notes = [
    `Over ${countWord(passes.length, 'pass', 'passes')} the robot ran ${fmtValue(Math.abs(m), 3)} in ${side} the curve on average (up to ${fmtValue(peakIn, 3)} in inside and ${fmtValue(peakOut, 3)} in outside).`,
    Math.abs(m) <= CENTRIPETAL_OK_IN
      ? "Kinetic's suggestion: the centripetal scaling looks about right."
      : m < 0
        ? "Kinetic's suggestion: the robot runs wide, so raise the centripetal scaling a little (for example by 10% to 20%) and run it again."
        : "Kinetic's suggestion: the robot cuts inside the turn, so lower the centripetal scaling a little (for example by 10% to 20%) and run it again.",
    'Pedro Pathing 2.x takes the robot mass in kilograms (1 lb is 0.45359237 kg).',
    PEDRO2_READ_ONLY_NOTE,
  ];
  return analysis('CENTRIPETAL', { values: [], produces: ['centripetal'], notes, canon: { centripetalMeanInsideIn: m } });
}
