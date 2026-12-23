// template.* : "New robot project from the Kinetic template".
// The template is a zip bundled with the app (process.resourcesPath/template when packaged, app/resources/template in
// development; KINETIC_TEMPLATE_DIR overrides both for tests), with app/shared/templateInfo.json describing it.  The zip
// and templateInfo.json are made by npm run template:pack; until then info() says available: false and
// create() returns ok false with one sentence.  Nothing here throws for a missing template or a bad request.
//
// create(): checks the request, refuses a target folder that is not empty, reads the zip (electron/lib/zip.ts), builds
// the files (electron/lib/templateCreate.ts: placeholders, the drive with its optional chassis preset against Kinetic's
// motor catalog, and the optional package move), writes them atomically, runs
// installLib (the zip has no library, C5: the new project gets this app's own com.kinetic; when it fails, the written
// files are removed again so the same folder name works next time), then, when gitInit is set,
// git init, git add -A, and a first commit when git has a user name and email (init only when it has none; nothing
// when git is not installed).  The New project dialog that calls these is item 9 S15.
import { app } from 'electron';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CommandResult, TemplateCreateRequest, TemplateCreateResult, TemplateInfo } from '../../shared/ipc';
import { buildFromTemplate, checkTemplateRequest, newProjectChoices, type TemplateFiles } from '../lib/templateCreate';
import catalogJson from '../../shared/motorCatalog.json' with { type: 'json' };
import { parseMotorCatalog } from '../../shared/motorCatalog';
import { writeAtomic } from '../lib/atomicWrite';
import { readZip, safeEntryPath } from '../lib/zip';
import { plural } from '../../shared/plural';
import { git } from './git';
import { installLib } from './project';
import { errText, gitCommand, isDir, type Handler } from './util';

/** The zip's file name inside the template resource folder. */
export const TEMPLATE_ZIP = 'kinetic-ftc-template.zip';
/** The description template:pack writes (app/shared/ in the repository; also read next to the zip). */
export const TEMPLATE_INFO_FILE = 'templateInfo.json';

// Messages for the New project dialog (sentence case, American English; the copy lint reads these constants).
export const TEMPLATE_MISSING = 'This copy of Kinetic has no robot template. Update Kinetic to create a project from the template.';
export const TEMPLATE_DAMAGED = 'The robot template in this copy of Kinetic is damaged. Reinstall Kinetic and try again.';
export const BAD_REQUEST = 'The New project request is missing a folder, a team number, or a name.';
export const PARENT_MISSING = 'The folder for the new project was not found. Choose another folder.';
export const TARGET_NOT_EMPTY = 'A folder with that name is already there and is not empty. Choose another name or an empty folder.';
export const TARGET_IS_FILE = 'A file with that name is already there. Choose another name.';
export const WRITE_FAILED = 'Kinetic could not write the new project. Check that the folder is not read-only and try again.';

/** The folder holding the template zip (and a copy of templateInfo.json). */
export function templateDir(): string {
  if (process.env.KINETIC_TEMPLATE_DIR) return process.env.KINETIC_TEMPLATE_DIR;
  return app.isPackaged ? path.join(process.resourcesPath, 'template') : path.join(app.getAppPath(), 'resources', 'template');
}

/** Where templateInfo.json may be: next to the zip, then (development) app/shared/. */
function infoFiles(dir: string): string[] {
  const out = [path.join(dir, TEMPLATE_INFO_FILE)];
  if (!process.env.KINETIC_TEMPLATE_DIR && !app.isPackaged) out.push(path.join(app.getAppPath(), 'shared', TEMPLATE_INFO_FILE));
  return out;
}

type InfoFields = Omit<TemplateInfo, 'available'>;

/** The fields of templateInfo.json that are strings (an empty object when it is missing or not JSON). */
async function readInfoFile(files: string[]): Promise<InfoFields> {
  for (const f of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(await fsp.readFile(f, 'utf8'));
    } catch {
      continue;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const out: InfoFields = {};
    for (const k of ['name', 'version', 'commit', 'kineticVersion', 'sha256'] as const) {
      const v = (raw as Record<string, unknown>)[k];
      if (typeof v === 'string' && v) out[k] = v;
    }
    return out;
  }
  return {};
}

const sha256 = (bytes: Uint8Array) => crypto.createHash('sha256').update(bytes).digest('hex');

/** Kinetic's motor catalog: New project writes a drive motor only when it is here (or sdk, or custom). */
const MOTORS = parseMotorCatalog(catalogJson).motors;

/** The zip's bytes and its description; null bytes when the zip is missing. */
async function loadTemplate(): Promise<{ zip: Buffer | null; info: InfoFields }> {
  const dir = templateDir();
  const info = await readInfoFile(infoFiles(dir));
  let zip: Buffer | null = null;
  try {
    zip = await fsp.readFile(path.join(dir, TEMPLATE_ZIP));
  } catch {
    zip = null;
  }
  return { zip, info };
}

/**
 * template.info: available only when the zip is there and matches templateInfo.json's sha256 (when it has one), with
 * the drive questions New project asks of it (newProject).
 */
export async function templateInfo(): Promise<TemplateInfo> {
  try {
    const { zip, info } = await loadTemplate();
    if (!zip) return { available: false };
    if (info.sha256 && info.sha256.toLowerCase() !== sha256(zip)) return { available: false, ...info };
    let newProject: TemplateInfo['newProject'] | null = null;
    try {
      newProject = newProjectChoices(zipFiles(zip, []), MOTORS);
    } catch {
      newProject = null; // a template whose drive cannot be read still creates projects, without the drive questions
    }
    return newProject ? { available: true, ...info, newProject } : { available: true, ...info };
  } catch {
    return { available: false };
  }
}

/** What create() calls outside this file (tests pass fakes). */
export interface TemplateDeps {
  installLib(dir: string): Promise<CommandResult>;
  git(dir: string, args: string[]): Promise<CommandResult>;
  /** True when git is installed. */
  hasGit(): boolean;
}

const realDeps: TemplateDeps = {
  installLib: (dir) => installLib(dir),
  git: (dir, args) => git(dir, args, 120_000),
  hasGit: () => gitCommand().path !== null,
};

/** The request's fields, or null when it is not a request at all. */
function readRequest(v: unknown): TemplateCreateRequest | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : null);
  const parentDir = s('parentDir');
  const folderName = s('folderName');
  const teamNumber = s('teamNumber');
  const teamName = s('teamName');
  const robotName = s('robotName');
  if (parentDir === null || folderName === null || teamNumber === null || teamName === null || robotName === null) return null;
  const optional = (k: string) => (r[k] === undefined || r[k] === null ? undefined : s(k));
  const javaPackage = optional('javaPackage');
  const chassisPreset = optional('chassisPreset');
  const drivetrain = optional('drivetrain');
  const driveMotor = optional('driveMotor');
  const localizer = optional('localizer');
  if (javaPackage === null || chassisPreset === null || drivetrain === null || driveMotor === null || localizer === null) return null;
  const out: TemplateCreateRequest = { parentDir, folderName, teamNumber, teamName, robotName, javaPackage, gitInit: r.gitInit === true };
  if (chassisPreset !== undefined) out.chassisPreset = chassisPreset;
  if (drivetrain !== undefined) out.drivetrain = drivetrain;
  if (driveMotor !== undefined) out.driveMotor = driveMotor;
  if (localizer !== undefined) out.localizer = localizer;
  return out;
}

/** The zip's files by safe relative path (an entry whose path leaves the project folder is skipped, with a note). */
function zipFiles(zip: Buffer, log: string[]): TemplateFiles {
  const input: TemplateFiles = {};
  for (const e of readZip(zip)) {
    if (e.dir) continue;
    // A backslash would be a folder separator on Windows, past safeEntryPath's '..' check.
    const rel = e.name.includes('\\') ? null : safeEntryPath(e.name);
    if (rel) input[rel] = e.read();
    else log.push(`Note: skipped ${e.name} in the template (its path leaves the project folder).`);
  }
  return input;
}

/** The first line of a command's error output, for the log. */
function firstLine(r: CommandResult): string {
  return (r.stderr || r.stdout).split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? `exit code ${r.code}`;
}

/** git init, add, and the first commit; returns the TemplateCreateResult git value. */
async function startGit(dir: string, version: string, deps: TemplateDeps, log: string[]): Promise<TemplateCreateResult['git']> {
  if (!deps.hasGit()) {
    log.push('Git is not installed, so the project has no git repository. Install Git and run git init in the project folder.');
    return 'missing';
  }
  const init = await deps.git(dir, ['init']);
  if (!init.ok) {
    log.push(`git init did not work (${firstLine(init)}), so the project has no git repository.`);
    return 'missing';
  }
  log.push('Started a git repository.');
  const name = (await deps.git(dir, ['config', 'user.name'])).stdout.trim();
  const email = (await deps.git(dir, ['config', 'user.email'])).stdout.trim();
  if (!name || !email) {
    log.push(
      'Git does not know your name and email yet, so Kinetic made no first commit. Run git config --global user.name "Your Name" and git config --global user.email "you@example.com", then commit.',
    );
    return 'initOnly';
  }
  const add = await deps.git(dir, ['add', '-A']);
  const message = `Start from the Kinetic FTC template${version ? ` ${version}` : ''}`;
  const commit = add.ok ? await deps.git(dir, ['commit', '-q', '-m', message]) : add;
  if (!commit.ok) {
    log.push(`The first commit did not work (${firstLine(commit)}); the files are ready to commit.`);
    return 'initOnly';
  }
  log.push(`Made the first commit: "${message}".`);
  return 'committed';
}

/** template.create (never throws: every failure is ok false with one sentence in error). */
export async function createFromTemplate(reqArg: unknown, deps: TemplateDeps = realDeps): Promise<TemplateCreateResult> {
  const log: string[] = [];
  try {
    return await create(reqArg, deps, log);
  } catch (e) {
    log.push(errText(e));
    return { ok: false, projectDir: '', git: 'off', log, error: errText(e) };
  }
}

async function create(reqArg: unknown, deps: TemplateDeps, log: string[]): Promise<TemplateCreateResult> {
  const req = readRequest(reqArg);
  const parentOk = req !== null && path.isAbsolute(req.parentDir) && !req.parentDir.includes('\0');
  const projectDir = parentOk ? path.join(path.normalize(req.parentDir), req.folderName) : '';
  const done = (error: string | null, gitState: TemplateCreateResult['git'] = 'off'): TemplateCreateResult =>
    error ? { ok: false, projectDir, git: gitState, log, error } : { ok: true, projectDir, git: gitState, log };
  if (!req || !parentOk) return done(BAD_REQUEST);
  const problems = checkTemplateRequest(req);
  if (problems.length) {
    log.push(...problems);
    return done(problems.join(' '));
  }
  if (!isDir(req.parentDir)) return done(PARENT_MISSING);

  // The target folder: new, or an empty folder.
  let existed = false;
  try {
    const st = await fsp.stat(projectDir);
    if (!st.isDirectory()) return done(TARGET_IS_FILE);
    if ((await fsp.readdir(projectDir)).length) return done(TARGET_NOT_EMPTY);
    existed = true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return done(errText(e));
  }

  // The template.
  const { zip, info } = await loadTemplate();
  if (!zip) return done(TEMPLATE_MISSING);
  if (info.sha256 && info.sha256.toLowerCase() !== sha256(zip)) return done(TEMPLATE_DAMAGED);
  let input: TemplateFiles;
  try {
    input = zipFiles(zip, log);
  } catch {
    return done(TEMPLATE_DAMAGED);
  }
  const built = buildFromTemplate(input, req, MOTORS);
  log.push(...built.log);
  if (!built.ok) return done(built.problems.join(' '));

  // Write the files, then the library.
  const written = Object.keys(built.files).length;
  try {
    for (const [rel, bytes] of Object.entries(built.files)) {
      const file = path.join(projectDir, ...rel.split('/'));
      await writeAtomic(file, bytes);
      if (process.platform !== 'win32' && path.posix.basename(rel) === 'gradlew') await fsp.chmod(file, 0o755);
    }
  } catch (e) {
    log.push(`Writing stopped: ${errText(e)}`);
    await removeWritten(projectDir, existed);
    return done(WRITE_FAILED);
  }
  log.push(`Wrote ${plural(written, 'file')} to ${projectDir}.`);
  let lib: CommandResult;
  try {
    lib = await deps.installLib(projectDir);
  } catch (e) {
    lib = { ok: false, code: -1, stdout: '', stderr: errText(e) };
  }
  for (const l of lib.stdout.split(/\r?\n/)) if (l.trim()) log.push(l.trim());
  if (!lib.ok) {
    // Without the library the project cannot build: take it away again, so the same folder name works on the next try.
    const why = firstLine(lib);
    log.push(why);
    await removeWritten(projectDir, existed);
    log.push('Removed the new project files, so you can try again.');
    return done(why);
  }

  const version = info.version ?? built.version ?? '';
  const gitState = req.gitInit ? await startGit(projectDir, version, deps, log) : 'off';
  return done(null, gitState);
}

/** Takes the half-written project away again: the folder when create() made it, its contents when it was empty before. */
async function removeWritten(projectDir: string, existed: boolean): Promise<void> {
  try {
    if (!existed) await fsp.rm(projectDir, { recursive: true, force: true });
    else for (const name of await fsp.readdir(projectDir)) await fsp.rm(path.join(projectDir, name), { recursive: true, force: true });
  } catch {
    /* the error message already tells the student what happened */
  }
}

export const templateHandlers = {
  'template.info': () => templateInfo(),
  'template.create': (req) => createFromTemplate(req),
} satisfies Record<string, Handler>;
