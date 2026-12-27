// Path A: a mechanism class that the starter template has and the team's project does not.
import { listText } from '../../lib/text.ts';
import { TEMPLATE_CLASS_JAVA } from '../templateClasses.ts';
import { packageForPath } from './javaText.ts';
import { today } from './options.ts';

/** The starter template's mechanism sections, in the order of RobotConstants.Mechanisms. */
export const TEMPLATE_SECTIONS = ['Lift', 'Arm', 'Flywheel', 'Turret', 'Intake', 'Claw'] as const;
export type TemplateSection = (typeof TEMPLATE_SECTIONS)[number];

/**
 * How a starter-template section names its setpoints: `<NAME>_<suffix>` members of RobotConstants.Mechanisms.<Section>
 * other than the reserved ones (limits, tolerance, geometry), read by the class's Setpoint.<accessor>().  `required`:
 * the setpoints the class itself uses by name (Intake holds after IN, Claw opens and closes).
 */
export interface TemplateSetpointRule {
  suffix: string;
  reserved: readonly string[];
  accessor: string;
  enumDoc: string;
  valueDoc: string;
  required: readonly string[];
}

export const TEMPLATE_SETPOINTS: Record<TemplateSection, TemplateSetpointRule> = {
  Lift: { suffix: 'IN', reserved: ['TICKS_PER_IN', 'MIN_IN', 'MAX_IN', 'TOLERANCE_IN'], accessor: 'inches', enumDoc: 'The named positions', valueDoc: 'This position in inches', required: [] },
  Arm: { suffix: 'DEG', reserved: ['TICKS_PER_DEG', 'MIN_DEG', 'MAX_DEG', 'TOLERANCE_DEG', 'HORIZONTAL_DEG'], accessor: 'degrees', enumDoc: 'The named angles', valueDoc: 'This angle in degrees', required: [] },
  Flywheel: { suffix: 'RPM', reserved: ['MAX_RPM', 'TOLERANCE_RPM'], accessor: 'rpm', enumDoc: 'The named speeds', valueDoc: 'This speed in wheel RPM', required: [] },
  Turret: { suffix: 'DEG', reserved: ['TICKS_PER_DEG', 'MIN_DEG', 'MAX_DEG', 'TOLERANCE_DEG'], accessor: 'degrees', enumDoc: 'The named angles', valueDoc: 'This angle in degrees', required: [] },
  Intake: { suffix: 'POWER', reserved: ['MAX_POWER'], accessor: 'power', enumDoc: 'The named roller powers', valueDoc: 'This roller power from -1 to 1', required: ['IN', 'OUT', 'HOLD'] },
  Claw: { suffix: 'POSITION', reserved: ['MIN_POSITION', 'MAX_POSITION'], accessor: 'position', enumDoc: 'The named positions', valueDoc: 'This servo position from 0 to 1', required: ['OPEN', 'CLOSED'] },
};

/** The setpoint names a section's members hold, in member order (STOW_IN, SCORE_IN → STOW, SCORE). */
export function templateSetpointNames(section: TemplateSection, members: readonly string[]): string[] {
  const rule = TEMPLATE_SETPOINTS[section];
  const end = `_${rule.suffix}`;
  const out: string[] = [];
  for (const k of members) {
    if (!k.endsWith(end) || rule.reserved.includes(k)) continue;
    const n = k.slice(0, -end.length);
    if (/^[A-Z][A-Z0-9_]*$/.test(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * The RobotConstants.Hardware constant of a template hardware role (`<Section>.<device>`): the section
 * in capitals, then the device in capitals unless it is the section's only motor or servo ("Lift.left" → LIFT_LEFT,
 * "Arm.motor" → ARM, "Flywheel.follower" → FLYWHEEL_FOLLOWER).  Null for a role with no section.
 */
export function hardwareConstant(role: string): string | null {
  const m = /^([A-Za-z]\w*)\.([A-Za-z]\w*)$/.exec(role);
  if (!m) return null;
  const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
  return m[2] === 'motor' || m[2] === 'servo' ? snake(m[1]) : `${snake(m[1])}_${snake(m[2])}`;
}

export interface TemplateClassInput {
  section: TemplateSection;
  /** RobotConstants.java as the template's map names it (project-relative). */
  constantsFile: string;
  /** The members of RobotConstants.Mechanisms.<Section> the map lists. */
  members: readonly string[];
  /** The roles of the map's `hardware` object. */
  hardwareRoles: readonly string[];
  /** Date in the header comment (YYYY-MM-DD); default today. */
  date?: string;
}

export type TemplateClassResult =
  | { ok: true; className: string; file: string; packageName: string; text: string; needs: string[] }
  | { ok: false; error: string };

function templateSetpointEnum(section: TemplateSection, names: readonly string[]): string {
  const rule = TEMPLATE_SETPOINTS[section];
  const value = (n: string) => `RobotConstants.Mechanisms.${section}.${n}_${rule.suffix}`;
  const L = [
    `    /** ${rule.enumDoc}; each reads its value from {@code RobotConstants.Mechanisms.${section}} when used. */`,
    '    public enum Setpoint {',
    `        ${names.join(', ')};`,
    '',
    `        /** ${rule.valueDoc}, from RobotConstants (tunable live). */`,
    `        public double ${rule.accessor}() {`,
  ];
  if (names.length === 1) {
    L.push(`            return ${value(names[0])};`);
  } else {
    L.push('            switch (this) {');
    for (const n of names.slice(1)) L.push(`                case ${n}:`, `                    return ${value(n)};`);
    L.push(`                case ${names[0]}:`, '                default:', `                    return ${value(names[0])};`, '            }');
  }
  L.push('        }', '    }');
  return L.join('\n');
}

/**
 * Path A, rule 2: the starter template's class for a section whose RobotConstants section exists but whose
 * subsystems/mechanisms/<Section>.java is gone.  The text is the
 * template's own class (templateClasses.ts), placed next to RobotConstants.java, with the Setpoint enum built from the
 * setpoint members the map lists.  It reads only RobotConstants.Mechanisms.<Section> members the map lists and the
 * Hardware constants of the map's roles; when one is missing, it refuses with one sentence (never a guessed field).
 * `needs`: the helper classes it uses (MechanismBattery, Homing, util/Units), for the caller to check they exist.
 */
export function generateTemplateClass(input: TemplateClassInput): TemplateClassResult {
  const { section } = input;
  const className = section;
  const file = input.constantsFile.replace(/\\/g, '/');
  const root = /\/RobotConstants\.java$/.test(file) ? packageForPath(file) : null;
  if (!root) return { ok: false, error: `The starter template's map does not say where RobotConstants.java is, so Kinetic cannot create ${className}.java.` };
  const dir = file.slice(0, file.lastIndexOf('/'));
  const names = templateSetpointNames(section, input.members);
  const missingSetpoints = TEMPLATE_SETPOINTS[section].required.filter((n) => !names.includes(n));
  if (!names.length || missingSetpoints.length) {
    const what = missingSetpoints.length ? listText(missingSetpoints.map((n) => `${n}_${TEMPLATE_SETPOINTS[section].suffix}`), 'and') : 'named setpoints';
    return { ok: false, error: `RobotConstants.Mechanisms.${section} in the starter template's map has no ${what}, so Kinetic cannot create ${className}.java.` };
  }
  const packageName = `${root}.subsystems.mechanisms`;
  const date = input.date ?? today();
  const header = [
    `// Created by Kinetic Mechanism Setup on ${date} from the starter template's map. Every value it reads is in`,
    `// RobotConstants.Mechanisms.${section}; Kinetic never replaces this file.`,
  ].join('\n');
  const text = TEMPLATE_CLASS_JAVA[section]
    .replace('@PKG@', packageName)
    .replace(/@ROOT@/g, root)
    .replace('@HEADER@', header)
    .replace('@SETPOINTS@', templateSetpointEnum(section, names));
  const have = new Set(input.members);
  const missing: string[] = [];
  for (const m of text.matchAll(/RobotConstants\.Mechanisms\.(\w+)\.(\w+)/g)) {
    const k = m[1] === section ? m[2] : `${m[1]}.${m[2]}`;
    if ((m[1] !== section || !have.has(m[2])) && !missing.includes(k)) missing.push(k);
  }
  const devices = new Set(input.hardwareRoles.filter((r) => r.startsWith(`${section}.`)).map(hardwareConstant));
  for (const m of text.matchAll(/RobotConstants\.Hardware\.(\w+)/g)) {
    const k = `the ${m[1]} device`;
    if (!devices.has(m[1]) && !missing.includes(k)) missing.push(k);
  }
  if (missing.length) {
    return { ok: false, error: `RobotConstants.Mechanisms.${section} in the starter template's map has no ${listText(missing, 'and')}, so Kinetic cannot create ${className}.java.` };
  }
  const needs: string[] = [];
  if (/\bMechanismBattery\b/.test(text)) needs.push(`${dir}/subsystems/mechanisms/MechanismBattery.java`);
  if (/\bnew Homing\(\)/.test(text)) needs.push(`${dir}/subsystems/mechanisms/Homing.java`);
  if (text.includes(`import ${root}.util.Units;`)) needs.push(`${dir}/util/Units.java`);
  return { ok: true, className, file: `${dir}/subsystems/mechanisms/${className}.java`, packageName, text, needs };
}
