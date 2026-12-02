// Unit tests for src/widgets/special/fieldConfig.ts (the Field widget's config: sizes, app defaults, frames, and the
// robot footprint with its settings hint).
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

test('robotSizeOf: widget, then robot code, then route, then app, then 18 x 18', () => {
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
  assert.deepEqual(robotSizeOf({ robotW: 10, robotL: 11, appRobot: app }, st, ['Robot'], ['Route']), { w: 10, l: 11, source: 'widget' });
  assert.deepEqual(robotSizeOf({ appRobot: app }, st, ['Other', 'Robot'], ['Route']), { w: 14, l: 15, source: 'robot' });
  assert.deepEqual(robotSizeOf({ appRobot: app }, st, ['Other'], ['Route']), { w: 16, l: 17.5, source: 'route' });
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
  assert.equal(robotSizeText({ w: 12, l: 13, source: 'app' }), '12 × 13 in, the app default');
  assert.equal(robotSizeText({ w: 18, l: 18, source: 'default' }), '18 × 18 in, the FTC maximum (the robot code does not publish its size)');
});
