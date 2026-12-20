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
import { checkValue, loadTemplateTargetMap } from '../tuning/drive/targetMap.ts';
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
   * The kit presets (TEMPLATE-SPEC FB-L6 `tiers`): preset name, then target id to the literal the preset writes, in file
   * order.  Only values valid for their target are kept; the rest are named in `errors`.  Empty when the file has none.
   */
  tiers: Record<string, Record<string, TierValue>>;
  /** One sentence per problem in the file (from loadTemplateTargetMap, then the tiers); empty when it is all valid. */
  errors: string[];
}

/** A literal a kit preset writes. */
export type TierValue = string | number | boolean;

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
  const tiers = parseTiers(obj.tiers, targets);
  return {
    format: text(obj.format),
    template: { name: text(tpl.name) ?? DEFAULT_NAME, version: text(tpl.version), kineticVersion: text(tpl.kineticVersion) },
    hardware,
    targets,
    byGroup: groupBy(targets, 'group'),
    byMechanism: groupBy(targets, 'mechanism'),
    byPoi: groupBy(targets, 'poi'),
    tiers: tiers.tiers,
    errors: [...r.errors, ...tiers.errors],
  };
}

/**
 * The top-level `tiers` object (TEMPLATE-SPEC FB-L6): {"starter": {"Localizer.TYPE": "driveEncoders", ...}, ...}.  A
 * value is kept only when its target is in the map and the value passes the target's own check (an enum value must be
 * one of its enumValues), so a preset never writes what the map refuses.  Absent: no presets.
 */
/** Targets a kit preset never sets (FB-L6 `tiers`; design 2.8): vendor and tier are independent of the chassis. */
const NOT_IN_PRESETS = new Set(['robot.drivetrain', 'Setup.DRIVE_MOTOR', 'Setup.ODOMETRY_POD']);

function parseTiers(raw: unknown, targets: readonly TemplateTarget[]): { tiers: Record<string, Record<string, TierValue>>; errors: string[] } {
  const tiers: Record<string, Record<string, TierValue>> = {};
  const errors: string[] = [];
  if (raw === undefined) return { tiers, errors };
  if (!isRecord(raw)) return { tiers, errors: ['tiers must be an object of presets.'] };
  const byId = new Map(targets.map((t) => [t.id, t]));
  for (const [name, values] of Object.entries(raw)) {
    if (!isRecord(values)) {
      errors.push(`tiers.${name} must be an object of target ids and values.`);
      continue;
    }
    const out: Record<string, TierValue> = {};
    for (const [id, v] of Object.entries(values)) {
      const t = byId.get(id);
      if (!t) {
        errors.push(`tiers.${name}: ${id} is not a target in this map.`);
        continue;
      }
      if (NOT_IN_PRESETS.has(id)) {
        errors.push(`tiers.${name}: ${id} is never in a preset (a team picks its drivetrain, drive motor, and pod itself).`);
        continue;
      }
      if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
        errors.push(`tiers.${name}: ${id} must be a string, a number, or true or false.`);
        continue;
      }
      const problem = checkValue(t, v);
      if (problem) {
        errors.push(`tiers.${name}: ${id}: ${problem}`);
        continue;
      }
      out[id] = v;
    }
    tiers[name] = out;
  }
  return { tiers, errors };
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
