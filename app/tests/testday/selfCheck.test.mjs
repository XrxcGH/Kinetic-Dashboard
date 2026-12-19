// The "Pre-match self-check" starter (DIAGNOSTICS-SPEC §4.8; item 11 S16): the generated Markdown (the auto-checked steps
// in the §4.8 order, each with a known check id, the Driver Station and robot steps, and last the competition mode step),
// that parse.ts reads it cleanly and Test Day's suggestions find every check, that it names no team, robot, OpMode, or
// device, its STARTERS entry and file, and the page wiring (the starter picker and the Open competition mode button),
// checked as text.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../practice/seasonHooks.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const { selfCheckChecklist, SELF_CHECK_IDS, SELF_CHECK_TITLE, COMPETITION_STEP, COMPETITION_STEP_RE } = await import('../../src/pages/testday/selfCheck.ts');
const { AUTO_CHECK_IDS, isAutoCheckId } = await import('../../src/pages/testday/autoChecks.ts');
const { parseChecklist, quotedPhrases, CHECK_LINE } = await import('../../src/pages/testday/parse.ts');
const { suggestionsFor } = await import('../../src/pages/testday/suggest.ts');
const { BATTERY_WARN, HUB_FIRMWARE_FLOOR, HUB_GAP_V } = await import('../../src/robot/powerLimits.ts');
const { STARTERS, starterFile, AUTO_NAMES, PRACTICE_STEP_RE, MECH_CHECKS_STEP_RE, starterChecklist, mechanismBringUpChecklist } = await import('../../src/pages/testday/starter.ts');

const md = selfCheckChecklist();
const list = parseChecklist(md);

test('the self-check is LF Markdown with a title and the four sections, and generating it twice gives the same text', () => {
  assert.equal(selfCheckChecklist(), md);
  assert.ok(!md.includes('\r'));
  assert.equal(list.title, SELF_CHECK_TITLE);
  assert.equal(SELF_CHECK_TITLE, 'Pre-match self-check');
  const headings = list.blocks.filter((b) => b.kind === 'heading').map((b) => b.text);
  assert.deepEqual(headings, ['Pre-match self-check', '1. Kinetic checks', '2. Driver Station', '3. Robot', '4. Last step']);
});

test('every check comment names a known check id, the ids follow the §4.8 order, and each is used once', () => {
  const ids = [...md.matchAll(/<!--\s*kinetic-check:\s*([^\s]+)\s*-->/g)].map((m) => m[1]);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.ok(isAutoCheckId(id), `known check id: ${id}`);
  assert.deepEqual(ids, [...AUTO_CHECK_IDS], 'one step per check, in the table order');
  assert.deepEqual([...SELF_CHECK_IDS], ids);
  // every comment line is indented under its step and is a line parse.ts reads as a check
  for (const line of md.split('\n').filter((l) => l.includes('kinetic-check'))) {
    assert.match(line, /^ {2}\S/);
    assert.ok(CHECK_LINE.test(line.trim()), line);
  }
});

test('the checked steps quote the limits their checks use (robot/powerLimits.ts)', () => {
  const stepOf = (id) => list.items.find((it) => it.checks.includes(id)).text;
  assert.ok(stepOf('battery-rest').includes(`reads ${BATTERY_WARN} V or more at rest`));
  assert.ok(stepOf('hub-firmware').includes(`version ${HUB_FIRMWARE_FLOOR} or newer`));
  assert.ok(stepOf('hub-voltage-match').includes(`within ${HUB_GAP_V} V of each other`));
});

test('parse.ts reads it with nothing left over: one item per step, numbered, unique, with no comment in a body', () => {
  const stepLines = md.split('\n').filter((l) => /^- \[ \] /.test(l));
  assert.equal(list.items.length, stepLines.length, 'one item per "- [ ]" line');
  assert.equal(list.items.length, AUTO_CHECK_IDS.length + 6 + 4 + 1);
  for (const it of list.items) {
    assert.ok(it.num, `numbered: ${it.text}`);
    assert.equal(it.id, `i-${it.num}`, 'the id is the bold number (no duplicate)');
    assert.ok(!it.body.some((b) => b.includes('<!--')), 'no comment kept as body text');
    assert.deepEqual(it.callouts, []);
  }
  assert.equal(new Set(list.items.map((it) => it.id)).size, list.items.length);
  // the auto-checked steps each carry exactly their one check; every other step has none
  const auto = list.items.filter((it) => it.checks.length);
  assert.deepEqual(auto.map((it) => it.checks), AUTO_CHECK_IDS.map((id) => [id]));
  assert.ok(auto.every((it) => it.section === list.items[0].section), 'all in the Kinetic checks section');
  // the only blank is the Driver Station's 5 GHz channel number
  assert.deepEqual(list.items.filter((it) => it.blanks).map((it) => it.text), [list.items.find((it) => /5 GHz/.test(it.text)).text]);
  assert.equal(list.items.reduce((n, it) => n + it.blanks, 0), 1);
});

test('the manual rows follow the §4.8 order, and the competition mode step is last', () => {
  const manual = list.items.filter((it) => !it.checks.length).map((it) => it.text);
  const order = [/Self-Inspect .* no red or orange/, /5 GHz channel/, /-67 dBm or better .*Control Hub only/, /password is not the default/, /Matches DS Version/, /Driver Hub is charged/, /USB 3\.0 port/, /grounding strap/, /10 mm of the frame/, /XT30 plugs are tight/, /competition mode is on/];
  assert.equal(manual.length, order.length);
  order.forEach((re, i) => assert.match(manual[i], re));
  const last = list.items.at(-1);
  assert.equal(last.text, COMPETITION_STEP);
  assert.equal(COMPETITION_STEP, 'Kinetic competition mode is on');
  assert.ok(COMPETITION_STEP_RE.test(last.text));
  assert.match(last.body.join(' '), /Open competition mode button/, 'the step points to the toolbar button');
  assert.match(last.body.join(' '), /disconnects from the robot by design/);
  assert.equal(list.items.filter((it) => COMPETITION_STEP_RE.test(it.text)).length, 1, 'only the last step');
  // the other starters have no competition mode step, so the button stays off for them
  assert.ok(!parseChecklist(starterChecklist([], undefined)).items.some((it) => COMPETITION_STEP_RE.test(it.text)));
  assert.ok(!parseChecklist(mechanismBringUpChecklist([], undefined)).items.some((it) => COMPETITION_STEP_RE.test(it.text)));
  // and nothing else of Test Day's step finders fires on the self-check
  assert.ok(!list.items.some((it) => PRACTICE_STEP_RE.test(it.text) || MECH_CHECKS_STEP_RE.test(it.text)));
});

test('Test Day suggests something on every checked step (unknown with no data yet) and on nothing else', () => {
  // connected, with nothing reported yet: a chip on every checked step
  const s = suggestionsFor(list.items, { connected: true, opModeRunning: false });
  const withChip = list.items.filter((it) => s[it.id]).map((it) => it.id);
  assert.deepEqual(withChip, list.items.filter((it) => it.checks.length).map((it) => it.id));
  for (const id of withChip) assert.deepEqual(s[id].unknownIds, [], `no unknown id on ${id}`);
  // and no chip at all without a robot (the chips need live data)
  assert.deepEqual(suggestionsFor(list.items, { connected: false, opModeRunning: false }), {});
});

test('it names no team, robot, OpMode, device, or telemetry line', () => {
  for (const it of list.items) {
    assert.deepEqual(quotedPhrases([it.text, ...it.body].join('\n')), [], `no quoted, bold, or code name in ${it.id}`);
  }
  // no team number or team name, no simulator robot or OpMode, no device name
  assert.doesNotMatch(md, /\b\d{4,5}\b/, 'no team number');
  assert.doesNotMatch(md, /\bteam \d|\bTeam [A-Z]/);
  for (const name of ['DemoConstants', 'Driver TeleOp', 'Route Chooser Auto', 'Flywheel Tuner', 'Vision Check', 'Hardware Check', 'Odometry Live', 'BioBuzz', 'leftFront', 'rightFront', 'imu', 'pinpoint', 'limelight', 'Webcam 1']) {
    assert.doesNotMatch(md, new RegExp(`\\b${name}\\b`, 'i'), `does not name ${name}`);
  }
  assert.match(md, new RegExp('\\bKinetic checks\\b', 'i'), 'the word match itself works');
});

test('the STARTERS entry: the pre-match self-check, last, with its own docs file', () => {
  assert.deepEqual(STARTERS.at(-1), { id: 'selfCheck', label: 'Pre-match self-check', file: 'PRE_MATCH_SELF_CHECK.md' });
  assert.equal(starterFile('selfCheck'), 'PRE_MATCH_SELF_CHECK.md');
  assert.equal(new Set(STARTERS.map((s) => s.file)).size, STARTERS.length, 'each starter has its own file');
  assert.ok(!AUTO_NAMES.includes(starterFile('selfCheck')), 'never opened as the test day checklist');
});

test('the page: one labeled starter picker, the self-check branch, and the Open competition mode button', () => {
  const page = read('src/pages/TestDayPage.tsx');
  // the picker: a labeled group over STARTERS holding the three create buttons
  assert.match(page, /role="group" aria-labelledby="td-starters-label"/);
  assert.match(page, /<span className="label" id="td-starters-label">\s*Starter checklists\s*<\/span>/);
  assert.match(page, /STARTERS\.some\(/);
  const picker = page.slice(page.indexOf('const starterPicker'), page.indexOf('return (', page.indexOf('const starterPicker')));
  for (const re of [/onClick=\{\(\) => void createStarter\(\)\}/, /onClick=\{\(\) => void createStarter\('mechanisms'\)\}/, /onClick=\{\(\) => void createStarter\('selfCheck'\)\}/]) {
    assert.match(picker, re);
  }
  assert.ok(picker.indexOf("createStarter('mechanisms')") < picker.indexOf("createStarter('selfCheck')"), 'in the STARTERS order');
  assert.match(picker, /<Icon name="plus" \/> Create a pre-match self-check/);
  assert.match(picker, /data-testday-starter="selfCheck"/);
  // hidden like the bring-up one when the project's docs/ already has the file
  assert.match(picker, /\{!hasStarterFile\('selfCheck'\) && \(/);
  assert.match(page, /const hasStarterFile = \(id: StarterId\) =>\s*candidates\.some\(\(c\) => c\.slice\(projectDir\.length \+ 1\)\.replace\(\/\\\\\/g, '\/'\)\.toLowerCase\(\) === `docs\/\$\{starterFile\(id\)\}`\.toLowerCase\(\)\);/);
  assert.equal((page.match(/\{candidates\.length (?:===|>) 0 && starterPicker\}/g) || []).length, 2, 'shown once, above or below the actions');
  // createStarter: the self-check branch, saved to its own file, never over an existing one (the shared path)
  assert.match(page, /kind === 'mechanisms' \? mechanismBringUpChecklist\(setUpMechanisms\(\), config\) : kind === 'selfCheck' \? selfCheckChecklist\(\) : starterChecklist\(/);
  assert.match(page, /if \(await native\.fs\.exists\(target\)\.catch\(\(\) => false\)\) \{\s*notify\(`docs\/\$\{name\} already exists, so it was opened instead\.`, 'info'\);\s*return load\(target\);/);
  // the toolbar button: only for a checklist with the competition mode step, to the Settings card
  assert.match(page, /\{items\.some\(\(it\) => COMPETITION_STEP_RE\.test\(it\.text\)\) && \(\s*<button\s+className="btn"\s+onClick=\{\(\) => navigate\('settings', \{ section: 'competition' \}\)\}/);
  assert.match(page, /<Icon name="wifi" \/> Open competition mode\n/);
  // Accept stays click-only (the dg-chips count), and the CSS is in its marked block
  assert.equal((page.match(/\baccept\(/g) || []).length, 2);
  const css = read('src/pages/testday/testday.css');
  const block = css.slice(css.indexOf('/* --- dg-starter'), css.indexOf('/* --- end dg-starter --- */'));
  assert.match(block, /\.td-starters \{/);
});
