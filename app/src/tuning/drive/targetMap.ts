// Drive Tuning target maps (DRIVE-TUNING-SPEC §3.8 to §3.12, §5.1; TEMPLATE-SPEC "Target map entry").
// A target map says, for every value a drive test measures, where it lives in the team's code (file + class chain +
// member, never a name alone), how to write it, its units, when a live apply takes effect, and how the robot reaches it
// at run time.  The in-app maps are data in profiles/*.ts; loadTemplateTargetMap reads a template's kinetic.template.json.
//
// Anchors.  A team's classes live in its own package and files, so the in-app maps name them with tokens: "{MecanumDrive}"
// is the class MecanumDrive wherever the team keeps it, "{ForesightConfig}" is the static field of type ForesightConfig
// (Pedro 3 finds its configs by type, never by a variable name), and "{call:setOffsets}" is the class that calls
// setOffsets(...).  A token may appear in `file`, in `classChain` (it expands to the anchor's whole chain), and in
// `runtime.path` (it expands to the anchor's runtime root: the fully qualified class, or class + "." + field for a
// config object).  detect.ts builds the anchors from the team's sources; resolveTargets substitutes them.
//
// Runtime kinds follow DRIVE-TUNING-SPEC §4.3 TargetAccess.  For kind "factory" (a value object built by a static
// factory or a constructor, such as Controller.proportional(kP), Vector2D.cartesian(a, b), Matrix.diag(f, s)), `path`
// is the ConfigVar holding the object, `call` names the factory, and every target sharing that path is one argument
// (`arg`); a live apply sends all of them together.
//
// Language and file agnostic (FRC plan P15): the schema checks only that `file` stays inside the project and that the
// names and shape are nonempty strings.  It never assumes an FTC TeamCode folder, a Java file, or a known shape, so a
// WPILib project (src/main/java/frc/robot/...), a C++ header, or a JSON file validates the same way; only the writer
// decides which shapes it can edit (an unknown shape is shown as a manual edit).
//
// Pure module (node tests import it): `import type` only from @shared, erasable syntax only.
import type { Applies, DriveLocalizerKind, DriveTestKind, TargetAccessKind, TestValueTarget } from '@shared/protocol';
import { listText } from '../../lib/text.ts';

/** Drive library profiles (DRIVE-TUNING-SPEC §3.1).  Phase 1 builds pedro3, rr1, kinetic, and measure; Phase 2 adds pedro2. */
export type ProfileId = 'pedro3' | 'pedro2' | 'rr1' | 'rr05' | 'kinetic' | 'template' | 'nextftc' | 'measure';

export const PROFILE_IDS: readonly ProfileId[] = ['pedro3', 'pedro2', 'rr1', 'rr05', 'kinetic', 'template', 'nextftc', 'measure'];

/**
 * Profiles this version can tune: Phase 1 plus Pedro Pathing 2.x (Phase 2) and Road Runner 0.5.x.  Others are detected
 * and named, then run as Measure only.
 */
export const USABLE_PROFILES: readonly ProfileId[] = ['pedro3', 'pedro2', 'rr1', 'rr05', 'kinetic', 'measure'];

/**
 * Profiles detection may start in: the built-in maps (USABLE_PROFILES, the keys of profiles/index.ts TARGET_MAPS) plus
 * the Kinetic starter template, whose map is read from the project at run time (lib/templateProject.ts).
 */
export const TUNABLE_PROFILES: readonly ProfileId[] = [...USABLE_PROFILES, 'template'];

/** The profile drives with the Kinetic follower (its tests, order, and analysis): the Kinetic profile and the starter template. */
export function kineticFollower(profile: ProfileId | null | undefined): boolean {
  return profile === 'kinetic' || profile === 'template';
}

/**
 * Mecanum or X-drive (holonomic), or tank (differential): the project's robot.drivetrain ids.  An X-drive runs every
 * drive test as a mecanum drive does (the same wheel layout signs); only the map's `when.drive` tells them apart.
 */
export type DriveKind = 'mecanum' | 'xdrive' | 'tank';

/** The drive strafes (mecanum or X-drive). */
export function holonomicDrive(drive: DriveKind | null | undefined): boolean {
  return drive !== 'tank';
}

/**
 * Writer shapes (DRIVE-TUNING-SPEC §5.6).  The writer runs in the main process (app/electron/lib/javaPatterns.ts, item 7
 * S5), which owns the TargetShape union in app/shared/ipc.ts; these ids are the ones the in-app maps use.  projectJson
 * is not a Java shape: the Drive Tuning page writes it through the Auto Builder's project API (item 7 plan R5).
 */
export const DRIVE_SHAPES = [
  'staticField', // public static <type> NAME = <literal>;
  'instanceField', // nested-class instance field initializer (RR Params)
  'constructorArgs', // new X(a, b, ...): `call` = the class after new, `arg` = index
  'factoryArgs', // Controller.proportional(x), Matrix.diag(a, b), ...: `call`, `arg`
  'configVarSet', // c.<member>.set(<value>); with `call`, the value is that factory's or constructor's argument `arg`
  'getterSet', // <receiver>.get<Member>().set(<value>) (NextFTC, Phase 3)
  'piecewiseLocal', // Controller.piecewise(<var>).put(<threshold>, <var>): arg 0 = secondary, arg 1 = primary
  'builderCall', // .<member>(<value>) in a named builder chain (Pedro 2)
  'enumConstant', // a qualified enum constant
  'encoderConstant', // Encoder.FORWARD or Encoder.REVERSE (double constants)
  'statementInsert', // <member>.setDirection(DcMotorSimple.Direction.X); insert or uncomment in a constructor
  'constructorAssign', // <member> = <value>; in a constructor (RR Pinpoint initialParDirection)
  'lineReplace', // localizer = new <Class>(...); DRIVE_CLASS = <Class>.class;
  'callArgs', // <member>(...) call arguments in team code: `arg`
  'projectJson', // kinetic.project.json key (classChain = the JSON path, member = the key)
] as const;
export type KnownDriveShape = (typeof DRIVE_SHAPES)[number];
/** Any shape id; KnownDriveShape lists the ones Kinetic writes today (a template may name others: shown as manual). */
export type DriveTargetShape = KnownDriveShape | (string & {});

export const TARGET_ACCESS_KINDS: readonly TargetAccessKind[] = ['staticField', 'nestedField', 'configVar', 'setter', 'topic', 'factory'];
export const APPLIES_VALUES: readonly Applies[] = ['immediate', 'nextInit', 'rebuild', 'deploy'];
const VALUE_KINDS = ['number', 'enum', 'boolean', 'class'] as const;
/** The `when` conditions an entry may carry (TEMPLATE-SPEC "Target map entry" with FB-L6). */
const WHEN_KEYS = ['drive', 'localizer', 'driveMotor', 'odometryPod'] as const;

/** How the robot reaches a target live (testApply / testRead through TargetAccess). */
export interface DriveTargetRuntime {
  /** e.g. "{MecanumDrive}.PARAMS.inPerTick" (resolved: "org.firstinspires.ftc.teamcode.MecanumDrive.PARAMS.inPerTick"). */
  path: string;
  kind: TargetAccessKind;
}

/** Validation before a write or a live apply.  sign: the value must be positive, negative, or either. */
export interface DriveTargetValid {
  min?: number;
  max?: number;
  sign?: 'positive' | 'negative' | 'any';
}

/** One value a drive test can write (TEMPLATE-SPEC target-map entry with the drive fields, item 7 plan P3). */
export interface DriveTarget {
  /** Stable id within the profile, e.g. "MecanumDrive.inPerTick", "ForesightConfig.headingFeedback". */
  id: string;
  /**
   * Path relative to the project root, in any language or folder layout (TeamCode/src/main/java/... in an FTC project,
   * src/main/java/frc/robot/... in a WPILib one), kinetic.project.json, or an anchor token.
   */
  file: string;
  /** Outer class first, e.g. ["{MecanumDrive}", "Params"]; for projectJson the JSON path, e.g. ["controller", "feedforward"]. */
  classChain: string[];
  /** Field, call, or JSON key the shape edits. */
  member: string;
  shape: DriveTargetShape;
  /** Units as shown to the student, e.g. "in per tick", "V per tick/s".  Empty for enums. */
  units: string;
  applies: Applies;
  /** Absent: the value is source only (applies "deploy"). */
  runtime?: DriveTargetRuntime;
  valid?: DriveTargetValid;
  /** Expressions the writer may replace with a literal (RR `lateralInPerTick = inPerTick`, `maxAngVel = Math.PI`). */
  replaceableDefaults?: string[];

  // ---- in-app map extras (optional; a template entry may omit them)
  /** Short label for the result and preview tables. */
  label?: string;
  /** The result key a test produces for this value (e.g. "inPerTick", "kV"); the page matches results by it. */
  result?: string;
  /** The tests that measure it.  Absent: hand-set (an Advanced value) or typed. */
  measuredBy?: DriveTestKind[];
  /**
   * Only for these drives, localizers, drive motors, or odometry pods (absent = all).  driveMotor and odometryPod are
   * the starter template's Setup.DRIVE_MOTOR and Setup.ODOMETRY_POD ids (TEMPLATE-SPEC FB-L6): a field the template
   * derives from the selector (a ticks field) is shown only for `custom`.
   */
  when?: { drive?: DriveKind[]; localizer?: DriveLocalizerKind[]; driveMotor?: string[]; odometryPod?: string[] };
  /** number (default), enum (enumType.X), boolean, or class (a class name for lineReplace). */
  valueKind?: (typeof VALUE_KINDS)[number];
  /** For enums: the qualifier the writer keeps, e.g. "DcMotorSimple.Direction". */
  enumType?: string;
  /** For enums and classes: the allowed constants or class names. */
  enumValues?: string[];
  /** For constructorArgs, factoryArgs, callArgs, piecewiseLocal, and configVarSet with a factory: the call name. */
  call?: string;
  /** Argument index within `call` (0-based). */
  arg?: number;
  /** Pedro 3: the config object's type (ForesightConfig, PinpointConfig, ...); writers bind by type, never by a variable name. */
  configType?: string;
  /** The library's shipped default (RR FEEDBACK refuses while wheel positions are all still at it). */
  libraryDefault?: number | string | boolean;
  /** Hand-set value with live apply and write but no test (Pedro 3 ForesightConfig Advanced table). */
  advanced?: boolean;
  /** Shown with file and line, never written or applied (a name not verified yet). */
  readOnly?: boolean;
  /** Shown as a "suggestion" (RR maxWheelVel and profile limits, Kinetic maxWheelSpeedIn). */
  suggestion?: boolean;
  /** Advisory entry: shown with copy, written only when the team's code already has literals there. */
  advisory?: boolean;
  /** kinetic.project.json robot values: the page also sets robot.provenance[member] = "measured". */
  provenance?: boolean;
  /** Later phase (default 1): listed, not offered yet. */
  phase?: 1 | 2 | 3;
  /**
   * The starter template's setup gate (TEMPLATE-SPEC Q18, Amendment FB-L6): `set`, a value the team must choose (every
   * selector); `check`, a real hardware number to confirm.
   */
  check?: 'set' | 'check';
  /** One sentence for the student or the writer (e.g. an UNVERIFIED name). */
  note?: string;
}

/** The target map of one profile. */
export interface TargetMap {
  profile: ProfileId;
  targets: DriveTarget[];
}

// ------------------------------------------------------------------------------------------------ validation

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/**
 * Problems with one entry's P3 fields and the optional extras the app reads (empty when valid).  Messages are one
 * sentence each and name the field.
 * A file path must stay inside the project.
 */
export function targetProblems(t: unknown): string[] {
  const out: string[] = [];
  if (!isRecord(t)) return ['The entry is not an object.'];
  if (!nonEmpty(t.id)) out.push('id must be a nonempty string.');
  if (!nonEmpty(t.file)) out.push('file must be a nonempty path.');
  else if (/^([a-zA-Z]:|[\\/])/.test(t.file) || t.file.split(/[\\/]/).includes('..')) out.push('file must be a path inside the project.');
  if (!Array.isArray(t.classChain) || !t.classChain.every(nonEmpty)) out.push('classChain must be a list of names.');
  else if (t.classChain.length === 0 && t.shape !== 'projectJson') out.push('classChain must name at least one class.');
  if (!nonEmpty(t.member)) out.push('member must be a nonempty string.');
  if (!nonEmpty(t.shape)) out.push('shape must be a nonempty string.');
  if (typeof t.units !== 'string') out.push('units must be a string (empty for enums).');
  const applies = t.applies as Applies;
  if (!APPLIES_VALUES.includes(applies)) out.push('applies must be immediate, nextInit, rebuild, or deploy.');
  if (t.runtime !== undefined) {
    const r = t.runtime;
    if (!isRecord(r) || !nonEmpty(r.path) || !TARGET_ACCESS_KINDS.includes(r.kind as TargetAccessKind)) {
      out.push('runtime must be {path, kind} with a known kind.');
    }
  }
  if (t.valid !== undefined) {
    const v = t.valid;
    if (!isRecord(v)) out.push('valid must be {min, max, sign}.');
    else {
      if (v.min !== undefined && !finite(v.min)) out.push('valid.min must be a finite number.');
      if (v.max !== undefined && !finite(v.max)) out.push('valid.max must be a finite number.');
      if (finite(v.min) && finite(v.max) && v.min > v.max) out.push('valid.min must not exceed valid.max.');
      if (v.sign !== undefined && v.sign !== 'positive' && v.sign !== 'negative' && v.sign !== 'any') {
        out.push('valid.sign must be positive, negative, or any.');
      }
    }
  }
  const rd = t.replaceableDefaults;
  if (rd !== undefined && (!Array.isArray(rd) || !rd.every(nonEmpty))) out.push('replaceableDefaults must be a list of expressions.');
  if (t.arg !== undefined && !(Number.isInteger(t.arg) && (t.arg as number) >= 0)) out.push('arg must be a whole number from 0.');
  // Optional extras that checkValue and targetsFor read: a template may omit them, but must not give them the wrong type.
  const names = (v: unknown) => Array.isArray(v) && v.every(nonEmpty);
  if (t.valueKind !== undefined && !VALUE_KINDS.includes(t.valueKind as (typeof VALUE_KINDS)[number])) {
    out.push('valueKind must be number, enum, boolean, or class.');
  }
  if (t.enumValues !== undefined && !names(t.enumValues)) out.push('enumValues must be a list of names.');
  if (t.measuredBy !== undefined && !names(t.measuredBy)) out.push('measuredBy must be a list of test names.');
  if (t.when !== undefined) {
    const w = t.when;
    const lists = (k: string) => !isRecord(w) || w[k] === undefined || names(w[k]);
    if (!isRecord(w) || !WHEN_KEYS.every(lists)) {
      out.push('when must be {drive, localizer, driveMotor, odometryPod} with lists of names.');
    }
  }
  if (t.phase !== undefined && t.phase !== 1 && t.phase !== 2 && t.phase !== 3) out.push('phase must be 1, 2, or 3.');
  if (t.check !== undefined && t.check !== 'set' && t.check !== 'check') out.push('check must be set or check.');
  return out;
}

export interface TemplateMapResult {
  /** The valid entries (profile "template"); null when the file is not a target map at all. */
  map: TargetMap | null;
  /** One sentence per problem ("Entry 3 (Drive.kV): applies must be ..."); empty when the whole file is valid. */
  errors: string[];
}

/**
 * Reads a template's target map (kinetic.template.json, TEMPLATE-SPEC; the template profile uses it as is).  Accepts the
 * parsed JSON or its text; the entries are the top-level array or the `targets` array of an object.  Invalid entries
 * and duplicate ids are skipped with a message; the rest load.  Never throws.
 */
export function loadTemplateTargetMap(json: unknown): TemplateMapResult {
  let data = json;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return { map: null, errors: ['kinetic.template.json is not valid JSON.'] };
    }
  }
  const list = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.targets) ? (data.targets as unknown[]) : null;
  if (!list) return { map: null, errors: ['kinetic.template.json has no target list (expected an array or {"targets": [...]}).'] };
  const targets: DriveTarget[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  list.forEach((entry: unknown, i: number) => {
    const name = isRecord(entry) && nonEmpty(entry.id) ? `Entry ${i + 1} (${entry.id})` : `Entry ${i + 1}`;
    const problems = targetProblems(entry);
    if (problems.length) {
      for (const p of problems) errors.push(`${name}: ${p}`);
      return;
    }
    const t = entry as DriveTarget;
    if (seen.has(t.id)) {
      errors.push(`${name}: duplicate id; the first entry with this id is used.`);
      return;
    }
    seen.add(t.id);
    targets.push(t);
  });
  return { map: { profile: 'template', targets }, errors };
}

/** "a", "a or b", "a, b, or c" (American English, Oxford comma): listText() with "or" by default. */
export function listWords(items: readonly string[], conj = 'or'): string {
  return listText([...items], conj);
}

/**
 * Checks a value against a target before a write or a live apply.  Returns null when it may be written, else one
 * sentence for the student.
 */
export function checkValue(t: DriveTarget, value: unknown): string | null {
  const kind = t.valueKind ?? 'number';
  const name = t.label ?? t.member;
  if (kind === 'boolean') return typeof value === 'boolean' ? null : `${name} must be true or false.`;
  if (kind === 'enum' || kind === 'class') {
    if (typeof value !== 'string' || !value) return `${name} needs a choice.`;
    if (t.enumValues && !t.enumValues.includes(value)) return `${value} is not one of ${listWords(t.enumValues)}.`;
    return null;
  }
  if (!finite(value)) return `${name} must be a finite number.`;
  const v = t.valid;
  if (!v) return null;
  if (v.sign === 'positive' && !(value > 0)) return `${name} must be positive.`;
  if (v.sign === 'negative' && !(value < 0)) return `${name} must be negative.`;
  if (v.min !== undefined && value < v.min) return `${name} must be at least ${v.min}.`;
  if (v.max !== undefined && value > v.max) return `${name} must be at most ${v.max}.`;
  return null;
}

// ------------------------------------------------------------------------------------------------ filtering, anchors

/**
 * The targets that apply to this drive, localizer, drive motor, and odometry pod (and phase, default 1).  A context
 * value left out, or `auto` (the robot's configuration decides and no resolution is known), filters nothing, so every
 * field that could apply is shown.
 */
export function targetsFor(
  targets: readonly DriveTarget[],
  ctx: { drive?: DriveKind; localizer?: DriveLocalizerKind; driveMotor?: string | null; odometryPod?: string | null; phase?: 1 | 2 | 3 },
): DriveTarget[] {
  const phase = ctx.phase ?? 1;
  const fits = (list: readonly string[] | undefined, v: string | null | undefined) => !list || !v || v === 'auto' || list.includes(v);
  return targets.filter((t) => {
    if ((t.phase ?? 1) > phase) return false;
    const w = t.when;
    if (!w) return true;
    return fits(w.drive, ctx.drive) && fits(w.localizer, ctx.localizer) && fits(w.driveMotor, ctx.driveMotor) && fits(w.odometryPod, ctx.odometryPod);
  });
}

/** Where an anchor token points in the team's project (built by detect.ts). */
export interface TargetAnchor {
  /** Path from the project root, forward slashes. */
  file: string;
  /** Class chain of the class (class anchors) or of the class holding the config field (config anchors). */
  classChain: string[];
  /** Runtime root: the fully qualified class, or class + "." + field for a config object; "" when not reachable live. */
  runtime: string;
}
export type AnchorMap = Record<string, TargetAnchor>;

const TOKEN = /\{([A-Za-z_][\w:]*)\}/g;
const WHOLE_TOKEN = /^\{([A-Za-z_][\w:]*)\}$/;

/** The anchor tokens a target uses (without braces). */
export function targetTokens(t: DriveTarget): string[] {
  const s = new Set<string>();
  const scan = (text: string) => {
    for (const m of text.matchAll(TOKEN)) s.add(m[1]);
  };
  scan(t.file);
  t.classChain.forEach(scan);
  if (t.runtime) scan(t.runtime.path);
  return [...s];
}

export interface ResolveResult {
  /** Targets with every token replaced. */
  targets: DriveTarget[];
  /** Targets left out because the team's code has no such class or config (one per target). */
  unresolved: { id: string; tokens: string[] }[];
}

/**
 * Substitutes anchor tokens.  A target whose anchor is missing is left out (listed in `unresolved`); a target whose
 * anchor has no runtime root keeps its source write but loses its live path (applies becomes "deploy").
 */
export function resolveTargets(targets: readonly DriveTarget[], anchors: AnchorMap): ResolveResult {
  const out: DriveTarget[] = [];
  const unresolved: { id: string; tokens: string[] }[] = [];
  const has = (k: string) => Object.prototype.hasOwnProperty.call(anchors, k);
  for (const t of targets) {
    const tokens = targetTokens(t);
    const missing = tokens.filter((k) => !has(k));
    if (missing.length) {
      unresolved.push({ id: t.id, tokens: missing });
      continue;
    }
    const file = t.file.replace(TOKEN, (_m: string, k: string) => anchors[k].file);
    const classChain = t.classChain.flatMap((c) => {
      const m = WHOLE_TOKEN.exec(c);
      return m ? anchors[m[1]].classChain : [c.replace(TOKEN, (_m: string, k: string) => anchors[k].classChain.join('.'))];
    });
    const r: DriveTarget = { ...t, file, classChain };
    if (t.runtime) {
      const path = t.runtime.path;
      const roots = [...path.matchAll(TOKEN)].map((m) => anchors[m[1]].runtime);
      if (roots.some((x) => !x)) {
        delete r.runtime;
        r.applies = 'deploy';
      } else {
        r.runtime = { kind: t.runtime.kind, path: path.replace(TOKEN, (_m: string, k: string) => anchors[k].runtime) };
      }
    }
    out.push(r);
  }
  return { targets: out, unresolved };
}

/** The protocol form of a resolved target for testApply / testRead; null when it has no live path. */
export function toTestValueTarget(t: DriveTarget): TestValueTarget | null {
  if (!t.runtime || t.applies === 'deploy' || targetTokens(t).length) return null;
  // A factory value (Controller.proportional(kP), Vector2D.cartesian(a, b), ...) needs the factory class and all its
  // arguments in one live apply; until that is built it is written to the code only (build and deploy to use it).
  if (t.runtime.kind === 'factory') return null;
  const v: TestValueTarget = { id: t.id, path: t.runtime.path, kind: t.runtime.kind, applies: t.applies };
  if (t.valid && (t.valid.min !== undefined || t.valid.max !== undefined)) {
    const valid: { min?: number; max?: number } = {};
    if (t.valid.min !== undefined) valid.min = t.valid.min;
    if (t.valid.max !== undefined) valid.max = t.valid.max;
    v.valid = valid;
  }
  return v;
}
