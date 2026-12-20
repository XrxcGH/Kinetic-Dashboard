// WPILib structs in WPILOG files, both ways (plan item 12 prerequisite P7; src/lib/wpilogStruct.ts with src/lib/struct.ts
// and the WPILOG writer's byte types in src/lib/wpilog.ts): a round trip in meters and in inches, the schema entries
// written once per type, refusals, the NT4 topic types beside Kinetic's (FTC topic types unchanged), and the writer's new
// number types.  Generic values only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WPILOG_NUMBER_TYPES, WPILOG_WRITE_TYPES, WpilogWriter, isWpilogBytesType, readWpilog } from '../src/lib/wpilog.ts';
import { STRUCT_NAMES, decodeStruct } from '../src/lib/struct.ts';
import {
  STRUCT_LENGTHS,
  appendStruct,
  encodeStruct,
  fileStructSchemas,
  readStructEntries,
  startStructEntry,
  structFromUnits,
  structToUnits,
  structTypesOf,
} from '../src/lib/wpilogStruct.ts';
import { KINETIC_TOPIC_TYPES, isKineticTopicType } from '../shared/protocol.ts';

const IN = 0.0254;
const close = (a, b, msg) => {
  assert.equal(a.length, b.length, msg);
  a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${msg}: ${x} vs ${b[i]} at ${i}`));
};

/** Values in meters, one fixture per struct type. */
const METERS = {
  Translation2d: [1.5, -2.25],
  Rotation2d: [0.75],
  Pose2d: [3.2, 1.1, -1.2],
  Translation3d: [0.5, 0.25, 1.75],
  Quaternion: [1, 0, 0, 0],
  Rotation3d: [0.7071067811865476, 0, 0, 0.7071067811865476],
  Pose3d: [2, 3, 0.5, 1, 0, 0, 0],
};

test('every decoded struct type has a fixture and a length list', () => {
  assert.deepEqual(Object.keys(METERS).sort(), [...STRUCT_NAMES].sort());
  assert.deepEqual(Object.keys(STRUCT_LENGTHS).sort(), [...STRUCT_NAMES].sort());
});

test('encodeStruct is the inverse of decodeStruct, for one value and for arrays', () => {
  for (const name of STRUCT_NAMES) {
    const one = encodeStruct(name, [METERS[name]]);
    assert.deepEqual(decodeStruct(name, one), [METERS[name]], name);
    const many = encodeStruct(name, [METERS[name], METERS[name]]);
    assert.deepEqual(decodeStruct(name, many, true), [METERS[name], METERS[name]], `${name}[]`);
    assert.deepEqual(decodeStruct(name, encodeStruct(name, []), true), [], `${name}[] empty`);
  }
  assert.throws(() => encodeStruct('Pose2d', [[1, 2]]), /Pose2d has 3 numbers; got 2/);
});

test('only lengths change with the units: angles and quaternions stay', () => {
  close(structToUnits('Pose2d', [0.0254, 0.254, 1], 'in'), [1, 10, 1], 'Pose2d to inches');
  close(structFromUnits('Pose2d', [1, 10, 1], 'in'), [0.0254, 0.254, 1], 'Pose2d from inches');
  close(structToUnits('Pose3d', [IN, IN, IN, 0.5, 0.5, 0.5, 0.5], 'in'), [1, 1, 1, 0.5, 0.5, 0.5, 0.5], 'Pose3d');
  assert.deepEqual(structToUnits('Rotation2d', [2], 'in'), [2]);
  assert.deepEqual(structToUnits('Quaternion', [1, 0, 0, 0], 'in'), [1, 0, 0, 0]);
  assert.deepEqual(structToUnits('Pose2d', [1, 2, 3], 'm'), [1, 2, 3]);
});

test('a struct type and the types inside it, the type first', () => {
  assert.deepEqual(structTypesOf('Pose2d'), ['Pose2d', 'Translation2d', 'Rotation2d']);
  assert.deepEqual(structTypesOf('Pose3d'), ['Pose3d', 'Translation3d', 'Rotation3d', 'Quaternion']);
  assert.deepEqual(structTypesOf('Rotation2d'), ['Rotation2d']);
});

/** Writes one entry per struct type (and an array entry), with values given in `units`, and reads the file back. */
function roundTrip(units) {
  const w = new WpilogWriter('struct round trip');
  const given = {};
  let us = 0;
  for (const name of STRUCT_NAMES) {
    const v = structToUnits(name, METERS[name], units);
    given[name] = v;
    const one = startStructEntry(w, `/Robot/${name}`, name, false, { units });
    appendStruct(w, one, name, [v], units, (us += 1000));
    const arr = startStructEntry(w, `/Robot/${name}s`, name, true);
    appendStruct(w, arr, name, [v, v, v], units, (us += 1000));
  }
  return { file: readWpilog(w.toBytes()), given };
}

for (const units of ['m', 'in']) {
  test(`WPILOG struct round trip with values in ${units === 'm' ? 'meters' : 'inches'}`, () => {
    const { file, given } = roundTrip(units);
    assert.equal(file.badRecords, 0);
    // The file holds WPILib's meters whatever the caller's units.
    for (const e of file.entries.filter((x) => x.type.startsWith('struct:') && !x.type.endsWith('[]'))) {
      const name = e.type.slice('struct:'.length);
      close(decodeStruct(name, e.records[0].value)[0], METERS[name], `${name} stored in meters`);
    }
    for (const readUnits of ['m', 'in']) {
      const { entries, skipped } = readStructEntries(file, readUnits);
      assert.deepEqual(skipped, []);
      assert.equal(entries.length, STRUCT_NAMES.length * 2);
      for (const r of entries) {
        assert.equal(r.badRecords, 0, r.entry);
        const want = structToUnits(r.name, METERS[r.name], readUnits);
        assert.equal(r.records.length, 1, r.entry);
        assert.equal(r.records[0].values.length, r.array ? 3 : 1, r.entry);
        for (const v of r.records[0].values) close(v, want, `${r.entry} read in ${readUnits}`);
        if (readUnits === units) for (const v of r.records[0].values) close(v, given[r.name], `${r.entry} as given`);
      }
    }
  });
}

test('each schema is written once per file, before the first entry that needs it', () => {
  const { file } = roundTrip('m');
  const schemaEntries = file.entries.filter((e) => e.type === 'structschema').map((e) => e.name);
  assert.deepEqual([...schemaEntries].sort(), STRUCT_NAMES.map((n) => `.schema/struct:${n}`).sort());
  const schemas = fileStructSchemas(file);
  assert.equal(schemas.get('Pose2d'), 'Translation2d translation;Rotation2d rotation');
  assert.equal(schemas.get('Translation2d'), 'double x;double y');
  const order = file.entries.map((e) => e.name);
  assert.ok(order.indexOf('.schema/struct:Translation2d') < order.indexOf('/Robot/Translation2d'));
  assert.ok(order.indexOf('.schema/struct:Rotation2d') < order.indexOf('/Robot/Pose2d'));
});

test('a struct Kinetic does not decode, or a schema that is not WPILib layout, is skipped with the reason', () => {
  const w = new WpilogWriter();
  const odd = w.startAny('/Odd', 'struct:ChassisSpeeds');
  w.append(odd, new Uint8Array(24), 0);
  const bad = w.startAny('.schema/struct:Translation2d', 'structschema');
  w.append(bad, new TextEncoder().encode('float x;float y'), 0);
  const t = w.startAny('/T', 'struct:Translation2d');
  w.append(t, encodeStruct('Translation2d', [[1, 2]]), 0);
  const ok = w.startAny('/R', 'struct:Rotation2d');
  w.append(ok, new Uint8Array(5), 0); // does not fit
  const { entries, skipped } = readStructEntries(readWpilog(w.toBytes()), 'm');
  assert.deepEqual(skipped.map((s) => s.entry), ['/Odd', '/T']);
  assert.match(skipped[0].reason, /Kinetic does not read type struct:ChassisSpeeds/);
  assert.match(skipped[1].reason, /not WPILib's layout/);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].badRecords, 1);
});

test('FTC topic types are unchanged; the NT4 types are beside them', () => {
  assert.deepEqual([...KINETIC_TOPIC_TYPES], ['double', 'boolean', 'string', 'double[]', 'string[]', 'boolean[]', 'json']);
  for (const t of KINETIC_TOPIC_TYPES) assert.ok(isKineticTopicType(t), t);
  for (const t of ['int', 'float', 'int[]', 'float[]', 'raw', 'msgpack', 'protobuf', 'struct:Pose2d', 'struct:Pose2d[]']) {
    assert.ok(!isKineticTopicType(t), t);
  }
  // The WPILOG writer's Kinetic types are the same list as before.
  assert.deepEqual([...WPILOG_WRITE_TYPES], ['double', 'boolean', 'string', 'json', 'double[]', 'string[]', 'boolean[]']);
});

test('the writer takes NT4 numbers and byte payloads, and refuses values that do not fit', () => {
  assert.deepEqual([...WPILOG_NUMBER_TYPES], ['float', 'int64', 'float[]', 'int64[]']);
  for (const t of ['raw', 'msgpack', 'protobuf', 'proto:Pose2d', 'structschema', 'struct:Pose2d', 'struct:Pose2d[]']) assert.ok(isWpilogBytesType(t), t);
  for (const t of ['double', 'struct:', 'struct:A[]x', 'proto:']) assert.ok(!isWpilogBytesType(t), t);
  const w = new WpilogWriter();
  const f = w.startAny('/f', 'float');
  const i = w.startAny('/i', 'int64');
  const fa = w.startAny('/fa', 'float[]');
  const ia = w.startAny('/ia', 'int64[]');
  const r = w.startAny('/r', 'raw');
  w.append(f, 0.5, 1);
  w.append(i, -9007199254740991, 2);
  w.append(fa, [0.25, -1], 3);
  w.append(ia, [1, 2, 3], 4);
  w.append(r, new Uint8Array([1, 2, 255]), 5);
  assert.throws(() => w.append(i, 1.5, 6), TypeError);
  assert.throws(() => w.append(r, [1, 2], 6), TypeError);
  assert.throws(() => w.startAny('/x', 'bogus'), TypeError);
  // start() keeps to Kinetic's own types, as in 1.x
  assert.throws(() => w.start('/x', 'raw'), TypeError);
  assert.throws(() => w.start('/x', 'float'), TypeError);
  const file = readWpilog(w.toBytes());
  assert.deepEqual(
    file.entries.map((e) => [e.name, e.type, e.records.map((x) => x.value)]),
    [
      ['/f', 'float', [0.5]],
      ['/i', 'int64', [-9007199254740991]],
      ['/fa', 'float[]', [[0.25, -1]]],
      ['/ia', 'int64[]', [[1, 2, 3]]],
      ['/r', 'raw', [new Uint8Array([1, 2, 255])]],
    ],
  );
});
