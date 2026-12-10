// New robot project from the Kinetic template (item 9 S14, TPL-10; TEMPLATE-SPEC revision 2, C2, C5, and C14).
// Pure: it works on an in-memory file map {path: bytes} ('/'-separated paths from the project root), with no fs and no
// electron import, so node tests load it directly.  electron/ipc/template.ts reads the bundled zip into a map, calls
// buildFromTemplate, and writes the result.
//
// What it does:
//   1. Checks the request (checkTemplateRequest): team number 1 to 5 digits, team and robot names without path
//      characters, the folder name one safe path segment, and the Java package grammar.  One plain sentence per problem.
//   2. Reads TeamCode/src/main/assets/kinetic/kinetic.template.json (format "kinetic.template/1") and applies its
//      "placeholders" exactly as listed: [{file, token, meaning}], each token replaced only in its own file (never a
//      global search for "XXXX").  meaning names the value: teamNumber, teamName, or robotName ("team number" and other
//      spellings that differ only in case, spaces, dashes, or underscores also match).  A token written with its double
//      quotes ("Robot") keeps them: the value goes between the quotes, so the token matches only the string literal.
//      Every whole occurrence in the file is replaced; one inside a longer word or number stays (the template's
//      RobotConstants.java has "00000" as the team number and 100000 as a tunable's max).  A placeholder whose file is not in the template, whose token is not in
//      the file, or whose meaning is unknown is reported as a note, and the rest still apply.
//   3. Moves the Java packages when javaPackage is given (C14): files under TeamCode/src/<set>/java/<template package>/
//      (and kotlin/) move to the new package's folders, `package` and `import` lines are rewritten in every .java and .kt
//      file under TeamCode/, and every placeholder `file`, target `file`, and target `runtime.path` in
//      kinetic.template.json follows.  The Android namespace stays org.firstinspires.ftc.teamcode, so imports of its R
//      and BuildConfig classes are kept as they are.
//
// The zip has no library (C5): template.ts runs installLib afterwards, so the project's com.kinetic equals the app's.
import type { TemplateCreateRequest } from '../../shared/ipc.ts';
import { plural } from '../../shared/plural.ts';

/** File contents by '/'-separated path from the project root. */
export type TemplateFiles = Record<string, Uint8Array>;

/** The request fields buildFromTemplate reads (parentDir and gitInit are template.ts's). */
export type TemplateValues = Pick<TemplateCreateRequest, 'folderName' | 'teamNumber' | 'teamName' | 'robotName' | 'javaPackage'>;

/** Where kinetic.template.json sits in the project (TA/ in TEMPLATE-SPEC). */
export const TEMPLATE_MANIFEST_PATH = 'TeamCode/src/main/assets/kinetic/kinetic.template.json';
export const TEMPLATE_FORMAT = 'kinetic.template/1';
/** The template's Java package, and TeamCode's Android namespace (which never moves, C14). */
export const TEMPLATE_PACKAGE = 'org.firstinspires.ftc.teamcode';
/** Classes Android generates in the namespace: their imports stay when the Java packages move. */
const NAMESPACE_CLASSES = ['R', 'BuildConfig'];

export const TEAM_NAME_MAX = 60;
export const FOLDER_NAME_MAX = 100;
export const PACKAGE_MAX = 200;

/** The values a placeholder can stand for. */
export type PlaceholderMeaning = 'teamNumber' | 'teamName' | 'robotName';

export interface TemplatePlaceholder {
  file: string;
  token: string;
  meaning: string;
}

// Messages (the New project dialog shows them; sentence case, American English; the copy lint reads these constants).
export const TEAM_NUMBER_PROBLEM = 'Enter your team number: 1 to 5 digits.';
export const FOLDER_EMPTY = 'Enter a name for the new project folder.';
export const FOLDER_BAD =
  'Use a folder name without slashes, colons, quotation marks, or the characters * ? < > |, and without a space at the start or a period or space at the end.';
export const FOLDER_RESERVED = 'Windows reserves that folder name. Choose another name.';
export const FOLDER_LONG = `Use a folder name of at most ${FOLDER_NAME_MAX} characters.`;
export const PACKAGE_BAD =
  'Enter a Java package as lowercase words separated by periods, each starting with a letter, such as org.example.robot.';
export const PACKAGE_KEYWORD = 'A Java package cannot use a Java keyword as one of its words.';
export const PACKAGE_RESERVED = 'That Java package belongs to Java, Android, the FTC SDK, or the Kinetic library. Choose your own.';
export const PACKAGE_LONG = `Use a Java package of at most ${PACKAGE_MAX} characters.`;
export const MANIFEST_MISSING = 'The template has no kinetic.template.json, so Kinetic cannot set it up. Reinstall Kinetic and try again.';
export const MANIFEST_BAD = "The template's kinetic.template.json cannot be read. Reinstall Kinetic and try again.";

/** "Enter your team name." and the other per-name messages. */
function nameProblems(value: unknown, what: 'team name' | 'robot name'): string[] {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return [`Enter your ${what}.`];
  const out: string[] = [];
  if (v.length > TEAM_NAME_MAX) out.push(`Use a ${what} of at most ${TEAM_NAME_MAX} characters.`);
  if (/[/\\:*?"<>|`$]/.test(v) || /[\u0000-\u001f\u007f]/.test(v)) {
    out.push(`Use a ${what} without slashes, colons, quotation marks, or the characters * ? < > | \` $.`);
  }
  return out;
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function folderProblems(value: unknown): string[] {
  const v = typeof value === 'string' ? value : '';
  if (!v.trim()) return [FOLDER_EMPTY];
  if (v.length > FOLDER_NAME_MAX) return [FOLDER_LONG];
  if (/[/\\:*?"<>|]/.test(v) || /[\u0000-\u001f\u007f]/.test(v) || v === '.' || v === '..' || /[. ]$/.test(v) || /^ /.test(v)) {
    return [FOLDER_BAD];
  }
  if (WINDOWS_RESERVED.test(v)) return [FOLDER_RESERVED];
  return [];
}

/** Java's reserved words and literals: none may be a package segment. */
const JAVA_KEYWORDS = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do double else enum extends final ' +
    'finally float for goto if implements import instanceof int interface long native new package private protected ' +
    'public return short static strictfp super switch synchronized this throw throws transient try void volatile while ' +
    'true false null _'
  ).split(' '),
);
/** Packages a team's code must not move into. */
const RESERVED_PACKAGES = ['java', 'javax', 'android', 'androidx', 'kotlin', 'dalvik', 'com.qualcomm', 'org.firstinspires.ftc.robotcore', 'org.firstinspires.ftc.robotcontroller', 'com.kinetic'];

/** Problems with a Java package name (empty when it is fine). */
export function javaPackageProblems(value: string): string[] {
  const v = value.trim();
  if (v.length > PACKAGE_MAX) return [PACKAGE_LONG];
  const segments = v.split('.');
  if (!segments.every((s) => /^[a-z][a-z0-9_]*$/.test(s))) return [PACKAGE_BAD];
  if (segments.some((s) => JAVA_KEYWORDS.has(s))) return [PACKAGE_KEYWORD];
  if (RESERVED_PACKAGES.some((r) => v === r || v.startsWith(`${r}.`))) return [PACKAGE_RESERVED];
  return [];
}

/** Every problem with the request, one plain sentence each (empty when it can go ahead). */
export function checkTemplateRequest(req: Partial<TemplateValues>): string[] {
  const out: string[] = [];
  out.push(...folderProblems(req.folderName));
  const num = typeof req.teamNumber === 'string' ? req.teamNumber.trim() : '';
  if (!/^[0-9]{1,5}$/.test(num)) out.push(TEAM_NUMBER_PROBLEM);
  out.push(...nameProblems(req.teamName, 'team name'));
  out.push(...nameProblems(req.robotName, 'robot name'));
  if (req.javaPackage !== undefined && req.javaPackage !== null && typeof req.javaPackage !== 'string') out.push(PACKAGE_BAD);
  else if (req.javaPackage && req.javaPackage.trim()) out.push(...javaPackageProblems(req.javaPackage));
  return out;
}

/** "team number", "Team-Number", and "teamNumber" all read as teamNumber; null for anything else. */
export function placeholderMeaning(meaning: unknown): PlaceholderMeaning | null {
  if (typeof meaning !== 'string') return null;
  const key = meaning.toLowerCase().replace(/[\s_-]+/g, '');
  if (key === 'teamnumber') return 'teamNumber';
  if (key === 'teamname') return 'teamName';
  if (key === 'robotname') return 'robotName';
  return null;
}

// ---------------------------------------------------------------- text helpers

const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

function decode(bytes: Uint8Array): string | null {
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The whole occurrences of a placeholder token: a token that starts (or ends) with a letter or digit does not match
 * right after (or before) another letter or digit, so the token 00000 never changes 100000 and XXXX never changes XXXXX.
 */
function tokenPattern(token: string): RegExp {
  const before = /^[\p{L}\p{N}]/u.test(token) ? '(?<![\\p{L}\\p{N}])' : '';
  const after = /[\p{L}\p{N}]$/u.test(token) ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`${before}${escapeRe(token)}${after}`, 'gu');
}

// ---------------------------------------------------------------- zip layout

/**
 * The zip's project root: '' when kinetic.template.json is at TeamCode/..., or the one folder in front of it (a zip made
 * with a --prefix).  Returns the files under that root with the prefix taken off; files outside it are left out.
 */
export function projectRoot(files: TemplateFiles): { files: TemplateFiles; prefix: string } | null {
  const manifest = files[TEMPLATE_MANIFEST_PATH]
    ? TEMPLATE_MANIFEST_PATH
    : Object.keys(files).find((p) => p.endsWith(`/${TEMPLATE_MANIFEST_PATH}`));
  if (manifest === undefined) return null;
  const prefix = manifest.slice(0, manifest.length - TEMPLATE_MANIFEST_PATH.length);
  if (!prefix) return { files, prefix };
  const out: TemplateFiles = {};
  for (const [p, bytes] of Object.entries(files)) if (p.startsWith(prefix)) out[p.slice(prefix.length)] = bytes;
  return { files: out, prefix };
}

// ---------------------------------------------------------------- package move (C14)

/** TeamCode's source roots that hold packages: src/<set>/java/ and src/<set>/kotlin/. */
const SOURCE_ROOT = /^(TeamCode\/src\/[^/]+\/(?:java|kotlin)\/)(.*)$/;

/** The path of a file after the move (unchanged when it is not in the template package). */
export function movedPath(p: string, from: string, to: string): string {
  const m = SOURCE_ROOT.exec(p);
  if (!m) return p;
  const fromDir = `${from.replace(/\./g, '/')}/`;
  if (!m[2].startsWith(fromDir)) return p;
  return `${m[1]}${to.replace(/\./g, '/')}/${m[2].slice(fromDir.length)}`;
}

/** A qualified name after the move: the package itself or anything in it (R and BuildConfig stay in the namespace). */
export function movedName(name: string, from: string, to: string): string {
  if (name === from) return to;
  if (!name.startsWith(`${from}.`)) return name;
  const rest = name.slice(from.length + 1);
  const first = rest.split('.')[0];
  if (NAMESPACE_CLASSES.includes(first)) return name;
  return `${to}.${rest}`;
}

/** Rewrites the package and import lines of one Java or Kotlin file; returns the text and how many lines changed. */
export function rewritePackageLines(text: string, from: string, to: string): { text: string; changed: number } {
  let changed = 0;
  const q = escapeRe(from);
  const pkg = new RegExp(`^(\\s*package\\s+)(${q}(?:\\.[\\w.]*)?)(?=\\s*;|\\s*$)`, 'gm');
  const imp = new RegExp(`^(\\s*import\\s+(?:static\\s+)?)(${q}\\.[\\w.*]+)(?=\\s*;|\\s+as\\s|\\s*$)`, 'gm');
  const swap = (_m: string, head: string, name: string) => {
    const next = movedName(name, from, to);
    if (next !== name) changed++;
    return head + next;
  };
  const out = text.replace(pkg, swap).replace(imp, swap);
  return { text: out, changed };
}

/** True when a file still names the old package outside its package and import lines (a qualified name in code). */
function namesOldPackage(text: string, from: string): boolean {
  const lines = text.split('\n').filter((l) => !/^\s*(package|import)\s/.test(l));
  const re = new RegExp(`(?<![\\w.])${escapeRe(from)}\\.(?!(?:${NAMESPACE_CLASSES.join('|')})\\b)\\w`);
  return lines.some((l) => re.test(l));
}

// ---------------------------------------------------------------- build

export interface TemplateBuildResult {
  ok: boolean;
  /** The new project's files (ok only). */
  files: TemplateFiles;
  /** What was done, one line each. */
  log: string[];
  /** Notes about the template itself (a placeholder file or token missing, an unknown meaning, a qualified name left). */
  notes: string[];
  /** One plain sentence each when ok is false. */
  problems: string[];
  /** template.version from kinetic.template.json, when it has one. */
  version?: string;
}

interface Manifest {
  format?: unknown;
  template?: { name?: unknown; version?: unknown };
  placeholders?: unknown;
  targets?: unknown;
  [k: string]: unknown;
}

/** kinetic.template.json's object (a leading byte order mark is ignored); null when it is not a JSON object. */
function parseManifest(text: string | null): Manifest | null {
  if (text === null) return null;
  try {
    const v = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Manifest) : null;
  } catch {
    return null;
  }
}

/**
 * Builds the new project's files from the template's: checks the request, applies the placeholders, and moves the
 * Java packages when javaPackage is set.  Never throws for bad input: problems come back in the result.
 */
export function buildFromTemplate(input: TemplateFiles, req: TemplateValues): TemplateBuildResult {
  const log: string[] = [];
  const notes: string[] = [];
  const fail = (problems: string[]): TemplateBuildResult => ({ ok: false, files: {}, log, notes, problems });

  const problems = checkTemplateRequest(req);
  if (problems.length) return fail(problems);

  const root = projectRoot(input);
  if (!root) return fail([MANIFEST_MISSING]);
  const files: TemplateFiles = { ...root.files };
  const manifest = parseManifest(decode(files[TEMPLATE_MANIFEST_PATH]));
  if (!manifest || manifest.format !== TEMPLATE_FORMAT) return fail([MANIFEST_BAD]);
  const tv = manifest.template && typeof manifest.template === 'object' ? manifest.template.version : undefined;
  const version = typeof tv === 'string' ? tv : undefined;
  log.push(`Read the template${version ? ` ${version}` : ''}: ${plural(Object.keys(files).length, 'file')}.`);

  // Placeholders (C2): exact per-file tokens.
  const values: Record<PlaceholderMeaning, string> = {
    teamNumber: req.teamNumber.trim(),
    teamName: req.teamName.trim(),
    robotName: req.robotName.trim(),
  };
  const list = Array.isArray(manifest.placeholders) ? (manifest.placeholders as unknown[]) : [];
  for (const raw of list) {
    const ph = (raw && typeof raw === 'object' ? raw : {}) as Partial<TemplatePlaceholder>;
    if (typeof ph.file !== 'string' || typeof ph.token !== 'string' || !ph.token) {
      notes.push('A placeholder in kinetic.template.json has no file or token, so it was skipped.');
      continue;
    }
    const meaning = placeholderMeaning(ph.meaning);
    if (!meaning) {
      notes.push(`The placeholder ${ph.token} in ${ph.file} stands for "${String(ph.meaning)}", which Kinetic does not know, so it was left as it is.`);
      continue;
    }
    const bytes = files[ph.file];
    if (!bytes) {
      notes.push(`The placeholder ${ph.token} names ${ph.file}, which is not in the template, so it was skipped.`);
      continue;
    }
    const text = decode(bytes);
    const pattern = tokenPattern(ph.token);
    const n = text === null ? 0 : (text.match(pattern) ?? []).length;
    if (text === null || !n) {
      notes.push(`The placeholder ${ph.token} is not in ${ph.file}, so it was skipped.`);
      continue;
    }
    const quoted = ph.token.length >= 2 && ph.token.startsWith('"') && ph.token.endsWith('"');
    const value = quoted ? `"${values[meaning]}"` : values[meaning];
    files[ph.file] = encoder.encode(text.replace(pattern, () => value));
    log.push(`Set the ${meaning === 'teamNumber' ? 'team number' : meaning === 'teamName' ? 'team name' : 'robot name'} in ${ph.file} (${plural(n, 'place')}).`);
  }

  // Package move (C14).
  const to = req.javaPackage?.trim();
  if (to && to !== TEMPLATE_PACKAGE) {
    const from = TEMPLATE_PACKAGE;
    const moved: TemplateFiles = {};
    let movedCount = 0;
    let rewritten = 0;
    for (const [p, bytes] of Object.entries(files)) {
      const next = movedPath(p, from, to);
      if (next !== p) movedCount++;
      let out = bytes;
      if (p.startsWith('TeamCode/') && /\.(java|kt)$/.test(p)) {
        const text = decode(bytes);
        if (text !== null) {
          const r = rewritePackageLines(text, from, to);
          if (r.changed) {
            rewritten++;
            out = encoder.encode(r.text);
          }
          if (namesOldPackage(r.text, from)) {
            notes.push(`${next} still names ${from} outside its package and import lines; change it to ${to} by hand.`);
          }
        }
      }
      moved[next] = out;
    }
    // kinetic.template.json (as the placeholders left it): every placeholder file, target file, and target runtime.path.
    const current = decode(files[TEMPLATE_MANIFEST_PATH]) ?? '';
    const moving = parseManifest(current) ?? manifest;
    const fixFile = (f: unknown) => (typeof f === 'string' ? movedPath(f, from, to) : f);
    if (Array.isArray(moving.placeholders)) {
      for (const ph of moving.placeholders as Record<string, unknown>[]) if (ph && typeof ph === 'object') ph.file = fixFile(ph.file);
    }
    if (Array.isArray(moving.targets)) {
      for (const t of moving.targets as Record<string, unknown>[]) {
        if (!t || typeof t !== 'object') continue;
        t.file = fixFile(t.file);
        const rt = t.runtime as Record<string, unknown> | undefined;
        if (rt && typeof rt === 'object' && typeof rt.path === 'string') rt.path = movedName(rt.path, from, to);
      }
    }
    const eol = current.includes('\r\n') ? '\r\n' : '\n';
    moved[TEMPLATE_MANIFEST_PATH] = encoder.encode(`${JSON.stringify(moving, null, 2).replace(/\n/g, eol)}${eol}`);
    Object.keys(files).forEach((k) => delete files[k]);
    Object.assign(files, moved);
    log.push(`Moved ${plural(movedCount, 'file')} to the package ${to} and rewrote the package and import lines in ${plural(rewritten, 'file')}.`);
    log.push(`Updated the file and runtime paths in kinetic.template.json; the Android namespace stays ${TEMPLATE_PACKAGE}.`);
  }

  for (const n of notes) log.push(`Note: ${n}`);
  return { ok: true, files, log, notes, problems: [], version };
}
