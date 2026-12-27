// Auto Builder file model: defaults, factories, tolerant parsing (normalize*), canonical serialization, names, and the
// robot's physical limits.  Pure and test-importable (node --test): type-only imports from @shared, runtime imports with
// the .ts extension.  The Java mirror is com.kinetic.auto (KineticProject, KineticPath, KineticAutoFile).
import type {
  AllianceColor, AllianceFlip, AllianceScope, AutoFrame, CollisionMode, DrivetrainType, KAuto, KCommandNode, KConstraints,
  KConstraintZone, KControllerGains, KEnvelopeExtension, KEventMarker, KKeepOut, KKeepOutShape, KMechanism, KMechanismGoal,
  KMotionState, KNamedCommandInfo, KNamedCommandPieces, KNamedCommandScores, KPath, KPid, KPoint, KPointTowardsZone, KPose,
  KProject, KRobotConfig, KRobotEnvelope, KRotationTarget, KWaypoint, Provenance,
} from '@shared/protocol';
import { AUTO_PROJECT_FILE, isValidAutoPath } from '../../shared/protocol.ts';
import { isProvenance } from '../mechanisms/types.ts';

export type FileKind = 'path' | 'auto';

export type ParseResult<T> = { ok: true; value: T; warnings: string[] } | { ok: false; error: string };

// ------------------------------------------------------------------------------------------------ defaults

export const DEFAULT_FIELD_PRESET_ID = 'biobuzz-2026';
export const DEFAULT_FIELD_SIZE_IN = 141.348;

/** Wheel surface speed (in/s) from motor RPM, gear ratio (motor turns per wheel turn), and wheel diameter. */
export function motorWheelSpeedIn(rpm: number, gearRatio: number, wheelDiameterIn: number): number {
  return ((rpm / 60) * Math.PI * wheelDiameterIn) / gearRatio;
}

export function defaultConstraints(): KConstraints {
  return { maxVelIn: 40, maxAccIn: 40, maxDecIn: null, maxAngVelDeg: 270, maxAngAccDeg: 540, maxCentripetalIn: null, unlimited: false };
}

export function defaultRobot(): KRobotConfig {
  return {
    widthIn: 18,
    lengthIn: 18,
    bumperIn: 0,
    drivetrain: 'mecanum',
    trackWidthIn: 14,
    wheelbaseIn: 13,
    wheelDiameterIn: 4.094,
    maxWheelSpeedIn: motorWheelSpeedIn(312, 1, 4.094),
    motor: { rpm: 312, gearRatio: 1 },
    massLb: 30,
    moiLbIn2: null,
    trackingOffset: { xIn: 0, yIn: 0 },
    mechanisms: [],
  };
}

export function defaultController(): KControllerGains {
  return { translation: { kP: 3, kI: 0, kD: 0 }, rotation: { kP: 3, kI: 0, kD: 0 }, feedforward: { kV: 0, kA: 0, kStatic: 0 } };
}

/** A new project.  The editor adds the field preset's default keep-outs (presets.ts) when it creates one. */
export function defaultProject(): KProject {
  return {
    version: 1,
    frame: 'pedro',
    fieldPreset: DEFAULT_FIELD_PRESET_ID,
    fieldSizeIn: DEFAULT_FIELD_SIZE_IN,
    fieldTiles: 6,
    robot: defaultRobot(),
    holonomic: true,
    defaultConstraints: defaultConstraints(),
    batteryScale: 1,
    allianceFlip: 'mirrorX',
    defaultAlliance: 'red',
    controller: defaultController(),
    linkedWaypoints: {},
    keepOut: [],
    wallMarginIn: 0,
    collisionMode: 'warn',
    namedCommands: {},
  };
}

export const ALLIANCE_FLIP_LABELS: Record<AllianceFlip, string> = {
  none: 'No flip (one alliance only)',
  mirrorX: 'Mirror left to right',
  mirrorY: 'Mirror front to back',
  rotate180: 'Rotate 180°',
};

/** Physical caps: vPhys (in/s), wPhys (deg/s), and the effective turning radius (in). */
export function physicalLimits(project: KProject): { velIn: number; angVelDeg: number; radiusIn: number } {
  const r = project.robot;
  // mecanum wheel speed for a turn is omega·(trackWidth/2 + wheelbase/2) (KineticMecanum); swerve and X-drive use the
  // distance to the wheel
  const rEff =
    r.drivetrain === 'tank'
      ? r.trackWidthIn / 2
      : r.drivetrain === 'mecanum'
        ? (r.trackWidthIn + r.wheelbaseIn) / 2
        : Math.sqrt((r.trackWidthIn / 2) * (r.trackWidthIn / 2) + (r.wheelbaseIn / 2) * (r.wheelbaseIn / 2));
  const velIn = r.maxWheelSpeedIn * project.batteryScale;
  const angVelDeg = (velIn / rEff) * (180 / Math.PI);
  return { velIn, angVelDeg, radiusIn: rEff };
}

export type ConstraintPresetId = 'gentle' | 'normal' | 'aggressive';
export const CONSTRAINT_PRESET_LABELS: Record<ConstraintPresetId, string> = { gentle: 'Gentle', normal: 'Normal', aggressive: 'Aggressive' };
/** Per preset: [share of the physical top speed, max acceleration (in/s^2), max turn rate (deg/s), max turn acceleration (deg/s^2)]. */
export const CONSTRAINT_PRESET_TABLE: Record<ConstraintPresetId, [number, number, number, number]> = {
  gentle: [0.5, 30, 180, 360],
  normal: [0.75, 60, 270, 540],
  aggressive: [1, 100, 360, 720],
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Constraint presets scaled to the robot's physical speed (UI only). */
export function constraintPreset(id: ConstraintPresetId, project: KProject): KConstraints {
  const v = physicalLimits(project).velIn;
  const [f, acc, w, alpha] = CONSTRAINT_PRESET_TABLE[id];
  return { maxVelIn: round1(v * f), maxAccIn: acc, maxDecIn: null, maxAngVelDeg: w, maxAngAccDeg: alpha, maxCentripetalIn: null, unlimited: false };
}

/** Converts a pedro point into the project frame (same rule as math/frames.ts fromPedro; kept local so this stays pure). */
function pedroToFrame(frame: AutoFrame, S: number, x: number, y: number): KPoint {
  return frame === 'ftc' ? { x: S / 2 - y, y: x - S / 2 } : { x, y };
}

/** A new straight path from a to b (project frame); defaults to one tile in from the red audience corner, 48 in to the right. */
export function newPath(name: string, project: KProject, a?: KPoint, b?: KPoint): KPath {
  const S = project.fieldSizeIn;
  const tile = S / project.fieldTiles;
  const A = a ?? pedroToFrame(project.frame, S, tile, tile);
  const B = b ?? pedroToFrame(project.frame, S, tile + 48, tile);
  const dx = (B.x - A.x) / 3;
  const dy = (B.y - A.y) / 3;
  return {
    version: 1,
    name,
    frame: project.frame,
    waypoints: [
      { anchor: { ...A }, prevControl: null, nextControl: { x: A.x + dx, y: A.y + dy } },
      { anchor: { ...B }, prevControl: { x: B.x - dx, y: B.y - dy }, nextControl: null },
    ],
    rotationTargets: [],
    eventMarkers: [],
    constraintZones: [],
    pointTowardsZones: [],
    globalConstraints: { ...project.defaultConstraints },
    useDefaultConstraints: true,
    idealStartingState: { velocityIn: 0, rotationDeg: 0 },
    goalEndState: { velocityIn: 0, rotationDeg: 0 },
    reversed: false,
  };
}

export function newAuto(name: string): KAuto {
  return { version: 1, name, startingPose: null, resetPose: true, command: { type: 'sequential', children: [] } };
}

// ------------------------------------------------------------------------------------------------ names and paths

const NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9 _.-]{0,62}[A-Za-z0-9_-])?$/;

/** A valid file name (no extension): letters, digits, space, _ . -; starts with a letter or digit. */
export function isValidName(name: string): boolean {
  return NAME_RE.test(name) && isValidAutoPath(`paths/${name}.kpath`);
}

export function relPathFor(kind: FileKind, name: string): string {
  return kind === 'path' ? `paths/${name}.kpath` : `autos/${name}.kauto`;
}

/** Two different names (or relative paths) that are one file on Windows, macOS, and the robot's storage. */
export function sameButCapitals(a: string, b: string): boolean {
  return a !== b && a.toLowerCase() === b.toLowerCase();
}

/** { kind, name } for "paths/x.kpath" / "autos/x.kauto"; 'project' for kinetic.project.json; null otherwise. */
export function parseRelPath(rel: string): { kind: FileKind; name: string } | 'project' | null {
  if (!isValidAutoPath(rel)) return null;
  if (rel === AUTO_PROJECT_FILE) return 'project';
  const m = /^(paths|autos)\/(.+)\.(kpath|kauto)$/.exec(rel);
  if (!m) return null;
  return { kind: m[1] === 'paths' ? 'path' : 'auto', name: m[2] };
}

/** Turns any text into a valid name ("" -> fallback). */
export function sanitizeName(text: string, fallback = 'New path'): string {
  let s = text.replace(/[^A-Za-z0-9 _.-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.{2,}/g, '.');
  s = s.replace(/^[^A-Za-z0-9]+/, '').replace(/[ .]+$/, '').slice(0, 64).replace(/[ .]+$/, '');
  return isValidName(s) ? s : fallback;
}

// ------------------------------------------------------------------------------------------------ parsing

class ParseError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function obj(v: unknown, where: string): Obj {
  if (!isObj(v)) throw new ParseError(`${where} is not an object`);
  return v;
}
function num(v: unknown, where: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ParseError(`${where} is not a number`);
  return v;
}
function numOr(v: unknown, def: number, where: string): number {
  return v === undefined || v === null ? def : num(v, where);
}
function pos(v: unknown, where: string): number {
  const n = num(v, where);
  if (n <= 0) throw new ParseError(`${where} must be greater than 0`);
  return n;
}
function atMost(n: number, max: number, where: string): number {
  if (n > max) throw new ParseError(`${where} must be at most ${max}`);
  return n;
}
function posOrNull(v: unknown, where: string): number | null {
  return v === undefined || v === null ? null : pos(v, where);
}
function strOr(v: unknown, def: string): string {
  return typeof v === 'string' ? v : def;
}
function boolOr(v: unknown, def: boolean): boolean {
  return typeof v === 'boolean' ? v : def;
}
function arr(v: unknown, where: string): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new ParseError(`${where} is not a list`);
  return v;
}
function oneOf<T extends string>(v: unknown, options: readonly T[], def: T): T {
  return typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : def;
}
function point(v: unknown, where: string): KPoint {
  const o = obj(v, where);
  return { x: num(o.x, `${where}.x`), y: num(o.y, `${where}.y`) };
}
function pointOrNull(v: unknown, where: string): KPoint | null {
  return v === undefined || v === null ? null : point(v, where);
}

const FRAMES = ['pedro', 'ftc'] as const;

// ------------------------------------------------------------------------------------------------ unknown keys
// kinetic.project.json is lossless: keys this version does not know, at the top level, in
// robot, in each robot.mechanisms[] entry, and in controller, are kept as enumerable properties of the parsed objects (so
// the editors' spreads carry them) and written back after the known keys, in their original order.  The Java mirror
// is AutoJson.extras / putExtras.  Files without unknown keys serialize exactly as before.

const PROJECT_KEYS = [
  'version', 'frame', 'fieldPreset', 'fieldSizeIn', 'fieldTiles', 'robot', 'holonomic', 'defaultConstraints', 'batteryScale',
  'allianceFlip', 'defaultAlliance', 'controller', 'linkedWaypoints', 'keepOut', 'wallMarginIn', 'collisionMode', 'namedCommands',
] as const;
const ROBOT_KEYS = [
  'widthIn', 'lengthIn', 'bumperIn', 'drivetrain', 'trackWidthIn', 'wheelbaseIn', 'wheelDiameterIn', 'maxWheelSpeedIn', 'motor',
  'massLb', 'moiLbIn2', 'trackingOffset', 'mechanisms', 'strafeMultiplier', 'provenance', 'preload', 'envelope',
] as const;
const ROBOT_BASE_KEYS = ROBOT_KEYS.slice(0, ROBOT_KEYS.length - 1);
/**
 * The known robot keys of r: envelope counts only when it has the form Kinetic reads (isRobotEnvelope); any other
 * envelope value is kept as an unknown key, exactly as the file had it, like a mechanism's non-object kinetic value.
 * preload is always known: a bad preload is dropped with a warning.
 */
const robotKeys = (r: object): readonly string[] => {
  const env = (r as Obj).envelope;
  return env === null || isRobotEnvelope(env) ? ROBOT_KEYS : ROBOT_BASE_KEYS; // null = absent, like strafeMultiplier
};
/** kinetic is the mechanism tools' object (opaque here); a non-object kinetic value is kept as an unknown key. */
const MECHANISM_KEYS = ['name', 'xIn', 'yIn', 'headingDeg', 'kinetic'] as const;
const MECHANISM_BASE_KEYS = MECHANISM_KEYS.slice(0, 4);
/** The known mechanism keys of m: kinetic counts only when it is an object (Java: Mechanism.kinetic is a map). */
const mechanismKeys = (m: object): readonly string[] => (isObj((m as Obj).kinetic) ? MECHANISM_KEYS : MECHANISM_BASE_KEYS);
const CONTROLLER_KEYS = ['translation', 'rotation', 'feedforward'] as const;
/** namedCommands.<name> keys; every level keeps its unknown keys. */
const NAMED_KEYS = ['previewSeconds', 'description', 'pieces', 'scores', 'mechanismGoal'] as const;
const PIECES_KEYS = ['in', 'out', 'element'] as const;
const SCORES_KEYS = ['achievement', 'target'] as const;
const GOAL_KEYS = ['mechanism', 'goal', 'waitAtGoal'] as const;
const GOAL_TARGET_KEYS = ['kind', 'preset', 'value', 'units'] as const;
const ENVELOPE_KEYS = ['longAxis', 'heightIn', 'extensions'] as const;
const EXTENSION_KEYS = ['name', 'side', 'mechanism', 'mechanicalMaxIn', 'softwareMaxIn', 'inPerUnit', 'baseIn'] as const;
const GOAL_KINDS = ['preset', 'position', 'velocity'] as const;
const LONG_AXES = ['length', 'width'] as const;
const EXTENSION_SIDES = ['front', 'back', 'left', 'right', 'up'] as const;

/** A deep copy of a JSON value (unknown keys are never shared with the caller's object). */
function jsonCopy(v: unknown): unknown {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/** Defines key on o as a plain data property ("__proto__" stays an ordinary key). */
function define(o: object, key: string, value: unknown): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Adds src's keys that are not in known to target, after target's own keys, in src's order (deep copies). */
function copyExtras<T extends object>(target: T, src: object, known: readonly string[]): T {
  const o = src as Obj;
  for (const k of Object.keys(o)) if (!known.includes(k) && o[k] !== undefined) define(target, k, jsonCopy(o[k]));
  return target;
}

export function parseConstraints(v: unknown, where: string, fallback?: KConstraints): KConstraints {
  if ((v === undefined || v === null) && fallback) return { ...fallback };
  const o = obj(v, where);
  return {
    maxVelIn: pos(o.maxVelIn, `${where}.maxVelIn`),
    maxAccIn: pos(o.maxAccIn, `${where}.maxAccIn`),
    maxDecIn: posOrNull(o.maxDecIn, `${where}.maxDecIn`),
    maxAngVelDeg: pos(o.maxAngVelDeg, `${where}.maxAngVelDeg`),
    maxAngAccDeg: pos(o.maxAngAccDeg, `${where}.maxAngAccDeg`),
    maxCentripetalIn: posOrNull(o.maxCentripetalIn, `${where}.maxCentripetalIn`),
    unlimited: boolOr(o.unlimited, false),
  };
}

function parseMotion(v: unknown, where: string): KMotionState {
  if (v === undefined || v === null) return { velocityIn: 0, rotationDeg: 0 };
  const o = obj(v, where);
  const velocityIn = numOr(o.velocityIn, 0, `${where}.velocityIn`);
  if (velocityIn < 0) throw new ParseError(`${where}.velocityIn must not be negative`);
  return { velocityIn, rotationDeg: numOr(o.rotationDeg, 0, `${where}.rotationDeg`) };
}

export function parseCommand(v: unknown, where: string): KCommandNode {
  const o = obj(v, where);
  switch (o.type) {
    case 'sequential':
    case 'parallel':
    case 'race':
    case 'deadline':
      return { type: o.type, children: arr(o.children, `${where}.children`).map((c, i) => parseCommand(c, `${where}.children[${i}]`)) };
    case 'path':
      return { type: 'path', path: strOr(o.path, '') };
    case 'named':
      return { type: 'named', name: strOr(o.name, '') };
    case 'wait': {
      const seconds = numOr(o.seconds, 0, `${where}.seconds`);
      if (seconds < 0) throw new ParseError(`${where}.seconds must not be negative`);
      return { type: 'wait', seconds };
    }
    case 'pathfind':
      return { type: 'pathfind', waypoint: strOr(o.waypoint, ''), rotationDeg: numOr(o.rotationDeg, 0, `${where}.rotationDeg`) };
    default:
      throw new ParseError(`${where}.type is not a command type`);
  }
}

function parsePathObj(o: Obj, fileName: string | undefined, warnings: string[]): KPath {
  if (o.version !== 1) throw new ParseError('version must be 1');
  const name = strOr(o.name, fileName ?? '');
  if (fileName !== undefined && name !== fileName) warnings.push(`The file name "${fileName}" and the path name "${name}" differ; the file name is used.`);
  const wps = arr(o.waypoints, 'waypoints');
  if (wps.length < 2) throw new ParseError('waypoints needs at least 2 waypoints');
  const waypoints: KWaypoint[] = wps.map((w, i) => {
    const wo = obj(w, `waypoints[${i}]`);
    const wp: KWaypoint = {
      anchor: point(wo.anchor, `waypoints[${i}].anchor`),
      prevControl: i === 0 ? null : pointOrNull(wo.prevControl, `waypoints[${i}].prevControl`),
      nextControl: i === wps.length - 1 ? null : pointOrNull(wo.nextControl, `waypoints[${i}].nextControl`),
    };
    if (typeof wo.linkedName === 'string' && wo.linkedName) wp.linkedName = wo.linkedName;
    if (wo.locked === true) wp.locked = true;
    return wp;
  });
  const rotationTargets: KRotationTarget[] = arr(o.rotationTargets, 'rotationTargets').map((r, i) => {
    const ro = obj(r, `rotationTargets[${i}]`);
    return { t: num(ro.t, `rotationTargets[${i}].t`), rotationDeg: num(ro.rotationDeg, `rotationTargets[${i}].rotationDeg`) };
  });
  const eventMarkers: KEventMarker[] = arr(o.eventMarkers, 'eventMarkers').map((m, i) => {
    const mo = obj(m, `eventMarkers[${i}]`);
    const em: KEventMarker = {
      name: strOr(mo.name, ''),
      t: num(mo.t, `eventMarkers[${i}].t`),
      command: mo.command === undefined || mo.command === null ? null : parseCommand(mo.command, `eventMarkers[${i}].command`),
    };
    if (mo.endT !== undefined && mo.endT !== null) em.endT = num(mo.endT, `eventMarkers[${i}].endT`);
    return em;
  });
  const globalConstraints = parseConstraints(o.globalConstraints, 'globalConstraints', defaultConstraints());
  const constraintZones: KConstraintZone[] = arr(o.constraintZones, 'constraintZones').map((z, i) => {
    const zo = obj(z, `constraintZones[${i}]`);
    return {
      name: strOr(zo.name, ''),
      minT: num(zo.minT, `constraintZones[${i}].minT`),
      maxT: num(zo.maxT, `constraintZones[${i}].maxT`),
      constraints: parseConstraints(zo.constraints, `constraintZones[${i}].constraints`, globalConstraints),
    };
  });
  const pointTowardsZones: KPointTowardsZone[] = arr(o.pointTowardsZones, 'pointTowardsZones').map((z, i) => {
    const zo = obj(z, `pointTowardsZones[${i}]`);
    const pz: KPointTowardsZone = {
      name: strOr(zo.name, ''),
      minT: num(zo.minT, `pointTowardsZones[${i}].minT`),
      maxT: num(zo.maxT, `pointTowardsZones[${i}].maxT`),
      x: num(zo.x, `pointTowardsZones[${i}].x`),
      y: num(zo.y, `pointTowardsZones[${i}].y`),
      offsetDeg: numOr(zo.offsetDeg, 0, `pointTowardsZones[${i}].offsetDeg`),
    };
    if (typeof zo.mechanism === 'string' && zo.mechanism) pz.mechanism = zo.mechanism;
    return pz;
  });
  const path: KPath = {
    version: 1,
    name: fileName ?? name,
    frame: oneOf(o.frame, FRAMES, 'pedro'),
    waypoints,
    rotationTargets,
    eventMarkers,
    constraintZones,
    pointTowardsZones,
    globalConstraints,
    useDefaultConstraints: boolOr(o.useDefaultConstraints, true),
    idealStartingState: parseMotion(o.idealStartingState, 'idealStartingState'),
    goalEndState: parseMotion(o.goalEndState, 'goalEndState'),
    reversed: boolOr(o.reversed, false),
  };
  if (typeof o.folder === 'string' && o.folder) path.folder = o.folder;
  if (typeof o.holonomic === 'boolean') path.holonomic = o.holonomic;
  const source = readPathSource(o.source);
  if (source) (path as KPathWithSource).source = source;
  return path;
}

// ------------------------------------------------------------------------------------------------ imported paths

/**
 * Where an imported path came from, kept as `source` in the .kpath (the robot's reader skips it).
 * `sampled: true` marks a read-only sampled path (a Choreo trajectory's samples as locked waypoints): the editor
 * refuses edits to it and offers "Make editable (re-fit)".
 */
export interface KPathSource {
  tool: string;
  file: string;
  sampled: boolean;
}
export type KPathWithSource = KPath & { source?: KPathSource };

function readPathSource(v: unknown): KPathSource | null {
  if (!isObj(v) || typeof v.tool !== 'string' || !v.tool || typeof v.file !== 'string') return null;
  return { tool: v.tool, file: v.file, sampled: v.sampled === true };
}

/** The path's `source`, or null when it has none. */
export function pathSource(p: KPath): KPathSource | null {
  return readPathSource((p as KPathWithSource).source);
}

/** True for a read-only sampled path (`source.sampled`). */
export function isSampledPath(p: KPath | null | undefined): boolean {
  return !!p && pathSource(p)?.sampled === true;
}

function parseAutoObj(o: Obj, fileName: string | undefined, warnings: string[]): KAuto {
  if (o.version !== 1) throw new ParseError('version must be 1');
  const name = strOr(o.name, fileName ?? '');
  if (fileName !== undefined && name !== fileName) warnings.push(`The file name "${fileName}" and the auto name "${name}" differ; the file name is used.`);
  let startingPose: KPose | null = null;
  if (o.startingPose !== undefined && o.startingPose !== null) {
    const p = obj(o.startingPose, 'startingPose');
    startingPose = { x: num(p.x, 'startingPose.x'), y: num(p.y, 'startingPose.y'), rotationDeg: numOr(p.rotationDeg, 0, 'startingPose.rotationDeg') };
  }
  let command: KCommandNode = o.command === undefined || o.command === null ? { type: 'sequential', children: [] } : parseCommand(o.command, 'command');
  if (command.type !== 'sequential') {
    warnings.push('The root command was not a sequential group; it was wrapped in one.');
    command = { type: 'sequential', children: [command] };
  }
  const auto: KAuto = { version: 1, name: fileName ?? name, startingPose, resetPose: boolOr(o.resetPose, true), command };
  if (typeof o.folder === 'string' && o.folder) auto.folder = o.folder;
  return auto;
}

function parsePid(v: unknown, where: string, def: KPid): KPid {
  if (v === undefined || v === null) return { ...def };
  const o = obj(v, where);
  return { kP: numOr(o.kP, def.kP, `${where}.kP`), kI: numOr(o.kI, def.kI, `${where}.kI`), kD: numOr(o.kD, def.kD, `${where}.kD`) };
}

function parseRobot(v: unknown, warnings: string[]): KRobotConfig {
  const d = defaultRobot();
  if (v === undefined || v === null) return d;
  const o = obj(v, 'robot');
  const motor = isObj(o.motor) ? { rpm: pos(o.motor.rpm, 'robot.motor.rpm'), gearRatio: pos(o.motor.gearRatio, 'robot.motor.gearRatio') } : null;
  const to = isObj(o.trackingOffset) ? o.trackingOffset : {};
  const bumperIn = numOr(o.bumperIn, d.bumperIn, 'robot.bumperIn');
  if (bumperIn < 0) throw new ParseError('robot.bumperIn must not be negative');
  const r: KRobotConfig = {
    widthIn: o.widthIn === undefined ? d.widthIn : pos(o.widthIn, 'robot.widthIn'),
    lengthIn: o.lengthIn === undefined ? d.lengthIn : pos(o.lengthIn, 'robot.lengthIn'),
    bumperIn,
    drivetrain: oneOf<DrivetrainType>(o.drivetrain, ['mecanum', 'xdrive', 'swerve', 'tank'], d.drivetrain),
    trackWidthIn: o.trackWidthIn === undefined ? d.trackWidthIn : pos(o.trackWidthIn, 'robot.trackWidthIn'),
    wheelbaseIn: o.wheelbaseIn === undefined ? d.wheelbaseIn : pos(o.wheelbaseIn, 'robot.wheelbaseIn'),
    wheelDiameterIn: o.wheelDiameterIn === undefined ? d.wheelDiameterIn : pos(o.wheelDiameterIn, 'robot.wheelDiameterIn'),
    maxWheelSpeedIn: o.maxWheelSpeedIn === undefined ? d.maxWheelSpeedIn : pos(o.maxWheelSpeedIn, 'robot.maxWheelSpeedIn'),
    motor,
    massLb: o.massLb === undefined ? d.massLb : pos(o.massLb, 'robot.massLb'),
    moiLbIn2: o.moiLbIn2 === undefined || o.moiLbIn2 === null ? null : pos(o.moiLbIn2, 'robot.moiLbIn2'),
    trackingOffset: { xIn: numOr(to.xIn, 0, 'robot.trackingOffset.xIn'), yIn: numOr(to.yIn, 0, 'robot.trackingOffset.yIn') },
    mechanisms: arr(o.mechanisms, 'robot.mechanisms').map((m, i): KMechanism => {
      const mo = obj(m, `robot.mechanisms[${i}]`);
      const mech: KMechanism = {
        name: strOr(mo.name, `Mechanism ${i + 1}`),
        xIn: numOr(mo.xIn, 0, `robot.mechanisms[${i}].xIn`),
        yIn: numOr(mo.yIn, 0, `robot.mechanisms[${i}].yIn`),
        headingDeg: numOr(mo.headingDeg, 0, `robot.mechanisms[${i}].headingDeg`),
      };
      if (isObj(mo.kinetic)) mech.kinetic = jsonCopy(mo.kinetic);
      return copyExtras(mech, mo, mechanismKeys(mo));
    }),
  };
  if (o.strafeMultiplier !== undefined && o.strafeMultiplier !== null) r.strafeMultiplier = pos(o.strafeMultiplier, 'robot.strafeMultiplier');
  if (isObj(o.provenance)) r.provenance = provenanceOf(o.provenance);
  if (o.preload !== undefined && o.preload !== null) {
    if (isCount(o.preload)) r.preload = o.preload;
    else warnings.push(`robot.preload must be a whole number of game pieces, 0 or more; it was ignored.`);
  }
  if (isRobotEnvelope(o.envelope)) r.envelope = parseEnvelope(o.envelope, warnings);
  else if (o.envelope !== undefined && o.envelope !== null)
    warnings.push('robot.envelope does not have a long axis, a height, and a list of extensions, so it is kept as is and not checked.');
  return copyExtras(r, o, robotKeys(o));
}

// ------------------------------------------------------------------------------------------------ practice match keys
// TypeScript only: the robot never reads them, so a bad value
// never fails the file.  It is dropped with a warning that names it, and every other key is kept.

/** A whole number of game pieces, 0 or more. */
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isName = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/**
 * True when v has the robot.envelope form Kinetic reads: a long axis ("length" or "width"), a height above 0 in, and a
 * list of extensions.  Only such a value is parsed and checked; anything else is kept as is (an unknown key).
 */
export function isRobotEnvelope(v: unknown): v is KRobotEnvelope {
  return (
    isObj(v) &&
    typeof v.longAxis === 'string' &&
    (LONG_AXES as readonly string[]).includes(v.longAxis) &&
    isFiniteNum(v.heightIn) &&
    v.heightIn > 0 &&
    Array.isArray(v.extensions)
  );
}

/** robot.envelope when it has the form Kinetic reads, else null (the envelope checks use this, never the raw key). */
export function robotEnvelope(robot: KRobotConfig): KRobotEnvelope | null {
  return isRobotEnvelope(robot.envelope) ? robot.envelope : null;
}

function parseEnvelope(o: KRobotEnvelope, warnings: string[]): KRobotEnvelope {
  const extensions: KEnvelopeExtension[] = [];
  (o.extensions as unknown[]).forEach((v, i) => {
    const where = `robot.envelope.extensions[${i}]`;
    if (!isObj(v) || !isName(v.name) || typeof v.side !== 'string' || !(EXTENSION_SIDES as readonly string[]).includes(v.side)) {
      warnings.push(`${where} needs a name and a side (front, back, left, right, or up); it was ignored.`);
      return;
    }
    const x: KEnvelopeExtension = { name: v.name, side: v.side as KEnvelopeExtension['side'] };
    if (v.mechanism !== undefined && v.mechanism !== null) {
      if (isName(v.mechanism)) x.mechanism = v.mechanism;
      else warnings.push(`${where}.mechanism must be a mechanism name; it was ignored.`);
    }
    for (const k of ['mechanicalMaxIn', 'softwareMaxIn'] as const) {
      if (v[k] === undefined || v[k] === null) continue;
      if (isFiniteNum(v[k]) && v[k] >= 0) x[k] = v[k];
      else warnings.push(`${where}.${k} must be a number of inches, 0 or more; it was ignored.`);
    }
    for (const k of ['inPerUnit', 'baseIn'] as const) {
      if (v[k] === undefined || v[k] === null) continue;
      if (isFiniteNum(v[k])) x[k] = v[k];
      else warnings.push(`${where}.${k} is not a number; it was ignored.`);
    }
    extensions.push(copyExtras(x, v, EXTENSION_KEYS));
  });
  return copyExtras({ longAxis: o.longAxis, heightIn: o.heightIn, extensions }, o, ENVELOPE_KEYS);
}

function parsePieces(v: unknown, where: string, warnings: string[]): KNamedCommandPieces | undefined {
  if (!isObj(v)) {
    warnings.push(`${where} is not an object; it was ignored.`);
    return undefined;
  }
  const pieces: KNamedCommandPieces = {};
  if (v.in !== undefined && v.in !== null) {
    if (v.in === 'fill' || isCount(v.in)) pieces.in = v.in;
    else warnings.push(`${where}.in must be a whole number of game pieces, 0 or more, or "fill"; it was ignored.`);
  }
  if (v.out !== undefined && v.out !== null) {
    if (isCount(v.out)) pieces.out = v.out;
    else warnings.push(`${where}.out must be a whole number of game pieces, 0 or more; it was ignored.`);
  }
  if (v.element !== undefined && v.element !== null) {
    if (isName(v.element)) pieces.element = v.element;
    else warnings.push(`${where}.element must be a game piece id from the season pack; it was ignored.`);
  }
  return copyExtras(pieces, v, PIECES_KEYS);
}

function parseScores(v: unknown, where: string, warnings: string[]): KNamedCommandScores | undefined {
  if (!isObj(v) || !isName(v.achievement)) {
    warnings.push(`${where} needs an achievement id from the season pack; it was ignored.`);
    return undefined;
  }
  const scores: KNamedCommandScores = { achievement: v.achievement };
  if (v.target !== undefined && v.target !== null) {
    if (isName(v.target)) scores.target = v.target;
    else warnings.push(`${where}.target must be a target name; it was ignored.`);
  }
  return copyExtras(scores, v, SCORES_KEYS);
}

function parseMechanismGoal(v: unknown, where: string, warnings: string[]): KMechanismGoal | undefined {
  const g = isObj(v) && isObj(v.goal) ? v.goal : null;
  if (!isObj(v) || !isName(v.mechanism) || !g || typeof g.kind !== 'string' || !(GOAL_KINDS as readonly string[]).includes(g.kind)) {
    warnings.push(`${where} needs a mechanism name and a goal of kind preset, position, or velocity; it was ignored.`);
    return undefined;
  }
  const kind = g.kind as KMechanismGoal['goal']['kind'];
  const goal: KMechanismGoal['goal'] = { kind };
  // the kind's own target (a preset name, else a value) is required: without it the whole goal is dropped, with one reason
  const has = (x: unknown) => x !== undefined && x !== null;
  if (kind === 'preset' ? !isName(g.preset) : !isFiniteNum(g.value)) {
    const bad = kind === 'preset' ? (has(g.preset) ? 'a preset name that is not text' : 'no preset name') : has(g.value) ? 'a value that is not a number' : 'no value';
    warnings.push(`${where} is a ${kind} goal with ${bad}; it was ignored.`);
    return undefined;
  }
  if (has(g.preset)) {
    if (isName(g.preset)) goal.preset = g.preset;
    else warnings.push(`${where}.goal.preset must be a preset name; it was ignored.`);
  }
  if (has(g.value)) {
    if (isFiniteNum(g.value)) goal.value = g.value;
    else warnings.push(`${where}.goal.value is not a number; it was ignored.`);
  }
  if (has(g.units)) {
    if (typeof g.units === 'string') goal.units = g.units;
    else warnings.push(`${where}.goal.units must be text; it was ignored.`);
  }
  if (has(v.waitAtGoal) && typeof v.waitAtGoal !== 'boolean') warnings.push(`${where}.waitAtGoal must be true or false; it reads as false.`);
  const out: KMechanismGoal = { mechanism: v.mechanism, goal: copyExtras(goal, g, GOAL_TARGET_KEYS), waitAtGoal: v.waitAtGoal === true };
  return copyExtras(out, v, GOAL_KEYS);
}

/** One namedCommands entry: previewSeconds and description as before, the practice match keys, and the unknown keys. */
function parseNamedCommand(v: Obj, where: string, warnings: string[]): KNamedCommandInfo {
  const info: KNamedCommandInfo = {};
  if (typeof v.previewSeconds === 'number' && Number.isFinite(v.previewSeconds) && v.previewSeconds >= 0) info.previewSeconds = v.previewSeconds;
  if (typeof v.description === 'string') info.description = v.description;
  if (v.pieces !== undefined && v.pieces !== null) {
    const pieces = parsePieces(v.pieces, `${where}.pieces`, warnings);
    if (pieces) info.pieces = pieces;
  }
  if (v.scores !== undefined && v.scores !== null) {
    const scores = parseScores(v.scores, `${where}.scores`, warnings);
    if (scores) info.scores = scores;
  }
  if (v.mechanismGoal !== undefined && v.mechanismGoal !== null) {
    const goal = parseMechanismGoal(v.mechanismGoal, `${where}.mechanismGoal`, warnings);
    if (goal) info.mechanismGoal = goal;
  }
  return copyExtras(info, v, NAMED_KEYS);
}

/** The canonical copy of one namedCommands entry (known keys in the interface order, then the unknown keys). */
export function canonicalNamedCommand(info: KNamedCommandInfo): KNamedCommandInfo {
  const out: KNamedCommandInfo = {};
  if (info.previewSeconds !== undefined) out.previewSeconds = info.previewSeconds;
  if (info.description !== undefined) out.description = info.description;
  const pc = info.pieces;
  if (pc) {
    const pieces: KNamedCommandPieces = {};
    if (pc.in !== undefined) pieces.in = pc.in;
    if (pc.out !== undefined) pieces.out = pc.out;
    if (pc.element !== undefined) pieces.element = pc.element;
    out.pieces = copyExtras(pieces, pc, PIECES_KEYS);
  }
  const sc = info.scores;
  if (sc) out.scores = copyExtras({ achievement: sc.achievement, ...(sc.target !== undefined ? { target: sc.target } : {}) }, sc, SCORES_KEYS);
  const mg = info.mechanismGoal;
  if (mg) {
    const g = mg.goal;
    const goal: KMechanismGoal['goal'] = { kind: g.kind };
    if (g.preset !== undefined) goal.preset = g.preset;
    if (g.value !== undefined) goal.value = g.value;
    if (g.units !== undefined) goal.units = g.units;
    out.mechanismGoal = copyExtras({ mechanism: mg.mechanism, goal: copyExtras(goal, g, GOAL_TARGET_KEYS), waitAtGoal: mg.waitAtGoal === true }, mg, GOAL_KEYS);
  }
  return copyExtras(out, info, NAMED_KEYS);
}

/**
 * The Project settings edit of a named command's pieces: patch keys set to undefined are removed; a pieces object left
 * with no keys at all (none known, none unknown) is removed, so a cleared command saves as it did before.
 */
export function patchNamedPieces(info: KNamedCommandInfo, patch: Partial<KNamedCommandPieces>): KNamedCommandInfo {
  const pieces: Obj = { ...(info.pieces ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete pieces[k];
    else pieces[k] = v;
  }
  const next: KNamedCommandInfo = { ...info };
  if (Object.keys(pieces).length) next.pieces = pieces as KNamedCommandPieces;
  else delete next.pieces;
  return next;
}

/** The Project settings edit of a named command's scores: null (or an empty achievement) removes the key. */
export function patchNamedScores(info: KNamedCommandInfo, scores: KNamedCommandScores | null): KNamedCommandInfo {
  const next: KNamedCommandInfo = { ...info };
  if (scores && scores.achievement.trim()) {
    const out: KNamedCommandScores = { ...(info.scores ?? {}), ...scores, achievement: scores.achievement.trim() };
    if (!out.target?.trim()) delete out.target;
    next.scores = out;
  } else delete next.scores;
  return next;
}

function canonicalEnvelope(e: KRobotEnvelope): KRobotEnvelope {
  const extensions = e.extensions.map((x) =>
    copyExtras(
      {
        name: x.name,
        side: x.side,
        ...(x.mechanism !== undefined ? { mechanism: x.mechanism } : {}),
        ...(x.mechanicalMaxIn !== undefined ? { mechanicalMaxIn: x.mechanicalMaxIn } : {}),
        ...(x.softwareMaxIn !== undefined ? { softwareMaxIn: x.softwareMaxIn } : {}),
        ...(x.inPerUnit !== undefined ? { inPerUnit: x.inPerUnit } : {}),
        ...(x.baseIn !== undefined ? { baseIn: x.baseIn } : {}),
      },
      x,
      EXTENSION_KEYS,
    ),
  );
  return copyExtras({ longAxis: e.longAxis, heightIn: e.heightIn, extensions }, e, ENVELOPE_KEYS);
}

function parseShape(v: unknown, where: string): KKeepOutShape {
  const o = obj(v, where);
  switch (o.type) {
    case 'rect':
      return {
        type: 'rect',
        cx: num(o.cx, `${where}.cx`),
        cy: num(o.cy, `${where}.cy`),
        w: pos(o.w, `${where}.w`),
        h: pos(o.h, `${where}.h`),
        rotationDeg: numOr(o.rotationDeg, 0, `${where}.rotationDeg`),
      };
    case 'circle':
      return { type: 'circle', cx: num(o.cx, `${where}.cx`), cy: num(o.cy, `${where}.cy`), r: pos(o.r, `${where}.r`) };
    case 'polygon': {
      const points = arr(o.points, `${where}.points`).map((p, i) => point(p, `${where}.points[${i}]`));
      if (points.length < 3) throw new ParseError(`${where}.points needs at least 3 points`);
      return { type: 'polygon', points };
    }
    default:
      throw new ParseError(`${where}.type must be rect, circle, or polygon`);
  }
}

function parseKeepOut(v: unknown, i: number): KKeepOut {
  const where = `keepOut[${i}]`;
  const o = obj(v, where);
  const marginIn = numOr(o.marginIn, 0, `${where}.marginIn`);
  if (marginIn < 0) throw new ParseError(`${where}.marginIn must not be negative`);
  const k: KKeepOut = {
    id: typeof o.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(o.id) ? o.id : `k${i + 1}`,
    name: strOr(o.name, `No-go area ${i + 1}`),
    shape: parseShape(o.shape, `${where}.shape`),
    marginIn,
    alliance: oneOf<AllianceScope>(o.alliance, ['both', 'red', 'blue'], 'both'),
    autoOnly: boolOr(o.autoOnly, false),
    enabled: boolOr(o.enabled, true),
  };
  if (typeof o.source === 'string' && o.source) k.source = o.source;
  if (typeof o.mirrorOf === 'string' && o.mirrorOf) k.mirrorOf = o.mirrorOf;
  return k;
}

function parseProjectObj(o: Obj, warnings: string[]): KProject {
  if (o.version !== 1) throw new ParseError('version must be 1');
  const d = defaultProject();
  const robot = parseRobot(o.robot, warnings);
  const dc = defaultController();
  const c = isObj(o.controller) ? o.controller : {};
  const ff = isObj(c.feedforward) ? c.feedforward : {};
  const linked: Record<string, KPoint> = {};
  if (isObj(o.linkedWaypoints)) for (const [k, v] of Object.entries(o.linkedWaypoints)) linked[k] = point(v, `linkedWaypoints.${k}`);
  const named: Record<string, KNamedCommandInfo> = {};
  if (isObj(o.namedCommands))
    for (const [k, v] of Object.entries(o.namedCommands)) {
      if (!isObj(v)) continue;
      define(named, k, parseNamedCommand(v, `namedCommands.${k}`, warnings));
    }
  const keepOut = arr(o.keepOut, 'keepOut').map(parseKeepOut);
  const ids = new Set<string>();
  for (const k of keepOut) {
    if (ids.has(k.id)) {
      let n = 2;
      while (ids.has(`${k.id}-${n}`)) n++;
      warnings.push(`Two no-go areas had the id "${k.id}"; one was renamed.`);
      k.id = `${k.id}-${n}`;
    }
    ids.add(k.id);
  }
  const batteryScale = numOr(o.batteryScale, 1, 'batteryScale');
  const feedforward: KControllerGains['feedforward'] = {
    kV: numOr(ff.kV, 0, 'controller.feedforward.kV'),
    kA: numOr(ff.kA, 0, 'controller.feedforward.kA'),
    kStatic: numOr(ff.kStatic, 0, 'controller.feedforward.kStatic'),
  };
  // 'power' is the default and is not written; anything else but 'volts' reads as power
  if (ff.units === 'volts') feedforward.units = 'volts';
  const controller: KControllerGains = copyExtras(
    {
      translation: parsePid(c.translation, 'controller.translation', dc.translation),
      rotation: parsePid(c.rotation, 'controller.rotation', dc.rotation),
      feedforward,
    },
    c,
    CONTROLLER_KEYS,
  );
  const project: KProject = {
    version: 1,
    frame: oneOf(o.frame, FRAMES, d.frame),
    fieldPreset: strOr(o.fieldPreset, d.fieldPreset),
    fieldSizeIn: o.fieldSizeIn === undefined ? d.fieldSizeIn : atMost(pos(o.fieldSizeIn, 'fieldSizeIn'), 2000, 'fieldSizeIn'),
    fieldTiles: o.fieldTiles === undefined ? d.fieldTiles : Math.max(1, Math.round(atMost(pos(o.fieldTiles, 'fieldTiles'), 100, 'fieldTiles'))),
    robot,
    holonomic: boolOr(o.holonomic, robot.drivetrain !== 'tank'),
    defaultConstraints: parseConstraints(o.defaultConstraints, 'defaultConstraints', d.defaultConstraints),
    batteryScale: Math.min(1, Math.max(0.5, batteryScale)),
    allianceFlip: oneOf<AllianceFlip>(o.allianceFlip, ['none', 'mirrorX', 'mirrorY', 'rotate180'], d.allianceFlip),
    defaultAlliance: oneOf<AllianceColor>(o.defaultAlliance, ['red', 'blue'], d.defaultAlliance),
    controller,
    linkedWaypoints: linked,
    keepOut,
    wallMarginIn: Math.max(0, numOr(o.wallMarginIn, 0, 'wallMarginIn')),
    collisionMode: oneOf<CollisionMode>(o.collisionMode, ['warn', 'refuse'], 'warn'),
    namedCommands: named,
  };
  return copyExtras(project, o, PROJECT_KEYS);
}

function run<T>(raw: unknown, f: (o: Obj, warnings: string[]) => T): ParseResult<T> {
  const warnings: string[] = [];
  try {
    return { ok: true, value: f(obj(raw, 'The file'), warnings), warnings };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
function fromText<T>(text: string, f: (raw: unknown) => ParseResult<T>): ParseResult<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  return f(raw);
}

/** Parses a .kpath object; fileName (no extension) wins over the name inside. */
export function normalizePath(raw: unknown, fileName?: string): ParseResult<KPath> {
  return run(raw, (o, w) => parsePathObj(o, fileName, w));
}
export function normalizeAuto(raw: unknown, fileName?: string): ParseResult<KAuto> {
  return run(raw, (o, w) => parseAutoObj(o, fileName, w));
}
export function normalizeProject(raw: unknown): ParseResult<KProject> {
  return run(raw, (o, w) => parseProjectObj(o, w));
}
export const parsePathText = (text: string, fileName?: string) => fromText(text, (r) => normalizePath(r, fileName));
export const parseAutoText = (text: string, fileName?: string) => fromText(text, (r) => normalizeAuto(r, fileName));
export const parseProjectText = (text: string) => fromText(text, normalizeProject);
/** Parses a .kpath or .kauto file's text by kind; name (no extension) wins over the name inside. */
export const parseDocText = (kind: FileKind, text: string, name?: string): ParseResult<KPath | KAuto> =>
  kind === 'path' ? parsePathText(text, name) : parseAutoText(text, name);

// ------------------------------------------------------------------------------------------------ serialization

const P = (p: KPoint): KPoint => ({ x: p.x, y: p.y });
const C = (c: KConstraints): KConstraints => ({
  maxVelIn: c.maxVelIn,
  maxAccIn: c.maxAccIn,
  maxDecIn: c.maxDecIn ?? null,
  maxAngVelDeg: c.maxAngVelDeg,
  maxAngAccDeg: c.maxAngAccDeg,
  maxCentripetalIn: c.maxCentripetalIn ?? null,
  unlimited: !!c.unlimited,
});
function cmd(c: KCommandNode): KCommandNode {
  switch (c.type) {
    case 'path':
      return { type: 'path', path: c.path };
    case 'named':
      return { type: 'named', name: c.name };
    case 'wait':
      return { type: 'wait', seconds: c.seconds };
    case 'pathfind':
      return { type: 'pathfind', waypoint: c.waypoint, rotationDeg: c.rotationDeg };
    default:
      return { type: c.type, children: c.children.map(cmd) };
  }
}
const text = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

/** Canonical object (key order of the interfaces) for a path. */
export function canonicalPath(p: KPath): KPath {
  const out: KPath = {
    version: 1,
    name: p.name,
    ...(p.folder ? { folder: p.folder } : {}),
    frame: p.frame,
    waypoints: p.waypoints.map((w) => ({
      anchor: P(w.anchor),
      prevControl: w.prevControl ? P(w.prevControl) : null,
      nextControl: w.nextControl ? P(w.nextControl) : null,
      ...(w.linkedName ? { linkedName: w.linkedName } : {}),
      ...(w.locked ? { locked: true } : {}),
    })),
    rotationTargets: p.rotationTargets.map((r) => ({ t: r.t, rotationDeg: r.rotationDeg })),
    eventMarkers: p.eventMarkers.map((m) => ({
      name: m.name,
      t: m.t,
      ...(m.endT !== undefined && m.endT !== null ? { endT: m.endT } : {}),
      command: m.command ? cmd(m.command) : null,
    })),
    constraintZones: p.constraintZones.map((z) => ({ name: z.name, minT: z.minT, maxT: z.maxT, constraints: C(z.constraints) })),
    pointTowardsZones: p.pointTowardsZones.map((z) => ({
      name: z.name,
      minT: z.minT,
      maxT: z.maxT,
      x: z.x,
      y: z.y,
      offsetDeg: z.offsetDeg,
      ...(z.mechanism ? { mechanism: z.mechanism } : {}),
    })),
    globalConstraints: C(p.globalConstraints),
    useDefaultConstraints: p.useDefaultConstraints,
    idealStartingState: { velocityIn: p.idealStartingState.velocityIn, rotationDeg: p.idealStartingState.rotationDeg },
    goalEndState: { velocityIn: p.goalEndState.velocityIn, rotationDeg: p.goalEndState.rotationDeg },
    reversed: p.reversed,
  };
  if (typeof p.holonomic === 'boolean') out.holonomic = p.holonomic;
  const source = pathSource(p);
  if (source) (out as KPathWithSource).source = source;
  return out;
}

export function canonicalAuto(a: KAuto): KAuto {
  return {
    version: 1,
    name: a.name,
    ...(a.folder ? { folder: a.folder } : {}),
    startingPose: a.startingPose ? { x: a.startingPose.x, y: a.startingPose.y, rotationDeg: a.startingPose.rotationDeg } : null,
    resetPose: a.resetPose !== false,
    command: cmd(a.command),
  };
}

function shapeOut(s: KKeepOutShape): KKeepOutShape {
  switch (s.type) {
    case 'rect':
      return { type: 'rect', cx: s.cx, cy: s.cy, w: s.w, h: s.h, rotationDeg: s.rotationDeg };
    case 'circle':
      return { type: 'circle', cx: s.cx, cy: s.cy, r: s.r };
    case 'polygon':
      return { type: 'polygon', points: s.points.map(P) };
  }
}

export function canonicalProject(p: KProject): KProject {
  const r = p.robot;
  const ff = p.controller.feedforward;
  const out: KProject = {
    version: 1,
    frame: p.frame,
    fieldPreset: p.fieldPreset,
    fieldSizeIn: p.fieldSizeIn,
    fieldTiles: p.fieldTiles,
    robot: {
      widthIn: r.widthIn,
      lengthIn: r.lengthIn,
      bumperIn: r.bumperIn,
      drivetrain: r.drivetrain,
      trackWidthIn: r.trackWidthIn,
      wheelbaseIn: r.wheelbaseIn,
      wheelDiameterIn: r.wheelDiameterIn,
      maxWheelSpeedIn: r.maxWheelSpeedIn,
      motor: r.motor ? { rpm: r.motor.rpm, gearRatio: r.motor.gearRatio } : null,
      massLb: r.massLb,
      moiLbIn2: r.moiLbIn2 ?? null,
      trackingOffset: { xIn: r.trackingOffset.xIn, yIn: r.trackingOffset.yIn },
      mechanisms: r.mechanisms.map((m) =>
        copyExtras(
          { name: m.name, xIn: m.xIn, yIn: m.yIn, headingDeg: m.headingDeg, ...(isObj(m.kinetic) ? { kinetic: jsonCopy(m.kinetic) } : {}) },
          m,
          mechanismKeys(m),
        ),
      ),
      ...(r.strafeMultiplier !== undefined && r.strafeMultiplier !== null ? { strafeMultiplier: r.strafeMultiplier } : {}),
      ...(r.provenance ? { provenance: provenanceOf(r.provenance) } : {}),
      ...(isCount(r.preload) ? { preload: r.preload } : {}),
      ...(isRobotEnvelope(r.envelope) ? { envelope: canonicalEnvelope(r.envelope) } : {}),
    },
    holonomic: p.holonomic,
    defaultConstraints: C(p.defaultConstraints),
    batteryScale: p.batteryScale,
    allianceFlip: p.allianceFlip,
    defaultAlliance: p.defaultAlliance,
    controller: copyExtras(
      {
        translation: { ...p.controller.translation },
        rotation: { ...p.controller.rotation },
        feedforward: { kV: ff.kV, kA: ff.kA, kStatic: ff.kStatic, ...(ff.units === 'volts' ? { units: 'volts' as const } : {}) },
      },
      p.controller,
      CONTROLLER_KEYS,
    ),
    linkedWaypoints: Object.fromEntries(Object.entries(p.linkedWaypoints).map(([k, v]) => [k, P(v)])),
    keepOut: p.keepOut.map((k) => ({
      id: k.id,
      name: k.name,
      shape: shapeOut(k.shape),
      marginIn: k.marginIn,
      alliance: k.alliance,
      autoOnly: k.autoOnly,
      enabled: k.enabled,
      ...(k.source ? { source: k.source } : {}),
      ...(k.mirrorOf ? { mirrorOf: k.mirrorOf } : {}),
    })),
    wallMarginIn: p.wallMarginIn,
    collisionMode: p.collisionMode,
    ...(p.namedCommands && Object.keys(p.namedCommands).length ? { namedCommands: canonicalNamedCommands(p.namedCommands) } : {}),
  };
  copyExtras(out.robot, r, robotKeys(r));
  return copyExtras(out, p, PROJECT_KEYS);
}

function canonicalNamedCommands(named: Record<string, KNamedCommandInfo>): Record<string, KNamedCommandInfo> {
  const out: Record<string, KNamedCommandInfo> = {};
  for (const [k, v] of Object.entries(named)) define(out, k, canonicalNamedCommand(v));
  return out;
}

/** robot.provenance with only the vocabulary's tags; others are dropped. */
function provenanceOf(prov: object): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  for (const [k, v] of Object.entries(prov)) if (isProvenance(v)) define(out, k, v);
  return out;
}

export const serializePath = (p: KPath): string => text(canonicalPath(p));
export const serializeAuto = (a: KAuto): string => text(canonicalAuto(a));
export const serializeProject = (p: KProject): string => text(canonicalProject(p));
/** A path or auto document as its file text, by kind. */
export const serializeDoc = (kind: FileKind, doc: KPath | KAuto): string => (kind === 'path' ? serializePath(doc as KPath) : serializeAuto(doc as KAuto));

/** Rounds an editor-written coordinate to 3 decimals (the editor's write precision). */
export function round3(n: number): number {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
}
