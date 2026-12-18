// Mechanism checks in Test Day (MECHANISM-TOOLS-SPEC §4.5 and T17; item 10 S34): the "Mechanism bring-up" starter, the
// step the Mechanism checks card adds its report to, the evidence text (the check report and the final gains), and the
// report reaching Test Day's session and Markdown report through appendCapture.  The pure parts run for real (through
// ../practice/seasonHooks.mjs); the TSX wiring (the Mechanisms page's runner and labels reused, never forked) is checked
// as text.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../practice/seasonHooks.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const { MECHANISM_TUNING_OPMODE } = await import('../../shared/protocol.ts');
const { appendCapture, loadSession, reportMarkdown } = await import('../../src/pages/testday/session.ts');
const { parseChecklist, quotedPhrases } = await import('../../src/pages/testday/parse.ts');
const starter = await import('../../src/pages/testday/starter.ts');
const { CHECK_LABELS } = await import('../../src/mechanisms/mechanismStore.ts');
const { newMechanism } = await import('../../src/mechanisms/types.ts');
const { STARTERS, starterFile, MECH_CHECKS_STEP_RE, mechanismBringUpChecklist, checksStepFor, checksEvidenceText, gainsText, starterChecklist } = starter;

const MECHS = [
  { name: 'Lift', type: 'lift' },
  { name: 'Shooter', type: 'flywheel' },
  { name: 'Claw', type: 'servo' },
];

test('the starters: the test day one and the mechanism bring-up one, each with its own docs file', () => {
  assert.deepEqual(STARTERS.map((s) => s.id), ['testday', 'mechanisms', 'selfCheck']);
  assert.equal(starterFile('testday'), 'TEST_DAY.md');
  assert.equal(starterFile('mechanisms'), 'MECHANISM_BRING_UP.md');
  assert.equal(STARTERS[1].label, 'Mechanism bring-up');
  // the bring-up file is not one Test Day opens by itself, so it never replaces the team's TEST_DAY.md
  assert.ok(!starter.AUTO_NAMES.includes(starterFile('mechanisms')));
});

test('the bring-up starter has a section per set-up mechanism with a mechanism checks step that names it', () => {
  const md = mechanismBringUpChecklist(MECHS, 'robot');
  const list = parseChecklist(md);
  assert.equal(list.title, 'Mechanism bring-up');
  const headings = list.blocks.filter((b) => b.kind === 'heading' && b.level === 2).map((b) => b.text);
  assert.deepEqual(headings, ['1. Before power-on', '2. Connect', '3. Lift (Lift)', '4. Shooter (Flywheel)', '5. Claw (Servo positions)', '6. Wrap up']);
  for (const [i, m] of MECHS.entries()) {
    const n = i + 3;
    const own = list.items.filter((it) => it.num?.startsWith(`${n}.`));
    assert.equal(own.length, 6, `${m.name}: devices, calibrate, check, the checks, tune, and save`);
    const checks = own.filter((it) => MECH_CHECKS_STEP_RE.test(it.text));
    assert.equal(checks.length, 1, m.name);
    assert.equal(checks[0].num, `${n}.4`);
    assert.ok(checks[0].text.includes(`**${m.name}**`));
    assert.equal(checks[0].blanks, 2, 'passed and failed blanks');
    assert.ok(checks[0].callouts.some((c) => /\*\*STOP\*\* if a check fails/.test(c)), 'a STOP callout');
    // no quotes, so no stray OpMode buttons; the bold name links the step to the mechanism's own telemetry
    assert.deepEqual(quotedPhrases([checks[0].text, ...checks[0].body].join(' ')), [m.name]);
  }
  // the order the Mechanisms page uses, worded per type
  assert.match(md, /\*\*3\.2\*\* The zero and top marks of \*\*Lift\*\*/);
  assert.match(md, /\*\*4\.2\*\* When you turn \*\*Shooter\*\* by hand, its encoder count changes \(it needs no calibration/, 'speed types have nothing to calibrate');
  assert.match(md, /\*\*4\.5\*\* \*\*Shooter\*\* reaches its set speed and recovers after a shot/);
  assert.match(md, /\*\*5\.2\*\* The range of \*\*Claw\*\* is found/);
  // the marks the Calibrate step asks for, per position type
  const marks = mechanismBringUpChecklist([{ name: 'Arm', type: 'arm' }, { name: 'Turret', type: 'turret' }], undefined);
  assert.match(marks, /\*\*3\.2\*\* The zero, top, and horizontal marks of \*\*Arm\*\*/);
  assert.match(marks, /\*\*4\.2\*\* The zero and far end marks of \*\*Turret\*\*/);
  assert.match(md, /\*\*5\.1\*\* The servo of \*\*Claw\*\* has the name/);
  assert.match(md, /\*\*5\.6\*\* The positions of \*\*Claw\*\* are saved/);
  assert.ok(!MECH_CHECKS_STEP_RE.test(list.items.find((it) => it.num === '2.2').text), 'only the checks steps name the mechanism checks');
  // the tuning OpMode is quoted, so its step gets Run buttons; the active configuration is named
  const connect = list.items.find((it) => it.num === '2.2');
  assert.deepEqual(quotedPhrases(connect.text), [MECHANISM_TUNING_OPMODE]);
  assert.match(list.items.find((it) => it.num === '2.1').text, /\*\*robot\*\*/);
  assert.match(md, /12\.0 V or more/, 'the battery floor the mechanism tests use');
});

test('with no set-up mechanism the bring-up starter has one section with blanks, and stays generic', () => {
  const md = mechanismBringUpChecklist([], undefined);
  const list = parseChecklist(md);
  const headings = list.blocks.filter((b) => b.kind === 'heading' && b.level === 2).map((b) => b.text);
  assert.deepEqual(headings, ['1. Before power-on', '2. Connect', '3. Mechanism', '4. Wrap up']);
  assert.match(list.items.find((it) => it.num === '3.1').text, /^Mechanism: ____\./);
  // the blank section reads right for any type (never only a lift's marks or only gains)
  assert.match(list.items.find((it) => it.num === '3.2').text, /lift, arm, or turret .* servo .* flywheel or roller/);
  assert.match(list.items.find((it) => it.num === '3.5').text, /setpoint, set speed, or named position/);
  assert.match(list.items.find((it) => it.num === '3.6').text, /^The gains \(or servo positions\) of the mechanism are saved/);
  assert.equal(list.items.filter((it) => MECH_CHECKS_STEP_RE.test(it.text)).length, 1);
  assert.match(list.items.find((it) => it.num === '2.1').text, /____$/, 'the configuration is a blank');
  for (const text of [md, mechanismBringUpChecklist(MECHS, 'robot')]) {
    assert.doesNotMatch(text, /\b\d{4,5}\b(?! V)/, 'no team numbers');
    assert.doesNotMatch(text, /\b(?:colour|behaviour|centre)\b/i, 'American English');
  }
  // at most 12 sections, whatever the project holds
  const many = Array.from({ length: 20 }, (_, i) => ({ name: `M${i}`, type: 'roller' }));
  assert.equal(parseChecklist(mechanismBringUpChecklist(many, undefined)).items.filter((it) => MECH_CHECKS_STEP_RE.test(it.text)).length, 12);
  // the test day starter is unchanged by the second one
  assert.match(starterChecklist([], undefined), /^# Test day checklist/);
});

test('the report goes to the checks step that names the mechanism, else the first checks step, else the selection', () => {
  const list = parseChecklist(mechanismBringUpChecklist(MECHS, undefined));
  const items = list.items;
  const id = (num) => items.find((it) => it.num === num).id;
  assert.equal(checksStepFor(items, 'Shooter', null), id('4.4'));
  assert.equal(checksStepFor(items, 'shooter', id('1.1')), id('4.4'), 'the name matches in any case');
  assert.equal(checksStepFor(items, 'Intake', id('1.1')), id('3.4'), 'a mechanism no step names: the first checks step');
  // a name inside another name never wins: the bold name, else the whole word
  const twins = parseChecklist(mechanismBringUpChecklist([{ name: 'Lift2', type: 'lift' }, { name: 'Lift', type: 'lift' }], undefined)).items;
  assert.equal(checksStepFor(twins, 'Lift', null), twins.find((it) => it.num === '4.4').id);
  const hand = [
    { id: 'a', text: 'Run the mechanism checks for the uplift' },
    { id: 'b', text: 'Run the mechanism checks for the lift (Lift checks card)' },
  ];
  assert.equal(checksStepFor(hand, 'Lift', null), 'b', 'a hand-written step names it as a word');
  assert.equal(checksStepFor(hand, 'C++ arm', null), 'a', 'regex characters in a name are plain text');
  const plain = parseChecklist(starterChecklist([], undefined)).items;
  assert.ok(!plain.some((it) => MECH_CHECKS_STEP_RE.test(it.text)), 'the test day starter has no checks step');
  const sel = plain.find((it) => it.num === '3.2').id;
  assert.equal(checksStepFor(plain, 'Lift', sel), sel, 'no checks step: the selected step');
  assert.equal(checksStepFor(plain, 'Lift', 'gone'), plain[0].id, 'a stale selection: the first step');
  assert.equal(checksStepFor([], 'Lift', null), null);
  assert.ok(MECH_CHECKS_STEP_RE.test('Run the Mechanism Checks again'));
  assert.ok(!MECH_CHECKS_STEP_RE.test('Check each mechanism'));
});

/** A CHECKS result as the robot sends it (MechanismTests.Checks). */
const VALUES = {
  checks: [
    { id: 'runMode', result: 'pass', message: 'Every motor is in RUN_WITHOUT_ENCODER.', modes: { liftLeft: 'RUN_WITHOUT_ENCODER', liftRight: null } },
    { id: 'encoderAlive', result: 'pass', message: 'The encoder moved 42 ticks.' },
    { id: 'stall', result: 'warn', message: 'The current rose near the end of the move. Check for binding.' },
    { id: 'homing', result: 'fail', message: 'The limit switch did not trip. Check its wire.' },
    { id: 'zeroPowerFloat', result: 'skip', message: '' },
  ],
};

test('the evidence: the mechanism, the counts, each check in words with the Mechanisms labels, and the final gains', () => {
  const lift = { ...newMechanism('lift'), units: 'in' };
  lift.gains = { ...lift.gains, kP: 0.0123456, kI: 0, kD: 0.0002, kS: 0.11, kV: 0.13, kA: 0.004, kG: 0.315, gravity: 'STATIC', source: 'tuned' };
  const text = checksEvidenceText('Lift', lift, VALUES, { kP: 0.02 });
  const lines = text.split('\n');
  assert.equal(lines[0], 'Mechanism checks: Lift (Lift)');
  assert.equal(lines[1], '2 passed, 1 warning, 1 failed');
  assert.equal(lines[2], `PASS  ${CHECK_LABELS.runMode}: Every motor is in RUN_WITHOUT_ENCODER.`);
  assert.equal(lines[3], '  Run modes: liftLeft RUN_WITHOUT_ENCODER, liftRight unknown');
  assert.ok(lines.includes(`WARNING  ${CHECK_LABELS.stall}: The current rose near the end of the move. Check for binding.`));
  assert.ok(lines.includes(`FAIL  ${CHECK_LABELS.homing}: The limit switch did not trip. Check its wire.`));
  assert.ok(lines.includes(`SKIPPED  ${CHECK_LABELS.zeroPowerFloat}:`), 'an empty message leaves no trailing space');
  assert.ok(lines.includes('Gains (volts, inches), from live tuning: kP 0.01235, kI 0, kD 0.0002, kS 0.11, kV 0.13, kA 0.004, kG 0.315 (static gravity)'));
  assert.equal(lines.at(-1), 'Applied on the robot, not saved yet: kP 0.02');
  // every result reads as a word, never a symbol or a color alone
  for (const l of lines.slice(2).filter((x) => !x.startsWith(' ') && !x.startsWith('Gains') && !x.startsWith('Applied'))) {
    assert.match(l, /^(PASS|WARNING|FAIL|SKIPPED) {2}/, l);
  }
});

test('the gains: kG only with a gravity model, the units in words, and servo positions report their range', () => {
  const fly = newMechanism('flywheel');
  const [line] = gainsText(fly);
  assert.match(line, /^Gains \(volts, ticks\), from the defaults \(not tuned yet\): kP 0, kI 0, kD 0, kS 0, kV 0, kA 0$/);
  assert.doesNotMatch(line, /kG/);
  const arm = { ...newMechanism('arm'), units: 'deg' };
  arm.gains = { ...arm.gains, kG: 0.5, gravity: 'COSINE', source: 'holdProbe' };
  assert.match(gainsText(arm)[0], /^Gains \(volts, degrees\), from the hold probe: .*kG 0\.5 \(cosine gravity\)$/);
  const claw = { ...newMechanism('servo'), servo: 'claw', servoRange: { min: 0.125, max: 0.875 } };
  assert.deepEqual(gainsText(claw), ['Servo range: 0.125 to 0.875']);
  assert.deepEqual(gainsText(newMechanism('servo')), ['Servo range: not found yet']);
  const none = checksEvidenceText('Claw', newMechanism('servo'), {});
  assert.match(none, /^Mechanism checks: Claw \(Servo positions\)\n0 passed, 0 warnings, 0 failed\nThe robot reported no checks\.\nServo range: not found yet$/);
});

test('appendCapture keeps the evidence on the checks step, and the exported report carries it', () => {
  const md = mechanismBringUpChecklist(MECHS, undefined);
  const list = parseChecklist(md);
  const file = 'C:/team/docs/MECHANISM_BRING_UP.md';
  const step = checksStepFor(list.items, 'Lift', null);
  const lift = newMechanism('lift');
  const text = checksEvidenceText('Lift', lift, VALUES);
  assert.equal(appendCapture(file, step, text, '2026-12-05T15:00:00.000Z', list.title), true);
  const s = loadSession(file, list);
  assert.equal(s.results[step].captures.length, 1);
  assert.equal(s.results[step].captures[0].text, text);
  assert.equal(s.results[step].blanks.length, 2, 'Test Day pads the blanks of the step');
  const report = reportMarkdown(s, list);
  assert.match(report, /Mechanism checks: Lift \(Lift\)/);
  assert.match(report, /FAIL {2}Homing: The limit switch did not trip\./);
  assert.match(report, /Gains \(volts, inches\)/);
});

test('the card reuses the Mechanisms page runner and labels, and Test Day wires it in both views', () => {
  const card = read('src/pages/testday/MechanismChecks.tsx');
  // the runner, the result list, and the labels come from the Mechanisms page (never a copy)
  assert.match(card, /import \{ TestCard, cardKey, useCardRun, useMechCards, type CardRun \} from '\.\.\/mechanisms\/TestCard';/);
  assert.match(card, /import \{ CheckList \} from '\.\.\/mechanisms\/CheckStep';/);
  assert.match(card, /import \{ useMechPage \} from '\.\.\/MechanismsPage';/);
  assert.match(card, /test="CHECKS"/);
  assert.match(card, /<CheckList lines=\{c\.lines\} \/>/);
  assert.doesNotMatch(card, /CHECK_LABELS\s*[:=]|const LEVEL\b|function CheckList\b/, 'no second copy of the labels or the list');
  // the same card keys as the Check step, so a run shows on both pages
  assert.match(card, /const key = cardKey\(name, servo \? 'servoCheck' : 'checks'\);/);
  const check = read('src/pages/mechanisms/CheckStep.tsx');
  assert.match(check, /checks: cardKey\(name, 'checks'\)/);
  assert.match(check, /const key = cardKey\(name, 'servoCheck'\);/);
  assert.match(card, /params=\{\(\) => \(servo \? testParams\(name, k, \{ checks: \['servo'\] \}\) : testParams\(name, k\)\)\}/);
  // the evidence: the report and the gains, through the page's handler
  assert.match(card, /onEvidence\(target, checksEvidenceText\(name, kinetic, run\.values, entry\.session\.applied\)\)/);
  // safety: Esc stops a running test, the on-blocks tick is the Mechanisms page's own, and the card shows only for a
  // robot with the tuning OpMode or a project with a set-up mechanism
  // the Safety card is a bare TestControls (STOP, Esc, and the fault card with Clear), as on the Mechanisms page; no
  // second copy of the Esc handler
  assert.match(card, /<h3 id=\{safetyId\} className="mx-card-title">\s*Safety\s*<\/h3>/);
  assert.match(card, /<TestControls \/>/);
  assert.doesNotMatch(card, /STOP_REASON_ESC|addEventListener\('keydown'/);
  assert.match(card, /onBlocks: \{ \.\.\.s\.onBlocks, \[name\]: e\.target\.checked \}/);
  assert.match(card, /if \(!listed && !ready\.length\) return null;/);
  assert.doesNotMatch(card, /mechDispatch|editProject/, 'Test Day never edits the project');

  const page = read('src/pages/TestDayPage.tsx');
  assert.match(page, /if \(appendCapture\(key, itemId, text, new Date\(\)\.toISOString\(\), list\.title\)\) \{\s*setSession\(loadSession\(key, list\)\);/);
  assert.match(page, /<MechanismChecks steps=\{null\} defaultOpen style=/, 'the welcome screen');
  assert.match(page, /<MechanismChecks\s+key=\{session\.file\}\s+steps=\{items\}\s+selected=\{selected\}\s+defaultOpen=\{items\.some\(\(it\) => MECH_CHECKS_STEP_RE\.test\(it\.text\)\)\}\s+onEvidence=\{addEvidence\}/);
  assert.doesNotMatch(page, /<div style=\{\{ margin\w+: [^}]+\}\}>\s*<MechanismChecks/, 'a hidden card leaves no empty spacer');
  assert.match(page, /onClick=\{\(\) => void createStarter\('mechanisms'\)\}/);
  assert.match(page, /<Icon name="plus" \/> Create a mechanism bring-up checklist/);
  assert.match(page, /kind === 'mechanisms' \? mechanismBringUpChecklist\(setUpMechanisms\(\), config\)/);
  assert.match(page, /sessionStorage\.setItem\(UNSAVED_NAME_KEY, name\);/);
});
