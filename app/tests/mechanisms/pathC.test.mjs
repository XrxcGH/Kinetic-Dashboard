// Path C library forms: which argument holds which gain in each
// SolversLib and FTCLib form, ArmFeedforward in radians with kCos, the Motor coefficients from a typed max ticks/s,
// the MotorEx max ticks/s read from source, the InterpLUT note, the NextFTC v2 gate (off by default), and the path C
// target definitions in java/ownedValues.ts written through the shared writer (electron/lib/javaPatterns.ts).  Synthetic setups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GOBILDA_PRESETS,
  LUT_EXPORT_NOTE,
  NEXTFTC_V2_VERIFIED,
  buildPathCForm,
  catalogMaxTicks,
  findMotorExMaxTicks,
  motorCoefficient,
  pathCCopyText,
  pathCForms,
  pathCLibraries,
  perRadian,
  presetMaxTicks,
} from '../../src/mechanisms/pathC.ts';
import { pathCTargetEdits } from '../../src/mechanisms/java/ownedValues.ts';
import { checkTargetEdits } from '../../electron/lib/javaPatternShapes.ts';
import { applyTargetEdits } from '../../electron/lib/javaPatterns.ts';
import { exampleArm, exampleFlywheel, exampleLift } from './codegenExamples.mjs';

const names = (form, i = 0) => form.calls[i].args.map((a) => a.name);
/** A form's values by argument name, omitted and unknown values left out. */
const formValues = (form) => Object.fromEntries(form.calls.flatMap((c) => c.args.filter((a) => !a.omitted && a.value != null).map((a) => [a.name, a.value])));
const close = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≈ ${b}`);

test('each form puts each gain in the library\'s argument order', () => {
  const lift = exampleLift();
  const arm = exampleArm();
  const fly = exampleFlywheel();
  const lib = { library: 'solverslib' };
  assert.deepEqual(names(buildPathCForm('elevatorFF', lift, lib)), ['kS', 'kG', 'kV', 'kA']);
  assert.deepEqual(names(buildPathCForm('armFF', arm, lib)), ['kS', 'kCos', 'kV', 'kA']);
  assert.deepEqual(names(buildPathCForm('simpleFF', fly, lib)), ['kS', 'kV', 'kA']);
  assert.deepEqual(names(buildPathCForm('pidf', lift, lib)), ['kP', 'kI', 'kD', 'kF']);
  const velo = buildPathCForm('motorVelocity', fly, { library: 'ftclib', maxTicksPerSecond: 2800 });
  assert.deepEqual(names(velo, 0), ['kP', 'kI', 'kD']);
  assert.deepEqual(names(velo, 1), ['kS', 'kV', 'kA']);
  assert.deepEqual(velo.calls.map((c) => c.pattern), ['setVeloCoefficients', 'setFeedforwardCoefficients']);
  assert.deepEqual(names(buildPathCForm('motorPosition', lift, { library: 'ftclib' })), ['kP']);

  // the elevator form keeps the volt gains in the mechanism's unit (inches) by default
  const ev = formValues(buildPathCForm('elevatorFF', lift, lib));
  assert.deepEqual(ev, { kS: 0.14, kG: 0.62, kV: 0.31 }); // kA 0 is left out (the three-argument overload fits too)
  const ef = buildPathCForm('elevatorFF', lift, lib);
  assert.equal(ef.sample, 'ElevatorFeedforward feedforward = new ElevatorFeedforward(0.14, 0.62, 0.31);');
  // a left-out kA says so, because Kinetic does not write a kA the team's code may still pass
  assert.ok(ef.notes.some((n) => n.startsWith('kA is 0, so it is left out')), ef.notes.join(' | '));
  assert.ok(!buildPathCForm('armFF', arm, lib).notes.some((n) => n.startsWith('kA is 0')));
  assert.match(ef.unitsLabel, /in\/s/);
  // power at 12 V and encoder ticks: ÷ 12, and ÷ ticks per inch for kV
  const et = formValues(buildPathCForm('elevatorFF', lift, { library: 'solverslib', output: 'power', measure: 'ticks' }));
  close(et.kS, 0.14 / 12);
  close(et.kG, 0.62 / 12);
  close(et.kV, 0.31 / 112.4 / 12);
});

test('forms offered per mechanism type', () => {
  assert.deepEqual(pathCForms(exampleLift(), 'solverslib'), ['elevatorFF', 'pidf', 'motorPosition']);
  assert.deepEqual(pathCForms({ ...exampleLift(), gains: { ...exampleLift().gains, gravity: 'NONE' } }, 'ftclib'), ['elevatorFF', 'simpleFF', 'pidf', 'motorPosition']);
  assert.deepEqual(pathCForms(exampleArm(), 'ftclib'), ['armFF', 'pidf', 'motorPosition']);
  assert.deepEqual(pathCForms(exampleFlywheel(), 'ftclib'), ['simpleFF', 'pidf', 'motorVelocity']);
  assert.deepEqual(pathCForms({ type: 'servo', gains: exampleLift().gains }, 'ftclib'), []);
});

test('ArmFeedforward takes radians: kV and kA × 180/π from degrees, kCos is kG, and the calculate note', () => {
  const arm = exampleArm();
  const f = buildPathCForm('armFF', arm, { library: 'solverslib' });
  const v = formValues(f);
  close(v.kS, 0.18);
  close(v.kCos, 0.95);
  close(v.kV, 0.021 * 180 / Math.PI);
  close(v.kA, 0.0009 * 180 / Math.PI);
  assert.equal(f.calls[0].args[1].gain, 'kG');
  assert.match(f.unitsLabel, /rad\/s/);
  assert.deepEqual(f.problems, []);
  // the angle note: (ticks - horizontal) / ticks per radian = 7.7 × 180/π
  assert.ok(f.notes.some((n) => n.includes('(ticks - 693) / 441.178')), f.notes.join(' | '));
  // revolutions: ÷ 2π; power at 12 V: ÷ 12
  close(perRadian(1, 'kV', 'rev'), 1 / (2 * Math.PI));
  assert.equal(perRadian(0.5, 'kS', 'deg'), 0.5);
  const p = formValues(buildPathCForm('armFF', arm, { library: 'ftclib', output: 'power' }));
  close(p.kCos, 0.95 / 12);
  // an arm in ticks cannot be converted to radians; no gravity term means kCos 0
  const ticks = buildPathCForm('armFF', { ...arm, units: 'ticks', ticksPerUnit: 1 }, { library: 'solverslib' });
  assert.equal(ticks.calls[0].args[2].value, null);
  assert.match(ticks.problems.join(' '), /degrees or revolutions/);
  const flat = formValues(buildPathCForm('armFF', { ...arm, gains: { ...arm.gains, gravity: 'NONE' } }, { library: 'solverslib' }));
  assert.equal(flat.kCos, 0);
});

test('FTCLib Motor coefficients come from the typed max ticks/s: volt gain × N ÷ 12, per tick', () => {
  const fly = exampleFlywheel();
  const f = buildPathCForm('motorVelocity', fly, { library: 'ftclib', maxTicksPerSecond: 2800 });
  const v = formValues(f);
  close(v.kS, 0.12 * 2800 / 12);
  close(v.kV, 0.0042 * 2800 / 12);
  close(v.kA, 0.0006 * 2800 / 12);
  close(v.kP, 0.004 * 2800 / 12);
  assert.equal(f.maxTicksPerSecond, 2800);
  assert.match(f.conversion, /N = 2800/);
  assert.equal(f.sample.split('\n').length, 2);
  assert.match(f.sample, /^motor\.setVeloCoefficients\(0\.933333, 0, 0\);\nmotor\.setFeedforwardCoefficients\(28, 0\.98, 0\.14\);$/);
  // another max ticks/s scales every value
  close(formValues(buildPathCForm('motorVelocity', fly, { library: 'ftclib', maxTicksPerSecond: 1400 })).kV, 0.0042 * 1400 / 12);
  // a roller in revolutions: ÷ ticks per revolution too
  close(motorCoefficient(0.5, 'kV', 28, 2800), 0.5 / 28 * 2800 / 12);
  // without a max ticks/s: no values and a problem that asks for it
  const none = buildPathCForm('motorVelocity', fly, { library: 'ftclib' });
  assert.deepEqual(formValues(none), {});
  assert.match(none.problems.join(' '), /max ticks\/s/);
  // position: kP ÷ ticks per unit ÷ 12, power per tick
  close(formValues(buildPathCForm('motorPosition', exampleLift(), { library: 'ftclib' })).kP, 0.9 / 112.4 / 12);
  // FTCLib's note says it is unmaintained; SolversLib's does not
  assert.ok(f.notes.some((n) => /2\.1\.1/.test(n)));
  assert.ok(!buildPathCForm('motorVelocity', fly, { library: 'solverslib', maxTicksPerSecond: 2800 }).notes.some((n) => /2\.1\.1/.test(n)));
});

test('max ticks/s: GoBILDA presets, the catalog default, and the MotorEx construction read from source', () => {
  close(presetMaxTicks('RPM_312'), 537.6 * 312 / 60);
  close(presetMaxTicks('BARE'), 2800);
  assert.equal(presetMaxTicks('NONE'), null);
  assert.equal(Object.keys(GOBILDA_PRESETS).length, 11);
  const catalog = [{ id: 'm1', vendor: 'Acme', model: 'Test 1:1', freeRpm: 6000, encoderCountsPerRev: 28, nominalVolts: 12 }];
  assert.deepEqual(catalogMaxTicks({ physics: { motor: 'm1' } }, catalog), { value: 2800, source: 'catalog', from: 'Acme Test 1:1' });
  assert.equal(catalogMaxTicks({ physics: { motor: null } }, catalog), null);
  assert.equal(catalogMaxTicks({ physics: { motor: null, motorOther: { freeRpm: 300, encoderCountsPerRev: 560, source: 'typed' } } }).value, 2800);

  const java = [
    'public class Shooter {',
    '    // MotorEx old = new MotorEx(hardwareMap, "shooter", Motor.GoBILDA.RPM_1620);',
    '    MotorEx shooter;',
    '    void init(HardwareMap hardwareMap) {',
    '        shooter = new MotorEx(hardwareMap, "shooter", Motor.GoBILDA.BARE);',
    '        intake = new MotorEx(hardwareMap, "intake", 145.6, 1150);',
    '        lift = new Motor(hardwareMap, "lift", GoBILDA.RPM_312);',
    '        other = new MotorEx(hardwareMap, NAME, Motor.GoBILDA.BARE);',
    '    }',
    '}',
  ].join('\n');
  const all = findMotorExMaxTicks(java);
  assert.deepEqual(all.map((f) => [f.name, Math.round(f.value), f.how, f.line]), [
    ['shooter', 2800, 'GoBILDA.BARE', 5],
    ['intake', 2791, 'CPR 145.6 and RPM 1150', 6],
    ['lift', 2796, 'GoBILDA.RPM_312', 7],
  ]);
  assert.deepEqual(findMotorExMaxTicks(java, 'intake').map((f) => f.name), ['intake']);
  const kotlin = 'class Shooter(hw: HardwareMap) {\n  val flywheel = MotorEx(hw, "flywheel", Motor.GoBILDA.BARE)\n}\n';
  assert.deepEqual(findMotorExMaxTicks(kotlin, 'flywheel').map((f) => [f.value, f.line]), [[2800, 2]]);
});

test('the InterpLUT export note', () => {
  assert.match(LUT_EXPORT_NOTE, /lut\.add\(x, y\)/);
  assert.match(LUT_EXPORT_NOTE, /createLUT\(\)/);
  assert.match(LUT_EXPORT_NOTE, /strictly inside/);
});

test('NextFTC v2 forms stay behind the flag, which is off by default', () => {
  assert.equal(NEXTFTC_V2_VERIFIED, false);
  assert.deepEqual(pathCLibraries(), ['solverslib', 'ftclib']);
  assert.deepEqual(pathCLibraries(true), ['solverslib', 'ftclib', 'nextftc']);
  const f = buildPathCForm('nextPosition', exampleLift(), { library: 'nextftc' });
  assert.equal(f.unverified, true);
  assert.ok(f.problems.length > 0);
  // the builder steps are builderCall shapes, which the writer always answers with the text to type
  const edits = pathCTargetEdits(f, { file: 'TeamCode/src/main/java/org/example/Lift.java', classChain: ['Lift'], variable: 'positionConstants' });
  assert.ok(edits.length > 0 && edits.every((e) => e.shape.kind === 'builderCall'));
});

test('copy text names the form, the library, and the units', () => {
  const t = pathCCopyText('arm', buildPathCForm('armFF', exampleArm(), { library: 'solverslib', variable: 'armFF' }));
  assert.match(t, /^\/\/ arm: Arm feedforward \(radians\), SolversLib \(Radians: /);
  assert.match(t, /\nArmFeedforward armFF = new ArmFeedforward\(0\.18, 0\.95, 1\.20321, 0\.0515662\);\n$/);
});

test('path C target definitions write each value through the shared writer', () => {
  const file = 'TeamCode/src/main/java/org/example/Arm.java';
  const src = [
    'package org.example;',
    '',
    'public class Arm {',
    '    private final ArmFeedforward feedforward = new ArmFeedforward(0.1, 0.5, 1.0, 0.01);',
    '    private final PIDFController pidf = new PIDFController(0.01, 0, 0, 0);',
    '}',
    '',
  ].join('\n');
  const arm = exampleArm();
  const ff = buildPathCForm('armFF', arm, { library: 'solverslib' });
  const edits = checkTargetEdits(pathCTargetEdits(ff, { file, classChain: ['Arm'], variable: 'feedforward' }));
  assert.deepEqual(edits.map((e) => [e.id, e.shape.kind, e.shape.path?.[0]]), [
    ['armFF.kS', 'constructorArgs', { call: 'new ArmFeedforward', index: 0 }],
    ['armFF.kCos', 'constructorArgs', { call: 'new ArmFeedforward', index: 1 }],
    ['armFF.kV', 'constructorArgs', { call: 'new ArmFeedforward', index: 2 }],
    ['armFF.kA', 'constructorArgs', { call: 'new ArmFeedforward', index: 3 }],
  ]);
  const pid = buildPathCForm('pidf', arm, { library: 'solverslib', output: 'power', measure: 'ticks' });
  const pidEdits = checkTargetEdits(pathCTargetEdits(pid, { file, classChain: ['Arm'], variable: 'pidf' }));
  const { text, results } = applyTargetEdits(src, file, [...edits, ...pidEdits]);
  assert.deepEqual(results.map((r) => r.status), ['ok', 'ok', 'ok', 'ok', 'ok', 'unchanged', 'ok', 'unchanged']);
  assert.match(text, /new ArmFeedforward\(0\.18, 0\.95, 1\.20321, 0\.0515662\)/);
  assert.match(text, /new PIDFController\(0\.0004329, 0, 0\.0000108225, 0\)/);
  // a second run changes nothing
  const again = applyTargetEdits(text, file, [...edits, ...pidEdits]);
  assert.ok(again.results.every((r) => r.status === 'unchanged'));
  // lastWritten by value id: a value the student changed in code is kept by default
  const lw = { 'armFF.kS': 0.2 };
  const kept = applyTargetEdits(src, file, pathCTargetEdits(ff, { file, classChain: ['Arm'], variable: 'feedforward' }, lw));
  assert.equal(kept.results[0].status, 'yoursChanged');
  // the Motor setters go through INTEROP T25's patterns
  const velo = buildPathCForm('motorVelocity', exampleFlywheel(), { library: 'ftclib', maxTicksPerSecond: 2800 });
  const ve = pathCTargetEdits(velo, { file, classChain: ['Shooter'], variable: 'flywheel' });
  assert.deepEqual(ve.map((e) => [e.member, e.shape.kind, e.shape.receiver, e.shape.index]), [
    ['setVeloCoefficients', 'callArgs', 'flywheel', 0],
    ['setVeloCoefficients', 'callArgs', 'flywheel', 1],
    ['setVeloCoefficients', 'callArgs', 'flywheel', 2],
    ['setFeedforwardCoefficients', 'callArgs', 'flywheel', 0],
    ['setFeedforwardCoefficients', 'callArgs', 'flywheel', 1],
    ['setFeedforwardCoefficients', 'callArgs', 'flywheel', 2],
  ]);
  // assigned in a method: the PIDFController holder site is that method
  const inInit = pathCTargetEdits(pid, { file, classChain: ['Arm'], variable: 'pidf', method: 'init' });
  assert.deepEqual(inInit[0].shape.site, { at: 'assignment', method: 'init' });
});

test('a ticks-unit mechanism\'s conversion note does not divide by 1 tick per tick', () => {
  const fly = exampleFlywheel(); // units: ticks
  assert.equal(fly.units, 'ticks');
  for (const id of ['simpleFF', 'pidf']) {
    const f = buildPathCForm(id, fly, { library: 'solverslib' });
    assert.match(f.conversion, /already per tick, so pass speeds in ticks\/s\./, id);
    assert.doesNotMatch(f.conversion, /ticks per tick/, id);
  }
  // a mechanism in inches still names its conversion
  assert.match(buildPathCForm('elevatorFF', exampleLift(), { library: 'solverslib', measure: 'ticks' }).conversion, /divided by 112\.4 ticks per in/);
});
