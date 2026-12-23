// 1.9.0 fixes on the Mechanisms page: (b3) the Save checklist no longer says nothing was applied after Use these values;
// (b7) a run card shows only its own run's status; (b8) the quick steps' default volts move a lift or an arm.  The
// pure part (CharacterizePanel.tsx defaultStepVolts) runs from an esbuild bundle; the wiring is checked as text.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from './bundle.mjs';

let M;
let cleanup;
before(async () => {
  ({ mod: M, cleanup } = await bundle('mechpages', [`export { defaultStepVolts } from './src/pages/mechanisms/CharacterizePanel.tsx';`]));
});
after(() => cleanup?.());

test('b3: the Save checklist says only what it knows (the live gain rows), and how Use these values reaches the robot', () => {
  const src = read('src/pages/mechanisms/AfterSave.tsx');
  assert.doesNotMatch(src + read('src/pages/mechanisms/SaveStep.tsx'), /Nothing was applied live from this page this session/);
  assert.match(src, /'No gain was changed in a live gain row this session\. Gains set with Use these values or a fit go to the robot while the Tune step is open with Mechanism Tuning running, and Save writes them to your code\.'/);
});

test('b7: a card that did not run the last test puts a finished session back to Ready when it opens', () => {
  const src = read('src/pages/mechanisms/TestCard.tsx');
  assert.match(src, /const ended = session\.phase === 'done' \|\| session\.phase === 'stopped';/);
  assert.match(src, /useEffect\(\(\) => \{\n {4}if \(open && !owner && ended\) testSession\.reset\(\);\n {2}\}, \[open, owner, ended\]\);/);
  // the run itself stays with its card: reset() goes back to idle with no target, which the card store ignores
  assert.match(src, /if \(!owner \|\| s\.target\?\.kind !== 'mechanism'\) return;/);
  const core = read('src/robot/testSessionCore.ts');
  assert.match(core, /reset\(\) \{\n\s+if \(isTestActive\(state\)\) return;/, 'reset never stops a running test');
  assert.match(core, /fault: state\.fault/, 'a latched fault stays');
});

test('b8: a lift or an arm steps at 3.5 V by default (gravity and friction take about 2 V); the max stays 4 V', () => {
  assert.equal(M.defaultStepVolts('lift'), 3.5);
  assert.equal(M.defaultStepVolts('arm'), 3.5);
  assert.equal(M.defaultStepVolts('flywheel'), 4);
  assert.equal(M.defaultStepVolts('turret'), 2);
  assert.equal(M.defaultStepVolts('roller'), 2);
  const src = read('src/pages/mechanisms/CharacterizePanel.tsx');
  assert.match(src, /\{ key: 'volts', label: 'Volts', unit: 'V', default: defaultStepVolts\(k\.type\), min: 0\.5, max: spinning \? 6 : 4, step: 0\.1 \}/);
  for (const t of ['lift', 'arm']) assert.ok(M.defaultStepVolts(t) <= 4, `${t}: inside the max`);
});
