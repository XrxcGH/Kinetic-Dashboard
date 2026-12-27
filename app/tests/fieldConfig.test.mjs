// Unit tests for src/widgets/special/fieldConfig.ts (the Field widget's config: sizes, app defaults, frames, the robot
// footprint with its settings hint, and the Auto Builder project's no-go areas).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
//
// fieldConfig.ts imports the field presets, whose own import of the season field leaves out the .ts extension (Vite
// resolves it; plain Node does not).  So this file adds ".ts" to relative imports Node cannot find.  Each test file runs
// in its own process, so the hook does not reach the other tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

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
  COMPARE_AUTO,
  FIELD_DEFAULTS,
  GHOST_HIDE_MS,
  GHOST_MIN_ALPHA,
  compareModeOf,
  displayFrameOf,
  effectiveCompareTopic,
  fieldPoseTopics,
  ghostAgeText,
  ghostCaptureAgeTopic,
  ghostReadoutText,
  ghostState,
  ghostValidTopic,
  fieldSizeOf,
  fieldStatusLine,
  fieldToolsMode,
  fieldToolsShown,
  inchesText,
  keepOutAlliance,
  keepOutHint,
  keepOutsFit,
  NEW_FIELD_TOOLS,
  overlayLayerChoices,
  resolveFieldConfig,
  robotSizeOf,
  robotSizeText,
  tilesOf,
  topicFrameOf,
} = await import('../src/widgets/special/fieldConfig.ts');
const { chipPx, menuTools, splitTools } = await import('../src/widgets/special/fieldToolbar.ts');
const { rankPoseTopics } = await import('../src/robot/poseRank.ts');
const { DEFAULT_FIELD_PRESET, FIELD_PRESETS } = await import('../src/field/presets/index.ts');

const season = FIELD_PRESETS.find((p) => p.id === DEFAULT_FIELD_PRESET);
const noTopics = { topics: {}, values: {} };

test('fieldSizeOf: the preset size, else the configured size, else 144', () => {
  assert.equal(fieldSizeOf({ preset: DEFAULT_FIELD_PRESET, fieldSize: 100 }), season.size);
  // undefined (an old layout) means the season field
  assert.equal(fieldSizeOf({ preset: undefined, fieldSize: 100 }), season.size);
  assert.equal(fieldSizeOf({ preset: 'plain', fieldSize: 120 }), 120);
  assert.equal(fieldSizeOf({ preset: 'plain', fieldSize: 0 }), 144);
  assert.equal(fieldSizeOf({ preset: 'plain', fieldSize: -5 }), 144);
});

test('tilesOf: the preset tiles, else the configured count, rounded and at least 1', () => {
  assert.equal(tilesOf({ preset: DEFAULT_FIELD_PRESET, tiles: 3 }), Math.max(1, Math.round(season.tiles)));
  assert.equal(tilesOf({ preset: 'plain', tiles: 4.4 }), 4);
  assert.equal(tilesOf({ preset: 'plain', tiles: 0 }), 1);
});

test('resolveFieldConfig fills the defaults and the app settings', () => {
  const r = resolveFieldConfig({}, {});
  assert.equal(r.frame, 'auto');
  assert.equal(r.preset, DEFAULT_FIELD_PRESET);
  assert.equal(r.appRobot, undefined);
  assert.equal(r.projectRobot, undefined);
  assert.equal(r.compareTopic, FIELD_DEFAULTS.compareTopic);
  assert.equal(r.tiles, 6);

  const app = { frame: 'ftc', preset: 'plain', robotW: 16, robotL: 17 };
  const a = resolveFieldConfig({ tiles: 4 }, app);
  assert.equal(a.frame, 'ftc');
  assert.equal(a.preset, 'plain');
  assert.deepEqual(a.appRobot, { w: 16, l: 17 });
  assert.equal(a.tiles, 4);

  // the widget's own settings win over the app's
  const own = resolveFieldConfig({ frame: 'pedro', preset: DEFAULT_FIELD_PRESET }, app);
  assert.equal(own.frame, 'pedro');
  assert.equal(own.preset, DEFAULT_FIELD_PRESET);

  // the app robot size needs both sides
  assert.equal(resolveFieldConfig({}, { robotW: 16 }).appRobot, undefined);

  // the Auto Builder project's robot is carried; a missing or empty one is left out
  assert.deepEqual(resolveFieldConfig({}, app, { w: 17.5, l: 19 }).projectRobot, { w: 17.5, l: 19 });
  assert.equal(resolveFieldConfig({}, app, null).projectRobot, undefined);
  assert.equal(resolveFieldConfig({}, app, { w: 0, l: 19 }).projectRobot, undefined);
});

test('no-go areas are off by default, also in saved layouts without the key', () => {
  assert.equal(FIELD_DEFAULTS.showKeepOuts, false);
  assert.equal(resolveFieldConfig({ tiles: 4 }, {}).showKeepOuts, false);
  assert.equal(resolveFieldConfig({ showKeepOuts: true }, {}).showKeepOuts, true);
});

test('topicFrameOf and displayFrameOf', () => {
  const ftcTopic = { name: 'Robot', type: 'double[]', kind: 'pose', meta: { frame: 'ftc' } };
  const bare = { name: 'Robot', type: 'double[]', kind: 'pose' };
  assert.equal(topicFrameOf(ftcTopic, 'pedro'), 'ftc');
  assert.equal(topicFrameOf(bare, 'auto'), 'pedro');
  assert.equal(topicFrameOf(bare, 'ftc'), 'ftc');
  assert.equal(topicFrameOf(undefined, 'auto'), 'pedro');

  assert.equal(displayFrameOf('auto', ftcTopic), 'ftc');
  assert.equal(displayFrameOf('auto', undefined), 'pedro');
  assert.equal(displayFrameOf('pedro', ftcTopic), 'pedro');
});

test('robotSizeOf: widget, then robot code, then route, then the Auto Builder project, then app, then 18 x 18', () => {
  const st = {
    topics: {
      Robot: { name: 'Robot', type: 'double[]', kind: 'pose', meta: { robot: { w: 14, l: 15 } } },
      Other: { name: 'Other', type: 'double[]', kind: 'pose' },
    },
    values: {
      Route: { name: 'R', id: 'r', frame: 'pedro', robot: { w: 16, l: 17.5 }, steps: [{ kind: 'start', pose: [0, 0, 0] }] },
    },
  };
  const app = { w: 12, l: 13 };
  const proj = { w: 17.5, l: 19 };
  assert.deepEqual(robotSizeOf({ robotW: 10, robotL: 11, appRobot: app, projectRobot: proj }, st, ['Robot'], ['Route']), { w: 10, l: 11, source: 'widget' });
  // meta beats route beats project beats app beats default
  assert.deepEqual(robotSizeOf({ appRobot: app, projectRobot: proj }, st, ['Other', 'Robot'], ['Route']), { w: 14, l: 15, source: 'robot' });
  assert.deepEqual(robotSizeOf({ appRobot: app, projectRobot: proj }, st, ['Other'], ['Route']), { w: 16, l: 17.5, source: 'route' });
  assert.deepEqual(robotSizeOf({ appRobot: app, projectRobot: proj }, st, ['Other'], []), { w: 17.5, l: 19, source: 'project' });
  assert.deepEqual(robotSizeOf({ projectRobot: proj }, noTopics, [], []), { w: 17.5, l: 19, source: 'project' });
  assert.deepEqual(robotSizeOf({ appRobot: app }, st, ['Other'], []), { w: 12, l: 13, source: 'app' });
  assert.deepEqual(robotSizeOf({}, noTopics, [], []), { w: 18, l: 18, source: 'default' });
  // a half-set or non-positive override is ignored
  assert.equal(robotSizeOf({ robotW: 10 }, noTopics, [], []).source, 'default');
  assert.equal(robotSizeOf({ robotW: 0, robotL: 12 }, noTopics, [], []).source, 'default');
});

test('robotSizeText names the source', () => {
  assert.equal(robotSizeText({ w: 16.125, l: 17.25, source: 'robot' }), '16.13 × 17.25 in, from the robot code');
  assert.equal(robotSizeText({ w: 16, l: 16, source: 'widget' }), '16 × 16 in, set here');
  assert.equal(robotSizeText({ w: 16, l: 17.5, source: 'route' }), "16 × 17.5 in, from the robot code's route");
  assert.equal(robotSizeText({ w: 17.5, l: 19, source: 'project' }), '17.5 × 19 in, from the Auto Builder project');
  assert.equal(robotSizeText({ w: 12, l: 13, source: 'app' }), '12 × 13 in, the app default');
  assert.equal(robotSizeText({ w: 18, l: 18, source: 'default' }), '18 × 18 in, the FTC maximum (the robot code does not publish its size)');
});

// ------------------------------------------------------------------------------------------------ no-go areas

const area = (id, patch = {}) => ({ id, name: id, poly: [[0, 0], [10, 0], [10, 10]], circle: null, marginIn: 0, alliance: 'both', autoOnly: false, enabled: true, ...patch });
const fieldProject = (patch = {}) => ({
  source: 'folder',
  label: 'the project folder',
  robot: { w: 18, l: 18 },
  keepOuts: [area('a'), area('b'), area('c', { enabled: false })],
  defaultAlliance: 'blue',
  fieldSizeIn: season.size,
  ...patch,
});

test('keepOutsFit: the same field size within half an inch', () => {
  assert.equal(keepOutsFit({ fieldSizeIn: 141.348 }, season.size), true);
  assert.equal(keepOutsFit({ fieldSizeIn: 141.348 }, 141.8), true);
  assert.equal(keepOutsFit({ fieldSizeIn: 141.348 }, 144), false);
  // the default field is the season preset, not the plain 144 in size
  assert.equal(keepOutsFit({ fieldSizeIn: 141.348 }, fieldSizeOf(resolveFieldConfig({}, {}))), true);
});

test('keepOutAlliance: the first route plan, then the alliance chooser, then the project default', () => {
  const p = { defaultAlliance: 'blue' };
  const plan = (alliance) => ({ name: 'R', id: 'r', frame: 'pedro', alliance, steps: [{ kind: 'start', pose: [0, 0, 0] }] });
  assert.equal(keepOutAlliance({ values: { Route: plan('red'), 'Auto/Alliance': 'Blue' } }, ['Route'], p), 'red');
  assert.equal(keepOutAlliance({ values: { Route: plan(undefined), 'Auto/Alliance': 'Red' } }, ['Route'], p), 'red');
  assert.equal(keepOutAlliance({ values: { 'Auto/Alliance': 'RED alliance' } }, [], p), 'red');
  assert.equal(keepOutAlliance({ values: { 'Auto/Alliance': 'Ready' } }, [], p), 'blue');
  assert.equal(keepOutAlliance({ values: {} }, [], { defaultAlliance: 'red' }), 'red');
});

test('keepOutHint names the source or says why nothing shows', () => {
  const S = season.size;
  assert.equal(
    keepOutHint({ project: fieldProject(), status: 'ready', message: '' }, S),
    'No-go areas from the project folder: 2 (1 more turned off). Hatched where they apply now; dashed for the other alliance, and for AUTO-only areas during TeleOp.',
  );
  assert.match(
    keepOutHint({ project: fieldProject({ label: 'the open Auto Builder project', keepOuts: [area('a')] }), status: 'ready', message: '' }, S),
    /^No-go areas from the open Auto Builder project: 1. /,
  );
  assert.equal(
    keepOutHint({ project: fieldProject({ label: 'the robot', keepOuts: [area('a', { enabled: false })] }), status: 'ready', message: '' }, S),
    'No-go areas from the robot: the only one is turned off.',
  );
  assert.equal(
    keepOutHint({ project: fieldProject({ keepOuts: [area('a', { enabled: false }), area('b', { enabled: false })] }), status: 'ready', message: '' }, S),
    'No-go areas from the project folder: all 2 are turned off.',
  );
  assert.equal(
    keepOutHint({ project: fieldProject({ label: 'the open Auto Builder project', keepOuts: [] }), status: 'ready', message: '' }, S),
    'The open Auto Builder project has no no-go areas.',
  );
  assert.equal(
    keepOutHint({ project: fieldProject(), status: 'ready', message: '' }, 144),
    'The Auto Builder project is for a ' + inchesText(S) + ' in field and this field is 144 in, so its no-go areas are not shown.',
  );
  const none = 'No Auto Builder project found for the no-go areas: make one on the Auto Builder page.';
  assert.equal(keepOutHint({ project: null, status: 'missing', message: '' }, S), none);
  assert.equal(keepOutHint({ project: null, status: 'none', message: '' }, S), none);
  assert.equal(keepOutHint({ project: null, status: 'error', message: 'Could not read it.' }, S), 'Could not read it.');
  assert.equal(keepOutHint({ project: null, status: 'loading', message: '' }, S), 'No-go areas: looking for the Auto Builder project.');
});

test('inchesText keeps at most two decimals', () => {
  assert.equal(inchesText(141.348), '141.35');
  assert.equal(inchesText(144), '144');
});

// ------------------------------------------------------------------------------------------------ vision ghost

/** The simulator's poses: odometry Field/Robot (group Robot, which has a chassisSpeeds topic), the planned
 *  Field/AutoPose, and the Limelight's vision pose (role visionPose, group Limelight) with its validity topic. */
const pose = (meta = {}) => ({ kind: 'pose', type: 'double[]', meta });
/** TopicInfo carries its own name (findTopicByRole returns it). */
const named = (map) => Object.fromEntries(Object.entries(map).map(([name, t]) => [name, { name, ...t }]));
const simTopics = named({
  'Field/AutoPose': pose(),
  'Field/Robot': pose({ group: 'Robot' }),
  'Robot/Velocity': { kind: 'number', type: 'double[]', meta: { role: 'chassisSpeeds', group: 'Robot' } },
  'Field/Limelight': pose({ role: 'visionPose', group: 'Limelight', frame: 'ftc' }),
  'Limelight/valid': { kind: 'boolean', type: 'boolean', meta: { role: 'visionValid', group: 'Limelight' } },
});

test('compareModeOf: the built-in default is automatic, empty is off, any other name is a topic', () => {
  assert.equal(COMPARE_AUTO, 'Field/Vision');
  assert.equal(FIELD_DEFAULTS.compareTopic, COMPARE_AUTO);
  assert.equal(compareModeOf(COMPARE_AUTO), 'auto');
  assert.equal(compareModeOf(undefined), 'auto');
  // a saved layout where the user cleared the field keeps meaning "no ghost"
  assert.equal(compareModeOf(''), 'off');
  assert.equal(compareModeOf('  '), 'off');
  assert.equal(compareModeOf('Webcam/Pose'), 'topic');
});

test('effectiveCompareTopic resolves the vision pose by role, never for the only pose', () => {
  assert.equal(effectiveCompareTopic(COMPARE_AUTO, simTopics), 'Field/Limelight');
  assert.equal(effectiveCompareTopic('', simTopics), undefined);
  assert.equal(effectiveCompareTopic('Field/AutoPose', simTopics), 'Field/AutoPose');
  // the vision pose is the robot's only pose: it is the main robot, with no ghost
  assert.equal(effectiveCompareTopic(COMPARE_AUTO, { 'Field/Limelight': simTopics['Field/Limelight'] }), undefined);
  // a renamed camera group and pose name still resolve by role (any team's names)
  const webcam = named({
    'Field/Drive': pose({ group: 'Drive' }),
    'Drive/Heading': { kind: 'number', type: 'double', meta: { role: 'heading', group: 'Drive' } },
    'Cam/BotPose': pose({ role: 'visionPose', group: 'Front Cam' }),
  });
  assert.equal(effectiveCompareTopic(COMPARE_AUTO, webcam), 'Cam/BotPose');
  // older robot code: the legacy name, no role
  assert.equal(effectiveCompareTopic(COMPARE_AUTO, named({ 'Field/Robot': pose(), 'Field/Vision': pose() })), 'Field/Vision');
  // no vision pose at all
  assert.equal(effectiveCompareTopic(COMPARE_AUTO, named({ 'Field/Robot': pose() })), undefined);
});

test('fieldPoseTopics: odometry first, the ghost left out, the only pose kept as main', () => {
  const ranked = rankPoseTopics(simTopics);
  const cmp = effectiveCompareTopic(COMPARE_AUTO, simTopics);
  // Field/Robot stays main while Kinetic Auto publishes Field/AutoPose (which sorts first by name)
  assert.deepEqual(fieldPoseTopics(null, ranked, cmp, simTopics), ['Field/Robot', 'Field/AutoPose']);
  assert.deepEqual(fieldPoseTopics([], ranked, cmp, simTopics), ['Field/Robot', 'Field/AutoPose']);
  // ghost off: the vision pose is not drawn as a robot either (a stale camera estimate is not a robot)
  assert.deepEqual(fieldPoseTopics(null, ranked, undefined, simTopics), ['Field/Robot', 'Field/AutoPose']);
  // a configured list is kept as is, without a ghost the user typed
  assert.deepEqual(fieldPoseTopics(['Field/Limelight', 'Field/AutoPose'], ranked, 'Field/Limelight', simTopics), ['Field/AutoPose']);
  // a layout whose only robot is the vision pose: automatic draws no ghost, so the vision pose is the main robot
  const layout = ['Field/Limelight'];
  assert.equal(effectiveCompareTopic(COMPARE_AUTO, simTopics, layout), undefined);
  assert.deepEqual(fieldPoseTopics(layout, ranked, effectiveCompareTopic(COMPARE_AUTO, simTopics, layout), simTopics), ['Field/Limelight']);
  // a configured list without the vision pose keeps the automatic ghost
  assert.equal(effectiveCompareTopic(COMPARE_AUTO, simTopics, ['Field/Robot']), 'Field/Limelight');
  // a typed topic stays the ghost even when the list names it
  assert.equal(effectiveCompareTopic('Field/Limelight', simTopics, layout), 'Field/Limelight');
  const only = { 'Field/Limelight': simTopics['Field/Limelight'] };
  assert.deepEqual(fieldPoseTopics(null, rankPoseTopics(only), effectiveCompareTopic(COMPARE_AUTO, only), only), ['Field/Limelight']);
});

test('ghostValidTopic and ghostCaptureAgeTopic look in the pose camera group', () => {
  assert.equal(ghostValidTopic(simTopics, 'Field/Limelight'), 'Limelight/valid');
  // no meta.group: no validity gate (the folder "Field" is not a camera)
  assert.equal(ghostValidTopic({ ...simTopics, ...named({ 'Field/Vision': pose() }) }, 'Field/Vision'), undefined);
  assert.equal(ghostCaptureAgeTopic(simTopics, 'Field/Limelight'), undefined);
  const capNamed = { ...simTopics, ...named({ 'Limelight/captureAgeMs': { kind: 'number', type: 'double', meta: {} } }) };
  assert.equal(ghostCaptureAgeTopic(capNamed, 'Field/Limelight'), 'Limelight/captureAgeMs');
  const byRole = { ...simTopics, ...named({ 'Limelight/capture': { kind: 'number', type: 'double', meta: { role: 'visionCaptureAge', group: 'Limelight' } } }) };
  assert.equal(ghostCaptureAgeTopic(byRole, 'Field/Limelight'), 'Limelight/capture');
});

test('ghostCaptureAgeTopic: the role is visionCaptureAge (7c C2), before the name, and only in the ghost camera group', () => {
  // the role wins over the <group>/captureAgeMs name
  const both = {
    ...simTopics,
    ...named({
      'Limelight/captureAgeMs': { kind: 'number', type: 'double', meta: {} },
      'Limelight/frameAge': { kind: 'number', type: 'double', meta: { role: 'visionCaptureAge', group: 'Limelight' } },
    }),
  };
  assert.equal(ghostCaptureAgeTopic(both, 'Field/Limelight'), 'Limelight/frameAge');
  // 'captureAgeMs' is a leaf name, not a role: a topic tagged with it is not the capture age
  const wrongRole = { ...simTopics, ...named({ 'Limelight/age': { kind: 'number', type: 'double', meta: { role: 'captureAgeMs', group: 'Limelight' } } }) };
  assert.equal(ghostCaptureAgeTopic(wrongRole, 'Field/Limelight'), undefined);
  // another camera's capture age is never this ghost's
  const other = { ...simTopics, ...named({ 'Webcam/captureAgeMs': { kind: 'number', type: 'double', meta: { role: 'visionCaptureAge', group: 'Webcam' } } }) };
  assert.equal(ghostCaptureAgeTopic(other, 'Field/Limelight'), undefined);
});

test('ghostState fades the ghost with its age and hides it after 1 s or without a target', () => {
  const st = (values, valueTs, topics = simTopics) => ({ topics, values, valueTs });
  const p = [10, 20, 0];
  // fresh: full opacity
  const fresh = ghostState(st({ 'Field/Limelight': p, 'Limelight/valid': true }, { 'Field/Limelight': 5000 }), 'Field/Limelight', 5000);
  assert.deepEqual(fresh, { show: true, ageMs: 0, alpha: 1 });
  // half a second old: half faded
  const half = ghostState(st({ 'Field/Limelight': p, 'Limelight/valid': true }, { 'Field/Limelight': 5000 }), 'Field/Limelight', 5500);
  assert.equal(half.show, true);
  assert.equal(half.ageMs, 500);
  assert.ok(Math.abs(half.alpha - (1 + GHOST_MIN_ALPHA) / 2) < 1e-9);
  // 1 s old (the robot keeps its last value when no tag is in view): hidden
  assert.equal(ghostState(st({ 'Field/Limelight': p }, { 'Field/Limelight': 5000 }), 'Field/Limelight', 5000 + GHOST_HIDE_MS).show, false);
  // the camera sees no target: hidden at once, whatever the age
  assert.equal(ghostState(st({ 'Field/Limelight': p, 'Limelight/valid': false }, { 'Field/Limelight': 5000 }), 'Field/Limelight', 5000).show, false);
  assert.equal(ghostState(st({ 'Field/Limelight': p, 'Limelight/valid': 0 }, { 'Field/Limelight': 5000 }), 'Field/Limelight', 5000).show, false);
  // no robot clock yet: shown, unfaded, age unknown
  assert.deepEqual(ghostState(st({ 'Field/Limelight': p }, {}), 'Field/Limelight', 0), { show: true, alpha: 1 });
  // no pose value: nothing to show
  assert.equal(ghostState(st({}, {}), 'Field/Limelight', 5000).show, false);
  // the camera's capture age wins: 300 ms at capture plus 200 ms since it arrived
  const capTopics = { ...simTopics, ...named({ 'Limelight/captureAgeMs': { kind: 'number', type: 'double', meta: {} } }) };
  const ts = { 'Field/Limelight': 5000, 'Limelight/captureAgeMs': 5000 };
  assert.equal(ghostState(st({ 'Field/Limelight': p, 'Limelight/captureAgeMs': 300 }, ts, capTopics), 'Field/Limelight', 5200).ageMs, 500);
  assert.equal(ghostState(st({ 'Field/Limelight': p, 'Limelight/captureAgeMs': 900 }, ts, capTopics), 'Field/Limelight', 5200).show, false);
});

test('ghostAgeText', () => {
  // no-break spaces, so the info box never wraps inside the age
  assert.equal(ghostAgeText(300), '0.3 s old');
  assert.equal(ghostAgeText(0), '0.0 s old');
  assert.equal(ghostAgeText(-5), '0.0 s old');
});

test('ghostReadoutText: the comparison with its age, for the rows under the field and the accessible name (L1)', () => {
  assert.equal(ghostReadoutText('Limelight', { main: 'Robot', d: 0.31, dh: 0.84 }, 300), 'Limelight vs. Robot: 0.3 in, 0.8°, 0.3 s old');
  // no robot clock yet: no age
  assert.equal(ghostReadoutText('Limelight', { main: 'Robot', d: 2, dh: -1.25 }), 'Limelight vs. Robot: 2.0 in, -1.3°');
  assert.equal(ghostReadoutText('Limelight', { main: 'Robot', d: 2, dh: 0 }, Number.NaN), 'Limelight vs. Robot: 2.0 in, 0.0°');
  // no main pose to compare with
  assert.equal(ghostReadoutText('Vision', null, 650), 'Vision, 0.7 s old');
  assert.equal(ghostReadoutText('Vision', null), 'Vision');
});

// ------------------------------------------------------------------------------------------------ 1.9.1 B1: a quiet Field card

test('B1: tools, text readout, and pose box default to today (always, on, on), also in saved layouts without the keys', () => {
  assert.equal(FIELD_DEFAULTS.tools, 'always');
  assert.equal(FIELD_DEFAULTS.showReadout, true);
  assert.equal(FIELD_DEFAULTS.showPoseBox, true);
  const r = resolveFieldConfig({ poseTopics: null }, {});
  assert.equal(r.tools, 'always');
  assert.equal(r.showReadout, true);
  assert.equal(r.showPoseBox, true);
  // A saved choice is kept.
  const off = resolveFieldConfig({ tools: 'off', showReadout: false, showPoseBox: false }, {});
  assert.deepEqual([off.tools, off.showReadout, off.showPoseBox], ['off', false, false]);
  // New cards and the default tabs keep their tools behind the Tools button.
  assert.equal(NEW_FIELD_TOOLS, 'edit');
  // Details start closed.
  assert.ok(!r.showDetails);
});

test('B1: fieldToolsMode cleans a stored value; anything unknown is always', () => {
  for (const v of ['edit', 'always', 'unlocked', 'off']) assert.equal(fieldToolsMode(v), v);
  for (const v of [undefined, null, '', 'Off', 'never', 1, true, {}]) assert.equal(fieldToolsMode(v), 'always');
});

test('B1: fieldToolsShown across the three modes, locked and unlocked', () => {
  const rows = ['edit', 'always', 'unlocked', 'off', undefined, 'bad'].map((m) => [m, fieldToolsShown(m, false), fieldToolsShown(m, true)]);
  assert.deepEqual(rows, [
    ['edit', true, true],
    ['always', true, true],
    ['unlocked', true, false],
    ['off', false, false],
    [undefined, true, true],
    ['bad', true, true],
  ]);
});

test('the status line: the pose, its source (or its topic), and its error when there is one', () => {
  const at = { x: 12.34, y: -5, heading: 90 };
  assert.equal(fieldStatusLine(at, 'Pose: tag fix (4 tags)', 'Field/Robot', 'Error 0.8 in'), 'x 12.3, y -5.0 in, 90.0° · Tag fix (4 tags) · Error 0.8 in');
  assert.equal(fieldStatusLine(at, '', 'Field/Robot', ''), 'x 12.3, y -5.0 in, 90.0° · Field/Robot');
});

test('the tools: icons only below 700 px, Measure always in view, and Zero here among the first to move to More tools', () => {
  const tool = (key) => ({ key, icon: 'x', label: key, title: key, onClick() {} });
  const more = tool('more');
  const all = ['measure', 'marker', 'trail', 'zero', 'legend', 'rotate'].map(tool);
  assert.equal(splitTools(690, 500, all, more).plan.iconOnly, true);
  assert.equal(splitTools(1200, 500, all, more).plan.iconOnly, false);
  const tight = splitTools(150, 150, all, more);
  assert.ok(tight.direct.some((t) => t.key === 'measure'));
  assert.ok(tight.overflow.some((t) => t.key === 'zero'));
});

test('the Tools button: every tool is in its menu, and the active one also shows beside it with its word', () => {
  const tool = (key, extra) => ({ key, icon: 'x', label: key, title: key, onClick() {}, ...extra });
  const button = tool('more');
  const idle = [tool('measure', { pressed: false }), tool('legend', { pressed: true, checkable: true }), tool('export')];
  const closed = menuTools(420, 420, idle, button);
  assert.deepEqual(closed.direct.map((t) => t.key), ['more'], 'a view switch that is on is not an active tool');
  assert.deepEqual(closed.overflow.map((t) => t.key), ['measure', 'legend', 'export']);
  assert.equal(closed.plan.iconOnly, false);
  const measuring = menuTools(420, 420, [tool('measure', { pressed: true }), ...idle.slice(1)], button);
  assert.deepEqual(measuring.direct.map((t) => t.key), ['more', 'measure']);
  assert.equal(measuring.overflow.length, 3);
  assert.equal(measuring.plan.iconOnly, false);
});

test('the tools are at least 24 px on screen at any card scale', () => {
  for (const scale of [1.35, 1, 0.8, 0.7, 0.55, 0.4]) assert.ok(chipPx(scale) * scale >= 24, String(scale));
  assert.equal(chipPx(1), 30);
  const tool = (key) => ({ key, icon: 'x', label: key, title: key, onClick() {} });
  const field = (chip) => menuTools(300, 400, [tool('a')], tool('more'), chip).plan.field;
  assert.ok(field(60) <= field(30), 'the plan counts the larger button');
});

test('B1: the settings list every announced overlay layer, plus hidden ones the robot does not announce now', () => {
  assert.deepEqual(overlayLayerChoices(['Dash', 'Vision'], undefined), ['Dash', 'Vision']);
  // A hidden layer that is announced is listed once, with its announced spelling.
  assert.deepEqual(overlayLayerChoices(['Dash'], ['overlay:dash']), ['Dash']);
  // Offline (nothing announced): a hidden layer is still listed, so it can be turned back on.
  assert.deepEqual(overlayLayerChoices([], ['overlay:dash', 'overlay:vision', 'overlay:dash']), ['dash', 'vision']);
  // Junk in the stored list is ignored.
  assert.deepEqual(overlayLayerChoices([], ['nope', 'overlay:', 'overlay:  ', 3, null]), []);
  assert.deepEqual(overlayLayerChoices(['Dash'], 'overlay:x'), ['Dash']);
});
