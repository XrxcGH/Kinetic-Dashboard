// Reads Auto Builder files (normalize*, parse*): tolerant, keeps the keys that this version does not know, and says what is
// wrong in words.  Pure and test-importable, like model.ts.  modelSerialize.ts writes them.
import type {
  AllianceColor, AllianceFlip, AllianceScope, CollisionMode, DrivetrainType, KAuto, KCommandNode, KConstraints,
  KConstraintZone, KControllerGains, KEnvelopeExtension, KEventMarker, KKeepOut, KKeepOutShape, KMechanism,
  KMechanismGoal, KMotionState, KNamedCommandInfo, KNamedCommandPieces, KNamedCommandScores, KPath, KPid, KPoint,
  KPointTowardsZone, KPose, KProject, KRobotConfig, KRobotEnvelope, KRotationTarget, KWaypoint, Provenance,
} from '@shared/protocol';
import { isProvenance } from '../mechanisms/types.ts';
import { defaultConstraints, defaultRobot, defaultProject, FILE_ALLIANCE_FLIP, defaultController, type FileKind } from './model.ts';

export type ParseResult<T> = { ok: true; value: T; warnings: string[] } | { ok: false; error: string };

// ------------------------------------------------------------------------------------------------ parsing

class ParseError extends Error {}

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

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

export const PROJECT_KEYS = [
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
export const robotKeys = (r: object): readonly string[] => {
  const env = (r as Obj).envelope;
  return env === null || isRobotEnvelope(env) ? ROBOT_KEYS : ROBOT_BASE_KEYS; // null = absent, like strafeMultiplier
};
/** kinetic is the mechanism tools' object (opaque here); a non-object kinetic value is kept as an unknown key. */
const MECHANISM_KEYS = ['name', 'xIn', 'yIn', 'headingDeg', 'kinetic'] as const;
const MECHANISM_BASE_KEYS = MECHANISM_KEYS.slice(0, 4);
/** The known mechanism keys of m: kinetic counts only when it is an object (Java: Mechanism.kinetic is a map). */
export const mechanismKeys = (m: object): readonly string[] => (isObj((m as Obj).kinetic) ? MECHANISM_KEYS : MECHANISM_BASE_KEYS);
export const CONTROLLER_KEYS = ['translation', 'rotation', 'feedforward'] as const;
/** namedCommands.<name> keys; every level keeps its unknown keys. */
export const NAMED_KEYS = ['previewSeconds', 'description', 'pieces', 'scores', 'mechanismGoal'] as const;
export const PIECES_KEYS = ['in', 'out', 'element'] as const;
export const SCORES_KEYS = ['achievement', 'target'] as const;
export const GOAL_KEYS = ['mechanism', 'goal', 'waitAtGoal'] as const;
export const GOAL_TARGET_KEYS = ['kind', 'preset', 'value', 'units'] as const;
export const ENVELOPE_KEYS = ['longAxis', 'heightIn', 'extensions'] as const;
export const EXTENSION_KEYS = ['name', 'side', 'mechanism', 'mechanicalMaxIn', 'softwareMaxIn', 'inPerUnit', 'baseIn'] as const;
const GOAL_KINDS = ['preset', 'position', 'velocity'] as const;
const LONG_AXES = ['length', 'width'] as const;
const EXTENSION_SIDES = ['front', 'back', 'left', 'right', 'up'] as const;

/** A deep copy of a JSON value (unknown keys are never shared with the caller's object). */
export function jsonCopy(v: unknown): unknown {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/** Defines key on o as a plain data property ("__proto__" stays an ordinary key). */
export function define(o: object, key: string, value: unknown): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Adds src's keys that are not in known to target, after target's own keys, in src's order (deep copies). */
export function copyExtras<T extends object>(target: T, src: object, known: readonly string[]): T {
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
export const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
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
  if (isObj(o.linkedWaypoints)) for (const [k, v] of Object.entries(o.linkedWaypoints)) define(linked, k, point(v, `linkedWaypoints.${k}`));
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
    allianceFlip: oneOf<AllianceFlip>(o.allianceFlip, ['none', 'mirrorX', 'mirrorY', 'rotate180'], FILE_ALLIANCE_FLIP),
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

/** robot.provenance with only the vocabulary's tags; others are dropped. */
export function provenanceOf(prov: object): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  for (const [k, v] of Object.entries(prov)) if (isProvenance(v)) define(out, k, v);
  return out;
}
