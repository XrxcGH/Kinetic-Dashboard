// RAMP_ANGULAR for the Kinetic follower, Pedro Pathing, and Measure only (DRIVE-TUNING-SPEC §3.5): the app fits the turn
// radius r (one wheel's surface speed against the turn rate) and writes the track width Kinetic's own drive turns with.
// Tank sides turn at ω × trackWidth / 2 (KineticDrivetrains.tank), so the track width is 2r; mecanum wheels turn at
// ω × (trackWidth + wheelbase) / 2 (KineticMecanum), so it is 2r − wheelbase, with the project's robot.wheelbaseIn.
// Checked against the simulator's known-truth fixtures (tests/fixtures/drive), with kS and kV from the matching forward
// ramp fitted as the page fits it (the points before the robot moved left out, as the card asks). Road Runner's track
// width is checked in driveTuningSteps.test.mjs and fixtures.test.mjs. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRun, column, fmtValue } from '../../src/pages/drivetuning/analyze.ts';
import { driveIndex, loadDriveFixture, relErr } from './driveFixtures.mjs';

/** Track width tolerance: fixtures.test.mjs TOL.trackWidth (DRIVE-TUNING-SPEC §8 2%; observed 1.6%, the 50 ms loop). */
const TOL_TRACK_WIDTH = 0.0175;

const runOf = (f) => ({ test: f.test, ok: f.result?.ok ?? true, message: f.result?.message ?? null, values: f.result?.values ?? {}, columns: f.columns, rows: f.rows });

/** kS and kV (volts, in/s) from the forward ramp recorded with the same robot and loop, as the page fits it. */
function forwardKnown(file, profile) {
  const F = loadDriveFixture(file.replace('ramp-angular', 'ramp-forward'));
  const run = runOf(F);
  const vx = column(run, 'vx');
  const standstill = vx.map((v) => !(v > 0.5));
  const a = analyzeRun(run, { profile, drive: F.truth.drive, localizer: F.truth.localizer, params: F.params, known: {} }, standstill);
  assert.ok(a.ok, `${F.file}: ${a.reason ?? ''}`);
  return { 'kS.V': a.canon['kS.V'], 'kV.Vin': a.canon['kV.Vin'] };
}

function angular(file, profile, known) {
  const f = loadDriveFixture(file);
  const T = f.truth;
  return { T, a: analyzeRun(runOf(f), { profile, drive: T.drive, localizer: T.localizer, params: f.params, known }) };
}

const NAMED = ['drive-ramp-angular-dt20.json', 'drive-ramp-angular-tank-dt20.json', 'drive-ramp-angular-realistic-dt20.json', 'drive-ramp-angular-tank-pinpoint-dt20.json'];

test('RAMP_ANGULAR for the Kinetic follower writes the track width Kinetic turns with (mecanum 2r − wheelbase, tank 2r)', () => {
  const all = driveIndex().fixtures.filter((x) => x.test === 'RAMP_ANGULAR').map((x) => x.file);
  for (const file of NAMED) assert.ok(all.includes(file), `${file} is in the fixture index`);
  assert.ok(all.length >= 6);
  for (const file of all) {
    const T = loadDriveFixture(file).truth;
    const { a } = angular(file, 'kinetic', { ...forwardKnown(file, 'kinetic'), wheelbaseIn: T.wheelbaseIn });
    assert.ok(a.ok, `${file}: ${a.reason ?? ''}`);
    const tw = a.canon.trackWidthIn;
    const e = relErr(tw, T.trackWidthIn);
    assert.ok(e <= TOL_TRACK_WIDTH, `${file}: ${tw} in vs the plant's ${T.trackWidthIn} in (${(100 * e).toFixed(2)}%)`);
    // The fit itself is the turn radius: (track + wheelbase) / 2 mecanum, track / 2 tank.
    const r = a.canon.turnRadiusIn;
    assert.ok(relErr(r, T.turnRadiusIn) <= TOL_TRACK_WIDTH, `${file}: turn radius ${r} in vs ${T.turnRadiusIn} in`);
    const expected = T.drive === 'tank' ? 2 * r : 2 * r - T.wheelbaseIn;
    assert.ok(Math.abs(tw - expected) < 1e-9, `${file}: track width from the turn radius`);
    // The written value is the track width, in inches; the scatter's slope is the turn radius.
    const v = a.values.find((x) => x.key === 'trackWidthIn');
    assert.ok(v, `${file}: a trackWidthIn value`);
    assert.equal(v.value, tw);
    assert.equal(v.units, 'in');
    assert.match(v.inches, /^turn radius /);
    assert.equal(a.scatter.slopeLabel, 'Turn radius');
    assert.equal(a.scatter.yLabel, 'Wheel speed (in/s)');
    assert.ok(a.produces.includes('trackWidth'));
    assert.ok(a.notes.some((n) => n.startsWith('Turn radius ')), `${file}: the turn radius note`);
    assert.ok(a.notes.includes(`Track width ${fmtValue(tw, 4)} in.`), `${file}: the track width note`);
    const mecNote = a.notes.find((n) => n.includes('(track width + wheelbase) / 2'));
    if (T.drive === 'mecanum') assert.ok(mecNote && /minus the wheelbase/.test(mecNote), `${file}: the mecanum note`);
    else assert.equal(mecNote, undefined, `${file}: no mecanum note on tank`);
  }
});

test('RAMP_ANGULAR for Pedro Pathing and Measure only follow the same rule as the Kinetic follower', () => {
  for (const file of NAMED) {
    const T = loadDriveFixture(file).truth;
    const known = { ...forwardKnown(file, 'kinetic'), wheelbaseIn: T.wheelbaseIn };
    const k = angular(file, 'kinetic', known).a;
    for (const profile of ['pedro3', 'measure']) {
      const { a } = angular(file, profile, known);
      assert.ok(a.ok, `${file} ${profile}: ${a.reason ?? ''}`);
      assert.equal(a.canon.trackWidthIn, k.canon.trackWidthIn, `${file} ${profile}: same track width as Kinetic`);
      assert.ok(relErr(a.canon.trackWidthIn, T.trackWidthIn) <= TOL_TRACK_WIDTH, `${file} ${profile}`);
      assert.equal(a.values.find((v) => v.key === 'trackWidthIn')?.value, a.canon.trackWidthIn);
      assert.equal(a.scatter.slopeLabel, 'Turn radius');
    }
  }
});

test('RAMP_ANGULAR on a mecanum robot refuses the track width without a wheelbase, but still shows the turn radius', () => {
  const file = 'drive-ramp-angular-dt20.json';
  const known = forwardKnown(file, 'kinetic');
  for (const profile of ['kinetic', 'pedro3', 'measure']) {
    for (const wheelbaseIn of [undefined, 0, -3, NaN]) {
      const { a } = angular(file, profile, wheelbaseIn === undefined ? known : { ...known, wheelbaseIn });
      assert.equal(a.ok, false, `${profile} ${wheelbaseIn}`);
      assert.match(a.reason, /Set the Wheelbase in the Auto Builder's Project settings \(Robot tab\) first/);
      assert.match(a.reason, /\(track width \+ wheelbase\) \/ 2/);
      assert.equal(a.values.length, 0);
      assert.equal(a.canon.trackWidthIn, undefined);
      assert.ok(a.notes.some((n) => /^Turn radius \d/.test(n)), `${profile}: the turn radius is still shown`);
      assert.equal(a.scatter?.slopeLabel, 'Turn radius');
    }
  }
  // A tank robot needs no wheelbase.
  const t = angular('drive-ramp-angular-tank-dt20.json', 'kinetic', forwardKnown('drive-ramp-angular-tank-dt20.json', 'kinetic')).a;
  assert.ok(t.ok, t.reason ?? '');
});

test('RAMP_ANGULAR on a mecanum robot refuses a wheelbase that leaves no track width', () => {
  const file = 'drive-ramp-angular-dt20.json';
  const known = forwardKnown(file, 'kinetic');
  for (const profile of ['kinetic', 'pedro3', 'measure']) {
    // The plant's turn radius is 13.75 in: a 28 in wheelbase is at least twice it.
    const { a } = angular(file, profile, { ...known, wheelbaseIn: 28 });
    assert.equal(a.ok, false, profile);
    assert.match(a.reason, /Wheelbase \(28 in\).*looks wrong/);
    assert.match(a.reason, /Project settings \(Robot tab\)/);
    assert.equal(a.values.length, 0);
    assert.ok(a.notes.some((n) => /^Turn radius \d/.test(n)));
  }
});

test('RAMP_ANGULAR for Road Runner is unchanged: the track width its kinematics turn with, no wheelbase needed', () => {
  const { T, a } = angular('drive-ramp-angular-dt20.json', 'rr1', { inPerTick: 0.0029684340043598417, 'kS.V': 1.2, 'kV.Vin': 0.18 });
  assert.ok(a.ok, a.reason ?? '');
  assert.equal(a.scatter.slopeLabel, 'Track width');
  assert.equal(a.canon.turnRadiusIn, undefined);
  assert.ok(Math.abs(a.canon.trackWidthIn - T.rrTrackWidthIn) <= 0.03 * T.rrTrackWidthIn);
  assert.ok(!a.notes.some((n) => n.includes('(track width + wheelbase) / 2')));
});
