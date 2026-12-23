// PathPlanner export converters (INTEROP-SPEC §6.7 and Q6, item 11 S6): exportSettings, exportPath, and exportNavgrid
// (keep-outs inflated by the robot radius); driveMotorType is always one of PathPlanner's 8 names, picked by free speed
// and stall torque from app/shared/motorCatalog.json and reported "approximated"; an export loads back through the S2
// importer within the stated tolerance.  Kinetic's own synthetic inputs only.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultConstraints, defaultProject, defaultRobot, motorWheelSpeedIn, newPath } from '../../../src/autobuilder/model.ts';
import { wrapDeg } from '../../../src/autobuilder/math/trajectory.ts';
import { parseMotorCatalog } from '../../../shared/motorCatalog.ts';
import {
  IN_PER_M, PATHPLANNER_MOTORS, PATHPLANNER_MOTOR_NAMES, fieldMap, importNavgrid, importPath, importSettings,
} from '../../../src/autobuilder/interop/pathplanner.ts';
import {
  closestCatalogMotor, exportNavgrid, exportPath, exportSettings, freeWheelSpeedIn, pickPathPlannerMotor, robotRadiusIn,
} from '../../../src/autobuilder/interop/pathplannerExport.ts';
import { exportPathFileName, planPathPlannerExport } from '../../../src/autobuilder/interop/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..', '..');
const FIX = join(APP, 'tests', 'fixtures', 'interop', 'pathplanner');
const MOTORS = parseMotorCatalog(JSON.parse(readFileSync(join(APP, 'shared', 'motorCatalog.json'), 'utf8'))).motors;
const read = (f) => JSON.parse(readFileSync(join(FIX, f), 'utf8'));
const S = 141.348;
/** Round-trip tolerances: positions and speeds (inches, in/s), headings (degrees), relative for physics values. */
const TOL_IN = 1e-3;
const TOL_DEG = 1e-4;
const TOL_REL = 1e-5;
const near = (a, b, tol, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const nearRel = (a, b, what = '') => assert.ok(Math.abs(a - b) <= TOL_REL * Math.max(1, Math.abs(b)), `${what}: ${a} vs ${b}`);
const nearDeg = (a, b, what = '') => assert.ok(Math.abs(wrapDeg(a - b)) <= TOL_DEG, `${what}: ${a} vs ${b} (deg)`);
const has = (lines, re, what) => assert.ok(lines.some((l) => re.test(l)), `${what}: no line matches ${re}\n${lines.join('\n')}`);
/** Through JSON text, as the files are written. */
const viaText = (v) => JSON.parse(JSON.stringify(v, null, 2));

// ------------------------------------------------------------------------------------------------ motor names

test("PathPlanner's 8 motor names (PathPlannerLib v2026.1.2 RobotConfig.fromGUISettings)", () => {
  assert.deepEqual([...PATHPLANNER_MOTOR_NAMES], ['krakenX60', 'krakenX60FOC', 'falcon500', 'falcon500FOC', 'vortex', 'NEO', 'CIM', 'miniCIM']);
  assert.equal(new Set(PATHPLANNER_MOTOR_NAMES).size, 8);
  for (const m of PATHPLANNER_MOTORS) assert.ok(m.freeRpm > 0 && m.stallTorqueNm > 0 && m.stallCurrentA > 0, m.name);
});

test('driveMotorType is always one of the 8 names, for every catalog motor, no motor, and no catalog', () => {
  assert.ok(MOTORS.length >= 10, 'the catalog loads');
  const robots = [
    ...MOTORS.map((m) => ({ ...defaultRobot(), motor: { rpm: m.freeRpm, gearRatio: 1 } })),
    ...MOTORS.map((m) => ({ ...defaultRobot(), motor: { rpm: m.freeRpm, gearRatio: 2.5 } })),
    { ...defaultRobot(), motor: null },
    { ...defaultRobot(), motor: { rpm: 99999, gearRatio: 1 } },
    { ...defaultRobot(), drivetrain: 'tank' },
  ];
  for (const r of robots) {
    for (const motors of [MOTORS, []]) {
      const { json, report, motor } = exportSettings(r, { motors });
      assert.ok(PATHPLANNER_MOTOR_NAMES.includes(json.driveMotorType), `${json.driveMotorType} for ${JSON.stringify(r.motor)}`);
      assert.equal(json.driveMotorType, motor.driveMotorType);
      has(report.approximated, new RegExp(`driveMotorType "${json.driveMotorType}"`), 'reported approximated');
      assert.ok(json.driveGearing > 0 && Number.isFinite(json.driveGearing));
      assert.ok(json.driveCurrentLimit >= 1 && json.driveCurrentLimit <= 483, `current ${json.driveCurrentLimit}`);
    }
  }
});

test('the motor choice: catalog match by free speed, then the closest PathPlanner motor in free speed and stall torque', () => {
  const robot = { ...defaultRobot(), motor: { rpm: 312, gearRatio: 1 }, wheelDiameterIn: 4.094 };
  const cat = closestCatalogMotor(312, MOTORS);
  assert.equal(cat.id, 'gobilda-5203-312');
  const choice = pickPathPlannerMotor(robot, MOTORS);
  // brute force over the 8 with the catalog's bare motor
  const bareRpm = cat.freeRpm * cat.gearRatio;
  const bareT = cat.stallTorqueNm / cat.gearRatio;
  const d = (p) => Math.log(p.freeRpm / bareRpm) ** 2 + Math.log(p.stallTorqueNm / bareT) ** 2;
  const best = [...PATHPLANNER_MOTORS].sort((a, b) => d(a) - d(b))[0];
  assert.equal(choice.driveMotorType, best.name);
  // the free wheel speed matches Kinetic's
  near(best.freeRpm / choice.driveGearing, 312, 1e-3, 'wheel rpm');
  // the current limit makes the wheel stall torque match the FTC motor's
  const kT = best.stallTorqueNm / best.stallCurrentA;
  near(kT * choice.driveCurrentLimit * choice.driveGearing, cat.stallTorqueNm, 0.01 * cat.stallTorqueNm, 'wheel stall torque (current rounded to 0.1 A)');
  assert.equal(choice.catalogMotor.id, 'gobilda-5203-312');
  // with no catalog the pick is the weakest PathPlanner motor, the same one the catalog path makes for an FTC motor
  const weakest = [...PATHPLANNER_MOTORS].sort((a, b) => a.stallTorqueNm - b.stallTorqueNm)[0];
  const bare = pickPathPlannerMotor(robot, []);
  assert.equal(bare.driveMotorType, weakest.name);
  assert.equal(bare.driveCurrentLimit, null);
  near(weakest.freeRpm / bare.driveGearing, 312, 1e-3, 'wheel rpm without a catalog');
});

// ------------------------------------------------------------------------------------------------ settings.json

test('settings: export then import round-trips the robot block, defaults, and batteryScale', () => {
  const robot = {
    ...defaultRobot(),
    widthIn: 17.5,
    lengthIn: 16.25,
    trackWidthIn: 14.2,
    wheelbaseIn: 12.6,
    wheelDiameterIn: 4.094,
    motor: { rpm: 435, gearRatio: 1.2 },
    maxWheelSpeedIn: 70,
    massLb: 31.5,
    moiLbIn2: 1650,
    trackingOffset: { xIn: 1.5, yIn: -0.75 },
  };
  const constraints = { ...defaultConstraints(), maxVelIn: 55, maxAccIn: 70, maxAngVelDeg: 300, maxAngAccDeg: 600 };
  const ex = exportSettings(robot, { motors: MOTORS, defaultConstraints: constraints, holonomic: true, batteryScale: 0.9 });
  const back = importSettings(viaText(ex.json), { base: defaultRobot() });
  const r = back.robot;
  for (const k of ['widthIn', 'lengthIn', 'trackWidthIn', 'wheelbaseIn', 'wheelDiameterIn', 'maxWheelSpeedIn']) near(r[k], robot[k], TOL_IN, k);
  nearRel(r.massLb, robot.massLb, 'massLb');
  nearRel(r.moiLbIn2, robot.moiLbIn2, 'moiLbIn2');
  near(r.trackingOffset.xIn, 1.5, TOL_IN, 'trackingOffset.xIn');
  near(r.trackingOffset.yIn, -0.75, TOL_IN, 'trackingOffset.yIn');
  assert.equal(r.bumperIn, 0);
  assert.equal(r.drivetrain, 'mecanum');
  // the motor comes back as the PathPlanner motor with its gearing: same free wheel speed
  near(freeWheelSpeedIn(r), freeWheelSpeedIn(robot), TOL_IN, 'free wheel speed');
  near(motorWheelSpeedIn(r.motor.rpm, r.motor.gearRatio, r.wheelDiameterIn), motorWheelSpeedIn(435, 1.2, 4.094), TOL_IN, 'motorWheelSpeedIn');
  for (const k of ['maxVelIn', 'maxAccIn', 'maxAngVelDeg', 'maxAngAccDeg']) near(back.constraints[k], constraints[k], TOL_IN, k);
  near(back.batteryScale, 0.9, 1e-9, 'batteryScale');
  assert.equal(back.holonomic, true);
  // a tank robot keeps its drivetrain and track width
  const tank = { ...robot, drivetrain: 'tank' };
  const tb = importSettings(viaText(exportSettings(tank, { motors: MOTORS }).json)).robot;
  assert.equal(tb.drivetrain, 'tank');
  near(tb.trackWidthIn, 14.2, TOL_IN, 'tank track width');
});

test('settings: bumpers, a missing MOI, friction, and Kinetic-only values are reported', () => {
  const robot = { ...defaultRobot(), bumperIn: 0.5, moiLbIn2: null, mechanisms: [{ name: 'Arm', xIn: 0, yIn: 0, headingDeg: 0 }], strafeMultiplier: 1.1 };
  const { json, report } = exportSettings(robot, { motors: MOTORS, defaultConstraints: { ...defaultConstraints(), maxDecIn: 30 } });
  near(json.robotWidth * IN_PER_M, 19, TOL_IN, 'bumpers folded in');
  has(report.approximated, /0\.5 in bumpers are folded into robotWidth/, 'bumpers');
  has(report.approximated, /robotMOI .* is an estimate/, 'MOI');
  assert.ok(json.robotMOI > 0);
  has(report.approximated, /wheelCOF 1\.2 is PathPlanner's default/, 'COF');
  has(report.dropped, /maxDecIn/, 'maxDecIn');
  has(report.dropped, /1 mechanism/, 'mechanisms');
  has(report.dropped, /strafeMultiplier/, 'strafe');
  // module offsets: a centered rectangle, x forward and y left
  near(json.flModuleX, robot.wheelbaseIn / 2 / IN_PER_M, 1e-6, 'fl x');
  near(json.frModuleY, -robot.trackWidthIn / 2 / IN_PER_M, 1e-6, 'fr y');
  near(json.blModuleX, -robot.wheelbaseIn / 2 / IN_PER_M, 1e-6, 'bl x');
  assert.equal(json.defaultNominalVoltage, 12);
  assert.deepEqual(Object.keys(viaText(json)), Object.keys(json), 'plain JSON');
});

// ------------------------------------------------------------------------------------------------ .path

function samplePath(frame) {
  const raw = read('paths/Sample Curve.path');
  return importPath(raw, { frame, fieldSizeIn: S, sourceFieldSizeIn: S, name: 'Sample Curve' }).kpath;
}

function assertPathsNear(a, b) {
  assert.equal(a.waypoints.length, b.waypoints.length);
  a.waypoints.forEach((w, i) => {
    const v = b.waypoints[i];
    for (const k of ['anchor', 'prevControl', 'nextControl']) {
      if (w[k] === null) assert.equal(v[k], null, `${i} ${k}`);
      else {
        near(v[k].x, w[k].x, TOL_IN, `wp ${i} ${k}.x`);
        near(v[k].y, w[k].y, TOL_IN, `wp ${i} ${k}.y`);
      }
    }
    assert.equal(v.linkedName, w.linkedName);
    assert.equal(v.locked, w.locked);
  });
  assert.equal(a.rotationTargets.length, b.rotationTargets.length);
  a.rotationTargets.forEach((r, i) => {
    assert.equal(b.rotationTargets[i].t, r.t);
    nearDeg(b.rotationTargets[i].rotationDeg, r.rotationDeg, `rotation target ${i}`);
  });
  for (const k of ['maxVelIn', 'maxAccIn', 'maxAngVelDeg', 'maxAngAccDeg']) near(b.globalConstraints[k], a.globalConstraints[k], TOL_IN, k);
  assert.equal(b.globalConstraints.unlimited, a.globalConstraints.unlimited);
  assert.deepEqual(b.constraintZones.map((z) => [z.name, z.minT, z.maxT]), a.constraintZones.map((z) => [z.name, z.minT, z.maxT]));
  a.pointTowardsZones.forEach((z, i) => {
    const y = b.pointTowardsZones[i];
    near(y.x, z.x, TOL_IN, 'ptz x');
    near(y.y, z.y, TOL_IN, 'ptz y');
    assert.deepEqual([y.name, y.minT, y.maxT, y.offsetDeg], [z.name, z.minT, z.maxT, z.offsetDeg]);
  });
  assert.deepEqual(b.eventMarkers, a.eventMarkers);
  for (const k of ['idealStartingState', 'goalEndState']) {
    near(b[k].velocityIn, a[k].velocityIn, TOL_IN, `${k} velocity`);
    nearDeg(b[k].rotationDeg, a[k].rotationDeg, `${k} rotation`);
  }
  assert.equal(b.reversed, a.reversed);
  assert.equal(b.folder, a.folder);
  assert.equal(b.useDefaultConstraints, a.useDefaultConstraints);
}

test('path: export then import round-trips within tolerance, for every origin corner, frame, and field size', () => {
  for (const frame of ['pedro', 'ftc']) {
    const kpath = samplePath(frame);
    for (const originCorner of ['redAudience', 'blueAudience', 'blueFar', 'redFar']) {
      for (const sourceFieldSizeIn of [S, 144]) {
        const opts = { fieldSizeIn: S, sourceFieldSizeIn, originCorner, batteryScale: 11 / 12 };
        const ex = exportPath(kpath, opts);
        assert.equal(ex.fileName, 'Sample Curve.path');
        assert.equal(ex.json.version, '2025.0');
        const back = importPath(viaText(ex.json), { ...opts, frame, name: 'Sample Curve' });
        assertPathsNear(kpath, back.kpath);
        near(back.batteryScale, 11 / 12, 1e-6, 'batteryScale through nominalVoltage');
      }
    }
  }
});

test('path: PathPlanner keys and values for the identity mapping', () => {
  const kpath = samplePath('pedro');
  const { json, report } = exportPath(kpath, { fieldSizeIn: S });
  assert.deepEqual(Object.keys(json), [
    'version', 'waypoints', 'rotationTargets', 'constraintZones', 'pointTowardsZones', 'eventMarkers', 'globalConstraints', 'goalEndState',
    'reversed', 'folder', 'idealStartingState', 'useDefaultConstraints',
  ]);
  near(json.waypoints[0].anchor.x, 0.5, 1e-5, 'meters');
  assert.equal(json.waypoints[0].prevControl, null);
  assert.equal(json.waypoints[2].nextControl, null);
  assert.equal(json.waypoints[1].isLocked, true);
  assert.equal(json.waypoints[0].linkedName, 'Start spot');
  assert.equal(json.waypoints[1].linkedName, null);
  assert.deepEqual(json.rotationTargets, [{ waypointRelativePos: 0.75, rotationDegrees: 45 }]);
  assert.deepEqual(json.eventMarkers[0].command, {
    type: 'parallel',
    data: { commands: [{ type: 'named', data: { name: 'Intake' } }, { type: 'wait', data: { waitTime: 0.25 } }] },
  });
  assert.equal(json.eventMarkers[0].endWaypointRelativePos, 0.9);
  assert.equal(json.eventMarkers[1].command, null);
  assert.equal(json.globalConstraints.nominalVoltage, 12);
  assert.equal(json.folder, 'Close side');
  assert.deepEqual(report.dropped, []);
});

test('path: inner null controls become the anchor; Kinetic-only fields are dropped with a line', () => {
  const p = newPath('Corner', defaultProject());
  p.waypoints = [
    { anchor: { x: 20, y: 20 }, prevControl: null, nextControl: null },
    { anchor: { x: 60, y: 20 }, prevControl: null, nextControl: null },
    { anchor: { x: 60, y: 60 }, prevControl: null, nextControl: null },
  ];
  p.globalConstraints = { ...p.globalConstraints, maxDecIn: 20, maxCentripetalIn: 30 };
  p.pointTowardsZones = [{ name: 'Aim', minT: 0, maxT: 1, x: 70, y: 70, offsetDeg: 0, mechanism: 'Shooter' }];
  p.holonomic = true;
  const { json, report } = exportPath(p, { fieldSizeIn: S });
  near(json.waypoints[1].prevControl.x * IN_PER_M, 60, 1e-4, 'prev at anchor');
  near(json.waypoints[1].nextControl.y * IN_PER_M, 20, 1e-4, 'next at anchor');
  assert.equal(json.waypoints[0].nextControl.x, json.waypoints[0].anchor.x);
  has(report.dropped, /maxDecIn/, 'maxDecIn');
  has(report.dropped, /maxCentripetalIn/, 'maxCentripetalIn');
  has(report.dropped, /aimed a mechanism/, 'mechanism');
  has(report.dropped, /holonomic/, 'holonomic');
});

// ------------------------------------------------------------------------------------------------ navgrid.json

const small = { ...defaultRobot(), widthIn: 4, lengthIn: 4, bumperIn: 0, trackingOffset: { xIn: 0, yIn: 0 } };
const rectKeepOut = (patch = {}) => ({
  id: 'k1', name: 'Box', shape: { type: 'rect', cx: 70, cy: 70, w: 20, h: 12, rotationDeg: 0 }, marginIn: 0, alliance: 'both', autoOnly: false, enabled: true, ...patch,
});

test('navgrid: a cell is blocked when its center is within the robot radius plus the margin', () => {
  const ko = rectKeepOut({ marginIn: 1 });
  const opts = { frame: 'pedro', fieldSizeIn: S, nodeSizeM: 0.05 };
  const { json, report, inflateIn } = exportNavgrid([ko], small, opts);
  near(inflateIn, Math.hypot(2, 2), 1e-12, 'robot radius');
  near(robotRadiusIn({ ...small, bumperIn: 1, trackingOffset: { xIn: 1, yIn: 0 } }), Math.hypot(4, 3), 1e-12, 'radius with bumpers and offset');
  assert.equal(json.nodeSizeMeters, 0.05);
  near(json.field_size.x, S / IN_PER_M, 1e-6, 'field size');
  assert.equal(json.grid.length, Math.ceil(S / IN_PER_M / 0.05 - 1e-9));
  const R = inflateIn + 1;
  const m = fieldMap(opts);
  json.grid.forEach((row, j) =>
    row.forEach((b, i) => {
      const p = m.toFrame((i + 0.5) * 0.05, (j + 0.5) * 0.05);
      const dx = Math.max(0, Math.abs(p.x - 70) - 10);
      const dy = Math.max(0, Math.abs(p.y - 70) - 6);
      assert.equal(b, Math.hypot(dx, dy) < R, `cell ${i},${j}`);
    }),
  );
  has(report.approximated, /grew by the robot's radius \(2\.8 in\)/, 'inflation');
});

test('navgrid: export then import covers every keep-out, within the inflation plus one cell', () => {
  for (const frame of ['pedro', 'ftc']) {
    for (const originCorner of ['redAudience', 'blueFar']) {
      const kos = [rectKeepOut(), { ...rectKeepOut(), id: 'c', shape: { type: 'circle', cx: 30, cy: 100, r: 8 } }];
      if (frame === 'ftc') for (const k of kos) k.shape = { ...k.shape, cx: k.shape.cx - S / 2, cy: k.shape.cy - S / 2 };
      const opts = { frame, fieldSizeIn: S, originCorner, nodeSizeM: 0.05 };
      const ex = exportNavgrid(kos, small, opts);
      const { keepOuts } = importNavgrid(viaText(ex.json), opts);
      const cell = 0.05 * IN_PER_M;
      const inAny = (x, y) => keepOuts.some((k) => Math.abs(x - k.shape.cx) <= k.shape.w / 2 + 1e-6 && Math.abs(y - k.shape.cy) <= k.shape.h / 2 + 1e-6);
      // coverage: points of the original rectangle are inside the imported areas
      const r = kos[0].shape;
      for (let a = -1; a <= 1; a += 0.25) for (let b = -1; b <= 1; b += 0.25) assert.ok(inAny(r.cx + (a * r.w) / 2, r.cy + (b * r.h) / 2), `${frame}/${originCorner} covers ${a},${b}`);
      // bound: every imported area lies within the inflated shapes plus one cell diagonal
      const reach = ex.inflateIn + cell * Math.SQRT2;
      for (const k of keepOuts) {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const x = k.shape.cx + (sx * k.shape.w) / 2;
          const y = k.shape.cy + (sy * k.shape.h) / 2;
          const dRect = Math.hypot(Math.max(0, Math.abs(x - r.cx) - r.w / 2), Math.max(0, Math.abs(y - r.cy) - r.h / 2));
          const c = kos[1].shape;
          const dCirc = Math.max(0, Math.hypot(x - c.cx, y - c.cy) - c.r);
          assert.ok(Math.min(dRect, dCirc) <= reach + 1e-6, `${frame}/${originCorner} area ${k.id} corner is ${Math.min(dRect, dCirc)} in out`);
        }
      }
    }
  }
});

test('navgrid: turned-off, one-alliance, and autonomous-only areas are reported', () => {
  const kos = [rectKeepOut({ enabled: false }), rectKeepOut({ id: 'r', alliance: 'red' }), rectKeepOut({ id: 'a', autoOnly: true })];
  const { report } = exportNavgrid(kos, small, { frame: 'pedro', fieldSizeIn: S });
  has(report.dropped, /1 turned-off no-go area/, 'disabled');
  has(report.approximated, /1 one-alliance no-go area is blocked for both alliances/, 'alliance');
  has(report.approximated, /1 autonomous-only no-go area is blocked at all times/, 'auto only');
  const none = exportNavgrid([], small, { frame: 'pedro', fieldSizeIn: S });
  assert.ok(none.json.grid.every((row) => row.every((b) => b === false)));
  assert.equal(none.json.nodeSizeMeters, 0.1, 'default cell size');
});

// ------------------------------------------------------------------------------------------------ export plan (S7)

const ALL = { sourceFieldSizeIn: S, originCorner: 'redAudience', settings: true, paths: true, navgrid: true };
const sampledPath = (name, project) => ({ ...newPath(name, project), source: { tool: 'choreo', file: `${name}.traj`, sampled: true } });

test('export plan: settings.json, one .path per path by name, and navgrid.json, each loading back through import', () => {
  const project = { ...defaultProject(), keepOut: [rectKeepOut()] };
  const b = { ...newPath('B side', project), folder: 'Left' };
  const a = newPath('A start', project);
  const plan = planPathPlannerExport(project, [b, a], ALL, MOTORS);
  assert.deepEqual(plan.files.map((f) => f.fileName), ['settings.json', 'paths/A start.path', 'paths/B side.path', 'navgrid.json']);
  assert.equal(exportPathFileName('A start'), 'paths/A start.path');
  assert.equal(plan.summary, 'the robot settings, 2 paths, and the no-go areas');
  for (const f of plan.files) {
    assert.equal(f.error, null, f.fileName);
    assert.ok(f.text.endsWith('}\n') && f.text.includes('\n  "'), `${f.fileName}: 2-space JSON with a final newline`);
  }
  const settings = JSON.parse(plan.files[0].text);
  assert.deepEqual(settings.pathFolders, ['Left'], 'the exported paths\' folders');
  assert.ok(PATHPLANNER_MOTOR_NAMES.includes(settings.driveMotorType));
  importSettings(settings, { base: project.robot });
  const back = importPath(JSON.parse(plan.files[1].text), { frame: project.frame, fieldSizeIn: project.fieldSizeIn, name: 'A start' });
  near(back.kpath.waypoints[0].anchor.x, a.waypoints[0].anchor.x, TOL_IN, 'anchor x');
  near(back.kpath.waypoints[0].anchor.y, a.waypoints[0].anchor.y, TOL_IN, 'anchor y');
  assert.equal(JSON.parse(plan.files[2].text).folder, 'Left');
  assert.ok(JSON.parse(plan.files[3].text).grid.some((row) => row.includes(true)), 'the no-go area is blocked');
  assert.equal(plan.files[3].target, '1 no-go area');
});

test('export plan: a sampled Choreo path is refused with a plain sentence and never written', () => {
  const project = defaultProject();
  const plan = planPathPlannerExport(project, [sampledPath('Choreo run', project), newPath('Plain', project)], { ...ALL, settings: false, navgrid: false }, MOTORS);
  const refused = plan.files.find((f) => f.fileName === 'paths/Choreo run.path');
  assert.equal(refused.text, null);
  assert.equal(refused.target, null);
  assert.match(refused.error, /^This path is read-only: its waypoints are the samples of a Choreo trajectory\. Choose Make editable \(re-fit\) in the Inspector to export it\.$/);
  assert.equal(plan.summary, '1 path');
  const only = planPathPlannerExport(project, [sampledPath('Choreo run', project)], { ...ALL, settings: false, navgrid: false }, MOTORS);
  assert.equal(only.summary, '', 'nothing to write');
  // a sampled path's folder is not added to pathFolders
  const withSettings = planPathPlannerExport(project, [{ ...sampledPath('S', project), folder: 'Choreo' }], { ...ALL, navgrid: false }, MOTORS);
  assert.deepEqual(JSON.parse(withSettings.files[0].text).pathFolders, []);
});

test('export plan: the choices pick the files; an empty project writes an open navgrid', () => {
  const project = defaultProject();
  const none = planPathPlannerExport(project, [newPath('P', project)], { ...ALL, settings: false, paths: false, navgrid: false }, MOTORS);
  assert.deepEqual(none.files, []);
  assert.equal(none.summary, '');
  const grid = planPathPlannerExport({ ...project, keepOut: [] }, [], { ...ALL, settings: false }, MOTORS);
  assert.deepEqual(grid.files.map((f) => f.fileName), ['navgrid.json']);
  assert.equal(grid.files[0].target, 'An open field (no no-go areas)');
  assert.ok(JSON.parse(grid.files[0].text).grid.every((row) => row.every((b) => b === false)));
  // the field answers reach the path files: another origin corner moves the anchors
  const p = newPath('P', project);
  const red = JSON.parse(planPathPlannerExport(project, [p], { ...ALL, settings: false, navgrid: false }, MOTORS).files[0].text);
  const blue = JSON.parse(planPathPlannerExport(project, [p], { ...ALL, settings: false, navgrid: false, originCorner: 'blueFar' }, MOTORS).files[0].text);
  assert.notDeepEqual(red.waypoints[0].anchor, blue.waypoints[0].anchor);
});

test('export plan: of two paths whose names differ only by capitals, one is written and the other says why', () => {
  const project = defaultProject();
  const plan = planPathPlannerExport(project, [newPath('Wave', project), newPath('wave', project)], { ...ALL, settings: false, navgrid: false }, MOTORS);
  assert.equal(plan.files.filter((x) => x.text !== null).length, 1);
  assert.match(plan.files.find((x) => x.text === null).error, /only by capitals/);
  assert.equal(plan.summary, '1 path');
});
