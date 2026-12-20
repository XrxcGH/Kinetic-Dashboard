// The starter template's hardware selection in the app (FTC backends design FB-L5; TEMPLATE-SPEC "Amendment FB-L6").
// The template picks each backend with one selector (Setup.DRIVE_MOTOR, Setup.ODOMETRY_POD, Localizer.TYPE, ...), a
// selector may be `auto` (the robot's configuration decides), and 7 ticks fields ship as 0, which means "derive" (from
// the selected motor or pod and the typed geometry).  The robot publishes what it resolved as `Setup/<target id>`
// topics; the app keeps the last published resolution per project, so `auto` and a derived 0 read offline too.
//
// Every reader goes through here: Drive Tuning (setup, the code preview, and the catalog cross-check), Tunables (a 0
// shows what it derives to; writing the drive motor also updates kinetic.project.json), and the Mechanisms page.  The
// map is still read only by lib/templateProject.ts.  Selector and ticks ids are the map's stable target ids (AUD 3.0
// item 2), listed once below; a template without them simply has no selection to read.
//
// Pure module (node tests import it): no React and no IPC; the motor catalog is passed in.
import type { CatalogMotor } from '../../shared/motorCatalog.ts';
import { GOBILDA_POD_TICKS_PER_IN } from '../tuning/drive/push.ts';
import { sourceFieldValue, type TemplateProject } from './templateProject.ts';

/** The topic group the robot publishes its resolved selection under: `Setup/<target id>` (TEMPLATE-SPEC FB-L6). */
export const SETUP_TOPIC_PREFIX = 'Setup/';

/** The template's selectors by role (target ids). */
export const TEMPLATE_SELECTORS = {
  driveMotor: 'Setup.DRIVE_MOTOR',
  odometryPod: 'Setup.ODOMETRY_POD',
  localizer: 'Localizer.TYPE',
  vision: 'Vision.BACKEND',
  leds: 'Setup.LEDS',
} as const;

/** The selector value that leaves the choice to the robot's configuration. */
export const AUTO = 'auto';
/** Motor selector values that are not catalog ids: the configured SDK motor type, or typed ticks. */
export const MOTOR_SDK = 'sdk';
export const MOTOR_CUSTOM = 'custom';

/** Odometry pod ids and their ticks per inch (the SDK's GoBildaOdometryPods, as Drive Tuning's pod presets hold them). */
export const POD_TICKS_PER_IN: Readonly<Record<string, number>> = {
  'gobilda-4bar': GOBILDA_POD_TICKS_PER_IN.fourBar,
  'gobilda-swingarm': GOBILDA_POD_TICKS_PER_IN.swingArm,
};

/** How a derivable ticks field is computed from the selection (FTC backends design 2.4). Inputs are target ids. */
export type DeriveRule =
  | { kind: 'cpr'; motor: string } // CPR
  | { kind: 'perDeg'; motor: string; gear: string } // CPR × G / 360
  | { kind: 'spool'; motor: string; gear: string; spool: string } // CPR × G / (π d)
  | { kind: 'podPerMm'; pod: string }
  | { kind: 'podPerIn'; pod: string };

/** The 7 ticks fields where 0 means "derive" (design 2.6 rule 1), by target id.  No other field has that meaning. */
export const DERIVED_TICKS: Readonly<Record<string, DeriveRule>> = {
  'Drive.TICKS_PER_REV': { kind: 'cpr', motor: TEMPLATE_SELECTORS.driveMotor },
  'Localizer.PINPOINT_POD_TICKS_PER_MM': { kind: 'podPerMm', pod: TEMPLATE_SELECTORS.odometryPod },
  'Localizer.DEAD_WHEEL_TICKS_PER_IN': { kind: 'podPerIn', pod: TEMPLATE_SELECTORS.odometryPod },
  'Mechanisms.Lift.TICKS_PER_IN': { kind: 'spool', motor: 'Mechanisms.Lift.MOTOR', gear: 'Mechanisms.Lift.GEAR_RATIO', spool: 'Mechanisms.Lift.SPOOL_DIAMETER_IN' },
  'Mechanisms.Arm.TICKS_PER_DEG': { kind: 'perDeg', motor: 'Mechanisms.Arm.MOTOR', gear: 'Mechanisms.Arm.GEAR_RATIO' },
  'Mechanisms.Turret.TICKS_PER_DEG': { kind: 'perDeg', motor: 'Mechanisms.Turret.MOTOR', gear: 'Mechanisms.Turret.GEAR_RATIO' },
  'Mechanisms.Flywheel.TICKS_PER_REV': { kind: 'cpr', motor: 'Mechanisms.Flywheel.MOTOR' },
};

/** The drive geometry the catalog cross-check reads (typed measurements, not selectors). */
export const DRIVE_GEOMETRY = { wheelDiameterIn: 'Drive.WHEEL_DIAMETER_IN', gearRatio: 'Drive.GEAR_RATIO' } as const;

/** A value read from the template's code or the robot's topics. */
export type SetupValue = string | number | boolean;

function deriveInputs(rule: DeriveRule): string[] {
  switch (rule.kind) {
    case 'cpr':
      return [rule.motor];
    case 'perDeg':
      return [rule.motor, rule.gear];
    case 'spool':
      return [rule.motor, rule.gear, rule.spool];
    default:
      return [rule.pod];
  }
}

/** Every target id the selection reads from the template's code. */
export function setupTargetIds(): string[] {
  const ids = new Set<string>([...Object.values(TEMPLATE_SELECTORS), ...Object.values(DRIVE_GEOMETRY)]);
  for (const [id, rule] of Object.entries(DERIVED_TICKS)) {
    ids.add(id);
    for (const x of deriveInputs(rule)) ids.add(x);
  }
  return [...ids];
}

/** A source literal as a value: a number when it is one ("537.7", "0", "1.0f"), true or false, else the text. */
function literal(v: string): SetupValue {
  if (v === 'true' || v === 'false') return v === 'true';
  const n = /^[-+]?[\d.]+(e[-+]?\d+)?[dDfFlL]?$/i.test(v) ? Number(v.replace(/[dDfFlL]$/, '')) : NaN;
  return Number.isFinite(n) ? n : v;
}

/**
 * What the template's code holds for its selectors, its derivable ticks fields and their inputs, and the drive
 * geometry, by target id (only the targets this map has and whose source file was read).
 */
export function templateCodeValues(project: TemplateProject | null | undefined, sources: readonly { path: string; text: string }[]): Record<string, SetupValue> {
  const out: Record<string, SetupValue> = {};
  if (!project) return out;
  const byId = new Map(project.targets.map((t) => [t.id, t]));
  for (const id of setupTargetIds()) {
    const t = byId.get(id);
    if (!t || t.shape === 'projectJson') continue;
    const src = sources.find((f) => f.path === t.file);
    const v = src ? sourceFieldValue(src.text, t.classChain, t.member) : null;
    if (v != null) out[id] = literal(v);
  }
  return out;
}

/**
 * The robot's resolved selection from its topic values: `Setup/<target id>` to its value (a selector's resolved id,
 * never `auto`; a ticks field's resolved number).  Null when the robot published none.
 */
export function parseSetupTopics(values: Readonly<Record<string, unknown>> | null | undefined): Record<string, SetupValue> | null {
  if (!values) return null;
  const out: Record<string, SetupValue> = {};
  for (const [name, v] of Object.entries(values)) {
    if (!name.startsWith(SETUP_TOPIC_PREFIX)) continue;
    const id = name.slice(SETUP_TOPIC_PREFIX.length);
    if (!id) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[id] = v;
    else if (typeof v === 'boolean') out[id] = v;
    else if (typeof v === 'string' && v.trim() && v.trim() !== AUTO) out[id] = v.trim();
  }
  return Object.keys(out).length ? out : null;
}

/**
 * A selector's value as the robot runs it: the code's own id, or for `auto` the robot's last published resolution
 * (null while none is known).  Null when the code has no such selector.
 */
export function selectorValue(id: string, code: Readonly<Record<string, SetupValue>>, published: Readonly<Record<string, SetupValue>> | null | undefined): string | null {
  const v = code[id];
  if (typeof v !== 'string' || !v) return null;
  if (v !== AUTO) return v;
  const p = published?.[id];
  return typeof p === 'string' && p && p !== AUTO ? p : null;
}

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** A ticks field the template derives while it is 0. */
export function isDerivedTicks(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(DERIVED_TICKS, id);
}

/**
 * The value the selection derives for a ticks field, from the selected catalog motor or pod and the typed geometry,
 * with what it came from ("gobilda-5203-312"); null when the selection does not give one (`sdk`, `custom`, `auto`
 * with no resolution, or a missing input).
 */
export function deriveTicks(
  id: string,
  code: Readonly<Record<string, SetupValue>>,
  published: Readonly<Record<string, SetupValue>> | null | undefined,
  motors: readonly CatalogMotor[],
): { value: number; basis: string } | null {
  const rule = DERIVED_TICKS[id];
  if (!rule) return null;
  if (rule.kind === 'podPerMm' || rule.kind === 'podPerIn') {
    const pod = selectorValue(rule.pod, code, published);
    const perIn = pod ? POD_TICKS_PER_IN[pod] : undefined;
    if (!pod || !positive(perIn)) return null;
    return { value: rule.kind === 'podPerIn' ? perIn : perIn / 25.4, basis: pod };
  }
  const motorId = selectorValue(rule.motor, code, published);
  const motor = motorId ? motors.find((m) => m.id === motorId) : undefined;
  if (!motorId || !motor) return null;
  const cpr = motor.encoderCountsPerRev;
  if (rule.kind === 'cpr') return { value: cpr, basis: motorId };
  const gear = code[rule.gear] === undefined ? 1 : code[rule.gear];
  if (!positive(gear)) return null;
  if (rule.kind === 'perDeg') return { value: (cpr * gear) / 360, basis: motorId };
  const spool = code[rule.spool];
  if (!positive(spool)) return null;
  return { value: (cpr * gear) / (Math.PI * spool), basis: motorId };
}

/** Where a ticks value came from: typed in the code, published by the robot, derived here, or not known yet. */
export type TicksSource = 'typed' | 'robot' | 'derived' | 'unknown';

export interface EffectiveTicks {
  /** The value the robot runs with (null while it is not known). */
  value: number | null;
  source: TicksSource;
  /** The catalog motor or pod a derived value came from. */
  basis?: string;
}

/**
 * The value a ticks field runs with (design 2.6): a non-zero code value as typed; for a derivable field at 0, the
 * robot's published value, else the value derived here, else not known yet.  A field that is not derivable keeps its
 * code value, 0 included.
 */
export function effectiveTicks(
  id: string,
  code: Readonly<Record<string, SetupValue>>,
  published: Readonly<Record<string, SetupValue>> | null | undefined,
  motors: readonly CatalogMotor[],
): EffectiveTicks {
  const v = code[id];
  const n = typeof v === 'number' && Number.isFinite(v) ? v : null;
  if (n !== 0 || !isDerivedTicks(id)) return { value: n, source: n === null ? 'unknown' : 'typed' };
  const p = published?.[id];
  if (positive(p)) return { value: p, source: 'robot' };
  const d = deriveTicks(id, code, published, motors);
  return d ? { value: d.value, source: 'derived', basis: d.basis } : { value: null, source: 'unknown' };
}

/** One line for a derivable field at 0: what it derives to and from where ("0 derives 537.7 from gobilda-5203-312."). */
export function derivedTicksNote(e: EffectiveTicks, units: string, fmt: (n: number) => string): string {
  const u = units ? ` ${units}` : '';
  if (e.source === 'robot' && e.value !== null) return `0 means derived: the robot runs ${fmt(e.value)}${u}.`;
  if (e.source === 'derived' && e.value !== null) return `0 means derived: ${fmt(e.value)}${u} from ${e.basis}.`;
  return '0 means derived: the robot computes it from its selection.';
}

// ------------------------------------------------------------------------------------------------ motor selectors

/**
 * The map's motor selectors: the enum targets whose choices include a catalog motor id (Setup.DRIVE_MOTOR and each
 * Mechanisms.<Name>.MOTOR).  Found by their values, never by their ids.
 */
export function motorSelectors(project: TemplateProject | null | undefined, motors: readonly CatalogMotor[]): TemplateProject['targets'] {
  if (!project) return [];
  const ids = new Set(motors.map((m) => m.id));
  return project.targets.filter((t) => t.valueKind === 'enum' && !!t.enumValues?.some((v) => ids.has(v)));
}

/**
 * KR 24: a motor selector's choices copy the catalog's ids plus `sdk` and `custom`, so the app offers exactly the
 * motors it has data for.  One sentence per selector that differs; empty when they agree.
 */
export function motorSelectorProblems(project: TemplateProject | null | undefined, motors: readonly CatalogMotor[]): string[] {
  const want = [...motors.map((m) => m.id), MOTOR_SDK, MOTOR_CUSTOM];
  const out: string[] = [];
  for (const t of motorSelectors(project, motors)) {
    const have = t.enumValues ?? [];
    const missing = want.filter((id) => !have.includes(id));
    const extra = have.filter((id) => !want.includes(id));
    if (missing.length) out.push(`${t.id} does not offer ${missing.join(', ')}, which Kinetic's motor catalog has.`);
    if (extra.length) out.push(`${t.id} offers ${extra.join(', ')}, which Kinetic's motor catalog does not have.`);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the project file

/** A kinetic.project.json value to set (the shape drivetuning/applyModel.ts setProjectValues takes). */
export interface SetupProjectValue {
  path: readonly string[];
  key: string;
  value: number | string | boolean;
}

/** kinetic.project.json robot values the app may replace when a selector changes (design 1.4 and 2.6 rule 7). */
const REPLACEABLE = new Set(['estimated', 'datasheet']);

/**
 * The kinetic.project.json values that follow a new drive motor (design 2.6 rule 7: the selection and the project file
 * agree): robot.motor.rpm becomes the catalog free speed, and robot.maxWheelSpeedIn the free wheel speed through the
 * project's own gear ratio and wheel diameter, tagged `datasheet`, unless the team measured or typed it.  Empty for
 * `sdk`, `custom`, `auto`, or a motor the catalog does not have.
 */
export function driveMotorProjectValues(motorId: string, projectJson: Readonly<Record<string, unknown>> | null | undefined, motors: readonly CatalogMotor[]): SetupProjectValue[] {
  const motor = motors.find((m) => m.id === motorId);
  const robot = projectJson && typeof projectJson.robot === 'object' && projectJson.robot ? (projectJson.robot as Record<string, unknown>) : null;
  if (!motor || !robot) return [];
  const out: SetupProjectValue[] = [];
  const m = robot.motor && typeof robot.motor === 'object' ? (robot.motor as Record<string, unknown>) : null;
  const gear = positive(m?.gearRatio) ? m.gearRatio : 1;
  if (m?.rpm !== motor.freeRpm) out.push({ path: ['robot', 'motor'], key: 'rpm', value: motor.freeRpm });
  if (!m || m.gearRatio === undefined) out.push({ path: ['robot', 'motor'], key: 'gearRatio', value: gear });
  const prov = robot.provenance && typeof robot.provenance === 'object' ? (robot.provenance as Record<string, unknown>).maxWheelSpeedIn : undefined;
  const d = robot.wheelDiameterIn;
  if ((prov === undefined || REPLACEABLE.has(String(prov))) && positive(d)) {
    const speed = ((motor.freeRpm / 60) * Math.PI * d) / gear;
    if (robot.maxWheelSpeedIn !== speed) out.push({ path: ['robot'], key: 'maxWheelSpeedIn', value: speed });
    if (prov !== 'datasheet') out.push({ path: ['robot', 'provenance'], key: 'maxWheelSpeedIn', value: 'datasheet' });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the catalog cross-check

/** The drive's catalog values for Drive Tuning's PUSH_FORWARD and VMAX cross-check (KR 19). */
export interface DriveCatalogRef {
  /** The catalog motor id the drive runs (Setup.DRIVE_MOTOR, or its resolution when it is `auto`). */
  motorId: string;
  /** Drive-encoder ticks per inch: CPR × gear ratio / (π × wheel diameter). */
  ticksPerIn: number | null;
  /** Free wheel speed, in/s: free RPM / 60 × π × wheel diameter / gear ratio. */
  freeSpeedInPerS: number | null;
  /** The odometry pod's ticks per inch (Setup.ODOMETRY_POD), when it is a known pod. */
  podId: string | null;
  podTicksPerIn: number | null;
}

/**
 * The catalog values Drive Tuning compares its measurements with, from the template's drive motor, pod, wheel
 * diameter, and gear ratio.  Null when the template names no catalog motor and no known pod.
 */
export function driveCatalogRef(code: Readonly<Record<string, SetupValue>>, published: Readonly<Record<string, SetupValue>> | null | undefined, motors: readonly CatalogMotor[]): DriveCatalogRef | null {
  const motorId = selectorValue(TEMPLATE_SELECTORS.driveMotor, code, published);
  const motor = motorId ? motors.find((m) => m.id === motorId) : undefined;
  const podId = selectorValue(TEMPLATE_SELECTORS.odometryPod, code, published);
  const pod = podId ? POD_TICKS_PER_IN[podId] : undefined;
  if (!motor && !positive(pod)) return null;
  const d = code[DRIVE_GEOMETRY.wheelDiameterIn];
  const g = code[DRIVE_GEOMETRY.gearRatio] === undefined ? 1 : code[DRIVE_GEOMETRY.gearRatio];
  const geo = positive(d) && positive(g);
  return {
    motorId: motor ? motor.id : '',
    ticksPerIn: motor && geo ? (motor.encoderCountsPerRev * (g as number)) / (Math.PI * (d as number)) : null,
    freeSpeedInPerS: motor && geo ? ((motor.freeRpm / 60) * Math.PI * (d as number)) / (g as number) : null,
    podId: positive(pod) ? (podId as string) : null,
    podTicksPerIn: positive(pod) ? pod : null,
  };
}
