// Auto Builder file model: defaults, factories, names, and the robot's physical limits.  modelParse.ts reads the files and
// modelSerialize.ts writes them.  Pure and test-importable (node --test): type-only imports from @shared, runtime imports
// with the .ts extension.  The Java mirror is com.kinetic.auto (KineticProject, KineticPath, KineticAutoFile).
import type {
  AllianceFlip, AutoFrame, KAuto, KConstraints, KControllerGains, KPath, KPoint, KProject, KRobotConfig,
} from '@shared/protocol';
import { AUTO_PROJECT_FILE, isValidAutoPath } from '../../shared/protocol.ts';

export type FileKind = 'path' | 'auto';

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

/**
 * What a project file without `allianceFlip` means: the robot library's default (KineticProject.defaults, docs/protocol.md).
 * A new project starts with another value, so never read a file with that one.
 */
export const FILE_ALLIANCE_FLIP: AllianceFlip = 'mirrorX';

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
    allianceFlip: 'rotate180',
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

/** Rounds an editor-written coordinate to 3 decimals (the editor's write precision). */
export function round3(n: number): number {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
}
