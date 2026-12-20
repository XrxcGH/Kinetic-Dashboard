// WPILib struct decoding (lib/struct.ts; G47, the decode half of R37 S11a): struct type names, the fixed layouts of the
// geometry types and their arrays, payloads that do not fit, the schema check (whitespace only does not matter; a
// different layout, also of a nested type, is refused; an unknown struct is never guessed), and the yaw of a quaternion.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STRUCT_NAMES,
  STRUCT_SCHEMA,
  STRUCT_SIZE,
  decodeStruct,
  isStructName,
  parseStructType,
  quaternionYaw,
  schemaEntryStruct,
  schemaMatches,
  schemaMembers,
  structProblem,
} from '../../src/lib/struct.ts';

/** Little-endian doubles as bytes. */
const f64s = (...xs) => {
  const b = Buffer.alloc(xs.length * 8);
  xs.forEach((x, i) => b.writeDoubleLE(x, i * 8));
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
};

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-12, `${msg}: ${a} vs ${b}`);

test('struct type names: one value or an array, and schema entry names', () => {
  assert.deepEqual(parseStructType('struct:Pose2d'), { name: 'Pose2d', array: false });
  assert.deepEqual(parseStructType('struct:Pose3d[]'), { name: 'Pose3d', array: true });
  assert.equal(parseStructType('double[]'), null);
  assert.equal(parseStructType('structschema'), null);
  assert.equal(parseStructType('proto:Pose2d'), null);
  assert.equal(schemaEntryStruct('.schema/struct:Translation3d'), 'Translation3d');
  assert.equal(schemaEntryStruct('.schema/proto:wpi.proto.ProtobufPose2d'), null);
  assert.equal(schemaEntryStruct('/Field/Robot'), null);
  assert.equal(isStructName('Pose2d'), true);
  assert.equal(isStructName('SwerveModuleState'), false);
});

test('every layout is whole doubles, and the sizes are the WPILib sizes', () => {
  assert.deepEqual(STRUCT_SIZE, { Translation2d: 16, Rotation2d: 8, Pose2d: 24, Translation3d: 24, Quaternion: 32, Rotation3d: 32, Pose3d: 56 });
  for (const n of STRUCT_NAMES) assert.equal(STRUCT_SIZE[n] % 8, 0, n);
});

test('decodes one value of each type, in schema order', () => {
  assert.deepEqual(decodeStruct('Translation2d', f64s(1.5, -2)), [[1.5, -2]]);
  assert.deepEqual(decodeStruct('Rotation2d', f64s(0.25)), [[0.25]]);
  assert.deepEqual(decodeStruct('Pose2d', f64s(1, 2, 3)), [[1, 2, 3]]);
  assert.deepEqual(decodeStruct('Translation3d', f64s(1, 2, 3)), [[1, 2, 3]]);
  assert.deepEqual(decodeStruct('Quaternion', f64s(1, 0, 0, 0)), [[1, 0, 0, 0]]);
  assert.deepEqual(decodeStruct('Rotation3d', f64s(0.5, 0.5, 0.5, 0.5)), [[0.5, 0.5, 0.5, 0.5]]);
  // Pose3d: translation x, y, z, then the quaternion w, x, y, z
  assert.deepEqual(decodeStruct('Pose3d', f64s(1, 2, 3, 1, 0, 0, 0)), [[1, 2, 3, 1, 0, 0, 0]]);
});

test('decodes arrays back to back, and an empty array', () => {
  assert.deepEqual(decodeStruct('Pose2d', f64s(1, 2, 3, 4, 5, 6), true), [[1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(decodeStruct('Translation3d', f64s(1, 2, 3, 4, 5, 6), true), [[1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(decodeStruct('Pose3d', new Uint8Array(0), true), []);
  // a payload that is a slice of a bigger buffer, at an offset that is not a multiple of 8
  const big = new Uint8Array(3 + 16);
  big.set(f64s(7, 8), 3);
  assert.deepEqual(decodeStruct('Translation2d', big.subarray(3)), [[7, 8]]);
});

test('a payload that does not fit the type gives null', () => {
  assert.equal(decodeStruct('Pose2d', f64s(1, 2)), null, 'too short');
  assert.equal(decodeStruct('Pose2d', f64s(1, 2, 3, 4)), null, 'one value expected');
  assert.equal(decodeStruct('Pose3d', f64s(1, 2, 3), true), null, 'not a whole number of values');
  assert.equal(decodeStruct('Rotation2d', new Uint8Array(0)), null, 'one value, empty');
});

test('schema members: whitespace and a trailing semicolon do not matter, anything else does', () => {
  assert.deepEqual(schemaMembers(' double  x ;double y; '), ['double x', 'double y']);
  assert.equal(schemaMatches('Pose2d', 'Translation2d translation; Rotation2d rotation;'), true);
  assert.equal(schemaMatches('Translation2d', 'double x;double y;double z'), false, 'an extra member');
  assert.equal(schemaMatches('Translation2d', 'double y;double x'), false, 'another order');
  assert.equal(schemaMatches('Translation2d', 'float x;float y'), false, 'another type');
  assert.equal(schemaMatches('Rotation2d', 'double value[1]'), false, 'an array member is not the layout');
  for (const n of STRUCT_NAMES) assert.equal(schemaMatches(n, STRUCT_SCHEMA[n]), true, n);
});

test('schema check: WPILib layouts pass, a different one (also nested) is refused, unknown structs are not guessed', () => {
  const wpilib = new Map(Object.entries(STRUCT_SCHEMA));
  for (const n of STRUCT_NAMES) assert.equal(structProblem(n, wpilib), null, n);
  assert.equal(structProblem('Pose3d', new Map()), null, 'no schema in the file: the fixed layout');
  const nested = new Map([...wpilib, ['Quaternion', 'double x;double y;double z;double w']]);
  assert.match(structProblem('Pose3d', nested), /struct:Quaternion schema in the file .* is not WPILib's layout/);
  assert.equal(structProblem('Pose2d', nested), null, 'a Pose2d has no quaternion');
  // an unknown struct is skipped even when the file explains its layout
  const custom = new Map([['ArmState', 'double angle;double length']]);
  assert.equal(structProblem('ArmState', custom), 'Kinetic does not read type struct:ArmState');
});

test('the yaw of a quaternion is the z angle, with or without pitch and roll', () => {
  const qz = (a) => [Math.cos(a / 2), 0, 0, Math.sin(a / 2)];
  const qy = (a) => [Math.cos(a / 2), 0, Math.sin(a / 2), 0];
  const qx = (a) => [Math.cos(a / 2), Math.sin(a / 2), 0, 0];
  const mul = ([aw, ax, ay, az], [bw, bx, by, bz]) => [
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
  ];
  near(quaternionYaw(1, 0, 0, 0), 0, 'identity');
  near(quaternionYaw(...qz(0.7)), 0.7, 'yaw only');
  near(quaternionYaw(...qz(-2.5)), -2.5, 'negative yaw');
  // WPILib Rotation3d(roll, pitch, yaw) = yaw about z, then pitch about y, then roll about x (q = qz * qy * qx)
  near(quaternionYaw(...mul(mul(qz(1.2), qy(0.3)), qx(-0.2))), 1.2, 'yaw with pitch and roll');
});
