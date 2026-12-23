// PUSH_LATERAL's strafe multiplier compares the sideways push with the forward one, so it needs inches per tick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';

const run = { test: 'PUSH_LATERAL', ok: true, values: { moved: true, distanceIn: 48, wheels: [-2000, 2000, 2000, -2000], pods: [] }, columns: null, rows: [] };
const ctx = (profile, known) => ({ profile, drive: 'mecanum', localizer: 'driveEncoders', typedDistanceIn: 48, known });

test('without inches per tick, no strafe multiplier is made up', () => {
  for (const profile of ['kinetic', 'rr05']) {
    const a = analyzeRun(run, ctx(profile));
    assert.equal(a.canon.strafeMultiplier, undefined, profile);
    assert.ok(!a.values.some((v) => /strafeMultiplier|LATERAL_MULTIPLIER/.test(v.key)), profile);
  }
});

test('with inches per tick, it is the measured ratio', () => {
  const a = analyzeRun(run, ctx('kinetic', { inPerTick: 0.03 }));
  assert.ok(Math.abs(a.canon.strafeMultiplier - 0.03 / a.canon.lateralInPerTick) < 1e-9);
  assert.ok(a.canon.strafeMultiplier > 1);
});
