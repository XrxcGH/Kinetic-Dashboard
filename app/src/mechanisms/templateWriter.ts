// Path A of the Mechanisms Save step: the starter template writer.
// When the project folder holds the starter template's map
// (TeamCode/src/main/assets/kinetic/kinetic.template.json), the wizard's values go into RobotConstants.Mechanisms.<Section>
// in place, through the map's own entries (file + class chain + member, never a name alone).  Kinetic never regenerates
// a file and never edits Superstructure, Robot, or any file the map does not list: it lists the lines to paste instead.
//
// This module holds the pure parts the Save step's path A card (pages/mechanisms/PathACard.tsx) shows and acts on: the
// map as path A reads it (over lib/templateProject.ts, the one loader for every page that reads a template project), the
// Devices step's names from the map's hardware roles (templateDevices), the section match, the wizard-value to template-member table, the unit conversions (exact factors only; anything else is
// a "needs a manual edit" row), the writer's TargetEdits, the lines to paste, the missing-class plan (java/templateClass.ts
// generateTemplateClass), and the `output.pathA` state.  Pure and test-importable (node --test): no React, no IPC.
import type { TargetEdit, TargetEditResult } from '../../shared/ipc.ts';
import type { CatalogMotor } from '../../shared/motorCatalog.ts';
import { checkValue, loadTemplateTargetMap } from '../tuning/drive/targetMap.ts';
import { listText } from '../lib/text.ts';
import { compareVersions, extractVersion } from '../../shared/semver.ts';
import { TEMPLATE_CLASS_VERSION } from './templateClasses.ts';
import { TEMPLATE_MAP_PATH, mechanismHardware, parseTemplateProject, type TemplateProject, type TemplateTarget } from '../lib/templateProject.ts';
import { isDerivedTicks } from '../lib/templateSetup.ts';
import { HOMING, homeTimeout } from './java/homeTimeout.ts';
import {
  TEMPLATE_SETPOINTS,
  generateTemplateClass,
  hardwareConstant,
  templateSetpointNames,
  type TemplateClassResult,
  type TemplateSection,
} from './java/templateClass.ts';
import { constantValues } from './java/ownedValues.ts';
import { javaNumber } from './java/javaText.ts';
import { withHoming } from './ownership.ts';
import { MECHANISM_TYPE_LABELS, encoderMotor, isPositionType, parentArm, ticksToUnits } from './types.ts';
import type { AnyKineticMechanism, GainKey, KineticMechanism, MechMotor, MechOutput, MechanismType, MechanismUnits, MotorDirection } from './types.ts';

// ------------------------------------------------------------------------------------------------ the map

/** Where the starter template keeps its map, from the project folder (lib/templateProject.ts TEMPLATE_MAP_PATH). */
export const TEMPLATE_MAP_FILE = TEMPLATE_MAP_PATH;

/** The template section each wizard type writes into (a roller is the Intake, servo positions the Claw). */
export const SECTION_FOR_TYPE: Record<MechanismType, TemplateSection> = {
  lift: 'Lift',
  arm: 'Arm',
  turret: 'Turret',
  flywheel: 'Flywheel',
  roller: 'Intake',
  servo: 'Claw',
};

/** A target-map entry as the template writes it (the in-app extras `mechanism`, `group`, and `poi`). */
export type TemplateEntry = TemplateTarget;

/** The starter template's map as path A uses it. */
export interface TemplateMapRead {
  /** False when the text is not a target map at all (not JSON, or no target list): path A is off. */
  ok: boolean;
  /** The template release (`template.version`); never gated on (its kineticVersion may be stale). */
  templateVersion: string | null;
  /** `hardware`: role → Robot Controller configuration name. */
  hardware: Record<string, string>;
  /** The valid entries (an invalid one is never written). */
  entries: TemplateEntry[];
  /** The loader's sentences, one per problem. */
  errors: string[];
  /** The entries left out, by id (or "Entry N" when the entry has no id). */
  bad: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const NOT_READ: TemplateMapRead = { ok: false, templateVersion: null, hardware: {}, entries: [], errors: [], bad: [] };

/** The map as path A uses it, from the loader's project (lib/templateProject.ts); null reads as "path A is off". */
export function templateMapReadOf(p: TemplateProject | null): TemplateMapRead {
  if (!p) return { ...NOT_READ, errors: ['kinetic.template.json has no target list.'] };
  const bad: string[] = [];
  for (const e of p.errors) {
    const m = /^Entry (\d+)(?: \(([^)]*)\))?:/.exec(e);
    const name = m ? m[2] || `Entry ${m[1]}` : null;
    if (name && !bad.includes(name)) bad.push(name);
  }
  return { ok: true, templateVersion: p.template.version, hardware: { ...p.hardware }, entries: p.targets, errors: p.errors, bad };
}

/** Reads kinetic.template.json's text through the project loader.  Never throws: a map with errors keeps its valid entries. */
export function readTemplateMap(text: string): TemplateMapRead {
  const p = parseTemplateProject(text);
  // the loader says only "not a map"; targetMap.ts names why (not JSON, or no target list), in one sentence
  if (!p) return { ...NOT_READ, errors: loadTemplateTargetMap(text.replace(/^\uFEFF/, '')).errors.slice(0, 1) };
  return templateMapReadOf(p);
}

/** One plain line about a map that is not read whole (null when every entry loaded). */
export function templateMapNotice(read: TemplateMapRead): string | null {
  if (!read.ok) return `Kinetic cannot use the starter template's map: ${read.errors[0] ?? 'kinetic.template.json has no target list.'}`;
  if (!read.bad.length) return null;
  const n = read.bad.length;
  return `Kinetic skips ${n === 1 ? 'one entry' : `${n} entries`} of the starter template's map that ${n === 1 ? 'is' : 'are'} not valid: ${listText(read.bad)}.`;
}

// ------------------------------------------------------------------------------------------------ the section

export interface SectionMatch {
  section: TemplateSection;
  /** The section's entries (mechanism equal to the section), in map order. */
  entries: TemplateEntry[];
  /** RobotConstants.java as the map names it (the file of the section's entries). */
  constantsFile: string;
  /** Every file the section's entries name (normally RobotConstants.java alone). */
  files: string[];
}

export type MatchResult = { ok: true; match: SectionMatch } | { ok: false; reason: string };

const same = (a: string | undefined, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * The template section of a wizard mechanism: the entries whose `mechanism` equals the mechanism's name (any case) and
 * whose section fits its type (lift → Lift, arm → Arm, turret → Turret, flywheel → Flywheel, roller → Intake, servo
 * positions → Claw).  Anything else, a wrist included, keeps path B and path C, with one line saying why.
 */
export function matchSection(name: string, m: Pick<AnyKineticMechanism, 'type' | 'mountedOn'>, read: TemplateMapRead): MatchResult {
  const section = SECTION_FOR_TYPE[m.type];
  const own = `${MECHANISM_TYPE_LABELS[m.type].toLowerCase()}`;
  if (parentArm(m)) return { ok: false, reason: `The starter template has no section for a wrist, so Kinetic saves ${name} as its own class.` };
  const entries = read.entries.filter((e) => same(e.mechanism, section) && e.file.toLowerCase().endsWith('.java'));
  if (!same(name, section) || !entries.length) {
    const hint = entries.length ? ` (its ${own} section is ${section})` : '';
    return { ok: false, reason: `The starter template has no section for ${name}${hint}, so Kinetic saves it as its own class.` };
  }
  const files: string[] = [];
  for (const e of entries) if (!files.includes(e.file)) files.push(e.file);
  const constantsFile = files.find((f) => /(^|\/)RobotConstants\.java$/.test(f)) ?? files[0];
  return { ok: true, match: { section, entries, constantsFile, files } };
}

// ------------------------------------------------------------------------------------------------ device names

/**
 * The `hardware` roles (`<Section>.<device>`) the Devices step fills, in its order: the motors (the first one's encoder
 * measures the mechanism, except an intake's; the rest follow), the limit switch, and the servo.  The same roles path A
 * compares in planValues.
 */
const DEVICE_ROLES: Record<TemplateSection, { motors: string[]; limit?: string; servo?: string }> = {
  Lift: { motors: ['left', 'right'], limit: 'limit' },
  Arm: { motors: ['motor'], limit: 'limit' },
  Turret: { motors: ['motor'] },
  Flywheel: { motors: ['motor', 'follower'] },
  Intake: { motors: ['motor'] },
  Claw: { servo: 'servo', motors: [] },
};

/** The direction constant of each section's motors, in the Devices step's order (the lead motor, then the second). */
const DIRECTION_MEMBERS: Record<TemplateSection, readonly string[]> = {
  Lift: ['LEFT_DIRECTION', 'RIGHT_DIRECTION'],
  Arm: ['DIRECTION'],
  Turret: ['DIRECTION'],
  Flywheel: ['DIRECTION', 'FOLLOWER_DIRECTION'],
  Intake: ['DIRECTION'],
  Claw: [],
};

/** The directions the project's code has, by member.  A member that is not there could not be read. */
export type CodeDirections = Readonly<Record<string, MotorDirection>>;

/** Dry-run-only edits that read the section's direction constants (source.writeTargets; never written). */
export function directionProbes(match: SectionMatch): TargetEdit[] {
  const found = match.entries.filter((e) => DIRECTION_MEMBERS[match.section].includes(e.member));
  return found.map((e) => editOf(e, 'FORWARD', { enable: false, lastWritten: {}, useKinetic: {} }));
}

/** What the writer read for those probes.  Only a plain FORWARD or REVERSE counts, not a constant or an expression. */
export function codeDirectionsOf(probes: readonly TargetEdit[], results: readonly TargetEditResult[]): CodeDirections {
  const out: Record<string, MotorDirection> = {};
  probes.forEach((p, i) => {
    const r = results[i];
    if (r?.status !== 'ok' && r?.status !== 'unchanged') return;
    const v = /(?:^|\.)(FORWARD|REVERSE)$/.exec(r.current?.trim() ?? '');
    if (v) out[p.member] = v[1] as MotorDirection;
  });
  return out;
}

/**
 * One warning while the Devices list and the code's direction constants differ or cannot be compared; null when every
 * one is equal.  It speaks of the file only: what the robot runs is whatever was deployed last.  Null too for a
 * mechanism saved as its own class (path B with a file): that class sets its directions itself, not from the constants.
 */
export function directionWarning(
  kinetic: Pick<KineticMechanism, 'type' | 'motors' | 'output'>,
  match: SectionMatch,
  code: CodeDirections,
): string | null {
  const { section } = match;
  const lead = encoderMotor(kinetic) ?? kinetic.motors.find((x) => !x.follower) ?? kinetic.motors[0];
  if (!lead || (kinetic.output?.path === 'B' && kinetic.output.file)) return null;
  const motors = [lead, ...kinetic.motors.filter((x) => x !== lead)];
  const saved = pathASavedOf(kinetic.output);
  const differ: string[] = [];
  const unread: string[] = [];
  const wanted: string[] = [];
  let byHand = false;
  let kept = false;
  DIRECTION_MEMBERS[section].forEach((member, i) => {
    const motor = motors[i];
    if (!motor) return;
    const constant = `RobotConstants.Mechanisms.${section}.${member}`;
    const now = code[member];
    const name = motor.name.trim() || 'the motor';
    if (now === motor.direction) return;
    if (!now) unread.push(`${constant} (${name}, ${motor.direction} in Kinetic)`);
    else {
      differ.push(`${name} is ${motor.direction} in Kinetic and ${now} in the code (${constant})`);
      const last = saved?.lastWritten[`Mechanisms.${section}.${member}`];
      if (last !== undefined && last !== now) kept = true;
    }
    // The writer never sets a turret's direction (planValues), and cannot set what it cannot read.
    if (section === 'Turret' || !now) byHand = true;
    wanted.push(`${constant} to ${motor.direction}`);
  });
  if (!differ.length && !unread.length) return null;

  const out: string[] = [];
  if (differ.length) out.push(`The motor directions are not in your code yet: ${listText(differ)}.`);
  if (unread.length) out.push(`Kinetic could not compare the direction with ${listText(unread)}.`);
  if (section === 'Lift' || section === 'Arm') out.push(`With a wrong direction, the ${section.toLowerCase()} drives up instead of down.`);
  // one constant by hand means all of them by hand, so the instruction names every one
  if (byHand) out.push(`Before the first START, set ${listText(wanted)} in RobotConstants.java, then build and deploy.`);
  else {
    out.push('Before the first START, press Write the values on the Save step (Starter template), then build and deploy.');
    if (kept) out.push('If its preview says You changed it, check Use Kinetic’s first.');
  }
  return out.join(' ');
}

/** A few words for a directionWarning, for the card and the list of steps. */
export const directionStatus = (warning: string): string =>
  warning.startsWith('The motor directions are not') ? 'Directions not in your code yet' : 'Directions not compared with your code';

export interface TemplateDevices {
  section: TemplateSection;
  /** The configuration names the map gives this mechanism's devices, in the Devices step's order. */
  names: string[];
  /** The edit that fills the device fields that are still empty; null when the map has nothing more to fill. */
  patch: Partial<KineticMechanism> | null;
}

/**
 * The device names the starter template's map gives a mechanism: its `hardware` roles
 * `<Section>.<device>` (lib/templateProject.ts mechanismHardware), for a mechanism that matches a section the way path A
 * does (the section's name in any case, a type that fits it, not a wrist).  The patch only fills what is empty: no
 * motors yet (the map's motors, with the code's directions, else forward, for the Check step to confirm), a motor with no name, no limit
 * switch, or no servo.  Null when the project has no map, the mechanism matches no section, or the map names none of
 * its devices.
 */
export function templateDevices(
  name: string,
  k: Pick<KineticMechanism, 'type' | 'mountedOn' | 'motors' | 'limitSwitch' | 'servo' | 'physics'>,
  project: TemplateProject | null | undefined,
  code: CodeDirections = {},
): TemplateDevices | null {
  const section = SECTION_FOR_TYPE[k.type];
  if (!project || parentArm(k) || !same(name.trim(), section)) return null;
  const hw = mechanismHardware(project, section);
  const roles = DEVICE_ROLES[section];
  const motors = roles.motors.filter((r) => hw[r]).map((r) => ({ role: r, name: hw[r] }));
  const limit = roles.limit && isPositionType(k.type) ? (hw[roles.limit] ?? null) : null;
  const servo = roles.servo && k.type === 'servo' ? (hw[roles.servo] ?? null) : null;
  const names = [...motors.map((m) => m.name), ...(limit ? [limit] : []), ...(servo ? [servo] : [])];
  if (!names.length) return null;

  const patch: Partial<KineticMechanism> = {};
  let next: MechMotor[] | null = null;
  if (k.type !== 'servo' && motors.length) {
    if (!k.motors.length) {
      next = motors.map((m, i) => {
        const member = DIRECTION_MEMBERS[section][roles.motors.indexOf(m.role)];
        const out: MechMotor = { name: m.name, direction: code[member] ?? 'FORWARD' };
        if (i === 0 && section !== 'Intake') out.encoder = true;
        if (i > 0) out.follower = true;
        return out;
      });
    } else {
      const used = new Set(k.motors.map((m) => m.name.trim()).filter(Boolean));
      const free = motors.map((m) => m.name).filter((n) => !used.has(n));
      if (k.motors.some((m) => !m.name.trim()) && free.length) next = k.motors.map((m) => (m.name.trim() || !free.length ? m : { ...m, name: free.shift() as string }));
    }
  }
  if (next) {
    patch.motors = next;
    patch.physics = { ...k.physics, motorCount: Math.max(1, next.length) };
  }
  if (limit && !k.limitSwitch) patch.limitSwitch = limit;
  if (servo && !k.servo) patch.servo = servo;
  return { section, names, patch: Object.keys(patch).length ? patch : null };
}

// ------------------------------------------------------------------------------------------------ units

/** The unit each position section measures in (TEMPLATE RobotConstants: inches above the bottom stop, degrees). */
const POSITION_BASE: Partial<Record<TemplateSection, 'in' | 'deg'>> = { Lift: 'in', Arm: 'deg', Turret: 'deg' };

/**
 * How a wizard value in its units becomes the template's: `f` template units per wizard unit when the relation is exact
 * and fixed (same unit, revolutions to degrees, revolutions per second to RPM); otherwise `perTick` names the template
 * member that relates an encoder tick to its unit (the sum is shown, not done), or both are null (no relation Kinetic
 * knows: the student changes the units in Devices, or types the value).
 */
interface UnitRelation {
  f: number | null;
  /** For encoder ticks: the template expression for ticks per template unit. */
  perTick: string | null;
  /** The template's unit in words. */
  unitWords: string;
}

function unitRelation(section: TemplateSection, units: MechanismUnits, members: ReadonlySet<string>): UnitRelation {
  const base = POSITION_BASE[section];
  if (base) {
    const unitWords = base === 'in' ? 'inches' : 'degrees';
    if (units === base) return { f: 1, perTick: null, unitWords };
    if (base === 'deg' && units === 'rev') return { f: 360, perTick: null, unitWords };
    const tpu = `TICKS_PER_${base.toUpperCase()}`;
    if (units === 'ticks' && members.has(tpu)) return { f: null, perTick: tpu, unitWords };
    return { f: null, perTick: null, unitWords };
  }
  if (section === 'Flywheel') {
    // the wizard measures a flywheel per second, the template per minute of the wheel
    if (units === 'rev') return { f: 60, perTick: null, unitWords: 'RPM' };
    if (units === 'deg') return { f: 60 / 360, perTick: null, unitWords: 'RPM' };
    if (units === 'ticks' && members.has('TICKS_PER_REV') && members.has('GEAR_RATIO')) {
      return { f: null, perTick: '(TICKS_PER_REV × GEAR_RATIO ÷ 60)', unitWords: 'RPM' };
    }
    return { f: null, perTick: null, unitWords: 'RPM' };
  }
  return { f: 1, perTick: null, unitWords: '' };
}

/** What a value is, for the unit conversion: in units (× f), per unit (÷ f), or neither. */
type Quantity = 'unit' | 'perUnit' | 'plain';

// ------------------------------------------------------------------------------------------------ the value plan

export type PathAValue = number | boolean | string;

/** One template member Kinetic has a value for. */
export interface PlanRow {
  id: string;
  entry: TemplateEntry;
  label: string;
  units: string;
  /** Kinetic's value in the template's units; null when Kinetic cannot work it out (a manual row). */
  value: PathAValue | null;
  /**
   * write: sent to the writer.  manual: "needs a manual edit" (`manualText` is what to type when Kinetic can say it).
   * invalid: outside the entry's `valid` range (checkValue), never written.
   */
  status: 'write' | 'manual' | 'invalid';
  manualText?: string | null;
  problem?: string;
}

/** A line Kinetic never writes itself: where it goes, the text, and an optional alternative. */
export interface PasteLine {
  where: string;
  text: string;
  or?: string;
}

export interface ValuePlan {
  section: TemplateSection;
  rows: PlanRow[];
  /** The section's ENABLED entry: an opt-in row that starts off (the student turns the mechanism on). */
  enabled: TemplateEntry | null;
  paste: PasteLine[];
  /** One sentence each: what Kinetic leaves to the student and why. */
  notes: string[];
}

export interface PlanOptions {
  /** The parsed motor catalog (HOME_TIMEOUT_S from the motor's free speed before kV is known). */
  motors?: readonly CatalogMotor[];
}

const GAIN_MEMBERS: readonly [GainKey, string, Quantity][] = [
  ['kS', 'KS', 'plain'],
  ['kG', 'KG', 'plain'],
  ['kV', 'KV', 'perUnit'],
  ['kA', 'KA', 'perUnit'],
  ['kP', 'KP', 'perUnit'],
  ['kI', 'KI', 'perUnit'],
  ['kD', 'KD', 'perUnit'],
];

const round = (v: number): number => Number(javaNumber(v));

/** A value as the preview shows it (numbers as the writer's literal, enums by name). */
export function formatPathAValue(v: PathAValue | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return typeof v === 'number' ? javaNumber(v) : String(v);
}

/**
 * The value plan of a matched mechanism (pure): every template member Kinetic has a value for, converted to the
 * template's units, checked against the entry's `valid`, with the lines to paste for what has no member (named targets
 * the template does not have, device names that differ from the map's) and one note per thing left to the student.
 */
export function planValues(name: string, mech: AnyKineticMechanism, match: SectionMatch, read: TemplateMapRead, opts: PlanOptions = {}): ValuePlan {
  const m = withHoming(mech);
  const { section } = match;
  const byMember = new Map<string, TemplateEntry>();
  for (const e of match.entries) if (!byMember.has(e.member)) byMember.set(e.member, e);
  const members = new Set(byMember.keys());
  const rows: PlanRow[] = [];
  const notes: string[] = [];
  const paste: PasteLine[] = [];
  const rel = unitRelation(section, m.units, members);
  let unitManual = false;
  const turret = section === 'Turret';
  let turretManual = false;

  const row = (entry: TemplateEntry, value: PathAValue | null, status: PlanRow['status'], extra: Partial<PlanRow> = {}): void => {
    rows.push({ id: entry.id, entry, label: entry.label ?? entry.member, units: entry.units, value, status, ...extra });
  };

  /** Adds a member's row: converts, checks, or makes it manual. */
  const add = (member: string, raw: PathAValue | null | undefined, q: Quantity = 'plain', manualOnly = false): void => {
    const entry = byMember.get(member);
    if (!entry || raw === null || raw === undefined) return;
    if (typeof raw === 'number' && !Number.isFinite(raw)) return;
    if (entry.shape !== 'staticField') {
      row(entry, raw, 'manual', { manualText: `${member} = ${formatPathAValue(raw)}`, problem: 'Kinetic writes only plain fields of the starter template.' });
      return;
    }
    if (manualOnly) {
      turretManual = true;
      row(entry, null, 'manual', { manualText: null, problem: 'Measured from the end stop; the starter template measures from forward.' });
      return;
    }
    let value: PathAValue = raw;
    if (typeof raw === 'number' && q !== 'plain') {
      if (rel.f === null) {
        unitManual = true;
        const v = javaNumber(raw);
        const text = !rel.perTick ? null : q === 'unit' ? `${member} = ${v} ÷ ${rel.perTick}` : `${member} = ${v} × ${rel.perTick}`;
        row(entry, null, 'manual', { manualText: text, problem: `Kinetic measured ${name} in ${unitWords(m.units)}; the starter template uses ${rel.unitWords}.` });
        return;
      }
      value = q === 'unit' ? raw * rel.f : raw / rel.f;
    }
    if (typeof value === 'number') value = round(value);
    const problem = checkValue(entry, value);
    if (problem) row(entry, value, 'invalid', { problem });
    else row(entry, value, 'write');
  };

  const position = section === 'Lift' || section === 'Arm' || section === 'Turret';
  const base = POSITION_BASE[section];
  const B = base ? base.toUpperCase() : '';
  const motorsOf = (): { lead: MechMotor | null; others: MechMotor[] } => {
    const lead = encoderMotor(m) ?? m.motors.find((x) => !x.follower) ?? m.motors[0] ?? null;
    return { lead, others: m.motors.filter((x) => x !== lead) };
  };
  const { lead, others } = motorsOf();
  const values = constantValues(m);

  // ---- hardware: directions and how many motors
  const devices: [string, string | null | undefined][] = [];
  if (section === 'Lift') {
    add('LEFT_DIRECTION', lead?.direction);
    add('HAS_RIGHT_MOTOR', lead ? others.length > 0 : null);
    add('RIGHT_DIRECTION', others[0]?.direction);
    devices.push(['Lift.left', lead?.name], ['Lift.right', others[0]?.name], ['Lift.limit', m.limitSwitch]);
    if (others.length > 1) notes.push(`The starter template's lift drives two motors; ${listText(others.slice(1).map((x) => x.name))} ${others.length > 2 ? 'are' : 'is'} left out.`);
  } else if (section === 'Flywheel') {
    add('DIRECTION', lead?.direction);
    add('HAS_FOLLOWER', lead ? others.length > 0 : null);
    add('FOLLOWER_DIRECTION', others[0]?.direction);
    devices.push(['Flywheel.motor', lead?.name], ['Flywheel.follower', others[0]?.name]);
    if (others.length > 1) notes.push(`The starter template's flywheel drives two motors; ${listText(others.slice(1).map((x) => x.name))} ${others.length > 2 ? 'are' : 'is'} left out.`);
  } else if (section === 'Arm' || section === 'Turret' || section === 'Intake') {
    add('DIRECTION', lead?.direction, 'plain', turret);
    if (section === 'Intake') add('USE_SERVOS', lead ? false : null);
    devices.push([`${section}.motor`, lead?.name]);
    if (section === 'Arm') devices.push(['Arm.limit', m.limitSwitch]);
    if (others.length) notes.push(`The starter template's ${section.toLowerCase()} drives one motor; ${listText(others.map((x) => x.name))} ${others.length > 1 ? 'are' : 'is'} left out.`);
  } else if (section === 'Claw') {
    devices.push(['Claw.servo', m.servo]);
  }

  // ---- geometry, limits, homing, and the profile (position sections)
  if (position) {
    if (m.units !== 'ticks' && m.ticksPerUnit != null && m.ticksPerUnit > 0 && rel.f !== null) {
      add(`TICKS_PER_${B}`, round(m.ticksPerUnit / rel.f));
    }
    if (m.limits) {
      add(`MIN_${B}`, m.limits.min, 'unit', turret);
      add(`MAX_${B}`, m.limits.max, 'unit', turret);
    }
    if (section === 'Arm' && m.calibration && m.calibration.horizontalTicks != null) {
      add('HORIZONTAL_DEG', ticksToUnits(m, m.calibration.horizontalTicks), 'unit');
    }
    if (section !== 'Turret') {
      if (m.homing === 'zeroHere') notes.push(`The starter template's ${section.toLowerCase()} always homes at the start; it has no zero here, so homing stays as the template has it.`);
      else if (m.homing) add('HAS_LIMIT_SWITCH', m.homing === 'limitSwitch');
      if (m.homing === 'limitSwitch' && m.limitSwitchEnd === 'max') notes.push(`The starter template homes at the bottom stop; a switch at the top end needs your own code.`);
      const pressed = (mech as unknown as Record<string, unknown>).limitSwitchPressed;
      if (m.homing === 'limitSwitch' && typeof pressed === 'boolean') add('LIMIT_PRESSED_STATE', pressed);
      if (m.homing !== 'zeroHere') {
        add('HOME_VOLTS', HOMING.volts);
        add('HOME_STALL_TPS', HOMING.stallTps);
        add('HOME_STALL_S', HOMING.stallS);
        add('HOME_TIMEOUT_S', homeTimeout(m, opts.motors).seconds);
      }
    }
    if (m.profile) {
      add('MAX_VELOCITY', m.profile.maxVelocity, 'unit');
      add('MAX_ACCELERATION', m.profile.maxAcceleration, 'unit');
    }
  }
  if (m.type !== 'servo' && m.limits) add('MAX_POWER', m.limits.maxPower);

  // ---- gains and the at-target band
  if (m.type !== 'servo' && section !== 'Intake') {
    if (m.gains.source === 'default') notes.push(`The gains are not tuned yet, so the starter template's gains stay.`);
    else for (const [k, member, q] of GAIN_MEMBERS) add(member, m.gains[k], q);
    const tol = section === 'Flywheel' ? values[`TOLERANCE_${m.units.toUpperCase()}_PER_S`] : values[`TOLERANCE_${m.units.toUpperCase()}`];
    add(section === 'Flywheel' ? 'TOLERANCE_RPM' : `TOLERANCE_${B}`, tol, 'unit');
  }

  // ---- servo positions
  if (section === 'Claw' && m.servoRange) {
    add('MIN_POSITION', m.servoRange.min);
    add('MAX_POSITION', m.servoRange.max);
  }

  // ---- named targets: a member by name, or a line to paste (never a new field)
  const rule = TEMPLATE_SETPOINTS[section];
  if (section === 'Intake') {
    if (m.setpoints.length) notes.push(`Kinetic's named speeds (${listText(m.setpoints.map((s) => s.name))}) are speeds; the starter template's intake runs at powers, so its powers stay.`);
  } else {
    const missing: string[] = [];
    const clash: string[] = [];
    for (const s of m.setpoints) {
      const member = `${s.name}_${rule.suffix}`;
      if (members.has(member) && !rule.reserved.includes(member)) {
        add(member, s.value, section === 'Claw' ? 'plain' : 'unit', turret);
        continue;
      }
      if (rule.reserved.includes(member)) {
        // MAX_IN, TOLERANCE_DEG, ...: the template already uses that name for something else (a pasted field would clash)
        clash.push(s.name);
        continue;
      }
      const v = section === 'Claw' ? s.value : rel.f !== null && !turret ? s.value * rel.f : null;
      if (v !== null) {
        missing.push(s.name);
        paste.push({
          where: `RobotConstants.Mechanisms.${section}`,
          text: javaField('double', member, javaNumber(v)),
          or: `then add ${s.name} to ${section}.Setpoint`,
        });
      }
    }
    if (missing.length) {
      notes.push(`The starter template's ${section.toLowerCase()} has no ${listText(missing)}, so Kinetic lists ${missing.length === 1 ? 'it' : 'them'} to paste and adds no field.`);
    }
    if (clash.length) {
      notes.push(`The starter template already uses the name${clash.length === 1 ? '' : 's'} ${listText(clash)} for another value, so rename ${clash.length === 1 ? 'that target' : 'those targets'} in Kinetic to save ${clash.length === 1 ? 'it' : 'them'}.`);
    }
  }

  // ---- device names: the map's roles
  for (const [role, device] of devices) {
    if (!device) continue;
    const configured = read.hardware[role];
    const constant = hardwareConstant(role);
    if (configured === undefined || !constant) {
      notes.push(`The starter template's map has no ${role} device, so ${device} is not used.`);
    } else if (configured !== device) {
      paste.push({
        where: 'RobotConstants.Hardware',
        text: javaField('String', constant, JSON.stringify(device), true),
        or: `or rename ${device} to ${configured} in the Robot Controller configuration`,
      });
    }
  }

  if (unitManual) {
    notes.push(
      rel.perTick
        ? `Kinetic measured ${name} in encoder ticks, so values in ${rel.unitWords} need you: each one shows the math.`
        : `Kinetic measured ${name} in ${unitWords(m.units)}, and the starter template uses ${rel.unitWords}: change the units in Devices and calibrate again, or type these values yourself.`,
    );
  }
  if (turretManual) {
    notes.push('The starter template measures the turret from forward, counterclockwise; Kinetic measured it from its end stop. Set its direction, limits, and angles yourself.');
  }
  return { section, rows, enabled: byMember.get('ENABLED') ?? null, paste, notes };
}

/** One Java field declaration, as the student pastes it. */
const javaField = (type: string, member: string, value: string, final = false): string =>
  `public static ${final ? 'final ' : ''}${type} ${member} = ${value};`;

const unitWords = (u: MechanismUnits): string => ({ in: 'inches', deg: 'degrees', rev: 'revolutions', ticks: 'encoder ticks' })[u];

// ------------------------------------------------------------------------------------------------ edits (rules 1, 3, 4)

export interface PathAChoices {
  /** Write ENABLED = true (the opt-in row; off by default). */
  enable: boolean;
  /** What Kinetic wrote last, by target id (rule 3). */
  lastWritten: Readonly<Record<string, PathAValue>>;
  /** "Use Kinetic's" picks for values changed in code (default: keep yours). */
  useKinetic: Readonly<Record<string, boolean>>;
}

function editOf(entry: TemplateEntry, value: PathAValue, c: PathAChoices): TargetEdit {
  const e: TargetEdit = { id: entry.id, file: entry.file, classChain: [...entry.classChain], member: entry.member, shape: { kind: 'staticField' }, value };
  if (Object.prototype.hasOwnProperty.call(c.lastWritten, entry.id)) e.lastWritten = c.lastWritten[entry.id];
  if (entry.replaceableDefaults?.length) e.replaceableDefaults = [...entry.replaceableDefaults];
  if (c.useKinetic[entry.id]) e.ownership = 'useKinetic';
  return e;
}

/**
 * The writer's edits of a plan: every write row (and ENABLED = true when picked), scoped by the entry's file, class
 * chain, and member.  Manual and invalid rows are never sent.  No `// Kinetic:` comment: the diff is value tokens only.
 */
export function pathAEdits(plan: ValuePlan, c: PathAChoices): TargetEdit[] {
  const out = plan.rows.filter((r) => r.status === 'write' && r.value !== null).map((r) => editOf(r.entry, r.value as PathAValue, c));
  if (c.enable && plan.enabled) out.push(editOf(plan.enabled, true, c));
  return out;
}

/** A dry-run-only edit that reads ENABLED's value in code without writing it (the preview shows whether it is on). */
export function enabledProbe(plan: ValuePlan): TargetEdit | null {
  return plan.enabled ? editOf(plan.enabled, true, { enable: true, lastWritten: {}, useKinetic: {} }) : null;
}

/** What a real write did, and the lastWritten to keep (a kept value of yours keeps the old record). */
export interface PathAOutcome {
  written: string[];
  unchanged: string[];
  kept: string[];
  needsYou: string[];
  stale: boolean;
  backups: string[];
  lastWritten: Record<string, PathAValue>;
}

export function pathAOutcome(edits: readonly TargetEdit[], results: readonly TargetEditResult[], lastWritten: Readonly<Record<string, PathAValue>>): PathAOutcome {
  const out: PathAOutcome = { written: [], unchanged: [], kept: [], needsYou: [], stale: false, backups: [], lastWritten: { ...lastWritten } };
  edits.forEach((e, i) => {
    const r = results.find((x) => x.id === e.id) ?? results[i];
    const k = e.id ?? e.member;
    if (!r) return;
    if (r.status === 'ok' || r.status === 'unchanged') {
      out.lastWritten[k] = e.value;
      (r.status === 'ok' ? out.written : out.unchanged).push(k);
    } else if (r.status === 'yoursChanged') out.kept.push(k);
    else if (r.status === 'stale') out.stale = true;
    else out.needsYou.push(k);
    const b = r.backupInfo?.backup ?? r.backup;
    if (b && !out.backups.includes(b)) out.backups.push(b);
  });
  if (out.stale) out.lastWritten = { ...lastWritten };
  return out;
}

// ------------------------------------------------------------------------------------------------ the preview table

export type PathARowStatus = TargetEditResult['status'] | 'invalid' | 'needsYou';

export interface PathAPreviewRow {
  id: string;
  label: string;
  units: string;
  /** The value in code now (the writer's `current`), or null before a preview or when it was not found. */
  code: string | null;
  /** Kinetic's value, or what to type for a manual row. */
  kinetic: string;
  status: PathARowStatus;
  /** One sentence for rows that are not a plain change. */
  message: string | null;
}

/** The rows of the preview: the writer's answer for each edit, then the plan's manual and invalid rows. */
export function pathAPreviewRows(plan: ValuePlan, edits: readonly TargetEdit[], results: readonly TargetEditResult[]): PathAPreviewRow[] {
  const out: PathAPreviewRow[] = [];
  edits.forEach((e, i) => {
    const r = results.find((x) => x.id === e.id) ?? results[i];
    const entry = (e.id === plan.enabled?.id ? plan.enabled : plan.rows.find((x) => x.id === e.id)?.entry) ?? null;
    const status = r?.status ?? 'missing';
    let message: string | null = null;
    if (status === 'yoursChanged') message = `You changed this in code. Kinetic keeps yours (${r?.current?.trim() ?? '—'}) unless you pick its ${formatPathAValue(e.value)}.`;
    else if (status === 'missing') message = r?.error ?? 'Not found in your code. Kinetic never adds a field.';
    else if (status === 'manual' || status === 'reference') message = r?.manualText ? `Type it yourself: ${r.manualText}` : (r?.error ?? 'Type it yourself.');
    else if (status === 'stale') message = 'The file changed since the preview.';
    else if (status === 'ok' && e.id && isDerivedTicks(e.id) && Number(r?.current?.trim().replace(/[dDfF]$/, '')) === 0) {
      // A ticks field at 0 means "derive" in the starter template: a measured value replaces the derived one.
      message = 'Your code derives this from the selected motor (0). Kinetic writes the measured value, which then wins.';
    }
    out.push({
      id: e.id ?? e.member,
      label: entry?.label ?? e.member,
      units: entry?.units ?? '',
      code: r?.current?.trim() ?? null,
      kinetic: formatPathAValue(e.value),
      status,
      message,
    });
  });
  for (const row of plan.rows) {
    if (row.status === 'write') continue;
    out.push({
      id: row.id,
      label: row.label,
      units: row.units,
      code: null,
      kinetic: row.status === 'manual' ? (row.manualText ?? '—') : formatPathAValue(row.value),
      status: row.status === 'invalid' ? 'invalid' : 'needsYou',
      message: row.problem ?? null,
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ a missing class (rule 2)

/** The class file of a section, next to RobotConstants.java (subsystems/mechanisms/<Section>.java). */
export function templateClassFile(match: SectionMatch): string {
  const f = match.constantsFile.replace(/\\/g, '/');
  return `${f.slice(0, f.lastIndexOf('/') + 1)}subsystems/mechanisms/${match.section}.java`;
}

/** The section's class from the map (java/templateClass.ts generateTemplateClass), or one sentence why Kinetic cannot create it. */
export function planTemplateClass(match: SectionMatch, read: TemplateMapRead, date?: string): TemplateClassResult {
  // A newer template, or one whose version cannot be read, would get a class that lacks its protections or does not compile.
  const version = extractVersion(read.templateVersion);
  if (!version || compareVersions(version, TEMPLATE_CLASS_VERSION) > 0) {
    const file = templateClassFile(match);
    const folder = file.slice(0, file.lastIndexOf('/'));
    const own = match.constantsFile.replace(/\\/g, '/').replace(/^.*src\/main\/java\//, '').split('/').slice(0, -1).join('.');
    const rename = own === 'org.firstinspires.ftc.teamcode' ? '' : ` Then change org.firstinspires.ftc.teamcode in its package and import lines to ${own}.`;
    return {
      ok: false,
      error: `${match.section}.java is missing, and Kinetic cannot create it for this version of the template. Copy it from https://github.com/XrxcGH/Kinetic-FTC-Template (folder TeamCode/src/main/java/org/firstinspires/ftc/teamcode/subsystems/mechanisms) into ${folder}.${rename}`,
    };
  }
  return generateTemplateClass({
    section: match.section,
    constantsFile: match.constantsFile,
    members: match.entries.map((e) => e.member),
    hardwareRoles: Object.keys(read.hardware),
    ...(date ? { date } : {}),
  });
}

/** How the template's code calls a section's named target (the Try it card and the lines to paste). */
const VERB: Record<TemplateSection, string> = { Lift: 'goTo', Arm: 'goTo', Turret: 'aim', Flywheel: 'spin', Intake: 'run', Claw: 'set' };
const variable = (section: TemplateSection): string => section.charAt(0).toLowerCase() + section.slice(1);

/** The named targets a path A write put into the template (SCORE from Mechanisms.Lift.SCORE_IN; never MAX_IN or HOME_VOLTS). */
export function pathASetpointsWritten(saved: PathASaved): string[] {
  const prefix = `Mechanisms.${saved.section}.`;
  const members = Object.keys(saved.lastWritten)
    .filter((id) => id.startsWith(prefix))
    .map((id) => id.slice(prefix.length));
  return templateSetpointNames(saved.section, members);
}

/** `lift.goTo(Lift.Setpoint.SCORE)`. */
export function templateCall(section: TemplateSection, setpoint: string): string {
  return `${variable(section)}.${VERB[section]}(${section}.Setpoint.${setpoint})`;
}

/**
 * Rule 2's lines for Robot and Superstructure, which Kinetic never edits: the template's own Robot and Superstructure
 * already use every section, so these matter only where a team took the section out of them.
 */
export function classPasteLines(section: TemplateSection, packageName: string, setpoint: string | null): PasteLine[] {
  const v = variable(section);
  const lines: PasteLine[] = [
    { where: 'Robot and Superstructure (imports)', text: `import ${packageName}.${section};` },
    { where: 'Robot, at INIT', text: `${v} = RobotConstants.Mechanisms.${section}.ENABLED ? new ${section}(hardwareMap) : null;` },
    { where: 'Robot, every loop', text: `if (${v} != null) ${v}.update();` },
  ];
  if (setpoint) lines.push({ where: 'Superstructure, in a state that uses it', text: `if (${v} != null) ${templateCall(section, setpoint)};` });
  return lines;
}

/**
 * Lines to paste as one block of Java the student can copy: each group under a comment that says where it goes (and
 * the alternative, if any), in order.
 */
export function pasteText(lines: readonly PasteLine[]): string {
  const out: string[] = [];
  let head: string | null = null;
  for (const l of lines) {
    const h = `// ${l.where}${l.or ? `: ${l.or}` : ''}`;
    if (h !== head || l.or) out.push(h);
    head = h;
    out.push(l.text);
  }
  return out.length ? `${out.join('\n')}\n` : '';
}

// ------------------------------------------------------------------------------------------------ output.pathA

/**
 * What a path A write keeps in `output.pathA` (parseKinetic keeps unknown keys; types.ts is unchanged): the section, the
 * template release, RobotConstants.java, and the values Kinetic last wrote there by target id (numbers, booleans, and
 * enum names, so it stays out of `output.lastWritten`, which holds numbers only).  `output.file` stays null: that key
 * means a class Kinetic generated (path B).
 */
export interface PathASaved {
  section: TemplateSection;
  templateVersion: string | null;
  file: string;
  lastWritten: Record<string, PathAValue>;
}

/** The path A state of an output (path A only), with lastWritten checked; null otherwise. */
export function pathASavedOf(output: MechOutput | null | undefined): PathASaved | null {
  if (!output || output.path !== 'A') return null;
  const raw = (output as MechOutput & { pathA?: unknown }).pathA;
  if (!isRecord(raw) || typeof raw.section !== 'string' || typeof raw.file !== 'string' || !raw.file) return null;
  const section = (Object.values(SECTION_FOR_TYPE) as string[]).includes(raw.section) ? (raw.section as TemplateSection) : null;
  if (!section) return null;
  const lastWritten: Record<string, PathAValue> = {};
  if (isRecord(raw.lastWritten)) {
    for (const [k, v] of Object.entries(raw.lastWritten)) {
      if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean' || (typeof v === 'string' && v)) lastWritten[k] = v;
    }
  }
  return { section, templateVersion: typeof raw.templateVersion === 'string' ? raw.templateVersion : null, file: raw.file, lastWritten };
}

/** The output a path A write saves: path A with its state; a hub PIDF values file saved before stays listed. */
export function pathAOutput(prev: MechOutput | null | undefined, saved: PathASaved): MechOutput & { pathA: PathASaved } {
  const hub = (prev as (MechOutput & { hubPidf?: unknown }) | null | undefined)?.hubPidf;
  return { path: 'A', file: null, lastWritten: {}, pathA: saved, ...(hub !== undefined ? { hubPidf: hub } : {}) };
}
