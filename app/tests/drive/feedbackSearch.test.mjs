// Unit tests for app/src/tuning/drive/feedbackSearch.ts (item 10 S47; DRIVE-TUNING-SPEC §3.5 FEEDBACK row, D13): the
// search bounds (Road Runner's six mecanum and four tank gains, the Kinetic follower's six), the per-pass metrics of a
// trial (TeamFeedback's own numbers; the Kinetic follower's from its samples through stepMetrics), the score, and the
// bounded coordinate-descent refine: it never leaves the bounds, converges on a synthetic bowl, stops at its cap, and
// proposes nothing without two scored trials.  Synthetic data only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  feedbackBounds,
  feedbackFollower,
  feedbackTrials,
  kineticPassSteps,
  NOT_SETTLED_S,
  passMetrics,
  REFINE_TRIAL_CAP,
  refineStep,
  roundSig,
  trialGains,
  trialScore,
} from '../../src/tuning/drive/feedbackSearch.ts';
import { RR_FEEDBACK_GAINS, rrGainProblem } from '../../src/pages/drivetuning/testPlan.ts';

/** A trial with a made-up score (the refine only reads gains and score). */
const trial = (id, gains, score) => ({ id, time: id * 1000, gains, passes: [], score });

/** Runs the refine against a score function until it stops; returns every trial and the stop. */
function drive(bounds, start, f, opts = {}) {
  const trials = [trial(1, start, f(start)), trial(2, start, f(start) * 1.01)];
  const proposals = [];
  for (let guard = 0; guard < 2000; guard++) {
    const step = refineStep(trials, bounds, { startAfterId: 2, ...opts });
    if (step.kind === 'stop') return { trials, proposals, stop: step };
    proposals.push(step);
    trials.push(trial(trials.length + 1, step.gains, f(step.gains)));
  }
  throw new Error('the refine did not stop');
}

test('the gain sets: six Road Runner mecanum gains, four tank gains, six Kinetic follower gains', () => {
  assert.deepEqual(feedbackBounds('rr1', 'mecanum').map((b) => b.key), [...RR_FEEDBACK_GAINS.mecanum]);
  assert.deepEqual(feedbackBounds('rr1', 'tank').map((b) => b.key), [...RR_FEEDBACK_GAINS.tank]);
  assert.equal(feedbackBounds('rr1', 'mecanum').length, 6);
  assert.equal(feedbackBounds('rr1', 'tank').length, 4);
  assert.deepEqual(feedbackBounds('kinetic', 'mecanum').map((b) => b.key), ['translation.kP', 'translation.kI', 'translation.kD', 'rotation.kP', 'rotation.kI', 'rotation.kD']);
  assert.equal(feedbackFollower('rr1'), 'rr1');
  assert.equal(feedbackFollower('kinetic'), 'kinetic');
  assert.equal(feedbackFollower('pedro3'), 'kinetic');
  // every bound is a value Road Runner's TeamFeedback accepts (ramseteZeta is open 0 to 1, ramseteBBar above 0)
  for (const dk of ['mecanum', 'tank']) {
    for (const b of feedbackBounds('rr1', dk)) {
      assert.ok(b.lo < b.hi && b.label, b.key);
      assert.equal(rrGainProblem(b.key, b.lo), null, `${b.key} low bound`);
      assert.equal(rrGainProblem(b.key, b.hi), null, `${b.key} high bound`);
    }
  }
});

test('no proposal without two scored trials; a start trial that is not kept asks for trials too', () => {
  const b = feedbackBounds('rr1', 'mecanum');
  const g = { axialGain: 2, lateralGain: 2, headingGain: 2, axialVelGain: 0, lateralVelGain: 0, headingVelGain: 0 };
  let s = refineStep([], b, { startAfterId: 1 });
  assert.equal(s.kind, 'stop');
  assert.equal(s.reason, 'needTrials');
  assert.match(s.text, /at least twice/);
  s = refineStep([trial(1, g, 3)], b, { startAfterId: 1 });
  assert.equal(s.reason, 'needTrials');
  // two trials, but one has no score (no pass finished)
  s = refineStep([trial(1, g, 3), trial(2, g, null)], b, { startAfterId: 2 });
  assert.equal(s.reason, 'needTrials');
  s = refineStep([trial(1, g, 3), trial(2, g, 2.8)], b, { startAfterId: 99 });
  assert.equal(s.reason, 'needTrials');
  s = refineStep([trial(1, g, 3), trial(2, g, 2.8)], b, { startAfterId: 2 });
  assert.equal(s.kind, 'propose');
  assert.equal(s.bestId, 2, 'it starts from the best trial');
  assert.equal(s.used, 0);
  assert.equal(s.left, REFINE_TRIAL_CAP);
  // one gain changed, the rest are the best set
  const changed = Object.keys(g).filter((k) => s.gains[k] !== g[k]);
  assert.deepEqual(changed, [s.key]);
  assert.match(s.text, /^Next trial: Axial gain from 2 to 3 \(search bounds 0 to 20\)\. Press Use the proposed gains, then start the run\.$/);
  // gains the trials never had: nothing to refine
  s = refineStep([trial(1, { other: 1 }, 3), trial(2, { other: 1 }, 2)], b, { startAfterId: 2 });
  assert.equal(s.reason, 'noGains');
});

test('the refine never proposes a value outside the bounds, whatever the score wants', () => {
  for (const [follower, dk] of [['rr1', 'mecanum'], ['rr1', 'tank'], ['kinetic', 'mecanum']]) {
    const bounds = feedbackBounds(follower, dk);
    // the best score is far outside every bound, on both sides
    for (const sign of [1, -1]) {
      const target = Object.fromEntries(bounds.map((b) => [b.key, sign > 0 ? b.hi * 10 + 5 : b.lo - 50]));
      const f = (g) => bounds.reduce((a, b) => a + (g[b.key] - target[b.key]) ** 2, 0.5);
      const start = Object.fromEntries(bounds.map((b) => [b.key, (b.lo + b.hi) / 2]));
      const { proposals, stop } = drive(bounds, start, f, { maxTrials: 400, minImprovement: 0 });
      assert.ok(proposals.length > 0, `${follower} ${dk}`);
      for (const p of proposals) {
        for (const b of bounds) {
          assert.ok(p.gains[b.key] >= b.lo && p.gains[b.key] <= b.hi, `${b.key} = ${p.gains[b.key]} within ${b.lo} to ${b.hi}`);
          if (follower === 'rr1') assert.equal(rrGainProblem(b.key, p.gains[b.key]), null);
        }
      }
      // it ends at the bounds the score pushes toward
      for (const b of bounds) assert.equal(stop.bestGains[b.key], sign > 0 ? b.hi : b.lo, `${follower} ${dk} ${b.key}`);
    }
  }
  // a start value outside the bounds (typed by hand) is pulled in before the first proposal
  const b = feedbackBounds('rr1', 'tank');
  const g = { ramseteZeta: 1.4, ramseteBBar: 2, turnGain: 0, turnVelGain: 0 };
  const s = refineStep([trial(1, g, 3), trial(2, g, 2.5)], b, { startAfterId: 2 });
  assert.equal(s.kind, 'propose');
  assert.ok(s.gains.ramseteZeta <= 0.95);
});

test('the refine converges on a synthetic bowl, one gain per trial', () => {
  const bounds = feedbackBounds('rr1', 'mecanum');
  const best = { axialGain: 6.3, lateralGain: 4.1, headingGain: 9.2, axialVelGain: 0.6, lateralVelGain: 0.35, headingVelGain: 1.1 };
  const f = (g) => 0.4 + Object.keys(best).reduce((a, k) => a + ((g[k] - best[k]) / (k.includes('Vel') ? 0.5 : 2)) ** 2, 0);
  const start = { axialGain: 2, lateralGain: 2, headingGain: 2, axialVelGain: 0, lateralVelGain: 0, headingVelGain: 0 };
  const { trials, proposals, stop } = drive(bounds, start, f, { maxTrials: 1000 });
  assert.equal(stop.reason, 'converged');
  assert.match(stop.text, /No change to any gain lowered overshoot and settling time any more/);
  for (const k of Object.keys(best)) assert.ok(Math.abs(stop.bestGains[k] - best[k]) < (k.includes('Vel') ? 0.1 : 0.3), `${k}: ${stop.bestGains[k]} near ${best[k]}`);
  assert.ok(f(stop.bestGains) < f(start) / 10);
  // each proposal changes exactly one gain from the best set at that point
  let prev = start;
  for (const p of proposals) {
    const diff = Object.keys(best).filter((k) => p.gains[k] !== prev[k]);
    assert.equal(diff.length, 1);
    if (f(p.gains) < f(prev) * 0.98) prev = p.gains;
  }
  // the stop names the best trial
  const n = trials.findIndex((t) => t.id === stop.bestId) + 1;
  assert.match(stop.text, new RegExp(`Trial ${n} is the best set`));
});

test('the refine stops at its trial cap and says so; trials that are not the proposal are kept but not used', () => {
  const bounds = feedbackBounds('kinetic', 'mecanum');
  const start = { 'translation.kP': 3, 'translation.kI': 0, 'translation.kD': 0, 'rotation.kP': 3, 'rotation.kI': 0, 'rotation.kD': 0 };
  const f = (g) => 1 + (g['translation.kP'] - 8) ** 2 + (g['rotation.kP'] - 5) ** 2;
  const { trials, stop } = drive(bounds, start, f, { maxTrials: 5 });
  assert.equal(stop.reason, 'cap');
  assert.equal(stop.used, 5);
  assert.equal(trials.length, 7);
  assert.match(stop.text, /The refine used all 5 of its trials, so it stopped\./);
  // a student's own trial in between does not count against the cap and does not move the search
  const two = [trial(1, start, 10), trial(2, start, 10)];
  const first = refineStep(two, bounds, { startAfterId: 2 });
  const withOwn = [...two, trial(3, { ...start, 'translation.kP': 12 }, 0.5)];
  const again = refineStep(withOwn, bounds, { startAfterId: 2 });
  assert.deepEqual(again.gains, first.gains);
  assert.equal(again.used, 0);
  // a proposal that ran but scored nothing counts as worse
  const failed = [...two, trial(3, first.gains, null)];
  const next = refineStep(failed, bounds, { startAfterId: 2 });
  assert.equal(next.used, 1);
  assert.equal(next.bestId, first.bestId, 'the best set stays');
  assert.notDeepEqual(next.gains, first.gains);
});

// ------------------------------------------------------------------------------------------------ trials and metrics

const rrRun = (id, gains, passes) => ({
  id,
  time: id,
  test: 'FEEDBACK',
  run: { ok: true, values: { follower: 'rr1', drive: 'mecanum', gains, passes }, columns: null, rows: [] },
  params: { follower: 'rr1', gains },
  inputs: { typedGains: gains },
});

test('Road Runner trials: TeamFeedback’s overshoot and settling, along-track not measured, an unsettled pass scored by its length', () => {
  const r = rrRun(1, { axialGain: 2, lateralGain: 1 }, [
    { direction: 'out', overshootIn: 0.5, settleS: 1.5, peakCrossIn: 0.8, rmsCrossIn: 0.3, peakHeadingDeg: 2, rmsHeadingDeg: 1, moveS: 2.4 },
    { direction: 'back', overshootIn: 0.3, settleS: null, peakCrossIn: 0.6, rmsCrossIn: 0.2, peakHeadingDeg: 1.5, rmsHeadingDeg: 0.7, moveS: 2.6 },
  ]);
  const p = passMetrics(r);
  assert.equal(p.length, 2);
  assert.deepEqual([p[0].direction, p[1].direction], ['out', 'back']);
  assert.equal(p[0].settled, true);
  assert.equal(p[1].settled, false);
  assert.equal(p[0].peakAlongIn, null);
  assert.equal(p[0].rmsAlongIn, null);
  assert.equal(trialScore(p), (0.5 + 1.5 + 0.3 + 2.6) / 2);
  assert.equal(trialScore([{ ...p[1], windowS: null }]), 0.3 + NOT_SETTLED_S);
  assert.equal(trialScore([]), null);
  // the gains in effect at the end win over the typed ones
  const g = trialGains({ ...r, run: { ...r.run, values: { ...r.run.values, gains: { axialGain: 2.5 } } } });
  assert.deepEqual(g, { axialGain: 2.5, lateralGain: 1 });
  // the Kinetic follower's runs are not Road Runner trials
  const kin = { id: 2, time: 2, test: 'FEEDBACK', run: { values: { passes: [] }, columns: null, rows: [] }, params: {}, inputs: { typedGains: { 'translation.kP': 3 } } };
  const other = { ...kin, id: 3, test: 'VALIDATE' };
  assert.deepEqual(feedbackTrials([r, kin, other], 'rr1').map((t) => t.id), [1]);
  assert.deepEqual(feedbackTrials([r, kin, other], 'kinetic').map((t) => t.id), [2]);
  assert.deepEqual(feedbackTrials([r, kin], 'kinetic')[0].gains, { 'translation.kP': 3 });
});

/** Kinetic follower FEEDBACK samples: out 64 in and back, each pass ending `over` in past the end, then settling. */
function kineticRun(over) {
  const cols = ['t', 'phase', 'seg', 'rx', 'ry', 'rh', 'ea', 'ec', 'eh'];
  const rows = [];
  const D = 64;
  const dur = 2;
  const hold = 1;
  let t = 0;
  for (let pass = 0; pass < 2; pass++) {
    const from = pass === 0 ? 0 : D;
    const to = pass === 0 ? D : 0;
    for (let k = 0; k <= (dur + hold) / 0.02; k++) {
      const tp = k * 0.02;
      const u = Math.min(1, tp / dur);
      const ref = from + (to - from) * (u * u * (3 - 2 * u));
      // the robot lags, passes the end by `over`, and comes back over the hold
      const lagged = from + (to - from) * Math.min(1, tp / dur);
      const bump = tp > dur ? over * Math.exp(-(tp - dur) * 4) * Math.sign(to - from) : 0;
      const meas = lagged + bump;
      rows.push([t, 0, 0, 10 + ref, 5, 0, ref - meas, 0.1, 0.5]);
      t += 0.02;
    }
  }
  return { id: 7, time: 7, test: 'FEEDBACK', run: { ok: true, values: { passes: [{ peakAlongIn: 2, rmsAlongIn: 1, peakCrossIn: 0.2, rmsCrossIn: 0.1, peakHeadingDeg: 1, rmsHeadingDeg: 0.5 }, { peakAlongIn: 2.2, rmsAlongIn: 1.1, peakCrossIn: 0.3, rmsCrossIn: 0.1, peakHeadingDeg: 1.2, rmsHeadingDeg: 0.6 }] }, columns: cols, rows }, params: {}, inputs: { typedGains: { 'translation.kP': 3 } } };
}

test('Kinetic follower trials: overshoot and settling from the samples through stepMetrics, along-track from the result', () => {
  const r = kineticRun(1.5);
  const steps = kineticPassSteps(r.run.columns, r.run.rows);
  assert.equal(steps.length, 2);
  for (const s of steps) {
    assert.ok(Math.abs(s.overshootIn - 1.5) < 0.25, `overshoot ${s.overshootIn}`);
    assert.ok(s.settleS > 2 && s.settleS < 3, `settled at ${s.settleS}`);
  }
  const p = passMetrics(r);
  assert.deepEqual(p.map((x) => x.direction), ['out', 'back']);
  assert.equal(p[0].peakAlongIn, 2);
  assert.equal(p[1].rmsAlongIn, 1.1);
  assert.ok(Math.abs(p[0].overshootIn - steps[0].overshootIn) < 1e-12);
  // more overshoot scores worse
  assert.ok(trialScore(passMetrics(kineticRun(3))) > trialScore(p));
  // without the sample columns the step metrics are not measured
  assert.deepEqual(kineticPassSteps(['t', 'x'], [[0, 0], [1, 1], [2, 2]]), []);
  const bare = passMetrics({ ...r, run: { ...r.run, columns: null, rows: [] } });
  assert.equal(bare[0].overshootIn, null);
  assert.equal(bare[0].settled, null);
  assert.equal(trialScore(bare), null);
});

test('proposals are rounded to four significant digits', () => {
  assert.equal(roundSig(2.123456), 2.123);
  assert.equal(roundSig(0.000123456), 0.0001235);
  assert.equal(roundSig(0), 0);
});
