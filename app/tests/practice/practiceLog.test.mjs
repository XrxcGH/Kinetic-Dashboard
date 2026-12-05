// Practice log wiring (7b S8 and S10b): the Test Day entry (the starter's practice match step, the toolbar button, and
// appendCapture), the Practice page's save, export, session view, robot event chips, and held readout, the Ctrl+Z
// guard while a dialog is open, the held readout on Shooter & Vision, and the UI audit's practice log capture.
// appendCapture and the starter run for real (through ./seasonHooks.mjs); the TSX wiring is checked as text.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './seasonHooks.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const { appendCapture, loadSession, reportMarkdown } = await import('../../src/pages/testday/session.ts');
const { parseChecklist } = await import('../../src/pages/testday/parse.ts');
const { PRACTICE_MATCH_STEP, PRACTICE_STEP_RE, starterChecklist } = await import('../../src/pages/testday/starter.ts');

test('the starter checklist has a practice match step that Test Day finds, with or without a robot', () => {
  for (const opModes of [[], [{ name: 'TeleOp', flavor: 'TELEOP' }, { name: 'Drive 2', flavor: 'TELEOP' }, { name: 'Auto', flavor: 'AUTONOMOUS' }]]) {
    const list = parseChecklist(starterChecklist(opModes, undefined));
    const steps = list.items.filter((i) => PRACTICE_STEP_RE.test(i.text));
    assert.equal(steps.length, 1);
    assert.ok(steps[0].text.includes(PRACTICE_MATCH_STEP));
    assert.equal(steps[0].blanks, 1, 'a blank for the total');
    assert.ok(!/"/.test(steps[0].text), 'no quotes, so Test Day adds no OpMode buttons for it');
    // Its own section, numbered after the OpModes, and the wrap-up stays last.
    const headings = list.blocks.filter((b) => b.kind === 'heading').map((b) => b.text);
    const at = headings.findIndex((h) => /Practice match$/.test(h));
    assert.ok(at > 0 && /Wrap up$/.test(headings[at + 1]), headings.join(' / '));
    assert.equal(steps[0].num, `${headings[at].split('.')[0]}.1`);
  }
  assert.ok(PRACTICE_STEP_RE.test('Run a Practice Match and note the RP'));
  assert.ok(!PRACTICE_STEP_RE.test('Practice matching colors'));
});

test('appendCapture attaches a summary to a step, and Test Day loads it', () => {
  const md = starterChecklist([], undefined);
  const list = parseChecklist(md);
  const step = list.items.find((i) => PRACTICE_STEP_RE.test(i.text));
  const file = 'C:/team/docs/TEST_DAY.md';
  // No session yet: one is created with the step.
  assert.equal(appendCapture(file, step.id, 'Practice match A: 88 points', '2026-12-03T15:00:00.000Z'), true);
  assert.equal(appendCapture(file, step.id, 'Practice match B: 153 points', '2026-12-03T15:10:00.000Z'), true);
  const s = loadSession(file, list);
  assert.deepEqual(s.results[step.id].captures.map((c) => c.text), ['Practice match A: 88 points', 'Practice match B: 153 points']);
  assert.equal(s.results[step.id].status, 'todo');
  assert.equal(s.results[step.id].blanks.length, 1, 'Test Day pads the blanks');
  for (const it of list.items) assert.ok(s.results[it.id], it.id);
  assert.match(reportMarkdown(s, list), /Practice match B: 153 points/);
  // An existing result keeps its status, notes, and blanks.
  localStorage.setItem(`kinetic.testday.session.${file}`, JSON.stringify({ ...s, results: { ...s.results, [step.id]: { ...s.results[step.id], status: 'pass', notes: 'ok', blanks: ['88'] } } }));
  appendCapture(file, step.id, 'C', '2026-12-03T15:20:00.000Z');
  const r = loadSession(file, list).results[step.id];
  assert.deepEqual([r.status, r.notes, r.blanks, r.captures.length], ['pass', 'ok', ['88'], 3]);
  // A broken stored session is replaced, never thrown on.
  localStorage.setItem('kinetic.testday.session.broken', '{nope');
  assert.equal(appendCapture('broken', 'x', 'y'), true);
  assert.equal(JSON.parse(localStorage.getItem('kinetic.testday.session.broken')).results.x.captures[0].text, 'y');
});

test('Test Day: the toolbar button opens Practice Match for the practice match step', () => {
  const page = read('src/pages/TestDayPage.tsx');
  assert.match(page, /const step = items\.find\(\(it\) => PRACTICE_STEP_RE\.test\(it\.text\)\);/);
  assert.match(page, /navigate\('practice', step \? \{ testday: \{ file: session\.file, itemId: step\.id, step: step\.num \?\? step\.text \} \} : \{\}\)/);
  assert.match(page, /<Icon name="clock" \/> Practice Match\n/);
});

test('Practice page: save, export, session view, Test Day return, robot events, and the Ctrl+Z dialog guard', () => {
  const page = read('src/pages/PracticePage.tsx');
  assert.match(page, /<SaveExportPanel pack=\{pack\} params=\{params\} testday=\{testday\} ended=\{ended\} onSaved=\{\(rec\) => attachToTestDay\(testday, rec\)\} \/>/);
  assert.match(page, /<SessionView pack=\{pack\} \/>/);
  assert.match(page, /<SessionView pack=\{null\} \/>/, 'saved matches show with no season rules too');
  assert.match(page, /<RobotEventChips pack=\{pack\} \/>/);
  assert.match(page, /appendCapture\(link\.file, link\.itemId, practiceSummaryText\(rec\)\)/);
  assert.match(page, /navigate\('testday'\)/);
  assert.match(page, /const onKey = \(e: KeyboardEvent\) => \{\s*if \(document\.querySelector\('\[aria-modal="true"\]'\)\) return;/);
  assert.match(page, /tipAssist\(pack, doc\.sheet, robotFeeds, params, result\)/);
  const view = read('src/practice/SessionView.tsx');
  assert.match(view, /native\.practice\.write\(day, rec\.id, practiceJson\(rec\)\)/);
  assert.match(view, /writeLocalPractice\(rec\)/);
  assert.match(view, /native\.fs\.writeText\(out, practiceMarkdown\(rec, pack\)\)/);
  assert.match(view, /\[projectDir\.replace\(\/\[\\\\\/\]\+\$\/, ''\), 'docs', 'practice', `\$\{rec\.id\}\.md`\]/);
  assert.ok((view.match(/saveTextFile\(/g) ?? []).length === 1, 'every export goes through saveTextFile');
  // An emptied sheet starts a new draft id, so a second match filled in without a clock never replaces the first.
  assert.match(view, /usePracticeMatch\.subscribe\(\(s, prev\) => \{\s*if \(s\.doc === prev\.doc \|\| !sheetIsEmpty\(s\.doc\.sheet\) \|\| s\.notes\.trim\(\)\) return;\s*if \(usePracticeLog\.getState\(\)\.draftId\) usePracticeLog\.setState\(\{ draftId: null \}\);/);
  assert.doesNotMatch(view, /from '\.\.\/pages\//, 'a feature module never imports a page');
});

test('robot event chips: confirm or dismiss, auto-applied only for the simulator, off in competition mode', () => {
  const chips = read('src/practice/RobotEventChips.tsx');
  assert.match(chips, /const isSim = \(\) => useRobot\.getState\(\)\.hello\?\.robot\?\.sim === true;/);
  assert.match(chips, /if \(isSim\(\)\) \{\s*applyChip\(c, 'simulator'\);\s*return;\s*\}/);
  assert.match(chips, /const offline = \(\) => useRobot\.getState\(\)\.competitionLocal;/);
  assert.match(chips, /if \(!d\.events\.length \|\| offline\(\) \|\| useRobotReports\.getState\(\)\.sample\) return;/);
  assert.match(chips, /if \(competition\) return null;/);
  assert.match(chips, /> Confirm\n/);
  assert.match(chips, /> Dismiss\n/);
  assert.match(chips, /Robot reports: \$\{label\}/);
  assert.match(chips, /\nconnectRobotEvents\(\);\n/);
  const shooter = read('src/pages/ShooterPage.tsx');
  assert.match(shooter, /<HeldReadout pack=\{seasonPack\} \/>/);
  assert.match(shooter, /\nconnectRobotEvents\(\);\n/);
});

test('the UI audit captures the robot events card and the practice log with a sample that is never saved', () => {
  const audit = read('scripts/ui-audit/audit.mjs');
  const fn = audit.slice(audit.indexOf('async function visitPractice('), audit.indexOf('\n}\n', audit.indexOf('async function visitPractice(')));
  assert.match(fn, /window\.__kineticPractice\.sample\(true\)/);
  assert.match(fn, /\['Robot events', '\[data-practice-robot\]'\]/);
  assert.match(fn, /\['Practice log', '\[data-practice-session-table\]'\]/);
  const page = read('src/pages/PracticePage.tsx');
  assert.match(page, /sample: showSample,/);
  assert.match(page, /reset: \(\) => \{\s*setFullWindow\(false\);\s*void showSample\(false\);/);
  assert.match(read('src/practice/SessionView.tsx'), /disabled=\{busy \|\| empty \|\| sample\}/, 'the sample cannot be saved');
});

test("the starter never picks Kinetic's own tool OpModes as the team's OpModes", () => {
  const md = starterChecklist(
    [
      { name: 'Kinetic Device Tester', group: 'Kinetic', flavor: 'TELEOP' },
      { name: 'Kinetic Drive Tuning', group: 'Kinetic', flavor: 'TELEOP' },
      { name: 'Kinetic Mechanism Tuning', group: 'Kinetic', flavor: 'TELEOP' },
      { name: 'Team TeleOp', group: 'Team', flavor: 'TELEOP' },
    ],
    'robot',
  );
  assert.ok(md.includes('Team TeleOp'));
  for (const tool of ['Kinetic Device Tester', 'Kinetic Drive Tuning', 'Kinetic Mechanism Tuning']) assert.ok(!md.includes(`"${tool}"`), tool);
});
