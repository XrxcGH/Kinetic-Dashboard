// The Kinetic starter template's project loader (item 9 S16; TEMPLATE-SPEC C2, DRIVE-TUNING-SPEC D14).  One loader for
// every page that reads a template project: Drive Tuning's template profile, Tunables and Settings, the Mechanisms
// wizard, and 3D's points of interest.  It reads TeamCode/src/main/assets/kinetic/kinetic.template.json, validates the
// targets with targetMap.ts loadTemplateTargetMap (invalid entries are left out with a message, the rest load), and
// exposes the template's name and versions, the hardware names by role, and the targets by group, mechanism, and point
// of interest.  Nothing here depends on one target id: a template may add, rename, or drop entries.
//
// Pure module (node tests import it): no React and no IPC.  The caller passes a reader for the project's files; the
// hook that reads through the desktop app is lib/useTemplateProject.ts.
import type { DriveTarget } from '../tuning/drive/targetMap.ts';
import { blankComments } from '../tuning/drive/detect.ts';
import { checkValue, listWords, loadTemplateTargetMap } from '../tuning/drive/targetMap.ts';
import { compareVersions, extractVersion } from '../../shared/semver.ts';

/** Where the template's map sits in a project (TA/kinetic.template.json in TEMPLATE-SPEC). */
export const TEMPLATE_MAP_PATH = 'TeamCode/src/main/assets/kinetic/kinetic.template.json';

/** A target-map entry with the template's own extras (TEMPLATE-SPEC C2). */
export interface TemplateTarget extends DriveTarget {
  /** The RobotConstants section or "Project" (kinetic.project.json), e.g. "Drive", "Localizer", "Mechanisms". */
  group?: string;
  /** The mechanism the value belongs to, e.g. "Lift" (RobotConstants.Mechanisms.<Name>). */
  mechanism?: string;
  /** The robot point of interest the value places, e.g. "Camera" (ROBOT3D KineticRobot.poi). */
  poi?: string;
}

/** The template block of kinetic.template.json. */
export interface TemplateMeta {
  name: string;
  /** The template's own version, e.g. "1.0.0" (null when the file does not say). */
  version: string | null;
  /** The Kinetic version the template was built against (null when the file does not say). */
  kineticVersion: string | null;
}

export interface TemplateProject {
  /** The file's format, e.g. "kinetic.template/1" (null when absent). */
  format: string | null;
  template: TemplateMeta;
  /** Configuration names by role: "frontLeft", "imu", "pinpoint", ..., and "<Mechanism>.<device>". */
  hardware: Record<string, string>;
  /** The valid targets, in file order. */
  targets: TemplateTarget[];
  /** The valid targets by group, mechanism, and point of interest (file order within each). */
  byGroup: Record<string, TemplateTarget[]>;
  byMechanism: Record<string, TemplateTarget[]>;
  byPoi: Record<string, TemplateTarget[]>;
  /**
   * The tier presets (TEMPLATE-SPEC FB-L6 `tiers`) by name, in file order.  Only values valid for their target are kept;
   * the rest are named in `errors`, except a value its target does not list yet (`pending`).  Empty when the file has none.
   */
  tiers: Record<string, TemplatePreset>;
  /** The chassis presets (TEMPLATE-SPEC FB-L6 `chassisPresets`) by name, in file order, read like `tiers`. */
  chassisPresets: Record<string, ChassisPreset>;
  /** One sentence per problem in the file (from loadTemplateTargetMap, then the presets); empty when it is all valid. */
  errors: string[];
}

/** A literal a kit preset writes. */
export type TierValue = string | number | boolean;

/** One kit preset: its text and the literals it writes once, as New project applies it (FB-L7). */
export interface TemplatePreset {
  /** The preset's `label`, or its name when it has none. */
  label: string;
  /** The preset's `description`, or null. */
  description: string | null;
  /** Target id to the literal it writes: only values their target allows. */
  values: Record<string, TierValue>;
  /**
   * Values a later template version adds to their target (a choice its enumValues do not list yet, such as
   * `driveEncoders` before lane fb-auto).  Not an error of the map, but a preset with any is never offered.
   */
  pending: Record<string, TierValue>;
  /** Keys the file gives that were refused (each named in TemplateProject.errors); a preset with any is never offered. */
  invalid: string[];
}

/** A chassis preset also sets the project's drivetrain (kinetic.project.json `robot.drivetrain`, never a target). */
export interface ChassisPreset extends TemplatePreset {
  drivetrain: string | null;
}

/** The preset keys that are text, not target ids (a target id always has a period). */
export const PRESET_TEXT_KEYS = ['label', 'description'] as const;
/** The project-file field a chassis preset may set (TEMPLATE-SPEC C1: the drivetrain switch). */
export const PRESET_DRIVETRAIN_KEY = 'robot.drivetrain';
/** The drivetrains a preset may name (targetMap.ts DriveKind). */
const PRESET_DRIVETRAINS = ['mecanum', 'xdrive', 'tank'];

const DEFAULT_NAME = 'Kinetic starter template';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

function groupBy(targets: readonly TemplateTarget[], key: 'group' | 'mechanism' | 'poi'): Record<string, TemplateTarget[]> {
  const out: Record<string, TemplateTarget[]> = {};
  for (const t of targets) {
    const k = text(t[key]);
    if (k) (out[k] ??= []).push(t);
  }
  return out;
}

/**
 * Reads kinetic.template.json's text (a leading byte order mark is ignored) or its parsed JSON.  Returns null when it
 * is not a template map at all (not JSON, or no target list); otherwise the template with its valid targets and one
 * message per invalid entry.  Never throws.
 */
export function parseTemplateProject(json: unknown): TemplateProject | null {
  let data = json;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data.replace(/^\uFEFF/, ''));
    } catch {
      return null;
    }
  }
  const r = loadTemplateTargetMap(data);
  if (!r.map) return null;
  const obj = isRecord(data) ? data : {};
  const tpl = isRecord(obj.template) ? obj.template : {};
  const hardware: Record<string, string> = {};
  if (isRecord(obj.hardware)) {
    for (const [role, name] of Object.entries(obj.hardware)) {
      const n = text(name);
      if (n) hardware[role] = n;
    }
  }
  const targets = r.map.targets as TemplateTarget[];
  const tiers = parsePresets('tiers', obj.tiers, targets);
  const chassis = parsePresets('chassisPresets', obj.chassisPresets, targets);
  return {
    format: text(obj.format),
    template: { name: text(tpl.name) ?? DEFAULT_NAME, version: text(tpl.version), kineticVersion: text(tpl.kineticVersion) },
    hardware,
    targets,
    byGroup: groupBy(targets, 'group'),
    byMechanism: groupBy(targets, 'mechanism'),
    byPoi: groupBy(targets, 'poi'),
    tiers: tiers.presets,
    chassisPresets: chassis.presets as Record<string, ChassisPreset>,
    errors: [...r.errors, ...tiers.errors, ...chassis.errors],
  };
}

/** Targets a tier preset never sets (FB-L6 `tiers`; design 2.8): vendor and tier are independent of the chassis. */
const NOT_IN_TIERS = new Set([PRESET_DRIVETRAIN_KEY, 'Setup.DRIVE_MOTOR', 'Setup.ODOMETRY_POD']);

/**
 * The top-level `tiers` and `chassisPresets` objects (TEMPLATE-SPEC FB-L6), flat:
 * {"starter": {"label": "Starter", "description": "...", "Localizer.TYPE": "driveEncoders", ...}, ...}.  `label` and
 * `description` are text; every other key is a target id, and a value is kept only when its target is in the map and
 * the value passes the target's own check (an enum value must be one of its enumValues), so a preset never writes what
 * the map refuses.  An enum value the target does not list yet is `pending`, not an error.  A tier never sets the
 * drivetrain, the drive motor, or the pod; a chassis preset sets `robot.drivetrain` and ids only (enum targets), never a
 * dimension (design K7).  Absent: no presets.
 */
function parsePresets(key: 'tiers' | 'chassisPresets', raw: unknown, targets: readonly TemplateTarget[]): { presets: Record<string, TemplatePreset>; errors: string[] } {
  const presets: Record<string, TemplatePreset> = {};
  const errors: string[] = [];
  if (raw === undefined) return { presets, errors };
  if (!isRecord(raw)) return { presets, errors: [`${key} must be an object of presets.`] };
  const chassis = key === 'chassisPresets';
  const byId = new Map(targets.map((t) => [t.id, t]));
  for (const [name, values] of Object.entries(raw)) {
    const at = `${key}.${name}`;
    if (!isRecord(values)) {
      errors.push(`${at} must be an object of target ids and values.`);
      continue;
    }
    const p: TemplatePreset = chassis ? ({ label: name, description: null, values: {}, pending: {}, invalid: [], drivetrain: null } as ChassisPreset) : { label: name, description: null, values: {}, pending: {}, invalid: [] };
    const refuse = (id: string, message: string) => {
      errors.push(`${at}: ${message}`);
      p.invalid.push(id);
    };
    for (const [id, v] of Object.entries(values)) {
      if ((PRESET_TEXT_KEYS as readonly string[]).includes(id)) {
        if (text(v) === null) refuse(id, `${id} must be text.`);
        else if (id === 'label') p.label = text(v)!;
        else p.description = text(v);
        continue;
      }
      if (chassis && id === PRESET_DRIVETRAIN_KEY) {
        if (typeof v === 'string' && PRESET_DRIVETRAINS.includes(v)) (p as ChassisPreset).drivetrain = v;
        else refuse(id, `${id} must be ${listWords(PRESET_DRIVETRAINS)}.`);
        continue;
      }
      if (!chassis && NOT_IN_TIERS.has(id)) {
        refuse(id, `${id} is never in a preset (a team picks its drivetrain, drive motor, and pod itself).`);
        continue;
      }
      const t = byId.get(id);
      if (!t) {
        refuse(id, `${id} is not a target in this map.`);
        continue;
      }
      if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
        refuse(id, `${id} must be a string, a number, or true or false.`);
        continue;
      }
      if (chassis && t.valueKind !== 'enum') {
        refuse(id, `${id} is not a choice; a chassis preset sets ids only, never a dimension.`);
        continue;
      }
      if (t.valueKind === 'enum' && typeof v === 'string' && v && t.enumValues && !t.enumValues.includes(v)) {
        p.pending[id] = v;
        continue;
      }
      const problem = checkValue(t, v);
      if (problem) {
        refuse(id, `${id}: ${problem}`);
        continue;
      }
      p.values[id] = v;
    }
    presets[name] = p;
  }
  return { presets, errors };
}

/**
 * The presets New project may offer, in file order: those with nothing pending and nothing refused, so a preset is
 * applied whole or not at all.  A tier is not offered before lane fb-auto in any case (FTC backends design 4.3); that
 * is the caller's rule.
 */
export function offeredPresets<P extends TemplatePreset>(presets: Readonly<Record<string, P>>): { name: string; preset: P }[] {
  return Object.entries(presets)
    .filter(([, p]) => Object.keys(p.pending).length === 0 && p.invalid.length === 0)
    .map(([name, preset]) => ({ name, preset }));
}

/** Reads the project's map through `read` (a path relative to the project root; null when the file is absent). */
export async function loadTemplateProject(read: (relPath: string) => Promise<string | null>): Promise<TemplateProject | null> {
  let body: string | null = null;
  try {
    body = await read(TEMPLATE_MAP_PATH);
  } catch {
    body = null;
  }
  return body == null ? null : parseTemplateProject(body);
}

/** "Kinetic FTC Template 1.0.0" (the name alone when the file has no version). */
export function templateTitle(t: TemplateMeta): string {
  return t.version ? `${t.name} ${t.version}` : t.name;
}

/** The configuration name for a hardware role ("frontLeft", "Lift.left"), or null when the template does not name it. */
export function hardwareName(p: TemplateProject | null | undefined, role: string): string | null {
  return p && Object.prototype.hasOwnProperty.call(p.hardware, role) ? p.hardware[role] : null;
}

/** A mechanism's devices and their configuration names: {"left": "liftLeft", "right": "liftRight", ...}. */
export function mechanismHardware(p: TemplateProject | null | undefined, mechanism: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!p) return out;
  const prefix = `${mechanism}.`;
  for (const [role, name] of Object.entries(p.hardware)) if (role.startsWith(prefix) && role.length > prefix.length) out[role.slice(prefix.length)] = name;
  return out;
}

/**
 * One sentence when the project's Kinetic library is older than the one this app ships (the template's values and
 * topics follow the app's library); null when it is not older or either version is unknown.
 */
export function libraryNote(versions: { bundled: string | null; project: string | null } | null | undefined): string | null {
  const bundled = extractVersion(versions?.bundled ?? null);
  const project = extractVersion(versions?.project ?? null);
  if (!bundled || !project || compareVersions(project, bundled) >= 0) return null;
  return `This project has Kinetic ${project}; this app ships ${bundled}. Update Kinetic in this project so the template's values match the app.`;
}

/**
 * The value a field holds in Java source: a string literal's text, a number, true or false, or the last name of an
 * enum constant ("REVERSE" for DcMotorSimple.Direction.REVERSE).  The field is found inside the class chain (outer
 * class first) with comments ignored; null when it is not found or not a plain literal.
 */
export function sourceFieldValue(source: string, classChain: readonly string[], member: string): string | null {
  const clean = blankComments(source, true);
  let from = 0;
  for (const name of classChain) {
    const m = new RegExp(`\\b(?:class|interface|enum)\\s+${escapeRe(name)}\\b[^{]*\\{`, 'g');
    m.lastIndex = from;
    const hit = m.exec(clean);
    if (!hit) return null;
    from = hit.index + hit[0].length;
  }
  const field = new RegExp(`\\b${escapeRe(member)}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*"|[^;]+);`, 'g');
  field.lastIndex = from;
  const f = field.exec(clean);
  if (!f) return null;
  const v = f[1].trim();
  if (v.startsWith('"')) return v.slice(1, -1);
  if (/^[-+]?[\d.]+(e[-+]?\d+)?[dDfFlL]?$/i.test(v) || v === 'true' || v === 'false') return v;
  const e = /^[A-Za-z_][\w.]*$/.exec(v);
  return e ? v.split('.').slice(-1)[0] : null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
