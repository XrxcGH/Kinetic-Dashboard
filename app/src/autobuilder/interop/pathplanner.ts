// PathPlanner import converters (INTEROP-SPEC §6.7, item 11 S2): PathPlanner `.path`, `.auto`, `settings.json`, and
// `navgrid.json` to Kinetic's `.kpath`, `.kauto`, `robot` block, and keep-outs, each with a report of what was converted,
// approximated, and dropped.  Import only (export is pathplannerExport.ts, item 11 plan C4).  Pure: no DOM, no I/O, no
// JSON import (node --test runs it by type stripping, so erasable TypeScript only).
//
// File-format facts only (INTEROP-SPEC D10): key names and units were read from PathPlannerLib's released source
// (https://github.com/mjansen4857/pathplanner, tag v2026.1.2: PathPlannerPath, PathConstraints, PointTowardsZone,
// config/RobotConfig.fromGUISettings, pathfinding/LocalADStar).  No PathPlanner file or code is copied; the tests use
// Kinetic's own synthetic files.
//
// Conventions:
//  - PathPlanner positions are meters from its field origin, +x along one field edge, +y 90° to the left; headings are
//    degrees counterclockwise from +x.  Kinetic positions are inches in the project frame (frames.ts).
//  - The source field may differ from the project's (PathPlanner's FTC forks name their own size): the importer aligns
//    the two field CENTERS and turns the source frame so its origin lands on the chosen corner (PPOriginCorner).  The
//    turn is a multiple of 90°, so rectangles stay axis-aligned.  Points go source → pedro → project frame with
//    frames.ts fromPedro / rotationFromPedro; the exporter runs the exact inverse.
//  - Imported lengths are rounded to 0.0001 in (far below anything a robot can follow) so files stay readable.
//  - Physics values from settings.json get provenance "typed" (a person typed them into PathPlanner), never "measured"
//    (item 11 plan C3).
import type {
  AutoFrame, KAuto, KCommandNode, KConstraintZone, KConstraints, KEventMarker, KKeepOut, KMotionState, KPath, KPoint,
  KPointTowardsZone, KPose, KRobotConfig, KRotationTarget, KWaypoint, Provenance,
} from '@shared/protocol';
import { defaultConstraints, defaultRobot, sanitizeName } from '../model.ts';
import { fromPedro, rotationFromPedro, rotationToPedro, toPedro } from '../math/frames.ts';
import { wrapDeg } from '../math/trajectory.ts';
import { emptyReport, InteropError, plural, type ImportReport } from './report.ts';

// ------------------------------------------------------------------------------------------------ units and facts

/** Inches per meter (exactly 1 / 0.0254; INTEROP-SPEC writes it × 39.3701). */
export const IN_PER_M = 1 / 0.0254;
/** Pounds per kilogram (INTEROP-SPEC §6.7). */
export const LB_PER_KG = 2.20462;
/** lb·in² per kg·m² (INTEROP-SPEC §6.7). */
export const LBIN2_PER_KGM2 = 3417.17;
/** The path and auto file version PathPlannerLib 2026 accepts (its loader checks that the major part is 2025). */
export const PP_FILE_VERSION = '2025.0';
/** PathPlanner's own default nominal voltage; batteryScale ≈ nominalVoltage / 12. */
export const PP_NOMINAL_VOLTS = 12;

/**
 * PathPlanner's 8 drive motor names: the cases of the `driveMotorType` switch in PathPlannerLib's
 * `RobotConfig.fromGUISettings` (tag v2026.1.2,
 * https://github.com/mjansen4857/pathplanner/blob/v2026.1.2/pathplannerlib/src/main/java/com/pathplanner/lib/config/RobotConfig.java);
 * any other name makes that loader throw.  The numbers are each motor's WPILib `DCMotor` factory values at 12 V
 * (https://github.com/wpilibsuite/allwpilib/blob/v2026.1.1/wpimath/src/main/java/edu/wpi/first/math/system/plant/DCMotor.java),
 * the model PathPlannerLib uses for that name.
 */
export const PATHPLANNER_MOTORS = [
  { name: 'krakenX60', freeRpm: 6000, stallTorqueNm: 7.09, stallCurrentA: 366 },
  { name: 'krakenX60FOC', freeRpm: 5800, stallTorqueNm: 9.37, stallCurrentA: 483 },
  { name: 'falcon500', freeRpm: 6380, stallTorqueNm: 4.69, stallCurrentA: 257 },
  { name: 'falcon500FOC', freeRpm: 6080, stallTorqueNm: 5.84, stallCurrentA: 304 },
  { name: 'vortex', freeRpm: 6784, stallTorqueNm: 3.6, stallCurrentA: 211 },
  { name: 'NEO', freeRpm: 5676, stallTorqueNm: 2.6, stallCurrentA: 105 },
  { name: 'CIM', freeRpm: 5310, stallTorqueNm: 2.42, stallCurrentA: 133 },
  { name: 'miniCIM', freeRpm: 5840, stallTorqueNm: 1.41, stallCurrentA: 89 },
] as const;
export type PathPlannerMotorName = (typeof PATHPLANNER_MOTORS)[number]['name'];
export const PATHPLANNER_MOTOR_NAMES: readonly PathPlannerMotorName[] = PATHPLANNER_MOTORS.map((m) => m.name);
export function pathPlannerMotor(name: unknown): (typeof PATHPLANNER_MOTORS)[number] | null {
  return PATHPLANNER_MOTORS.find((m) => m.name === name) ?? null;
}

/** Rounds an imported length or speed to 0.0001 (and -0 to 0). */
export function r4(n: number): number {
  const r = Math.round(n * 1e4) / 1e4;
  return r === 0 ? 0 : r;
}

/** batteryScale suggested by a nominal voltage: V / 12, kept between 0.5 and 1 (Kinetic's own clamp). */
export function batteryScaleFor(volts: number): number {
  return Math.min(1, Math.max(0.5, volts / PP_NOMINAL_VOLTS));
}

// ------------------------------------------------------------------------------------------------ field mapping

/**
 * The project-field corner PathPlanner's origin sits on (pedro names: the red audience corner is pedro's own origin).
 * Source +x runs along the field edge from that corner counterclockwise seen from above, and +y points into the field.
 */
export type PPOriginCorner = 'redAudience' | 'blueAudience' | 'blueFar' | 'redFar';
export const PP_ORIGIN_CORNERS: readonly PPOriginCorner[] = ['redAudience', 'blueAudience', 'blueFar', 'redFar'];
/** How far the source frame is turned (counterclockwise, degrees) to put its origin on the corner. */
export const PP_CORNER_TURN_DEG: Record<PPOriginCorner, number> = { redAudience: 0, blueAudience: 90, blueFar: 180, redFar: 270 };

/** The source field and where it sits on the project field.  The dialog (item 11 S4) asks for both. */
export interface PPFieldOptions {
  /** The project frame the result is written in. */
  frame: AutoFrame;
  /** The project's field side, inches. */
  fieldSizeIn: number;
  /** The PathPlanner field side, inches (square); default fieldSizeIn. */
  sourceFieldSizeIn?: number;
  /** Default 'redAudience' (the source origin is pedro's origin, same axes). */
  originCorner?: PPOriginCorner;
}

export interface PPFieldMap {
  /** PathPlanner meters to a project-frame point (inches, unrounded). */
  toFrame(xM: number, yM: number): KPoint;
  /** PathPlanner meters to pedro inches. */
  toPedroIn(xM: number, yM: number): KPoint;
  /** PathPlanner heading (deg) to a project-frame heading, wrapped to (−180, 180]. */
  rotToFrame(deg: number): number;
  /** A project-frame point to PathPlanner meters (unrounded). */
  fromFrame(x: number, y: number): KPoint;
  /** Pedro inches to PathPlanner meters. */
  pedroToSource(x: number, y: number): KPoint;
  /** A project-frame heading to a PathPlanner heading, wrapped to (−180, 180]. */
  rotFromFrame(deg: number): number;
  /** Source field width and height, inches. */
  sourceIn: { x: number; y: number };
  /** A sentence when the two fields differ in size (positions are aligned at the field centers), else null. */
  sizeNote: string | null;
}

const COS = [1, 0, -1, 0];
const SIN = [0, 1, 0, -1];

function positiveOr(v: number | undefined, def: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : def;
}

/**
 * The mapping between PathPlanner's field and the project frame.  `sourceIn` (inches, width and height) overrides
 * opts.sourceFieldSizeIn: a navgrid states its own field size.
 */
export function fieldMap(opts: PPFieldOptions, sourceIn?: { x: number; y: number }): PPFieldMap {
  const S = opts.fieldSizeIn;
  const side = positiveOr(opts.sourceFieldSizeIn, S);
  const W = sourceIn ? positiveOr(sourceIn.x, side) : side;
  const H = sourceIn ? positiveOr(sourceIn.y, side) : side;
  const turn = PP_CORNER_TURN_DEG[opts.originCorner ?? 'redAudience'] ?? 0;
  const q = Math.round(turn / 90) & 3;
  const c = COS[q];
  const s = SIN[q];
  const toPedroIn = (xM: number, yM: number): KPoint => {
    const dx = xM * IN_PER_M - W / 2;
    const dy = yM * IN_PER_M - H / 2;
    return { x: dx * c - dy * s + S / 2, y: dx * s + dy * c + S / 2 };
  };
  const pedroToSource = (x: number, y: number): KPoint => {
    const dx = x - S / 2;
    const dy = y - S / 2;
    return { x: (dx * c + dy * s + W / 2) / IN_PER_M, y: (-dx * s + dy * c + H / 2) / IN_PER_M };
  };
  const differs = Math.abs(W - S) > 0.01 || Math.abs(H - S) > 0.01;
  const fmt = (n: number) => String(Math.round(n * 100) / 100);
  return {
    toPedroIn,
    pedroToSource,
    toFrame: (xM, yM) => {
      const p = toPedroIn(xM, yM);
      return fromPedro(opts.frame, S, p.x, p.y);
    },
    rotToFrame: (deg) => rotationFromPedro(opts.frame, wrapDeg(deg + turn)),
    fromFrame: (x, y) => {
      const p = toPedro(opts.frame, S, x, y);
      return pedroToSource(p.x, p.y);
    },
    rotFromFrame: (deg) => wrapDeg(rotationToPedro(opts.frame, deg) - turn),
    sourceIn: { x: W, y: H },
    sizeNote: differs
      ? `The PathPlanner field (${fmt(W)} by ${fmt(H)} in) and this project's field (${fmt(S)} in) differ in size; positions were aligned at the field centers.`
      : null,
  };
}

// ------------------------------------------------------------------------------------------------ reading helpers

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function objOf(v: unknown, what: string): Obj {
  if (!isObj(v)) throw new InteropError(`${what} is not a JSON object.`);
  return v;
}
function numAt(v: unknown, where: string): number {
  if (!isNum(v)) throw new InteropError(`${where} is not a number.`);
  return v;
}
function numOr(v: unknown, def: number): number {
  return isNum(v) ? v : def;
}
function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function unknownKeys(o: Obj, known: readonly string[]): string[] {
  return Object.keys(o).filter((k) => !known.includes(k));
}

/** Reads a PathPlanner file version ("2025.0", or 1.0 for 2024 files); the line goes in the report. */
function readVersion(o: Obj, report: ImportReport, what: string): void {
  const v = o.version;
  const major = typeof v === 'string' ? v.split('.')[0] : isNum(v) ? String(Math.floor(v)) : '';
  if (major === '2025' || major === '2026') report.converted.push(`${what} version ${String(v)}.`);
  else if (major === '1') report.approximated.push(`${what} version ${String(v)} (PathPlanner 2024) was read with the 2025 field names where they match.`);
  else report.approximated.push(`${what} version ${v === undefined ? '(none)' : String(v)} is not one Kinetic knows; it was read as version 2025.`);
}

function nameFor(raw: string, report: ImportReport, what: string, fallback: string): string {
  const name = sanitizeName(raw, fallback);
  if (name !== raw) report.approximated.push(`${what} "${raw}" was renamed "${name}" (Kinetic file names use letters, digits, spaces, _, ., and -).`);
  return name;
}

// ------------------------------------------------------------------------------------------------ commands

interface CommandContext {
  report: ImportReport;
  /** A PathPlanner path name to its Kinetic file name. */
  pathName: (ppName: string) => string;
  counts: { commands: number; dropped: number };
}

const GROUPS = ['sequential', 'parallel', 'race', 'deadline'] as const;

/** A PathPlanner command ({type, data}) to a Kinetic command node; null (with a report line) when it cannot map. */
function readCommand(v: unknown, where: string, ctx: CommandContext): KCommandNode | null {
  if (!isObj(v)) {
    ctx.counts.dropped++;
    ctx.report.dropped.push(`${where}: not a command object.`);
    return null;
  }
  const type = v.type;
  const data = isObj(v.data) ? v.data : {};
  if (typeof type === 'string' && (GROUPS as readonly string[]).includes(type)) {
    ctx.counts.commands++;
    const children: KCommandNode[] = [];
    list(data.commands).forEach((c, i) => {
      const k = readCommand(c, `${where} step ${i + 1}`, ctx);
      if (k) children.push(k);
    });
    return { type: type as (typeof GROUPS)[number], children };
  }
  switch (type) {
    case 'path': {
      if (typeof data.pathName !== 'string' || !data.pathName) {
        ctx.counts.dropped++;
        ctx.report.dropped.push(`${where}: a path step with no path name.`);
        return null;
      }
      ctx.counts.commands++;
      return { type: 'path', path: ctx.pathName(data.pathName) };
    }
    case 'named': {
      if (typeof data.name !== 'string' || !data.name) {
        ctx.counts.dropped++;
        ctx.report.dropped.push(`${where}: a named command with no name.`);
        return null;
      }
      ctx.counts.commands++;
      return { type: 'named', name: data.name };
    }
    case 'wait': {
      const s = numOr(data.waitTime, 0);
      ctx.counts.commands++;
      if (s < 0) ctx.report.approximated.push(`${where}: a negative wait (${s} s) became 0 s.`);
      return { type: 'wait', seconds: Math.max(0, s) };
    }
    default:
      ctx.counts.dropped++;
      ctx.report.dropped.push(`${where}: the command type "${String(type)}" has no Kinetic equivalent.`);
      return null;
  }
}

// ------------------------------------------------------------------------------------------------ .path

export interface PPPathImportOptions extends PPFieldOptions {
  /** The Kinetic path name (the PathPlanner file name without ".path"; a path file has no name inside). */
  name: string;
}

export interface PPPathImport {
  kpath: KPath;
  report: ImportReport;
  /** batteryScale suggested by globalConstraints.nominalVoltage (V / 12, 0.5 to 1), or null; never applied here. */
  batteryScale: number | null;
}

const PATH_KEYS = [
  'version', 'waypoints', 'rotationTargets', 'constraintZones', 'pointTowardsZones', 'eventMarkers', 'globalConstraints',
  'goalEndState', 'reversed', 'folder', 'idealStartingState', 'useDefaultConstraints', 'previewStartingState',
] as const;
const CONSTRAINT_KEYS = ['maxVelocity', 'maxAcceleration', 'maxAngularVelocity', 'maxAngularAcceleration', 'nominalVoltage', 'unlimited'] as const;

/** PathPlanner constraints (m/s, m/s², deg/s, deg/s²) to Kinetic's (in/s, in/s², deg/s, deg/s²). */
function readConstraints(v: unknown, fallback: KConstraints, where: string, report: ImportReport): { c: KConstraints; volts: number | null } {
  if (!isObj(v)) return { c: { ...fallback }, volts: null };
  const posOr = (x: unknown, def: number, conv: number) => (isNum(x) && x > 0 ? r4(x * conv) : def);
  const c: KConstraints = {
    maxVelIn: posOr(v.maxVelocity, fallback.maxVelIn, IN_PER_M),
    maxAccIn: posOr(v.maxAcceleration, fallback.maxAccIn, IN_PER_M),
    maxDecIn: null,
    maxAngVelDeg: posOr(v.maxAngularVelocity, fallback.maxAngVelDeg, 1),
    maxAngAccDeg: posOr(v.maxAngularAcceleration, fallback.maxAngAccDeg, 1),
    maxCentripetalIn: null,
    unlimited: v.unlimited === true,
  };
  for (const k of CONSTRAINT_KEYS.slice(0, 4)) {
    const x = v[k];
    if (x !== undefined && !(isNum(x) && x > 0)) report.approximated.push(`${where}: ${k} was not a positive number; Kinetic's default was used.`);
  }
  for (const k of unknownKeys(v, CONSTRAINT_KEYS)) report.dropped.push(`${where}: "${k}" has no Kinetic equivalent.`);
  return { c, volts: isNum(v.nominalVoltage) && v.nominalVoltage > 0 ? v.nominalVoltage : null };
}

function readMotion(v: unknown, m: PPFieldMap, where: string, report: ImportReport): KMotionState {
  if (!isObj(v)) return { velocityIn: 0, rotationDeg: 0 };
  // 2024 files also carry rotateFast here (2025 dropped it); Kinetic has no equivalent
  for (const k of unknownKeys(v, ['velocity', 'rotation'])) report.dropped.push(`${where}: "${k}" has no Kinetic equivalent.`);
  return { velocityIn: r4(Math.max(0, numOr(v.velocity, 0)) * IN_PER_M), rotationDeg: r4(m.rotToFrame(numOr(v.rotation, 0))) };
}

/** A PathPlanner `.path` object to a `.kpath` (passes normalizePath unchanged). */
export function importPath(json: unknown, opts: PPPathImportOptions): PPPathImport {
  const o = objOf(json, 'The PathPlanner path file');
  const report = emptyReport();
  const m = fieldMap(opts);
  readVersion(o, report, 'Path file');
  if (m.sizeNote) report.approximated.push(m.sizeNote);
  const name = nameFor(opts.name, report, 'The path', 'Imported path');
  const pt = (v: unknown, where: string): KPoint => {
    const p = objOf(v, where);
    const q = m.toFrame(numAt(p.x, `${where} x`), numAt(p.y, `${where} y`));
    return { x: r4(q.x), y: r4(q.y) };
  };

  const wps = list(o.waypoints);
  if (wps.length < 2) throw new InteropError('The PathPlanner path needs at least two waypoints.');
  let locked = 0;
  let linked = 0;
  const waypoints: KWaypoint[] = wps.map((w, i) => {
    const where = `Waypoint ${i + 1}`;
    const wo = objOf(w, where);
    const last = i === wps.length - 1;
    const wp: KWaypoint = {
      anchor: pt(wo.anchor, `${where} anchor`),
      prevControl: i === 0 || wo.prevControl == null ? null : pt(wo.prevControl, `${where} prevControl`),
      nextControl: last || wo.nextControl == null ? null : pt(wo.nextControl, `${where} nextControl`),
    };
    if (typeof wo.linkedName === 'string' && wo.linkedName) {
      wp.linkedName = wo.linkedName;
      linked++;
    }
    if (wo.isLocked === true) {
      wp.locked = true;
      locked++;
    }
    for (const k of unknownKeys(wo, ['anchor', 'prevControl', 'nextControl', 'isLocked', 'linkedName'])) report.dropped.push(`${where}: "${k}" has no Kinetic equivalent.`);
    return wp;
  });
  report.converted.push(`${plural(waypoints.length, 'waypoint')} (meters to inches).`);
  if (locked) report.converted.push(`${plural(locked, 'locked waypoint')} (isLocked to locked).`);
  if (linked) report.converted.push(`${plural(linked, 'linked waypoint')} (linkedName kept).`);

  const rotationTargets: KRotationTarget[] = [];
  list(o.rotationTargets).forEach((r, i) => {
    const where = `Rotation target ${i + 1}`;
    const ro = objOf(r, where);
    rotationTargets.push({ t: numAt(ro.waypointRelativePos, `${where} waypointRelativePos`), rotationDeg: r4(m.rotToFrame(numAt(ro.rotationDegrees, `${where} rotationDegrees`))) });
    for (const k of unknownKeys(ro, ['waypointRelativePos', 'rotationDegrees'])) report.dropped.push(`${where}: "${k}" has no Kinetic equivalent.`);
  });
  if (rotationTargets.length) report.converted.push(`${plural(rotationTargets.length, 'rotation target')} (waypointRelativePos to t, rotationDegrees to rotationDeg).`);

  const g = readConstraints(o.globalConstraints, defaultConstraints(), 'Global constraints', report);
  const globalConstraints = g.c;
  if (isObj(o.globalConstraints)) report.converted.push('Global constraints (m/s to in/s; degrees kept).');
  let batteryScale: number | null = null;
  if (g.volts !== null) {
    batteryScale = batteryScaleFor(g.volts);
    if (g.volts === PP_NOMINAL_VOLTS) report.converted.push('nominalVoltage 12 V matches batteryScale 1.');
    else
      report.approximated.push(
        `nominalVoltage ${g.volts} V suggests batteryScale ${Math.round(batteryScale * 1000) / 1000} (V / 12, limited to the range 0.5 to 1); the project's batteryScale was not changed.`,
      );
  }

  const constraintZones: KConstraintZone[] = [];
  list(o.constraintZones).forEach((z, i) => {
    const where = `Constraint zone ${i + 1}`;
    const zo = objOf(z, where);
    const zc = readConstraints(zo.constraints, globalConstraints, where, report);
    if (zc.volts !== null && zc.volts !== g.volts) report.dropped.push(`${where}: its own nominalVoltage (${zc.volts} V); Kinetic has one batteryScale per project.`);
    constraintZones.push({
      name: typeof zo.name === 'string' ? zo.name : '',
      minT: numAt(zo.minWaypointRelativePos, `${where} minWaypointRelativePos`),
      maxT: numAt(zo.maxWaypointRelativePos, `${where} maxWaypointRelativePos`),
      constraints: zc.c,
    });
    for (const k of unknownKeys(zo, ['name', 'minWaypointRelativePos', 'maxWaypointRelativePos', 'constraints'])) report.dropped.push(`${where}: "${k}" has no Kinetic equivalent.`);
  });
  if (constraintZones.length) report.converted.push(`${plural(constraintZones.length, 'constraint zone')}.`);

  const pointTowardsZones: KPointTowardsZone[] = [];
  list(o.pointTowardsZones).forEach((z, i) => {
    const where = `Point-towards zone ${i + 1}`;
    const zo = objOf(z, where);
    const p = pt(zo.fieldPosition, `${where} fieldPosition`);
    pointTowardsZones.push({
      name: typeof zo.name === 'string' ? zo.name : '',
      minT: numAt(zo.minWaypointRelativePos, `${where} minWaypointRelativePos`),
      maxT: numAt(zo.maxWaypointRelativePos, `${where} maxWaypointRelativePos`),
      x: p.x,
      y: p.y,
      offsetDeg: numOr(zo.rotationOffset, 0),
    });
    for (const k of unknownKeys(zo, ['name', 'fieldPosition', 'rotationOffset', 'minWaypointRelativePos', 'maxWaypointRelativePos'])) report.dropped.push(`${where}: "${k}" has no Kinetic equivalent.`);
  });
  if (pointTowardsZones.length) report.converted.push(`${plural(pointTowardsZones.length, 'point-towards zone')}.`);

  const ctx: CommandContext = { report, pathName: (n) => nameFor(n, report, 'The path', 'Imported path'), counts: { commands: 0, dropped: 0 } };
  const eventMarkers: KEventMarker[] = [];
  list(o.eventMarkers).forEach((e, i) => {
    const where = `Event marker ${i + 1}`;
    const eo = objOf(e, where);
    const em: KEventMarker = {
      name: typeof eo.name === 'string' ? eo.name : '',
      t: numAt(eo.waypointRelativePos, `${where} waypointRelativePos`),
      command: eo.command == null ? null : readCommand(eo.command, `${where} command`, ctx),
    };
    if (isNum(eo.endWaypointRelativePos)) em.endT = eo.endWaypointRelativePos;
    eventMarkers.push(em);
    for (const k of unknownKeys(eo, ['name', 'waypointRelativePos', 'endWaypointRelativePos', 'command'])) report.dropped.push(`${where}: "${k}" has no Kinetic equivalent.`);
  });
  if (eventMarkers.length) report.converted.push(`${plural(eventMarkers.length, 'event marker')} (waypointRelativePos to t, endWaypointRelativePos to endT).`);

  let idealStartingState = readMotion(o.idealStartingState, m, 'Ideal starting state', report);
  if (!isObj(o.idealStartingState) && isObj(o.previewStartingState)) {
    idealStartingState = { velocityIn: 0, rotationDeg: r4(m.rotToFrame(numOr(o.previewStartingState.rotation, 0))) };
    report.approximated.push('previewStartingState (PathPlanner 2024) became the ideal starting state with a speed of 0.');
  }
  const goalEndState = readMotion(o.goalEndState, m, 'Goal end state', report);
  report.converted.push('Starting and end states (m/s to in/s; headings mapped to the project frame).');

  const kpath: KPath = {
    version: 1,
    name,
    frame: opts.frame,
    waypoints,
    rotationTargets,
    eventMarkers,
    constraintZones,
    pointTowardsZones,
    globalConstraints,
    useDefaultConstraints: o.useDefaultConstraints !== false,
    idealStartingState,
    goalEndState,
    reversed: o.reversed === true,
  };
  if (typeof o.folder === 'string' && o.folder) {
    kpath.folder = o.folder;
    report.converted.push(`Folder "${o.folder}".`);
  }
  for (const k of unknownKeys(o, PATH_KEYS)) report.dropped.push(`"${k}" has no Kinetic equivalent.`);
  return { kpath, report, batteryScale };
}

// ------------------------------------------------------------------------------------------------ .auto

export interface PPAutoImportOptions extends Partial<PPFieldOptions> {
  /** The Kinetic auto name (the PathPlanner file name without ".auto"). */
  name: string;
  /**
   * PathPlanner path name to the Kinetic path name it was saved under (the import dialog renames taken names); a name
   * not in the map goes through sanitizeName.
   */
  pathNames?: Record<string, string>;
}

export interface PPAutoImport {
  kauto: KAuto;
  report: ImportReport;
  /** choreoAuto: true; its path steps name Choreo .traj files (the Choreo importer handles them, item 11 S5). */
  choreoAuto: boolean;
  /** The Kinetic path names the auto uses, in first-use order. */
  pathRefs: string[];
}

const AUTO_KEYS = ['version', 'command', 'resetOdom', 'folder', 'choreoAuto', 'startingPose'] as const;

/** A PathPlanner `.auto` object to a `.kauto` (passes normalizeAuto unchanged). */
export function importAuto(json: unknown, opts: PPAutoImportOptions): PPAutoImport {
  const o = objOf(json, 'The PathPlanner auto file');
  const report = emptyReport();
  readVersion(o, report, 'Auto file');
  const name = nameFor(opts.name, report, 'The auto', 'Imported auto');
  const pathRefs: string[] = [];
  const renamed = new Map<string, string>();
  const ctx: CommandContext = {
    report,
    counts: { commands: 0, dropped: 0 },
    pathName: (pp) => {
      const mapped = opts.pathNames?.[pp];
      let k: string;
      if (typeof mapped === 'string' && mapped) k = mapped;
      else if (renamed.has(pp)) k = renamed.get(pp)!;
      else {
        k = nameFor(pp, report, 'The path', 'Imported path');
        renamed.set(pp, k);
      }
      if (!pathRefs.includes(k)) pathRefs.push(k);
      return k;
    },
  };
  let command: KCommandNode = { type: 'sequential', children: [] };
  if (o.command != null) {
    const c = readCommand(o.command, 'The root command', ctx);
    if (c && c.type === 'sequential') command = c;
    else if (c) {
      command = { type: 'sequential', children: [c] };
      report.approximated.push('The root command was not a sequential group; it was wrapped in one.');
    }
  }
  if (ctx.counts.commands) report.converted.push(`${plural(ctx.counts.commands, 'command')} (sequential, parallel, race, deadline, path, wait, and named map one to one; waitTime to seconds).`);

  const resetPose = o.resetOdom !== false;
  if (typeof o.resetOdom === 'boolean') report.converted.push(`resetOdom to resetPose (${resetPose}).`);

  let startingPose: KPose | null = null;
  if (isObj(o.startingPose)) {
    const pos = isObj(o.startingPose.position) ? o.startingPose.position : null;
    if (pos && isNum(pos.x) && isNum(pos.y) && opts.frame && isNum(opts.fieldSizeIn)) {
      const m = fieldMap(opts as PPFieldOptions);
      const p = m.toFrame(pos.x, pos.y);
      startingPose = { x: r4(p.x), y: r4(p.y), rotationDeg: r4(m.rotToFrame(numOr(o.startingPose.rotation, 0))) };
      report.converted.push('startingPose (PathPlanner 2024) to startingPose.');
    } else report.dropped.push('startingPose (PathPlanner 2024): no field mapping was given, so the auto starts at its first path.');
  }

  const choreoAuto = o.choreoAuto === true;
  if (choreoAuto)
    report.approximated.push('This auto uses Choreo trajectories (choreoAuto): its path steps name Choreo .traj files, which the Choreo importer converts.');

  const kauto: KAuto = { version: 1, name, startingPose, resetPose, command };
  if (typeof o.folder === 'string' && o.folder) {
    kauto.folder = o.folder;
    report.converted.push(`Folder "${o.folder}".`);
  }
  for (const k of unknownKeys(o, AUTO_KEYS)) report.dropped.push(`"${k}" has no Kinetic equivalent.`);
  return { kauto, report, choreoAuto, pathRefs };
}

// ------------------------------------------------------------------------------------------------ settings.json

export interface PPSettingsImportOptions {
  /** The robot block the values go into (default defaultRobot()); everything the file does not set is kept. */
  base?: KRobotConfig;
}

export interface PPSettingsImport {
  robot: KRobotConfig;
  /** The project's defaultConstraints from defaultMax*, or null when the file has none. */
  constraints: KConstraints | null;
  /** holonomicMode, or null when absent. */
  holonomic: boolean | null;
  /** batteryScale suggested by defaultNominalVoltage, or null; never applied here. */
  batteryScale: number | null;
  report: ImportReport;
}

const MODULES = ['fl', 'fr', 'bl', 'br'] as const;
/** Keys PathPlanner's editor keeps for itself (folders, drawn robot features); nothing to carry over. */
const EDITOR_ONLY_KEYS = ['pathFolders', 'autoFolders', 'robotFeatures'] as const;
const SETTINGS_KEYS = [
  'robotWidth', 'robotLength', 'holonomicMode', 'defaultMaxVel', 'defaultMaxAccel', 'defaultMaxAngVel', 'defaultMaxAngAccel',
  'defaultNominalVoltage', 'robotMass', 'robotMOI', 'robotTrackwidth', 'driveWheelRadius', 'driveGearing', 'maxDriveSpeed',
  'driveMotorType', 'driveCurrentLimit', 'wheelCOF', 'bumperOffsetX', 'bumperOffsetY',
  ...MODULES.flatMap((k) => [`${k}ModuleX`, `${k}ModuleY`]),
  ...EDITOR_ONLY_KEYS,
];

/** PathPlanner `settings.json` to the Kinetic `robot` block (keys of model.ts ROBOT_KEYS) and project defaults. */
export function importSettings(json: unknown, opts: PPSettingsImportOptions = {}): PPSettingsImport {
  const o = objOf(json, 'The PathPlanner settings file');
  const report = emptyReport();
  const base = opts.base ?? defaultRobot();
  const robot: KRobotConfig = JSON.parse(JSON.stringify(base));
  const prov: Record<string, Provenance> = { ...(base.provenance ?? {}) };
  let typed = 0;
  const set = <K extends keyof KRobotConfig>(key: K, value: KRobotConfig[K], line: string) => {
    robot[key] = value;
    prov[key as string] = 'typed';
    typed++;
    report.converted.push(line);
  };
  const pos = (k: string): number | null => (isNum(o[k]) && (o[k] as number) > 0 ? (o[k] as number) : null);
  const bad = (k: string) => {
    if (o[k] !== undefined && o[k] !== null && pos(k) === null) report.dropped.push(`${k} was not a positive number.`);
  };

  // size: PathPlanner's robotWidth and robotLength are the bumper size
  const w = pos('robotWidth');
  const l = pos('robotLength');
  if (w !== null) set('widthIn', r4(w * IN_PER_M), `robotWidth to widthIn (${r4(w * IN_PER_M)} in, the bumper size).`);
  if (l !== null) set('lengthIn', r4(l * IN_PER_M), `robotLength to lengthIn (${r4(l * IN_PER_M)} in, the bumper size).`);
  if (w !== null || l !== null) {
    if (robot.bumperIn !== 0) report.approximated.push(`bumperIn was ${robot.bumperIn} in and is now 0: PathPlanner's robot size already includes the bumpers.`);
    robot.bumperIn = 0;
  }
  bad('robotWidth');
  bad('robotLength');

  const mass = pos('robotMass');
  if (mass !== null) set('massLb', r4(mass * LB_PER_KG), `robotMass to massLb (${r4(mass * LB_PER_KG)} lb).`);
  bad('robotMass');
  const moi = pos('robotMOI');
  if (moi !== null) set('moiLbIn2', r4(moi * LBIN2_PER_KGM2), `robotMOI to moiLbIn2 (${r4(moi * LBIN2_PER_KGM2)} lb·in²).`);
  bad('robotMOI');
  const radius = pos('driveWheelRadius');
  if (radius !== null) set('wheelDiameterIn', r4(2 * radius * IN_PER_M), `driveWheelRadius to wheelDiameterIn (${r4(2 * radius * IN_PER_M)} in).`);
  bad('driveWheelRadius');
  const vmax = pos('maxDriveSpeed');
  if (vmax !== null) set('maxWheelSpeedIn', r4(vmax * IN_PER_M), `maxDriveSpeed to maxWheelSpeedIn (${r4(vmax * IN_PER_M)} in/s).`);
  bad('maxDriveSpeed');

  // motor: gearRatio and rpm, both or neither
  const gearing = pos('driveGearing');
  const ppMotor = pathPlannerMotor(o.driveMotorType);
  if (gearing !== null) {
    if (ppMotor) {
      set('motor', { rpm: ppMotor.freeRpm, gearRatio: r4(gearing) }, `driveGearing to motor.gearRatio (${r4(gearing)}).`);
      report.approximated.push(
        `motor.rpm is ${ppMotor.freeRpm}, the free speed of PathPlanner's "${ppMotor.name}" (WPILib's motor data), so the wheel speed matches PathPlanner's model, not an FTC motor's.`,
      );
      report.dropped.push(`driveMotorType "${ppMotor.name}": Kinetic projects have no physics block yet, so only its free speed was used.`);
    } else {
      const dIn = robot.wheelDiameterIn;
      const vIn = robot.maxWheelSpeedIn;
      const rpm = r4((vIn * 60 * gearing) / (Math.PI * dIn));
      set('motor', { rpm, gearRatio: r4(gearing) }, `driveGearing to motor.gearRatio (${r4(gearing)}).`);
      report.approximated.push(
        `motor.rpm (${rpm}) was worked out from maxWheelSpeedIn, the wheel diameter, and the gearing, because the motor type ${o.driveMotorType === undefined ? 'is missing' : `"${String(o.driveMotorType)}" is not one of PathPlanner's 8`}.`,
      );
    }
  } else {
    bad('driveGearing');
    if (o.driveMotorType !== undefined) report.dropped.push('driveMotorType: with no driveGearing, the motor (rpm and gearRatio, both or neither) was left as it was.');
  }

  // drive geometry
  const holonomic = typeof o.holonomicMode === 'boolean' ? o.holonomicMode : null;
  if (holonomic === false) {
    if (robot.drivetrain !== 'tank') report.converted.push('holonomicMode false: the drivetrain is now tank.');
    robot.drivetrain = 'tank';
    const tw = pos('robotTrackwidth');
    if (tw !== null) set('trackWidthIn', r4(tw * IN_PER_M), `robotTrackwidth to trackWidthIn (${r4(tw * IN_PER_M)} in).`);
    bad('robotTrackwidth');
    if (MODULES.some((k) => o[`${k}ModuleX`] !== undefined || o[`${k}ModuleY`] !== undefined))
      report.dropped.push('Module offsets: PathPlanner uses them only for a holonomic drive; robotTrackwidth was used.');
  } else {
    if (holonomic === true && robot.drivetrain === 'tank') {
      robot.drivetrain = 'mecanum';
      report.approximated.push('holonomicMode true: PathPlanner does not say which holonomic drive, so the drivetrain is now mecanum; change it in Project settings > Robot if it is not.');
    } else if (holonomic === true) report.converted.push(`holonomicMode true: the ${robot.drivetrain} drivetrain was kept.`);
    const mods = MODULES.map((k) => ({ x: o[`${k}ModuleX`], y: o[`${k}ModuleY`] })).filter((p): p is { x: number; y: number } => isNum(p.x) && isNum(p.y));
    if (mods.length) {
      const ax = mods.map((p) => Math.abs(p.x));
      const ay = mods.map((p) => Math.abs(p.y));
      const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
      set('trackWidthIn', r4(2 * avg(ay) * IN_PER_M), `Module offsets to trackWidthIn (${r4(2 * avg(ay) * IN_PER_M)} in, 2 × |y|).`);
      set('wheelbaseIn', r4(2 * avg(ax) * IN_PER_M), `Module offsets to wheelbaseIn (${r4(2 * avg(ax) * IN_PER_M)} in, 2 × |x|).`);
      const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
      if (mods.length < 4 || spread(ax) > 0.001 || spread(ay) > 0.001)
        report.approximated.push('The module offsets are not a centered rectangle; trackWidthIn and wheelbaseIn use the average distances.');
    }
    if (o.robotTrackwidth !== undefined)
      report.dropped.push(`robotTrackwidth: PathPlanner uses it only for a differential drive${mods.length ? '; the module offsets were used' : ''}.`);
  }

  // bumper offset to tracking offset (sign convention UNVERIFIED, INTEROP-SPEC §6.7)
  if (isNum(o.bumperOffsetX) || isNum(o.bumperOffsetY)) {
    const xIn = r4(numOr(o.bumperOffsetX, 0) * IN_PER_M);
    const yIn = r4(numOr(o.bumperOffsetY, 0) * IN_PER_M);
    robot.trackingOffset = { xIn, yIn };
    prov.trackingOffset = 'typed';
    typed++;
    if (xIn === 0 && yIn === 0) report.converted.push('bumperOffsetX and bumperOffsetY (0) to trackingOffset.');
    else
      report.approximated.push(
        `bumperOffsetX and bumperOffsetY to trackingOffset (${xIn}, ${yIn} in) with the same signs; whether PathPlanner's sign matches Kinetic's is not confirmed, so check the robot outline on the field.`,
      );
  }

  // project defaults
  let constraints: KConstraints | null = null;
  const dk = ['defaultMaxVel', 'defaultMaxAccel', 'defaultMaxAngVel', 'defaultMaxAngAccel'] as const;
  if (dk.some((k) => o[k] !== undefined)) {
    const d = defaultConstraints();
    constraints = {
      ...d,
      maxVelIn: pos('defaultMaxVel') !== null ? r4(pos('defaultMaxVel')! * IN_PER_M) : d.maxVelIn,
      maxAccIn: pos('defaultMaxAccel') !== null ? r4(pos('defaultMaxAccel')! * IN_PER_M) : d.maxAccIn,
      maxAngVelDeg: pos('defaultMaxAngVel') ?? d.maxAngVelDeg,
      maxAngAccDeg: pos('defaultMaxAngAccel') ?? d.maxAngAccDeg,
    };
    report.converted.push('defaultMaxVel, defaultMaxAccel, defaultMaxAngVel, and defaultMaxAngAccel to the project defaultConstraints (m/s to in/s).');
    for (const k of dk) if (pos(k) === null) report.approximated.push(`${k} was missing or not positive; Kinetic's default was used.`);
  }
  let batteryScale: number | null = null;
  const volts = pos('defaultNominalVoltage');
  if (volts !== null) {
    batteryScale = batteryScaleFor(volts);
    if (volts === PP_NOMINAL_VOLTS) report.converted.push('defaultNominalVoltage 12 V matches batteryScale 1.');
    else
      report.approximated.push(
        `defaultNominalVoltage ${volts} V suggests batteryScale ${Math.round(batteryScale * 1000) / 1000} (V / 12, limited to the range 0.5 to 1); the project's batteryScale was not changed.`,
      );
  }

  // no Kinetic home for these yet (the proposed physics block, AUTO-BUILDER-SPEC)
  if (o.wheelCOF !== undefined) report.dropped.push('wheelCOF (wheel friction): Kinetic projects have no physics block yet.');
  if (o.driveCurrentLimit !== undefined) report.dropped.push('driveCurrentLimit: Kinetic projects have no physics block yet.');
  for (const k of EDITOR_ONLY_KEYS) if (o[k] !== undefined) report.dropped.push(`${k}: used only by PathPlanner's editor.`);
  for (const k of unknownKeys(o, SETTINGS_KEYS)) report.dropped.push(`"${k}" has no Kinetic equivalent.`);

  if (typed) {
    robot.provenance = prov;
    report.converted.push(`${plural(typed, 'robot value')} marked "typed" (entered in PathPlanner, not measured on the robot).`);
  }
  return { robot, constraints, holonomic, batteryScale, report };
}

// ------------------------------------------------------------------------------------------------ navgrid.json

/** One blocked rectangle of grid cells: columns col to col + w − 1, rows row to row + h − 1. */
export interface CellRect {
  col: number;
  row: number;
  w: number;
  h: number;
}

/**
 * Merges blocked cells (grid[row][col] === true) into rectangles: each row's runs of blocked cells, then runs with the
 * same columns in consecutive rows, into one rectangle.  Every blocked cell is in exactly one rectangle.  Sorted by row,
 * then column.
 */
export function mergeCells(grid: readonly (readonly unknown[])[]): CellRect[] {
  const out: CellRect[] = [];
  let open = new Map<string, CellRect>();
  grid.forEach((rowCells, row) => {
    const next = new Map<string, CellRect>();
    const cells = Array.isArray(rowCells) ? rowCells : [];
    let c = 0;
    while (c < cells.length) {
      if (cells[c] !== true) {
        c++;
        continue;
      }
      const c0 = c;
      while (c < cells.length && cells[c] === true) c++;
      const key = `${c0}:${c}`;
      const prev = open.get(key);
      if (prev) {
        prev.h++;
        next.set(key, prev);
        open.delete(key);
      } else next.set(key, { col: c0, row, w: c - c0, h: 1 });
    }
    for (const r of open.values()) out.push(r);
    open = next;
  });
  for (const r of open.values()) out.push(r);
  return out.sort((a, b) => a.row - b.row || a.col - b.col);
}

export interface PPNavgridImport {
  keepOuts: KKeepOut[];
  report: ImportReport;
}

/** PathPlanner `navgrid.json` to keep-outs (merged rectangles, marginIn 0), in the project frame. */
export function importNavgrid(json: unknown, opts: PPFieldOptions): PPNavgridImport {
  const o = objOf(json, 'The PathPlanner navgrid file');
  const report = emptyReport();
  const ns = o.nodeSizeMeters;
  if (!isNum(ns) || ns <= 0) throw new InteropError('The navgrid has no positive nodeSizeMeters.');
  if (!Array.isArray(o.grid)) throw new InteropError('The navgrid has no grid.');
  const fs = isObj(o.field_size) ? o.field_size : null;
  const src = fs && isNum(fs.x) && fs.x > 0 && isNum(fs.y) && fs.y > 0 ? { x: fs.x * IN_PER_M, y: fs.y * IN_PER_M } : undefined;
  if (!src) report.approximated.push('The navgrid has no field_size; the source field size option was used.');
  else if (opts.sourceFieldSizeIn && (Math.abs(src.x - opts.sourceFieldSizeIn) > 0.01 || Math.abs(src.y - opts.sourceFieldSizeIn) > 0.01))
    report.converted.push('The navgrid states its own field_size, which was used instead of the source field size option.');
  const m = fieldMap(opts, src);
  if (m.sizeNote) report.approximated.push(m.sizeNote);
  const S = opts.fieldSizeIn;
  const rects = mergeCells(o.grid as unknown[][]);
  const keepOuts: KKeepOut[] = [];
  let outside = 0;
  let clipped = 0;
  let cells = 0;
  for (const r of rects) {
    cells += r.w * r.h;
    const a = m.toPedroIn(r.col * ns, r.row * ns);
    const b = m.toPedroIn((r.col + r.w) * ns, (r.row + r.h) * ns);
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    const cx0 = Math.max(0, x0);
    const cx1 = Math.min(S, x1);
    const cy0 = Math.max(0, y0);
    const cy1 = Math.min(S, y1);
    if (cx1 - cx0 < 1e-6 || cy1 - cy0 < 1e-6) {
      outside++;
      continue;
    }
    if (cx0 > x0 + 1e-6 || cx1 < x1 - 1e-6 || cy0 > y0 + 1e-6 || cy1 < y1 - 1e-6) clipped++;
    const p = fromPedro(opts.frame, S, cx0, cy0);
    const q = fromPedro(opts.frame, S, cx1, cy1);
    const i = keepOuts.length + 1;
    keepOuts.push({
      id: `pathplanner-${i}`,
      name: `PathPlanner area ${i}`,
      shape: {
        type: 'rect',
        cx: r4((p.x + q.x) / 2),
        cy: r4((p.y + q.y) / 2),
        w: r4(Math.abs(q.x - p.x)),
        h: r4(Math.abs(q.y - p.y)),
        rotationDeg: 0,
      },
      marginIn: 0,
      alliance: 'both',
      autoOnly: false,
      enabled: true,
    });
  }
  report.converted.push(`${plural(cells, 'blocked cell')} merged into ${plural(keepOuts.length, 'no-go area')} (rectangles, margin 0).`);
  if (keepOuts.length)
    report.approximated.push(
      "PathPlanner's pathfinder treats the robot as a point, so a navgrid's blocked cells usually include a robot-size border; Kinetic adds the robot size again when it checks paths. Shrink these areas if paths look too cautious.",
    );
  if (clipped) report.approximated.push(`${plural(clipped, 'area')} reached past this project's field and ${clipped === 1 ? 'was' : 'were'} cut at the wall.`);
  if (outside) report.dropped.push(`${plural(outside, 'area')} lay outside this project's field.`);
  for (const k of unknownKeys(o, ['field_size', 'nodeSizeMeters', 'grid'])) report.dropped.push(`"${k}" has no Kinetic equivalent.`);
  return { keepOuts, report };
}
