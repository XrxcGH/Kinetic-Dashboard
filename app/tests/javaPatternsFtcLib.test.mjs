// The FTCLib and SolversLib writer patterns (INTEROP-SPEC §4.7 "Write to code" row and §6.8) as
// entries of electron/lib/ftclibPatterns.ts: setVeloCoefficients, setFeedforwardCoefficients,
// setPositionCoefficient, new PIDFController, and lut.add, in Java (FTCLib) and Kotlin (SolversLib).  The entries build
// ordinary TargetEdits, so they pass checkTargetEdits and source.writeTargets unchanged.  Synthetic fixtures only
// (tests/fixtures/ftclib, neutral names).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTargetEdits } from '../electron/lib/javaPatternShapes.ts';
import { applyTargetEdits } from '../electron/lib/javaPatterns.ts';
import { FTCLIB_PATTERNS, ftclibPattern, ftclibTarget } from '../electron/lib/ftclibPatterns.ts';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ftclib');
const read = (name) => fs.readFileSync(path.join(FIX, name), 'utf8').replace(/\r\n/g, '\n');
const JAVA = read('FtcLibShooter.java');
const KT = read('FtcLibShooter.kt');

const at = (o) => ({ file: 'FtcLibShooter.java', classChain: ['FtcLibShooter'], ...o });
/** Builds the edits with ftclibTarget, sends them through the IPC input check, then applies them. */
function run(src, edits, language = 'java') {
  return applyTargetEdits(src, language === 'kotlin' ? 'FtcLibShooter.kt' : 'FtcLibShooter.java', checkTargetEdits(edits), { language });
}

/** The new text must be the old text with exactly `from` replaced by `to` (once): only the value tokens changed. */
function onlyChanged(before, after, from, to) {
  assert.equal(before.split(from).length - 1, 1, `"${from}" occurs once in the fixture`);
  assert.equal(after, before.replace(from, to));
}

test('the five entries, with the names of INTEROP-SPEC §4.7, serve both FTCLib and SolversLib', () => {
  assert.deepEqual(FTCLIB_PATTERNS.map((p) => p.id), ['setVeloCoefficients', 'setFeedforwardCoefficients', 'setPositionCoefficient', 'pidfController', 'lutAdd']);
  for (const p of FTCLIB_PATTERNS) assert.deepEqual([...p.libraries], ['ftclib', 'solverslib']);
  assert.equal(ftclibPattern('pidfController').form, 'new PIDFController(kP, kI, kD, kF)');
  assert.equal(ftclibPattern('lutAdd').form, 'lut.add(x, y)');
  assert.throws(() => ftclibPattern('nope'), /No FTCLib pattern/);
});

test('ftclibTarget builds plain writer shapes; the lut.add key survives the IPC input check', () => {
  const velo = ftclibTarget('setVeloCoefficients', at({ receiver: 'flywheel', arg: 'kI', value: 0.04 }));
  assert.deepEqual(velo.shape, { kind: 'callArgs', receiver: 'flywheel', index: 1 });
  assert.equal(velo.member, 'setVeloCoefficients');
  const pidf = ftclibTarget('pidfController', at({ holder: 'armPid', arg: 'kF', value: 0.1 }));
  assert.deepEqual(pidf.shape, { kind: 'constructorArgs', site: { at: 'field' }, path: [{ call: 'new PIDFController', index: 3 }] });
  const lut = ftclibTarget('lutAdd', at({ receiver: 'lut', key: 36, arg: 'y', value: 0.55, id: 'row36' }));
  assert.equal(lut.member, 'add');
  assert.equal(lut.id, 'row36');
  const [checked] = checkTargetEdits([lut]);
  assert.deepEqual(checked.shape.match, { index: 0, value: 36 });
  assert.throws(() => ftclibTarget('lutAdd', at({ receiver: 'lut', key: 36, arg: 'x', value: 40 })), /y \(x is the row key\)/);
  assert.throws(() => ftclibTarget('lutAdd', at({ receiver: 'lut', arg: 'y', value: 1 })), /key/);
  assert.throws(() => ftclibTarget('setPositionCoefficient', at({ receiver: 'arm', arg: 'kD', value: 1 })), /must be kP/);
  assert.throws(() => ftclibTarget('pidfController', at({ arg: 'kP', value: 1 })), /holder/);
  assert.throws(() => checkTargetEdits([{ ...lut, shape: { ...lut.shape, match: { index: 0, value: 'a;b' } } }]), /match\.value/);
});

test('Java (FTCLib): the three motor setters write only their argument; comments stay', () => {
  const r = run(JAVA, [
    ftclibTarget('setVeloCoefficients', at({ receiver: 'flywheel', arg: 'kP', value: 0.7 })),
    ftclibTarget('setVeloCoefficients', at({ receiver: 'flywheel', arg: 'kD', value: 0.01 })),
    ftclibTarget('setFeedforwardCoefficients', at({ receiver: 'flywheel', arg: 'kA', value: 0.35 })),
    ftclibTarget('setPositionCoefficient', at({ receiver: 'arm', arg: 'kP', value: 0.06 })),
  ]);
  assert.deepEqual(r.results.map((x) => x.status), ['ok', 'ok', 'ok', 'ok'], JSON.stringify(r.results.map((x) => x.error)));
  assert.equal(r.results[0].after, '        flywheel.setVeloCoefficients(0.7, 0.03, 0.01); // velocity PID');
  assert.equal(r.results[3].current, '0.05');
  assert.equal(
    r.text,
    JAVA.replace('setVeloCoefficients(0.6, 0.03, 0)', 'setVeloCoefficients(0.7, 0.03, 0.01)')
      .replace('setFeedforwardCoefficients(0.92, 0.47, 0.3)', 'setFeedforwardCoefficients(0.92, 0.47, 0.35)')
      .replace('setPositionCoefficient(0.05)', 'setPositionCoefficient(0.06)'),
  );
});

test('Java (FTCLib): new PIDFController in a field; a constant argument is a reference and never written', () => {
  const r = run(JAVA, [
    ftclibTarget('pidfController', at({ holder: 'armPid', arg: 'kP', value: 0.025 })),
    ftclibTarget('pidfController', at({ holder: 'armPid', arg: 'kF', value: 0.1 })),
    ftclibTarget('pidfController', at({ holder: 'wristPid', method: 'FtcLibShooter', arg: 'kP', value: 0.02 })),
    ftclibTarget('pidfController', at({ holder: 'wristPid', method: 'FtcLibShooter', arg: 'kD', value: 0.003 })),
  ]);
  assert.deepEqual(r.results.map((x) => x.status), ['ok', 'ok', 'reference', 'ok']);
  assert.match(r.results[2].error, /WRIST_KP/);
  assert.ok(r.text.includes('private PIDFController armPid = new PIDFController(0.025, 0, 0.001, 0.1);'));
  assert.ok(r.text.includes('wristPid = new PIDFController(WRIST_KP, 0, 0.003, 0);'));
});

test('Java (FTCLib): lut.add rows are picked by x (24 matches 24, 36 matches 36.0); a second run changes nothing', () => {
  const edits = [
    ftclibTarget('lutAdd', at({ receiver: 'lut', key: 36, arg: 'y', value: 0.55 })),
    ftclibTarget('lutAdd', at({ receiver: 'lut', key: 24, arg: 'y', value: 0.44 })),
  ];
  const r = run(JAVA, edits);
  assert.deepEqual(r.results.map((x) => x.status), ['ok', 'ok']);
  assert.equal(r.results[0].before, '        lut.add(36.0, 0.52);');
  assert.equal(r.results[0].after, '        lut.add(36.0, 0.55);');
  assert.equal(r.text, JAVA.replace('lut.add(36.0, 0.52)', 'lut.add(36.0, 0.55)').replace('lut.add(24, 0.45)', 'lut.add(24, 0.44)'));
  const again = run(r.text, edits);
  assert.deepEqual(again.results.map((x) => x.status), ['unchanged', 'unchanged']);
  assert.equal(again.text, r.text);
});

test('Java (FTCLib): a missing row is missing, a repeated row is manual, and lut.add without a key is manual as before', () => {
  const missing = run(JAVA, [ftclibTarget('lutAdd', at({ receiver: 'lut', key: 30, arg: 'y', value: 0.5 }))]);
  assert.equal(missing.results[0].status, 'missing');
  assert.equal(missing.results[0].error, 'No call lut.add(...) with argument 1 = 30 in class FtcLibShooter');
  const twice = JAVA.replace('lut.add(48, 0.61);', 'lut.add(48, 0.61);\n        lut.add(48.0, 0.62);');
  const dup = run(twice, [ftclibTarget('lutAdd', at({ receiver: 'lut', key: 48, arg: 'y', value: 0.6 }))]);
  assert.equal(dup.results[0].status, 'manual');
  assert.match(dup.results[0].error, /is called 2 times/);
  assert.equal(dup.text, twice);
  const plain = run(JAVA, [at({ member: 'add', shape: { kind: 'callArgs', receiver: 'lut', index: 1 }, value: 0.5 })]);
  assert.equal(plain.results[0].status, 'manual');
  assert.equal(plain.results[0].error, 'lut.add(...) is called 3 times in class FtcLibShooter; Kinetic cannot tell which one counts');
});

test('Kotlin (SolversLib): the same entries write calls without new and lines without ;', () => {
  const kt = (o) => ({ ...at(o), file: 'FtcLibShooter.kt' });
  const r = run(
    KT,
    [
      ftclibTarget('setVeloCoefficients', kt({ receiver: 'flywheel', arg: 'kI', value: 0.04 })),
      ftclibTarget('setFeedforwardCoefficients', kt({ receiver: 'flywheel', arg: 'kS', value: 0.9 })),
      ftclibTarget('setPositionCoefficient', kt({ receiver: 'arm', arg: 'kP', value: 0.06 })),
      ftclibTarget('pidfController', kt({ holder: 'armPid', arg: 'kD', value: 0.002 })),
      ftclibTarget('lutAdd', kt({ receiver: 'lut', key: 36, arg: 'y', value: 0.55, comment: 'from the shot table' })),
    ],
    'kotlin',
  );
  assert.deepEqual(r.results.map((x) => x.status), ['ok', 'ok', 'ok', 'ok', 'ok'], JSON.stringify(r.results.map((x) => x.error)));
  assert.ok(r.text.includes('flywheel.setVeloCoefficients(0.6, 0.04, 0.0)'));
  assert.ok(r.text.includes('flywheel.setFeedforwardCoefficients(0.9, 0.47, 0.3)'));
  assert.ok(r.text.includes('arm.setPositionCoefficient(0.06)'));
  assert.ok(r.text.includes('private val armPid = PIDFController(0.02, 0.0, 0.002, 0.0)'), 'a val holding the controller: only its arguments change');
  assert.ok(r.text.includes('        // Kinetic: from the shot table\n        lut.add(36.0, 0.55)\n'));
  assert.equal(r.results[4].after, '        // Kinetic: from the shot table\n        lut.add(36.0, 0.55)');
  const again = run(r.text, [ftclibTarget('lutAdd', kt({ receiver: 'lut', key: 36, arg: 'y', value: 0.55 }))], 'kotlin');
  assert.equal(again.results[0].status, 'unchanged');
});

test('Kotlin (SolversLib): a PIDFController assigned in a method is manual in Kotlin; the companion object is static', () => {
  const kt = (o) => ({ ...at(o), file: 'FtcLibShooter.kt' });
  const r = run(
    KT,
    [
      ftclibTarget('pidfController', kt({ holder: 'armPid', method: 'init', arg: 'kP', value: 0.03 })),
      { ...kt({}), member: 'LAUNCH_KP', shape: { kind: 'staticField' }, value: 0.005 },
      { ...kt({}), member: 'MAX_RPM', shape: { kind: 'staticField' }, value: 5000 },
    ],
    'kotlin',
  );
  assert.deepEqual(r.results.map((x) => x.status), ['manual', 'ok', 'manual']);
  assert.match(r.results[0].error, /in Kotlin files yet/);
  assert.match(r.results[2].error, /compile-time constant/);
  onlyChanged(KT, r.text, 'LAUNCH_KP = 0.004', 'LAUNCH_KP = 0.005');
});
