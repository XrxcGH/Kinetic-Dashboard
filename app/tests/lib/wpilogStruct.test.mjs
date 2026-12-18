// WPILOG struct import (lib/wpilogMap.ts, the g47-struct block; G47 simple 3D playback): WPILib geometry structs become
// Kinetic values in inches (poses, paths, stride 7 and stride 3 arrays), the frame comes from entry metadata (else ftc),
// roles and the G47 metadata keys stay on the topics, schema entries are read and never listed, an unknown struct or a
// schema that is not WPILib's layout is skipped with the reason, records that do not fit are counted, legacy double[]
// poses import as before, and the frame check: AdvantageScope's FTC "Center/Rotated" numbers land on the same place
// in Kinetic's ftc frame.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WpilogWriter, readWpilog } from '../../src/lib/wpilog.ts';
import { METERS_PER_INCH, structShape, structSchemas, wpilogToKinetic } from '../../src/lib/wpilogMap.ts';
import { STRUCT_SCHEMA } from '../../src/lib/struct.ts';
import { wpilogToRecording } from '../../src/pages/logs/recording.ts';
import { framePointToPedro, frameHeadingToPedro } from '../../src/field/routePlan.ts';
import { poseToWorld } from '../../src/field/3d/sceneFrame.ts';

const IN = 1 / METERS_PER_INCH;
const enc = new TextEncoder();

/** Little-endian doubles as bytes. */
const f64s = (...xs) => {
  const b = new Uint8Array(xs.length * 8);
  const dv = new DataView(b.buffer);
  xs.forEach((x, i) => dv.setFloat64(i * 8, x, true));
  return b;
};

/** A WPILOG file built by hand (the writer writes Kinetic's types only): entries with any type, records of raw bytes. */
class RawLog {
  constructor(extra = 'struct test') {
    this.parts = [enc.encode('WPILOG'), new Uint8Array([0x00, 0x01]), this.u32(enc.encode(extra).length), enc.encode(extra)];
    this.next = 1;
  }
  u32(n) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n, true);
    return b;
  }
  record(id, us, payload) {
    const head = new Uint8Array(1 + 4 + 4 + 8);
    const dv = new DataView(head.buffer);
    head[0] = 0x7f; // 4-byte id, 4-byte size, 8-byte timestamp
    dv.setUint32(1, id, true);
    dv.setUint32(5, payload.length, true);
    dv.setBigUint64(9, BigInt(us), true);
    this.parts.push(head, payload);
  }
  start(name, type, metadata = '') {
    const id = this.next++;
    const md = typeof metadata === 'string' ? metadata : JSON.stringify(metadata);
    const strs = [name, type, md].map((s) => enc.encode(s));
    const p = [new Uint8Array([0]), this.u32(id)];
    for (const s of strs) p.push(this.u32(s.length), s);
    this.record(0, 0, concat(p));
    return id;
  }
  /** The schema entries WPILib writes for the geometry types (optionally with one changed). */
  schemas(changed = {}) {
    for (const [n, text] of Object.entries({ ...STRUCT_SCHEMA, ...changed })) {
      const id = this.start(`.schema/struct:${n}`, 'structschema');
      this.record(id, 0, enc.encode(text));
    }
  }
  bytes() {
    return concat(this.parts);
  }
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const near = (a, b, msg) => {
  assert.equal(a.length, b.length, `${msg}: length`);
  a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${msg}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`));
};

const imported = (log) => {
  const imp = wpilogToKinetic(readWpilog(log.bytes()));
  return { imp, by: Object.fromEntries(imp.topics.map((t) => [t.topic.name, t])) };
};

/** A unit quaternion [w, x, y, z] for a yaw about +z. */
const yawQ = (a) => [Math.cos(a / 2), 0, 0, Math.sin(a / 2)];

test('the G47 entries import as Kinetic values in inches, with frame, role, and metadata keys', () => {
  const log = new RawLog();
  log.schemas();
  const robot = log.start('/Field/Robot', 'struct:Pose2d');
  const truth = log.start('/Field/Truth', 'struct:Pose3d', { role: 'truthPose', frame: 'ftc' });
  const pieces = log.start('/Field/Pieces/elementA/Red', 'struct:Pose3d[]', { role: 'gamePieces', element: 'elementA', alliance: 'red' });
  const loose = log.start('/Field/Pieces/elementB', 'struct:Translation3d[]');
  const arc = log.start('/Field/Shots/TrueArc', 'struct:Translation3d[]', { role: 'shotPath' });
  const path = log.start('/Field/Paths/Plan', 'struct:Pose2d[]', { frame: 'pedro' });
  const dots = log.start('/Field/Paths/Dots', 'struct:Translation2d[]');
  const comp = log.start('/Field/Elements/gate', 'struct:Pose3d', { role: 'fieldComponent', component: 'gate', units: 'm', kind: 'value' });
  log.record(robot, 1000, f64s(0.5, -1, 0.25));
  log.record(truth, 1000, f64s(0.0254, 0.0508, 0.3, ...yawQ(1.1)));
  log.record(pieces, 1000, f64s(0.254, 0, 0.0254, 1, 0, 0, 0, -0.254, 0.127, 0, ...yawQ(0.5)));
  log.record(loose, 1000, f64s(1, 2, 0));
  log.record(arc, 1000, f64s(0, 0, 0.254, 0.0254, 0.0254, 0.508));
  log.record(arc, 2000, new Uint8Array(0)); // an empty array clears the arc
  log.record(path, 1000, f64s(0, 0, 0, 1, 1, Math.PI));
  log.record(dots, 1000, f64s(0.0254, 0.0508));
  log.record(comp, 1000, f64s(0, 0, 1, ...yawQ(-0.4)));
  const { imp, by } = imported(log);

  assert.deepEqual(imp.skipped, [], 'schema entries are read, not listed');
  assert.equal(imp.skippedRecords, 0);
  assert.deepEqual(imp.kept, [
    '/Field/Robot', '/Field/Truth', '/Field/Pieces/elementA/Red', '/Field/Pieces/elementB', '/Field/Shots/TrueArc',
    '/Field/Paths/Plan', '/Field/Paths/Dots', '/Field/Elements/gate',
  ]);

  // Pose2d: kind pose, [x, y, heading] in inches, ftc by default
  assert.deepEqual(by['Field/Robot'].topic, { name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'ftc', struct: 'Pose2d' } });
  near(by['Field/Robot'].samples[0].value, [0.5 * IN, -1 * IN, 0.25], 'Pose2d');
  assert.equal(by['Field/Robot'].samples[0].us, 1000);

  // Pose3d: kind pose, heading = yaw; the role stays
  assert.deepEqual(by['Field/Truth'].topic.meta, { role: 'truthPose', frame: 'ftc', struct: 'Pose3d' });
  assert.equal(by['Field/Truth'].topic.kind, 'pose');
  near(by['Field/Truth'].samples[0].value, [1, 2, 1.1], 'Pose3d');

  // Pose3d[]: stride 7 [x, y, z in, qw, qx, qy, qz]; element and alliance stay
  assert.deepEqual(by['Field/Pieces/elementA/Red'].topic.meta, {
    role: 'gamePieces', element: 'elementA', alliance: 'red', frame: 'ftc', struct: 'Pose3d[]', stride: 7,
  });
  assert.equal(by['Field/Pieces/elementA/Red'].topic.kind, undefined);
  near(by['Field/Pieces/elementA/Red'].samples[0].value, [10, 0, 1, 1, 0, 0, 0, -10, 5, 0, ...yawQ(0.5)], 'Pose3d[]');

  // Translation3d[]: stride 3 inches
  assert.deepEqual(by['Field/Pieces/elementB'].topic.meta, { units: 'in', frame: 'ftc', struct: 'Translation3d[]', stride: 3 });
  near(by['Field/Pieces/elementB'].samples[0].value, [IN, 2 * IN, 0], 'Translation3d[]');
  near(by['Field/Shots/TrueArc'].samples[0].value, [0, 0, 10, 1, 1, 20], 'arc');
  assert.deepEqual(by['Field/Shots/TrueArc'].samples[1].value, [], 'an empty array');

  // Pose2d[] and Translation2d[]: kind path [x0, y0, x1, y1] inches; the metadata's frame wins
  assert.equal(by['Field/Paths/Plan'].topic.kind, 'path');
  assert.equal(by['Field/Paths/Plan'].topic.meta.frame, 'pedro');
  near(by['Field/Paths/Plan'].samples[0].value, [0, 0, IN, IN], 'Pose2d[]');
  assert.equal(by['Field/Paths/Dots'].topic.kind, 'path');
  near(by['Field/Paths/Dots'].samples[0].value, [1, 2], 'Translation2d[]');

  // a field component Pose3d: a pose; the struct decides kind and units over the metadata's
  assert.equal(by['Field/Elements/gate'].topic.kind, 'pose');
  assert.deepEqual(by['Field/Elements/gate'].topic.meta, { role: 'fieldComponent', component: 'gate', frame: 'ftc', struct: 'Pose3d' });
  near(by['Field/Elements/gate'].samples[0].value, [0, 0, -0.4], 'component');
});

test('the other geometry types: Translation2d, Translation3d, Rotation2d, Rotation3d, and their arrays', () => {
  const log = new RawLog();
  const ids = {
    t2: log.start('/T2', 'struct:Translation2d'),
    t3: log.start('/T3', 'struct:Translation3d'),
    r2: log.start('/R2', 'struct:Rotation2d'),
    r2a: log.start('/R2a', 'struct:Rotation2d[]'),
    r3: log.start('/R3', 'struct:Rotation3d'),
    q: log.start('/Q', 'struct:Quaternion[]'),
  };
  log.record(ids.t2, 5, f64s(0.0254, -0.0254));
  log.record(ids.t3, 5, f64s(0, 0.0254, 0.0508));
  log.record(ids.r2, 5, f64s(-1.5));
  log.record(ids.r2a, 5, f64s(0.1, 0.2));
  log.record(ids.r3, 5, f64s(1, 0, 0, 0));
  log.record(ids.q, 5, f64s(1, 0, 0, 0, 0, 1, 0, 0));
  const { imp, by } = imported(log);
  assert.equal(imp.skippedRecords, 0);
  assert.deepEqual(by.T2.topic.meta, { units: 'in', frame: 'ftc', struct: 'Translation2d', stride: 2 });
  near(by.T2.samples[0].value, [1, -1], 'Translation2d');
  near(by.T3.samples[0].value, [0, 1, 2], 'Translation3d');
  assert.deepEqual(by.R2.topic, { name: 'R2', type: 'double', writable: false, meta: { units: 'rad', struct: 'Rotation2d' } });
  assert.equal(by.R2.samples[0].value, -1.5);
  assert.deepEqual(by.R2a.samples[0].value, [0.1, 0.2]);
  assert.deepEqual(by.R3.topic.meta, { struct: 'Rotation3d', stride: 4 });
  assert.deepEqual(by.R3.samples[0].value, [1, 0, 0, 0]);
  assert.deepEqual(by.Q.samples[0].value, [1, 0, 0, 0, 0, 1, 0, 0]);
});

test('an unknown struct, or a schema that is not the WPILib layout, is skipped with the reason', () => {
  const log = new RawLog();
  log.schemas({ Translation3d: 'float x;float y;float z' });
  const custom = log.start('.schema/struct:ArmState', 'structschema');
  log.record(custom, 0, enc.encode('double angle;double length'));
  const arm = log.start('/Arm/State', 'struct:ArmState');
  log.record(arm, 10, f64s(1, 2));
  const pose3 = log.start('/Field/Truth', 'struct:Pose3d');
  log.record(pose3, 10, f64s(0, 0, 0, 1, 0, 0, 0));
  const pose2 = log.start('/Field/Robot', 'struct:Pose2d');
  log.record(pose2, 10, f64s(0, 0, 0));
  const { imp } = imported(log);
  assert.deepEqual(imp.kept, ['/Field/Robot'], 'a Pose2d has no Translation3d inside');
  assert.deepEqual(imp.skipped, [
    { name: '/Arm/State', reason: 'Kinetic does not read type struct:ArmState' },
    {
      name: '/Field/Truth',
      reason: 'its struct:Translation3d schema in the file ("float x;float y;float z") is not WPILib\'s layout ("double x;double y;double z")',
    },
  ]);
});

test('records that do not fit, and poses or paths that are not finite, are counted; NaN in other arrays is null', () => {
  const log = new RawLog();
  const pose = log.start('/Field/Robot', 'struct:Pose2d');
  const path = log.start('/Field/Paths/P', 'struct:Pose2d[]');
  const pts = log.start('/Field/Pieces/p', 'struct:Translation3d[]');
  log.record(pose, 1, f64s(1, 2)); // too short
  log.record(pose, 2, f64s(NaN, 0, 0)); // not finite
  log.record(pose, 3, f64s(0, 0, 1));
  log.record(path, 3, f64s(0, 0, 0, 1)); // not whole Pose2d values
  log.record(pts, 3, f64s(NaN, 0, 0));
  const { imp, by } = imported(log);
  assert.equal(imp.skippedRecords, 3);
  assert.deepEqual(by['Field/Robot'].samples.map((s) => s.us), [3]);
  assert.deepEqual(by['Field/Paths/P'].samples, []);
  assert.deepEqual(by['Field/Pieces/p'].samples[0].value, [null, 0, 0]);
});

test('an entry started again merges when it is the same struct, and is skipped when it is another', () => {
  const log = new RawLog();
  const a = log.start('/Field/Robot', 'struct:Pose2d');
  log.record(a, 20, f64s(0, 0, 2));
  log.record(0, 25, concat([new Uint8Array([1]), log.u32(a)])); // Finish
  const b = log.start('/Field/Robot', 'struct:Pose2d');
  log.record(b, 10, f64s(0, 0, 1));
  const c = log.start('/Field/Robot', 'struct:Translation2d');
  log.record(c, 30, f64s(0, 0));
  // a plain double[] under the same name is not merged into the struct topic unconverted (meters as inches)
  const d = log.start('/Field/Robot', 'double[]');
  log.record(d, 40, f64s(9, 9, 9));
  const { imp, by } = imported(log);
  assert.deepEqual(by['Field/Robot'].samples.map((s) => s.value[2]), [1, 2], 'merged in time order');
  assert.deepEqual(imp.skipped.map((s) => s.reason), [
    'it was started again as struct:Translation2d, a different type',
    'it was started again as double[], a different type',
  ]);
});

test('legacy double[] poses import exactly as before, next to struct entries', () => {
  const w = new WpilogWriter();
  const k = w.start('/Robot/Pose', 'double[]', { source: 'kinetic', kind: 'pose', units: 'm', frame: 'ftc' });
  const other = w.start('/Odometry', 'double[]', { units: 'm' });
  w.append(k, [0.0254, 0.0508, 0.5], 1);
  w.append(other, [1, 2, 3], 1);
  const imp = wpilogToKinetic(readWpilog(w.toBytes()));
  const by = Object.fromEntries(imp.topics.map((t) => [t.topic.name, t]));
  assert.deepEqual(by['Robot/Pose'].topic, { name: 'Robot/Pose', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'ftc' } });
  near(by['Robot/Pose'].samples[0].value, [1, 2, 0.5], 'Kinetic pose');
  assert.deepEqual(by.Odometry.topic.meta, { units: 'm' });
  assert.deepEqual(by.Odometry.samples[0].value, [1, 2, 3], "another tool's double[] is left as written");
});

test('a struct log opens as a recording: struct topics in the topics message, values in inches', () => {
  const log = new RawLog();
  log.schemas();
  const robot = log.start('/Field/Robot', 'struct:Pose2d', { role: 'fusedPose' });
  log.record(robot, 2_000_000, f64s(0.254, 0.508, 0));
  const rec = wpilogToRecording('sim.wpilog', log.bytes());
  assert.deepEqual(rec.wpilog.kept, ['/Field/Robot']);
  assert.deepEqual(rec.wpilog.skipped, []);
  assert.deepEqual(rec.entries[0].m.topics, [
    { name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose', meta: { role: 'fusedPose', frame: 'ftc', struct: 'Pose2d' } },
  ]);
  near(rec.entries[1].m.v['Field/Robot'], [10, 20, 0], 'inches');
});

test('structSchemas reads the last record of each schema entry', () => {
  const log = new RawLog();
  const s = log.start('.schema/struct:Pose2d', 'structschema');
  log.record(s, 0, enc.encode('old'));
  log.record(s, 1, enc.encode(STRUCT_SCHEMA.Pose2d));
  const map = structSchemas(readWpilog(log.bytes()));
  assert.deepEqual([...map], [['Pose2d', STRUCT_SCHEMA.Pose2d]]);
  assert.equal(structShape('Pose2d', false).kind, 'pose');
  assert.equal(structShape('Pose2d', true).kind, 'path');
  assert.equal(structShape('Pose3d', true).stride, 7);
});

test("frame check: a pose in AdvantageScope's FTC Center/Rotated lands on the same place in Kinetic's ftc frame", () => {
  // AdvantageScope "Center/Rotated" (its FTC default for 2024-25 to 2026-27): origin at the field center, +X to the
  // right as seen from the red alliance wall, and WPILib's conventions (right-handed, z up, so +Y points from the red
  // wall toward blue; headings counter-clockwise from +X). The hand pose: 0.5 m to the right of the center (seen from
  // the red wall), 1.0 m toward the blue wall, facing the blue wall (heading +90 degrees from +X).
  const log = new RawLog();
  log.schemas();
  const id = log.start('/Field/Robot', 'struct:Pose2d');
  log.record(id, 0, f64s(0.5, 1.0, Math.PI / 2));
  const { by } = imported(log);
  const [x, y, h] = by['Field/Robot'].samples[0].value;
  assert.equal(by['Field/Robot'].topic.meta.frame, 'ftc');
  const S = 144;
  // Pedro (Kinetic's drawing frame: origin in the red wall / audience corner, +x from the red wall toward blue, +y away
  // from the audience). Right as seen from the red wall is toward the audience (-y Pedro).
  near(framePointToPedro('ftc', S, x, y), [S / 2 + 1.0 * IN, S / 2 - 0.5 * IN], 'Pedro position');
  near([frameHeadingToPedro('ftc', h)], [0], 'facing the blue wall is Pedro heading 0 (+x, toward blue)');
  // the 3D world: X from the red wall toward blue, Z toward the audience, meters
  const w = poseToWorld('ftc', S, { x, y, heading: h });
  near(w.position, [1.0, 0, 0.5], '3D world position (meters)');
  near([w.yaw], [0], '3D world yaw: facing +X, toward blue');
});
