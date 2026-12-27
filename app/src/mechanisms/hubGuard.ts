// The Save step's hub velocity guard (Mechanisms; lane R1 mech-guard).  A Kinetic flywheel or roller class runs its
// motors in RUN_WITHOUT_ENCODER with volts gains.  When the team's code already runs one of those motors with the hub's
// own velocity loop (DcMotorEx.setVelocity, setVelocityPIDFCoefficients, setPIDFCoefficients(RUN_USING_ENCODER, ...), or
// setMode(RUN_USING_ENCODER)), the two controllers fight.  This module:
//   - decides which source files to read and turns the scanner's calls (electron/lib/hubVelocityUse.ts
//     findHubVelocityUse) into hits with the project-relative file;
//   - adds what the robot already reported: the Check step's Run mode reading (a motor left in RUN_USING_ENCODER), with
//     no new library reads;
//   - words the warning card;
//   - plans the "hub PIDF values" file: a small constants class with the hub's F, P, I, and D starting values from the
//     MAX SPEED recipe (tuning/burst.ts hubPidfFromMaxSpeed: F = 32,767 ÷ the measured max ticks/s, UNVERIFIED as a
//     formula, MECHANISM-TOOLS-SPEC D11 and §4.7.5), the named speeds in ticks per second for setVelocity, and Kinetic's
//     measured volts gains with their units, kept for reference.  Volts gains are never converted into hub units (D11:
//     the hub's units and loop rate are not measured yet); that is the one recipe that gives the hub's F and P.
// Pure (no fs, no React): the Save step reads the files and the card runs and calls this.  Tests:
// tests/mechanisms/hubGuard.test.mjs.
import { findHubVelocityUse, type HubVelocityCall, type HubVelocityUse } from '../../electron/lib/hubVelocityUse.ts';
import { hubPidfFromMaxSpeed, maxSpeedTps, type HubPidf, type MaxSpeedResult } from '../tuning/burst.ts';
import { javaNumber, packageForPath } from './java/javaText.ts';
import { folderOrDefault, folderProblem, normalizePath } from './ownership.ts';
import { MECHANISM_TYPE_LABELS, isMotorType, isPositionType } from './types.ts';
import type { AnyKineticMechanism, MechanismType, MechanismUnits, MechOutput } from './types.ts';
import { isJavaIdentifier } from './validate.ts';

// ------------------------------------------------------------------------------------------------ which mechanisms

/** The guard is for the velocity classes: a flywheel or a roller. */
export const hubGuardApplies = (type: MechanismType): boolean => isMotorType(type) && !isPositionType(type);

/** The most source files the Save step reads for the guard. */
export const HUB_SCAN_MAX_FILES = 600;

/**
 * True for a project file the guard reads: Java or Kotlin under a source folder, not the Kinetic library copy
 * (com/kinetic), and not a build output.
 */
export function isGuardSource(file: string): boolean {
  const p = normalizePath(file);
  if (!/\.(java|kt)$/i.test(p)) return false;
  if (/(^|\/)com\/kinetic\//.test(p)) return false;
  if (/(^|\/)(build|\.git|\.gradle|node_modules)\//.test(p)) return false;
  return true;
}

// ------------------------------------------------------------------------------------------------ hits

/** A call in the team's code, or the run mode the robot reported. */
export type HubGuardHit =
  | ({ kind: 'code'; file: string } & HubVelocityUse)
  | { kind: 'robot'; motor: string; mode: string };

/** The guard's hits in one file (`file` is project-relative, shown to the student). */
export function scanSourceForHub(file: string, text: string, motorNames: readonly string[]): HubGuardHit[] {
  if (!text || !/\bset(Velocity|VelocityPIDFCoefficients|PIDFCoefficients|Mode)\s*\(/.test(text)) return [];
  return findHubVelocityUse(text, motorNames).map((u) => ({ kind: 'code' as const, file: normalizePath(file), ...u }));
}

/** The Check step's Run mode reading, as a check line (mechanismStore readChecks). */
export interface ModeLine {
  id: string;
  modes?: Record<string, string | null>;
}

/**
 * What the robot already reported: each mechanism motor the Run mode check found in RUN_USING_ENCODER (the mode the
 * team's own code left).  Kinetic adds no read for this.
 */
export function robotModeHits(lines: readonly ModeLine[] | null | undefined, motorNames: readonly string[]): HubGuardHit[] {
  const out: HubGuardHit[] = [];
  const seen = new Set<string>();
  for (const l of lines ?? []) {
    if (l.id !== 'runMode' || !l.modes) continue;
    for (const [motor, mode] of Object.entries(l.modes)) {
      if (mode !== 'RUN_USING_ENCODER' || !motorNames.includes(motor) || seen.has(motor)) continue;
      seen.add(motor);
      out.push({ kind: 'robot', motor, mode });
    }
  }
  return out;
}

const RANK = (h: HubGuardHit): number => (h.kind === 'robot' ? 1 : h.how === 'file' ? 2 : 0);

/** Hits in the order the card shows them: calls tied to the motor, then the robot's reading, then the guesses. */
export function sortHubHits(hits: readonly HubGuardHit[]): HubGuardHit[] {
  return [...hits].sort((a, b) => {
    const r = RANK(a) - RANK(b);
    if (r) return r;
    if (a.kind === 'code' && b.kind === 'code') return a.file.localeCompare(b.file) || a.line - b.line;
    return a.motor.localeCompare(b.motor);
  });
}

/** The motors the hits name, in order, once each. */
export const hubHitMotors = (hits: readonly HubGuardHit[]): string[] => [...new Set(hits.map((h) => h.motor))];

const CALL_WORDS: Record<HubVelocityCall, string> = {
  setVelocity: 'setVelocity',
  setVelocityPIDFCoefficients: 'setVelocityPIDFCoefficients',
  setPIDFCoefficients: 'setPIDFCoefficients with RUN_USING_ENCODER',
  setMode: 'RUN_USING_ENCODER',
};

/** The file name and line, as `Shooter.java:42`. */
export const hitPlace = (h: Extract<HubGuardHit, { kind: 'code' }>): string => `${h.file.split('/').pop() ?? h.file}:${h.line}`;

/** The warning sentence for one hit. */
export function hubHitMessage(h: HubGuardHit, type: MechanismType): string {
  const cls = `A Kinetic ${MECHANISM_TYPE_LABELS[type].toLowerCase()} class would fight it.`;
  if (h.kind === 'robot') {
    return `${h.motor} was in RUN_USING_ENCODER when Check read its run mode, so your code runs it with the hub's velocity control. ${cls}`;
  }
  if (h.how === 'file') {
    return `${h.motor} may already use the hub's velocity control in ${hitPlace(h)} (${CALL_WORDS[h.call]} on ${h.receiver ?? 'a motor'}, in a file that names ${h.motor}). ${cls}`;
  }
  return `${h.motor} already uses the hub's velocity control in ${hitPlace(h)}. ${cls}`;
}

// ------------------------------------------------------------------------------------------------ the hub PIDF values file

/** The class that holds the hub PIDF values: `ShooterHubPidf` for Shooter (a trailing "Mechanism" is dropped). */
export function hubConstantsClassName(name: string): string {
  const base = (name.charAt(0).toUpperCase() + name.slice(1)).replace(/Mechanism$/, '') || 'Mechanism';
  return `${base}HubPidf`;
}

/** Where a hub PIDF values file was written (kept in the mechanism's output as `hubPidf`; parseKinetic keeps it). */
export interface HubPidfSaved {
  file: string;
  values: Record<string, number>;
}

/** The hub PIDF values file of a mechanism's output, or null. */
export function hubPidfSavedOf(output: MechOutput | null | undefined): HubPidfSaved | null {
  const raw = (output as (MechOutput & { hubPidf?: unknown }) | null | undefined)?.hubPidf;
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { file?: unknown; values?: unknown };
  if (typeof o.file !== 'string' || !o.file) return null;
  const values: Record<string, number> = {};
  if (o.values && typeof o.values === 'object') {
    for (const [k, v] of Object.entries(o.values as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) values[k] = v;
  }
  return { file: o.file, values };
}

/** The output to keep after writing the hub PIDF values file: a path C output keeps its other settings. */
export function withHubPidf(output: MechOutput | null | undefined, saved: HubPidfSaved): MechOutput {
  const base: MechOutput = output && output.path === 'C' ? { ...output } : { path: 'C', file: null, lastWritten: {} };
  return { ...base, hubPidf: saved } as MechOutput;
}

const UNIT_ABBR: Record<MechanismUnits, string> = { ticks: 'tick', rev: 'rev', deg: 'deg', in: 'in' };

/** A velocity mechanism's volts gains with their units (V; per unit/s; per unit/s²). */
export function velocityGainUnits(units: MechanismUnits): Record<'kS' | 'kV' | 'kA' | 'kP' | 'kI' | 'kD', string> {
  const u = UNIT_ABBR[units];
  return { kS: 'V', kV: `V per (${u}/s)`, kA: `V per (${u}/s²)`, kP: `V per (${u}/s)`, kI: `V per ${u}`, kD: `V per (${u}/s²)` };
}

const GAIN_ORDER = ['kS', 'kV', 'kA', 'kP', 'kI', 'kD'] as const;

/** YYYY-MM-DD in local time. */
const localDate = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Text safe inside a Java comment (no comment end, one line). */
const commentSafe = (s: string): string => s.replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' ');

export type HubConstantsPlan =
  | {
      ok: true;
      file: string;
      className: string;
      packageName: string;
      text: string;
      /** Constant name → value, as written. */
      values: Record<string, number>;
      /** The hub's starting values, or null when no MAX SPEED run is known. */
      hub: HubPidf | null;
      /** Named speeds left out because ticks per unit is not known. */
      speedsLeftOut: boolean;
    }
  | { ok: false; errors: string[] };

export interface HubConstantsOptions {
  /** The MAX SPEED run's result, when one ran this session. */
  maxSpeed?: MaxSpeedResult | null;
  /** The motors the guard found (named in the usage comment). */
  motors?: readonly string[];
  /** YYYY-MM-DD for the header (tests pass a fixed one). */
  date?: string;
}

/**
 * The hub PIDF values file for a flywheel or roller: hub starting values from MAX SPEED when it ran, the named speeds
 * in ticks per second, and the measured volts gains with units.  Never converts volts gains into hub units.
 */
export function planHubConstants(name: string, m: AnyKineticMechanism, folder: string | null | undefined, opts: HubConstantsOptions = {}): HubConstantsPlan {
  if (!hubGuardApplies(m.type)) return { ok: false, errors: ['Hub PIDF values are for a flywheel or a roller.'] };
  const dir = folderOrDefault(folder);
  const problem = folderProblem(dir);
  if (problem) return { ok: false, errors: [problem] };
  const className = hubConstantsClassName(name);
  if (!isJavaIdentifier(className)) return { ok: false, errors: [`${className} is not a Java class name. Rename the mechanism.`] };
  const file = `${dir}${className}.java`;
  const packageName = packageForPath(file) as string;
  const date = opts.date ?? localDate(new Date());
  const hub = opts.maxSpeed ? hubPidfFromMaxSpeed(maxSpeedTps(opts.maxSpeed)) : null;
  const motor = commentSafe(opts.motors?.[0] ?? m.motors[0]?.name ?? 'motor');
  const motorVar = isJavaIdentifier(motor) ? motor : 'motor';
  const tpu = m.units === 'ticks' ? 1 : m.ticksPerUnit && m.ticksPerUnit > 0 ? m.ticksPerUnit : null;
  const values: Record<string, number> = {};
  const body: string[] = [];

  if (hub) {
    const ms = opts.maxSpeed as MaxSpeedResult;
    const how = [
      ms.power != null ? `at ${Math.round(ms.power * 100)}% power` : null,
      ms.reachedSteady ? 'steady' : 'peak, not steady',
      ms.batteryVolts != null ? `battery ${javaNumber(Number(ms.batteryVolts.toPrecision(3)))} V` : null,
    ].filter(Boolean);
    values.MAX_TICKS_PER_SECOND = Number(hub.maxTps.toPrecision(6));
    values.HUB_P = Number(hub.P.toPrecision(4));
    values.HUB_I = Number(hub.I.toPrecision(4));
    values.HUB_D = 0;
    values.HUB_F = Number(hub.F.toPrecision(4));
    body.push(
      `    /** The max speed the hub values come from, in ticks per second (Max speed run: ${how.join(', ')}). */`,
      `    public static final double MAX_TICKS_PER_SECOND = ${javaNumber(values.MAX_TICKS_PER_SECOND)};`,
      '',
      '    /** Hub velocity PIDF starting values, in hub units (not Kinetic volts gains). */',
      `    public static double HUB_P = ${javaNumber(values.HUB_P)}, HUB_I = ${javaNumber(values.HUB_I)}, HUB_D = 0, HUB_F = ${javaNumber(values.HUB_F)};`,
      '',
    );
  }

  const speeds: [string, number][] = [];
  let speedsLeftOut = false;
  for (const s of m.setpoints) {
    if (!Number.isFinite(s.value)) continue;
    if (tpu == null) {
      speedsLeftOut = true;
      continue;
    }
    const id = `SPEED_${s.name}`;
    if (!isJavaIdentifier(id)) continue;
    const v = Number((s.value * tpu).toPrecision(6));
    values[id] = v;
    speeds.push([id, v]);
  }
  if (speeds.length) {
    body.push('    /** Named speeds for setVelocity, in ticks per second. */');
    for (const [id, v] of speeds) body.push(`    public static double ${id} = ${javaNumber(v)};`);
    body.push('');
  }

  const units = velocityGainUnits(m.units);
  const gains: string[] = [];
  for (const g of GAIN_ORDER) {
    const v = m.gains[g];
    if (!Number.isFinite(v)) continue;
    const id = g.toUpperCase();
    values[id] = v;
    gains.push(`    /** ${g}, in ${units[g]}. */`, `    public static double ${id} = ${javaNumber(v)};`);
  }
  if (gains.length) {
    body.push(
      `    // Kinetic's measured volts gains (${m.gains.source === 'default' ? 'not measured yet' : m.gains.source === 'typed' ? 'typed' : 'measured on the robot'}), for RUN_WITHOUT_ENCODER. Kept for reference:`,
      "    // they are not in the hub's units, and Kinetic does not convert them.",
      ...gains,
      '',
    );
  }

  const label = commentSafe(name);
  const q = className;
  const doc = [
    '/**',
    ` * ${label}: values from Kinetic Mechanism Setup for code that runs ${motor} with the hub's own velocity control`,
    ' * (setVelocity in RUN_USING_ENCODER). Kinetic did not change that code, and nothing here runs by itself.',
    ' *',
  ];
  if (hub) {
    doc.push(
      " * HUB_P, HUB_I, HUB_D, and HUB_F are FIRST Global's starting values from the measured max speed:",
      " * F = 32,767 / max ticks per second (inferred from the guide's worked example, not verified as a formula),",
      ' * P = F / 10, I = P / 10, D = 0. Hub PIDF changes do not last through a hub power cycle: set them in every OpMode.',
      ` *     ${motorVar}.setVelocityPIDFCoefficients(${q}.HUB_P, ${q}.HUB_I, ${q}.HUB_D, ${q}.HUB_F);`,
    );
  } else {
    doc.push(" * No hub PIDF values yet: run Max speed in Kinetic's Tune step (Flywheel tools), then save again for HUB_F and HUB_P.");
  }
  if (speeds.length) doc.push(` *     ${motorVar}.setVelocity(${q}.${speeds[0][0]});`);
  doc.push(' */');

  const lines = [
    `package ${packageName};`,
    '',
    `// Written by Kinetic Mechanism Setup on ${date} for ${label}.`,
    '',
    ...doc,
    `public final class ${className} {`,
    ...body,
    `    private ${className}() {`,
    '    }',
    '}',
    '',
  ];
  return { ok: true, file, className, packageName, text: lines.join('\n'), values, hub, speedsLeftOut };
}
