// Test Day suggestion chips (DIAGNOSTICS-SPEC §4.8; item 11 S15): the robot store snapshot mapped to the CheckInput the
// auto-checks read (suggest.ts checkInputFrom), the worst verdict of a step's checks, what Accept sets (pass to pass,
// warning and fail to fail, nothing for unknown and info), acceptSuggestion's status and "Kinetic suggestion" capture
// in the saved session, and "Accept all suggestions" skipping done steps.  Nothing is marked without a click (Q6): the
// page wiring is checked as text.  Synthetic robots, names, and numbers only; no team's data.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../practice/seasonHooks.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const suggest = await import('../../src/pages/testday/suggest.ts');
const { keepSameSuggestions } = suggest;
const { checkInputFrom, suggestFor, suggestionsFor, acceptStatus, acceptAllIds, chipText, checkLineText, unknownIdsText, acceptLabel, stepName, wantsHubReading, VERDICT_RANK } = suggest;
const { evaluateCheck } = await import('../../src/pages/testday/autoChecks.ts');
const { parseChecklist } = await import('../../src/pages/testday/parse.ts');
const { acceptSuggestion, appendCapture, loadSession, reportMarkdown, suggestionCaptureText, SUGGESTION_CAPTURE_TITLE } = await import('../../src/pages/testday/session.ts');

// ------------------------------------------------------------------------------------------------ fixtures

const hub = (name, { address = 2, parent = false, firmware = '1.8.2' } = {}) => ({
  name,
  type: 'LynxModule',
  className: 'LynxModule',
  hub: { address, parent, firmware, serial: `SN-${name}` },
});
const motor = (name) => ({ name, type: 'DcMotor', className: 'DcMotorEx' });
const DEVICES = [hub('Control Hub', { address: 173, parent: true }), hub('Expansion Hub 2'), motor('leftDrive'), motor('rightDrive')];
const PACK = {
  minVersions: { sdk: '10.1', rcApp: '10.1' },
  source: { document: 'Competition Manual', version: 'TU1', url: 'https://example.org/manual', checkedOn: '2026-01-02' },
};

/** A robot store snapshot: a live robot at rest that reports everything; each test changes one thing. */
function snap(over = {}) {
  return {
    status: 'connected',
    source: 'live',
    hello: { robot: { name: '4242-RC', sdk: '10.2', rcApp: '10.2', device: 'Control Hub' } },
    opModeState: { t: 'opmodeState', name: '$Stop$Robot$', state: 'STOPPED', ts: 0 },
    devices: { t: 'devices', devices: DEVICES, configName: 'TestBot' },
    values: {
      'Robot/Battery': 12.71,
      'Robot/HubWarnings': [],
      'HW/Control Hub/inputV': 12.8,
      'HW/Control Hub/bulkMode': 'auto',
      'HW/Expansion Hub 2/inputV': 12.7,
      'HW/Expansion Hub 2/bulkMode': 'AUTO',
    },
    batteryTopic: 'Robot/Battery',
    team: { number: '4242', name: '' },
    pack: PACK,
    expectedNames: ['leftDrive', 'rightDrive'],
    faults: [],
    ...over,
  };
}

// ------------------------------------------------------------------------------------------------ store to CheckInput

test('a store snapshot maps to the CheckInput the checks read', () => {
  const input = checkInputFrom(snap());
  assert.equal(input.connected, true);
  assert.equal(input.opModeRunning, false);
  assert.equal(input.batteryV, 12.71);
  assert.deepEqual(input.robot, { name: '4242-RC', sdk: '10.2', rcApp: '10.2' });
  assert.deepEqual(input.team, { number: '4242', name: '' });
  assert.deepEqual(input.minVersions, PACK.minVersions);
  assert.equal(input.minVersionsSource, 'Rules from Competition Manual TU1 (checked 2026-01-02)');
  assert.equal(input.devices, DEVICES);
  assert.equal(input.configName, 'TestBot');
  assert.deepEqual(input.expectedNames, ['leftDrive', 'rightDrive']);
  assert.deepEqual(input.hubs.map((h) => [h.name, h.inputV, h.bulkMode]), [
    ['Control Hub', 12.8, 'AUTO'],
    ['Expansion Hub 2', 12.7, 'AUTO'],
  ]);
  assert.deepEqual(input.hubWarnings, []);
  assert.deepEqual(input.faults, []);
  // the mapped input reads the same as a hand-built one: every pass row passes
  for (const id of ['battery-rest', 'versions', 'rc-name', 'config-name', 'device-names', 'hubs-responding', 'hub-firmware', 'hub-voltage-match', 'hub-warnings', 'no-faults']) {
    assert.equal(evaluateCheck(id, input).verdict, 'pass', id);
  }
});

test('the snapshot mapping: replay, OpMode states, the battery role topic, and missing values', () => {
  assert.equal(checkInputFrom(snap({ source: 'replay' })).connected, false, 'a replay suggests nothing');
  assert.equal(checkInputFrom(snap({ status: 'connecting' })).connected, false);
  assert.equal(checkInputFrom(snap({ opModeState: { t: 'opmodeState', name: 'Driver TeleOp', state: 'INIT', ts: 0 } })).opModeRunning, true);
  assert.equal(checkInputFrom(snap({ opModeState: { t: 'opmodeState', name: 'Driver TeleOp', state: 'RUNNING', ts: 0 } })).opModeRunning, true);
  assert.equal(checkInputFrom(snap({ opModeState: { t: 'opmodeState', name: 'Driver TeleOp', state: 'STOPPED', ts: 0 } })).opModeRunning, false);
  assert.equal(checkInputFrom(snap({ opModeState: null })).opModeRunning, false);
  // the battery comes from the role's topic when the robot names another one, and a text value counts
  assert.equal(checkInputFrom(snap({ batteryTopic: 'Power/Volts', values: { 'Power/Volts': '12.4' } })).batteryV, 12.4);
  const bare = checkInputFrom(snap({ values: {}, hello: null, devices: null, team: null, pack: null, expectedNames: null, faults: null }));
  assert.equal(bare.batteryV, null);
  assert.equal(bare.robot, null);
  assert.equal(bare.devices, null);
  assert.equal(bare.hubs, null);
  assert.equal(bare.configName, null);
  assert.equal(bare.hubWarnings, undefined, 'a missing Robot/HubWarnings topic stays unknown, not "no warnings"');
  assert.equal(bare.minVersions, null);
  assert.equal(bare.minVersionsSource, null);
  assert.deepEqual(bare.faults, []);
  // a pack without minVersions gives no source line
  assert.equal(checkInputFrom(snap({ pack: { source: PACK.source } })).minVersionsSource, null);
});

// ------------------------------------------------------------------------------------------------ suggestions

test('Accept sets pass for a pass, fail for a warning or a fail, and nothing for unknown or info', () => {
  assert.equal(acceptStatus('pass'), 'pass');
  assert.equal(acceptStatus('warn'), 'fail');
  assert.equal(acceptStatus('fail'), 'fail');
  assert.equal(acceptStatus('unknown'), null);
  assert.equal(acceptStatus('info'), null);
  assert.deepEqual(Object.entries(VERDICT_RANK).sort((a, b) => a[1] - b[1]).map(([v]) => v), ['info', 'pass', 'unknown', 'warn', 'fail']);
});

test('a step suggests the worst verdict of its checks, with that check text and every evidence line', () => {
  const input = checkInputFrom(snap());
  assert.equal(suggestFor([], input), null, 'no checks, no chip');

  const one = suggestFor(['battery-rest'], input);
  assert.equal(one.verdict, 'pass');
  assert.equal(one.text, '12.71 V');
  assert.equal(one.status, 'pass');
  assert.equal(chipText(one), 'Kinetic suggests: Pass (12.71 V)');
  assert.equal(one.evidence, 'Battery at rest: 12.71 V');

  const low = checkInputFrom(snap({ values: { ...snap().values, 'Robot/Battery': 12.31 } }));
  const two = suggestFor(['config-name', 'battery-rest'], low);
  assert.equal(two.verdict, 'warn');
  assert.equal(two.id, 'battery-rest');
  assert.equal(two.text, '12.31 V, getting low');
  assert.equal(two.status, 'fail', 'a warning is accepted as a failed step');
  assert.equal(chipText(two), 'Kinetic suggests: Warning (12.31 V, getting low)');
  assert.equal(two.evidence, 'Active configuration "TestBot"\nBattery at rest: 12.31 V (below 12.6 V)', 'every evidence line, in the checklist order');
  assert.deepEqual(two.checks.map((c) => [c.id, c.label, c.result.verdict]), [
    ['config-name', 'Active configuration', 'pass'],
    ['battery-rest', 'Battery at rest', 'warn'],
  ]);
  assert.equal(checkLineText(two.checks[1]), 'Warning, 12.31 V, getting low');

  // fail outranks a warning; the first of the worst gives the text
  const dead = checkInputFrom(snap({ values: { ...snap().values, 'Robot/Battery': 11.5 }, expectedNames: ['leftDrive', 'liftMotor'] }));
  const worst = suggestFor(['battery-rest', 'device-names'], dead);
  assert.equal(worst.verdict, 'fail');
  assert.equal(worst.id, 'battery-rest');
  assert.equal(worst.status, 'fail');

  // an unknown check outranks a pass: never "Pass" while one check could not be read
  const noTeam = checkInputFrom(snap({ team: null }));
  const mixed = suggestFor(['battery-rest', 'rc-name'], noTeam);
  assert.equal(mixed.verdict, 'unknown');
  assert.equal(mixed.status, null, 'nothing to accept');
  assert.match(chipText(mixed), /^Kinetic cannot check this yet: Set your team number in Settings > Network/);

  // a bare "None" names what it counts
  assert.equal(chipText(suggestFor(['hub-warnings'], input)), 'Kinetic suggests: Pass (Hub warnings: none)');
  assert.equal(chipText(suggestFor(['no-faults'], input)), 'Kinetic suggests: Pass (No faults: none this session)');

  // information only (bulk reads) never suggests a result, and a pass next to it still passes
  const info = suggestFor(['bulk-caching'], input);
  assert.equal(info.verdict, 'info');
  assert.equal(info.status, null);
  assert.match(chipText(info), /^Kinetic found: /);
  assert.equal(suggestFor(['bulk-caching', 'battery-rest'], input).verdict, 'pass');
});

test('an id Kinetic does not know is flagged in words, never dropped', () => {
  const input = checkInputFrom(snap());
  const typo = suggestFor(['battery-rset'], input);
  assert.equal(typo.verdict, 'unknown');
  assert.equal(typo.known, false);
  assert.deepEqual(typo.unknownIds, ['battery-rset']);
  assert.equal(typo.status, null);
  assert.equal(chipText(typo), 'Check the checklist: "battery-rset" is not a Kinetic check');
  assert.equal(unknownIdsText(typo), '', 'the chip sentence already names it');

  const withPass = suggestFor(['battery-rest', 'hub-voltage', 'robot-chek'], input);
  assert.equal(withPass.verdict, 'unknown', 'a pass next to an unknown id is not a pass');
  assert.deepEqual(withPass.unknownIds, ['hub-voltage', 'robot-chek']);
  assert.equal(unknownIdsText(withPass), '"robot-chek" is not a Kinetic check: fix its line in the checklist');
  const three = suggestFor(['battery-rest', 'a-1', 'b-2', 'c-3'], input);
  assert.equal(unknownIdsText(three), '"b-2" and "c-3" are not Kinetic checks: fix their lines in the checklist');
});

test('the chips need live data, and Read now is offered only for an unread hub check', () => {
  const list = parseChecklist(
    ['# Pre-match', '', '- [ ] **1.1** Battery at rest', '  <!-- kinetic-check: battery-rest -->', '- [ ] **1.2** Hubs answer', '  <!-- kinetic-check: hubs-responding -->', '- [ ] **1.3** No checks here', ''].join('\n'),
  );
  const live = checkInputFrom(snap());
  const all = suggestionsFor(list.items, live);
  assert.deepEqual(Object.keys(all), ['i-1.1', 'i-1.2']);
  assert.deepEqual(suggestionsFor(list.items, checkInputFrom(snap({ status: 'disconnected' }))), {}, 'no chips without a robot');

  const unread = checkInputFrom(snap({ values: { 'Robot/Battery': 12.71 } }));
  const hubs = suggestFor(['hubs-responding'], unread);
  assert.equal(hubs.verdict, 'unknown');
  assert.match(hubs.text, /Read now turns it on for 3 s/);
  assert.equal(wantsHubReading(hubs, unread), true);
  assert.equal(wantsHubReading(suggestFor(['hubs-responding'], live), live), false, 'read already');
  assert.equal(wantsHubReading(suggestFor(['battery-rest'], unread), unread), false, 'not a hub check');
  const running = checkInputFrom(snap({ opModeState: { t: 'opmodeState', name: 'Driver TeleOp', state: 'RUNNING', ts: 0 } }));
  assert.equal(wantsHubReading(suggestFor(['hub-voltage-match'], running), running), false, 'a reading cannot fix "at rest"');
});

test('a suggestion that reads the same keeps its object (its card does not render again)', () => {
  const items = parseChecklist(['- [ ] **1** A', '  <!-- kinetic-check: battery-rest -->', '- [ ] **2** B', '  <!-- kinetic-check: config-name -->', ''].join('\n')).items;
  const a = suggestionsFor(items, checkInputFrom(snap()));
  const b = keepSameSuggestions(a, suggestionsFor(items, checkInputFrom(snap())));
  assert.equal(b, a, 'nothing changed: the same map');
  const c = keepSameSuggestions(a, suggestionsFor(items, checkInputFrom(snap({ values: { ...snap().values, 'Robot/Battery': 12.9 } }))));
  assert.notEqual(c, a);
  assert.notEqual(c['i-1'], a['i-1']);
  assert.equal(c['i-2'], a['i-2'], 'the unchanged step keeps its object');
  assert.deepEqual(keepSameSuggestions(a, {}), {});
});

test('the screen-reader names say the step and the result Accept sets', () => {
  assert.equal(stepName({ num: '2.1', text: 'Battery' }), 'step 2.1');
  assert.equal(stepName({ num: null, text: 'Charge the **battery**' }), 'step "Charge the battery"');
  assert.equal(acceptLabel({ num: '2.1', text: 'x' }, 'pass'), 'Accept the suggestion for step 2.1: mark it passed');
  assert.equal(acceptLabel({ num: '2.1', text: 'x' }, 'fail'), 'Accept the suggestion for step 2.1: mark it failed');
});

// ------------------------------------------------------------------------------------------------ Accept and Accept all

const MD = [
  '# Pre-match check',
  '',
  '## Power',
  '',
  '- [ ] **1.1** The battery is charged',
  '  <!-- kinetic-check: battery-rest -->',
  '- [ ] **1.2** The configuration is the competition one',
  '  <!-- kinetic-check: config-name -->',
  '- [ ] **1.3** The Robot Controller name follows the team number',
  '  <!-- kinetic-check: rc-name -->',
  '- [ ] **1.4** The hubs report no warnings',
  '  <!-- kinetic-check: hub-warnings -->',
  '- [ ] **1.5** Plain step',
  '',
].join('\n');

test('acceptSuggestion sets the status and adds the evidence as a "Kinetic suggestion" capture', () => {
  localStorage.clear();
  const list = parseChecklist(MD);
  const file = 'C:/robot/docs/PRE_MATCH.md';
  const s = suggestFor(list.items[0].checks, checkInputFrom(snap()));
  const at = '2026-01-02T10:00:00.000Z';
  assert.equal(acceptSuggestion(file, 'i-1.1', s.status, s.evidence, at, list.title), true);
  const session = loadSession(file, list);
  const r = session.results['i-1.1'];
  assert.equal(r.status, 'pass');
  assert.equal(r.doneAt, at);
  assert.equal(SUGGESTION_CAPTURE_TITLE, 'Kinetic suggestion');
  assert.deepEqual(r.captures, [{ at, text: 'Kinetic suggestion: Pass\nBattery at rest: 12.71 V' }]);
  assert.equal(session.title, 'Pre-match check');
  // the other steps are untouched, and the report shows the result and the capture
  assert.equal(session.results['i-1.2'].status, 'todo');
  const md = reportMarkdown(session, list);
  assert.match(md, /\[x\] PASS \*\*1\.1\*\*/);
  assert.match(md, /Kinetic suggestion: Pass/);

  // a warning is accepted as Fail, after a capture the step already had (appendCapture is unchanged)
  assert.equal(appendCapture(file, 'i-1.4', 'Earlier capture', at), true);
  assert.equal(acceptSuggestion(file, 'i-1.4', 'fail', 'Hub warnings: low battery', at), true);
  const r4 = loadSession(file, list).results['i-1.4'];
  assert.equal(r4.status, 'fail');
  assert.deepEqual(r4.captures.map((c) => c.text), ['Earlier capture', 'Kinetic suggestion: Fail\nHub warnings: low battery']);
  assert.equal(suggestionCaptureText('pass', '  '), 'Kinetic suggestion: Pass');
});

test('Accept all takes only steps still to do with a pass, warning, or fail suggestion', () => {
  localStorage.clear();
  const list = parseChecklist(MD);
  const file = 'C:/robot/docs/PRE_MATCH.md';
  const input = checkInputFrom(snap({ team: null, values: { ...snap().values, 'Robot/HubWarnings': ['Hub 2 low battery'] } }));
  const suggestions = suggestionsFor(list.items, input);
  assert.deepEqual(
    Object.fromEntries(Object.entries(suggestions).map(([id, s]) => [id, s.verdict])),
    { 'i-1.1': 'pass', 'i-1.2': 'pass', 'i-1.3': 'unknown', 'i-1.4': 'warn' },
  );
  const session = loadSession(file, list);
  // the team already skipped 1.2 by hand: Accept all leaves it alone
  session.results['i-1.2'] = { ...session.results['i-1.2'], status: 'skip' };
  const ids = acceptAllIds(list.items, session.results, suggestions);
  assert.deepEqual(ids, ['i-1.1', 'i-1.4'], 'not the done step, not the unknown one, not the step without checks');
  assert.deepEqual(acceptAllIds(list.items, {}, suggestions), ['i-1.1', 'i-1.2', 'i-1.4'], 'a step with no result yet counts as to do');
  assert.deepEqual(acceptAllIds(list.items, session.results, {}), [], 'nothing without suggestions');
});

// ------------------------------------------------------------------------------------------------ the page wiring (text)

test('the page wiring: a chip with Accept per step, Accept all in a toast, and nothing marked without a click', () => {
  const card = read('src/pages/testday/ItemCard.tsx');
  assert.match(card, /function SuggestionChip/);
  assert.match(card, /aria-label=\{acceptLabel\(item, accept\)\}/, 'Accept names the step and the result');
  assert.match(card, /aria-label=\{`Kinetic suggestion for \$\{stepName\(item\)\}`\}/);
  assert.match(card, /VERDICT_ICON\[s\.verdict\]/, 'an icon with every verdict');
  assert.match(card, /> Accept\n/);
  // the clicked button goes away (Accept) or waits (Read now): the focus is kept, never lost to the page
  assert.match(card, /aria-disabled=\{reading\}/, 'Read now keeps its focus while reading');
  assert.doesNotMatch(card, /\sdisabled=\{reading\}/, 'not the disabled attribute');
  assert.match(card, /closest<HTMLElement>\('\.testday-item'\)\?\.focus\(/, 'the focus moves to the step card after Accept');
  // the Read now name starts with its visible words (WCAG 2.5.3, label in name)
  assert.match(card, /`Read now for \$\{stepName\(item\)\}/);
  const page = read('src/pages/TestDayPage.tsx');
  assert.match(page, /Accept all suggestions \(\{acceptable\.length\}\)/);
  assert.match(page, /notify\(n \? `Accepted \$\{plural\(n, 'suggestion'\)\}/);
  assert.match(page, /onAccept=\{acceptOne\}/);
  // accept() runs only from the two click handlers (no effect marks a step)
  assert.equal((page.match(/\baccept\(/g) || []).length, 2);
  assert.doesNotMatch(page, /useEffect\(\(\) => \{[^}]*acceptSuggestion/);
  const audit = read('scripts/ui-audit/audit.mjs');
  const block = audit.slice(audit.lastIndexOf('// --- dg-chips ---'), audit.lastIndexOf('// --- end dg-chips ---'));
  assert.match(block, /async function visitTestDaySuggestions/);
  assert.match(audit, /\/\/ --- dg-chips ---\n\s*if \(p\.id === 'testday'\) await visitTestDaySuggestions\(page, combo, p\);\n\s*\/\/ --- end dg-chips ---/);
});
