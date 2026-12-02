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
  FIELD_DEFAULTS,
  displayFrameOf,
  fieldSizeOf,
  inchesText,
  keepOutAlliance,
  keepOutHint,
  keepOutsFit,
  resolveFieldConfig,
  robotSizeOf,
  robotSizeText,
  tilesOf,
  topicFrameOf,
} = await import('../src/widgets/special/fieldConfig.ts');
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
  assert.equal(robotSizeText({ w: 17.625, l: 17.8, source: 'robot' }), '17.63 × 17.8 in, from the robot code');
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
