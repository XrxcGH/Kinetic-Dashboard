// 1.9.1 visual audit C1 and C9, guarded as source: one set of verbs for where a value goes, the same words in the same
// order everywhere, left to right: Try (live), Keep on robot, Write to code.  Send live, Save on robot (on these
// cards), and Save to robot are gone; Record row stays where it records a table row, and Revert stays where it undoes.
// The tuners' Remember (a note in the card's own history, not a place for the value) reads Add to tried sets.  The Shot
// table's Setup button reads Hardware.  Only the words change: what each button sends or saves is the same.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read, readRepo } from './fix19/bundle.mjs';

/** Asserts each label appears in `src`, in this order. */
function inOrder(src, labels, what) {
  let at = -1;
  for (const l of labels) {
    const i = src.indexOf(l, at + 1);
    assert.ok(i > at, `${what}: "${l}" after the label before it`);
    at = i;
  }
}

const OLD = /Send live|Save on robot|Save to robot/;

test('Shot table card: Record row, then Try (live), Keep on robot, and Write to code; Hardware; Revert and Restore rows under the rows', () => {
  const src = read('src/widgets/special/ShotTableWidget.tsx');
  const bar = src.slice(src.indexOf('<div className="sp-toolbar">'), src.indexOf('<ShotLive config='));
  inOrder(bar, ['/> Record row', '/> Try (live)', '/> Keep on robot', '/> Write to code', '/> Hardware'], 'Shot table toolbar');
  inOrder(src.slice(src.indexOf('<ShotLive config=')), ['/> Add row', '/> Copy as Java', '/> Revert', '/> Restore rows'], 'under the rows');
  for (const f of ['ShotTableWidget.tsx', 'ShotTableParts.tsx', 'ShotTableSettings.tsx', 'ShotSetupDialog.tsx', 'ShotBinsTable.tsx', 'ShotChart.tsx']) assert.doesNotMatch(read(`src/widgets/special/${f}`), OLD, f);
  assert.doesNotMatch(bar, /\/> Setup\b/);
  // the same actions behind the new words
  assert.match(bar, /onClick=\{\(\) => run\('send'\)\}[^>]*>\s*<Icon name="send" size=\{14\} \/> Try \(live\)/);
  assert.match(bar, /onClick=\{\(\) => run\('save'\)\}[^>]*>\s*<Icon name="save" size=\{14\} \/> Keep on robot/);
  assert.match(bar, /onClick=\{\(\) => setSetupOpen\(true\)\}/);
  assert.match(src, /chart it, try it live, keep it on the robot, and write it to code\./, 'the card description');
});

test('Tuner cards: Keep on robot, Write to code, then Add to tried sets (the gains try live as they change)', () => {
  const src = read('src/widgets/special/TunerWidgets.tsx');
  inOrder(src, ['/> Keep on robot', '/> Write to code', '/> Add to tried sets'], 'tuner gain row');
  assert.doesNotMatch(src, OLD);
  assert.doesNotMatch(src, /\/> Remember\b/);
  assert.match(src, /onClick=\{saveGains\}[^>]*>\s*<Icon name="save" size=\{14\} \/> Keep on robot/);
});

test('Tunables page: Revert all, Keep on robot, Write to code; the subtitle names the three steps in order', () => {
  const src = read('src/pages/TunablesPage.tsx');
  inOrder(src, ['} Revert all', '} Keep on robot', '} Write to code…'], 'Tunables header');
  for (const s of [src, read('src/pages/tunables/TunableRow.tsx'), read('src/pages/tunables/GroupSection.tsx'), read('src/pages/tunables/LiveGainsSection.tsx')]) assert.doesNotMatch(s, OLD);
  assert.match(src, /Try constants live, keep them on the robot, and write them back into your code\./);
  assert.match(src, /onClick=\{saveToRobot\}/, 'the same save action');
  // the sidebar hint for the page says the same
  assert.match(read('src/pages/index.ts'), /hint: 'Try constants live, keep them on the robot, and write them back into your code'/);
});

test('Shooter page shot session: the steps and the toasts use the three verbs', () => {
  const src = read('src/pages/shooter/ShotSession.tsx');
  assert.match(src, /then Try \(live\), Keep on robot, and Write to code\./);
  for (const s of [src, ...['ShotLogTable.tsx', 'ShotDistanceStrip.tsx', 'ShotRateButtons.tsx', 'useLaunchRows.ts', 'shotExport.ts'].map((f) => read(`src/pages/shooter/${f}`))]) assert.doesNotMatch(s, OLD);
  assert.equal((src.match(/Press Try \(live\) when ready\./g) || []).length, 2);
});

test('the shot table store keeps its record topic and says what a send did in the new words', () => {
  const src = read('src/tuning/shotTable.ts');
  assert.match(src, /recordButtonTopic: 'Shooter\/Record row'/, 'a topic name never changes');
  assert.match(src, /\(live, not kept on the robot yet\)/);
});

test('the guides use the three verbs and Hardware', () => {
  for (const f of ['docs/shooter-vision.md', 'docs/tuning.md', 'docs/widgets.md', 'docs/vision.md']) {
    const md = readRepo(f);
    assert.doesNotMatch(md, /\*\*(Send live|Save on robot|Save to robot|Remember)\*\*/, f);
  }
  const sv = readRepo('docs/shooter-vision.md');
  inOrder(sv, ['**Try (live)**', '**Keep on robot**', '**Write to code**'], 'shooter-vision.md table');
  assert.match(sv, /\*\*Hardware\*\* \(a button on the shot table\)/);
  const tu = readRepo('docs/tuning.md');
  assert.match(tu, /the same three steps everywhere, left to right: \*\*Try \(live\)\*\*, \*\*Keep on robot\*\*, and \*\*Write to code\*\*\./);
  assert.match(tu, /\*\*Add to tried sets\*\* adds the current gains/);
});
