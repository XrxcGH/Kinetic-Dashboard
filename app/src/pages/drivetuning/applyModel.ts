// Drive Tuning Apply model (item 7 plan S11d; DRIVE-TUNING-SPEC §5.6, §5.7): which target each accepted value goes to,
// the words for when it takes effect, "changed outside Kinetic" (the robot or the code no longer holds what Kinetic
// wrote last), the Java writer's TargetEdit for each target shape, the kinetic.project.json change (written through the
// Auto Builder's project API, with robot.provenance), and the words for each writer result.
//
// Works for any team and any drive library.  Pure module (node tests import it): `import type` only from @shared;
// runtime imports use .ts suffixes.
import type { Applies } from '@shared/protocol';
import type { ArgStep, TargetEdit, TargetEditResult, TargetShape, ValueSite } from '@shared/ipc';
import type { AnchorMap, DriveKind, DriveTarget, ProfileId } from '../../tuning/drive/targetMap.ts';
import { fmtValue } from './analyze.ts';

// ------------------------------------------------------------------------------------------------ words

/** When a value takes effect, in words (shown on every apply row). */
export const APPLIES_WORDS: Record<Applies, string> = {
  immediate: 'Takes effect now, on the running robot.',
  nextInit: 'Takes effect the next time an OpMode is initialized.',
  rebuild: 'Takes effect after Rebuild now, which rebuilds your follower on the robot.',
  deploy: 'Source only: takes effect after you write it to your code, then build and deploy.',
};

/** A short badge for the same. */
export const APPLIES_SHORT: Record<Applies, string> = {
  immediate: 'Live now',
  nextInit: 'Next INIT',
  rebuild: 'Rebuild now',
  deploy: 'Source only',
};

/** The words for a writer result (preview or write). */
export const WRITE_STATUS_WORDS: Record<TargetEditResult['status'], string> = {
  ok: 'Ready to write',
  unchanged: 'Already in your code',
  yoursChanged: 'Changed in your code since Kinetic wrote it',
  manual: 'Edit by hand',
  reference: 'Uses another constant: not written',
  missing: 'Not found in your code',
  stale: 'The file changed since the preview',
};

// ------------------------------------------------------------------------------------------------ matching

/** The key a target's value is matched by: its result name, else its member. */
export function targetKey(t: DriveTarget): string {
  return t.result ?? t.member;
}

/** The targets an accepted value goes to (written, not read-only, Phase 1). */
export function targetsForKey(targets: readonly DriveTarget[], key: string): DriveTarget[] {
  return targets.filter((t) => !t.readOnly && (t.phase ?? 1) === 1 && targetKey(t) === key);
}

/** The change from the previous value as a signed fraction, or null when there is no numeric previous value. */
export function changeFraction(prev: unknown, next: unknown): number | null {
  if (typeof prev !== 'number' || typeof next !== 'number' || !Number.isFinite(prev) || !Number.isFinite(next)) return null;
  if (prev === 0) return next === 0 ? 0 : null;
  return (next - prev) / Math.abs(prev);
}

/** "+12.5%", "−3.0%", "No change", or "" when it cannot be said. */
export function changeText(prev: unknown, next: unknown): string {
  const f = changeFraction(prev, next);
  if (f == null) return prev == null || prev === '' ? '' : String(prev) === String(next) ? 'No change' : 'Changed';
  if (Math.abs(f) < 0.0005) return 'No change';
  return `${f > 0 ? '+' : '−'}${Math.abs(f * 100).toFixed(1)}%`;
}

/** Two values are the same for "changed outside Kinetic" (numbers within one part in a million). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return a === b;
    return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (typeof a === 'string' && typeof b === 'string') return a.replace(/^.*\./, '').toUpperCase() === b.replace(/^.*\./, '').toUpperCase();
  return a === b;
}

/** Kinetic wrote a value before, and the robot (or the code) now holds something else. */
export function changedOutside(current: unknown, lastWritten: unknown): boolean {
  if (lastWritten === undefined || current === undefined || current === null) return false;
  return !sameValue(current, lastWritten);
}

/** A value as the page shows it ("0.0153", "REVERSE", "true"). */
export function valueText(v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  return fmtValue(v as number | string | boolean, 5);
}

// ------------------------------------------------------------------------------------------------ the Java writer

function site(t: DriveTarget): ValueSite {
  if (t.configType) return { at: 'configVar', configType: t.configType };
  return { at: 'field' };
}

/** The call path into a value expression: a constructor gets "new", a factory keeps its name. */
function callPath(t: DriveTarget): ArgStep[] | undefined {
  if (!t.call || t.arg === undefined) return undefined;
  // Pedro 3 wraps the IMU orientation in its IMU class: new RevHubIMU(new RevHubOrientationOnRobot(<logo>, <usb>)).
  if (t.call === 'RevHubOrientationOnRobot' && t.configType) {
    return [
      { call: 'new RevHubIMU', index: 0 },
      { call: 'new RevHubOrientationOnRobot', index: t.arg },
    ];
  }
  const isFactory = /\.[a-z]\w*$/.test(t.call) || /^[a-z]/.test(t.call);
  return [{ call: isFactory ? t.call : `new ${t.call}`, index: t.arg }];
}

/** The writer shape for a target, or null when Kinetic does not write it to Java (projectJson, unknown shapes). */
export function writerShape(t: DriveTarget): TargetShape | null {
  const enumValue = t.valueKind === 'enum';
  const path = callPath(t);
  switch (t.shape) {
    case 'staticField':
      return path ? { kind: 'staticField', path } : { kind: 'staticField' };
    case 'instanceField':
      return path ? { kind: 'instanceField', path } : { kind: 'instanceField' };
    case 'constructorArgs':
      if (enumValue && t.enumType && path) return { kind: 'enumConstant', site: site(t), enumType: t.enumType, path };
      return { kind: 'constructorArgs', site: site(t), path: path ?? [] };
    case 'factoryArgs':
      return { kind: 'factoryArgs', site: site(t), path: path ?? [] };
    case 'configVarSet':
      if (path) return { kind: 'factoryArgs', site: { at: 'configVar', configType: t.configType }, path };
      if (enumValue && t.enumType) return { kind: 'enumConstant', site: { at: 'configVar', configType: t.configType }, enumType: t.enumType };
      return t.configType ? { kind: 'configVar', configType: t.configType } : { kind: 'configVar' };
    case 'piecewiseLocal':
      return { kind: 'piecewiseLocal', site: { at: 'configVar', configType: t.configType }, role: /\.threshold$/.test(t.id) ? 'threshold' : t.arg === 1 ? 'primary' : 'secondary' };
    case 'enumConstant':
      return { kind: 'enumConstant', site: site(t), enumType: t.enumType ?? '', ...(path ? { path } : {}) };
    case 'encoderConstant':
      return { kind: 'encoderConstant', site: t.configType ? { at: 'configVar', configType: t.configType } : site(t) };
    case 'statementInsert':
      return { kind: 'setDirection', ...(t.enumType ? { enumType: t.enumType } : {}) };
    case 'constructorAssign':
      return { kind: 'constructorAssignment', ...(t.enumType ? { enumType: t.enumType } : {}) };
    case 'lineReplace':
      return { kind: 'lineReplace', site: t.member === t.member.toUpperCase() ? { at: 'field' } : { at: 'assignment' } };
    case 'callArgs':
      if (enumValue && t.enumType) return { kind: 'enumConstant', site: { at: 'call', index: t.arg ?? 0 }, enumType: t.enumType };
      return { kind: 'callArgs', index: t.arg ?? 0 };
    case 'getterSet':
      return { kind: 'getterSet', getter: `get${t.member.charAt(0).toUpperCase()}${t.member.slice(1)}` };
    case 'builderCall': {
      // The builder is the chain's type (FollowerConstants), never the class it was found in (the resolved class chain);
      // an enum value is written with its type, and a value inside the call follows the call path.
      const shape: TargetShape & { enumType?: string; path?: ArgStep[] } = { kind: 'builderCall', builder: t.configType ?? t.classChain[t.classChain.length - 1] ?? '' };
      if (enumValue && t.enumType) shape.enumType = t.enumType;
      if (path) shape.path = path;
      return shape;
    }
    default:
      return null;
  }
}

/** A target is written through kinetic.project.json (the Auto Builder's project API), not the Java writer. */
export function isProjectJson(t: DriveTarget): boolean {
  return t.shape === 'projectJson';
}

/** The `// Kinetic: ...` line kept above a written statement. */
export function commentFor(testLabel: string, date: Date, r2?: number): string {
  const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `Drive Tuning, ${d}: ${testLabel}${typeof r2 === 'number' && Number.isFinite(r2) ? `, R² ${r2.toFixed(3)}` : ''}`;
}

/** The writer's edit for one target (null for projectJson targets and shapes Kinetic does not know). */
export function targetEdit(
  t: DriveTarget,
  value: number | string | boolean,
  opts: { lastWritten?: number | string | boolean; comment?: string; ownership?: 'keepYours' | 'useKinetic' } = {},
): TargetEdit | null {
  if (isProjectJson(t)) return null;
  const shape = writerShape(t);
  if (!shape) return null;
  // Pinpoint's EncoderDirection says REVERSED; the measured value says REVERSE.
  let v: number | string | boolean = value;
  if (typeof v === 'string' && t.enumValues && !t.enumValues.includes(v)) {
    const want = v.replace(/D$/, '');
    const alt = t.enumValues.find((e) => e.replace(/D$/, '') === want);
    if (alt) v = alt;
  }
  const edit: TargetEdit = { id: t.id, file: t.file, classChain: t.classChain, member: t.member, shape, value: v };
  if (opts.lastWritten !== undefined) edit.lastWritten = opts.lastWritten;
  if (t.replaceableDefaults?.length) edit.replaceableDefaults = t.replaceableDefaults;
  if (opts.comment) edit.comment = opts.comment;
  if (opts.ownership) edit.ownership = opts.ownership;
  return edit;
}

/** The value of a target for a dry-run preview (what the code holds now is in the result's `current`). */
export function previewValue(t: DriveTarget): number | string | boolean {
  if (t.libraryDefault !== undefined) return t.libraryDefault;
  if (t.valueKind === 'enum') return t.enumValues?.[0] ?? 'FORWARD';
  if (t.valueKind === 'boolean') return false;
  return 1;
}

/** A number or enum read out of a writer's `current` expression ("0.0153", "DcMotorSimple.Direction.REVERSE"). */
export function parseCurrent(current: string | undefined, t: DriveTarget): number | string | boolean | undefined {
  if (current == null) return undefined;
  const s = current.trim();
  if (t.valueKind === 'enum') {
    // A choice kept as a Java string (such as the starter template's localizer type) comes with its quotes.
    const q = /^"((?:[^"\\]|\\.)*)"$/.exec(s);
    if (q) return q[1];
    // A direction the code never sets reads "(FORWARD, the default)".
    const m = /^\(([A-Za-z_]\w*), the default\)$/.exec(s) ?? /([A-Za-z_]\w*)\s*$/.exec(s);
    return m ? m[1] : undefined;
  }
  if (t.valueKind === 'boolean') return s === 'true' ? true : s === 'false' ? false : undefined;
  const n = Number(s.replace(/[dDfF]$/, ''));
  return Number.isFinite(n) && /^[-+]?[\d.]+(e[-+]?\d+)?[dDfF]?$/i.test(s) ? n : undefined;
}

// ------------------------------------------------------------------------------------------------ kinetic.project.json

/** One kinetic.project.json value: its JSON path (classChain) and key (member). */
export interface ProjectValue {
  path: readonly string[];
  key: string;
  value: number | string | boolean;
  /** Also set robot.provenance[key] = "measured". */
  provenance?: boolean;
}

type Json = Record<string, unknown>;

/**
 * The project with each value set (a new object along every changed path; the rest shared).  Returns the same object
 * when nothing changes, as the Auto Builder's editProject recipes must.
 */
export function setProjectValues<T extends object>(project: T, values: readonly ProjectValue[]): T {
  let out = project as unknown as Json;
  let changed = false;
  const setIn = (root: Json, path: readonly string[], key: string, v: unknown): Json => {
    if (!path.length) {
      if (sameValue(root[key], v) && typeof root[key] === typeof v) return root;
      changed = true;
      return { ...root, [key]: v };
    }
    const [head, ...rest] = path;
    const child = root[head] && typeof root[head] === 'object' ? (root[head] as Json) : {};
    const next = setIn(child, rest, key, v);
    return next === child && root[head] ? root : { ...root, [head]: next };
  };
  for (const pv of values) {
    out = setIn(out, pv.path, pv.key, pv.value);
    if (pv.provenance) out = setIn(out, ['robot', 'provenance'], pv.key, 'measured');
  }
  return (changed ? out : project) as T;
}

/** A project value by path ("controller.feedforward.kV"), or undefined. */
export function getProjectValue(project: unknown, path: readonly string[], key: string): unknown {
  let cur: unknown = project;
  for (const p of [...path, key]) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Json)[p];
  }
  return cur;
}

/** The kinetic.project.json values for accepted (or typed) values, by result key, for the profile's projectJson targets. */
export function projectValuesFor(targets: readonly DriveTarget[], values: Readonly<Record<string, number | string | boolean>>): ProjectValue[] {
  const out: ProjectValue[] = [];
  for (const t of targets) {
    if (!isProjectJson(t) || t.readOnly) continue;
    const v = values[targetKey(t)];
    if (v !== undefined) out.push({ path: t.classChain, key: t.member, value: v, provenance: t.provenance });
  }
  return out;
}

/**
 * The project a Kinetic follower test runs with (FEEDBACK, VALIDATE params.project): the team's kinetic.project.json, or
 * a version 1 project with the robot's defaults, with the given values set.
 */
export function projectForRun(project: Record<string, unknown> | null, targets: readonly DriveTarget[], values: Readonly<Record<string, number | string | boolean>>): Record<string, unknown> {
  return setProjectValues(project ?? { version: 1 }, projectValuesFor(targets, values));
}

// ------------------------------------------------------------------------------------------------ the team's follower (Rebuild now)

/**
 * The profiles whose runs use the team's own follower or drive, which the robot builds through testRebuild before them
 * (FollowerBridge.create): Road Runner 1.0's FEEDBACK (TeamFeedback) and the validation runs through the team's follower
 * (TeamValidate), and Pedro Pathing 3's values that take effect on a rebuild.
 */
export const TEAM_FOLLOWER_PROFILES: readonly ProfileId[] = ['pedro3', 'pedro2', 'rr1'];

/** What the robot accepts as a factory (FollowerBridge.create): "pkg.Class#method" or "new pkg.Class". */
export function factoryProblem(factory: string): string | null {
  const f = factory.trim();
  if (!f) return 'Type the factory first.';
  return /^new\s+[\w.$]+$/.test(f) || /^[\w.$]+#[\w$]+$/.test(f) ? null : 'Type it as package.Class#method (a static method that takes the HardwareMap) or new package.Class.';
}

/** The class anchor (fully qualified class) of the class a config or builder anchor sits in. */
function classOf(anchors: AnchorMap, file: string, chain: readonly string[]): string {
  for (const [key, a] of Object.entries(anchors)) {
    if (key.includes(':') || key !== chain[chain.length - 1] || a.file !== file || a.classChain.join('.') !== chain.join('.')) continue;
    if (a.runtime) return a.runtime;
  }
  return '';
}

/** The follower factory Kinetic suggests for Rebuild now, and one sentence about it (factory "" when there is none). */
export function followerFactory(profile: ProfileId | null, drive: DriveKind, targets: readonly DriveTarget[], anchors: AnchorMap | undefined): { factory: string; text: string } {
  const all = anchors ?? {};
  const typeIt = 'Type it as package.Class#method (a static method that takes the HardwareMap) or new package.Class.';
  if (!profile || !TEAM_FOLLOWER_PROFILES.includes(profile)) {
    return { factory: '', text: 'This drive library has no follower to rebuild: Kinetic’s own follower uses the new values directly.' };
  }
  // No project read (a plain browser, or before Read the project): Kinetic has not looked, so it cannot say it found nothing.
  if (!anchors) return { factory: '', text: `Kinetic suggests one when it reads your project in the desktop app. ${typeIt}` };
  if (profile === 'rr1') {
    const name = drive === 'tank' ? 'TankDrive' : 'MecanumDrive';
    const a = all[name];
    return a?.runtime
      ? { factory: `new ${a.runtime}`, text: `Kinetic builds your Road Runner drive with new ${name}(hardwareMap, pose), as the Road Runner quickstart does. Change it if your drive class is named differently.` }
      : { factory: '', text: `Kinetic did not find your ${name} class in the code. ${typeIt}` };
  }
  let cls = '';
  if (profile === 'pedro3') {
    // Pedro Pathing 3: the class holding the config objects whose values take effect on a rebuild.
    for (const t of targets) {
      if (t.applies !== 'rebuild' || !t.runtime) continue;
      const anchor = Object.values(all).find((a) => a.runtime && t.runtime!.path.startsWith(a.runtime));
      if (anchor) {
        cls = anchor.runtime.replace(/\.[a-z]\w*$/, '');
        break;
      }
    }
  } else {
    // Pedro Pathing 2.x: the class that builds the FollowerConstants chain (a static field names it directly).
    const a = all['pedro2:FollowerConstants'];
    if (a) cls = a.runtime ? a.runtime.replace(/\.[A-Za-z_$][\w$]*$/, '') : classOf(all, a.file, a.classChain);
  }
  const lib = profile === 'pedro3' ? 'Pedro Pathing 3' : 'Pedro Pathing 2.x';
  return cls
    ? { factory: `${cls}#createFollower`, text: `Kinetic builds your follower with ${cls.split('.').pop()}.createFollower, as the ${lib} quickstart names it. Change it if your code names it differently.` }
    : { factory: '', text: `Kinetic did not find the class that builds your ${lib} follower. ${typeIt}` };
}
