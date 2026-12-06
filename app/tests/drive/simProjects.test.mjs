// Drive Tuning profile detection on the simulator's synthetic projects (tests/fixtures/drive/projects; plan item 7 S9).
// Each folder is a made-up FTC project shaped like one built profile, written against Kinetic's stand-in classes
// (com.kinetic.sim.fakes); the simulator compiles the same Java, so the anchors found here are the classes and static
// fields its testRebuild and testApply reach.  Also a light check of the drive fixtures' index.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectProfile, GRADLE_FILES } from '../../src/tuning/drive/detect.ts';

const DRIVE = fileURLToPath(new URL('../fixtures/drive/', import.meta.url));
const PROJECTS = join(DRIVE, 'projects');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** The DetectInput the app's Setup step builds from a project folder. */
function readProject(name) {
  const root = join(PROJECTS, name);
  const rel = (p) => relative(root, p).split('\\').join('/');
  const gradle = GRADLE_FILES.filter((f) => existsSync(join(root, f))).map((f) => ({ path: f, text: readFileSync(join(root, f), 'utf8') }));
  const sources = walk(join(root, 'TeamCode')).filter((p) => p.endsWith('.java')).map((p) => ({ path: rel(p), text: readFileSync(p, 'utf8') }));
  const pj = join(root, 'kinetic.project.json');
  return { gradle, sources, projectJson: existsSync(pj) ? readFileSync(pj, 'utf8') : null };
}

test('the Pedro Pathing 3 project is detected with its configs as static-field anchors', () => {
  const r = detectProfile(readProject('pedro3'));
  assert.equal(r.profile, 'pedro3');
  assert.equal(r.detected, 'pedro3');
  assert.equal(r.pedroVersion, '3.0.0');
  assert.equal(r.localizer, 'pinpoint');
  assert.equal(r.drive, 'mecanum');
  assert.equal(r.anchors.ForesightConfig.runtime, 'com.kinetic.sim.fakes.pedro3.Constants.foresight');
  assert.equal(r.anchors.MecanumConfig.runtime, 'com.kinetic.sim.fakes.pedro3.Constants.drivetrain');
  assert.equal(r.anchors.PinpointConfig.runtime, 'com.kinetic.sim.fakes.pedro3.Constants.localizer');
  assert.deepEqual(r.ambiguous, []);
  assert.ok(r.evidence.some((e) => e.includes('com.pedropathing:revhub:3.0.0')));
});

test('the Pedro Pathing 2.x project is detected in the Predictive Braking sub-mode with its builder chains as anchors', () => {
  const r = detectProfile(readProject('pedro2'));
  assert.equal(r.profile, 'pedro2');
  assert.equal(r.detected, 'pedro2');
  assert.equal(r.pedro2Mode, 'predictiveBraking');
  assert.equal(r.pedroVersion, '2.1.1');
  assert.equal(r.drive, 'mecanum');
  assert.equal(r.localizer, null, 'the synthetic constants build no localizer');
  assert.equal(r.usesImu, false);
  assert.equal(r.anchors['pedro2:FollowerConstants'].runtime, 'com.kinetic.sim.fakes.pedro2.Constants.followerConstants');
  assert.equal(r.anchors['pedro2:MecanumConstants'].runtime, 'com.kinetic.sim.fakes.pedro2.Constants.driveConstants');
  assert.ok(r.anchors['pedro2:FollowerConstants'].file.endsWith('com/kinetic/sim/fakes/pedro2/Constants.java'));
  assert.deepEqual(r.anchors['pedro2:FollowerConstants'].classChain, ['Constants']);
  assert.deepEqual(r.ambiguous, []);
  assert.ok(r.evidence.some((e) => e.includes('com.pedropathing:ftc:2.1.1')));
  assert.ok(r.evidence.some((e) => e.includes('PredictiveBrakingCoefficients')));
  assert.ok(!r.notes.some((n) => n.includes('later version')));
});

test('the Road Runner 1.0 project is detected with its drive and Pinpoint localizer', () => {
  const r = detectProfile(readProject('rr1'));
  assert.equal(r.profile, 'rr1');
  assert.equal(r.rrFtcVersion, '0.1.25');
  assert.equal(r.drive, 'mecanum');
  assert.equal(r.localizer, 'pinpoint');
  assert.equal(r.usesImu, true);
  assert.equal(r.anchors.MecanumDrive.runtime, 'com.kinetic.sim.fakes.rr1.MecanumDrive');
  assert.equal(r.anchors.PinpointLocalizer.runtime, 'com.kinetic.sim.fakes.rr1.PinpointLocalizer');
  assert.equal(r.anchors.TuningOpModes.runtime, 'com.kinetic.sim.fakes.rr1.TuningOpModes');
  assert.ok(r.evidence.some((e) => e.includes('MecanumDrive with a Params class')));
});

test('the Kinetic follower project is detected with its pose-source calls', () => {
  const r = detectProfile(readProject('kinetic'));
  assert.equal(r.profile, 'kinetic');
  assert.equal(r.localizer, 'pinpoint');
  assert.equal(r.drive, 'mecanum');
  assert.ok(r.anchors['call:setOffsets']);
  assert.ok(r.anchors['call:setEncoderDirections']);
  assert.equal(r.anchors.SimAuto.runtime, 'com.kinetic.sim.fakes.kinetic.SimAuto');
  assert.deepEqual(r.candidates.map((c) => c.profile), ['kinetic']);
});

test('no synthetic project names a team', () => {
  for (const name of ['pedro3', 'pedro2', 'rr1', 'kinetic']) {
    for (const f of walk(join(PROJECTS, name))) {
      const text = readFileSync(f, 'utf8');
      assert.ok(!/\bteam\s*\d{4,5}\b/i.test(text), `${f} names a team number`);
      assert.ok(/synthetic/i.test(text) || !f.endsWith('.java'), `${f} says it is synthetic`);
    }
  }
});

test('the drive fixture index lists synthetic known-truth runs that exist', () => {
  const index = JSON.parse(readFileSync(join(DRIVE, 'drive-index.json'), 'utf8'));
  assert.equal(index.kind, 'driveIndex');
  assert.equal(index.synthetic, true);
  assert.ok(index.fixtures.length >= 40);
  const tests = new Set(index.fixtures.map((f) => f.test));
  for (const k of ['IMU', 'DIRECTIONS', 'PUSH_FORWARD', 'PUSH_LATERAL', 'SPIN_OFFSETS', 'OTOS', 'RAMP_FORWARD', 'RAMP_LATERAL', 'RAMP_ANGULAR', 'VMAX', 'DECEL', 'HEADING_BRAKE', 'HEADING_ID', 'BRAKE', 'TRANSLATIONAL_ID', 'FF_CHECK', 'FEEDBACK', 'ODOMETRY_CHECK', 'LOCALIZATION', 'VALIDATE']) {
    assert.ok(tests.has(k), `a fixture for ${k}`);
  }
  for (const dt of [0.005, 0.02, 0.05]) assert.ok(index.fixtures.some((f) => f.loopDtS === dt), `a ${dt} s loop`);
  for (const entry of index.fixtures) {
    const f = JSON.parse(readFileSync(join(DRIVE, entry.file), 'utf8'));
    assert.equal(f.synthetic, true, entry.file);
    assert.equal(f.test, entry.test);
    assert.equal(f.rows.length, entry.rows);
    assert.ok(f.rows.every((r) => r.length === f.columns.length), `${entry.file} rows match the columns`);
    assert.equal(typeof f.truth.kVVoltsPerInPerS, 'number');
    assert.equal(f.result.ok, entry.ok);
  }
});
