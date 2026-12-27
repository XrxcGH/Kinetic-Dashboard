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
  allianceLocked,
  allianceSyncStep,
  allianceWord,
  allianceWriteValue,
  otherAllianceOf,
  parseAlliance,
  robotAlliance,
  robotAllianceTopic,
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

test("sync: the robot's value wins, the app writes its own while the robot reports none, and nothing happens offline or busy", () => {
  const robot = (value, writable = true) => ({ topic: MATCH_ALLIANCE_TOPIC, value, writable });
  const base = { live: true, busy: false, locked: false, app: 'red' };
  assert.deepEqual(allianceSyncStep({ ...base, robot: robot('blue') }), { kind: 'adopt', alliance: 'blue' });
  assert.deepEqual(allianceSyncStep({ ...base, robot: robot('red') }), { kind: 'none' });
  assert.deepEqual(allianceSyncStep({ ...base, robot: robot(null) }), { kind: 'write', topic: MATCH_ALLIANCE_TOPIC, value: 'red' });
  // The robot's own value is adopted even while an OpMode runs (the robot code set it); the app never writes then.
  assert.deepEqual(allianceSyncStep({ ...base, locked: true, robot: robot('blue') }), { kind: 'adopt', alliance: 'blue' });
  assert.deepEqual(allianceSyncStep({ ...base, locked: true, robot: robot(null) }), { kind: 'none' });
  assert.deepEqual(allianceSyncStep({ ...base, robot: robot(null, false) }), { kind: 'none' });
  assert.deepEqual(allianceSyncStep({ ...base, live: false, robot: robot('blue') }), { kind: 'none' });
  assert.deepEqual(allianceSyncStep({ ...base, busy: true, robot: robot('blue') }), { kind: 'none' });
  assert.deepEqual(allianceSyncStep({ ...base, robot: { topic: undefined, value: null, writable: false } }), { kind: 'none' });
});

test("sync: a person's pick wins over an OpMode's default, but not over the robot's own pick or while the OpMode runs", () => {
  const robot = { topic: MATCH_ALLIANCE_TOPIC, value: 'blue', writable: true, isDefault: true };
  const base = { live: true, busy: false, locked: false, app: 'red', picked: true };
  const write = { kind: 'write', topic: MATCH_ALLIANCE_TOPIC, value: 'red' };
  assert.deepEqual(allianceSyncStep({ ...base, robot }), write);
  // Also when they agree: the robot does not know yet that a person picked it.
  assert.deepEqual(allianceSyncStep({ ...base, robot: { ...robot, value: 'red' } }), write);
  assert.deepEqual(allianceSyncStep({ ...base, robot: { ...robot, isDefault: undefined } }), { kind: 'adopt', alliance: 'blue' });
  assert.deepEqual(allianceSyncStep({ ...base, locked: true, robot }), { kind: 'adopt', alliance: 'blue' });
  assert.deepEqual(allianceSyncStep({ ...base, picked: false, robot }), { kind: 'adopt', alliance: 'blue' });
  // A pick made while the app was not connected is newer than the robot's own.
  const own = { ...robot, isDefault: undefined };
  assert.deepEqual(allianceSyncStep({ ...base, offline: true, robot: own }), write);
  assert.deepEqual(allianceSyncStep({ ...base, offline: true, robot: { ...own, value: 'red' } }), { kind: 'none' });
  assert.deepEqual(allianceSyncStep({ ...base, offline: true, locked: true, robot: own }), { kind: 'adopt', alliance: 'blue' });
  assert.deepEqual(allianceSyncStep({ ...base, offline: true, robot: { ...own, writable: false } }), { kind: 'adopt', alliance: 'blue' });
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
  assert.match(bar, /<AllianceChip iconOnly=\{iconOnly\} \/>/);
  assert.match(bar, /startMatchAlliance\(\);\n\s*linkPracticeAlliance\(\);/);
  assert.match(bar, /aria-disabled=\{locked \|\| undefined\}/);
  assert.match(bar, /onClick=\{\(\) => void swapMatchAlliance\(\)\}/);
  assert.match(bar, /<AllianceMark alliance=\{alliance\} \/>/);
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
