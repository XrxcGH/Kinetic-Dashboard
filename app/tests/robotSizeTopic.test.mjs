// The robot's size without a pose (Kinetic/RobotSize, role robotSize): Kinetic.setRobotSize and setRobotExtents publish
// [w, l, front, rear, left, right] on their own, so a robot whose code sends no pose yet still shows its size.  The app
// reads it after a pose topic's meta.robot and before the other fallbacks (route, project, app setting, 18 x 18 in).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
//
// fieldConfig.ts imports the field presets, whose own import of the season field leaves out the .ts extension (Vite
// resolves it; plain Node does not).  So this file adds ".ts" to relative imports Node cannot find (as
// fieldConfig.test.mjs does).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

const { robotSizeFromValue } = await import('../src/field/routePlan.ts');
const { publishedRobotSize, robotSizeOf, robotSizeText } = await import('../src/widgets/special/fieldConfig.ts');
const { robotForLegality } = await import('../src/practice/legality.ts');
const { ROBOT_SIZE_TOPIC, TOPIC_ROLES } = await import('../shared/protocol.ts');

// Made-up examples: a 16 x 17 in centered box, and an 18 x 18 in box whose turning point is 1.5 in behind its center.
const CENTERED = [16, 17, 8.5, 8.5, 8, 8];
const OFFSET = [18, 18, 10.5, 7.5, 9, 9];

function state(rows, values = {}) {
  const topics = {};
  for (const [name, meta, type = 'double[]', kind] of rows) topics[name] = { name, type, ...(kind ? { kind } : {}), ...(meta ? { meta } : {}) };
  return { topics, values };
}

test('the topic and its role', () => {
  assert.equal(ROBOT_SIZE_TOPIC, 'Kinetic/RobotSize');
  assert.ok(TOPIC_ROLES.includes('robotSize'));
  // the robot library publishes the same name and role
  const kinetic = readFileSync(new URL('../../robot/src/com/kinetic/Kinetic.java', import.meta.url), 'utf8');
  assert.match(kinetic, /ROBOT_SIZE_TOPIC = "Kinetic\/RobotSize"/);
  const roles = readFileSync(new URL('../../robot/src/com/kinetic/KineticRoles.java', import.meta.url), 'utf8');
  assert.match(roles, /ROBOT_SIZE = "robotSize"/);
});

test('robotSizeFromValue: equal halves are a centered box; extents give the off-center turning point', () => {
  assert.deepEqual(robotSizeFromValue(CENTERED), { w: 16, l: 17 });
  assert.deepEqual(robotSizeFromValue(OFFSET), { w: 18, l: 18, center: [1.5, 0] });
  assert.deepEqual(robotSizeFromValue([16, 17]), { w: 16, l: 17 }, 'w and l alone');
  assert.deepEqual(robotSizeFromValue([16, 17, -1, 9, 8, 8]), { w: 16, l: 17 }, 'bad extents: w and l');
  for (const bad of [undefined, null, 'x', [], [16], [0, 17], [16, -1], [Number.NaN, 17], { w: 16, l: 17 }]) {
    assert.equal(robotSizeFromValue(bad), undefined, JSON.stringify(bad));
  }
});

test('publishedRobotSize: by role whatever the name, else the Kinetic/RobotSize name; nothing without a value', () => {
  assert.deepEqual(publishedRobotSize(state([['Kinetic/RobotSize', { role: 'robotSize' }]], { 'Kinetic/RobotSize': CENTERED })), { w: 16, l: 17 });
  assert.deepEqual(publishedRobotSize(state([['Team/Size', { role: 'robotSize' }]], { 'Team/Size': OFFSET })), { w: 18, l: 18, center: [1.5, 0] });
  assert.deepEqual(publishedRobotSize(state([['Kinetic/RobotSize', undefined]], { 'Kinetic/RobotSize': CENTERED })), { w: 16, l: 17 });
  assert.equal(publishedRobotSize(state([['Kinetic/RobotSize', { role: 'robotSize' }]])), undefined);
  assert.equal(publishedRobotSize(state([])), undefined);
});

test('robotSizeOf: widget, then the pose meta, then Kinetic/RobotSize, then route, project, app, and 18 x 18', () => {
  const st = state(
    [
      ['Field/Robot', { robot: { w: 14, l: 15 } }, 'double[]', 'pose'],
      ['Field/Bare', undefined, 'double[]', 'pose'],
      ['Kinetic/RobotSize', { role: 'robotSize', units: 'in' }],
      ['Field/Route', undefined, 'json', 'route'],
    ],
    {
      'Kinetic/RobotSize': CENTERED,
      'Field/Route': JSON.stringify({ v: 1, robot: { w: 12, l: 13 }, steps: [{ kind: 'start', pose: [0, 0, 0] }] }),
    },
  );
  const app = { w: 12, l: 13 };
  const proj = { w: 17.5, l: 19 };
  assert.deepEqual(robotSizeOf({ robotW: 10, robotL: 11, appRobot: app, projectRobot: proj }, st, ['Field/Robot'], ['Field/Route']), { w: 10, l: 11, source: 'widget' });
  assert.deepEqual(robotSizeOf({ appRobot: app, projectRobot: proj }, st, ['Field/Robot'], ['Field/Route']), { w: 14, l: 15, source: 'robot' }, 'meta.robot wins');
  // a pose with no meta.robot, or no pose at all: the size the robot code publishes on its own
  assert.deepEqual(robotSizeOf({ appRobot: app, projectRobot: proj }, st, ['Field/Bare'], ['Field/Route']), { w: 16, l: 17, source: 'robot' });
  assert.deepEqual(robotSizeOf({ appRobot: app, projectRobot: proj }, st, [], ['Field/Route']), { w: 16, l: 17, source: 'robot' });
  const offset = { ...st, values: { ...st.values, 'Kinetic/RobotSize': OFFSET } };
  assert.deepEqual(robotSizeOf({}, offset, [], []), { w: 18, l: 18, center: [1.5, 0], source: 'robot' });
  assert.equal(robotSizeText(robotSizeOf({}, st, [], [])), '16 × 17 in, from the robot code');
  // without it: the fallbacks as before
  const none = { ...st, values: { 'Field/Route': st.values['Field/Route'] } };
  assert.equal(robotSizeOf({ appRobot: app, projectRobot: proj }, none, ['Field/Bare'], ['Field/Route']).source, 'route');
  assert.deepEqual(robotSizeOf({ appRobot: app, projectRobot: proj }, none, [], []), { ...proj, source: 'project' });
  assert.deepEqual(robotSizeOf({ appRobot: app }, none, [], []), { ...app, source: 'app' });
  assert.deepEqual(robotSizeOf({}, none, [], []), { w: 18, l: 18, source: 'default' });
});

test('practice legality: the pose meta, then the published size, then the project and the app settings', () => {
  const project = { widthIn: 17.5, lengthIn: 19, bumperIn: 0, trackingOffset: { xIn: 0, yIn: 0 } };
  const settings = { widthIn: 12, lengthIn: 13 };
  const published = robotSizeFromValue(CENTERED);
  assert.deepEqual(robotForLegality({ robot: { w: 14, l: 15 } }, project, settings, published), { widthIn: 14, lengthIn: 15 });
  assert.deepEqual(robotForLegality(null, project, settings, published), { widthIn: 16, lengthIn: 17 });
  assert.deepEqual(robotForLegality(null, project, settings, robotSizeFromValue(OFFSET)), { widthIn: 18, lengthIn: 18, trackingOffset: { xIn: -1.5, yIn: 0 } });
  assert.deepEqual(robotForLegality(null, project, settings, null), project);
  assert.deepEqual(robotForLegality(null, null, settings), settings);
});

test('the Shot session passes the published size to practice legality', () => {
  const src = readFileSync(new URL('../src/pages/shooter/ShotSession.tsx', import.meta.url), 'utf8');
  assert.match(src, /robotForLegality\([^;]*publishedRobotSize\(\{ topics: map, values \}\)\)/);
});
