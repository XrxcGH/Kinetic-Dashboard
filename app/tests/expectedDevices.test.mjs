// Unit tests for expectedDeviceNames in src/robot/discover.ts: the device names a hardware-names tunables group expects,
// without settings kept in the same class (a tag family, a pipeline, a direction).  Generic names; no team's code.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
//
// discover.ts also holds React hooks over the robot store, and imports "@shared/protocol" (a Vite alias).  This file
// resolves that alias to app/shared, adds ".ts" to extensionless relative imports, and stubs React and the store (the
// function under test uses neither).  Each test file runs in its own process, so the hook does not reach other tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const SHARED = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared') + path.sep).href;
const stub = (code) => ({ url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true });
const hook = [
  `const SHARED = ${JSON.stringify(SHARED)};`,
  `const stub = ${stub.toString()};`,
  'export async function resolve(spec, ctx, next) {',
  "  if (spec === 'react') return stub('export const useMemo = (f) => f();');",
  "  if (spec === './store') return stub('export const useRobot = () => undefined;');",
  "  if (spec.startsWith('@shared/')) return { url: new URL(spec.slice(8) + '.ts', SHARED).href, shortCircuit: true };",
  '  try { return await next(spec, ctx); } catch (e) {',
  "    if (/^[.][.]?[/]/.test(spec) && !/[.][a-z]+$/.test(spec)) return next(spec + '.ts', ctx);",
  '    throw e;',
  '  }',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const { expectedDeviceNames } = await import('../src/robot/discover.ts');

/** A string tunable of a group, shaped like the robot sends it. */
const str = (group, name, value) => ({
  id: `${group}.${name}`,
  group,
  name,
  className: group,
  type: 'string',
  value,
  defaultValue: value,
  saved: false,
  modified: false,
});

test('a tag family in a HardwareNames group is not an expected device; the device names are', () => {
  const g = 'TeamConstants.HardwareNames';
  const groups = [
    {
      name: g,
      fields: [
        str(g, 'FRONT_LEFT', 'frontLeft'),
        str(g, 'FRONT_RIGHT', 'frontRight'),
        str(g, 'IMU', 'imu'),
        str(g, 'CAMERA_ID', 'Webcam 1'),
        str(g, 'LIMELIGHT', 'limelight'),
        str(g, 'EXPECTED_TAG_FAMILY', '36H11C'),
      ],
    },
  ];
  assert.deepEqual(expectedDeviceNames(groups), ['frontLeft', 'frontRight', 'imu', 'Webcam 1', 'limelight']);
});

test('setting keys (snake or camel case) and values no one types as a configuration name are skipped', () => {
  const g = 'MyConstants$Hardware';
  const groups = [
    {
      name: g,
      fields: [
        str(g, 'INTAKE', 'intake'),
        str(g, 'tagFamily', 'TAG_36h11'),
        str(g, 'LIMELIGHT_PIPELINE', 'aprilTags'),
        str(g, 'IMAGE_FORMAT', 'YUY2'),
        str(g, 'DRIVE_MODE', 'FIELD_CENTRIC'),
        str(g, 'LEFT_FRONT_DIRECTION', 'REVERSE'),
        str(g, 'LOG_PATH', 'logs'),
        str(g, 'CAMERA_HOST', '172.29.0.1'),
        str(g, 'SPARE', '5'),
        str(g, 'MODEL', 'models/game.tflite'),
        str(g, 'BLANK', '   '),
        str(g, 'IMUType', 'BNO055'),
        str(g, 'APRILTAG', 'tag36h11'),
        str(g, 'TAGS', 'tagStandard41h12'),
        str(g, 'armServo', 'armServo'),
        str(g, 'TAG_CAMERA', 'tagCam'),
      ],
    },
  ];
  assert.deepEqual(expectedDeviceNames(groups), ['intake', 'armServo', 'tagCam']);
});

test('only hardware-names groups and string fields count; duplicates appear once', () => {
  const hw = 'Robot.HardwareMap';
  const other = 'Robot.Shooter';
  const groups = [
    { name: other, fields: [str(other, 'FLYWHEEL', 'flywheel')] },
    {
      name: hw,
      fields: [
        str(hw, 'FLYWHEEL', 'flywheel'),
        str(hw, 'FLYWHEEL_AGAIN', 'flywheel'),
        { ...str(hw, 'COUNT', 2), type: 'int' },
      ],
    },
    { name: 'HardwareConfig', fields: [str('HardwareConfig', 'COLOR_SENSOR', 'color')] },
  ];
  assert.deepEqual(expectedDeviceNames(groups), ['flywheel', 'color']);
});
