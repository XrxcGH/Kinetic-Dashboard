// The expected device names check (DIAGNOSTICS-SPEC §4.8): which names the robot code asks hardwareMap for, where
// that list comes from (the user's own list, a Hardware group of text tunables, or the names found in the project's
// code), and which of them the robot configuration has.  The Hardware page's Expected names card and the Test Day
// `device-names` check both use it, so they always agree.  Pure: the only runtime imports are lib/text.ts and
// lib/paths.ts (with their .ts suffix, so node tests can load this file); the code scan takes its file access as an
// argument.  The tunables list comes from robot/discover.ts's expectedDeviceNames(groups), which the caller passes in.
import { closestName } from '../lib/text.ts';
import { joinPath } from '../lib/paths.ts';

/** Where the user's own list is kept (localStorage, through lib/storage.ts's usePersistentState). */
export const EXPECTED_NAMES_KEY = 'kinetic.hw.expected';

// Device names in the robot code: string literals (or String constants) passed to hardwareMap, in Java or Kotlin.
//   hardwareMap.get(DcMotor.class, "frontLeft")   hardwareMap.get("frontLeft")   hardwareMap.dcMotor.get("arm")
//   hardwareMap.tryGet(Servo.class, "claw")       hardwareMap.get(DcMotorEx::class.java, "lift")
//   hardwareMap.get(DcMotor.class, Names.FRONT_LEFT)  with  static final String FRONT_LEFT = "frontLeft"
const HW_CALL =
  /hardwareMap\s*(?:!!)?\.\s*(?:(?:get|tryGet)\s*\(\s*(?:[\w.:<>?]+(?:\.class|::class(?:\.java)?)\s*,\s*)?|\w+\s*\.\s*get\s*\(\s*)("(?:[^"\\\n]|\\.)+"|[A-Za-z_][\w.]*)\s*\)/g;
const STRING_CONST = /(?:\bString\s+|\b(?:const\s+)?val\s+)([A-Za-z_]\w*)\s*(?::\s*String\s*)?=\s*"((?:[^"\\\n]|\\.)*)"/g;
/** Generated and build folders, and the Kinetic library itself, are never scanned. */
export const SKIP_SOURCE = /[\\/](build|\.gradle|\.git|generated)[\\/]|[\\/]com[\\/]kinetic[\\/]/;

/** The file access the code scan needs (lib/ipc.ts's native.fs has this shape). */
export interface SourceFiles {
  exists(path: string): Promise<boolean>;
  findFiles(dir: string, pattern: string): Promise<string[]>;
  readText(path: string): Promise<string>;
}

/**
 * The device names a set of Java or Kotlin source texts passes to hardwareMap, sorted.  A String constant counts only
 * when it has one value everywhere (two classes with the same field name are ambiguous).
 */
export function deviceNamesInSources(texts: readonly string[]): string[] {
  const literals = new Set<string>();
  const idents = new Set<string>();
  const consts = new Map<string, Set<string>>();
  for (const raw of texts) {
    if (!raw) continue;
    // Drop comments (block, then line comments that do not start inside a string or a URL).
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:"])\/\/[^\n]*/g, '$1');
    for (const m of text.matchAll(STRING_CONST)) {
      const set = consts.get(m[1]) ?? new Set<string>();
      set.add(m[2]);
      consts.set(m[1], set);
    }
    if (!text.includes('hardwareMap')) continue;
    for (const m of text.matchAll(HW_CALL)) {
      const arg = m[1];
      if (arg.startsWith('"')) literals.add(arg.slice(1, -1).replace(/\\(.)/g, '$1'));
      else idents.add(arg.split('.').pop()!);
    }
  }
  for (const id of idents) {
    const vals = consts.get(id);
    if (vals && vals.size === 1) literals.add([...vals][0]);
  }
  return [...literals].filter((n) => n.trim() && n.length <= 64).sort((a, b) => a.localeCompare(b));
}

/** Scans TeamCode (or the whole project) for the device names its code passes to hardwareMap. */
export async function scanCodeDeviceNames(projectDir: string, fs: SourceFiles): Promise<{ names: string[]; files: number }> {
  const teamCode = joinPath(projectDir, 'TeamCode');
  const root = (await fs.exists(teamCode).catch(() => false)) ? teamCode : projectDir;
  const found = [...(await fs.findFiles(root, '*.java').catch(() => [])), ...(await fs.findFiles(root, '*.kt').catch(() => []))];
  const files = found.filter((f) => !SKIP_SOURCE.test(f)).slice(0, 800);
  const texts: string[] = [];
  for (let i = 0; i < files.length; i += 24) {
    const batch = files.slice(i, i + 24);
    texts.push(...(await Promise.all(batch.map((f) => fs.readText(f).catch(() => '')))));
  }
  return { names: deviceNamesInSources(texts), files: texts.filter(Boolean).length };
}

export type ExpectedNamesSource = 'custom' | 'tunables' | 'code' | null;

export interface ExpectedNames {
  /** The names to check, from the first source that has any. */
  expected: string[];
  /** The automatic list (tunables, else code), used when there is no custom list. */
  auto: string[];
  /** Where the automatic list came from (null when neither has a name). */
  autoSource: 'tunables' | 'code' | null;
  /** Where `expected` came from. */
  source: ExpectedNamesSource;
}

/**
 * Precedence: the user's own list (even an empty one), then a Hardware group of text tunables, then the names the code
 * passes to hardwareMap.  `fromCode` is null while scanning or without a project folder.
 */
export function pickExpectedNames(custom: readonly string[] | null | undefined, fromTunables: readonly string[], fromCode: readonly string[] | null | undefined): ExpectedNames {
  const autoSource: 'tunables' | 'code' | null = fromTunables.length ? 'tunables' : fromCode?.length ? 'code' : null;
  const auto = fromTunables.length ? [...fromTunables] : [...(fromCode ?? [])];
  if (custom) return { expected: [...custom], auto, autoSource, source: 'custom' };
  return { expected: auto, auto, autoSource, source: autoSource };
}

/** One expected name: whether the configuration has it and, when not, the closest configured name. */
export interface NameResult {
  name: string;
  present: boolean;
  close: { name: string; distance: number; hint: string } | null;
}

export interface NameCheck {
  results: NameResult[];
  /** The expected names the configuration does not have, in list order. */
  missing: string[];
  /** Configured names that are not in the list. */
  extra: string[];
}

/** Checks the expected names against the configured device names (exact match: a capital or a space counts). */
export function checkExpectedNames(expected: readonly string[], configured: readonly string[]): NameCheck {
  const names = [...configured];
  const results = expected.map((n): NameResult => {
    const present = names.includes(n);
    return { name: n, present, close: present ? null : closestName(n, names) };
  });
  const expectedSet = new Set(expected);
  return {
    results,
    missing: results.filter((r) => !r.present).map((r) => r.name),
    extra: names.filter((n) => !expectedSet.has(n)),
  };
}
