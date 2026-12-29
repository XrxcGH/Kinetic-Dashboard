// The match-wide alliance (FIVE-FEATURES-DECISIONS section 4): the rules in src/robot/allianceRule.ts (the robot topic it
// follows, when it may change, and what to do when the app and the robot disagree), the Field card's alliance view in
// src/widgets/special/fieldConfig.ts (fieldViewMode, withAllianceView, pinViewPatch), and the wiring of the connection
// bar's chip, Practice, Shooter, and the robot library's Match/Alliance topic.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

// fieldConfig.ts imports modules whose own imports leave out the .ts extension (see tests/fieldConfig.test.mjs).
const hook = [
  'export async function resolve(spec, ctx, next) {',
  '  try { return await next(spec, ctx); } catch (e) {',
  "    if (/^[.][.]?[/]/.test(spec) && !/[.][a-z]+$/.test(spec)) return next(spec + '.ts', ctx);",
  '    throw e;',
  '  }',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const {
  MATCH_ALLIANCE_TOPIC,
  allianceChoiceNote,
  allianceLocked,
  allianceSyncStep,
  allianceWord,
  allianceWriteValue,
  otherAllianceOf,
  parseAlliance,
  robotAlliance,
  robotAllianceTopic,
  robotPick,
} = await import('../src/robot/allianceRule.ts');
const { ALLIANCE_VIEWS, fieldViewMode, pinViewPatch, withAllianceView } = await import('../src/widgets/special/fieldConfig.ts');

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const topic = (name, extra = {}) => ({ name, type: 'string', ...extra });

// ------------------------------------------------------------------------------------------------ values

test('parseAlliance reads red and blue in any case, and nothing else', () => {
  assert.equal(parseAlliance('red'), 'red');
  assert.equal(parseAlliance(' Blue '), 'blue');
  assert.equal(parseAlliance('RED'), 'red');
  for (const v of ['', 'green', null, undefined, 1, true]) assert.equal(parseAlliance(v), null, String(v));
  assert.equal(allianceWord('red'), 'Red');
  assert.equal(allianceWord('blue'), 'Blue');
  assert.equal(otherAllianceOf('red'), 'blue');
  assert.equal(otherAllianceOf('blue'), 'red');
});

// ------------------------------------------------------------------------------------------------ the robot topic

test("the robot's alliance topic: role matchAlliance, then Match/Alliance, then an older robot's Auto/Alliance chooser", () => {
  const byRole = { 'Team/Alliance': topic('Team/Alliance', { writable: true, meta: { role: 'matchAlliance' } }), [MATCH_ALLIANCE_TOPIC]: topic(MATCH_ALLIANCE_TOPIC) };
  assert.equal(robotAllianceTopic(byRole), 'Team/Alliance');
  assert.equal(robotAllianceTopic({ [MATCH_ALLIANCE_TOPIC]: topic(MATCH_ALLIANCE_TOPIC) }), MATCH_ALLIANCE_TOPIC);
  const chooser = { 'Auto/Alliance': topic('Auto/Alliance', { kind: 'chooser', writable: true, meta: { options: ['Red', 'Blue'] } }) };
  assert.equal(robotAllianceTopic(chooser), 'Auto/Alliance');
  // An Auto/Alliance that is not a chooser is not an alliance the app may write.
  assert.equal(robotAllianceTopic({ 'Auto/Alliance': topic('Auto/Alliance') }), undefined);
  assert.equal(robotAllianceTopic({}), undefined);
  assert.equal(MATCH_ALLIANCE_TOPIC, 'Match/Alliance');
});

test('robotAlliance reports the value, or null while the robot knows none, and whether the app may write it', () => {
  const topics = { [MATCH_ALLIANCE_TOPIC]: topic(MATCH_ALLIANCE_TOPIC, { writable: true, meta: { role: 'matchAlliance' } }) };
  assert.deepEqual(robotAlliance(topics, { [MATCH_ALLIANCE_TOPIC]: 'blue' }), { topic: MATCH_ALLIANCE_TOPIC, value: 'blue', writable: true });
  assert.deepEqual(robotAlliance(topics, { [MATCH_ALLIANCE_TOPIC]: '' }), { topic: MATCH_ALLIANCE_TOPIC, value: null, writable: true });
  const byDefault = { [MATCH_ALLIANCE_TOPIC]: topic(MATCH_ALLIANCE_TOPIC, { writable: true, meta: { role: 'matchAlliance', default: true } }) };
  assert.deepEqual(robotAlliance(byDefault, { [MATCH_ALLIANCE_TOPIC]: 'blue' }), { topic: MATCH_ALLIANCE_TOPIC, value: 'blue', writable: true, isDefault: true });
  assert.deepEqual(robotAlliance({}, {}), { topic: undefined, value: null, writable: false });
});

test("allianceWriteValue writes a chooser's own option, else red or blue", () => {
  const chooser = { name: 'Auto/Alliance', type: 'string', kind: 'chooser', meta: { options: ['RED', 'BLUE'] } };
  assert.equal(allianceWriteValue(chooser, 'blue'), 'BLUE');
  assert.equal(allianceWriteValue({ ...chooser, meta: { options: ['Red', 'Blue'] } }, 'red'), 'Red');
  assert.equal(allianceWriteValue({ ...chooser, meta: { options: ['Near', 'Far'] } }, 'red'), 'Red');
  assert.equal(allianceWriteValue(topic(MATCH_ALLIANCE_TOPIC), 'blue'), 'blue');
  assert.equal(allianceWriteValue(undefined, 'red'), 'red');
  // A library from 1.9.29 tells a person's pick from an older app's remembered alliance by the capital.
  assert.equal(allianceWriteValue(topic(MATCH_ALLIANCE_TOPIC, { meta: { pick: '' } }), 'blue'), 'Blue');
});

// ------------------------------------------------------------------------------------------------ when and who wins

test('the alliance is locked only while the connected robot runs an OpMode (editable while stopped or in INIT)', () => {
  assert.equal(allianceLocked({ state: 'RUNNING' }, true), true);
  assert.equal(allianceLocked({ state: 'INIT' }, true), false);
  assert.equal(allianceLocked({ state: 'STOPPED' }, true), false);
  assert.equal(allianceLocked(null, true), false);
  // A replay or no robot: nothing to protect.
  assert.equal(allianceLocked({ state: 'RUNNING' }, false), false);
});

test('sync: without a waiting pick the app only follows; a waiting pick is sent, waits, or asks', () => {
  const robot = (value, pick, more = {}) => ({ topic: MATCH_ALLIANCE_TOPIC, value, writable: true, ...(pick === '' ? { isDefault: true } : {}), pick, ...more });
  const none = { topic: undefined, value: null, writable: false };
  const red = { alliance: 'red', base: '', offline: true };
  const write = { kind: 'write', topic: MATCH_ALLIANCE_TOPIC, value: 'red' };
  for (const r of [robot('blue', 'a-1'), robot('blue', ''), robot(null, ''), none]) assert.deepEqual(allianceSyncStep(r, 'STOPPED', null), { kind: 'follow' });
  assert.equal(robotPick(robot('blue', 'a-1')), 'a-1:blue');
  assert.equal(robotPick(robot('blue', '')), '');
  // Nobody picked on the robot: the pick wins over the default, also over the same color.
  assert.deepEqual(allianceSyncStep(robot('blue', ''), 'STOPPED', red), write);
  assert.deepEqual(allianceSyncStep(robot('red', ''), 'STOPPED', red), write);
  assert.deepEqual(allianceSyncStep(robot('blue', 'a-1'), 'STOPPED', { ...red, base: 'a-1:blue' }), write);
  // The robot restarted and nobody picked there: also sent, as from an app that was started since.
  assert.deepEqual(allianceSyncStep(robot(null, ''), 'STOPPED', { ...red, base: 'a-1:blue' }), write);
  assert.deepEqual(allianceSyncStep(robot(null, ''), 'INIT', { ...red, base: 'a-1:blue' }), { kind: 'ask' });
  // Another pick.
  assert.deepEqual(allianceSyncStep(robot('blue', 'a-2'), 'STOPPED', { ...red, base: 'a-1:blue' }), { kind: 'ask' });
  // INIT: only a pick made on this connection.  A run: never.
  assert.deepEqual(allianceSyncStep(robot('blue', ''), 'INIT', red), { kind: 'ask' });
  assert.deepEqual(allianceSyncStep(robot('blue', ''), 'INIT', { ...red, offline: false }), write);
  assert.deepEqual(allianceSyncStep(robot('blue', ''), 'RUNNING', { ...red, offline: false }), { kind: 'wait' });
  assert.deepEqual(allianceSyncStep(none, 'STOPPED', red), { kind: 'wait' });
  // The robot has it already, or a newer pick came after the question.
  assert.deepEqual(allianceSyncStep(robot('red', 'a-2'), 'INIT', red), { kind: 'follow', drop: true });
  assert.deepEqual(allianceSyncStep(robot('blue', 'a-2'), 'STOPPED', { ...red, asked: 'a-2:blue' }), { kind: 'ask' });
  assert.deepEqual(allianceSyncStep(robot('blue', 'a-3'), 'STOPPED', { ...red, asked: 'a-2:blue' }), { kind: 'follow', drop: true });
});
// ------------------------------------------------------------------------------------------------ the Field card's view

test("a Field card follows the alliance until its view is fixed; a turned card saved before keeps its view", () => {
  assert.deepEqual(ALLIANCE_VIEWS, { red: { rotation: 90, mirror: false }, blue: { rotation: 270, mirror: false } });
  assert.equal(fieldViewMode({ rotation: 0, mirror: false }), 'alliance');
  assert.equal(fieldViewMode({}), 'alliance');
  assert.equal(fieldViewMode({ rotation: 180, mirror: false }), 'fixed');
  assert.equal(fieldViewMode({ rotation: 0, mirror: true }), 'fixed');
  assert.equal(fieldViewMode({ view: 'fixed', rotation: 0, mirror: false }), 'fixed');
  assert.equal(fieldViewMode({ view: 'alliance', rotation: 180, mirror: true }), 'alliance');
});

test('withAllianceView shows the alliance side while following, and leaves a fixed card alone', () => {
  const c = { rotation: 0, mirror: false, tools: 'always' };
  assert.deepEqual(withAllianceView(c, 'red'), { rotation: 90, mirror: false, tools: 'always' });
  assert.deepEqual(withAllianceView(c, 'blue'), { rotation: 270, mirror: false, tools: 'always' });
  const fixed = { view: 'fixed', rotation: 0, mirror: true };
  assert.equal(withAllianceView(fixed, 'blue') === fixed, true, 'the same object');
  const shown = { view: 'alliance', rotation: 90, mirror: false };
  assert.equal(withAllianceView(shown, 'red') === shown, true, 'no copy when it already shows the side');
});

test('a rotate or mirror from the card pins the view it turns to, starting from what the card shows', () => {
  const c = { rotation: 0, mirror: false };
  const shown = { rotation: 270, mirror: false };
  assert.deepEqual(pinViewPatch(c, shown, { mirror: true }), { mirror: true, view: 'fixed', rotation: 270 });
  assert.deepEqual(pinViewPatch(c, shown, { rotation: 0 }), { rotation: 0, view: 'fixed', mirror: false });
  // Other changes, a fixed card, and an explicit view pass as they are.
  assert.deepEqual(pinViewPatch(c, shown, { tools: 'off' }), { tools: 'off' });
  assert.deepEqual(pinViewPatch({ view: 'fixed', rotation: 0, mirror: false }, shown, { rotation: 90 }), { rotation: 90 });
  assert.deepEqual(pinViewPatch(c, shown, { view: 'alliance', rotation: 0 }), { view: 'alliance', rotation: 0 });
});

// ------------------------------------------------------------------------------------------------ wiring

test('the connection bar has the alliance chip: color, a shape per alliance, and the word; locked while an OpMode runs', () => {
  const bar = read('src/shell/ConnectionBar.tsx');
  assert.match(bar, /<AllianceChip iconOnly=/);
  assert.match(bar, /startMatchAlliance\(\);\n\s*linkPracticeAlliance\(\);/);
  assert.match(bar, /aria-disabled=\{locked \|\| undefined\}/);
  assert.match(bar, /onClick=\{\(\) => void setMatchAlliance\(a\)\}/);
  assert.match(bar, /<AllianceMark alliance=\{a\} \/>/);
  // Set on the robot or not differs in the outline and the mark, not only in color.
  const css = read('src/shell/shell.css');
  assert.match(css, /\.connbar-alliance-btn\.shown,[^}]*border: 2px dashed/);
  assert.match(css, /\.connbar-alliance\.set \.connbar-alliance-btn\.shown \{[^}]*border-style: solid;/);
});

test('Windows contrast themes: the set alliance keeps its mark, and the other one has no outline (M-14)', () => {
  const css = read('src/styles/forcedColors.css');
  assert.match(css, /:not\(\[style\*='background'\], \[style\*='background'\] \*, \.switch-track, \.alliance-mark\)/);
  assert.match(css, /\[aria-pressed='true'\][^{]*\.alliance-mark \{\s*background: HighlightText !important;/);
  assert.match(css, /\.connbar-alliance-btn:not\(\.shown, \.ask\) \{\s*border-color: Canvas !important;/);
});

test('Windows contrast themes: a mark is hollow and filled as in the normal ones, so a pick that waits shows (P-18)', () => {
  const hollow = /(\.connbar-alliance:not\(\.set, \.waiting\) \.connbar-alliance-btn\.shown \.alliance-mark,\s*\.connbar-alliance-btn\.ask \.alliance-mark) \{([^}]*)\}/;
  const normal = hollow.exec(read('src/shell/shell.css'));
  const forced = hollow.exec(read('src/styles/forcedColors.css'));
  assert.ok(normal);
  assert.match(forced?.[2] ?? '', /background: ButtonFace !important;\s*box-shadow: inset 0 0 0 2px ButtonText !important;/);
});

test('every Red and Blue choice uses the one alliance mark: a circle for red and a square for blue', () => {
  const css = read('src/styles/theme/status.css');
  assert.match(css, /\.alliance-mark \{[^}]*border-radius: 50%;/);
  assert.match(css, /\.alliance-mark\.blue \{[^}]*border-radius: 2px;/);
  for (const f of ['src/autobuilder/Toolbar.tsx', 'src/pages/PracticePage.tsx', 'src/practice/Scorer.tsx', 'src/pages/autos/RouteSteps.tsx']) assert.match(read(f), /<AllianceMark /, f);
});

test('Practice and Shooter read the match-wide alliance', () => {
  const link = read('src/practice/allianceLink.ts');
  assert.match(link, /useMatchAllianceStore\.subscribe\(push\)/);
  assert.match(link, /void setMatchAlliance\(s\.alliance\)/);
  const shooter = read('src/pages/ShooterPage.tsx');
  assert.match(shooter, /const matchAlliance = useMatchAlliance\(\);/);
  assert.match(shooter, /alliance=\{matchAlliance\}/);
  assert.doesNotMatch(shooter, /practiceAlliance/);
});

test("the dashboard Field card follows the alliance; the Field settings offer Alliance side or Fixed", () => {
  const widget = read('src/widgets/special/FieldWidget.tsx');
  assert.match(widget, /const \[config, setConfig\] = useAllianceView\(stored, setStored\);/);
  const settings = read('src/widgets/special/FieldSettings.tsx');
  assert.match(settings, /ariaLabel="View follows"/);
  assert.match(settings, /\{ value: 'alliance', label: 'Alliance side' \}/);
  assert.match(settings, /\{ value: 'fixed', label: 'Fixed' \}/);
});

test("the robot library's alliance topic, role, and value words match the app's", () => {
  const java = read('../robot/src/com/kinetic/Kinetic.java');
  assert.match(java, /public static final String ALLIANCE_TOPIC = "Match\/Alliance";/);
  const roles = read('../robot/src/com/kinetic/KineticRoles.java');
  assert.match(roles, /public static final String MATCH_ALLIANCE = "matchAlliance";/);
  // KineticAuto's chooser and the simulator's both offer "Red" and "Blue" (the same case).
  assert.match(read('../robot/src/com/kinetic/auto/KineticAuto.java'), /ALLIANCE_OPTIONS = \{"Red", "Blue"\}/);
  assert.match(read('../robot/sim/src/com/kinetic/sim/SimRoute.java'), /static final String\[\] ALLIANCES = \{"Red", "Blue"\};/);
});

test('the chooser says that the OpMode is fixed to an alliance, also while nobody picked', () => {
  const note = (meta, value = 'blue') => allianceChoiceNote(robotAlliance({ [MATCH_ALLIANCE_TOPIC]: topic(MATCH_ALLIANCE_TOPIC, { writable: true, meta }) }, { [MATCH_ALLIANCE_TOPIC]: value }));
  assert.equal(note({ pick: '', default: true, fixed: 'blue' }), 'This OpMode is fixed to Blue.');
  assert.equal(note({ pick: '', default: true }), 'Nobody picked. Blue is the default.');
  assert.equal(note({ pick: 'a-1', fixed: 'blue' }), null, 'the pick is used');
  assert.equal(note({ pick: 'a-1', fixed: 'red', inUse: 'red' }), 'This OpMode is fixed to Red. Blue stays for the next one.');
});
