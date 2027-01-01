// Drive Tuning data helpers shared by the steps: reading the project folder for detection,
// the code preview (what the team's code holds for each target, with file and line), the resolved targets of the chosen
// profile, the values earlier work already knows (from the code and from accepted results), and the analysis context.
// Reads files only through the desktop app's native bridge; in a plain browser the page works without a project.
import { useMemo } from 'react';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import type { DeviceInfo, DriveLocalizerKind } from '@shared/protocol';
import type { TargetEditResult } from '@shared/ipc';
import { isElectron, native } from '../../lib/ipc';
import { joinPath } from '../../lib/paths';
import { parseTemplateProject, TEMPLATE_MAP_PATH } from '../../lib/templateProject';
import {
  derivedTicksNote, driveCatalogRef, effectiveTicks, isDerivedTicks, parseSetupTopics, selectorValue, templateCodeValues, TEMPLATE_SELECTORS,
  type DriveCatalogRef, type SetupValue,
} from '../../lib/templateSetup';
import { savedSetupResolution } from '../../lib/setupResolution';
import { useRobot } from '../../robot/store';
import { detectProfile, GRADLE_FILES, type DetectFile } from '../../tuning/drive/detect';
import { templateUsesImu } from '../../tuning/drive/profiles';
import { kineticFollower, resolveTargets, targetsFor, type DriveTarget, type ProfileId } from '../../tuning/drive/targetMap';
import type { AnalyzeContext } from './analysisTypes';
import { getProjectValue, isProjectJson, parseCurrent, previewValue, targetEdit, targetKey } from './applyModel';
import { useDrivePage, type DrivePageState, type ProjectRead } from './pageStore';
import { autoLocalizer, blankSetup, fillNames, massKgFromProject, profileTargets, resolveLocalizer, templateLocalizerKind, withoutUnusedBackMotors, withTemplateNames, type DriveSetup } from './setupModel';

/** Kinetic's FTC motor catalog (the drive motor's catalog values for the cross-check and derived ticks). */
const MOTORS = parseMotorCatalog(catalogJson).motors;

/**
 * The robot's resolved selection for this project: the live `Setup/` topics, else the last one saved for the
 * folder (lib/setupResolution.ts).  Read now, outside React.
 */
export function currentSetupResolution(dir: string | null | undefined): Record<string, SetupValue> | null {
  return parseSetupTopics(useRobot.getState().values) ?? savedSetupResolution(dir);
}

/** The robot's configured devices (null before the robot sent them). */
export function useDevices(): readonly DeviceInfo[] | null {
  return useRobot((s) => s.devices?.devices ?? null);
}

/** The robot is Kinetic's laptop simulator. */
export function useSimulator(): boolean {
  return useRobot((s) => !!s.hello?.robot?.sim);
}

// ------------------------------------------------------------------------------------------------ project

const PROJECT_JSON_PLACES = ['TeamCode/src/main/assets/kinetic/kinetic.project.json', 'kinetic.project.json'];
const MAX_SOURCES = 600;

async function readIf(path: string): Promise<string | null> {
  try {
    return (await native.fs.exists(path)) ? await native.fs.readText(path) : null;
  } catch {
    return null;
  }
}

function relTo(root: string, p: string): string {
  const a = root.replace(/\\/g, '/').replace(/\/+$/, '');
  const b = p.replace(/\\/g, '/');
  return b.toLowerCase().startsWith(a.toLowerCase() + '/') ? b.slice(a.length + 1) : b;
}

/** Reads the project folder (Gradle files, TeamCode Java, kinetic.project.json) and detects the profile. */
export async function readProject(dir: string): Promise<ProjectRead> {
  if (!isElectron) throw new Error('Reading your project needs the Kinetic desktop app.');
  const gradle: DetectFile[] = [];
  for (const rel of GRADLE_FILES) {
    const text = await readIf(joinPath(dir, rel));
    if (text != null) gradle.push({ path: rel, text });
  }
  const teamCode = joinPath(dir, 'TeamCode');
  const files = (await native.fs.exists(teamCode)) ? await native.fs.findFiles(teamCode, '*.java').catch(() => [] as string[]) : [];
  const sources: DetectFile[] = [];
  for (const f of files.filter((p) => !/[\\/](build|\.gradle|\.git)[\\/]/.test(p)).slice(0, MAX_SOURCES)) {
    const text = await readIf(f);
    if (text != null) sources.push({ path: relTo(dir, f), text });
  }
  let projectJson: Record<string, unknown> | null = null;
  let projectJsonText: string | null = null;
  let projectJsonFolder: string | null = null;
  for (const rel of PROJECT_JSON_PLACES) {
    const text = await readIf(joinPath(dir, rel));
    if (text == null) continue;
    projectJsonText = text;
    projectJsonFolder = joinPath(dir, rel.split('/').slice(0, -1).join('/') || '.').replace(/[\\/]\.$/, '');
    try {
      const v = JSON.parse(text) as unknown;
      projectJson = v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
    } catch {
      projectJson = null;
    }
    break;
  }
  const templateJson = await readIf(joinPath(dir, TEMPLATE_MAP_PATH));
  const detect = detectProfile({ gradle, sources, projectJson: projectJsonText, templateJson });
  const template = templateJson == null ? null : parseTemplateProject(templateJson);
  const templateLocalizer = template ? templateLocalizerKind(template, sources) : null;
  const templateValues = template ? templateCodeValues(template, sources) : undefined;
  return { dir, detect, projectJson, projectJsonFolder, sourceCount: sources.length, time: Date.now(), template, templateLocalizer, templateValues };
}

/**
 * The setup Setup starts from: the detected drive, localizer, and IMU use, with names from the robot's configuration;
 * Pedro Pathing 2.x's sub-mode as detected, and its robot mass from kinetic.project.json robot.massLb in kilograms.  A
 * starter template project starts from the localizer its code picks and the names its map gives, ahead of the guesses
 * from the robot's configuration; when its code says `auto`, from the robot's published resolution (`published`,
 * default: currentSetupResolution), else from what `auto` picks on the robot's devices (the project's source names
 * every sensor, so detection cannot tell), else from those guesses.
 */
export function initialSetup(read: ProjectRead | null, devices: readonly DeviceInfo[] | null, published?: Readonly<Record<string, SetupValue>> | null): DriveSetup {
  const d = read?.detect;
  const template = d?.profile === 'template' ? read?.template : null;
  const guess: DriveLocalizerKind = d?.localizer || (devices?.some((x) => x.type === 'Pinpoint') ? 'pinpoint' : 'driveEncoders');
  const code = template ? read?.templateLocalizer : null;
  const pub = code === 'auto' ? (published === undefined ? currentSetupResolution(read?.dir) : published) : null;
  const fallback = code === 'auto' && devices?.length ? autoLocalizer(devices, template!.hardware) : guess;
  const localizer = code ? resolveLocalizer(code, (pub?.[TEMPLATE_SELECTORS.localizer] as string | undefined) ?? null, fallback) : guess;
  const usesImu = template ? templateUsesImu(template.targets, localizer) : (d?.usesImu ?? false);
  const s = blankSetup(d?.drive ?? 'mecanum', localizer, usesImu);
  s.pedro2Mode = d?.pedro2Mode ?? null;
  s.massKg = massKgFromProject(read?.projectJson);
  return withoutUnusedBackMotors(fillNames(withTemplateNames(s, template), devices), devices);
}

/**
 * Whether the tuning uses the hub IMU with a localizer picked by hand: as the project's code says for the one it uses,
 * else as that localizer needs it.  `current` stays for a team's own localizer, which Kinetic does not know.
 */
export function localizerUsesImu(profile: ProfileId | null, localizer: DriveLocalizerKind, read: Pick<ProjectRead, 'detect' | 'template'> | null, current: boolean): boolean {
  if (profile === 'template' && read?.template) return templateUsesImu(read.template.targets, localizer);
  if (profile === 'rr1') return true; // its angular ramp uses the hub IMU with every localizer (detect.ts)
  if (localizer === read?.detect.localizer) return read.detect.usesImu;
  if (localizer === 'teamFactory' || localizer === 'auto') return current;
  return localizer === 'deadWheels2';
}

// ------------------------------------------------------------------------------------------------ targets

/**
 * The chosen profile's targets for this drive and localizer (Pedro 2.x: its sub-mode's members only, through
 * pedro2TargetsForMode), with the anchors the project read resolved.
 */
export function resolvedTargets(profile: ProfileId | null, setup: DriveSetup | null, read: ProjectRead | null): { targets: DriveTarget[]; unresolved: number } {
  const all = profileTargets(profile, setup, read?.template);
  if (!all.length) return { targets: [], unresolved: 0 };
  // A starter template's drive motor and pod selectors pick its custom-only fields (`when.driveMotor`).
  const code = profile === 'template' ? read?.templateValues : undefined;
  const pub = code ? currentSetupResolution(read?.dir) : null;
  const list = targetsFor(all, {
    drive: setup?.drive,
    localizer: setup?.localizer,
    driveMotor: code ? selectorValue(TEMPLATE_SELECTORS.driveMotor, code, pub) : null,
    odometryPod: code ? selectorValue(TEMPLATE_SELECTORS.odometryPod, code, pub) : null,
  });
  const r = resolveTargets(list, read?.detect.anchors ?? {});
  return { targets: r.targets, unresolved: r.unresolved.length };
}

export function useTargets(): DriveTarget[] {
  const profile = useDrivePageProfile();
  return useMemo(() => resolvedTargets(profile.profile, profile.setup, profile.project).targets, [profile.profile, profile.setup, profile.project]);
}

function useDrivePageProfile() {
  const profile = useDrivePage((s) => s.profile);
  const setup = useDrivePage((s) => s.setup);
  const project = useDrivePage((s) => s.project);
  return { profile, setup, project };
}

/** What the code holds for each target (a dry run of the writer), with file and line; projectJson targets from the file. */
export async function previewCode(dir: string, targets: readonly DriveTarget[], projectJson: Record<string, unknown> | null): Promise<{ values: Record<string, unknown>; where: Record<string, string>; results: TargetEditResult[] }> {
  const values: Record<string, unknown> = {};
  const where: Record<string, string> = {};
  for (const t of targets) {
    if (!isProjectJson(t)) continue;
    const v = getProjectValue(projectJson, t.classChain, t.member);
    if (v !== undefined) values[t.id] = v;
    where[t.id] = `kinetic.project.json: ${[...t.classChain, t.member].join('.')}`;
  }
  const edits = targets.map((t) => targetEdit(t, previewValue(t))).filter((e): e is NonNullable<typeof e> => !!e && !/\{/.test(e.file));
  let results: TargetEditResult[] = [];
  if (isElectron && edits.length) {
    try {
      results = await native.source.writeTargets(dir, edits, true);
    } catch {
      results = [];
    }
  }
  for (const r of results) {
    const t = targets.find((x) => x.id === r.id);
    if (!t) continue;
    const v = parseCurrent(r.current, t);
    if (v !== undefined) values[t.id] = v;
    if (r.line) where[t.id] = `${r.file.replace(/\\/g, '/').split('/').slice(-1)[0]}:${r.line}`;
  }
  return { values, where, results };
}

// ------------------------------------------------------------------------------------------------ known values

const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * Canonical values the team's code already holds (inches and volts), so a later test can start without the earlier one
 * this session: Road Runner's inPerTick, kS, kV, kA, and track width (in its own meaning, trackWidthTicks × inPerTick);
 * the Kinetic follower's feedforward and track width; for every profile but Road Runner, the project's wheelbase
 * (robot.wheelbaseIn); and, for three dead wheels, the parallel pods' separation (parSeparationIn) from Road Runner's
 * par0YTicks and par1YTicks or Pedro's leftPodY and rightPodY.
 */
export function knownFromCode(profile: ProfileId | null, targets: readonly DriveTarget[], codeValues: Record<string, unknown>, projectJson: Record<string, unknown> | null): Record<string, number> {
  const out: Record<string, number> = {};
  const byKey = (key: string) => {
    const t = targets.find((x) => targetKey(x) === key);
    if (!t) return undefined;
    const v = codeValues[t.id];
    return pos(v) && v !== t.libraryDefault ? v : undefined;
  };
  // A finite value of either sign (wheel positions), the library default included.
  const signedByKey = (key: string) => {
    const v = codeValues[targets.find((x) => targetKey(x) === key)?.id ?? ''];
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  };
  if (profile === 'rr1') {
    const ipt = byKey('inPerTick');
    if (ipt) out.inPerTick = ipt;
    const lat = byKey('lateralInPerTick');
    if (lat) out.lateralInPerTick = lat;
    const kS = codeValues[targets.find((x) => targetKey(x) === 'kS')?.id ?? ''];
    if (typeof kS === 'number' && Number.isFinite(kS) && kS !== 0) out['kS.V'] = kS;
    const kV = byKey('kV');
    if (kV && ipt) out['kV.Vin'] = kV / ipt;
    const kA = byKey('kA');
    if (kA && ipt) out['kA.Vin2'] = kA / ipt;
    const tw = byKey('trackWidthTicks');
    if (tw && ipt) out.trackWidthIn = tw * ipt;
    // RR's three-dead-wheel heading is (par0 − par1 travel) / (par0YTicks − par1YTicks); its defaults (0 and 1) are not
    // a measurement.
    const p0 = signedByKey('par0YTicks');
    const p1 = signedByKey('par1YTicks');
    if (p0 !== undefined && p1 !== undefined && ipt && !(p0 === 0 && p1 === 1)) {
      const sep = Math.abs(p0 - p1) * ipt;
      if (sep > 0) out.parSeparationIn = sep;
    }
  } else if (kineticFollower(profile) && projectJson) {
    const ff = getProjectValue(projectJson, ['controller'], 'feedforward') as Record<string, unknown> | undefined;
    const scale = ff?.units === 'volts' ? 1 : 12;
    if (ff && pos(ff.kV)) out['kV.Vin'] = (ff.kV as number) * scale;
    if (ff && typeof ff.kStatic === 'number' && ff.kStatic > 0) out['kS.V'] = ff.kStatic * scale;
    if (ff && pos(ff.kA)) out['kA.Vin2'] = (ff.kA as number) * scale;
    const tw = getProjectValue(projectJson, ['robot'], 'trackWidthIn');
    if (pos(tw)) out.trackWidthIn = tw;
  } else if (profile === 'pedro3') {
    // Pedro's three-wheel pods: leftPodY and rightPodY, inches, left positive. Pedro 3's ThreeWheelConfig has no default
    // (ConfigVar.required), but Pedro 2.x's ThreeWheelConstants and ThreeWheelIMUConstants default to 1 and −1, and
    // code carried over from 2.x keeps them: like Road Runner's 0 and 1, they are not a measurement.
    const l = signedByKey('leftPodY');
    const r = signedByKey('rightPodY');
    if (l !== undefined && r !== undefined && !(l === 1 && r === -1) && Math.abs(l - r) > 0) out.parSeparationIn = Math.abs(l - r);
  }
  // The wheelbase the project states (any profile but Road Runner): RAMP_ANGULAR turns a mecanum robot's measured turn
  // radius into the track width Kinetic turns with, 2 × radius − wheelbase.
  if (profile !== 'rr1' && projectJson) {
    const wb = getProjectValue(projectJson, ['robot'], 'wheelbaseIn');
    if (pos(wb)) out.wheelbaseIn = wb;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the template's selection

/**
 * A starter template's catalog values for the PUSH_FORWARD and VMAX cross-check (KR 19): its drive motor, pod, wheel
 * diameter, and gear ratio.  Null for other profiles, or when the template names no catalog motor and no known pod.
 */
export function templateCatalogRef(profile: ProfileId | null, read: ProjectRead | null | undefined): DriveCatalogRef | null {
  if (profile !== 'template' || !read?.templateValues) return null;
  return driveCatalogRef(read.templateValues, currentSetupResolution(read.dir), MOTORS);
}

/**
 * One line for a template ticks field whose code holds 0 ("derive"): what the robot runs.  Null for any
 * other field or value.
 */
export function derivedCodeNote(read: ProjectRead | null | undefined, t: Pick<DriveTarget, 'id' | 'units'>, codeValue: unknown): string | null {
  if (codeValue !== 0 || !isDerivedTicks(t.id) || !read?.templateValues) return null;
  const e = effectiveTicks(t.id, read.templateValues, currentSetupResolution(read.dir), MOTORS);
  return derivedTicksNote(e, t.units, (n) => String(Number(n.toPrecision(6))));
}

/** The analysis context for a run of `test` with these params. */
export function analyzeContext(s: DrivePageState, targets: readonly DriveTarget[], params: Record<string, unknown>, extra: Partial<AnalyzeContext> = {}): AnalyzeContext {
  const setup = s.setup;
  const known = { ...knownFromCode(s.profile, targets, s.codeValues, s.project?.projectJson ?? null), ...s.canon };
  const ff = getProjectValue(s.project?.projectJson ?? null, ['controller', 'feedforward'], 'units');
  return {
    // The starter template drives with the Kinetic follower: its values are analyzed as the Kinetic profile's.
    profile: kineticFollower(s.profile) ? 'kinetic' : (s.profile ?? 'measure'),
    drive: setup?.drive ?? 'mecanum',
    localizer: setup?.localizer ?? null,
    known,
    ffUnits: ff === 'volts' ? 'volts' : 'power',
    imu: setup ? { logo: setup.imu.logo, usb: setup.imu.usb } : undefined,
    motorDirections: setup ? { fl: setup.motors.fl.direction, fr: setup.motors.fr.direction, bl: setup.motors.bl.direction, br: setup.motors.br.direction } : undefined,
    catalog: templateCatalogRef(s.profile, s.project),
    params,
    ...extra,
  };
}

