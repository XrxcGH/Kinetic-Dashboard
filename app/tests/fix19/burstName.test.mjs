// 1.9.0 fix (b1): MechanismTests.java names the flywheel tests in its messages the way the app's cards do (Burst, Max
// speed, Exercise, Spin-down), never by their protocol ids, which stay unchanged in KINDS.  Checked as text.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readRepo } from './bundle.mjs';

const SRC = readRepo('robot/src/com/kinetic/tuning/MechanismTests.java');
const strings = (src) => [...src.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);

test('no message string says BURST, except the one a library test locks', () => {
  const said = strings(SRC).filter((s) => /\bBURST\b/.test(s) && s !== 'BURST');
  // MechanismChecksPhase2Test asserts "Run BURST first" (robot/test is outside this lane), so it stays until that test changes too
  assert.deepEqual(said, ['Run BURST first: this check compares its feeds with the shot count.']);
  assert.match(SRC, /"Burst needs setpoint, its Shot speed \(in "/);
  assert.match(SRC, /\(the Burst card suggests both\)/);
  assert.match(SRC, /did not count up during the burst/);
  // the other flywheel ids and STEP stay out of the messages too
  assert.deepEqual(strings(SRC).filter((s) => /\b(EXERCISE|MAX_SPEED|COAST|STEP)\b/.test(s) && !/^[A-Z_]+$/.test(s)), []);
  assert.match(SRC, /"Exercise needs exactly three speeds\."/);
});

test('the flywheel guards name the test as its card does; the ids and the lists stay', () => {
  const shown = SRC.slice(SRC.indexOf('String shown() {'), SRC.indexOf('String shown() {') + 400);
  for (const [id, name] of [['BURST', 'Burst'], ['MAX_SPEED', 'Max speed'], ['EXERCISE', 'Exercise'], ['COAST', 'Spin-down']]) {
    assert.ok(shown.includes(`if ("${id}".equals(kind)) return "${name}";`), id);
  }
  for (const msg of ['" runs on a flywheel"', '" needs the mentor power setting', '" spins the " + cfg.type', '" needs ticksPerUnit to turn "', '" holds a speed with your gains']) {
    assert.ok(SRC.includes(`shown() + ${msg}`), msg);
    assert.ok(!SRC.includes(`kind + ${msg}`), msg);
  }
  assert.match(SRC, /"MAX_SPEED", "EXERCISE", "BURST", "COAST"\)\);/, 'KINDS unchanged');
  assert.match(SRC, /super\(o, "BURST"\);/);
});
