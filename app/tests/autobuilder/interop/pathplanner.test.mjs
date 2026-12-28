// PathPlanner import converters: every import row on Kinetic's own synthetic files
// (tests/fixtures/interop/pathplanner; hand-written, nothing copied from PathPlanner), the report's three lists, the
// field mapping options, and that every result passes normalizePath, normalizeAuto, and normalizeProject unchanged.
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultProject, defaultRobot } from '../../../src/autobuilder/model.ts';
import { normalizeAuto, normalizePath, normalizeProject, parsePathText } from '../../../src/autobuilder/modelParse.ts';
import { serializePath, serializeProject } from '../../../src/autobuilder/modelSerialize.ts';
import { fromPedro, rotationFromPedro } from '../../../src/autobuilder/math/frames.ts';
import { wrapDeg } from '../../../src/autobuilder/math/trajectory.ts';
import { InteropError, isLossless, mergeReports } from '../../../src/autobuilder/interop/report.ts';
import {
  IN_PER_M, LB_PER_KG, LBIN2_PER_KGM2, PATHPLANNER_MOTOR_NAMES, batteryScaleFor, fieldMap, importAuto, importNavgrid, importPath,
  importSettings, mergeCells,
} from '../../../src/autobuilder/interop/pathplanner.ts';
import { detectImportKind, importKindProblem, needsFieldOptions, planPathPlannerImport } from '../../../src/autobuilder/interop/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const FIX = join(here, '..', '..', 'fixtures', 'interop', 'pathplanner');
const read = (f) => JSON.parse(readFileSync(join(FIX, f), 'utf8'));
const S = 141.348;
const PEDRO = { frame: 'pedro', fieldSizeIn: S, sourceFieldSizeIn: S };
const IN = (m) => m * IN_PER_M;
const near = (a, b, tol = 1e-3, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const nearDeg = (a, b, tol = 1e-6, what = '') => assert.ok(Math.abs(wrapDeg(a - b)) <= tol, `${what}: ${a} vs ${b} (deg)`);
const has = (lines, re, what) => assert.ok(lines.some((l) => re.test(l)), `${what}: no line matches ${re}\n${lines.join('\n')}`);

function normalizedSame(kind, doc) {
  const r = kind === 'path' ? normalizePath(JSON.parse(JSON.stringify(doc)), doc.name) : normalizeAuto(JSON.parse(JSON.stringify(doc)), doc.name);
  assert.ok(r.ok, r.ok ? '' : r.error);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.value, doc);
}

// ------------------------------------------------------------------------------------------------ .path

test('path: meters to inches, waypointRelativePos to t, rotationDegrees to rotationDeg, isLocked, and linkedName', () => {
  const { kpath, report } = importPath(read('paths/Sample Curve.path'), { ...PEDRO, name: 'Sample Curve' });
  assert.equal(kpath.name, 'Sample Curve');
  assert.equal(kpath.frame, 'pedro');
  assert.equal(kpath.waypoints.length, 3);
  near(kpath.waypoints[0].anchor.x, IN(0.5), 1e-4, 'anchor x');
  near(kpath.waypoints[0].anchor.y, IN(0.6), 1e-4, 'anchor y');
  near(kpath.waypoints[1].prevControl.x, IN(1.4), 1e-4, 'prevControl');
  near(kpath.waypoints[1].nextControl.y, IN(1.8), 1e-4, 'nextControl');
  assert.equal(kpath.waypoints[0].prevControl, null);
  assert.equal(kpath.waypoints[2].nextControl, null);
  assert.equal(kpath.waypoints[0].linkedName, 'Start spot');
  assert.equal(kpath.waypoints[1].linkedName, undefined, 'a null linkedName is not written');
  assert.equal(kpath.waypoints[1].locked, true);
  assert.equal(kpath.waypoints[0].locked, undefined);
  assert.deepEqual(kpath.rotationTargets, [{ t: 0.75, rotationDeg: 45 }]);
  assert.equal(kpath.goalEndState.rotationDeg, 90);
  has(report.converted, /3 waypoints \(meters to inches\)/, 'converted');
  has(report.converted, /1 locked waypoint \(isLocked to locked\)/, 'converted');
  has(report.converted, /linkedName kept/, 'converted');
  has(report.converted, /waypointRelativePos to t, rotationDegrees to rotationDeg/, 'converted');
  normalizedSame('path', kpath);
});

test('path: constraints, zones, point-towards zones, event markers (endWaypointRelativePos to endT), folder, and flags', () => {
  const { kpath, report } = importPath(read('paths/Sample Curve.path'), { ...PEDRO, name: 'Sample Curve' });
  const g = kpath.globalConstraints;
  near(g.maxVelIn, IN(1.2), 1e-4, 'maxVelIn');
  near(g.maxAccIn, IN(1.5), 1e-4, 'maxAccIn');
  assert.equal(g.maxAngVelDeg, 270);
  assert.equal(g.maxAngAccDeg, 540);
  assert.equal(g.maxDecIn, null);
  assert.equal(g.maxCentripetalIn, null);
  assert.equal(g.unlimited, false);
  assert.equal(kpath.constraintZones.length, 1);
  assert.equal(kpath.constraintZones[0].name, 'Slow corner');
  assert.equal(kpath.constraintZones[0].minT, 0.8);
  assert.equal(kpath.constraintZones[0].maxT, 1.3);
  near(kpath.constraintZones[0].constraints.maxVelIn, IN(0.5), 1e-4, 'zone vel');
  const pz = kpath.pointTowardsZones[0];
  assert.equal(pz.name, 'Face the goal');
  near(pz.x, IN(3), 1e-4, 'zone x');
  assert.equal(pz.offsetDeg, 10);
  assert.deepEqual([pz.minT, pz.maxT], [1.5, 1.9]);
  assert.equal(kpath.eventMarkers.length, 2);
  assert.deepEqual(kpath.eventMarkers[0], {
    name: 'Intake on',
    t: 0.2,
    command: { type: 'parallel', children: [{ type: 'named', name: 'Intake' }, { type: 'wait', seconds: 0.25 }] },
    endT: 0.9,
  });
  assert.deepEqual(kpath.eventMarkers[1], { name: 'Shoot', t: 1.6, command: null }, 'a null command runs the named command of the same name');
  assert.equal(kpath.folder, 'Close side');
  assert.equal(kpath.useDefaultConstraints, false);
  assert.equal(kpath.reversed, false);
  assert.deepEqual(report.dropped, [], 'nothing in the 2025 sample is dropped');
  // the canonical file round-trips too
  const back = parsePathText(serializePath(kpath), 'Sample Curve');
  assert.ok(back.ok);
  assert.deepEqual(back.value, kpath);
});

test('path: nominalVoltage becomes a batteryScale note (V / 12, clamped 0.5 to 1), never applied', () => {
  const r = importPath(read('paths/Sample Curve.path'), { ...PEDRO, name: 'Sample Curve' });
  near(r.batteryScale, 11 / 12, 1e-12, 'batteryScale');
  has(r.report.approximated, /nominalVoltage 11 V suggests batteryScale 0\.917 \(V \/ 12, limited to the range 0\.5 to 1\)/, 'approximated');
  assert.equal(batteryScaleFor(3), 0.5);
  assert.equal(batteryScaleFor(14), 1);
  assert.equal(batteryScaleFor(9), 0.75);
  const twelve = read('paths/Sample Curve.path');
  twelve.globalConstraints.nominalVoltage = 12;
  twelve.constraintZones[0].constraints.nominalVoltage = 12;
  const r12 = importPath(twelve, { ...PEDRO, name: 'Sample Curve' });
  assert.equal(r12.batteryScale, 1);
  has(r12.report.converted, /nominalVoltage 12 V matches batteryScale 1/, 'converted');
  const zone = read('paths/Sample Curve.path');
  zone.constraintZones[0].constraints.nominalVoltage = 10;
  has(importPath(zone, { ...PEDRO, name: 'x' }).report.dropped, /Constraint zone 1: its own nominalVoltage \(10 V\)/, 'zone voltage');
});

test('path: a PathPlanner 2024 file (version 1.0) imports with its extra fields reported', () => {
  const { kpath, report, batteryScale } = importPath(read('paths/Old Style.path'), { ...PEDRO, name: 'Old Style' });
  assert.equal(batteryScale, null);
  has(report.approximated, /version 1 \(PathPlanner 2024\)/, 'version');
  has(report.dropped, /Rotation target 1: "rotateFast"/, 'rotateFast');
  has(report.dropped, /Goal end state: "rotateFast"/, 'goal end state rotateFast');
  has(report.approximated, /previewStartingState/, 'previewStartingState');
  assert.equal(kpath.idealStartingState.rotationDeg, 30);
  assert.equal(kpath.goalEndState.rotationDeg, 180);
  assert.deepEqual(kpath.eventMarkers[0].command, { type: 'sequential', children: [{ type: 'named', name: 'Lift up' }] });
  assert.equal(kpath.folder, undefined);
  assert.equal(kpath.useDefaultConstraints, true);
  assert.equal(kpath.rotationTargets[0].rotationDeg, -90);
  normalizedSame('path', kpath);
});

test('path: the origin corner and the ftc frame map through frames.ts', () => {
  const raw = read('paths/Sample Curve.path');
  for (const originCorner of ['redAudience', 'blueAudience', 'blueFar', 'redFar']) {
    for (const frame of ['pedro', 'ftc']) {
      const { kpath } = importPath(raw, { frame, fieldSizeIn: S, sourceFieldSizeIn: S, originCorner, name: 'Sample Curve' });
      const turn = { redAudience: 0, blueAudience: 90, blueFar: 180, redFar: 270 }[originCorner];
      const rad = (turn * Math.PI) / 180;
      const expect = (xm, ym) => {
        const dx = IN(xm) - S / 2;
        const dy = IN(ym) - S / 2;
        const px = dx * Math.cos(rad) - dy * Math.sin(rad) + S / 2;
        const py = dx * Math.sin(rad) + dy * Math.cos(rad) + S / 2;
        return fromPedro(frame, S, px, py);
      };
      const e = expect(1.8, 1.5);
      near(kpath.waypoints[1].anchor.x, e.x, 1e-3, `${originCorner}/${frame} x`);
      near(kpath.waypoints[1].anchor.y, e.y, 1e-3, `${originCorner}/${frame} y`);
      nearDeg(kpath.goalEndState.rotationDeg, rotationFromPedro(frame, wrapDeg(90 + turn)), 1e-6, `${originCorner}/${frame} heading`);
      assert.equal(kpath.frame, frame);
      normalizedSame('path', kpath);
    }
  }
  // blueAudience: the source origin lands on pedro (S, 0) and source +x runs along pedro +y
  const m = fieldMap({ frame: 'pedro', fieldSizeIn: S, originCorner: 'blueAudience' });
  near(m.toFrame(0, 0).x, S, 1e-9, 'corner x');
  near(m.toFrame(0, 0).y, 0, 1e-9, 'corner y');
  near(m.toFrame(1, 0).y, IN(1), 1e-9, '+x along pedro +y');
});

test('path: a different source field size is aligned at the field centers and reported', () => {
  const src = 144;
  const r = importPath(read('paths/Sample Curve.path'), { frame: 'pedro', fieldSizeIn: S, sourceFieldSizeIn: src, name: 'Sample Curve' });
  near(r.kpath.waypoints[0].anchor.x, IN(0.5) - (src - S) / 2, 1e-3, 'shifted x');
  has(r.report.approximated, /differ in size; positions were aligned at the field centers/, 'size note');
  const m = fieldMap({ frame: 'pedro', fieldSizeIn: S, sourceFieldSizeIn: src });
  const c = m.toFrame(src / 2 / IN_PER_M, src / 2 / IN_PER_M);
  near(c.x, S / 2, 1e-9, 'center x');
  near(c.y, S / 2, 1e-9, 'center y');
  // the default source size is the project's: no note
  assert.equal(fieldMap({ frame: 'pedro', fieldSizeIn: S }).sizeNote, null);
});

test('path: unreadable files throw an InteropError with a plain sentence; unknown keys are dropped', () => {
  assert.throws(() => importPath([], { ...PEDRO, name: 'x' }), InteropError);
  const one = read('paths/Sample Curve.path');
  one.waypoints = one.waypoints.slice(0, 1);
  assert.throws(() => importPath(one, { ...PEDRO, name: 'x' }), /at least two waypoints/);
  const bad = read('paths/Sample Curve.path');
  bad.waypoints[0].anchor.x = 'left';
  assert.throws(() => importPath(bad, { ...PEDRO, name: 'x' }), /Waypoint 1 anchor x is not a number/);
  const extra = read('paths/Sample Curve.path');
  extra.someFutureKey = true;
  extra.version = '2031.0';
  const r = importPath(extra, { ...PEDRO, name: 'Bad/Name?' });
  has(r.report.dropped, /"someFutureKey" has no Kinetic equivalent/, 'unknown key');
  has(r.report.approximated, /not one Kinetic knows/, 'unknown version');
  assert.equal(r.kpath.name, 'Bad Name');
  has(r.report.approximated, /The path "Bad\/Name\?" was renamed "Bad Name"/, 'rename');
  normalizedSame('path', r.kpath);
});

// ------------------------------------------------------------------------------------------------ .auto

test('auto: command types map one to one, waitTime to seconds, resetOdom to resetPose, folder, and renamed paths', () => {
  const { kauto, report, choreoAuto, pathRefs } = importAuto(read('autos/Two Piece.auto'), { name: 'Two Piece' });
  assert.equal(choreoAuto, false);
  assert.equal(kauto.resetPose, false);
  assert.equal(kauto.folder, 'Matches');
  assert.equal(kauto.startingPose, null);
  assert.deepEqual(kauto.command, {
    type: 'sequential',
    children: [
      { type: 'path', path: 'Sample Curve' },
      { type: 'deadline', children: [{ type: 'path', path: 'Old Style' }, { type: 'named', name: 'Intake' }] },
      { type: 'race', children: [{ type: 'wait', seconds: 1.5 }, { type: 'named', name: 'Shoot' }] },
      { type: 'path', path: 'Park near side' },
    ],
  });
  assert.deepEqual(pathRefs, ['Sample Curve', 'Old Style', 'Park near side']);
  has(report.converted, /resetOdom to resetPose \(false\)/, 'resetOdom');
  has(report.converted, /9 commands/, 'count');
  has(report.approximated, /"Park: near\/side" was renamed "Park near side"/, 'rename');
  normalizedSame('auto', kauto);
  // the dialog's own renames (taken names) win
  const renamed = importAuto(read('autos/Two Piece.auto'), { name: 'Two Piece', pathNames: { 'Sample Curve': 'Sample Curve 2' } });
  assert.deepEqual(renamed.kauto.command.children[0], { type: 'path', path: 'Sample Curve 2' });
  assert.equal(renamed.pathRefs[0], 'Sample Curve 2');
});

test('auto: choreoAuto is flagged for the Choreo importer', () => {
  const { kauto, report, choreoAuto, pathRefs } = importAuto(read('autos/Choreo Run.auto'), { name: 'Choreo Run' });
  assert.equal(choreoAuto, true);
  assert.deepEqual(pathRefs, ['Swoop']);
  assert.equal(kauto.resetPose, true);
  has(report.approximated, /choreoAuto/, 'flag');
  normalizedSame('auto', kauto);
});

test('auto: a 2024 file: startingPose through the field mapping, a non-sequential root wrapped, unknown keys dropped', () => {
  const opts = { name: 'Legacy', frame: 'ftc', fieldSizeIn: S, sourceFieldSizeIn: S };
  const { kauto, report } = importAuto(read('autos/Legacy.auto'), opts);
  const p = fromPedro('ftc', S, IN(0.5), IN(0.6));
  near(kauto.startingPose.x, p.x, 1e-3, 'x');
  near(kauto.startingPose.y, p.y, 1e-3, 'y');
  nearDeg(kauto.startingPose.rotationDeg, rotationFromPedro('ftc', 90), 1e-6, 'heading');
  assert.deepEqual(kauto.command, { type: 'sequential', children: [{ type: 'path', path: 'Sample Curve' }] });
  assert.equal(kauto.resetPose, true, 'resetOdom absent: PathPlanner resets');
  has(report.approximated, /wrapped in one/, 'wrapped');
  has(report.dropped, /"unusedFlag"/, 'unknown key');
  normalizedSame('auto', kauto);
  const noMap = importAuto(read('autos/Legacy.auto'), { name: 'Legacy' });
  assert.equal(noMap.kauto.startingPose, null);
  has(noMap.report.dropped, /startingPose/, 'no field mapping');
});

test('auto: unknown and empty commands are dropped with a line each', () => {
  const raw = {
    version: '2025.0',
    command: {
      type: 'sequential',
      data: { commands: [{ type: 'path', data: { pathName: null } }, { type: 'named', data: { name: '' } }, { type: 'conditional', data: {} }, 5, { type: 'wait', data: { waitTime: -1 } }] },
    },
    resetOdom: true,
    choreoAuto: false,
  };
  const { kauto, report } = importAuto(raw, { name: 'Odd' });
  assert.deepEqual(kauto.command, { type: 'sequential', children: [{ type: 'wait', seconds: 0 }] });
  assert.equal(report.dropped.length, 4);
  has(report.dropped, /"conditional" has no Kinetic equivalent/, 'type');
  has(report.approximated, /negative wait/, 'wait');
  normalizedSame('auto', kauto);
});

// ------------------------------------------------------------------------------------------------ settings.json

test('settings: every robot key, with provenance "typed" (never "measured")', () => {
  const { robot, constraints, holonomic, batteryScale, report } = importSettings(read('settings.json'));
  near(robot.widthIn, IN(0.4572), 1e-3, 'widthIn');
  near(robot.lengthIn, IN(0.4318), 1e-3, 'lengthIn');
  assert.equal(robot.bumperIn, 0);
  near(robot.massLb, 13.6 * LB_PER_KG, 1e-3, 'massLb');
  near(robot.moiLbIn2, 0.45 * LBIN2_PER_KGM2, 1e-3, 'moiLbIn2');
  near(robot.wheelDiameterIn, 2 * IN(0.052), 1e-3, 'wheelDiameterIn');
  near(robot.maxWheelSpeedIn, IN(1.6), 1e-3, 'maxWheelSpeedIn');
  assert.deepEqual(robot.motor, { rpm: 5676, gearRatio: 18 }, 'NEO free speed with the gearing (both or neither)');
  near(robot.trackWidthIn, 2 * IN(0.18), 1e-3, 'trackWidthIn = 2 × |y|');
  near(robot.wheelbaseIn, 2 * IN(0.17), 1e-3, 'wheelbaseIn = 2 × |x|');
  near(robot.trackingOffset.xIn, IN(0.02), 1e-3, 'trackingOffset.xIn');
  assert.equal(robot.trackingOffset.yIn, 0);
  assert.equal(robot.drivetrain, 'mecanum', 'holonomic keeps the mecanum default');
  assert.equal(holonomic, true);
  near(batteryScale, 0.9, 1e-12, 'batteryScale');
  near(constraints.maxVelIn, IN(1.5), 1e-3, 'defaultMaxVel');
  near(constraints.maxAccIn, IN(2), 1e-3, 'defaultMaxAccel');
  assert.equal(constraints.maxAngVelDeg, 300);
  assert.equal(constraints.maxAngAccDeg, 600);
  const tags = Object.values(robot.provenance);
  assert.ok(tags.length >= 9);
  assert.ok(tags.every((t) => t === 'typed'), JSON.stringify(robot.provenance));
  for (const k of ['massLb', 'moiLbIn2', 'wheelDiameterIn', 'maxWheelSpeedIn', 'motor', 'trackWidthIn', 'wheelbaseIn', 'widthIn', 'lengthIn', 'trackingOffset'])
    assert.equal(robot.provenance[k], 'typed', k);
  has(report.approximated, /trackingOffset .*not confirmed/, 'bumper offset sign');
  has(report.approximated, /motor\.rpm is 5676/, 'motor rpm');
  has(report.approximated, /defaultNominalVoltage 10\.8 V suggests batteryScale 0\.9/, 'voltage');
  has(report.dropped, /wheelCOF/, 'wheelCOF');
  has(report.dropped, /driveCurrentLimit/, 'current limit');
  has(report.dropped, /robotTrackwidth: PathPlanner uses it only for a differential drive; the module offsets were used/, 'trackwidth');
  has(report.dropped, /driveMotorType "NEO": .*only its free speed was used/, 'motor name');
  has(report.dropped, /pathFolders/, 'folders');
  has(report.converted, /marked "typed"/, 'provenance line');
  // the robot block passes normalizeProject unchanged
  const project = { ...defaultProject(), robot, defaultConstraints: constraints, holonomic };
  const r = normalizeProject(JSON.parse(JSON.stringify(project)));
  assert.ok(r.ok, r.ok ? '' : r.error);
  assert.deepEqual(r.value.robot, robot);
  assert.deepEqual(r.value.defaultConstraints, constraints);
});

test('settings: a differential drive, an unknown motor name, and 12 V', () => {
  const { robot, holonomic, batteryScale, report } = importSettings(read('settings-tank.json'));
  assert.equal(robot.drivetrain, 'tank');
  assert.equal(holonomic, false);
  near(robot.trackWidthIn, IN(0.38), 1e-3, 'robotTrackwidth');
  assert.equal(robot.wheelbaseIn, defaultRobot().wheelbaseIn, 'a differential file has no wheelbase');
  assert.equal(robot.motor.gearRatio, 12);
  const expectRpm = (IN(1.4) * 60 * 12) / (Math.PI * 2 * IN(0.048));
  near(robot.motor.rpm, expectRpm, 0.1, 'rpm from the wheel speed (rounded inputs)');
  has(report.approximated, /"goBildaYellowJacket" is not one of PathPlanner's 8/, 'unknown motor');
  assert.equal(batteryScale, 1);
  has(report.converted, /defaultNominalVoltage 12 V matches batteryScale 1/, '12 V');
  assert.ok(!PATHPLANNER_MOTOR_NAMES.includes('goBildaYellowJacket'));
  assert.ok(!report.dropped.some((l) => /Module offsets/.test(l)), 'the file has no module offsets');
  // a differential file that also carries module offsets: they are dropped with a line, robotTrackwidth wins
  const withMods = { ...read('settings-tank.json'), flModuleX: 0.2, flModuleY: 0.25 };
  const tm = importSettings(withMods);
  near(tm.robot.trackWidthIn, IN(0.38), 1e-3, 'robotTrackwidth wins');
  has(tm.report.dropped, /Module offsets: PathPlanner uses them only for a holonomic drive/, 'module offsets');
});

test('settings: values go into the base robot; everything else is kept', () => {
  const base = { ...defaultRobot(), bumperIn: 1, mechanisms: [{ name: 'Intake', xIn: 8, yIn: 0, headingDeg: 0 }], strafeMultiplier: 1.1, provenance: { strafeMultiplier: 'measured', massLb: 'measured' } };
  const { robot, report } = importSettings({ robotMass: 10 }, { base });
  near(robot.massLb, 10 * LB_PER_KG, 1e-3, 'mass');
  assert.equal(robot.provenance.massLb, 'typed', 'an overwritten value is typed now');
  assert.equal(robot.provenance.strafeMultiplier, 'measured', 'untouched values keep their tags');
  assert.deepEqual(robot.mechanisms, base.mechanisms);
  assert.equal(robot.bumperIn, 1, 'no robot size in the file: the bumpers stay');
  assert.equal(base.massLb, defaultRobot().massLb, 'the base is not changed');
  assert.deepEqual(report.dropped, []);
  const sized = importSettings({ robotWidth: 0.45, robotLength: 0.45 }, { base });
  assert.equal(sized.robot.bumperIn, 0);
  has(sized.report.approximated, /bumperIn was 1 in and is now 0/, 'bumper note');
  assert.throws(() => importSettings('nope'), InteropError);
});

// ------------------------------------------------------------------------------------------------ navgrid.json

test('navgrid: blocked cells merge into rectangles (every blocked cell in exactly one, no free cell covered)', () => {
  const grid = read('navgrid.json').grid;
  const rects = mergeCells(grid);
  assert.deepEqual(rects, [
    { col: 1, row: 1, w: 2, h: 2 },
    { col: 5, row: 2, w: 1, h: 2 },
    { col: 2, row: 4, w: 3, h: 1 },
  ]);
  // property check on pseudo-random grids
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let n = 0; n < 40; n++) {
    const rows = 1 + Math.floor(rnd() * 9);
    const cols = 1 + Math.floor(rnd() * 9);
    const g = Array.from({ length: rows }, () => Array.from({ length: cols }, () => rnd() < 0.45));
    const count = g.map((r) => r.map(() => 0));
    for (const r of mergeCells(g)) for (let j = r.row; j < r.row + r.h; j++) for (let i = r.col; i < r.col + r.w; i++) count[j][i]++;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) assert.equal(count[j][i], g[j][i] ? 1 : 0, `cell ${i},${j}`);
  }
});

test('navgrid: rectangles in the project frame with marginIn 0; the source field size comes from field_size', () => {
  const raw = read('navgrid.json');
  for (const frame of ['pedro', 'ftc']) {
    const { keepOuts, report } = importNavgrid(raw, { frame, fieldSizeIn: S });
    assert.equal(keepOuts.length, 3);
    for (const k of keepOuts) {
      assert.equal(k.marginIn, 0);
      assert.equal(k.shape.type, 'rect');
      assert.equal(k.shape.rotationDeg, 0);
      assert.equal(k.alliance, 'both');
      assert.equal(k.enabled, true);
    }
    has(report.converted, /9 blocked cells merged into 3 no-go areas/, 'count');
    has(report.approximated, /aligned at the field centers/, 'size note (3.6 m is not 141.348 in)');
    // every blocked cell center is inside a rectangle; every free one outside all
    const m = fieldMap({ frame, fieldSizeIn: S }, { x: IN(3.6), y: IN(3.6) });
    raw.grid.forEach((row, j) =>
      row.forEach((b, i) => {
        const p = m.toFrame((i + 0.5) * 0.6, (j + 0.5) * 0.6);
        const inside = keepOuts.some((k) => Math.abs(p.x - k.shape.cx) <= k.shape.w / 2 + 1e-6 && Math.abs(p.y - k.shape.cy) <= k.shape.h / 2 + 1e-6);
        assert.equal(inside, b, `${frame} cell ${i},${j}`);
      }),
    );
    const project = { ...defaultProject(), frame, keepOut: keepOuts };
    const r = normalizeProject(JSON.parse(JSON.stringify(project)));
    assert.ok(r.ok, r.ok ? '' : r.error);
    assert.deepEqual(r.value.keepOut, keepOuts);
    assert.deepEqual(r.value.keepOut.map((k) => k.id), ['pathplanner-1', 'pathplanner-2', 'pathplanner-3']);
  }
  // first rectangle in pedro: columns 1-2, rows 1-2 of 0.6 m cells, shifted by the center alignment
  const { keepOuts } = importNavgrid(raw, { frame: 'pedro', fieldSizeIn: S });
  const shift = (S - IN(3.6)) / 2;
  near(keepOuts[0].shape.cx, IN(1.2) + shift, 1e-3, 'cx');
  near(keepOuts[0].shape.w, IN(1.2), 1e-3, 'w');
});

test('navgrid: areas past the project field are cut at the wall or dropped', () => {
  const raw = { field_size: { x: 4.2, y: 4.2 }, nodeSizeMeters: 0.3, grid: Array.from({ length: 14 }, () => Array(14).fill(false)) };
  raw.grid[0][0] = true; // fully outside a 141 in field centered in 4.2 m
  raw.grid[7][0] = true;
  raw.grid[7][1] = true; // straddles the wall
  raw.grid[7][7] = true; // inside
  const { keepOuts, report } = importNavgrid(raw, { frame: 'pedro', fieldSizeIn: S });
  assert.equal(keepOuts.length, 2);
  has(report.dropped, /1 area lay outside/, 'outside');
  has(report.approximated, /1 area reached past .* was cut at the wall/, 'clipped');
  for (const k of keepOuts) assert.ok(k.shape.cx - k.shape.w / 2 >= -1e-3, 'inside the wall');
  assert.throws(() => importNavgrid({ grid: [] }, { frame: 'pedro', fieldSizeIn: S }), /nodeSizeMeters/);
  // an empty grid: no areas, so no robot-border note
  const empty = importNavgrid({ field_size: { x: 3.6, y: 3.6 }, nodeSizeMeters: 0.6, grid: [[false, false]] }, { frame: 'pedro', fieldSizeIn: S });
  assert.equal(empty.keepOuts.length, 0);
  assert.ok(!empty.report.approximated.some((l) => /treats the robot as a point/.test(l)));
});

// ------------------------------------------------------------------------------------------------ report

test('report helpers: merge keeps order and drops repeated lines; lossless means nothing approximated or dropped', () => {
  const a = { converted: ['A', 'B'], approximated: [], dropped: [] };
  const b = { converted: ['B', 'C'], approximated: ['D'], dropped: [] };
  assert.deepEqual(mergeReports(a, b), { converted: ['A', 'B', 'C'], approximated: ['D'], dropped: [] });
  assert.equal(isLossless(a), true);
  assert.equal(isLossless(b), false);
});

// ------------------------------------------------------------------------------------------------ io dispatch

test('io dispatch: detectImportKind sorts Kinetic, PathPlanner, Choreo, and unknown files by name and content', () => {
  const project = JSON.parse(serializeProject(defaultProject()));
  const cases = [
    ['paths/Sample Curve.path', read('paths/Sample Curve.path'), 'pp-path'],
    ['Two Piece.auto', read('autos/Two Piece.auto'), 'pp-auto'],
    ['settings.json', read('settings.json'), 'pp-settings'],
    ['settings-tank.json', read('settings-tank.json'), 'pp-settings'],
    ['navgrid.json', read('navgrid.json'), 'pp-navgrid'],
    ['grid copy.json', read('navgrid.json'), 'pp-navgrid'],
    ['kinetic.project.json', project, 'kinetic-project'],
    ['backup.json', project, 'kinetic-project'],
    ['settings.json', project, 'kinetic-project'],
    ['notes.json', { hello: 1 }, 'kinetic-project'],
    ['settings.json', undefined, 'pp-settings'],
    ['navgrid.json', undefined, 'pp-navgrid'],
    ['C:\\robot\\Left.KPATH', undefined, 'kinetic-path'],
    ['Left.kauto', undefined, 'kinetic-auto'],
    ['Robot.chor', {}, 'choreo-project'],
    ['Swoop.traj', {}, 'choreo-traj'],
    ['photo.png', undefined, 'unknown'],
  ];
  for (const [name, json, kind] of cases) assert.equal(detectImportKind(name, json), kind, name);
  assert.equal(importKindProblem('pp-path'), null);
  assert.equal(importKindProblem('choreo-traj'), null);
  assert.equal(importKindProblem('choreo-project'), null);
  assert.match(importKindProblem('unknown'), /PathPlanner \.path, \.auto, settings\.json, and navgrid\.json files, and Choreo \.chor and \.traj files/);
  assert.equal(needsFieldOptions(['pp-settings']), false);
  assert.equal(needsFieldOptions(['pp-settings', 'pp-navgrid']), true);
});

test('io dispatch: a synthetic PathPlanner project plans paths, autos, and project changes; taken names are renamed, never overwritten', () => {
  const base = defaultProject();
  const before = JSON.stringify(base);
  const src = (fileName, fixture) => ({ fileName, kind: detectImportKind(fileName, read(fixture)), json: read(fixture) });
  const sources = [
    src('Two Piece.auto', 'autos/Two Piece.auto'),
    src('Sample Curve.path', 'paths/Sample Curve.path'),
    src('Old Style.path', 'paths/Old Style.path'),
    src('settings.json', 'settings.json'),
    src('navgrid.json', 'navgrid.json'),
    src('Choreo Run.auto', 'autos/Choreo Run.auto'),
    { fileName: 'Swoop.traj', kind: 'choreo-traj', json: {} },
  ];
  const taken = (kind, name) => kind === 'path' && name === 'Sample Curve';
  const plan = planPathPlannerImport(sources, { sourceFieldSizeIn: base.fieldSizeIn, originCorner: 'redAudience' }, { project: base, taken });
  assert.equal(JSON.stringify(base), before, 'the project given is not changed');

  // outcomes in the order picked
  assert.deepEqual(plan.files.map((f) => f.fileName), sources.map((s) => s.fileName));
  const byName = Object.fromEntries(plan.files.map((f) => [f.fileName, f]));

  // paths: the taken name is renamed, the other kept
  assert.deepEqual(plan.paths.map((p) => p.name), ['Sample Curve 2', 'Old Style']);
  assert.equal(byName['Sample Curve.path'].target, 'Path “Sample Curve 2”');
  assert.ok(byName['Sample Curve.path'].notes.some((n) => n.level === 'info' && /already has a path named “Sample Curve”/.test(n.text)));
  for (const p of plan.paths) {
    assert.equal(p.frame, base.frame);
    normalizedSame('path', p);
  }

  // the auto follows the renamed path and warns about the one that is missing
  assert.equal(plan.autos.length, 1);
  const auto = plan.autos[0];
  assert.equal(auto.name, 'Two Piece');
  const refs = [];
  const walk = (n) => (n.type === 'path' ? refs.push(n.path) : n.children?.forEach(walk));
  walk(auto.command);
  assert.deepEqual(refs, ['Sample Curve 2', 'Old Style', 'Park near side']);
  assert.ok(byName['Two Piece.auto'].notes.some((n) => n.level === 'warn' && /“Park near side”/.test(n.text)), 'missing path note');
  normalizedSame('auto', auto);

  // an unreadable .traj, and a Choreo auto with no readable .traj in the import, are refused with a plain sentence
  assert.match(byName['Choreo Run.auto'].error, /Choreo/);
  assert.match(byName['Swoop.traj'].error, /Choreo/);
  assert.equal(byName['Choreo Run.auto'].target, null);

  // project: robot values typed, no-go areas appended with fresh ids, linked waypoints registered
  const p = plan.project;
  assert.ok(p, 'the project changes');
  assert.equal(p.robot.provenance.massLb, 'typed');
  assert.equal(byName['settings.json'].target, 'Robot settings in Project settings');
  const added = p.keepOut.slice(base.keepOut.length);
  assert.ok(added.length > 0, 'no-go areas added');
  assert.deepEqual(p.keepOut.slice(0, base.keepOut.length), base.keepOut, 'existing no-go areas kept');
  assert.equal(new Set(p.keepOut.map((k) => k.id)).size, p.keepOut.length, 'ids are unique');
  assert.ok(added.every((k) => k.marginIn === 0));
  assert.ok('Start spot' in p.linkedWaypoints, 'linked waypoint name registered');
  const n = normalizeProject(JSON.parse(JSON.stringify(p)));
  assert.ok(n.ok, n.ok ? '' : n.error);
  assert.deepEqual(n.value, p);

  assert.equal(plan.summary, `2 paths, 1 auto, the robot settings, and ${added.length} no-go area${added.length === 1 ? '' : 's'}`);

  // a second navgrid import does not reuse the first one's ids
  const again = planPathPlannerImport([src('navgrid.json', 'navgrid.json')], { sourceFieldSizeIn: base.fieldSizeIn, originCorner: 'redAudience' }, { project: p, taken: () => false });
  const ids = again.project.keepOut.map((k) => k.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('io dispatch: two files with the same name, an unreadable file, and nothing to import', () => {
  const base = defaultProject();
  const choice = { sourceFieldSizeIn: base.fieldSizeIn, originCorner: 'redAudience' };
  const path = read('paths/Sample Curve.path');
  const plan = planPathPlannerImport(
    [
      { fileName: 'Sample Curve.path', kind: 'pp-path', json: path },
      { fileName: 'Sample Curve.path', kind: 'pp-path', json: path },
      { fileName: 'Broken.path', kind: 'pp-path', json: undefined },
      { fileName: 'Bad.path', kind: 'pp-path', json: { waypoints: [] } },
    ],
    choice,
    { project: base, taken: () => false },
  );
  assert.deepEqual(plan.paths.map((p) => p.name), ['Sample Curve', 'Sample Curve 2']);
  assert.ok(plan.files[1].notes.some((n) => /another file of this import/.test(n.text)));
  assert.equal(plan.files[2].error, 'The file is not JSON.');
  assert.match(plan.files[3].error, /at least two waypoints/);
  assert.equal(plan.summary, '2 paths');
  // linked waypoints only: the project still changes
  assert.ok(plan.project && 'Start spot' in plan.project.linkedWaypoints);

  // a 64-character name is cut to fit its number; an auto's taken name; a linked name the project has elsewhere
  const long = 'L'.repeat(64);
  const auto = read('autos/Two Piece.auto');
  const elsewhere = { ...base, linkedWaypoints: { 'Start spot': { x: 1, y: 1 } } };
  const edge = planPathPlannerImport(
    [
      { fileName: `${long}.path`, kind: 'pp-path', json: path },
      { fileName: `${long}.path`, kind: 'pp-path', json: path },
      { fileName: 'Two Piece.auto', kind: 'pp-auto', json: auto },
    ],
    choice,
    { project: elsewhere, taken: (kind, name) => kind === 'auto' && name === 'Two Piece' },
  );
  assert.deepEqual(edge.paths.map((p) => p.name), [long, `${'L'.repeat(62)} 2`]);
  assert.equal(edge.autos[0].name, 'Two Piece 2');
  assert.ok(edge.files[2].notes.some((n) => /already has an auto named “Two Piece”/.test(n.text)));
  assert.ok(edge.files[0].notes.some((n) => n.level === 'warn' && /“Start spot” is already a linked waypoint/.test(n.text)));
  assert.deepEqual(edge.project, null, 'the linked waypoint the project has is kept');

  const none = planPathPlannerImport([{ fileName: 'x.png', kind: 'unknown', json: undefined }], choice, { project: base, taken: () => false });
  assert.equal(none.summary, '');
  assert.equal(none.project, null);
  assert.match(none.files[0].error, /does not recognize/);
});

test('io dispatch: names of one import that differ only by capitals get a number, and a path is known by its exact name', () => {
  const base = defaultProject();
  const choice = { sourceFieldSizeIn: base.fieldSizeIn, originCorner: 'redAudience' };
  const json = read('paths/Sample Curve.path');
  const two = [{ fileName: 'Lane.path', kind: 'pp-path', json }, { fileName: 'lane.path', kind: 'pp-path', json }];
  assert.deepEqual(planPathPlannerImport(two, choice, { project: base, taken: () => false }).paths.map((x) => x.name), ['Lane', 'lane 2']);
  // The project has "sample curve": the auto's "Sample Curve" is taken as a new name, but it is not that path.
  const auto = [{ fileName: 'Two Piece.auto', kind: 'pp-auto', json: read('autos/Two Piece.auto') }];
  const plan = planPathPlannerImport(auto, choice, { project: base, taken: (kind) => kind === 'path', hasPath: () => false });
  assert.ok(plan.files[0].notes.some((n) => /not in this import or the project/.test(n.text)));
});
