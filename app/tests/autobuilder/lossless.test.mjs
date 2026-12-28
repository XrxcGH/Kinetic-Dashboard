// kinetic.project.json is lossless: unknown keys at the top level, in robot, in each
// mechanism (and its opaque kinetic object), and in controller survive parse and save; robot.strafeMultiplier,
// robot.provenance, and controller.feedforward.units round-trip; old files save exactly as before.  The Java mirror is
// robot/test/com/kinetic/auto/KineticModelTest.java on the same shared fixture.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultProject } from '../../src/autobuilder/model.ts';
import { canonicalProject, serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { normalizeProject, parseProjectText } from '../../src/autobuilder/modelParse.ts';
import { changeProjectFrame, patchRobot } from '../../src/autobuilder/panels/logic.ts';
import { DIR } from './helpers.mjs';

const SIM_PROJECT = join(DIR, '..', '..', '..', 'sim', 'assets', 'kinetic', 'kinetic.project.json');

function load(text) {
  const r = parseProjectText(text);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.value;
}

test('shared extras fixture: parse and save is byte-identical (unknown keys, kinetic, provenance, units)', () => {
  const text = readFileSync(join(DIR, 'project-extras.json'), 'utf8');
  const p = load(text);
  assert.equal(serializeProject(p), text);
  assert.equal(serializeProject(load(serializeProject(p))), text);
  assert.equal(p.version, 1);
  assert.equal(p.robot.strafeMultiplier, 1.18);
  assert.deepEqual(p.robot.provenance, { maxWheelSpeedIn: 'measured', massLb: 'typed', trackWidthIn: 'estimated', wheelDiameterIn: 'datasheet' });
  assert.equal(p.controller.feedforward.units, 'volts');
  assert.equal(p.robot.mechanisms[0].kinetic.type, 'lift');
  assert.equal(p.robot.mechanisms[1].kinetic, undefined);
  // unknown keys ride along on the objects, after the known ones
  assert.equal(p.season, 'ftc-2026-biobuzz');
  assert.deepEqual(Object.keys(p).slice(-2), ['season', 'teamNotes']);
  assert.equal(p.robot.envelope.maxHeightIn, 42);
  assert.equal(p.robot.mechanisms[0].color, '#3366ff');
  assert.equal(p.robot.mechanisms[1].mount.pitchDeg, -15);
  assert.equal(p.controller.tunedAt, '2026-12-05');
});

test('old project files save exactly as before (no new keys, same key order and values)', () => {
  for (const file of [join(DIR, 'project.json'), SIM_PROJECT]) {
    const text = readFileSync(file, 'utf8');
    const saved = serializeProject(load(text));
    assert.equal(JSON.stringify(JSON.parse(saved)), JSON.stringify(JSON.parse(text)), file);
    assert.equal(serializeProject(load(saved)), saved, file);
  }
  const d = serializeProject(defaultProject());
  for (const k of ['strafeMultiplier', 'provenance', 'units', 'kinetic']) assert.ok(!d.includes(`"${k}"`), k);
});

test('edits through spreads (patchRobot, frame change, mechanism patch) keep the unknown keys', () => {
  const text = readFileSync(join(DIR, 'project-extras.json'), 'utf8');
  const p = load(text);
  const mechs = p.robot.mechanisms.slice();
  mechs[0] = { ...mechs[0], xIn: 1 };
  const q = changeProjectFrame({ ...p, robot: patchRobot(p.robot, { widthIn: 17, mechanisms: mechs }) }, 'ftc');
  const out = JSON.parse(serializeProject(q));
  assert.equal(out.robot.widthIn, 17);
  assert.equal(out.robot.mechanisms[0].xIn, 1);
  assert.equal(out.robot.mechanisms[0].kinetic.ticksPerUnit, 112.4);
  assert.equal(out.robot.mechanisms[0].color, '#3366ff');
  assert.deepEqual(out.robot.envelope, { maxHeightIn: 42, extensionIn: [{ side: 'front', in: 6 }] });
  assert.equal(out.season, 'ftc-2026-biobuzz');
  assert.equal(out.controller.tunedAt, '2026-12-05');
  // feedforward edits keep the units
  const r = { ...p, controller: { ...p.controller, feedforward: { ...p.controller.feedforward, kStatic: 1.1 } } };
  assert.deepEqual(JSON.parse(serializeProject(r)).controller.feedforward, { kV: 0.16, kA: 0.012, kStatic: 1.1, units: 'volts' });
});

test('unknown keys are copies, not shared with the caller or between saves', () => {
  const raw = { version: 1, extra: { a: [1] }, robot: { mechanisms: [{ name: 'Arm', kinetic: { gains: { kP: 1 } } }] } };
  const r = normalizeProject(raw);
  assert.ok(r.ok);
  raw.extra.a.push(2);
  raw.robot.mechanisms[0].kinetic.gains.kP = 9;
  assert.deepEqual(r.value.extra, { a: [1] });
  assert.equal(r.value.robot.mechanisms[0].kinetic.gains.kP, 1);
  const c = canonicalProject(r.value);
  c.extra.a.push(3);
  assert.deepEqual(r.value.extra, { a: [1] });
});

test('optional fields: defaults are not written; bad values', () => {
  const base = JSON.parse(serializeProject(defaultProject()));
  // units "power" is the default and is not written; unknown units read as power
  for (const units of ['power', 'amps', 3]) {
    const p = load(JSON.stringify({ ...base, controller: { ...base.controller, feedforward: { kV: 0.01, kA: 0, kStatic: 0.05, units } } }));
    assert.equal(p.controller.feedforward.units, undefined, String(units));
    assert.deepEqual(JSON.parse(serializeProject(p)).controller.feedforward, { kV: 0.01, kA: 0, kStatic: 0.05 });
  }
  // strafeMultiplier: null = absent; must be greater than 0 (same message as Java)
  assert.equal(load(JSON.stringify({ ...base, robot: { ...base.robot, strafeMultiplier: null } })).robot.strafeMultiplier, undefined);
  const bad = parseProjectText(JSON.stringify({ ...base, robot: { ...base.robot, strafeMultiplier: 0 } }));
  assert.equal(bad.ok, false);
  assert.equal(bad.ok ? '' : bad.error, 'robot.strafeMultiplier must be greater than 0');
  // provenance keeps only the vocabulary; an empty block stays
  const p = load(JSON.stringify({ ...base, robot: { ...base.robot, provenance: { massLb: 'typed', widthIn: 'guess', lengthIn: 3 } } }));
  assert.deepEqual(p.robot.provenance, { massLb: 'typed' });
  assert.deepEqual(load(JSON.stringify({ ...base, robot: { ...base.robot, provenance: {} } })).robot.provenance, {});
  assert.ok(serializeProject(load(JSON.stringify({ ...base, robot: { ...base.robot, provenance: {} } }))).includes('"provenance": {}'));
});

test('a kinetic value that is not an object is kept as an unknown key; "__proto__" stays an ordinary key', () => {
  const text = '{"version":1,"robot":{"mechanisms":[{"name":"A","kinetic":"v2","xIn":1}]},"__proto__":{"polluted":true}}';
  const p = load(text);
  assert.equal(p.robot.mechanisms[0].kinetic, 'v2');
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(p), Object.prototype);
  const out = JSON.parse(serializeProject(p));
  assert.deepEqual(Object.keys(out.robot.mechanisms[0]), ['name', 'xIn', 'yIn', 'headingDeg', 'kinetic']);
  assert.ok(Object.prototype.hasOwnProperty.call(out, '__proto__'));
  assert.deepEqual(Object.keys(out).slice(-1), ['__proto__']);
});
