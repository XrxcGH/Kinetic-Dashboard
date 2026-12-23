// FF_CHECK's turn variant (§3.6 "Angular kA, MOI"): the angular kA and the
// moment of inertia from the simulator's turn fixtures (DriveFixtures "drive-ff-check-turn-*", DrivePlant with a known
// kAAngular), the Kinetic-only order variant, its params and gate, and the robot.moiLbIn2 project write with its
// provenance.  The linear FF_CHECK stays as it was.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { driveIndex, loadDriveFixture, relErr } from './driveFixtures.mjs';
import { isFfTurn } from '../../src/pages/drivetuning/analyzeFfCheck.ts';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { FF_TURN, FF_TURN_TOO_OLD, ffTurnBlocked, isFfTurnVariant, spaceArea, spaceText, testParams, variantsFor } from '../../src/pages/drivetuning/testPlan.ts';
import { FF_TURN_VARIANT, RESULT_LABELS, stepVariants, testOrder } from '../../src/tuning/drive/order.ts';
import { moiEstimate, turnLeverIn } from '../../src/tuning/drive/estimators.ts';
import { kineticTargets } from '../../src/tuning/drive/profiles/kinetic.ts';
import { projectValuesFor, setProjectValues, targetsForKey } from '../../src/pages/drivetuning/applyModel.ts';

const INDEX = driveIndex().fixtures;
const turnFixtures = INDEX.filter((e) => e.test === 'FF_CHECK' && /turn/.test(e.file)).map((e) => loadDriveFixture(e.file));

/** The run as the page keeps it (TestRun). */
const runOf = (f) => ({ test: f.test, ok: f.result.ok, message: f.result.message, values: f.result.values, columns: f.columns, rows: f.rows });

/** What the earlier tests give: the plant's true kS, kV, and linear kA. */
const knownOf = (T) => ({ 'kS.V': T.kSVolts, 'kV.Vin': T.kVVoltsPerInPerS, 'kA.Vin2': T.kAVoltsPerInPerS2 });

test('the turn fixtures exist for mecanum (ideal and realistic) and tank, and report the turn', () => {
  assert.deepEqual(turnFixtures.map((f) => f.file).sort(), ['drive-ff-check-turn-dt20.json', 'drive-ff-check-turn-realistic-dt20.json', 'drive-ff-check-turn-tank-dt20.json']);
  for (const f of turnFixtures) {
    assert.equal(f.params.variant, 'turn', f.file);
    assert.equal(f.result.ok, true, f.file);
    assert.equal(f.result.values.variant, 'turn', f.file);
    assert.equal(f.result.values.passes.length, 4, f.file);
    assert.ok(Math.abs(f.result.values.leverIn - f.truth.turnRadiusIn) < 1e-6, `${f.file}: the lever is the plant's turn radius`);
    for (const c of ['pass', 'rv', 'ra', 'mv', 'rw', 'rwa', 'mw']) assert.ok(f.has(c), `${f.file} column ${c}`);
    assert.equal(isFfTurn(runOf(f)), true, f.file);
  }
});

test('the turn recovers the angular kA within 10% and the moment of inertia within 10% of the plant', () => {
  assert.equal(turnFixtures.length, 3);
  for (const f of turnFixtures) {
    const T = f.truth;
    const a = analyzeRun(runOf(f), { profile: 'kinetic', drive: T.drive, localizer: T.localizer, params: f.params, known: knownOf(T) });
    assert.ok(a.ok, `${f.file}: ${a.reason ?? ''}`);
    assert.ok(relErr(a.canon['kAAngular.Vin2'], T.kAAngularVoltsPerInPerS2) <= 0.1, `${f.file}: angular kA ${a.canon['kAAngular.Vin2']} vs ${T.kAAngularVoltsPerInPerS2}`);
    const massLb = f.params.project.robot.massLb;
    const truthMoi = (massLb * T.turnRadiusIn * T.turnRadiusIn * T.kAAngularVoltsPerInPerS2) / T.kAVoltsPerInPerS2;
    const moi = a.values.find((v) => v.key === 'moiLbIn2');
    assert.ok(moi, `${f.file}: the MOI value`);
    assert.equal(moi.units, 'lb·in²');
    assert.ok(relErr(moi.value, truthMoi) <= 0.1, `${f.file}: MOI ${moi.value} vs ${truthMoi}`);
    assert.deepEqual(a.produces, ['moi']);
    assert.ok(a.notes.some((n) => /RMS angular velocity error: .* as run, about .* with this kA/.test(n)), `${f.file}: before and after`);
    assert.equal(a.notes.filter((n) => /^Pass \d: RMS angular velocity error/.test(n)).length, 4, `${f.file}: one line per pass`);
  }
});

test('the turn says what it needs instead of guessing', () => {
  const f = turnFixtures.find((x) => x.file === 'drive-ff-check-turn-dt20.json');
  const T = f.truth;
  const ctx = { profile: 'kinetic', drive: T.drive, localizer: T.localizer, params: f.params };
  const noKv = analyzeRun(runOf(f), { ...ctx, known: {} });
  assert.equal(noKv.ok, false);
  assert.match(noKv.reason, /kS and kV/);
  const noKa = analyzeRun(runOf(f), { ...ctx, known: { ...knownOf(T), 'kA.Vin2': undefined } });
  assert.equal(noKa.ok, false);
  assert.match(noKa.reason, /kA from the linear feedforward check/);
  const noMass = analyzeRun(runOf(f), { ...ctx, params: { ...f.params, project: { version: 1, robot: { ...f.params.project.robot, massLb: undefined } } }, known: knownOf(T) });
  assert.equal(noMass.ok, false);
  assert.match(noMass.reason, /mass/);
  assert.ok(Number.isFinite(noMass.canon['kAAngular.Vin2']), 'the angular kA is still kept for a later run');
});

test('the linear FF_CHECK is unchanged: kA only, no turn columns, no MOI', () => {
  const f = loadDriveFixture('drive-ff-check-dt20');
  const T = f.truth;
  const run = runOf(f);
  assert.equal(isFfTurn(run, { params: f.params }), false);
  assert.equal(f.result.values.variant, undefined, 'the linear result has no variant key');
  assert.equal(f.has('rw'), false);
  const a = analyzeRun(run, { profile: 'kinetic', drive: T.drive, localizer: T.localizer, params: f.params, known: knownOf(T) });
  assert.ok(a.ok, a.reason ?? '');
  assert.deepEqual(a.produces, ['kA']);
  assert.deepEqual(a.values.map((v) => v.key), ['kA']);
  assert.equal('moiLbIn2' in a.canon, false);
});

test('the turn is an optional FF_CHECK variant in the Kinetic order only', () => {
  const ctx = { drive: 'mecanum', localizer: 'pinpoint' };
  assert.deepEqual(stepVariants({ ...ctx, profile: 'kinetic' }, 'FF_CHECK'), [FF_TURN_VARIANT]);
  assert.deepEqual(FF_TURN_VARIANT, { id: 'turn', needs: ['kS', 'kV', 'kA'], produces: ['moi'] });
  assert.equal(RESULT_LABELS.moi, 'the moment of inertia');
  for (const profile of ['rr1', 'rr05', 'pedro3', 'measure']) {
    assert.deepEqual(stepVariants({ ...ctx, profile }, 'FF_CHECK'), [], profile);
    assert.ok(!variantsFor('FF_CHECK', 'mecanum', profile).some((v) => v.id === FF_TURN), profile);
  }
  // Not a step of its own: the order lists FF_CHECK once, with the same needs and gives.
  const k = testOrder({ ...ctx, profile: 'kinetic' }).filter((s) => s.test === 'FF_CHECK');
  assert.equal(k.length, 1);
  assert.deepEqual([k[0].needs, k[0].produces], [['kS', 'kV'], ['kA']]);
  for (const drive of ['mecanum', 'tank']) {
    assert.deepEqual(variantsFor('FF_CHECK', drive, 'kinetic').map((v) => v.id), ['default', FF_TURN], drive);
  }
  assert.deepEqual(variantsFor('FF_CHECK', 'mecanum').map((v) => v.id), ['default'], 'without a profile, no order variant');
  assert.equal(isFfTurnVariant('FF_CHECK', FF_TURN), true);
  assert.equal(isFfTurnVariant('FF_CHECK', 'default'), false);
  assert.equal(isFfTurnVariant('RAMP_ANGULAR', FF_TURN), false);
});

test('the turn params carry the variant and start from the linear kA; the linear check still starts from 0', () => {
  const knowns = { 'kS.V': 1.2, 'kV.Vin': 0.18, 'kA.Vin2': 0.012 };
  const opts = { profile: 'kinetic', drive: 'mecanum' };
  const turn = testParams('FF_CHECK', {}, { ...opts, variant: FF_TURN }, knowns);
  assert.equal(turn.variant, 'turn');
  assert.equal(turn.passes, 4);
  assert.deepEqual(turn.feedforward, { kV: 0.18, kA: 0.012, kStatic: 1.2, units: 'volts' });
  const again = testParams('FF_CHECK', {}, { ...opts, variant: FF_TURN }, { ...knowns, 'kAAngular.Vin2': 0.02 });
  assert.equal(again.feedforward.kA, 0.02, 'an earlier angular kA is the better start');
  const linear = testParams('FF_CHECK', {}, opts, knowns);
  assert.equal(linear.variant, undefined);
  assert.deepEqual(linear.feedforward, { kV: 0.18, kA: 0, kStatic: 1.2, units: 'volts' });
  // A profile without the variant never sends "turn", even when asked.
  assert.equal(testParams('FF_CHECK', {}, { profile: 'rr1', drive: 'mecanum', variant: FF_TURN }, knowns).variant, undefined);
});

test('the turn is blocked on a library without it, and before the linear kA', () => {
  assert.equal(ffTurnBlocked({ libraryHasTurn: false, kALinear: 0.012 }), FF_TURN_TOO_OLD);
  assert.match(FF_TURN_TOO_OLD, /too old/);
  assert.match(FF_TURN_TOO_OLD, /Update Kinetic/);
  assert.match(ffTurnBlocked({ libraryHasTurn: true, kALinear: undefined }), /Needs kA/);
  assert.equal(ffTurnBlocked({ libraryHasTurn: true, kALinear: 0.012 }), null);
});

test("the turn's space is a circle of the robot's diagonal plus 12 in, not a lane", () => {
  const sp = spaceText('FF_CHECK', FF_TURN);
  assert.ok(sp.lines.some((l) => /diagonal plus 12 in/.test(l)), sp.lines.join(' | '));
  const area = spaceArea('FF_CHECK', FF_TURN, 200);
  assert.equal(area.lengthIn, area.widthIn, 'square, and the lane distance does not stretch it');
  assert.ok(area.lengthIn >= Math.hypot(18, 18) + 12, `${area.lengthIn} in`);
  assert.ok(spaceArea('FF_CHECK', 'default').lengthIn > area.lengthIn, 'the linear check keeps its lane');
});

test('moiLbIn2 is written to the project with provenance "measured"', () => {
  const t = targetsForKey(kineticTargets, 'moiLbIn2');
  assert.equal(t.length, 1);
  assert.deepEqual(t[0].measuredBy, ['FF_CHECK']);
  assert.equal(t[0].provenance, true);
  const values = projectValuesFor(kineticTargets, { moiLbIn2: 1234.5 });
  assert.deepEqual(values, [{ path: ['robot'], key: 'moiLbIn2', value: 1234.5, provenance: true }]);
  const project = setProjectValues({ version: 1, robot: { massLb: 30 } }, values);
  assert.equal(project.robot.moiLbIn2, 1234.5);
  assert.equal(project.robot.provenance.moiLbIn2, 'measured');
  assert.equal(project.robot.massLb, 30);
});

test('moiEstimate: I = m·r²·kA angular / kA linear, with refusals that say what to set', () => {
  const r = moiEstimate({ kALinear: 0.012, kAAngular: 0.02, massLb: 30, trackWidthIn: 14.5, wheelbaseIn: 13, tank: false });
  assert.equal(r.ok, true);
  assert.equal(r.leverIn, 13.75);
  assert.ok(Math.abs(r.moiLbIn2 - (30 * 13.75 * 13.75 * 0.02) / 0.012) < 1e-9);
  assert.ok(Math.abs(r.gyrationIn - Math.sqrt(r.moiLbIn2 / 30)) < 1e-12);
  assert.equal(moiEstimate({ kALinear: 0.012, kAAngular: 0.02, massLb: 30, trackWidthIn: 14, tank: true }).leverIn, 7);
  assert.equal(moiEstimate({ kALinear: 0.012, kAAngular: 0.02, massLb: 30, trackWidthIn: 0, tank: false, leverIn: 12 }).leverIn, 12, 'the robot’s lever wins');
  assert.match(moiEstimate({ kALinear: 0.012, kAAngular: 0.02, massLb: 0, trackWidthIn: 14, wheelbaseIn: 13, tank: false }).reason, /mass/);
  assert.match(moiEstimate({ kALinear: 0, kAAngular: 0.02, massLb: 30, trackWidthIn: 14, wheelbaseIn: 13, tank: false }).reason, /kA from the linear/);
  assert.match(moiEstimate({ kALinear: 0.012, kAAngular: 0.02, massLb: 30, trackWidthIn: 14, tank: false }).reason, /Wheelbase/);
  assert.match(moiEstimate({ kALinear: 0.012, kAAngular: 0, massLb: 30, trackWidthIn: 14, wheelbaseIn: 13, tank: false }).reason, /angular kA/);
  assert.ok(Number.isNaN(turnLeverIn(14, undefined, false)));
  assert.equal(turnLeverIn(14, undefined, true), 7);
});
