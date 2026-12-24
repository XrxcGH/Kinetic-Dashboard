// Drive Tuning analysis of the feedback gains: HEADING_ID and TRANSLATIONAL_ID (Pedro Pathing's identification runs), and
// FEEDBACK (the errors of a followed line).
import type { DriveKind } from '../../tuning/drive/targetMap.ts';
import { foresightHeadingId, foresightTranslationalId, headingAlphaText, resolveFollowerConstants } from '../../tuning/drive/estimators.ts';
import { rr1Targets } from '../../tuning/drive/profiles/rr1.ts';
import { listText, plural } from '../../lib/text.ts';
import type { AnalyzeContext, MeasuredValue, TestAnalysis, TestRun } from './analysisTypes.ts';
import { analysis, column, finite, fmtValue, num, obj, objs, PEDRO, refused, runFailed } from './analysisHelpers.ts';

/** Rows of one phase (and its first `seconds`), as time from the phase start. */
function phaseRows(run: TestRun, phase: number, seconds: number, value: string): { t: number[]; v: number[] } {
  const t = column(run, 't');
  const ph = column(run, 'phase');
  const v = column(run, value);
  if (!t || !ph || !v) return { t: [], v: [] };
  const idx = run.rows.map((_, i) => i).filter((i) => ph[i] === phase);
  if (!idx.length) return { t: [], v: [] };
  const t0 = t[idx[0]];
  const keep = idx.filter((i) => t[i] - t0 <= seconds + 1e-9);
  return { t: keep.map((i) => t[i] - t0), v: keep.map((i) => v[i]) };
}

export function analyzeHeadingId(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const power = num(run.values.power) || 0.4;
  const { t, v } = phaseRows(run, 0, num(run.values.spinS) || 1.2, 'w');
  if (t.length < 15) return refused('HEADING_ID', 'Too few samples were recorded during the spin. Run it again.');
  const fc = resolveFollowerConstants(ctx.tuner);
  const r = foresightHeadingId(t, v, { power, alpha: fc.headingAlpha });
  if (!r.ok) return refused('HEADING_ID', r.reason ?? 'The identification failed.');
  const values: MeasuredValue[] = [];
  if (ctx.profile === 'pedro3') values.push({ key: 'headingFeedback.kP', label: 'Heading kP', value: r.headingKp, units: 'power per rad', estimator: PEDRO, r2: r.modelR2 });
  const notes = [`K ${fmtValue(r.K, 4)} rad/s per power, τ ${fmtValue(r.tau, 3)} s; Kinetic check: the fitted curve matches with R² ${fmtValue(r.modelR2, 4)}.`];
  // α and ζ in words, and on Pedro Pathing 3 the note when Kinetic could not identify the team's tuner copy.
  if (ctx.profile === 'pedro3') {
    notes.push(headingAlphaText(fc.headingAlpha, r.tau, fc.by === 'unmatched' ? undefined : fc.file?.replace(/\.java$/i, '')));
    if (fc.note) notes.push(fc.note);
  }
  return analysis('HEADING_ID', { values, produces: ['headingId'], notes });
}

export function analyzeTranslationalId(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const power = num(run.values.power) || 0.4;
  const moveS = num(ctx.params?.moveS) || 1.2;
  const fc = resolveFollowerConstants(ctx.tuner);
  const values: MeasuredValue[] = [];
  const notes: string[] = [];
  const axes: ['forward' | 'strafe', number, string][] = [
    ['forward', 0, 'vx'],
    ['strafe', 1, 'vy'],
  ];
  let any = false;
  for (const [axis, phase, col] of axes) {
    if (axis === 'strafe' && ctx.drive === 'tank') continue;
    const { t, v } = phaseRows(run, phase, moveS, col);
    if (t.length < 15) continue;
    const r = foresightTranslationalId(t, v, { axis, power, primaryAlpha: fc.primaryAlpha, secondaryAlpha: fc.secondaryAlpha, breakpointIn: fc.breakpointIn, brakeRatio: fc.brakeKvRatio });
    if (!r.ok) {
      notes.push(`${axis === 'forward' ? 'Forward' : 'Strafe'}: ${r.reason}`);
      continue;
    }
    any = true;
    const m = axis === 'forward' ? 'forwardTranslational' : 'strafeTranslational';
    const label = axis === 'forward' ? 'Forward' : 'Strafe';
    if (ctx.profile === 'pedro3') {
      values.push({ key: `${m}.secondary`, label: `${label} kP below ${r.breakpointIn} in`, value: r.secondaryKp, units: 'power per in', estimator: PEDRO, r2: r.primary.modelR2 });
      values.push({ key: `${m}.primary`, label: `${label} kP from ${r.breakpointIn} in`, value: r.primaryKp, units: 'power per in', estimator: PEDRO, r2: r.primary.modelR2 });
      if (axis === 'forward') {
        values.push({ key: 'coast.kV', label: 'Coast kV', value: r.coastKv, units: 'power per in/s', estimator: PEDRO, r2: r.primary.modelR2 });
        values.push({ key: 'brake.kV', label: 'Brake kV', value: r.brakeKv, units: 'power per in/s', estimator: PEDRO, r2: r.primary.modelR2 });
      }
    }
    notes.push(`${label}: K ${fmtValue(r.primary.K, 4)} in/s per power, τ ${fmtValue(r.primary.tau, 3)} s, R² ${fmtValue(r.primary.modelR2, 4)}.`);
  }
  if (!any) return refused('TRANSLATIONAL_ID', 'No run could be identified. Give the robot 12 to 24 in of room and run it again.', { notes });
  return analysis('TRANSLATIONAL_ID', { values, produces: ['translationalId'], notes });
}

/** Road Runner follows a time-based reference that Kinetic cannot see, so only the offset from the path is measured. */
export const ALONG_NOT_MEASURED = 'Along the path: not measured, because Road Runner follows a time-based target Kinetic cannot see.';

export function analyzeFeedback(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  if (run.values.follower === 'rr1' || (ctx.profile === 'rr1' && (ctx.params?.follower === 'rr1' || run.values.gains !== undefined))) return analyzeRrFeedback(run, ctx);
  const passes = objs(run.values.passes);
  const notes = passes.map(
    (p, i) =>
      `Pass ${i + 1}: along-track ${fmtValue(num(p.rmsAlongIn), 3)} in RMS (peak ${fmtValue(num(p.peakAlongIn), 3)}), cross-track ${fmtValue(num(p.rmsCrossIn), 3)} in, heading ${fmtValue(num(p.rmsHeadingDeg), 3)}°.`,
  );
  if (!passes.length) return refused('FEEDBACK', runFailed(run) ?? 'No pass finished. Give the robot 64 in of room and run it again.');
  const gains = ctx.typedGains ?? {};
  const values: MeasuredValue[] = Object.entries(gains)
    .filter(([, v]) => finite(v))
    .map(([key, v]) => ({ key, label: key, value: v, units: '', estimator: 'The gains you set for this run' }));
  return analysis('FEEDBACK', { ok: true, values, produces: ['feedback'], notes });
}

/** The along-the-line end offset of a TeamFeedback pass: past the end positive (out: +x; back: −x). */
function rrPassEndOffset(p: Record<string, unknown>): number {
  const ex = num(p.endErrorXIn);
  return p.direction === 'back' ? -ex : ex;
}

/**
 * Road Runner 1.0 FEEDBACK through the team's own drive (DriveTeamFollowTests.TeamFeedback): per pass the end
 * offset along the line, the peak and RMS cross-track and heading error, the overshoot, and the settle time; the
 * accepted values are the gains in effect at the end (`gains`, applied live, applies immediate), else the ones typed.
 * Road Runner's along-track error is not measured (ALONG_NOT_MEASURED).
 */
function analyzeRrFeedback(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const passes = objs(run.values.passes);
  if (!passes.length) return refused('FEEDBACK', runFailed(run) ?? 'No pass finished. Give the robot 64 in of room and run it again.');
  const f = (v: unknown, sig = 3) => fmtValue(num(v), sig);
  const notes = passes.map((p, i) => {
    const settle = num(p.settleS);
    const parts = [
      `cross-track ${f(p.rmsCrossIn)} in RMS (peak ${f(p.peakCrossIn)})`,
      `heading ${f(p.rmsHeadingDeg)}° RMS (peak ${f(p.peakHeadingDeg)}°)`,
      endOffsetWords(rrPassEndOffset(p)),
      `overshoot ${f(p.overshootIn)} in`,
      finite(settle) ? `settled in ${fmtValue(settle, 3)} s` : 'did not settle',
    ];
    return `Pass ${i + 1} (${p.direction === 'back' ? 'back' : 'out'}): ${listText(parts)}.`;
  });
  notes.push(ALONG_NOT_MEASURED);
  const drive: DriveKind = run.values.drive === 'tank' ? 'tank' : run.values.drive === 'mecanum' ? 'mecanum' : ctx.drive;
  const end = obj(run.values.gains);
  const before = obj(run.values.gainsBefore);
  const values: MeasuredValue[] = [];
  const warnings: string[] = [];
  if (Object.keys(end).length) {
    for (const [key, v] of Object.entries(end)) {
      const value = num(v);
      if (!finite(value)) continue;
      values.push({ key, label: rrGain(key).label, value, units: rrGain(key).units, estimator: 'The gain in effect at the end of the run' });
    }
    const changed = Object.keys(end).filter((k) => finite(num(before[k])) && num(before[k]) !== num(end[k]));
    notes.push(
      changed.length
        ? `${plural(changed.length, 'gain')} changed live on your drive during the run; Apply writes ${changed.length === 1 ? 'it' : 'them'} to your code.`
        : 'These are the gains your drive had during the run; they are already on the robot, and Apply writes them to your code.',
    );
  } else {
    const gains = ctx.typedGains ?? {};
    for (const [key, v] of Object.entries(gains)) if (finite(v)) values.push({ key, label: rrGain(key).label, value: v, units: rrGain(key).units, estimator: 'The gains you set for this run' });
    warnings.push(`The robot did not send the gains it used, so Kinetic kept the ones you typed. Check them against your ${drive === 'tank' ? 'TankDrive' : 'MecanumDrive'} PARAMS.`);
  }
  if (run.values.poseReset === false) warnings.push("Kinetic could not reset Road Runner's pose before the run, so the first pass may start off the line.");
  return analysis('FEEDBACK', { ok: true, values, produces: ['feedback'], notes, warnings });
}

/** "ended 0.4 in past the end" or "stopped 0.2 in short of the end" (along the line). */
function endOffsetWords(v: number): string {
  if (!finite(v)) return 'end offset not measured';
  const a = fmtValue(Math.abs(v) < 5e-4 ? 0 : Math.abs(v), 3);
  return v >= 0 ? `ended ${a} in past the end` : `stopped ${a} in short of the end`;
}

/** A Road Runner path gain's label and units, from the rr1 target map (profiles/rr1.ts, the targets FEEDBACK measures). */
const RR_GAINS = new Map(rr1Targets.filter((t) => t.measuredBy?.includes('FEEDBACK')).map((t) => [t.result ?? t.member, { label: t.label ?? t.member, units: t.units }]));
function rrGain(key: string): { label: string; units: string } {
  return RR_GAINS.get(key) ?? { label: key, units: '' };
}
