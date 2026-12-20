// Choreo import converters (INTEROP-SPEC §6.7, item 11 S3): a Choreo project (`.chor`) to Kinetic's `robot` block, and a
// Choreo trajectory (`.traj`) to `.kpath` files (one per split) plus, for a split trajectory, a sequential `.kauto`.  Each
// comes with a report of what was converted, approximated, and dropped.  Import only (Choreo solves its own
// trajectories, so there is no export: INTEROP-SPEC §2.2).  Pure: no DOM, no I/O (node --test runs it by type stripping,
// so erasable TypeScript only).
//
// File-format facts only (INTEROP-SPEC D10): member names and units from Choreo's published file format and docs
// (https://choreo.autos/document-settings/robot-configuration/, https://github.com/SleipnirGroup/Choreo).  No Choreo
// file or code is copied; the tests use Kinetic's own synthetic files.
//
// Conventions:
//  - Choreo values are SI.  In a `.chor`, each config value is an expression {exp, val} and only `val` (the SI number) is
//    read.  vmax is the motor's top speed in rad/s (× 60 / 2π gives rpm), gearing is motor turns per wheel turn.
//  - Choreo positions are meters from its field origin with headings in radians counterclockwise from +x; the field
//    mapping (source field size, origin corner) is PathPlanner's (pathplanner.ts fieldMap), so the dialog asks the
//    same two questions for both tools.
//  - A `.traj` becomes either a read-only sampled path (item 11 plan C2: the samples, thinned to the tolerance, as
//    waypoints, every waypoint locked, plus `source: {tool: 'choreo', file, sampled: true}`) or a path re-fitted to as few
//    editable anchors as the tolerance allows (refit.ts).  Either way the report states the largest distance between a
//    Choreo sample and the Kinetic path.
//  - Kinetic times every path again with its own generator, so the speed limits come from Choreo's fastest sample.
//  - Choreo models swerve and differential drives.  Whether its swerve model fits a mecanum or X-drive robot is
//    UNVERIFIED (INTEROP-SPEC §6.7), so a mecanum or X-drive project gets a warning.
//  - The file version is checked: versions 1 and 2 are read, anything else is refused with a plain message (the NullFTC
//    fork's version is UNVERIFIED).
import type { DrivetrainType, KAuto, KCommandNode, KConstraints, KEventMarker, KPoint, KRobotConfig, KRotationTarget, Provenance } from '@shared/protocol';
import { defaultConstraints, defaultRobot, motorWheelSpeedIn, sanitizeName } from '../model.ts';
import { shortestDeltaDeg, wrapDeg } from '../math/trajectory.ts';
import { listText } from '../../lib/text.ts';
import { IN_PER_M, LB_PER_KG, LBIN2_PER_KGM2, fieldMap, r4, type PPFieldOptions } from './pathplanner.ts';
import { emptyReport, InteropError, plural, type ImportReport } from './report.ts';
import {
  DEFAULT_MAX_REFIT_WAYPOINTS, DEFAULT_REFIT_TOLERANCE_IN, fitCurve, sampleTangents, waypointsOf, type KPathWithSource, type PathSource,
} from './refit.ts';

export type { PathSource } from './refit.ts';

// ------------------------------------------------------------------------------------------------ facts

/** The Choreo file versions Kinetic reads (INTEROP-SPEC §6.7). */
export const CHOREO_VERSIONS: readonly number[] = [1, 2];
/** rad/s to rpm: × 60 / 2π. */
export const RPM_PER_RAD_S = 60 / (2 * Math.PI);
/** Sampled mode: the largest distance between a dropped sample and the path, inches. */
export const SAMPLED_TOLERANCE_IN = 0.1;
/** Re-fit mode: the largest distance between a sample and the re-fitted path, inches. */
export const REFIT_TOLERANCE_IN = DEFAULT_REFIT_TOLERANCE_IN;
/** A sampled path keeps at most this many waypoints (item 11 plan risk 3); the tolerance grows until it fits. */
export const MAX_SAMPLED_WAYPOINTS = 100;
/** A re-fitted path keeps at most this many waypoints (the same cap); past it the report gives the larger deviation. */
export const MAX_REFIT_WAYPOINTS = DEFAULT_MAX_REFIT_WAYPOINTS;
/** Rotation targets keep Kinetic's heading within this many degrees of Choreo's. */
export const HEADING_TOLERANCE_DEG = 2;
/** A part of a trajectory that travels less than this (inches) only turns in place: Kinetic paths have to travel. */
export const MIN_TRAVEL_IN = 0.5;

/** The warning for a mecanum or X-drive project (Choreo's mecanum model is UNVERIFIED). */
export const MECANUM_WARNING =
  "Choreo plans for swerve and differential drives, and whether its swerve model fits a mecanum or X-drive robot is not confirmed: run imported paths in the simulator and at low speed before trusting them on the robot.";

/**
 * The Kinetic path name of split k (0-based) of a trajectory: "<name>.<k>", the name PathPlanner's Choreo autos use.
 * Names are at most 64 characters (model.ts isValidName), so a long name is cut to fit its number.
 */
export function choreoSplitName(name: string, k: number): string {
  return `${name.slice(0, 64 - 1 - String(k).length).replace(/[ .]+$/, '')}.${k}`;
}

/** True for a drivetrain Choreo does not model directly (mecanum, X-drive). */
export function needsMecanumWarning(drivetrain: DrivetrainType | null | undefined): boolean {
  return drivetrain === 'mecanum' || drivetrain === 'xdrive';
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
/** A Choreo expression {exp, val}: the SI number val (a bare number is read as well); null when missing. */
function val(v: unknown): number | null {
  if (isObj(v)) return isNum(v.val) ? v.val : null;
  return isNum(v) ? v : null;
}

/** Reads the file version; versions 1 and 2 pass, anything else is refused. */
function readVersion(o: Obj, report: ImportReport, what: string): number {
  const v = o.version;
  const n = isNum(v) ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  if (CHOREO_VERSIONS.includes(n)) {
    report.converted.push(`${what} version ${n}.`);
    return n;
  }
  if (v === undefined || v === null) throw new InteropError(`The ${what.toLowerCase()} has no version number; Kinetic reads Choreo versions 1 and 2.`);
  const shown = typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v);
  throw new InteropError(`${what} version ${shown} is not one Kinetic reads; Kinetic reads Choreo versions 1 and 2.`);
}

function nameFor(raw: string, report: ImportReport, what: string, fallback: string): string {
  const name = sanitizeName(raw, fallback);
  if (name !== raw) report.approximated.push(`${what} "${raw}" was renamed "${name}" (Kinetic file names use letters, digits, spaces, _, ., and -).`);
  return name;
}

/** A heading rounded to 0.0001° in (−180, 180] (rounding can reach −180, which wraps to 180). */
const deg4 = (d: number): number => wrapDeg(r4(wrapDeg(d)));

const fmt = (n: number, places = 2) => String(Math.round(n * 10 ** places) / 10 ** places);
/** A tolerance or deviation in inches: 3 decimals, or 4 below 0.01 in (so 0.0001 does not read as 0). */
const fmtIn = (n: number) => fmt(n, n > 0 && n < 0.01 ? 4 : 3);

// ------------------------------------------------------------------------------------------------ .chor

export type ChoreoSampleType = 'Swerve' | 'Differential';

export interface ChorImportOptions {
  /** The robot block the values go into (default defaultRobot()); everything the file does not set is kept. */
  base?: KRobotConfig;
}

export interface ChorImport {
  robot: KRobotConfig;
  report: ImportReport;
  /** The project's drive model ("type"), or null when the file does not say. */
  type: ChoreoSampleType | null;
  /** The resulting drivetrain is mecanum or X-drive, which Choreo does not model directly (the report says so). */
  mecanumWarning: boolean;
}

const CHOR_KEYS = ['name', 'version', 'type', 'config', 'variables', 'codegen', 'generationFeatures'] as const;
const CHOR_EDITOR_KEYS = ['name', 'variables', 'codegen', 'generationFeatures'] as const;
const CONFIG_KEYS = ['frontLeft', 'backLeft', 'mass', 'inertia', 'gearing', 'radius', 'vmax', 'tmax', 'cof', 'bumper', 'differentialTrackWidth'] as const;

/** A Choreo `.chor` project to the Kinetic `robot` block (keys of model.ts ROBOT_KEYS). */
export function importChor(json: unknown, opts: ChorImportOptions = {}): ChorImport {
  const o = objOf(json, 'The Choreo project file');
  const report = emptyReport();
  readVersion(o, report, 'Project file');
  const config = objOf(o.config, 'The Choreo project config');
  const base = opts.base ?? defaultRobot();
  const robot: KRobotConfig = JSON.parse(JSON.stringify(base));
  const prov: Record<string, Provenance> = { ...(base.provenance ?? {}) };
  let typed = 0;
  const set = <K extends keyof KRobotConfig>(key: K, value: KRobotConfig[K], line: string, p: Provenance = 'typed') => {
    robot[key] = value;
    prov[key as string] = p;
    if (p === 'typed') typed++;
    report.converted.push(line);
  };
  const pos = (k: string): number | null => {
    const v = val(config[k]);
    return v !== null && v > 0 ? v : null;
  };
  const bad = (k: string) => {
    if (config[k] !== undefined && config[k] !== null && pos(k) === null) report.dropped.push(`${k} was not a positive number.`);
  };

  let type: ChoreoSampleType | null = o.type === 'Swerve' || o.type === 'Differential' ? o.type : null;
  if (type === null) {
    report.approximated.push(
      o.type === undefined ? 'The project does not name its drive type; it was read as a swerve project.' : `The drive type "${String(o.type)}" is not one Kinetic knows; it was read as a swerve project.`,
    );
  }

  // mass and inertia
  const mass = pos('mass');
  if (mass !== null) set('massLb', r4(mass * LB_PER_KG), `mass to massLb (${r4(mass * LB_PER_KG)} lb).`);
  bad('mass');
  const moi = pos('inertia');
  if (moi !== null) set('moiLbIn2', r4(moi * LBIN2_PER_KGM2), `inertia to moiLbIn2 (${r4(moi * LBIN2_PER_KGM2)} lb·in²).`);
  bad('inertia');

  // wheels and motor: gearRatio and rpm, both or neither
  const radius = pos('radius');
  if (radius !== null) set('wheelDiameterIn', r4(2 * radius * IN_PER_M), `radius to wheelDiameterIn (${r4(2 * radius * IN_PER_M)} in).`);
  bad('radius');
  const vmax = pos('vmax');
  const gearing = pos('gearing');
  if (vmax !== null && gearing !== null) {
    const rpm = r4(vmax * RPM_PER_RAD_S);
    set('motor', { rpm, gearRatio: r4(gearing) }, `vmax to motor.rpm (${rpm} rpm, rad/s × 60 / 2π) and gearing to motor.gearRatio (${r4(gearing)}).`);
    const top = r4(motorWheelSpeedIn(rpm, r4(gearing), robot.wheelDiameterIn));
    set(
      'maxWheelSpeedIn',
      top,
      `maxWheelSpeedIn (${top} in/s) was worked out from the motor's top speed, the gearing, and the wheel diameter.`,
      'estimated',
    );
    report.approximated.push(`maxWheelSpeedIn (${top} in/s) is the motor's free speed at the wheel; a loaded robot is slower, so measure it in Drive Tuning.`);
  } else {
    bad('vmax');
    bad('gearing');
    if (vmax !== null || gearing !== null) report.dropped.push(`${vmax !== null ? 'vmax' : 'gearing'}: without ${vmax !== null ? 'gearing' : 'vmax'}, the motor (rpm and gearRatio, both or neither) was left as it was.`);
  }

  // size: Choreo's bumper distances run from the robot center to each bumper edge
  if (isObj(config.bumper)) {
    const b = config.bumper;
    const front = val(b.front);
    const side = val(b.side);
    const back = val(b.back);
    if (front !== null && back !== null && front + back > 0) {
      set('lengthIn', r4((front + back) * IN_PER_M), `bumper front and back to lengthIn (${r4((front + back) * IN_PER_M)} in, the bumper size).`);
      const xIn = r4(((back - front) / 2) * IN_PER_M);
      robot.trackingOffset = { xIn, yIn: robot.trackingOffset?.yIn ?? 0 };
      prov.trackingOffset = 'typed';
      typed++;
      if (xIn === 0) report.converted.push('bumper front and back are equal, so the robot center is the bumper center (trackingOffset.xIn 0).');
      else
        report.converted.push(
          `bumper front and back differ, so trackingOffset.xIn is ${xIn} in: the point Choreo plans for sits ${fmt(Math.abs(xIn))} in ${xIn < 0 ? 'behind' : 'ahead of'} the bumper center.`,
        );
    } else report.dropped.push('bumper front and back: one or both were missing.');
    if (side !== null && side > 0) set('widthIn', r4(2 * side * IN_PER_M), `bumper side to widthIn (${r4(2 * side * IN_PER_M)} in, twice the side distance).`);
    else report.dropped.push('bumper side was missing or not positive.');
    if ((front !== null && back !== null) || side !== null) {
      if (robot.bumperIn !== 0) report.approximated.push(`bumperIn was ${robot.bumperIn} in and is now 0: Choreo's bumper distances already include the bumpers.`);
      robot.bumperIn = 0;
    }
    for (const k of unknownKeys(b, ['front', 'side', 'back'])) report.dropped.push(`bumper "${k}" has no Kinetic equivalent.`);
  }

  // drive geometry and drivetrain
  if (type === 'Differential') {
    if (robot.drivetrain !== 'tank') report.converted.push('type Differential: the drivetrain is now tank.');
    else report.converted.push('type Differential: the tank drivetrain was kept.');
    robot.drivetrain = 'tank';
    const tw = pos('differentialTrackWidth');
    if (tw !== null) set('trackWidthIn', r4(tw * IN_PER_M), `differentialTrackWidth to trackWidthIn (${r4(tw * IN_PER_M)} in).`);
    bad('differentialTrackWidth');
    if (config.frontLeft !== undefined || config.backLeft !== undefined) report.dropped.push('Module positions: Choreo uses them only for a swerve drive; differentialTrackWidth was used.');
  } else {
    if (robot.drivetrain === 'tank') {
      robot.drivetrain = 'swerve';
      report.approximated.push('type Swerve: the drivetrain is now swerve; change it in Robot settings if the robot uses mecanum wheels.');
    } else report.converted.push(`type Swerve: the ${robot.drivetrain} drivetrain was kept.`);
    const fl = isObj(config.frontLeft) ? { x: val(config.frontLeft.x), y: val(config.frontLeft.y) } : null;
    const bl = isObj(config.backLeft) ? { x: val(config.backLeft.x), y: val(config.backLeft.y) } : null;
    if (fl && bl && fl.x !== null && fl.y !== null && bl.x !== null && bl.y !== null) {
      const wb = r4(Math.abs(fl.x - bl.x) * IN_PER_M);
      const tw = r4((Math.abs(fl.y) + Math.abs(bl.y)) * IN_PER_M);
      if (tw > 0) set('trackWidthIn', tw, `Module positions to trackWidthIn (${tw} in, 2 × |y|).`);
      if (wb > 0) set('wheelbaseIn', wb, `Module positions to wheelbaseIn (${wb} in, front x − back x).`);
      if (Math.abs(fl.x + bl.x) > 1e-4 || Math.abs(Math.abs(fl.y) - Math.abs(bl.y)) > 1e-4)
        report.approximated.push('The module positions are not centered on the robot center; trackWidthIn and wheelbaseIn use the distances between them.');
    } else if (fl || bl) report.dropped.push('Module positions: frontLeft and backLeft both need x and y.');
    if (config.differentialTrackWidth !== undefined) report.dropped.push('differentialTrackWidth: Choreo uses it only for a differential drive.');
  }
  if (type === null) type = 'Swerve';

  // no Kinetic home for these yet (the proposed physics block, AUTO-BUILDER-SPEC)
  if (config.tmax !== undefined) report.dropped.push('tmax (motor torque): Kinetic projects have no physics block yet.');
  if (config.cof !== undefined) report.dropped.push('cof (wheel friction): Kinetic projects have no physics block yet.');
  for (const k of unknownKeys(config, CONFIG_KEYS)) report.dropped.push(`config "${k}" has no Kinetic equivalent.`);
  for (const k of CHOR_EDITOR_KEYS) if (o[k] !== undefined) report.dropped.push(`${k}: used only by Choreo's editor.`);
  for (const k of unknownKeys(o, CHOR_KEYS)) report.dropped.push(`"${k}" has no Kinetic equivalent.`);

  const mecanumWarning = needsMecanumWarning(robot.drivetrain);
  if (mecanumWarning) report.approximated.push(MECANUM_WARNING);
  if (typed) {
    robot.provenance = prov;
    report.converted.push(`${plural(typed, 'robot value')} marked "typed" (entered in Choreo, not measured on the robot).`);
  }
  return { robot, report, type, mecanumWarning };
}

// ------------------------------------------------------------------------------------------------ .traj

export interface ChoreoTrajOptions extends PPFieldOptions {
  /** The Kinetic path name (the Choreo file name without ".traj"). */
  name: string;
  /** The source file name kept in `source.file` (default "<name>.traj"). */
  file?: string;
  /** 'sampled' (default): read-only, anchors on the samples.  'refit': editable, as few anchors as the tolerance allows. */
  mode?: 'sampled' | 'refit';
  /** Default SAMPLED_TOLERANCE_IN or REFIT_TOLERANCE_IN. */
  toleranceIn?: number;
  /** Default MAX_SAMPLED_WAYPOINTS or MAX_REFIT_WAYPOINTS. */
  maxWaypoints?: number;
  /** The project's drivetrain: mecanum and X-drive get the warning, tank and swerve are checked against the samples. */
  drivetrain?: DrivetrainType;
}

/** A path imported from Choreo: a .kpath with `source` (item 11 plan C2). */
export type ChoreoKPath = KPathWithSource & { source: PathSource };

export interface ChoreoTrajImport {
  /** The first (or only) path. */
  kpath: ChoreoKPath;
  /** One path per split, in order. */
  kpaths: ChoreoKPath[];
  /** A sequential auto that runs the paths in order; only for a trajectory with 2 or more parts. */
  kauto?: KAuto;
  report: ImportReport;
  mode: 'sampled' | 'refit';
  sampleType: ChoreoSampleType;
  /** The largest distance between a Choreo sample and its Kinetic path, inches (over every part). */
  maxDeviationIn: number;
  /** The tolerance the paths met, inches (greater than asked when a sampled path had to stay under maxWaypoints). */
  toleranceIn: number;
  /** The project is mecanum or X-drive (the report says so). */
  mecanumWarning: boolean;
}

interface Sample {
  time: number;
  /** Project frame, inches. */
  p: KPoint;
  /** Project frame, in/s (the direction of travel). */
  v: KPoint;
  /** Signed speed along the heading for a differential sample, in/s; 0 for swerve. */
  diffSpeed: number;
  /** in/s². */
  acc: number;
  /** Project frame, degrees. */
  headingDeg: number;
  /** deg/s and deg/s². */
  omegaDeg: number;
  alphaDeg: number;
}

interface ChoreoEvent {
  name: string;
  time: number;
  command: KCommandNode | null;
}

const TRAJ_KEYS = ['name', 'version', 'snapshot', 'params', 'trajectory', 'events'] as const;
const TRAJECTORY_KEYS = ['sampleType', 'waypoints', 'samples', 'splits', 'config'] as const;
const SWERVE_SAMPLE_KEYS = ['t', 'x', 'y', 'heading', 'vx', 'vy', 'omega', 'ax', 'ay', 'alpha', 'fx', 'fy'] as const;
const DIFF_SAMPLE_KEYS = ['t', 'x', 'y', 'heading', 'vl', 'vr', 'omega', 'al', 'ar', 'alpha', 'fl', 'fr'] as const;
const GROUPS = ['sequential', 'parallel', 'race', 'deadline'] as const;
const DEG = 180 / Math.PI;

/** An event's command: PathPlanner's command shape ({type, data}), which Choreo events use.  null runs the named command. */
function readEventCommand(v: unknown, where: string, report: ImportReport): KCommandNode | null {
  if (v === null || v === undefined) return null;
  if (!isObj(v)) {
    report.dropped.push(`${where}: not a command object.`);
    return null;
  }
  const data = isObj(v.data) ? v.data : {};
  const type = v.type;
  if (typeof type === 'string' && (GROUPS as readonly string[]).includes(type)) {
    const children: KCommandNode[] = [];
    list(data.commands).forEach((c, i) => {
      const k = readEventCommand(c, `${where} step ${i + 1}`, report);
      if (k) children.push(k);
    });
    return { type: type as (typeof GROUPS)[number], children };
  }
  if (type === 'named' && typeof data.name === 'string' && data.name) return { type: 'named', name: data.name };
  if (type === 'wait') {
    const s = numOr(data.waitTime, 0);
    if (s < 0) report.approximated.push(`${where}: a negative wait (${s} s) became 0 s.`);
    return { type: 'wait', seconds: Math.max(0, s) };
  }
  report.dropped.push(`${where}: the command type "${String(type)}" has no Kinetic equivalent.`);
  return null;
}

/** Rotation targets that keep Kinetic's heading (interpolated by distance, the shorter way) within tolDeg of Choreo's. */
function headingTargets(t: readonly number[], headingDeg: readonly number[], distIn: readonly number[], tolDeg: number): KRotationTarget[] {
  const n = headingDeg.length;
  const u: number[] = [headingDeg[0]];
  for (let k = 1; k < n; k++) u.push(u[k - 1] + shortestDeltaDeg(u[k - 1], headingDeg[k]));
  const kept: number[] = [];
  let i = 0;
  while (i < n - 1) {
    let best = i + 1;
    for (let j = i + 2; j < n; j++) {
      const delta = shortestDeltaDeg(u[i], u[j]);
      const span = distIn[j] - distIn[i];
      let ok = true;
      for (let k = i + 1; k < j && ok; k++) {
        const f = span > 1e-9 ? (distIn[k] - distIn[i]) / span : 1;
        if (Math.abs(shortestDeltaDeg(u[i] + f * delta, u[k])) > tolDeg) ok = false;
      }
      if (!ok) break;
      best = j;
    }
    if (best < n - 1) kept.push(best);
    i = best;
  }
  const out: KRotationTarget[] = [];
  for (const k of kept) {
    const tt = r4(t[k]);
    // one target per t (a turn in place at a stop keeps its last heading)
    if (out.length && out[out.length - 1].t === tt) out.pop();
    out.push({ t: tt, rotationDeg: deg4(u[k]) });
  }
  return out;
}

/** A Choreo `.traj` trajectory to Kinetic paths: sampled (read-only) or re-fitted (editable), one per split. */
export function importTraj(json: unknown, opts: ChoreoTrajOptions): ChoreoTrajImport {
  const o = objOf(json, 'The Choreo trajectory file');
  const report = emptyReport();
  readVersion(o, report, 'Trajectory file');
  const mode = opts.mode === 'refit' ? 'refit' : 'sampled';
  const tolAsked = isNum(opts.toleranceIn) && opts.toleranceIn > 0 ? opts.toleranceIn : mode === 'sampled' ? SAMPLED_TOLERANCE_IN : REFIT_TOLERANCE_IN;
  const maxWp = isNum(opts.maxWaypoints) && opts.maxWaypoints >= 2 ? Math.floor(opts.maxWaypoints) : mode === 'sampled' ? MAX_SAMPLED_WAYPOINTS : MAX_REFIT_WAYPOINTS;
  const name = nameFor(opts.name, report, 'The path', 'Imported path');
  const file = typeof opts.file === 'string' && opts.file ? opts.file : `${opts.name}.traj`;

  if (!isObj(o.trajectory)) throw new InteropError('The Choreo file has no trajectory; generate it in Choreo, save it, and import it again.');
  const tr = o.trajectory;
  const rawSamples = list(tr.samples);
  if (rawSamples.length < 2) throw new InteropError('The Choreo trajectory has fewer than 2 samples; generate it in Choreo, save it, and import it again.');
  let sampleType: ChoreoSampleType;
  if (tr.sampleType === 'Swerve' || tr.sampleType === 'Differential') sampleType = tr.sampleType;
  else {
    sampleType = isObj(rawSamples[0]) && ('vl' in rawSamples[0] || 'vr' in rawSamples[0]) ? 'Differential' : 'Swerve';
    report.approximated.push(`The trajectory does not name its sample type; its samples read as ${sampleType === 'Swerve' ? 'swerve' : 'differential'} samples.`);
  }

  // field mapping (PathPlanner's, with Choreo's name in the size note)
  const m = fieldMap(opts);
  if (m.sizeNote)
    report.approximated.push(
      `The Choreo field (${fmt(m.sourceIn.x)} by ${fmt(m.sourceIn.y)} in) and this project's field (${fmt(opts.fieldSizeIn)} in) differ in size; positions were aligned at the field centers.`,
    );

  // samples
  const keys = sampleType === 'Swerve' ? SWERVE_SAMPLE_KEYS : DIFF_SAMPLE_KEYS;
  const extra = new Set<string>();
  let forces = false;
  const samples: Sample[] = rawSamples.map((s, i) => {
    const where = `Sample ${i + 1}`;
    const so = objOf(s, where);
    const time = numAt(so.t, `${where} t`);
    const x = numAt(so.x, `${where} x`);
    const y = numAt(so.y, `${where} y`);
    const h = numAt(so.heading, `${where} heading`);
    let vx: number;
    let vy: number;
    let acc: number;
    let diffSpeed = 0;
    if (sampleType === 'Swerve') {
      vx = numOr(so.vx, 0);
      vy = numOr(so.vy, 0);
      acc = Math.hypot(numOr(so.ax, 0), numOr(so.ay, 0));
      if (so.fx !== undefined || so.fy !== undefined) forces = true;
    } else {
      const v = (numOr(so.vl, 0) + numOr(so.vr, 0)) / 2;
      diffSpeed = v * IN_PER_M;
      vx = v * Math.cos(h);
      vy = v * Math.sin(h);
      acc = Math.abs((numOr(so.al, 0) + numOr(so.ar, 0)) / 2);
      if (so.fl !== undefined || so.fr !== undefined) forces = true;
    }
    for (const k of unknownKeys(so, keys)) extra.add(k);
    const p = m.toFrame(x, y);
    const q = m.toFrame(x + vx, y + vy);
    return {
      time,
      p,
      v: { x: q.x - p.x, y: q.y - p.y },
      diffSpeed,
      acc: acc * IN_PER_M,
      headingDeg: m.rotToFrame(h * DEG),
      omegaDeg: numOr(so.omega, 0) * DEG,
      alphaDeg: numOr(so.alpha, 0) * DEG,
    };
  });
  for (let k = 1; k < samples.length; k++)
    if (!(samples[k].time >= samples[k - 1].time)) throw new InteropError(`The sample times do not increase (sample ${k + 1}); the file may be damaged.`);
  report.converted.push(`${plural(samples.length, 'sample')} (meters to inches; headings mapped to the project frame).`);
  if (forces) report.dropped.push(`The ${sampleType === 'Swerve' ? 'module forces (fx and fy)' : 'wheel forces (fl and fr)'} in each sample: Kinetic works out its own.`);
  for (const k of extra) report.dropped.push(`Sample key "${k}" has no Kinetic equivalent.`);
  const n = samples.length;
  const t0 = samples[0].time;
  const tEnd = samples[n - 1].time;

  // splits: sample indices where a new part starts
  const splitSet = new Set<number>();
  let badSplits = 0;
  for (const s of list(tr.splits)) {
    if (isNum(s) && Number.isInteger(s) && s >= 0 && s < n) {
      if (s > 0 && s < n - 1) splitSet.add(s);
    } else badSplits++;
  }
  if (badSplits) report.dropped.push(`${plural(badSplits, 'split')} that ${badSplits === 1 ? 'does' : 'do'} not name a sample of this trajectory.`);
  const bounds = [0, ...[...splitSet].sort((a, b) => a - b), n - 1];

  // events
  const wpTimes = list(tr.waypoints).map((v) => (isNum(v) ? v : NaN));
  const events: ChoreoEvent[] = [];
  let clamped = 0;
  list(o.events).forEach((e, i) => {
    const where = `Event ${i + 1}`;
    if (!isObj(e)) {
      report.dropped.push(`${where}: not an event object.`);
      return;
    }
    const from = isObj(e.from) ? e.from : {};
    let at = isNum(from.targetTimestamp) ? from.targetTimestamp : isNum(from.target) ? wpTimes[from.target] : NaN;
    if (!isNum(at)) {
      report.dropped.push(`${where}${typeof e.name === 'string' && e.name ? ` "${e.name}"` : ''}: it is not tied to a waypoint time.`);
      return;
    }
    at += val(from.offset) ?? 0;
    if (at < t0 || at > tEnd) {
      clamped++;
      at = Math.min(tEnd, Math.max(t0, at));
    }
    const command = readEventCommand(e.event, `${where} command`, report);
    let ename = typeof e.name === 'string' ? e.name : '';
    if (!ename && command && command.type === 'named') ename = command.name;
    events.push({ name: ename, time: at, command });
    for (const k of unknownKeys(e, ['name', 'from', 'event'])) report.dropped.push(`${where}: "${k}" has no Kinetic equivalent.`);
  });
  if (clamped) report.approximated.push(`${plural(clamped, 'event')} fell outside the trajectory's time and ${clamped === 1 ? 'was' : 'were'} moved to its nearest end.`);

  // drivetrain checks
  const mecanumWarning = needsMecanumWarning(opts.drivetrain);
  if (mecanumWarning) report.approximated.push(MECANUM_WARNING);
  if (sampleType === 'Swerve' && opts.drivetrain === 'tank')
    report.approximated.push("These are swerve samples and this project's drivetrain is tank: the robot faces along the path, so Choreo's headings are not followed.");
  if (sampleType === 'Differential')
    report.converted.push('Differential samples: each path is marked non-holonomic, so the robot faces along it as Choreo planned.');

  // parts
  const kpaths: ChoreoKPath[] = [];
  let maxDev = 0;
  let tolUsed = tolAsked;
  let raised = false;
  let capped = false;
  let markers = 0;
  let wpTotal = 0;
  let reversedParts = 0;
  let mixedParts = 0;
  const partCount = bounds.length - 1;
  for (let part = 0; part < partCount; part++) {
    const s0 = bounds[part];
    const s1 = bounds[part + 1];
    const ps = samples.slice(s0, s1 + 1);
    const pts = ps.map((s) => s.p);
    const cum: number[] = [0];
    for (let k = 1; k < ps.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
    const partLabel = partCount > 1 ? `Part ${part + 1}` : 'The trajectory';
    if (cum[cum.length - 1] < MIN_TRAVEL_IN) {
      report.dropped.push(`${partLabel} only turns in place (it travels less than ${MIN_TRAVEL_IN} in); Kinetic paths have to travel.`);
      continue;
    }
    const tangents = sampleTangents(pts, ps.map((s) => s.v));
    const fit = fitCurve(pts, { toleranceIn: tolAsked, method: mode === 'sampled' ? 'greedy' : 'split', maxSegments: maxWp - 1, tangents });
    maxDev = Math.max(maxDev, fit.maxDeviation);
    if (fit.toleranceUsed > tolAsked + 1e-12) {
      raised = true;
      tolUsed = Math.max(tolUsed, fit.toleranceUsed);
    }
    if (fit.capped) capped = true;
    const waypoints = waypointsOf(fit.segments, mode === 'sampled', r4);
    wpTotal += waypoints.length;

    // headings: rotation targets for swerve samples; reversed for a differential part that drives backward
    let rotationTargets: KRotationTarget[] = [];
    let reversed = false;
    if (sampleType === 'Swerve')
      rotationTargets = headingTargets(fit.t, ps.map((s) => s.headingDeg), cum, HEADING_TOLERANCE_DEG);
    else {
      const fwd = ps.filter((s) => s.diffSpeed > 1e-3).length;
      const bwd = ps.filter((s) => s.diffSpeed < -1e-3).length;
      reversed = bwd > fwd;
      if (reversed) reversedParts++;
      if (fwd > 0 && bwd > 0) mixedParts++;
    }

    // events in this part: [start, next part's start); the last part keeps its end
    const lastPart = part === partCount - 1;
    const tAtTime = (time: number): number => {
      let k = 0;
      while (k < ps.length - 2 && ps[k + 1].time <= time) k++;
      const span = ps[k + 1].time - ps[k].time;
      const f = span > 1e-12 ? Math.min(1, Math.max(0, (time - ps[k].time) / span)) : 0;
      return r4(fit.t[k] + f * (fit.t[k + 1] - fit.t[k]));
    };
    const eventMarkers: KEventMarker[] = events
      .filter((e) => e.time >= ps[0].time && (e.time < ps[ps.length - 1].time || (lastPart && e.time <= ps[ps.length - 1].time)))
      .map((e) => ({ name: e.name, t: tAtTime(e.time), command: e.command }));
    markers += eventMarkers.length;

    // speed limits from the fastest sample (Kinetic times the path again)
    const d = defaultConstraints();
    const top = Math.max(...ps.map((s) => Math.hypot(s.v.x, s.v.y)));
    const acc = Math.max(...ps.map((s) => s.acc));
    const w = Math.max(...ps.map((s) => Math.abs(s.omegaDeg)));
    const alpha = Math.max(...ps.map((s) => Math.abs(s.alphaDeg)));
    const globalConstraints: KConstraints = {
      ...d,
      maxVelIn: top > 1 ? r4(top) : d.maxVelIn,
      maxAccIn: acc > 1 ? r4(acc) : d.maxAccIn,
      maxAngVelDeg: w > 1 ? r4(w) : d.maxAngVelDeg,
      maxAngAccDeg: alpha > 1 ? r4(alpha) : d.maxAngAccDeg,
    };

    const first = ps[0];
    const last = ps[ps.length - 1];
    const kpath: ChoreoKPath = {
      version: 1,
      name: partCount > 1 ? choreoSplitName(name, part) : name,
      frame: opts.frame,
      waypoints,
      rotationTargets,
      eventMarkers,
      constraintZones: [],
      pointTowardsZones: [],
      globalConstraints,
      useDefaultConstraints: false,
      idealStartingState: { velocityIn: r4(Math.hypot(first.v.x, first.v.y)), rotationDeg: deg4(first.headingDeg) },
      goalEndState: { velocityIn: r4(Math.hypot(last.v.x, last.v.y)), rotationDeg: deg4(last.headingDeg) },
      reversed,
      source: { tool: 'choreo', file, sampled: mode === 'sampled' },
    };
    if (sampleType === 'Differential') kpath.holonomic = false;
    kpaths.push(kpath);
  }
  if (!kpaths.length) throw new InteropError('The Choreo trajectory only turns in place; Kinetic paths have to travel.');
  // every event lands in exactly one part, so the ones not placed were in a part that only turns in place
  const lost = events.length - markers;
  if (lost) report.dropped.push(`${plural(lost, 'event')} in a part that only turns in place ${lost === 1 ? 'was' : 'were'} left out.`);

  // report
  const dev = fmtIn(maxDev);
  if (mode === 'sampled') {
    report.converted.push(
      `Sampled path${kpaths.length > 1 ? 's' : ''}: ${plural(wpTotal, 'waypoint')} kept from ${plural(n, 'sample')}, every waypoint locked (read-only; re-fit to edit).`,
    );
    report.approximated.push(`Between the kept samples, the path stays within ${dev} in of Choreo's samples (tolerance ${fmtIn(tolUsed)} in).`);
    if (raised)
      report.approximated.push(`To keep each path to at most ${maxWp} waypoints, the tolerance was raised from ${fmtIn(tolAsked)} in to ${fmtIn(tolUsed)} in.`);
  } else {
    report.converted.push(`Re-fit to ${plural(wpTotal, 'editable waypoint')} from ${plural(n, 'sample')} (least squares).`);
    report.approximated.push(`The re-fitted path stays within ${dev} in of Choreo's samples (tolerance ${fmtIn(tolUsed)} in).`);
    if (capped)
      report.approximated.push(`The re-fit stopped at ${maxWp} waypoints per path before every sample was within the tolerance; the largest distance is ${dev} in.`);
  }
  if (sampleType === 'Swerve') report.converted.push(`Headings became rotation targets (within ${HEADING_TOLERANCE_DEG}° of Choreo's).`);
  if (reversedParts) report.converted.push(`${plural(reversedParts, 'path')} ${reversedParts === 1 ? 'drives' : 'drive'} backward (reversed).`);
  if (mixedParts)
    report.approximated.push(`${plural(mixedParts, 'path')} ${mixedParts === 1 ? 'drives' : 'drive'} both forward and backward; a tank path goes one way, so split it in Choreo where it changes direction.`);
  if (markers)
    report.converted.push(
      `${plural(markers, 'event')} became ${markers === 1 ? 'an event marker (placed at its time' : 'event markers (each placed at its time'} between the nearest samples).`,
    );
  report.approximated.push(
    "Kinetic times each path again with its own generator; the speed limits come from Choreo's fastest sample, so the timing is close to Choreo's but not the same.",
  );
  if (o.params !== undefined || o.snapshot !== undefined)
    report.dropped.push("params and snapshot (Choreo's waypoints and constraints): Kinetic uses the solved samples.");
  if (isObj(tr.config)) report.dropped.push("The trajectory's copy of the robot config: import the .chor project for the robot values.");
  for (const k of unknownKeys(tr, TRAJECTORY_KEYS)) report.dropped.push(`trajectory "${k}" has no Kinetic equivalent.`);
  for (const k of unknownKeys(o, TRAJ_KEYS)) report.dropped.push(`"${k}" has no Kinetic equivalent.`);

  let kauto: KAuto | undefined;
  if (kpaths.length > 1) {
    kauto = {
      version: 1,
      name,
      startingPose: null,
      resetPose: true,
      command: { type: 'sequential', children: kpaths.map((p) => ({ type: 'path', path: p.name })) },
    };
    report.converted.push(`${plural(kpaths.length, 'split part')} became paths ${listText(kpaths.map((p) => `"${p.name}"`))} and a sequential auto "${name}" that runs them in order.`);
  }
  return { kpath: kpaths[0], kpaths, kauto, report, mode, sampleType, maxDeviationIn: maxDev, toleranceIn: tolUsed, mecanumWarning };
}
