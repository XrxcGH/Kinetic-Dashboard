// The robot keeps recording at zero power while it coasts and the review prompt waits (up to 20 s). Those rows never
// change a ramp's or a feedforward check's result, and the scatter's own fit is the saved fit.
// Run: npm test
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { bundle } from '../fix19/bundle.mjs';

const { mod: S, cleanup } = await bundle('ramp-review', [`export { fitScatter, premarkedExclusion } from './src/tuning/ScatterFit.tsx';`]);
after(cleanup);

const KS = 1.2;
const KV = 0.18;
const VB = 12.5;
const DT = 0.02;
const COLS = ['t', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'vx', 'vy', 'gz'];
const RADIUS = 13;
const EFF = 0.8;

/** A ramp of power 0.1 per second up to 0.7 on a plant with exactly KS and KV; `tailS` of coasting at zero power. */
function ramp(axis, tailS) {
  const rows = [];
  const row = (t, p, v) => {
    const left = axis === 'angular' ? -p : p;
    const lat = axis === 'lateral' ? -p : p;
    rows.push([t, left, lat, axis === 'angular' ? -p : lat, p, VB, axis === 'forward' ? v : 0, axis === 'lateral' ? v * EFF : 0, axis === 'angular' ? v / RADIUS : 0]);
  };
  let t = 0;
  let v = 0;
  for (; t <= 7; t += DT) {
    v = Math.max(0, (0.1 * t * VB - KS) / KV);
    row(t, 0.1 * t, v);
  }
  for (const end = t + tailS; t < end; t += DT) {
    v *= Math.exp(-DT / 1.5); // coasts to a stop over a few seconds
    row(t, 0, v);
  }
  return rows;
}
const TEST = { forward: 'RAMP_FORWARD', lateral: 'RAMP_LATERAL', angular: 'RAMP_ANGULAR' };
const run = (axis, tailS) => ({ test: TEST[axis], ok: true, values: {}, columns: COLS, rows: ramp(axis, tailS) });
const ctx = (profile) => ({ profile, drive: 'mecanum', localizer: 'pinpoint', known: { inPerTick: 0.01, 'kS.V': KS, 'kV.Vin': KV, wheelbaseIn: 12 } });
const PROFILES = ['kinetic', 'pedro3', 'measure', 'rr1'];
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not ${b}`);

/** The fit the page draws, and the result it saves with that plot's own starting exclusion. */
function page(r, c) {
  const s = analyzeRun(r, c).scatter;
  const exclude = S.premarkedExclusion(s.x, s.y, s.model);
  return { plot: S.fitScatter(s.x, s.y, exclude, s.model), saved: analyzeRun(r, c, exclude) };
}

test('forward ramp: kS and kV come back exactly with 20 s of review after it', () => {
  for (const p of PROFILES.filter((x) => x !== 'rr1')) {
    for (const tail of [0, 0.5, 1, 20]) {
      const a = analyzeRun(run('forward', tail), ctx(p));
      near(a.canon['kS.V'], KS, 1e-9, `${p} kS, ${tail} s`);
      near(a.canon['kV.Vin'], KV, 1e-9, `${p} kV, ${tail} s`);
    }
  }
});

test('every ramp and profile: the review rows change nothing', () => {
  for (const axis of ['forward', 'lateral', 'angular']) {
    for (const p of PROFILES) {
      const alone = analyzeRun(run(axis, 0), ctx(p));
      const waited = analyzeRun(run(axis, 20), ctx(p));
      assert.equal(alone.ok, true, `${axis} ${p}: ${alone.reason}`);
      assert.deepEqual(waited.values, alone.values, `${axis} ${p}`);
      assert.deepEqual(waited.canon, alone.canon, `${axis} ${p}`);
      assert.deepEqual(waited.notes, alone.notes, `${axis} ${p}`);
    }
  }
});

test('the plotted fit is the saved fit', () => {
  for (const p of PROFILES) {
    const { plot, saved } = page(run('forward', 20), ctx(p));
    near(plot.intercept, saved.canon['kS.V'], 1e-12, `${p} kS`);
    near(plot.slope, saved.canon['kV.Vin'], 1e-12, `${p} kV`);
    assert.equal(plot.n, saved.values[0].n, `${p} points`);
  }
  const lat = page(run('lateral', 20), ctx('kinetic'));
  near(lat.plot.slope, lat.saved.canon.strafeEfficiency, 1e-12, 'lateral');
  near(lat.plot.slope, EFF, 1e-9, 'lateral truth');
  const ang = page(run('angular', 20), ctx('kinetic'));
  near(ang.plot.slope, ang.saved.canon.turnRadiusIn, 1e-12, 'angular');
  near(ang.plot.slope, RADIUS, 1e-9, 'angular truth');
});

test('a feedforward check that ends at its time cap ignores the review rows (their reference acceleration is stale)', () => {
  const kA = 0.03;
  const check = (tailS) => {
    const rows = [];
    let v = 0;
    let t = 0;
    for (; t < 2; t += DT) {
      const a = t < 1 ? 40 : -40;
      v += a * DT;
      const p = (KS + KV * v + kA * a) / VB;
      rows.push([t, p, p, p, p, VB, v, a, v]);
      if (t > 1.5) break; // the cap comes while it slows down
    }
    const last = rows.at(-1);
    for (const end = t + tailS; t < end; t += DT) rows.push([t, 0, 0, 0, 0, VB, last[6], last[7], (v *= 0.98)]);
    return { test: 'FF_CHECK', ok: true, values: {}, columns: ['t', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'rv', 'ra', 'mv'], rows };
  };
  const { plot, saved } = page(check(20), ctx('kinetic'));
  near(saved.canon['kA.Vin2'], kA, 1e-9, 'kA');
  near(plot.slope, kA, 1e-9, 'plotted kA');
});
