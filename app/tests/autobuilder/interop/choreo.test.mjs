// Choreo import converters: `.chor` units, `.traj` sampling (read-only, every
// waypoint locked, `source` per item 11 plan C2) and re-fit (editable), events to markers, splits to a sequential auto,
// versions 1 and 2 only, the mecanum warning, the field options, and Choreo's flipping rules (re-derived here, not
// copied) as alliance-flip test cases.  Fixtures are Kinetic's own synthetic files (tests/fixtures/interop/choreo,
// written by synth.mjs there; nothing copied from Choreo).  expected/S Curve.sampled.kpath is the sampled import of
// "S Curve.traj"; robot/test KineticPathToleranceTest reads both files.  To write it again after a deliberate change:
// set KINETIC_WRITE_FIXTURES=1 and run this file.
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultProject, defaultRobot, isValidName } from '../../../src/autobuilder/model.ts';
import {
  isSampledPath, normalizeAuto, normalizePath, normalizeProject, parsePathText, pathSource,
} from '../../../src/autobuilder/modelParse.ts';
import { serializePath } from '../../../src/autobuilder/modelSerialize.ts';
import { IMPORT_ACCEPT, importToolsLabel, needsFieldOptions, planPathPlannerImport } from '../../../src/autobuilder/interop/index.ts';
import { flipPath, fromPedro, rotationFromPedro } from '../../../src/autobuilder/math/frames.ts';
import { generateTrajectory, pointAtT, samplePath, wrapDeg } from '../../../src/autobuilder/math/trajectory.ts';
import { InteropError } from '../../../src/autobuilder/interop/report.ts';
import { IN_PER_M, LB_PER_KG, LBIN2_PER_KGM2, fieldMap } from '../../../src/autobuilder/interop/pathplanner.ts';
import { refitPath } from '../../../src/autobuilder/interop/refit.ts';
import {
  CHOREO_VERSIONS, MAX_SAMPLED_WAYPOINTS, MECANUM_WARNING, REFIT_TOLERANCE_IN, RPM_PER_RAD_S, SAMPLED_TOLERANCE_IN, choreoSplitName,
  importChor, importTraj, needsMecanumWarning,
} from '../../../src/autobuilder/interop/choreo.ts';
import { HERE as FIX, TWO_PARTS, fixtures, tankArcTraj } from '../../fixtures/interop/choreo/synth.mjs';

const read = (f) => JSON.parse(readFileSync(join(FIX, f), 'utf8'));
const S = 141.348;
const PEDRO = { frame: 'pedro', fieldSizeIn: S };
const IN = (m) => m * IN_PER_M;
const DEG = 180 / Math.PI;
const near = (a, b, tol = 1e-3, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const nearDeg = (a, b, tol = 1e-6, what = '') => assert.ok(Math.abs(wrapDeg(a - b)) <= tol, `${what}: ${a} vs ${b} (deg)`);
const has = (lines, re, what) => assert.ok(lines.some((l) => re.test(l)), `${what}: no line matches ${re}\n${lines.join('\n')}`);
const hasNot = (lines, re, what) => assert.ok(!lines.some((l) => re.test(l)), `${what}: a line matches ${re}\n${lines.join('\n')}`);
const allLines = (r) => [...r.converted, ...r.approximated, ...r.dropped];

/** The path without `source` passes normalizePath unchanged (today's model.ts drops `source`; a later step keeps it). */
function normalizedSame(kpath) {
  const r = normalizePath(JSON.parse(JSON.stringify(kpath)), kpath.name);
  assert.ok(r.ok, r.ok ? '' : r.error);
  assert.deepEqual(r.warnings, []);
  const { source, ...rest } = kpath;
  if ('source' in r.value) assert.deepEqual(r.value, kpath);
  else assert.deepEqual(r.value, rest);
  assert.ok(source);
}

/** Choreo sample positions in project-frame inches, by the same mapping the importer uses. */
const samplePoints = (traj, opts = PEDRO) => {
  const m = fieldMap(opts);
  return traj.trajectory.samples.map((s) => m.toFrame(s.x, s.y));
};

/** Distance from p to the sampled Kinetic path (polyline at the sampler's 0.5 in resolution). */
function distToPath(sampling, p) {
  const s = sampling.samples;
  let best = Infinity;
  for (let k = 1; k < s.length; k++) {
    const ax = s[k - 1].x;
    const ay = s[k - 1].y;
    const dx = s[k].x - ax;
    const dy = s[k].y - ay;
    const L2 = dx * dx + dy * dy;
    const f = L2 > 0 ? Math.min(1, Math.max(0, ((p.x - ax) * dx + (p.y - ay) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(ax + f * dx - p.x, ay + f * dy - p.y));
  }
  return best;
}

function project(robot = defaultRobot()) {
  return { ...defaultProject(), robot, holonomic: robot.drivetrain !== 'tank' };
}

// ------------------------------------------------------------------------------------------------ fixtures

test('the fixtures are synth.mjs output (synthetic, reproducible)', () => {
  for (const [name, doc] of Object.entries(fixtures())) assert.deepEqual(read(name), JSON.parse(JSON.stringify(doc)), name);
});

// ------------------------------------------------------------------------------------------------ .chor

test('chor: val SI values to the robot block (kg, kg·m², m, and vmax rad/s × 60 / 2π to rpm), provenance typed', () => {
  const doc = read('Swerve Project.chor');
  const { robot, report, type, mecanumWarning } = importChor(doc, { base: { ...defaultRobot(), drivetrain: 'swerve' } });
  assert.equal(type, 'Swerve');
  near(robot.massLb, 14 * LB_PER_KG, 1e-4, 'massLb');
  near(robot.moiLbIn2, 0.45 * LBIN2_PER_KGM2, 1e-4, 'moiLbIn2');
  near(robot.wheelDiameterIn, 2 * IN(0.048), 1e-4, 'wheelDiameterIn');
  assert.deepEqual(robot.motor, { rpm: 6000, gearRatio: 20 });
  near(doc.config.vmax.val * RPM_PER_RAD_S, 6000, 1e-9, 'rad/s to rpm');
  near(robot.maxWheelSpeedIn, ((6000 / 60) * Math.PI * robot.wheelDiameterIn) / 20, 1e-3, 'maxWheelSpeedIn');
  near(robot.lengthIn, IN(0.24 + 0.2), 1e-4, 'lengthIn');
  near(robot.widthIn, IN(0.44), 1e-4, 'widthIn');
  assert.equal(robot.bumperIn, 0);
  near(robot.trackingOffset.xIn, IN(-0.02), 1e-4, 'trackingOffset: the robot center is 0.02 m behind the bumper center');
  assert.equal(robot.trackingOffset.yIn, 0);
  near(robot.trackWidthIn, IN(0.36), 1e-4, 'trackWidthIn');
  near(robot.wheelbaseIn, IN(0.32), 1e-4, 'wheelbaseIn');
  assert.equal(robot.drivetrain, 'swerve');
  assert.equal(mecanumWarning, false);
  for (const k of ['massLb', 'moiLbIn2', 'wheelDiameterIn', 'motor', 'lengthIn', 'widthIn', 'trackingOffset', 'trackWidthIn', 'wheelbaseIn'])
    assert.equal(robot.provenance[k], 'typed', k);
  assert.equal(robot.provenance.maxWheelSpeedIn, 'estimated');
  assert.ok(!Object.values(robot.provenance).includes('measured'));
  has(report.converted, /^Project file version 1\.$/, 'converted');
  has(report.converted, /vmax to motor\.rpm \(6000 rpm, rad\/s × 60 \/ 2π\) and gearing to motor\.gearRatio \(20\)/, 'converted');
  has(report.converted, /9 robot values marked "typed"/, 'converted');
  has(report.converted, /0\.79 in behind the bumper center/, 'converted');
  has(report.approximated, /free speed at the wheel/, 'approximated');
  has(report.approximated, /module positions are not centered/, 'approximated');
  has(report.dropped, /^tmax \(motor torque\)/, 'dropped');
  has(report.dropped, /^cof \(wheel friction\)/, 'dropped');
  has(report.dropped, /^differentialTrackWidth: Choreo uses it only for a differential drive/, 'dropped');
  for (const k of ['name', 'variables', 'codegen', 'generationFeatures']) has(report.dropped, new RegExp(`^${k}: used only by Choreo's editor`), 'dropped');
  // the robot block passes normalizeProject unchanged
  const p = project(robot);
  const n = normalizeProject(JSON.parse(JSON.stringify(p)));
  assert.ok(n.ok);
  assert.deepEqual(n.value.robot, robot);
});

test('chor: the drivetrain, and the mecanum warning for a mecanum or X-drive project', () => {
  const doc = read('Swerve Project.chor');
  const fromTank = importChor(doc, { base: { ...defaultRobot(), drivetrain: 'tank' } });
  assert.equal(fromTank.robot.drivetrain, 'swerve');
  has(fromTank.report.approximated, /the drivetrain is now swerve; change it in Robot settings/, 'approximated');
  assert.equal(fromTank.mecanumWarning, false);
  for (const drivetrain of ['mecanum', 'xdrive']) {
    const r = importChor(doc, { base: { ...defaultRobot(), drivetrain } });
    assert.equal(r.robot.drivetrain, drivetrain, 'kept');
    assert.equal(r.mecanumWarning, true);
    assert.ok(r.report.approximated.includes(MECANUM_WARNING));
  }
  assert.equal(importChor(doc).mecanumWarning, true, 'the default robot is mecanum');
  const tank = importChor(read('Tank Project.chor'));
  assert.equal(tank.type, 'Differential');
  assert.equal(tank.robot.drivetrain, 'tank');
  assert.equal(tank.mecanumWarning, false);
  near(tank.robot.trackWidthIn, 14, 1e-4, 'differentialTrackWidth');
  assert.equal(tank.robot.wheelbaseIn, defaultRobot().wheelbaseIn, 'kept');
  assert.deepEqual(tank.robot.motor, { rpm: 5000, gearRatio: 15 });
  near(tank.robot.lengthIn, 18, 1e-3, 'lengthIn');
  assert.equal(tank.robot.trackingOffset.xIn, 0);
  has(tank.report.converted, /^Project file version 2\.$/, 'version 2');
  has(tank.report.converted, /type Differential: the drivetrain is now tank/, 'converted');
  has(tank.report.converted, /robot center is the bumper center/, 'converted');
  hasNot(allLines(tank.report), /not confirmed/, 'no warning');
  assert.equal(needsMecanumWarning('swerve'), false);
  assert.equal(needsMecanumWarning('tank'), false);
  assert.equal(needsMecanumWarning(undefined), false);
});

test('chor: partial and odd values', () => {
  const base = { ...defaultRobot(), bumperIn: 2 };
  const r = importChor({ version: '1', config: { vmax: { exp: '600 rad / s', val: 600 }, mass: { exp: '-1 kg', val: -1 }, bumper: { side: 0.2 }, wobble: 1 } }, { base });
  has(r.report.approximated, /does not name its drive type; it was read as a swerve project/, 'type');
  has(r.report.dropped, /^vmax: without gearing/, 'vmax alone');
  has(r.report.dropped, /^mass was not a positive number/, 'mass');
  has(r.report.dropped, /^bumper front and back: one or both were missing/, 'bumper');
  has(r.report.approximated, /bumperIn was 2 in and is now 0/, 'bumperIn');
  has(r.report.dropped, /^config "wobble" has no Kinetic equivalent/, 'unknown');
  assert.deepEqual(r.robot.motor, base.motor, 'motor kept');
  assert.equal(r.robot.massLb, base.massLb);
  near(r.robot.widthIn, IN(0.4), 1e-4, 'a bare number is read as val');
  assert.equal(r.robot.provenance.widthIn, 'typed');
  assert.equal(importChor({ version: 1, type: 'Boat', config: {} }).type, 'Swerve');
});

test('versions 1 and 2 are read; anything else is refused with a plain message', () => {
  assert.deepEqual(CHOREO_VERSIONS, [1, 2]);
  const chor = read('Swerve Project.chor');
  const traj = read('S Curve.traj');
  for (const v of [1, 2, '2']) {
    assert.doesNotThrow(() => importChor({ ...chor, version: v }));
    assert.doesNotThrow(() => importTraj({ ...traj, version: v }, { ...PEDRO, name: 'S Curve' }));
  }
  for (const v of [0, 3, '2025.0', undefined, 1.5]) {
    assert.throws(() => importChor({ ...chor, version: v }), (e) => e instanceof InteropError && /Kinetic reads Choreo versions 1 and 2/.test(e.message), String(v));
    assert.throws(() => importTraj({ ...traj, version: v }, { ...PEDRO, name: 'x' }), (e) => e instanceof InteropError && /versions 1 and 2/.test(e.message), String(v));
  }
  assert.throws(() => importChor({ ...chor, version: undefined }), /^InteropError: The project file has no version number; Kinetic reads Choreo versions 1 and 2\.$/);
  assert.throws(() => importTraj({ ...traj, version: { major: 3 } }, { ...PEDRO, name: 'x' }), /^InteropError: Trajectory file version \{"major":3\} is not one/);
});

// ------------------------------------------------------------------------------------------------ .traj sampled

test('traj sampled: decimated samples as waypoints, every waypoint locked, source per C2, within the tolerance', () => {
  const doc = read('S Curve.traj');
  const r = importTraj(doc, { ...PEDRO, name: 'S Curve', drivetrain: 'swerve' });
  const k = r.kpath;
  assert.equal(r.mode, 'sampled');
  assert.equal(r.sampleType, 'Swerve');
  assert.equal(r.kpaths.length, 1);
  assert.equal(r.kauto, undefined);
  assert.equal(k.name, 'S Curve');
  assert.deepEqual(k.source, { tool: 'choreo', file: 'S Curve.traj', sampled: true });
  assert.ok(k.waypoints.every((w) => w.locked === true), 'every waypoint locked');
  const pts = samplePoints(doc);
  assert.ok(k.waypoints.length >= 2 && k.waypoints.length < pts.length / 4, `${k.waypoints.length} waypoints from ${pts.length} samples`);
  // every anchor is a Choreo sample (to the 0.0001 in rounding)
  for (const w of k.waypoints) assert.ok(pts.some((p) => Math.hypot(p.x - w.anchor.x, p.y - w.anchor.y) < 2e-4), `anchor (${w.anchor.x}, ${w.anchor.y})`);
  near(k.waypoints[0].anchor.x, IN(0.6), 1e-4, 'start');
  near(k.waypoints.at(-1).anchor.x, IN(3.0), 1e-4, 'end');
  // every sample within the tolerance of the path the robot follows
  const sm = samplePath(k);
  const worst = Math.max(...pts.map((p) => distToPath(sm, p)));
  assert.ok(worst <= SAMPLED_TOLERANCE_IN + 0.01, `worst ${worst}`);
  assert.ok(r.maxDeviationIn <= SAMPLED_TOLERANCE_IN, `reported ${r.maxDeviationIn}`);
  assert.equal(r.toleranceIn, SAMPLED_TOLERANCE_IN);
  has(r.report.converted, new RegExp(`^Sampled path: ${k.waypoints.length} waypoints kept from ${pts.length} samples, every waypoint locked`), 'converted');
  has(r.report.approximated, /^Between the kept samples, the path stays within 0\.\d+ in of Choreo's samples \(tolerance 0\.1 in\)/, 'approximated');
  has(r.report.approximated, /Kinetic times each path again/, 'timing');
  has(r.report.dropped, /module forces \(fx and fy\)/, 'forces');
  has(r.report.dropped, /^params and snapshot/, 'params');
  hasNot(allLines(r.report), /not confirmed/, 'no mecanum warning for swerve');
  // states and limits
  assert.equal(k.idealStartingState.velocityIn, 0);
  assert.equal(k.goalEndState.velocityIn, 0);
  assert.equal(k.idealStartingState.rotationDeg, 0);
  assert.equal(k.goalEndState.rotationDeg, 90);
  assert.equal(k.useDefaultConstraints, false);
  const top = Math.max(...doc.trajectory.samples.map((s) => Math.hypot(s.vx, s.vy)));
  near(k.globalConstraints.maxVelIn, IN(top), 1e-3, 'maxVelIn from the fastest sample');
  assert.ok(k.globalConstraints.maxAngVelDeg > 1);
  assert.equal(k.holonomic, undefined, 'swerve paths follow the project');
  assert.equal(k.reversed, false);
  normalizedSame(k);
});

test('traj sampled: the robot follows it without stopping at waypoints, and its headings match Choreo within 3°', () => {
  const doc = read('S Curve.traj');
  const { kpath } = importTraj(doc, { ...PEDRO, name: 'S Curve' });
  assert.ok(kpath.rotationTargets.length >= 1, 'a quarter turn along an S needs rotation targets');
  for (let i = 1; i < kpath.rotationTargets.length; i++) assert.ok(kpath.rotationTargets[i].t > kpath.rotationTargets[i - 1].t);
  const { source, ...path } = kpath;
  const traj = generateTrajectory(path, project({ ...defaultRobot(), drivetrain: 'swerve', maxWheelSpeedIn: 120 }));
  for (const j of traj.sampling.waypointSample.slice(1, -1)) assert.ok(traj.states[j].velIn > 1, `stopped at a waypoint (sample ${j})`);
  assert.ok(!traj.sampling.samples.slice(1, -1).some((s) => s.corner), 'no corners');
  doc.trajectory.samples.forEach((s, i) => {
    const p = { x: IN(s.x), y: IN(s.y) };
    let best = traj.states[0];
    let bd = Infinity;
    for (const st of traj.states) {
      const d = Math.hypot(st.x - p.x, st.y - p.y);
      if (d < bd) {
        bd = d;
        best = st;
      }
    }
    nearDeg(best.rotationDeg, s.heading * DEG, 3, `sample ${i + 1} heading`);
  });
  assert.ok(source.sampled);
});

test('traj: the expected sampled .kpath (shared with robot/test KineticPathToleranceTest) is current', () => {
  const { kpath } = importTraj(read('S Curve.traj'), { ...PEDRO, name: 'S Curve' });
  const file = join(FIX, 'expected', 'S Curve.sampled.kpath');
  const text = `${JSON.stringify(kpath, null, 2)}\n`;
  if (process.env.KINETIC_WRITE_FIXTURES === '1') {
    mkdirSync(join(FIX, 'expected'), { recursive: true });
    writeFileSync(file, text);
  }
  const want = JSON.parse(readFileSync(file, 'utf8'));
  const same = (a, b, where) => {
    if (typeof a === 'number' && typeof b === 'number') return near(a, b, 1e-6, where);
    if (a && typeof a === 'object') {
      assert.deepEqual(Object.keys(a), Object.keys(b), where);
      for (const key of Object.keys(a)) same(a[key], b[key], `${where}.${key}`);
      return;
    }
    assert.equal(a, b, where);
  };
  same(kpath, want, 'kpath');
});

// ------------------------------------------------------------------------------------------------ .traj re-fit

test('traj re-fit: fewer editable waypoints, within the re-fit tolerance, with the deviation in the report', () => {
  const doc = read('S Curve.traj');
  const sampled = importTraj(doc, { ...PEDRO, name: 'S Curve', toleranceIn: 0.02 });
  const r = importTraj(doc, { ...PEDRO, name: 'S Curve', mode: 'refit' });
  const k = r.kpath;
  assert.equal(r.mode, 'refit');
  assert.deepEqual(k.source, { tool: 'choreo', file: 'S Curve.traj', sampled: false });
  assert.ok(k.waypoints.every((w) => w.locked === undefined), 'editable');
  assert.ok(k.waypoints.length <= sampled.kpath.waypoints.length, `${k.waypoints.length} vs ${sampled.kpath.waypoints.length}`);
  assert.ok(r.maxDeviationIn <= REFIT_TOLERANCE_IN);
  const sm = samplePath(k);
  assert.ok(Math.max(...samplePoints(doc).map((p) => distToPath(sm, p))) <= REFIT_TOLERANCE_IN + 0.01);
  has(r.report.converted, new RegExp(`^Re-fit to ${k.waypoints.length} editable waypoints from 65 samples \\(least squares\\)`), 'converted');
  has(r.report.approximated, /^The re-fitted path stays within 0\.\d+ in of Choreo's samples \(tolerance 0\.5 in\)/, 'approximated');
  // a tighter tolerance gives more anchors, still within it
  const tight = importTraj(doc, { ...PEDRO, name: 'S Curve', mode: 'refit', toleranceIn: 0.01 });
  assert.ok(tight.kpath.waypoints.length > k.waypoints.length);
  assert.ok(tight.maxDeviationIn <= 0.01);
  normalizedSame(k);
  // re-fitting the sampled import later ("Make editable") lands close to the same curve
  const later = refitPath(importTraj(doc, { ...PEDRO, name: 'S Curve' }).kpath);
  assert.equal(later.kpath.source.sampled, false);
  const sm2 = samplePath(later.kpath);
  assert.ok(Math.max(...samplePoints(doc).map((p) => distToPath(sm2, p))) <= SAMPLED_TOLERANCE_IN + REFIT_TOLERANCE_IN + 0.01);
});

test('traj: a sampled path that needs too many waypoints raises its tolerance and says so', () => {
  const r = importTraj(read('S Curve.traj'), { ...PEDRO, name: 'S Curve', toleranceIn: 0.0001, maxWaypoints: 3 });
  assert.ok(r.kpath.waypoints.length <= 3);
  assert.ok(r.toleranceIn > 0.0001);
  assert.ok(r.maxDeviationIn <= r.toleranceIn);
  has(r.report.approximated, /^To keep each path to at most 3 waypoints, the tolerance was raised from 0\.0001 in to /, 'approximated');
  assert.equal(MAX_SAMPLED_WAYPOINTS, 100);
  const c = importTraj(read('S Curve.traj'), { ...PEDRO, name: 'S Curve', mode: 'refit', toleranceIn: 0.0001, maxWaypoints: 3 });
  assert.equal(c.kpath.waypoints.length, 3);
  has(c.report.approximated, /^The re-fit stopped at 3 waypoints per path/, 'approximated');
});

// ------------------------------------------------------------------------------------------------ events and splits

test('traj: splits become paths "<name>.<k>" and a sequential auto; events become markers in the right part', () => {
  const doc = read('Two Parts.traj');
  const r = importTraj(doc, { ...PEDRO, name: 'Two Parts' });
  const { TA, TB } = TWO_PARTS;
  assert.equal(r.kpaths.length, 2);
  assert.deepEqual(r.kpaths.map((p) => p.name), [choreoSplitName('Two Parts', 0), 'Two Parts.1']);
  assert.equal(r.kpath, r.kpaths[0]);
  assert.deepEqual(r.kauto, {
    version: 1,
    name: 'Two Parts',
    startingPose: null,
    resetPose: true,
    command: { type: 'sequential', children: [{ type: 'path', path: 'Two Parts.0' }, { type: 'path', path: 'Two Parts.1' }] },
  });
  const n = normalizeAuto(JSON.parse(JSON.stringify(r.kauto)), 'Two Parts');
  assert.ok(n.ok);
  assert.deepEqual(n.value, r.kauto);
  // the parts meet at the split sample
  const split = doc.trajectory.splits[1];
  const sp = doc.trajectory.samples[split];
  for (const w of [r.kpaths[0].waypoints.at(-1), r.kpaths[1].waypoints[0]]) {
    near(w.anchor.x, IN(sp.x), 1e-3, 'split x');
    near(w.anchor.y, IN(sp.y), 1e-3, 'split y');
  }
  // markers
  const [a, b] = r.kpaths;
  assert.deepEqual(a.eventMarkers.map((m) => m.name), ['Open intake']);
  assert.deepEqual(b.eventMarkers.map((m) => m.name), ['Score', 'Lights', 'Late']);
  assert.deepEqual(a.eventMarkers[0].command, { type: 'named', name: 'Open intake' });
  assert.deepEqual(b.eventMarkers[0].command, { type: 'sequential', children: [{ type: 'wait', seconds: 0.25 }, { type: 'named', name: 'Score' }] });
  assert.equal(b.eventMarkers[1].command, null, 'a null event runs the named command of the same name');
  assert.equal(b.eventMarkers[2].t, b.waypoints.length - 1, 'the late event was moved to the end');
  has(r.report.approximated, /^1 event fell outside the trajectory's time and was moved to its nearest end/, 'clamped');
  has(r.report.dropped, /^Event 5 "Nowhere": it is not tied to a waypoint time/, 'dropped');
  has(r.report.converted, /^4 events became event markers/, 'converted');
  has(r.report.converted, /^2 split parts became paths "Two Parts\.0" and "Two Parts\.1" and a sequential auto "Two Parts"/, 'converted');
  // each marker sits where the robot is at the event's time
  const at = (time) => {
    const s = doc.trajectory.samples;
    let k = 0;
    while (k < s.length - 2 && s[k + 1].t <= time) k++;
    const f = (time - s[k].t) / (s[k + 1].t - s[k].t);
    return { x: IN(s[k].x + f * (s[k + 1].x - s[k].x)), y: IN(s[k].y + f * (s[k + 1].y - s[k].y)) };
  };
  const check = (path, marker, time) => {
    const p = pointAtT(samplePath(path), marker.t);
    const q = at(time);
    assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 0.5, `${marker.name}: (${p.x}, ${p.y}) vs (${q.x}, ${q.y})`);
  };
  check(a, a.eventMarkers[0], 0.5);
  check(b, b.eventMarkers[0], TA + 0.4);
  check(b, b.eventMarkers[1], TA + TB - 0.3);
  r.kpaths.forEach(normalizedSame);
});

test('traj: odd splits and events are reported', () => {
  const doc = read('Two Parts.traj');
  doc.trajectory.splits = [0, 'x', 999, doc.trajectory.splits[1]];
  doc.events = [{ name: '', from: { target: 0, targetTimestamp: 0.2, offset: 0.1 }, event: { type: 'named', data: { name: 'Fallback' } }, color: 'red' }, 7, { name: 'Odd', from: { targetTimestamp: 0.3 }, event: { type: 'path', data: { pathName: 'p' } } }];
  const r = importTraj(doc, { ...PEDRO, name: 'Two Parts' });
  assert.equal(r.kpaths.length, 2);
  has(r.report.dropped, /^2 splits that do not name a sample of this trajectory/, 'splits');
  has(r.report.dropped, /^Event 2: not an event object/, 'event');
  has(r.report.dropped, /^Event 1: "color" has no Kinetic equivalent/, 'event key');
  has(r.report.dropped, /^Event 3 command: the command type "path" has no Kinetic equivalent/, 'path command');
  assert.equal(r.kpaths[0].eventMarkers[0].name, 'Fallback', 'a nameless named event takes the command name');
});

test('traj: a part that only turns in place is left out, and so are its events', () => {
  const doc = read('Two Parts.traj');
  const split = doc.trajectory.splits[1];
  const at = doc.trajectory.samples[split];
  for (const s of doc.trajectory.samples.slice(split)) {
    s.x = at.x;
    s.y = at.y;
    s.vx = 0;
    s.vy = 0;
  }
  const r = importTraj(doc, { ...PEDRO, name: 'Two Parts' });
  assert.deepEqual(r.kpaths.map((p) => p.name), ['Two Parts.0'], 'the part keeps its split name');
  assert.equal(r.kauto, undefined, 'one part left: no auto');
  assert.deepEqual(r.kpath.eventMarkers.map((m) => m.name), ['Open intake']);
  has(r.report.dropped, /^Part 2 only turns in place \(it travels less than 0\.5 in\); Kinetic paths have to travel\.$/, 'part');
  has(r.report.dropped, /^3 events in a part that only turns in place were left out\.$/, 'events');
  has(r.report.converted, /^1 event became an event marker \(placed at its time between the nearest samples\)\.$/, 'singular');
  hasNot(allLines(importTraj(read('Two Parts.traj'), { ...PEDRO, name: 'Two Parts' }).report), /left out\.$/, 'nothing lost when every part travels');
});

// ------------------------------------------------------------------------------------------------ differential

test('traj differential: non-holonomic paths, no rotation targets, reversed when driving backward', () => {
  const r = importTraj(read('Tank Arc.traj'), { ...PEDRO, name: 'Tank Arc', drivetrain: 'tank' });
  assert.equal(r.sampleType, 'Differential');
  has(r.report.converted, /^Trajectory file version 2\.$/, 'version 2');
  const k = r.kpath;
  assert.equal(k.holonomic, false);
  assert.deepEqual(k.rotationTargets, []);
  assert.equal(k.reversed, false);
  has(r.report.converted, /Differential samples: each path is marked non-holonomic/, 'converted');
  has(r.report.dropped, /wheel forces \(fl and fr\)/, 'forces');
  hasNot(allLines(r.report), /not confirmed/, 'no mecanum warning for tank');
  assert.ok(r.maxDeviationIn <= SAMPLED_TOLERANCE_IN);
  normalizedSame(k);
  const robot = { ...defaultRobot(), drivetrain: 'tank' };
  const { source, ...path } = k;
  const traj = generateTrajectory(path, project(robot));
  near(traj.states[0].rotationDeg, 0, 1, 'faces along the arc');
  assert.ok(source);

  const back = importTraj(tankArcTraj({ reverse: true }), { ...PEDRO, name: 'Tank Arc', drivetrain: 'tank' });
  assert.equal(back.kpath.reversed, true);
  has(back.report.converted, /^1 path drives backward \(reversed\)/, 'reversed');
  near(back.kpath.idealStartingState.rotationDeg, 180, 1e-3, 'faces backward');
  const t2 = generateTrajectory({ ...back.kpath, source: undefined }, project(robot));
  nearDeg(t2.states[0].rotationDeg, 180, 1, 'reversed rotation');
  // driving both ways in one part
  const mixed = tankArcTraj();
  mixed.trajectory.samples.slice(30).forEach((s) => {
    s.vl = -Math.abs(s.vl);
    s.vr = -Math.abs(s.vr);
  });
  has(importTraj(mixed, { ...PEDRO, name: 'Mixed' }).report.approximated, /drives both forward and backward/, 'mixed');
});

test('traj: the mecanum warning for a mecanum or X-drive project, and a swerve trajectory in a tank project', () => {
  const doc = read('S Curve.traj');
  for (const drivetrain of ['mecanum', 'xdrive']) {
    const r = importTraj(doc, { ...PEDRO, name: 'S Curve', drivetrain });
    assert.equal(r.mecanumWarning, true);
    assert.ok(r.report.approximated.includes(MECANUM_WARNING));
  }
  for (const drivetrain of ['swerve', 'tank', undefined]) assert.equal(importTraj(doc, { ...PEDRO, name: 'S Curve', drivetrain }).mecanumWarning, false);
  has(importTraj(doc, { ...PEDRO, name: 'S Curve', drivetrain: 'tank' }).report.approximated, /swerve samples and this project's drivetrain is tank/, 'tank');
  assert.ok(!/!/.test(MECANUM_WARNING));
});

// ------------------------------------------------------------------------------------------------ field and flips

test('traj: the field options (frame, origin corner, and source field size) map like the PathPlanner importer', () => {
  const doc = read('S Curve.traj');
  const opts = { frame: 'ftc', fieldSizeIn: S, originCorner: 'blueFar', name: 'S Curve' };
  const r = importTraj(doc, opts);
  const m = fieldMap(opts);
  const s0 = doc.trajectory.samples[0];
  const p = m.toFrame(s0.x, s0.y);
  near(r.kpath.waypoints[0].anchor.x, p.x, 2e-4, 'x');
  near(r.kpath.waypoints[0].anchor.y, p.y, 2e-4, 'y');
  nearDeg(r.kpath.idealStartingState.rotationDeg, m.rotToFrame(0), 1e-6, 'heading');
  hasNot(r.report.approximated, /differ in size/, 'same size');
  const big = importTraj(doc, { ...PEDRO, sourceFieldSizeIn: 144, name: 'S Curve' });
  has(big.report.approximated, /^The Choreo field \(144 by 144 in\) and this project's field \(141\.35 in\) differ in size; positions were aligned at the field centers\.$/, 'size');
  near(big.kpath.waypoints[0].anchor.x, IN(0.6) - (144 - S) / 2, 2e-4, 'centers aligned');
  // pedro to ftc is the same path in another frame
  const ped = importTraj(doc, { ...PEDRO, name: 'S Curve' }).kpath;
  const ftc = importTraj(doc, { frame: 'ftc', fieldSizeIn: S, name: 'S Curve' }).kpath;
  ped.waypoints.forEach((w, i) => {
    const q = fromPedro('ftc', S, w.anchor.x, w.anchor.y);
    near(ftc.waypoints[i].anchor.x, q.x, 2e-4, `ftc x ${i}`);
    near(ftc.waypoints[i].anchor.y, q.y, 2e-4, `ftc y ${i}`);
  });
  nearDeg(ftc.goalEndState.rotationDeg, rotationFromPedro('ftc', ped.goalEndState.rotationDeg), 1e-6, 'ftc heading');
});

/**
 * Choreo's documented flips, re-derived (not copied): rotational symmetry turns a trajectory half a turn about the field
 * center (x → L − x, y → W − y, heading + π, velocities negated); mirror symmetry reflects it across the field's
 * center line (x → L − x, heading → π − heading, the x parts and the turn rates negated).
 */
function flipTraj(doc, kind) {
  const L = S / IN_PER_M;
  const out = JSON.parse(JSON.stringify(doc));
  for (const s of out.trajectory.samples) {
    s.x = L - s.x;
    if (kind === 'rotate') {
      s.y = L - s.y;
      s.heading += Math.PI;
      for (const k of ['vx', 'vy', 'ax', 'ay']) s[k] = -s[k];
    } else {
      s.heading = Math.PI - s.heading;
      for (const k of ['vx', 'ax', 'omega', 'alpha']) s[k] = -s[k];
    }
  }
  return out;
}

test("Choreo's flipping rules match Kinetic's alliance flips (rotate180 and mirrorX) in both frames", () => {
  const doc = read('S Curve.traj');
  for (const [kind, allianceFlip] of [['rotate', 'rotate180'], ['mirror', 'mirrorX']]) {
    for (const frame of ['pedro', 'ftc']) {
      const opts = { frame, fieldSizeIn: S, name: 'S Curve' };
      const flipped = flipPath(importTraj(doc, opts).kpath, { ...defaultProject(), fieldSizeIn: S, allianceFlip });
      const direct = importTraj(flipTraj(doc, kind), opts).kpath;
      const where = `${kind} ${frame}`;
      assert.equal(flipped.waypoints.length, direct.waypoints.length, `${where}: waypoints`);
      flipped.waypoints.forEach((w, i) => {
        for (const key of ['anchor', 'prevControl', 'nextControl']) {
          if (w[key] === null) {
            assert.equal(direct.waypoints[i][key], null);
            continue;
          }
          near(w[key].x, direct.waypoints[i][key].x, 1e-3, `${where} ${key} ${i} x`);
          near(w[key].y, direct.waypoints[i][key].y, 1e-3, `${where} ${key} ${i} y`);
        }
      });
      assert.equal(flipped.rotationTargets.length, direct.rotationTargets.length, `${where}: rotation targets`);
      flipped.rotationTargets.forEach((rt, i) => {
        near(rt.t, direct.rotationTargets[i].t, 1e-3, `${where} target ${i} t`);
        nearDeg(rt.rotationDeg, direct.rotationTargets[i].rotationDeg, 1e-3, `${where} target ${i}`);
      });
      nearDeg(flipped.idealStartingState.rotationDeg, direct.idealStartingState.rotationDeg, 1e-3, `${where} start`);
      nearDeg(flipped.goalEndState.rotationDeg, direct.goalEndState.rotationDeg, 1e-3, `${where} goal`);
    }
  }
});

// ------------------------------------------------------------------------------------------------ errors

test('traj: files Kinetic cannot read are refused with one plain sentence', () => {
  const doc = read('S Curve.traj');
  const opts = { ...PEDRO, name: 'x' };
  const refuses = (j, re) => assert.throws(() => importTraj(j, opts), (e) => e instanceof InteropError && re.test(e.message) && /\.$/.test(e.message));
  refuses([], /not a JSON object/);
  refuses({ version: 1 }, /has no trajectory; generate it in Choreo/);
  refuses({ ...doc, trajectory: { ...doc.trajectory, samples: doc.trajectory.samples.slice(0, 1) } }, /fewer than 2 samples/);
  const back = JSON.parse(JSON.stringify(doc));
  back.trajectory.samples[5].t = 0;
  refuses(back, /sample times do not increase \(sample 6\)/);
  const bad = JSON.parse(JSON.stringify(doc));
  bad.trajectory.samples[3].x = 'left';
  refuses(bad, /^Sample 4 x is not a number\.$/);
  const still = JSON.parse(JSON.stringify(doc));
  for (const s of still.trajectory.samples) {
    s.x = 1;
    s.y = 1;
  }
  refuses(still, /only turns in place/);
  assert.throws(() => importChor({ version: 1 }), /The Choreo project config is not a JSON object\./);
});

test('traj: names are sanitized, a missing sample type is worked out, and unknown keys are listed', () => {
  const doc = read('Tank Arc.traj');
  delete doc.trajectory.sampleType;
  doc.trajectory.extra = 1;
  doc.trajectory.config = {};
  doc.color = 'blue';
  doc.trajectory.samples[0].jerk = 0;
  const r = importTraj(doc, { ...PEDRO, name: 'Arc/1', file: 'Arc 1.traj' });
  assert.equal(r.sampleType, 'Differential');
  assert.equal(r.kpath.name, 'Arc 1');
  assert.equal(r.kpath.source.file, 'Arc 1.traj');
  has(r.report.approximated, /^The path "Arc\/1" was renamed "Arc 1"/, 'renamed');
  has(r.report.approximated, /does not name its sample type; its samples read as differential samples/, 'type');
  has(r.report.dropped, /^trajectory "extra" has no Kinetic equivalent/, 'trajectory key');
  has(r.report.dropped, /copy of the robot config/, 'config');
  has(r.report.dropped, /^"color" has no Kinetic equivalent/, 'top key');
  has(r.report.dropped, /^Sample key "jerk" has no Kinetic equivalent/, 'sample key');
});

// ------------------------------------------------------------------------------------------------ the dialog

const planOf = (sources, choice = {}, ctx = {}) => {
  const base = ctx.project ?? defaultProject();
  return planPathPlannerImport(sources, { sourceFieldSizeIn: base.fieldSizeIn, originCorner: 'redAudience', ...choice }, { project: base, taken: ctx.taken ?? (() => false) });
};
const src = (fileName, kind, json = read(fileName)) => ({ fileName, kind, json });
const walkPaths = (c, out = []) => (c.type === 'path' ? out.push(c.path) : c.children?.forEach((k) => walkPaths(k, out)), out);

test('dialog: Choreo files are offered, ask the field questions for trajectories, and name the tool', () => {
  assert.match(IMPORT_ACCEPT, /\.chor\b/);
  assert.match(IMPORT_ACCEPT, /\.traj\b/);
  assert.equal(needsFieldOptions(['choreo-traj']), true);
  assert.equal(needsFieldOptions(['choreo-project']), false);
  assert.equal(importToolsLabel(['pp-path', 'pp-settings']), 'PathPlanner');
  assert.equal(importToolsLabel(['choreo-traj', 'choreo-project']), 'Choreo');
  assert.equal(importToolsLabel(['choreo-traj', 'pp-auto']), 'PathPlanner and Choreo');
});

test('dialog: a .chor and a .traj plan the robot settings and a read-only sampled path by default, with the deviation', () => {
  const robot = { ...defaultRobot(), drivetrain: 'swerve' };
  const base = { ...defaultProject(), robot };
  const plan = planOf([src('S Curve.traj', 'choreo-traj'), src('Swerve Project.chor', 'choreo-project')], {}, { project: base });
  assert.deepEqual(plan.files.map((f) => f.error), [null, null]);
  assert.equal(plan.summary, '1 path and the robot settings');
  assert.equal(plan.files[1].target, 'Robot settings in Project settings');
  assert.equal(plan.project.robot.provenance.massLb, 'typed');
  const [k] = plan.paths;
  assert.equal(k.name, 'S Curve');
  assert.equal(plan.files[0].target, 'Path “S Curve”');
  assert.deepEqual(k.source, { tool: 'choreo', file: 'S Curve.traj', sampled: true });
  assert.ok(isSampledPath(k) && k.waypoints.every((w) => w.locked === true));
  const c = plan.files[0].choreo;
  assert.equal(c.mode, 'sampled');
  assert.ok(c.maxDeviationIn > 0 && c.maxDeviationIn <= c.toleranceIn && c.toleranceIn <= SAMPLED_TOLERANCE_IN + 1e-9);
  assert.equal(plan.choreoMaxDeviationIn, c.maxDeviationIn);
  assert.deepEqual(plan.notes, [], 'a swerve project gets no mecanum warning');

  // re-fit by choice: editable anchors within the re-fit tolerance, fewer of them
  const refit = planOf([src('S Curve.traj', 'choreo-traj')], { choreoMode: 'refit' }, { project: base });
  const e = refit.paths[0];
  assert.deepEqual(e.source, { tool: 'choreo', file: 'S Curve.traj', sampled: false });
  assert.ok(!isSampledPath(e) && e.waypoints.every((w) => w.locked === undefined));
  assert.ok(e.waypoints.length < k.waypoints.length);
  assert.equal(refit.files[0].choreo.mode, 'refit');
  assert.ok(refit.choreoMaxDeviationIn <= REFIT_TOLERANCE_IN);
  has(refit.files[0].report.approximated, /^The re-fitted path stays within/, 'deviation line');

  // no trajectory: no deviation
  assert.equal(planOf([src('Swerve Project.chor', 'choreo-project')]).choreoMaxDeviationIn, null);
});

test('dialog: a split trajectory plans one path per part and a sequential auto; taken names are renamed and the auto follows', () => {
  const taken = (kind, name) => (kind === 'path' && name === 'Two Parts.0') || (kind === 'auto' && name === 'Two Parts');
  const plan = planOf([src('Two Parts.traj', 'choreo-traj')], {}, { taken });
  assert.deepEqual(plan.paths.map((p) => p.name), ['Two Parts.0 2', 'Two Parts.1']);
  assert.equal(plan.autos.length, 1);
  assert.equal(plan.autos[0].name, 'Two Parts 2');
  assert.deepEqual(walkPaths(plan.autos[0].command), ['Two Parts.0 2', 'Two Parts.1']);
  assert.equal(plan.files[0].target, '2 paths and auto “Two Parts 2”');
  assert.ok(plan.files[0].notes.some((n) => /already has a path named “Two Parts\.0”/.test(n.text)));
  assert.ok(plan.files[0].notes.some((n) => /already has an auto named “Two Parts”/.test(n.text)));
  assert.equal(plan.summary, '2 paths and 1 auto');
  const n = normalizeAuto(JSON.parse(JSON.stringify(plan.autos[0])), plan.autos[0].name);
  assert.ok(n.ok);
  assert.deepEqual(n.value, plan.autos[0]);
});

test('dialog: a split trajectory with a 64-character name keeps valid part names, and a choreoAuto still finds its parts', () => {
  const long = 'L'.repeat(64);
  assert.equal(choreoSplitName(long, 0), `${'L'.repeat(62)}.0`);
  assert.equal(choreoSplitName(`${'L'.repeat(60)} . x`, 12), `${'L'.repeat(60)}.12`, 'a cut ending in a space or dot is trimmed');
  const ppAuto = { version: '2025.0', command: { type: 'sequential', data: { commands: [{ type: 'path', data: { pathName: `${long}.1` } }] } }, choreoAuto: true };
  const plan = planOf([{ fileName: 'Run.auto', kind: 'pp-auto', json: ppAuto }, src(`${long}.traj`, 'choreo-traj', read('Two Parts.traj'))]);
  assert.equal(plan.paths.length, 2);
  for (const p of plan.paths) assert.ok(isValidName(p.name), p.name);
  const run = plan.autos.find((a) => a.name === 'Run');
  assert.deepEqual(walkPaths(run.command), [plan.paths[1].name]);
  assert.deepEqual(plan.files[0].notes, []);
});

test('dialog: a PathPlanner choreoAuto is refused without its .traj files and follows them when they come along', () => {
  const ppAuto = {
    version: '2025.0',
    command: {
      type: 'sequential',
      data: {
        commands: [
          { type: 'path', data: { pathName: 'Two Parts' } },
          { type: 'named', data: { name: 'score' } },
          { type: 'path', data: { pathName: 'Two Parts.1' } },
          { type: 'path', data: { pathName: 'S Curve' } },
          { type: 'path', data: { pathName: 'Swoop' } },
        ],
      },
    },
    resetOdom: true,
    choreoAuto: true,
  };
  const alone = planOf([{ fileName: 'Choreo Run.auto', kind: 'pp-auto', json: ppAuto }]);
  assert.match(alone.files[0].error, /^This auto runs Choreo trajectories \(choreoAuto\)\. Import it together with the Choreo \.traj files it uses\.$/);
  assert.equal(alone.summary, '');
  // a .traj that cannot be read does not count
  const broken = planOf([{ fileName: 'Choreo Run.auto', kind: 'pp-auto', json: ppAuto }, { fileName: 'Bad.traj', kind: 'choreo-traj', json: { version: 7 } }]);
  assert.match(broken.files[0].error, /Import it together with the Choreo \.traj files/);
  assert.match(broken.files[1].error, /version 7 is not one Kinetic reads/);

  const taken = (kind, name) => kind === 'path' && name === 'S Curve';
  const plan = planOf(
    [{ fileName: 'Choreo Run.auto', kind: 'pp-auto', json: ppAuto }, src('Two Parts.traj', 'choreo-traj'), src('S Curve.traj', 'choreo-traj')],
    {},
    { taken },
  );
  const run = plan.autos.find((a) => a.name === 'Choreo Run');
  assert.ok(run, 'the Choreo auto is imported');
  // a whole split trajectory becomes its parts in order; a part and a renamed trajectory follow the imported names
  assert.deepEqual(run.command.children[0], { type: 'sequential', children: [{ type: 'path', path: 'Two Parts.0' }, { type: 'path', path: 'Two Parts.1' }] });
  assert.deepEqual(walkPaths(run.command), ['Two Parts.0', 'Two Parts.1', 'Two Parts.1', 'S Curve 2', 'Swoop']);
  const notes = plan.files[0].notes;
  assert.ok(notes.some((n) => n.level === 'warn' && /“Swoop”/.test(n.text) && !/Two Parts|S Curve/.test(n.text)), 'only the missing trajectory is named');
  assert.deepEqual(plan.autos.map((a) => a.name).sort(), ['Choreo Run', 'Two Parts']);
  const n = normalizeAuto(JSON.parse(JSON.stringify(run)), run.name);
  assert.ok(n.ok);
  assert.deepEqual(n.value, run);
});

test('dialog: on a mecanum project the Choreo warning shows once for the whole import, not in every report', () => {
  const plan = planOf([src('S Curve.traj', 'choreo-traj'), src('Two Parts.traj', 'choreo-traj'), src('Swerve Project.chor', 'choreo-project')]);
  assert.equal(defaultRobot().drivetrain, 'mecanum');
  assert.deepEqual(plan.notes, [{ level: 'warn', text: MECANUM_WARNING }]);
  for (const f of plan.files) assert.ok(!f.report.approximated.includes(MECANUM_WARNING), f.fileName);
  // a tank .chor first makes the project tank: no warning for its trajectories
  const tank = planOf([src('Tank Arc.traj', 'choreo-traj'), src('Tank Project.chor', 'choreo-project')]);
  assert.deepEqual(tank.notes, []);
  assert.equal(tank.project.robot.drivetrain, 'tank');
  // settings.json and a .chor in one import: the .chor is read second and says so
  const both = planOf([src('Swerve Project.chor', 'choreo-project'), { fileName: 'settings.json', kind: 'pp-settings', json: JSON.parse(readFileSync(join(FIX, '..', 'pathplanner', 'settings.json'), 'utf8')) }]);
  assert.ok(both.files[0].notes.some((n) => /also sets the robot settings/.test(n.text)));
  assert.deepEqual(both.files[1].notes, []);
});

test('a sampled path keeps `source` through save and load; a path without it serializes as before', () => {
  const { kpath } = importTraj(read('S Curve.traj'), { ...PEDRO, name: 'S Curve' });
  const text = serializePath(kpath);
  const back = parsePathText(text, 'S Curve');
  assert.ok(back.ok, back.ok ? '' : back.error);
  assert.deepEqual(back.value.source, { tool: 'choreo', file: 'S Curve.traj', sampled: true });
  assert.ok(isSampledPath(back.value));
  assert.equal(serializePath(back.value), text);
  const keys = Object.keys(JSON.parse(text));
  assert.equal(keys[keys.length - 1], 'source', 'written last, after the keys every path has');
  // without source: no key, and a broken one is dropped
  const { source, ...plain } = kpath;
  assert.ok(!('source' in JSON.parse(serializePath(plain))));
  assert.equal(pathSource(plain), null);
  for (const bad of ['choreo', { file: 'x.traj', sampled: true }, { tool: '', file: 'x', sampled: true }, { tool: 'choreo', sampled: true }]) {
    const r = normalizePath({ ...JSON.parse(text), source: bad }, 'S Curve');
    assert.ok(r.ok);
    assert.equal('source' in r.value, false, JSON.stringify(bad));
  }
  // sampled must be true to be read-only
  const r = normalizePath({ ...JSON.parse(text), source: { tool: 'choreo', file: 'x.traj', sampled: 'yes' } }, 'S Curve');
  assert.deepEqual(r.value.source, { tool: 'choreo', file: 'x.traj', sampled: false });
  assert.ok(source);
});
