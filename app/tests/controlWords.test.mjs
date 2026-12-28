// 1.9.1 wave 2, small wording fixes from the visual audit (section "Controls that are easy to misread"):
//   C2   Zero here asks to confirm only when it would replace a reference point (the app's confirm dialog, one
//        sentence saying what moves; Escape cancels); the first one is set with no dialog (user, 2026-12-17)
//   C3   one name, Zero here, for the Field card's tool and the Odometry card's button (the same action)
//   C6   the graph's Pause is Freeze (Unfreeze to go back), and so is the Live log's
//   C7   the paused Auto tabs chip has a Resume button that turns automatic switching back on at once
//   C12  no bare round marks beside the OpMode list or a chooser: a word, or nothing
// Saved layouts keep working: no config field, topic, or protocol message is renamed, only words people read.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

/** The body of `start` up to the first `end` after it. */
function slice(text, start, end) {
  const at = text.indexOf(start);
  assert.ok(at >= 0, start);
  const to = text.indexOf(end, at);
  assert.ok(to > at, end);
  return text.slice(at, to);
}

// ------------------------------------------------------------------------------------------------ C2, C3

test('C2: the Zero here confirm is one sentence that says only the reference point is set', async () => {
  const { ZERO_HERE_CONFIRM } = await import('../src/widgets/special/fieldToolbar.ts');
  assert.equal(ZERO_HERE_CONFIRM.title, 'Zero here?');
  assert.equal(ZERO_HERE_CONFIRM.okLabel, 'Zero here');
  const m = ZERO_HERE_CONFIRM.message;
  assert.equal((m.match(/[.!?](\s|$)/g) ?? []).length, 1, 'one sentence');
  assert.match(m, /^The reference point is set to where the robot is now;/);
  assert.match(m, /the robot's pose does not change\.$/);
});

test('C2: the Field card asks only before it replaces its reference, then reads the pose of that moment', () => {
  const tsx = read('src/widgets/special/FieldWidget.tsx');
  const fn = slice(tsx, '  async function zeroHere() {', '\n  }\n');
  const ask = fn.indexOf('if (config.reference && !(await askConfirm(ZERO_HERE_CONFIRM))) return;');
  assert.ok(ask > 0, 'asks with the shared confirm only when a reference point exists');
  assert.equal((fn.match(/askConfirm\(/g) ?? []).length, 1, 'no other dialog: the first Zero here sets it at once');
  assert.ok(fn.indexOf('const pose = posed();') > ask, 'the pose is read after OK');
  assert.ok(fn.indexOf('setConfig({ reference:') > ask);
  assert.match(tsx, /fieldToolList\(\{\n[\s\S]*?\n {4}zeroHere,\n[\s\S]*?\n {2}\}\);/);
  const tools = read('src/widgets/special/fieldToolList.ts');
  assert.match(tools, /label: 'Zero here',/);
  assert.match(tools, /onClick: \(\) => void zeroHere\(\),/);
  // Clear ref forgets it at once (nothing to undo is lost: the robot is not touched).
  assert.match(tools, /key: 'clearRef'/);
});

test('C2, C3: the Odometry card says Zero here, asks the same question, and keeps its saved config', () => {
  const tsx = read('src/widgets/special/DriveWidgets.tsx');
  assert.doesNotMatch(tsx, /Reset here/);
  assert.match(tsx, /<Icon name="crosshair" size=\{14\} \/> Zero here\n/);
  assert.match(tsx, /Press Zero here, push the robot along the tape, then read Moved\./);
  const fn = slice(tsx, '  const zeroHere = async () => {', '\n  };\n');
  const ask = fn.indexOf('if (ref && !(await askConfirm(ZERO_HERE_CONFIRM))) return;');
  assert.ok(ask > 0, 'asks only when it would replace the reference point');
  assert.equal((fn.match(/askConfirm\(/g) ?? []).length, 1, 'no other dialog: the first Zero here sets it at once');
  assert.ok(fn.indexOf('useRobot.getState().values[topic]') > ask, 'the pose is read after OK');
  // The saved field keeps its name and shape, so saved Odometry cards are unchanged.
  assert.match(fn, /setConfig\(\{ reference: \{ x: now\[0\], y: now\[1\], h: now\[2\] \?\? 0, travel: getTravel\(topic\) \} \}\);/);
  assert.match(tsx, /reference: \{ x: number; y: number; h: number; travel: number \} \| null;/);
  // The Autos page's odometry check uses the same word.
  const autos = read('src/pages/AutosPage.tsx');
  assert.doesNotMatch(autos, /Reset here/);
  assert.match(autos, /Zero here, push the robot along the tape/);
});

test("C3: the Mechanisms Save step's Zero here (a homing choice) is a different action and keeps its name", () => {
  assert.match(read('src/pages/mechanisms/SaveCards.tsx'), /'Zero here'\}/);
  for (const f of ['SaveCards', 'SaveStep']) assert.doesNotMatch(read(`src/pages/mechanisms/${f}.tsx`), /ZERO_HERE_CONFIRM/);
});

// ------------------------------------------------------------------------------------------------ C6

test('C6: the Live log freezes instead of pausing; replay and the Auto Builder timeline are not touched', () => {
  const tsx = read('src/pages/logs/LiveLog.tsx');
  assert.match(tsx, /\{paused \? 'Unfreeze' : 'Freeze'\}/);
  assert.match(tsx, /<Icon name="pause" size=\{12\} \/> Frozen\n/);
  assert.doesNotMatch(tsx, /'Resume'|'Pause'|> Paused/);
  const graphs = read('src/widgets/basic/GraphWidget.tsx');
  assert.match(graphs, /\{paused \? 'Unfreeze' : 'Freeze'\}/);
  assert.doesNotMatch(graphs, /Pause the graph|Resume the graph/);
});

// ------------------------------------------------------------------------------------------------ C7

test('C7: the paused Auto tabs chip shows Resume, which follows the robot again at once', () => {
  const tsx = read('src/pages/DashboardPage.tsx');
  const tools = slice(tsx, 'function DashTools(', '\nexport default function DashboardPage');
  // Shown only while paused, at every tools level (not tied to the label), named for what it resumes.
  assert.match(tools, /\{p\.autoPaused && \(\n\s+<button type="button" className="dash-stool dash-auto-resume fade-in" aria-label="Resume automatic tabs"[^>]*onClick=\{resume\}>\n\s+Resume\n/);
  assert.match(tools, /autoRef\.current\?\.querySelector\('input'\)\?\.focus\(\);/, 'the focus moves to the switch, not to the page');
  const resume = slice(tsx, '  const resumeAutoTabs = () => {', '\n  };\n');
  assert.match(resume, /useLayout\.setState\(\{ autoSwitchPausedKey: null \}\);/);
  assert.match(resume, /autoTabMode\(r\)/);
  assert.match(resume, /selectTab\(target\.id, false\);/, 'an automatic pick, so it does not pause again');
  assert.doesNotMatch(resume, /setAutoSwitch/, 'the Auto tabs setting itself is not written');
  assert.match(tsx, /onResumeAuto=\{resumeAutoTabs\}/);
  assert.match(tsx, /Tabs follow the robot again with Resume, or when the next OpMode starts or stops\./);
});

// ------------------------------------------------------------------------------------------------ C12

test('C12: a chooser has no round mark beside it (the control shows what the robot reports)', () => {
  const tsx = read('src/widgets/special/ChooserWidgets.tsx');
  assert.doesNotMatch(tsx, /sp-confirm|The robot uses|Nothing chosen yet/);
  // The value shown is the robot's own, and a send still reads out.
  assert.match(tsx, /const cur = .*robotValue\) \?\? \(typeof value === 'string' \? value : ''\);/);
  assert.match(tsx, /<span className="sr-only" role="status">\n\s+\{busy \? 'Sending to the robot' : ''\}/);
  assert.doesNotMatch(read('src/widgets/special/chooser.css'), /sp-confirm/);
});

test('C12: the OpMode state badge keeps its word or leaves the row, never a bare mark', () => {
  const tsx = read('src/widgets/basic/robot.tsx');
  assert.doesNotMatch(tsx, /markBadgeW|'mark'/);
  assert.match(tsx, /const badge = room - need - 8 >= wordBadgeW \? 'word' : room - need - 8 >= plainBadgeW \? 'plain' : 'hidden';/);
  assert.match(tsx, /\{badge === 'hidden' \? <span className="sr-only">\{stateWord\}<\/span> : stateWord\}/);
});
