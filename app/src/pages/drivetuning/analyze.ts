// Drive Tuning result analysis: turns one test's testResult values and its sample rows into the values the student can
// accept, each with its units, its estimator, and its confidence, plus Kinetic's checks in words.  The robot only drives,
// guards, and streams; every fit happens here, one file per group of tests (analyze*.ts), through the shared fitters in
// tuning/characterize and tuning/drive.
//
// Units.  Every fit runs in inches, seconds, and volts (the robot's pose is in inches); the value written is converted
// to what the profile's target expects: Road Runner 1.0 keeps its tick units (kV in volts per tick/s, so kV_RR =
// kV_in × inPerTick), the Kinetic follower its power units (power = volts / 12) unless the project is in volts mode, and
// Pedro Pathing 3 and 2.x their own (in/s, in/s², power per in; Pedro 2.x's zero-power accelerations are signed, so
// negative).  `canon` carries the inch and volt values later tests reuse.
// Pure: node tests import it, so runtime imports use .ts suffixes.
import { targetsFor } from '../../tuning/drive/targetMap.ts';
import { rr05ResultKey, rr05Targets, rr05Values } from '../../tuning/drive/profiles/rr05.ts';
import { NOMINAL_VOLTS } from '../../tuning/drive/units.ts';
import type { AnalyzeContext, MeasuredValue, TestAnalysis, TestRun } from './analysisTypes.ts';
import { finite, fmtValue, KINETIC, KINETIC_SUGGEST, NO_TARGET_NOTE, num, refused, runFailed } from './analysisHelpers.ts';
import { analyzeDirections, analyzeImu } from './analyzeSetup.ts';
import { analyzeLocalization, analyzeOdometryCheck, analyzeOtos, analyzePush, analyzeSpin } from './analyzeOdometry.ts';
import { analyzeRampAngular, analyzeRampForward, analyzeRampLateral } from './analyzeRamp.ts';
import { analyzeFfCheck } from './analyzeFfCheck.ts';
import { analyzeBrake, analyzeDecel, analyzeHeadingBrake, analyzeVmax } from './analyzeMotion.ts';
import { analyzeFeedback, analyzeHeadingId, analyzeTranslationalId } from './analyzeFeedback.ts';
import { analyzeCentripetal, analyzePidfLoop, analyzePredictiveBrake } from './analyzePedro2.ts';
import { analyzeOctoQuad } from './analyzeOctoQuad.ts';

/**
 * Analyzes one run.  `exclude` is the student's exclusion mask over the scatter points (ScatterFit); the analysis is
 * run again with it whenever it changes.  Never throws: a refusal says why in words.
 */
export function analyzeRun(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const a = analyzeTest(run, ctx, exclude);
  return ctx.profile === 'rr05' ? withRr05Values(a, ctx) : a;
}

/**
 * Road Runner 0.5.x keeps its own units (power, inches, LATERAL_MULTIPLIER), so its targets take the values rr05Values
 * works out from this run's canonical values, plus the inches per tick accepted earlier for LATERAL_MULTIPLIER.  Only the
 * targets this test measures (their measuredBy) are added.
 */
function withRr05Values(a: TestAnalysis, ctx: AnalyzeContext): TestAnalysis {
  if (!a.ok) return a;
  const known: Record<string, number> = {};
  if (num(ctx.known?.inPerTick) > 0) known.inPerTick = num(ctx.known?.inPerTick);
  const out = rr05Values({ ...known, ...a.canon }, { drive: ctx.drive });
  // The feedforward in volts beside its power-unit value, so the two units are never mixed up.
  const volts: Record<string, string | undefined> = {
    [rr05ResultKey('DriveConstants.kStatic')]: finite(a.canon['kS.V']) ? `${fmtValue(a.canon['kS.V'], 3)} V at ${NOMINAL_VOLTS} V` : undefined,
    [rr05ResultKey('DriveConstants.kV')]: finite(a.canon['kV.Vin']) ? `${fmtValue(a.canon['kV.Vin'], 4)} V per in/s at ${NOMINAL_VOLTS} V` : undefined,
    [rr05ResultKey('DriveConstants.kA')]: finite(a.canon['kA.Vin2']) ? `${fmtValue(a.canon['kA.Vin2'], 4)} V per in/s² at ${NOMINAL_VOLTS} V` : undefined,
  };
  const values: MeasuredValue[] = [];
  // Only the targets this robot has (their `when`: the dead-wheel geometry for three dead wheels, SampleMecanumDrive's
  // values for mecanum).
  for (const t of targetsFor(rr05Targets, { drive: ctx.drive, localizer: ctx.localizer ?? undefined })) {
    const v = t.result ? out[t.result] : undefined;
    if (v === undefined || !t.measuredBy?.includes(a.test)) continue;
    const inches = volts[t.result as string];
    values.push({ key: t.result as string, label: t.label ?? t.member, value: v, units: t.units, ...(inches ? { inches } : {}), estimator: t.suggestion ? KINETIC_SUGGEST : KINETIC, suggestion: t.suggestion || undefined });
  }
  if (values.length === 0) return a;
  return { ...a, values: [...a.values, ...values], notes: a.notes.filter((n) => n !== NO_TARGET_NOTE) };
}

function analyzeTest(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  try {
    const failed = runFailed(run);
    // A test the student ends with STOP may still have usable data (LOCALIZATION, OTOS hand turns, a partial ramp).
    const stopOk = run.test === 'LOCALIZATION' || run.test === 'OTOS' || run.test.startsWith('RAMP_');
    // These keep what finished before a stop (trials, passes, or pushes) and say why when nothing did.
    const partialOk = run.test === 'BRAKE' || run.test === 'FEEDBACK' || run.test === 'PIDF_LOOP' || run.test === 'PREDICTIVE_BRAKE' || run.test === 'CENTRIPETAL' || run.test === 'OCTOQUAD';
    if (failed && !stopOk && !partialOk) return refused(run.test, failed);
    switch (run.test) {
      case 'IMU':
        return analyzeImu(run, ctx);
      case 'DIRECTIONS':
        return analyzeDirections(run, ctx);
      case 'PUSH_FORWARD':
        return analyzePush(run, ctx, false);
      case 'PUSH_LATERAL':
        return analyzePush(run, ctx, true);
      case 'SPIN_OFFSETS':
        return analyzeSpin(run, ctx);
      case 'OTOS':
        return analyzeOtos(run, ctx);
      case 'RAMP_FORWARD':
        return analyzeRampForward(run, ctx, exclude);
      case 'RAMP_LATERAL':
        return analyzeRampLateral(run, ctx, exclude);
      case 'RAMP_ANGULAR':
        return analyzeRampAngular(run, ctx, exclude);
      case 'FF_CHECK':
        return analyzeFfCheck(run, ctx, exclude);
      case 'VMAX':
        return analyzeVmax(run, ctx);
      case 'DECEL':
        return analyzeDecel(run, ctx);
      case 'HEADING_BRAKE':
        return analyzeHeadingBrake(run, ctx, exclude);
      case 'HEADING_ID':
        return analyzeHeadingId(run, ctx);
      case 'BRAKE':
        return analyzeBrake(run, ctx, exclude);
      case 'TRANSLATIONAL_ID':
        return analyzeTranslationalId(run, ctx);
      case 'ODOMETRY_CHECK':
        return analyzeOdometryCheck(run, ctx);
      case 'LOCALIZATION':
        return analyzeLocalization(run, ctx);
      case 'FEEDBACK':
        return analyzeFeedback(run, ctx);
      case 'PREDICTIVE_BRAKE':
        return analyzePredictiveBrake(run, exclude);
      case 'PIDF_LOOP':
        return analyzePidfLoop(run);
      case 'CENTRIPETAL':
        return analyzeCentripetal(run);
      case 'OCTOQUAD':
        return analyzeOctoQuad(run, ctx);
      default:
        return refused(run.test, 'This test has no result to accept in this version.');
    }
  } catch (e) {
    return refused(run.test, `Kinetic could not read this run: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The run's samples as CSV text (one header row, then one row per sample), for the raw-data export. */
export function samplesCsv(columns: readonly string[] | null, rows: readonly (readonly number[])[]): string {
  if (!columns || !columns.length) return '';
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [columns.map(esc).join(',')];
  for (const r of rows) lines.push(columns.map((_, i) => (i < r.length && finite(r[i]) ? String(r[i]) : '')).join(','));
  return `${lines.join('\n')}\n`;
}
