// PathPlanner export converters (INTEROP-SPEC §6.7 and Q6, item 11 S6): the Kinetic robot block, a `.kpath`, and the
// keep-outs to PathPlanner's `settings.json`, a `.path`, and `navgrid.json`, each with a report of what was converted,
// approximated, and dropped.  No `.auto` export (INTEROP Q6 default: it waits until someone asks).  Kept apart from
// the importer (item 11 plan C4); it shares the importer's units, motor facts, and field mapping, so an export loads
// back through pathplanner.ts within rounding.  Pure: no DOM, no I/O, no JSON import (the caller passes the motor
// catalog, as motorCatalog.ts asks); erasable TypeScript only.
//
// driveMotorType: PathPlannerLib's settings loader throws on any name but its 8 (PATHPLANNER_MOTORS, read from its
// released source), and an FTC robot never has one of those FRC motors.  The exporter takes the robot's FTC motor from
// app/shared/motorCatalog.json: the starter template's drive motor id (Setup.DRIVE_MOTOR, FB-L5) when the caller
// passes one the catalog has, else the closest free speed to robot.motor.rpm.  It takes that bare motor (free speed ×
// gearbox ratio, stall torque ÷ gearbox ratio), and picks the PathPlanner motor closest in log free speed and log stall torque.
// It then sets driveGearing so the free wheel speed matches Kinetic's, and driveCurrentLimit so the wheel's stall
// torque matches too (PathPlanner caps motor torque at kT × the current limit).  All of it is reported "approximated".
import type { AutoFrame, KCommandNode, KConstraints, KKeepOut, KPath, KPoint, KRobotConfig } from '@shared/protocol';
import type { CatalogMotor } from '../../../shared/motorCatalog.ts';
import { defaultConstraints, motorWheelSpeedIn } from '../model.ts';
import { shapeToPedro, pointPolyDist } from '../math/collision.ts';
import {
  fieldMap, IN_PER_M, LB_PER_KG, LBIN2_PER_KGM2, PATHPLANNER_MOTORS, PP_FILE_VERSION, PP_NOMINAL_VOLTS, type PathPlannerMotorName,
  type PPFieldOptions,
} from './pathplanner.ts';
import { emptyReport, plural, type ExportReport } from './report.ts';

/** Rounds a meter value to 1 µm (and -0 to 0): far below any field tolerance, and readable in the file. */
export function r6(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

/** PathPlanner's default wheel friction (its editor's default for a new project). */
export const PP_DEFAULT_WHEEL_COF = 1.2;
/** Default navgrid cell size for an FTC field, meters (about 3.9 in; PathPlannerLib's own default is 0.2). */
export const PP_DEFAULT_NODE_SIZE_M = 0.1;

// ------------------------------------------------------------------------------------------------ motor choice

export interface MotorChoice {
  /** Always one of PATHPLANNER_MOTOR_NAMES. */
  driveMotorType: PathPlannerMotorName;
  /** PathPlanner motor turns per wheel turn, so the free wheel speed matches Kinetic's. */
  driveGearing: number;
  /** Amps, so the wheel stall torque matches the FTC motor's (null when no catalog motor was found). */
  driveCurrentLimit: number | null;
  /** The catalog motor: the drive motor id given, else the one matched to robot.motor; null when there is none. */
  catalogMotor: CatalogMotor | null;
  /** Sentences for the report's "approximated" list. */
  notes: string[];
}

const ln = Math.log;

/** The catalog motor whose free speed is closest (in log) to rpm; ties keep the first. */
export function closestCatalogMotor(rpm: number, motors: readonly CatalogMotor[]): CatalogMotor | null {
  let best: CatalogMotor | null = null;
  let bestD = Infinity;
  for (const m of motors) {
    if (!(m.freeRpm > 0)) continue;
    const d = Math.abs(ln(m.freeRpm / rpm));
    if (d < bestD - 1e-12) {
      best = m;
      bestD = d;
    }
  }
  return best;
}

/**
 * Picks PathPlanner's drive motor, gearing, and current limit for the robot (see the header).  `driveMotorId` is the
 * starter template's Setup.DRIVE_MOTOR (a catalog id); `sdk`, `custom`, `auto`, or an id the catalog lacks falls back
 * to the closest free speed.
 */
export function pickPathPlannerMotor(robot: KRobotConfig, motors: readonly CatalogMotor[], driveMotorId?: string | null): MotorChoice {
  const notes: string[] = [];
  const wheelRpm = robot.motor
    ? robot.motor.rpm / robot.motor.gearRatio
    : (robot.maxWheelSpeedIn * 60) / (Math.PI * robot.wheelDiameterIn);
  const outRpm = robot.motor ? robot.motor.rpm : wheelRpm;
  const extGear = robot.motor ? robot.motor.gearRatio : 1;
  if (!robot.motor) notes.push('The project has no motor; the free wheel speed was taken from maxWheelSpeedIn.');
  const exact = driveMotorId ? (motors.find((m) => m.id === driveMotorId) ?? null) : null;
  const cat = exact ?? closestCatalogMotor(outRpm, motors);
  if (exact && robot.motor && Math.abs(exact.freeRpm - robot.motor.rpm) > 1e-9) {
    notes.push(`The drive motor ${exact.id} is ${exact.freeRpm} rpm, but kinetic.project.json says ${robot.motor.rpm} rpm; the free wheel speed follows the project file.`);
  }
  let pick: (typeof PATHPLANNER_MOTORS)[number];
  if (cat) {
    const g = cat.gearRatio && cat.gearRatio > 0 ? cat.gearRatio : 1;
    const bareRpm = cat.freeRpm * g;
    const bareTorque = cat.stallTorqueNm / g;
    pick = PATHPLANNER_MOTORS[0];
    let best = Infinity;
    for (const p of PATHPLANNER_MOTORS) {
      const d = ln(p.freeRpm / bareRpm) ** 2 + ln(p.stallTorqueNm / bareTorque) ** 2;
      if (d < best - 1e-12) {
        best = d;
        pick = p;
      }
    }
    notes.push(
      `driveMotorType "${pick.name}" is the PathPlanner motor closest in free speed and stall torque to the ${cat.vendor} ${cat.model} (bare motor ${Math.round(bareRpm)} rpm, ${Math.round(bareTorque * 1000) / 1000} N·m); PathPlanner accepts only its 8 FRC motor names.`,
    );
  } else {
    // no catalog: every FTC motor is weaker than all 8, so the stall torque term always favors the weakest one (the
    // same pick the catalog path makes for every catalog motor)
    pick = PATHPLANNER_MOTORS.reduce((a, b) => (b.stallTorqueNm < a.stallTorqueNm ? b : a));
    notes.push(`driveMotorType "${pick.name}" is PathPlanner's weakest motor, the closest to any FTC motor: no motor catalog was available to compare.`);
  }
  const driveGearing = pick.freeRpm / wheelRpm;
  notes.push(`driveGearing ${r6(driveGearing)} makes the "${pick.name}" free wheel speed match this robot's (${Math.round(wheelRpm * 10) / 10} rpm at the wheel).`);
  let driveCurrentLimit: number | null = null;
  if (cat) {
    // stall torque at the wheel for one FTC motor: the catalog output torque (scaled to robot.motor.rpm at the same
    // power) × the external ratio
    const wheelTorque = cat.stallTorqueNm * (cat.freeRpm / outRpm) * extGear;
    const kT = pick.stallTorqueNm / pick.stallCurrentA;
    const amps = wheelTorque / (kT * driveGearing);
    driveCurrentLimit = Math.round(Math.min(pick.stallCurrentA, Math.max(1, amps)) * 10) / 10;
    notes.push(
      `driveCurrentLimit ${driveCurrentLimit} A caps the "${pick.name}" so the wheel's stall torque matches the FTC motor's (about ${Math.round(wheelTorque * 100) / 100} N·m per wheel).`,
    );
  }
  return { driveMotorType: pick.name, driveGearing: r6(driveGearing), driveCurrentLimit, catalogMotor: cat, notes };
}

// ------------------------------------------------------------------------------------------------ settings.json

export interface PPSettingsExportOptions {
  /** The FTC motor catalog (app/shared/motorCatalog.json through parseMotorCatalog). */
  motors: readonly CatalogMotor[];
  /** The project's defaultConstraints (default: Kinetic's defaults). */
  defaultConstraints?: KConstraints;
  /** The project's holonomic flag (default: every drivetrain but tank). */
  holonomic?: boolean;
  /** The project's batteryScale; defaultNominalVoltage = 12 × batteryScale (default 1). */
  batteryScale?: number;
  /** The starter template's drive motor (Setup.DRIVE_MOTOR, a catalog id), used instead of the closest-speed match. */
  driveMotorId?: string | null;
}

export interface PPSettingsExport {
  json: Record<string, unknown>;
  report: ExportReport;
  motor: MotorChoice;
}

/** The Kinetic robot block (and project defaults) to PathPlanner's settings.json, the inverse of importSettings. */
export function exportSettings(robot: KRobotConfig, opts: PPSettingsExportOptions): PPSettingsExport {
  const report = emptyReport();
  const c = opts.defaultConstraints ?? defaultConstraints();
  const holonomic = opts.holonomic ?? robot.drivetrain !== 'tank';
  const scale = opts.batteryScale ?? 1;
  const m = (inches: number) => r6(inches / IN_PER_M);
  const motor = pickPathPlannerMotor(robot, opts.motors, opts.driveMotorId);

  const widthM = m(robot.widthIn + 2 * robot.bumperIn);
  const lengthM = m(robot.lengthIn + 2 * robot.bumperIn);
  report.converted.push('widthIn and lengthIn to robotWidth and robotLength (inches to meters, bumpers included).');
  if (robot.bumperIn > 0) report.approximated.push(`The ${robot.bumperIn} in bumpers are folded into robotWidth and robotLength; PathPlanner has no separate bumper thickness.`);

  let moi: number;
  if (robot.moiLbIn2 != null && robot.moiLbIn2 > 0) {
    moi = r6(robot.moiLbIn2 / LBIN2_PER_KGM2);
    report.converted.push('moiLbIn2 to robotMOI (lb·in² to kg·m²).');
  } else {
    const kg = robot.massLb / LB_PER_KG;
    const w = robot.widthIn / IN_PER_M;
    const l = robot.lengthIn / IN_PER_M;
    moi = r6((kg * (w * w + l * l)) / 12);
    report.approximated.push(`robotMOI ${moi} kg·m² is an estimate (a uniform box of the robot's mass and frame size): the project has no moiLbIn2.`);
  }

  const halfX = m(robot.wheelbaseIn / 2);
  const halfY = m(robot.trackWidthIn / 2);
  const json: Record<string, unknown> = {
    robotWidth: widthM,
    robotLength: lengthM,
    holonomicMode: holonomic,
    pathFolders: [],
    autoFolders: [],
    defaultMaxVel: m(c.maxVelIn),
    defaultMaxAccel: m(c.maxAccIn),
    defaultMaxAngVel: c.maxAngVelDeg,
    defaultMaxAngAccel: c.maxAngAccDeg,
    defaultNominalVoltage: r6(PP_NOMINAL_VOLTS * scale),
    robotMass: r6(robot.massLb / LB_PER_KG),
    robotMOI: moi,
    robotTrackwidth: m(robot.trackWidthIn),
    driveWheelRadius: m(robot.wheelDiameterIn / 2),
    driveGearing: motor.driveGearing,
    maxDriveSpeed: m(robot.maxWheelSpeedIn),
    driveMotorType: motor.driveMotorType,
    driveCurrentLimit: motor.driveCurrentLimit ?? 40,
    wheelCOF: PP_DEFAULT_WHEEL_COF,
    flModuleX: halfX,
    flModuleY: halfY,
    frModuleX: halfX,
    frModuleY: -halfY,
    blModuleX: -halfX,
    blModuleY: halfY,
    brModuleX: -halfX,
    brModuleY: -halfY,
    bumperOffsetX: m(robot.trackingOffset.xIn),
    bumperOffsetY: m(robot.trackingOffset.yIn),
    robotFeatures: [],
  };
  report.converted.push(`holonomicMode ${holonomic} (${robot.drivetrain} drivetrain).`);
  report.converted.push('defaultConstraints to defaultMaxVel, defaultMaxAccel, defaultMaxAngVel, and defaultMaxAngAccel (in/s to m/s; degrees kept).');
  report.converted.push(`batteryScale ${scale} to defaultNominalVoltage ${r6(PP_NOMINAL_VOLTS * scale)} V (12 × batteryScale).`);
  report.converted.push('massLb to robotMass (pounds to kilograms).');
  report.converted.push('wheelDiameterIn to driveWheelRadius, maxWheelSpeedIn to maxDriveSpeed, and trackWidthIn to robotTrackwidth.');
  report.converted.push('trackWidthIn and wheelbaseIn to the four module offsets (a centered rectangle; +x is forward, +y is left).');
  for (const n of motor.notes) report.approximated.push(n);
  if (motor.driveCurrentLimit === null) report.approximated.push('driveCurrentLimit 40 A is a placeholder: no catalog motor matched the robot.');
  report.approximated.push(`wheelCOF ${PP_DEFAULT_WHEEL_COF} is PathPlanner's default: Kinetic projects have no wheel friction value yet.`);
  if (robot.trackingOffset.xIn !== 0 || robot.trackingOffset.yIn !== 0)
    report.approximated.push(
      'trackingOffset to bumperOffsetX and bumperOffsetY with the same signs; whether PathPlanner\'s sign matches Kinetic\'s is not confirmed, so check the robot outline in PathPlanner.',
    );
  else report.converted.push('trackingOffset (0) to bumperOffsetX and bumperOffsetY.');
  if (c.maxDecIn != null) report.dropped.push('defaultConstraints maxDecIn: PathPlanner has no separate deceleration limit.');
  if (c.maxCentripetalIn != null) report.dropped.push('defaultConstraints maxCentripetalIn: PathPlanner has no centripetal limit.');
  if (robot.mechanisms.length) report.dropped.push(`${plural(robot.mechanisms.length, 'mechanism')}: PathPlanner settings have no place for them.`);
  if (robot.strafeMultiplier !== undefined) report.dropped.push('strafeMultiplier: PathPlanner has no strafe correction.');
  return { json, report, motor };
}

// ------------------------------------------------------------------------------------------------ .path

export interface PPPathExportOptions extends Omit<PPFieldOptions, 'frame'> {
  /** The project's batteryScale; nominalVoltage = 12 × batteryScale (default 1). */
  batteryScale?: number;
}

export interface PPPathExport {
  /** "<name>.path" (PathPlanner names a path by its file). */
  fileName: string;
  json: Record<string, unknown>;
  report: ExportReport;
}

function exportCommand(c: KCommandNode): Record<string, unknown> {
  switch (c.type) {
    case 'path':
      return { type: 'path', data: { pathName: c.path } };
    case 'named':
      return { type: 'named', data: { name: c.name } };
    case 'wait':
      return { type: 'wait', data: { waitTime: c.seconds } };
    case 'pathfind':
      // only event-marker commands are exported, and a marker cannot drive (the editor flags it): a no-op stands in
      return { type: 'wait', data: { waitTime: 0 } };
    default:
      return { type: c.type, data: { commands: c.children.map(exportCommand) } };
  }
}

/** A `.kpath` to a PathPlanner `.path` object (version 2025.0), the inverse of importPath. */
export function exportPath(kpath: KPath, opts: PPPathExportOptions): PPPathExport {
  const report = emptyReport();
  const frame: AutoFrame = kpath.frame;
  const fm = fieldMap({ ...opts, frame });
  if (fm.sizeNote) report.approximated.push(fm.sizeNote);
  const volts = r6(PP_NOMINAL_VOLTS * (opts.batteryScale ?? 1));
  const pt = (p: KPoint) => {
    const q = fm.fromFrame(p.x, p.y);
    return { x: r6(q.x), y: r6(q.y) };
  };
  const rot = (deg: number) => r6(fm.rotFromFrame(deg));
  const cons = (k: KConstraints, where: string) => {
    if (k.maxDecIn != null) report.dropped.push(`${where} maxDecIn: PathPlanner has no separate deceleration limit.`);
    if (k.maxCentripetalIn != null) report.dropped.push(`${where} maxCentripetalIn: PathPlanner has no centripetal limit.`);
    return {
      maxVelocity: r6(k.maxVelIn / IN_PER_M),
      maxAcceleration: r6(k.maxAccIn / IN_PER_M),
      maxAngularVelocity: k.maxAngVelDeg,
      maxAngularAcceleration: k.maxAngAccDeg,
      nominalVoltage: volts,
      unlimited: !!k.unlimited,
    };
  };
  const n = kpath.waypoints.length;
  const waypoints = kpath.waypoints.map((w, i) => ({
    anchor: pt(w.anchor),
    // Kinetic's null control on an inner waypoint means "at the anchor"; PathPlanner writes the point
    prevControl: i === 0 ? null : pt(w.prevControl ?? w.anchor),
    nextControl: i === n - 1 ? null : pt(w.nextControl ?? w.anchor),
    isLocked: !!w.locked,
    linkedName: w.linkedName ?? null,
  }));
  report.converted.push(`${plural(n, 'waypoint')} (inches to meters; locked to isLocked; linkedName kept).`);
  const json: Record<string, unknown> = {
    version: PP_FILE_VERSION,
    waypoints,
    rotationTargets: kpath.rotationTargets.map((r) => ({ waypointRelativePos: r.t, rotationDegrees: rot(r.rotationDeg) })),
    constraintZones: kpath.constraintZones.map((z, i) => ({
      name: z.name,
      minWaypointRelativePos: z.minT,
      maxWaypointRelativePos: z.maxT,
      constraints: cons(z.constraints, `Constraint zone ${i + 1}`),
    })),
    pointTowardsZones: kpath.pointTowardsZones.map((z) => ({
      fieldPosition: pt({ x: z.x, y: z.y }),
      rotationOffset: z.offsetDeg,
      minWaypointRelativePos: z.minT,
      maxWaypointRelativePos: z.maxT,
      name: z.name,
    })),
    eventMarkers: kpath.eventMarkers.map((e) => ({
      name: e.name,
      waypointRelativePos: e.t,
      endWaypointRelativePos: e.endT ?? null,
      command: e.command ? exportCommand(e.command) : null,
    })),
    globalConstraints: cons(kpath.globalConstraints, 'Global constraints'),
    goalEndState: { velocity: r6(kpath.goalEndState.velocityIn / IN_PER_M), rotation: rot(kpath.goalEndState.rotationDeg) },
    reversed: kpath.reversed,
    folder: kpath.folder ?? null,
    idealStartingState: { velocity: r6(kpath.idealStartingState.velocityIn / IN_PER_M), rotation: rot(kpath.idealStartingState.rotationDeg) },
    useDefaultConstraints: kpath.useDefaultConstraints,
  };
  if (kpath.rotationTargets.length) report.converted.push(`${plural(kpath.rotationTargets.length, 'rotation target')} (t to waypointRelativePos).`);
  if (kpath.constraintZones.length) report.converted.push(`${plural(kpath.constraintZones.length, 'constraint zone')}.`);
  if (kpath.pointTowardsZones.length) report.converted.push(`${plural(kpath.pointTowardsZones.length, 'point-towards zone')}.`);
  if (kpath.eventMarkers.length) report.converted.push(`${plural(kpath.eventMarkers.length, 'event marker')}.`);
  report.converted.push(`Global constraints (in/s to m/s); nominalVoltage ${volts} V from batteryScale.`);
  const aimed = kpath.pointTowardsZones.filter((z) => z.mechanism).length;
  if (aimed) report.dropped.push(`${plural(aimed, 'point-towards zone')} aimed a mechanism; PathPlanner aims the robot's front.`);
  if (typeof kpath.holonomic === 'boolean') report.dropped.push('The path\'s own holonomic setting: PathPlanner sets it once in settings.json.');
  return { fileName: `${kpath.name}.path`, json, report };
}

// ------------------------------------------------------------------------------------------------ navgrid.json

export interface PPNavgridExportOptions extends PPFieldOptions {
  /** Cell size, meters (default PP_DEFAULT_NODE_SIZE_M). */
  nodeSizeM?: number;
}

export interface PPNavgridExport {
  json: { field_size: { x: number; y: number }; nodeSizeMeters: number; grid: boolean[][] };
  report: ExportReport;
  /** The inflation used: the robot's radius (inches). */
  inflateIn: number;
}

/**
 * The robot's radius for the navgrid (inches): the half diagonal of the bumper outline, out to the pose point (the
 * same reach as pathfind.ts inflationRadius, without its routing clearance).  PathPlanner's pathfinder treats the
 * robot as a point, so every keep-out grows by this much.
 */
export function robotRadiusIn(robot: KRobotConfig): number {
  const ax = robot.lengthIn / 2 + robot.bumperIn + Math.abs(robot.trackingOffset.xIn);
  const ay = robot.widthIn / 2 + robot.bumperIn + Math.abs(robot.trackingOffset.yIn);
  return Math.sqrt(ax * ax + ay * ay);
}

/** Keep-outs (project frame) to a PathPlanner navgrid: a cell is blocked when its center is within the robot radius plus the keep-out's margin. */
export function exportNavgrid(keepOuts: readonly KKeepOut[], robot: KRobotConfig, opts: PPNavgridExportOptions): PPNavgridExport {
  const report = emptyReport();
  const fm = fieldMap(opts);
  if (fm.sizeNote) report.approximated.push(fm.sizeNote);
  const ns = opts.nodeSizeM && opts.nodeSizeM > 0 ? opts.nodeSizeM : PP_DEFAULT_NODE_SIZE_M;
  const wM = fm.sourceIn.x / IN_PER_M;
  const hM = fm.sourceIn.y / IN_PER_M;
  const cols = Math.ceil(wM / ns - 1e-9);
  const rows = Math.ceil(hM / ns - 1e-9);
  const R = robotRadiusIn(robot);
  const used = keepOuts.filter((k) => k.enabled);
  const shapes = used.map((k) => ({ k, ...shapeToPedro(k.shape, opts.frame, opts.fieldSizeIn) }));
  const grid: boolean[][] = [];
  let blocked = 0;
  for (let row = 0; row < rows; row++) {
    const line: boolean[] = [];
    for (let col = 0; col < cols; col++) {
      const p = fm.toPedroIn((col + 0.5) * ns, (row + 0.5) * ns);
      let b = false;
      for (const s of shapes) {
        let d: number;
        if (s.poly) d = pointPolyDist(p, s.poly);
        else d = Math.max(0, Math.hypot(p.x - s.center!.x, p.y - s.center!.y) - s.r);
        if (d < R + s.k.marginIn) {
          b = true;
          break;
        }
      }
      if (b) blocked++;
      line.push(b);
    }
    grid.push(line);
  }
  report.converted.push(`${plural(used.length, 'no-go area')} to ${plural(blocked, 'blocked cell')} of ${cols} by ${rows} (${r6(ns)} m cells).`);
  report.approximated.push(
    `Every area grew by the robot's radius (${Math.round(R * 10) / 10} in) plus its own margin, because PathPlanner's pathfinder treats the robot as a point; cells are blocked by their centers.`,
  );
  const disabled = keepOuts.length - used.length;
  if (disabled) report.dropped.push(`${plural(disabled, 'turned-off no-go area')}.`);
  const scoped = used.filter((k) => k.alliance !== 'both').length;
  if (scoped) report.approximated.push(`${plural(scoped, 'one-alliance no-go area')} ${scoped === 1 ? 'is' : 'are'} blocked for both alliances: a navgrid has one grid.`);
  const autoOnly = used.filter((k) => k.autoOnly).length;
  if (autoOnly) report.approximated.push(`${plural(autoOnly, 'autonomous-only no-go area')} ${autoOnly === 1 ? 'is' : 'are'} blocked at all times.`);
  return { json: { field_size: { x: r6(wM), y: r6(hM) }, nodeSizeMeters: ns, grid }, report, inflateIn: R };
}

/** Kinetic's free wheel speed (in/s) from its motor, or maxWheelSpeedIn without one (for checks and the dialog). */
export function freeWheelSpeedIn(robot: KRobotConfig): number {
  return robot.motor ? motorWheelSpeedIn(robot.motor.rpm, robot.motor.gearRatio, robot.wheelDiameterIn) : robot.maxWheelSpeedIn;
}
