// Drive Tuning profile detection (DRIVE-TUNING-SPEC §3.1, §3.2).  Reads the Gradle files (library coordinates) and the
// TeamCode sources (classes, config objects, and calls), and says which profile fits, with the evidence in words.  The
// student can always override the choice.  It also builds the anchors the target maps resolve against (targetMap.ts):
// every class by simple name, every Pedro 3 config object by type, every Pedro 2.x builder chain by its builder's type
// ("pedro2:<Type>"), and the classes that call the pose-source setters.
//
// GRADLE_FILES and the Road Runner, Pedro, and Panels patterns moved here from IntegrationsPage.tsx (which imports
// them back, unchanged).
//
// Pure module (node tests import it): no I/O; the caller reads the files.  `import type` only from @shared.
import type { DriveLocalizerKind } from '@shared/protocol';
import { TUNABLE_PROFILES, kineticFollower, listWords, loadTemplateTargetMap, type AnchorMap, type DriveKind, type ProfileId, type TargetAnchor } from './targetMap.ts';

/** Gradle files read for library coordinates, relative to the project root (IntegrationsPage reads the same list). */
export const GRADLE_FILES = ['build.dependencies.gradle', 'build.gradle', 'TeamCode/build.gradle', 'TeamCode/build.gradle.kts', 'build.dependencies.gradle.kts'];

/** The quick library patterns over the raw Gradle text (Road Runner, Pedro Pathing, and Panels by bylazar). */
export const GRADLE_LIB_PATTERNS = {
  rr: /roadrunner/i,
  pedro: /pedropathing/i,
  panels: /bylazar/i,
} as const;

export interface DetectFile {
  /** Path from the project root, forward slashes (e.g. "TeamCode/src/main/java/org/x/MecanumDrive.java"). */
  path: string;
  text: string;
}

export interface DetectInput {
  /** The GRADLE_FILES that exist. */
  gradle: DetectFile[];
  /** TeamCode Java sources (Kotlin files are skipped until INTEROP T25). */
  sources: DetectFile[];
  /** kinetic.project.json text, when the project has one. */
  projectJson?: string | null;
  /** kinetic.template.json text, when the project has one. */
  templateJson?: string | null;
}

export interface GradleDep {
  group: string;
  name: string;
  /** As written, with simple $var / ${var} references resolved from the same file; null when absent. */
  version: string | null;
  file: string;
}

export interface ProfileCandidate {
  profile: ProfileId;
  /** One sentence per finding, e.g. "Found com.pedropathing:revhub:3.0.2 in build.dependencies.gradle." */
  evidence: string[];
  phase: 1 | 2 | 3;
}

export interface DetectResult {
  /** The profile to start with (preselected in the picker): one this version can tune (targetMap.ts TUNABLE_PROFILES). */
  profile: ProfileId;
  /** The best match of any phase (differs from profile when that one is not built yet). */
  detected: ProfileId;
  /** Evidence for `profile` (empty for the Measure-only fallback with nothing found). */
  evidence: string[];
  /** Every profile with evidence, best first. */
  candidates: ProfileCandidate[];
  /** Sentences for the Setup card: later-phase fallback, more than one follower, the Pedro command library. */
  notes: string[];
  /** The IntegrationsPage patterns over the raw Gradle text. */
  libs: { rr: boolean; pedro: boolean; panels: boolean };
  drive: DriveKind;
  /** The localizer the team's code uses, when it can be read. */
  localizer: DriveLocalizerKind | null;
  /**
   * The tuning uses the hub IMU orientation (order.ts OrderContext.usesImu): always for Road Runner 1.0, for Pedro 3's
   * TwoWheelConfig and ThreeWheelIMUConfig, and for Pedro 2.x's TwoWheelConstants and ThreeWheelIMUConstants.  False when
   * it cannot be read (the student can turn it on).
   */
  usesImu: boolean;
  /** Road Runner's ftc artifact version (tuner class names differ between versions). */
  rrFtcVersion: string | null;
  /** The Pedro Pathing version (revhub, core, or ftc artifact). */
  pedroVersion: string | null;
  pedro2Mode: 'pidf' | 'predictiveBraking' | null;
  /** com.pedropathing:tuning plus a class with @Tuner methods (the AutoTune bridge, Phase 2). */
  pedroBridge: boolean;
  /** NextFTC v2 drive config found (works with pedro3; Phase 3). */
  nextftc: boolean;
  anchors: AnchorMap;
  /** Anchor names declared more than once (the first is used). */
  ambiguous: string[];
  deps: GradleDep[];
}

// ------------------------------------------------------------------------------------------------ text cleaning

/**
 * Blanks comments (and, unless keepStrings, string and char literals) with spaces, keeping newlines and offsets, so
 * patterns never match commented-out code.  Handles //, /* *\/, "...", '...', and Java text blocks.
 */
export function blankComments(text: string, keepStrings = false): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;
  const blank = (a: number, b: number) => {
    for (let k = a; k < b && k < n; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '/') {
      let j = i;
      while (j < n && text[j] !== '\n') j++;
      blank(i, j);
      i = j;
    } else if (c === '/' && d === '*') {
      const end = text.indexOf('*/', i + 2);
      const j = end < 0 ? n : end + 2;
      blank(i, j);
      i = j;
    } else if (c === '"' || c === "'") {
      const triple = text.startsWith(c.repeat(3), i);
      let j = i + (triple ? 3 : 1);
      while (j < n) {
        if (text[j] === '\\') {
          j += 2;
          continue;
        }
        if (triple ? text.startsWith(c.repeat(3), j) : text[j] === c) {
          j += triple ? 3 : 1;
          break;
        }
        if (!triple && text[j] === '\n') break; // unterminated: stop at the line end
        j++;
      }
      if (!keepStrings) blank(i, j);
      i = j;
    } else i++;
  }
  return out.join('');
}

// ------------------------------------------------------------------------------------------------ Gradle

function versionParts(v: string | null): { major: number; minor: number } | null {
  const m = v ? /^(\d+)(?:\.(\d+))?/.exec(v) : null;
  return m ? { major: Number(m[1]), minor: m[2] === undefined ? -1 : Number(m[2]) } : null;
}

/** Library coordinates in Gradle text (string and map notation, Groovy and Kotlin DSL); comments ignored. */
export function parseGradleDeps(files: readonly DetectFile[]): GradleDep[] {
  const deps: GradleDep[] = [];
  for (const f of files) {
    const text = blankComments(f.text, true);
    const vars = new Map<string, string>();
    for (const m of text.matchAll(/(?:\bdef\s+|\bext\.|\bval\s+|\bvar\s+|^\s*)([A-Za-z_]\w*)\s*=\s*['"]([^'"$\n]+)['"]/gm)) vars.set(m[1], m[2]);
    const resolve = (v: string | undefined): string | null => {
      if (v === undefined || v === '') return null;
      return v.replace(/\$\{?([A-Za-z_]\w*)\}?/g, (all, k: string) => vars.get(k) ?? all);
    };
    for (const m of text.matchAll(/(['"])([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)(?::([^'"@\s:]+))?(?::[^'"@\s]+)?(?:@\w+)?\1/g)) {
      deps.push({ group: m[2], name: m[3], version: resolve(m[4]), file: f.path });
    }
    const mapRe = /group\s*[:=]\s*['"]([^'"]+)['"]\s*,\s*name\s*[:=]\s*['"]([^'"]+)['"](?:\s*,\s*version\s*[:=]\s*['"]([^'"]+)['"])?/g;
    for (const m of text.matchAll(mapRe)) deps.push({ group: m[1], name: m[2], version: resolve(m[3]), file: f.path });
  }
  return deps;
}

const coord = (d: GradleDep) => `${d.group}:${d.name}${d.version ? `:${d.version}` : ''}`;

// ------------------------------------------------------------------------------------------------ Java sources

interface Frame {
  kind: 'class' | 'block';
  name: string;
  open: number;
  close: number;
  parent: Frame | null;
}

interface SourceIndex {
  path: string;
  pkg: string;
  clean: string;
  frames: Frame[];
}

function indexSource(f: DetectFile): SourceIndex {
  const clean = blankComments(f.text);
  const pkg = /\bpackage\s+([\w.]+)\s*;/.exec(clean)?.[1] ?? '';
  const frames: Frame[] = [];
  const stack: Frame[] = [];
  let pending: string | null = null;
  for (const m of clean.matchAll(/[{};]|(?<![.\w])(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/g)) {
    const tok = m[0];
    const at = m.index ?? 0;
    if (tok === '{') {
      const fr: Frame = { kind: pending ? 'class' : 'block', name: pending ?? '', open: at, close: clean.length, parent: stack[stack.length - 1] ?? null };
      pending = null;
      frames.push(fr);
      stack.push(fr);
    } else if (tok === '}') {
      const fr = stack.pop();
      if (fr) fr.close = at;
    } else if (tok === ';') {
      pending = null;
    } else pending = m[1];
  }
  return { path: f.path, pkg, clean, frames };
}

function chainOf(fr: Frame | null): string[] {
  const out: string[] = [];
  for (let f = fr; f; f = f.parent) if (f.kind === 'class') out.unshift(f.name);
  return out;
}

/** The innermost frame containing this offset. */
function frameAt(ix: SourceIndex, at: number): Frame | null {
  let best: Frame | null = null;
  for (const fr of ix.frames) if (fr.open < at && at < fr.close && (!best || fr.open > best.open)) best = fr;
  return best;
}

function nearestClass(fr: Frame | null): Frame | null {
  let f = fr;
  while (f && f.kind !== 'class') f = f.parent;
  return f;
}

/** Java binary name: package + top-level class, nested classes joined with $ (Class.forName form). */
function binaryName(pkg: string, chain: string[]): string {
  const name = chain.join('$');
  return pkg ? `${pkg}.${name}` : name;
}

/** Pedro 3 config object types, each with the localizer it implies (null = not a localizer). */
export const PEDRO3_CONFIG_TYPES: Record<string, DriveLocalizerKind | null> = {
  ForesightConfig: null,
  MecanumConfig: null,
  PinpointConfig: 'pinpoint',
  OTOSConfig: 'otos',
  TwoWheelConfig: 'deadWheels2',
  ThreeWheelConfig: 'deadWheels3',
  ThreeWheelIMUConfig: 'deadWheels3',
  OctoQuadConfig: 'octoquad',
};

/**
 * Pedro 2.x builder types (profiles/pedro2.ts anchors "{pedro2:<Type>}"), each with the localizer it implies (null = not
 * a localizer) and whether that localizer reads the hub IMU.  A team's 2.x constants build one of each localizer kind.
 */
export const PEDRO2_BUILDER_TYPES: Record<string, { localizer: DriveLocalizerKind | null; imu?: boolean }> = {
  FollowerConstants: { localizer: null },
  MecanumConstants: { localizer: null },
  PathConstraints: { localizer: null },
  PinpointConstants: { localizer: 'pinpoint' },
  OTOSConstants: { localizer: 'otos' },
  ThreeWheelConstants: { localizer: 'deadWheels3' },
  ThreeWheelIMUConstants: { localizer: 'deadWheels3', imu: true },
  TwoWheelConstants: { localizer: 'deadWheels2', imu: true },
  DriveEncoderConstants: { localizer: 'driveEncoders' },
};

/** Team-code calls the Kinetic follower's pose-source targets and the advisory odometryStdDevs entry name. */
export const CALL_ANCHORS = ['setOffsets', 'setEncoderDirections', 'setLinearScalar', 'setAngularScalar', 'odometryStdDevs'];

const RR_LOCALIZERS: Record<string, DriveLocalizerKind> = {
  DriveLocalizer: 'driveEncoders',
  TwoDeadWheelLocalizer: 'deadWheels2',
  ThreeDeadWheelLocalizer: 'deadWheels3',
  PinpointLocalizer: 'pinpoint',
  OTOSLocalizer: 'otos',
  OctoQuadLocalizer: 'octoquad',
};

interface Found {
  path: string;
}

function findWord(sources: readonly SourceIndex[], re: RegExp): Found | null {
  for (const s of sources) if (re.test(s.clean)) return { path: s.path };
  return null;
}

/** Anchors (targetMap.ts) from the indexed sources. */
function buildAnchors(sources: readonly SourceIndex[]): { anchors: AnchorMap; ambiguous: string[] } {
  const anchors: AnchorMap = {};
  const ambiguous = new Set<string>();
  const put = (key: string, file: string, classChain: string[], runtime: string, report = true) => {
    if (Object.prototype.hasOwnProperty.call(anchors, key)) {
      if (report) ambiguous.add(key);
      return;
    }
    anchors[key] = { file, classChain, runtime };
  };
  // Top-level classes first, then nested ones under their simple name when it is still free.  Nested names repeat by
  // design (every Road Runner drive and localizer has a Params class, and MecanumDrive and TankDrive each nest a
  // DriveLocalizer); the maps reach them through the outer class's chain, so a repeat there is not reported.
  for (const nested of [false, true]) {
    for (const s of sources) {
      for (const fr of s.frames) {
        if (fr.kind !== 'class' || Boolean(nearestClass(fr.parent)) !== nested) continue;
        const chain = chainOf(fr);
        put(fr.name, s.path, chain, binaryName(s.pkg, chain), !nested);
      }
    }
  }
  for (const s of sources) {
    const types = Object.keys(PEDRO3_CONFIG_TYPES).join('|');
    for (const m of s.clean.matchAll(new RegExp(`(?<![.\\w])(${types})\\s+([A-Za-z_]\\w*)\\s*[=;]`, 'g'))) {
      const at = m.index ?? 0;
      const inner = frameAt(s, at);
      const cls = nearestClass(inner);
      if (!cls) continue;
      const chain = chainOf(cls);
      const stmtStart = Math.max(s.clean.lastIndexOf(';', at), s.clean.lastIndexOf('{', at), s.clean.lastIndexOf('}', at));
      const isStaticField = inner === cls && /\bstatic\b/.test(s.clean.slice(stmtStart + 1, at));
      put(m[1], s.path, chain, isStaticField ? `${binaryName(s.pkg, chain)}.${m[2]}` : '');
    }
  }
  // Pedro 2.x builder chains: first a field or local built with new <Type>(...) (a static field is reachable live), then
  // the class that calls new <Type>(...) (the chain passed straight to the follower's builder).  A bare declaration
  // (a library-shaped class keeping the constants it was given) is not a chain.
  const builders = Object.keys(PEDRO2_BUILDER_TYPES).join('|');
  for (const s of sources) {
    for (const m of s.clean.matchAll(new RegExp(`(?<![.\\w])(${builders})\\s+([A-Za-z_]\\w*)\\s*=\\s*new\\s+\\1\\s*\\(`, 'g'))) {
      const at = m.index ?? 0;
      const inner = frameAt(s, at);
      const cls = nearestClass(inner);
      if (!cls) continue;
      const chain = chainOf(cls);
      const stmtStart = Math.max(s.clean.lastIndexOf(';', at), s.clean.lastIndexOf('{', at), s.clean.lastIndexOf('}', at));
      const isStaticField = inner === cls && /\bstatic\b/.test(s.clean.slice(stmtStart + 1, at));
      put(`pedro2:${m[1]}`, s.path, chain, isStaticField ? `${binaryName(s.pkg, chain)}.${m[2]}` : '');
    }
  }
  for (const s of sources) {
    for (const m of s.clean.matchAll(new RegExp(`(?<![.\\w])new\\s+(${builders})\\s*\\(`, 'g'))) {
      const cls = nearestClass(frameAt(s, m.index ?? 0));
      if (!cls || cls.name === m[1]) continue;
      put(`pedro2:${m[1]}`, s.path, chainOf(cls), '', false);
    }
  }
  for (const name of CALL_ANCHORS) {
    const key = `call:${name}`;
    for (const s of sources) {
      for (const m of s.clean.matchAll(new RegExp(`(?<![\\w])${name}\\s*\\(`, 'g'))) {
        const at = m.index ?? 0;
        // A declaration ("void setOffsets(") is not a call.
        const before = s.clean.slice(Math.max(0, at - 40), at);
        if (/\b(void|double|int|boolean|[A-Z]\w*)\s+$/.test(before) && !/\b(new|return)\s+$/.test(before) && !/\.\s*$/.test(before)) continue;
        const cls = nearestClass(frameAt(s, at));
        if (!cls) continue;
        put(key, s.path, chainOf(cls), '');
        break;
      }
    }
  }
  return { anchors, ambiguous: [...ambiguous].sort() };
}

// ------------------------------------------------------------------------------------------------ detection

// A NextFTC drive config runs on Pedro Pathing 3 (DRIVE-TUNING-SPEC §3.1 "with pedro3"), so it ranks ahead of pedro3:
// while nextftc is not built, the page starts in Pedro Pathing 3 with a note.
const PRIORITY: ProfileId[] = ['template', 'nextftc', 'pedro3', 'rr1', 'pedro2', 'rr05', 'kinetic', 'measure'];
const PHASE: Record<ProfileId, 1 | 2 | 3> = { pedro3: 1, rr1: 1, kinetic: 1, measure: 1, pedro2: 2, template: 1, rr05: 1, nextftc: 3 };
const NAMES: Record<ProfileId, string> = {
  pedro3: 'Pedro Pathing 3',
  pedro2: 'Pedro Pathing 2.x',
  rr1: 'Road Runner 1.0',
  rr05: 'Road Runner 0.5.x',
  kinetic: 'the Kinetic follower',
  template: 'the Kinetic starter template',
  nextftc: 'a NextFTC drive config',
  measure: 'Measure only',
};
const FOLLOWERS: ProfileId[] = ['pedro3', 'pedro2', 'rr1', 'rr05'];

/** " (Kinetic FTC Template 1.0.0)" from kinetic.template.json's template block, or "" when it names neither. */
function templateVersionText(text: string): string {
  const t = (parseJson(text.replace(/^\uFEFF/, '')) as { template?: { name?: unknown; version?: unknown } } | null)?.template;
  const name = typeof t?.name === 'string' && t.name.trim() ? t.name.trim() : '';
  const version = typeof t?.version === 'string' && t.version.trim() ? t.version.trim() : '';
  const words = [name, version].filter(Boolean).join(' ');
  return words ? ` (${words})` : '';
}

function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Detects the drive library profile from the project's Gradle files and sources.  Never throws. */
export function detectProfile(input: DetectInput): DetectResult {
  const gradleText = input.gradle.map((g) => g.text).join('\n');
  const libs = {
    rr: GRADLE_LIB_PATTERNS.rr.test(gradleText),
    pedro: GRADLE_LIB_PATTERNS.pedro.test(gradleText),
    panels: GRADLE_LIB_PATTERNS.panels.test(gradleText),
  };
  const deps = parseGradleDeps(input.gradle);
  const dep = (group: string, name: string) => deps.find((d) => d.group === group && d.name === name) ?? null;
  const sources = input.sources.filter((s) => /\.java$/i.test(s.path)).map(indexSource);
  const { anchors, ambiguous } = buildAnchors(sources);
  const ev: Partial<Record<ProfileId, string[]>> = {};
  const add = (p: ProfileId, s: string) => (ev[p] ??= []).push(s);
  const notes: string[] = [];

  // Pedro Pathing 3 (never the ivy command library).
  const pedroRev = dep('com.pedropathing', 'revhub');
  const pedroCore = dep('com.pedropathing', 'core');
  const pedroFtc = dep('com.pedropathing', 'ftc');
  let pedroVersion: string | null = null;
  for (const d of [pedroRev, pedroCore]) {
    if (d && versionParts(d.version)?.major === 3) {
      add('pedro3', `Found ${coord(d)} in ${d.file}.`);
      pedroVersion ??= d.version;
    }
  }
  const foresight = findWord(sources, /(?<![.\w])ForesightConfig\b/);
  if (foresight) add('pedro3', `Found a ForesightConfig in ${foresight.path}.`);
  const unread = [pedroRev, pedroCore].find((d) => d && !versionParts(d.version));
  if (!ev.pedro3 && unread) add('pedro3', `Found ${coord(unread)} in ${unread.file} (version not read).`);
  const ivy = deps.find((d) => d.group === 'com.pedropathing.ivy');
  if (ivy && !ev.pedro3) {
    notes.push(`${coord(ivy)} is Pedro's command library, not Pedro Pathing 3: it does not decide the drive profile.`);
  }
  const tuner = findWord(sources, /@Tuner\b/);
  const pedroBridge = Boolean(dep('com.pedropathing', 'tuning') && tuner);

  // Pedro Pathing 2.x (and 1.x, which is Measure only).
  let pedro2Mode: DetectResult['pedro2Mode'] = null;
  const ftcV = pedroFtc ? versionParts(pedroFtc.version) : null;
  if (pedroFtc && ftcV?.major === 2) {
    add('pedro2', `Found ${coord(pedroFtc)} in ${pedroFtc.file}.`);
    const pb = findWord(sources, /(?<![.\w])PredictiveBrakingCoefficients\b/);
    pedro2Mode = pb ? 'predictiveBraking' : 'pidf';
    if (pb) add('pedro2', `Found PredictiveBrakingCoefficients in ${pb.path} (Predictive Braking).`);
    pedroVersion ??= pedroFtc.version;
  } else {
    // Pedro 1.x shipped as com.pedropathing:pedro (an ftc artifact below 2 is read the same way).
    const pedro1 = [pedroFtc, dep('com.pedropathing', 'pedro')].find((d) => d && versionParts(d.version)?.major === 1);
    if (pedro1) {
      notes.push(`Found ${coord(pedro1)}: Pedro Pathing 1.x is tuned as Measure only.`);
      pedroVersion ??= pedro1.version;
    }
  }

  // Road Runner 1.0: the ftc artifact 0.1.x and a drive class with a nested Params class.
  const rrFtc = dep('com.acmerobotics.roadrunner', 'ftc');
  const rrCore = dep('com.acmerobotics.roadrunner', 'core');
  const rrFtcVersion = rrFtc?.version ?? null;
  const driveClasses: { name: 'MecanumDrive' | 'TankDrive'; path: string }[] = [];
  for (const s of sources) {
    for (const fr of s.frames) {
      if (fr.kind === 'class' && fr.name === 'Params' && fr.parent?.kind === 'class' && (fr.parent.name === 'MecanumDrive' || fr.parent.name === 'TankDrive')) {
        if (!driveClasses.some((d) => d.name === fr.parent!.name)) driveClasses.push({ name: fr.parent.name as 'MecanumDrive' | 'TankDrive', path: s.path });
      }
    }
  }
  const rrV = versionParts(rrFtcVersion);
  if (rrFtc && (!rrV || (rrV.major === 0 && rrV.minor === 1)) && driveClasses.length) {
    add('rr1', `Found ${coord(rrFtc)} in ${rrFtc.file}.`);
    for (const d of driveClasses) add('rr1', `Found ${d.name} with a Params class in ${d.path}.`);
  } else if (rrFtc && !driveClasses.length) {
    notes.push(`Found ${coord(rrFtc)}, but no MecanumDrive or TankDrive class with a Params class.`);
  }

  // Road Runner 0.5.x (legacy).
  const rrCoreV = rrCore ? versionParts(rrCore.version) : null;
  if (rrCore && rrCoreV?.major === 0 && rrCoreV.minor === 5) add('rr05', `Found ${coord(rrCore)} in ${rrCore.file}.`);
  const dc = input.sources.find((s) => /(^|\/)DriveConstants\.java$/.test(s.path));
  if (dc) add('rr05', `Found ${dc.path}.`);

  // NextFTC v2 drive config (with its Pedro module, dev.nextftc.v2:pedro, which brings Pedro Pathing 3 with it).
  const nm = findWord(sources, /(?<![.\w])NextMecanumConfig\b/);
  const nextftc = Boolean(nm && /nextftc/i.test(gradleText));
  if (nextftc && nm) {
    const nextPedro = deps.find((d) => d.group === 'dev.nextftc.v2' && d.name === 'pedro');
    if (nextPedro) add('nextftc', `Found ${coord(nextPedro)} in ${nextPedro.file}.`);
    add('nextftc', `Found a NextMecanumConfig in ${nm.path}.`);
    // Anchor "{nextftc:NextMecanumConfig}" (profiles/nextftc.ts): the class that declares or builds the config.
    const cfg = nextMecanumAnchor(sources);
    if (cfg && !Object.prototype.hasOwnProperty.call(anchors, 'nextftc:NextMecanumConfig')) anchors['nextftc:NextMecanumConfig'] = cfg;
  }

  // Kinetic starter template: its map must read (loadTemplateTargetMap); an unreadable one is named and not used.
  if (input.templateJson != null) {
    const map = loadTemplateTargetMap(input.templateJson.replace(/^\uFEFF/, ''));
    if (map.map) add('template', `Found kinetic.template.json${templateVersionText(input.templateJson)}.`);
    else notes.push(`Found kinetic.template.json, but Kinetic cannot read it: ${map.errors[0] ?? 'it has no target list.'} Drive Tuning does not use the starter template's map.`);
  }

  // Kinetic follower: a project with a controller block, a KineticAutoOpMode subclass, and no other follower.
  const project = parseJson(input.projectJson) as { controller?: unknown; robot?: { drivetrain?: unknown } } | null;
  const autoOpMode = findWord(sources, /\bextends\s+KineticAutoOpMode\b/);
  const otherFollower = FOLLOWERS.some((p) => ev[p]);
  if (project && typeof project.controller === 'object' && project.controller !== null && autoOpMode && !otherFollower) {
    add('kinetic', 'Found kinetic.project.json with a controller block.');
    add('kinetic', `Found a KineticAutoOpMode subclass in ${autoOpMode.path}.`);
  }

  const candidates: ProfileCandidate[] = PRIORITY.filter((p) => ev[p]).map((p) => ({ profile: p, evidence: ev[p]!, phase: PHASE[p] }));
  const detected: ProfileId = candidates[0]?.profile ?? 'measure';
  const usable = candidates.find((c) => TUNABLE_PROFILES.includes(c.profile));
  const profile: ProfileId = usable?.profile ?? 'measure';
  if (detected !== profile && !TUNABLE_PROFILES.includes(detected)) {
    notes.push(`Found ${NAMES[detected]}: its tuning comes in a later version, so Drive Tuning starts in ${NAMES[profile]}.`);
  }
  const followers = FOLLOWERS.filter((p) => ev[p]);
  if (followers.length > 1) {
    notes.push(`Found more than one follower library (${listWords(followers.map((p) => NAMES[p]), 'and')}): pick the one your drive code uses.`);
  }

  // Drive kind and localizer.
  let drive: DriveKind = 'mecanum';
  let localizer: DriveLocalizerKind | null = null;
  let usesImu = false;
  if (profile === 'rr1') {
    usesImu = true; // RR's angular ramp uses the hub IMU for every localizer (§3.2).
    const dcl = findDriveClass(sources);
    drive = dcl ?? (driveClasses.length === 1 && driveClasses[0].name === 'TankDrive' ? 'tank' : 'mecanum');
    const cls = drive === 'tank' ? 'TankDrive' : 'MecanumDrive';
    for (const s of sources) {
      for (const fr of s.frames) {
        if (fr.kind !== 'class' || fr.name !== cls || fr.parent) continue;
        const body = s.clean.slice(fr.open, fr.close);
        const m = /\blocalizer\s*=\s*new\s+([A-Za-z_]\w*)\s*\(/.exec(body);
        if (m && RR_LOCALIZERS[m[1]]) localizer = RR_LOCALIZERS[m[1]];
      }
    }
  } else if (profile === 'pedro3') {
    for (const [type, kind] of Object.entries(PEDRO3_CONFIG_TYPES)) {
      if (kind && anchors[type] && !localizer) {
        localizer = kind;
        usesImu = type === 'TwoWheelConfig' || type === 'ThreeWheelIMUConfig';
      }
    }
  } else if (profile === 'pedro2') {
    // Pedro 2.x drives mecanum (MecanumConstants); the localizer is the one <Localizer>Constants builder the team builds.
    for (const [type, info] of Object.entries(PEDRO2_BUILDER_TYPES)) {
      if (info.localizer && anchors[`pedro2:${type}`] && !localizer) {
        localizer = info.localizer;
        usesImu = Boolean(info.imu);
      }
    }
    if (!localizer && findWord(sources, /(?<![.\w])GoBildaPinpointDriver\b/)) localizer = 'pinpoint';
    else if (!localizer && findWord(sources, /(?<![.\w])SparkFunOTOS\b/)) localizer = 'otos';
  } else {
    const dt = project?.robot?.drivetrain;
    // X-drive only where Kinetic's own follower and project file drive the robot; other libraries drive it as mecanum.
    if (dt === 'tank') drive = 'tank';
    else if (dt === 'xdrive' && (kineticFollower(profile) || profile === 'measure')) drive = 'xdrive';
    if (findWord(sources, /(?<![.\w])GoBildaPinpointDriver\b/)) localizer = 'pinpoint';
    else if (findWord(sources, /(?<![.\w])SparkFunOTOS\b/)) localizer = 'otos';
  }

  return {
    profile,
    detected,
    evidence: ev[profile] ?? [],
    candidates,
    notes,
    libs,
    drive,
    localizer,
    usesImu,
    rrFtcVersion,
    pedroVersion,
    pedro2Mode,
    pedroBridge,
    nextftc,
    anchors,
    ambiguous,
    deps,
  };
}

/**
 * The class holding the team's NextMecanumConfig: the first one that declares a field or local of that type, else the
 * first that builds one with new.  No live path (its getter-then-set values are written to the code only).
 */
function nextMecanumAnchor(sources: readonly SourceIndex[]): TargetAnchor | null {
  for (const re of [/(?<![.\w])NextMecanumConfig\s+[A-Za-z_]\w*\s*[=;]/, /(?<![.\w])new\s+NextMecanumConfig\s*\(/]) {
    for (const s of sources) {
      const m = re.exec(s.clean);
      const cls = m ? nearestClass(frameAt(s, m.index)) : null;
      if (cls) return { file: s.path, classChain: chainOf(cls), runtime: '' };
    }
  }
  return null;
}

/** RR TuningOpModes.DRIVE_CLASS = MecanumDrive.class or TankDrive.class, when set. */
function findDriveClass(sources: readonly SourceIndex[]): DriveKind | null {
  for (const s of sources) {
    const m = /\bDRIVE_CLASS\s*=\s*(MecanumDrive|TankDrive)\.class\b/.exec(s.clean);
    if (m) return m[1] === 'TankDrive' ? 'tank' : 'mecanum';
  }
  return null;
}
