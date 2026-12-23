// The Trajectory card's solver, checked against a small projectile integration of its own (midpoint method, fine step).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exitSpeed, impliedEfficiency, MODEL_DEFAULTS, solveSpeed, tpsFor } from '../../src/tuning/trajectory.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const G = 386.09;

/** Height and vertical speed when a ball launched at `v` is `x` inches out; null when it hits the floor first. */
function fly(m, v, x) {
  const k = m.drag ? m.dragK : 0;
  const acc = (vx, vy) => [-k * Math.hypot(vx, vy) * vx, -G - k * Math.hypot(vx, vy) * vy];
  const h = 0.0005;
  const a = (m.launchAngleDeg * Math.PI) / 180;
  let [px, py, vx, vy] = [0, m.exitHeightIn, v * Math.cos(a), v * Math.sin(a)];
  while (py >= 0) {
    const [ax, ay] = acc(vx, vy);
    const [mx, my] = [vx + (ax * h) / 2, vy + (ay * h) / 2];
    const [bx, by] = acc(mx, my);
    if (px + mx * h >= x) return { y: py + ((x - px) / mx) * my, vy };
    px += mx * h;
    py += my * h;
    vx += bx * h;
    vy += by * h;
  }
  return null;
}

/** The exit speed whose ball is at the target height at `x`, found by scanning; NaN when a basket's ball still climbs. */
function reference(m, x) {
  let lo = 0;
  let hi = 0;
  for (let v = 20; v <= 1600 && !hi; v += 20) {
    if ((fly(m, v, x)?.y ?? -1) >= m.targetHeightIn) hi = v;
    else lo = v;
  }
  if (!hi) return NaN;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if ((fly(m, mid, x)?.y ?? -1) >= m.targetHeightIn) hi = mid;
    else lo = mid;
  }
  return m.opening === 'horizontal' && fly(m, hi, x).vy >= 0 ? NaN : hi;
}

const DISTANCES = [24, 28, 36, 48, 60, 72, 84, 96, 108, 120, 132, 144];

for (const opening of ['horizontal', 'vertical'])
  for (const drag of [false, true])
    test(`${opening === 'horizontal' ? 'Basket' : 'Window'}, ${drag ? 'with' : 'without'} air drag: the needed speed is the one a simulated ball needs, 24 to 144 in`, () => {
      const m = { ...MODEL_DEFAULTS, opening, drag };
      let solved = 0;
      for (const x of DISTANCES) {
        const want = reference(m, x);
        const got = solveSpeed(m, x);
        assert.equal(Number.isFinite(got), Number.isFinite(want), `${x} in: solver ${got}, simulation ${want}`);
        if (!Number.isFinite(want)) continue;
        solved++;
        assert.ok(Math.abs(got - want) < want * 0.01, `${x} in: solver ${got}, simulation ${want}`);
        // Calibrate from table: a row measured at the needed speed gives the efficiency back.
        assert.ok(Math.abs(impliedEfficiency(m, x, tpsFor(m, want)) - m.efficiency) < 0.01, `${x} in: efficiency`);
        assert.ok(Math.abs(exitSpeed(m, tpsFor(m, got)) - got) < 1e-6);
      }
      assert.ok(solved >= 6, `${solved} distances have an answer`);
    });

test('a basket too close to come down into has no answer, and neither has one out of reach', () => {
  for (const drag of [false, true]) {
    const m = { ...MODEL_DEFAULTS, opening: 'horizontal', drag };
    assert.ok(Number.isNaN(solveSpeed(m, 36)), 'the ball would pass the height on its way up');
    assert.ok(Number.isNaN(impliedEfficiency(m, 36, 1100)), 'so such a row does not count for the calibration');
    assert.ok(Number.isNaN(solveSpeed({ ...m, launchAngleDeg: 20 }, 60)));
  }
});

test('the card says Not reachable, on two lines rather than cut', () => {
  const src = fs.readFileSync(path.join(APP, 'src/widgets/special/TrajectoryWidget.tsx'), 'utf8');
  assert.match(src, /<span style=\{\{ whiteSpace: 'normal' \}\}>Not reachable<\/span>/);
  assert.doesNotMatch(src, /Too far/);
});
