// Recordings to WPILOG stay program-agnostic (plan item 12 prerequisite P8; src/lib/wpilogMap.ts): a generic topic set
// with NT4 types (int, float, their arrays, raw, and a struct) exports under WPILOG's type names, a pose in meters stays
// in meters, any frame name is kept, a type with no WPILOG equivalent is skipped with the reason, and FTC's inch poses
// export as before.  Generic names only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWpilogMetadata, readWpilog } from '../src/lib/wpilog.ts';
import { METERS_PER_INCH, entryTypeOf, poseSourceUnits, poseToEntry, recordingToWpilog, topicMetadata } from '../src/lib/wpilogMap.ts';
import { encodeStruct } from '../src/lib/wpilogStruct.ts';

const pose = encodeStruct('Pose2d', [[1, 2, 0.5]]);

const TOPICS = [
  { name: 'Drive/Speed', type: 'double', writable: false, meta: { units: 'm/s' } },
  { name: 'Arm/Count', type: 'int', writable: false },
  { name: 'Arm/Temp', type: 'float', writable: false },
  { name: 'Vision/Ids', type: 'int[]', writable: false },
  { name: 'Vision/Areas', type: 'float[]', writable: false },
  { name: 'Raw/Blob', type: 'raw', writable: false },
  { name: 'Odometry/Pose', type: 'struct:Pose2d', writable: false },
  { name: 'Odometry/Estimate', type: 'double[]', writable: false, kind: 'pose', meta: { units: 'm', frame: 'blue-origin' } },
  { name: 'Field/Plan', type: 'double[]', writable: false, kind: 'path', meta: { frame: 'blue-origin' } },
  { name: 'Mystery/Thing', type: 'rpc', writable: false },
];

function recording() {
  return {
    entries: [
      { lt: 1000, m: { t: 'topics', topics: TOPICS } },
      {
        lt: 1100,
        m: {
          t: 'values',
          ts: 100,
          v: {
            'Drive/Speed': 1.25,
            'Arm/Count': 42,
            'Arm/Temp': 0.5,
            'Vision/Ids': [3, 7],
            'Vision/Areas': [0.25, null],
            'Raw/Blob': new Uint8Array([9, 8, 7]),
            'Odometry/Pose': pose,
            'Odometry/Estimate': [4, 5, 1],
            'Field/Plan': [0, 0, 1, 1],
            'Mystery/Thing': 'x',
          },
        },
      },
      // A value that does not fit its type (a fraction on an int topic) is left out and counted.
      { lt: 1200, m: { t: 'values', ts: 200, v: { 'Arm/Count': 1.5 } } },
    ],
  };
}

test('the WPILOG type of each topic type', () => {
  for (const t of ['double', 'boolean', 'string', 'double[]', 'string[]', 'boolean[]', 'json']) assert.equal(entryTypeOf(t), t);
  assert.equal(entryTypeOf('int'), 'int64');
  assert.equal(entryTypeOf('int[]'), 'int64[]');
  assert.equal(entryTypeOf('float'), 'float');
  assert.equal(entryTypeOf('float[]'), 'float[]');
  for (const t of ['raw', 'msgpack', 'protobuf', 'proto:Pose2d', 'struct:Pose2d', 'struct:Pose2d[]']) assert.equal(entryTypeOf(t), t);
  assert.equal(entryTypeOf('rpc'), null);
});

test('a generic topic set exports under WPILOG type names, with the values as sent', () => {
  const r = recordingToWpilog(recording(), { extraHeader: 'Generic' });
  assert.deepEqual(r.skipped, [{ name: 'Mystery/Thing', reason: 'its type rpc has no WPILOG equivalent' }]);
  assert.equal(r.skippedValues, 1);
  const f = readWpilog(r.bytes);
  assert.equal(f.badRecords, 0);
  const by = Object.fromEntries(f.entries.map((e) => [e.name, e]));
  assert.deepEqual(
    f.entries.map((e) => [e.name, e.type]),
    [
      ['/Drive/Speed', 'double'],
      ['/Arm/Count', 'int64'],
      ['/Arm/Temp', 'float'],
      ['/Vision/Ids', 'int64[]'],
      ['/Vision/Areas', 'float[]'],
      ['/Raw/Blob', 'raw'],
      ['/Odometry/Pose', 'struct:Pose2d'],
      ['/Odometry/Estimate', 'double[]'],
      ['/Field/Plan', 'double[]'],
    ],
  );
  assert.equal(by['/Drive/Speed'].records[0].value, 1.25);
  assert.equal(by['/Arm/Count'].records.length, 1);
  assert.equal(by['/Arm/Count'].records[0].value, 42);
  assert.equal(by['/Arm/Temp'].records[0].value, 0.5);
  assert.deepEqual(by['/Vision/Ids'].records[0].value, [3, 7]);
  const areas = by['/Vision/Areas'].records[0].value;
  assert.equal(areas[0], 0.25);
  assert.ok(Number.isNaN(areas[1]), 'null in a number array is written as NaN');
  assert.deepEqual(by['/Raw/Blob'].records[0].value, new Uint8Array([9, 8, 7]));
  assert.deepEqual(by['/Odometry/Pose'].records[0].value, pose);
  // A pose in meters stays in meters (no inch conversion), and any frame name is kept.
  assert.deepEqual(by['/Odometry/Estimate'].records[0].value, [4, 5, 1]);
  assert.deepEqual(parseWpilogMetadata(by['/Odometry/Estimate'].metadata), { source: 'kinetic', kind: 'pose', units: 'm', frame: 'blue-origin' });
  assert.deepEqual(parseWpilogMetadata(by['/Field/Plan'].metadata), { source: 'kinetic', kind: 'path', frame: 'blue-origin' });
});

test('a pose in meters exports in inches on request', () => {
  const r = recordingToWpilog(recording(), { poseUnits: 'in' });
  const e = readWpilog(r.bytes).entries.find((x) => x.name === '/Odometry/Estimate');
  const v = e.records[0].value;
  [4 / METERS_PER_INCH, 5 / METERS_PER_INCH, 1].forEach((x, i) => assert.ok(Math.abs(v[i] - x) < 1e-9));
});

test("FTC's inch poses export as before", () => {
  const ftc = { name: 'Robot/Pose', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'pedro' } };
  assert.equal(poseSourceUnits(ftc), 'in');
  assert.equal(poseSourceUnits(undefined), 'in');
  assert.deepEqual(poseToEntry([100, 50, 1, 2]), [100 * METERS_PER_INCH, 50 * METERS_PER_INCH, 1]);
  assert.deepEqual(poseToEntry([100, 50, 1], 'in'), [100, 50, 1]);
  assert.deepEqual(topicMetadata(ftc, 'm'), { source: 'kinetic', kind: 'pose', units: 'm', frame: 'pedro' });
});
