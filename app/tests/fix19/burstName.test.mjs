// 1.9.0 fix (b1): the library's mechanism tests (Mechanism*.java) name the flywheel tests in their messages the way the
// app's cards do (Burst, Max speed, Exercise, Spin-down), never by their protocol ids, which stay unchanged in KINDS.
// Checked as text.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { readRepo } from './bundle.mjs';

const TUNING = 'robot/src/com/kinetic/tuning/';
const SRC = readdirSync(new URL(`../../../${TUNING}`, import.meta.url))
  .filter((f) => /^Mechanism\w+\.java$/.test(f)).map((f) => readRepo(TUNING + f)).join('\n');
const strings = (src) => [...src.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);

test('no message string says BURST', () => {
  const said = strings(SRC).filter((s) => /\bBURST\b/.test(s) && s !== 'BURST');
  assert.deepEqual(said, []);
  assert.match(SRC, /"Run Burst first: this check compares its feeds with the shot count\."/);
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
