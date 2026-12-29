// The first-run setup card's rules (src/lib/firstRun.ts): only a new profile sees it, and its steps follow real state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// lib/ipc.ts reads window when it loads.
globalThis.window ??= globalThis;
const { firstRunAtStart, setupSteps } = await import('../src/lib/firstRun.ts');

const none = { project: false, library: false, robot: false, simRunning: false, sim: false };
const done = (choice, facts) => setupSteps(choice, { ...none, ...facts }).map((s) => s.done);

test('a new profile sees the card; an updated one, or one without storage, does not', () => {
  assert.equal(firstRunAtStart(null, []), 'new');
  assert.equal(firstRunAtStart(null, ['someOtherKey']), 'new');
  assert.equal(firstRunAtStart(null, ['kinetic.connection']), 'done');
  assert.equal(firstRunAtStart(null, null), 'done');
});

test('the saved state wins, so it stays dismissed and keeps the choice', () => {
  for (const s of ['new', 'code', 'template', 'simulator', 'done']) assert.equal(firstRunAtStart(s, ['kinetic.connection', 'kinetic.firstRun']), s);
  assert.equal(firstRunAtStart('junk', ['kinetic.firstRun']), 'done');
});

test('steps: robot code', () => {
  assert.deepEqual(done('code', {}), [false, false, false]);
  assert.deepEqual(done('code', { project: true }), [true, false, false]);
  assert.deepEqual(done('code', { project: true, library: true }), [true, true, false]);
  assert.deepEqual(done('code', { robot: true }), [true, true, true]);
});

test('a folder that is not an FTC project does not count, and the step says what to look for', () => {
  const [step] = setupSteps('code', { ...none, wrongFolder: true });
  assert.equal(step.done, false);
  assert.match(step.label, /not an FTC project/);
  assert.doesNotMatch(setupSteps('code', none)[0].label, /not an FTC project/);
  const card = fs.readFileSync(path.join(import.meta.dirname, '../src/dashboard/FirstRunCard.tsx'), 'utf8');
  assert.match(card, /isFtcProject/, 'the card asks whether the folder is an FTC project');
});

test('steps: template and simulator', () => {
  // A folder without the library is not a project made from the template.
  assert.deepEqual(done('template', { project: true }), [false, false]);
  assert.deepEqual(done('template', { project: true, library: true }), [true, false]);
  assert.deepEqual(done('simulator', { simRunning: true }), [true, false]);
  assert.deepEqual(done('simulator', { sim: true }), [true, true]);
  // The simulator is not the team's robot.
  assert.deepEqual(done('code', { sim: true, simRunning: true }), [false, false, false]);
});

test('main.tsx loads the check before anything that saves a setting', () => {
  const main = fs.readFileSync(path.join(import.meta.dirname, '../src/main.tsx'), 'utf8');
  assert.deepEqual(main.match(/^import .*$/gm).slice(0, 2), ["import './lib/storageCopyStart';", "import './lib/firstRun';"]);
});
