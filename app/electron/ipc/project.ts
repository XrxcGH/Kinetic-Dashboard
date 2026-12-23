// project.info / project.installKinetic.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CommandResult, ProjectInfo } from '../../shared/ipc';
import { LIB_GRADLE, TEAMCODE_JAVA_PATH } from '../../shared/names';
import { plural } from '../../shared/plural';
import { replaceFile } from '../lib/atomicWrite';
import { leftoversText, libLeftovers } from '../lib/libLeftovers';
import { decodeSource, encodeSource } from '../lib/sourceText';
import { appInfo } from './settings';
import { gitInfo } from './git';
import { absPath, errText, exists, isDir, LIB, PRODUCT, readTextSafe } from './util';

export const TEAMCODE_JAVA = path.join(...TEAMCODE_JAVA_PATH.split('/'));
/** Folder of the robot library inside TeamCode's Java sources (com/<lib>). */
export const libJavaDir = (projectDir: string) => path.join(projectDir, TEAMCODE_JAVA, 'com', LIB);
const APPLY_LINE = `apply from: '${LIB_GRADLE}'`;
const APPLY_LINE_KTS = `apply(from = "${LIB_GRADLE}")`;
/** TeamCode's build file (Gradle reads build.gradle first when both exist), or null. */
const buildFile = (dir: string) => ['build.gradle', 'build.gradle.kts'].find((f) => exists(path.join(dir, 'TeamCode', f))) ?? null;

export function isFtcProject(dir: string): boolean {
  const gradlew = exists(path.join(dir, 'gradlew')) || exists(path.join(dir, 'gradlew.bat'));
  const teamCode = isDir(path.join(dir, 'TeamCode'));
  const settings = readTextSafe(path.join(dir, 'settings.gradle')) ?? readTextSafe(path.join(dir, 'settings.gradle.kts')) ?? '';
  return gradlew && teamCode && (isDir(path.join(dir, 'FtcRobotController')) || /TeamCode/.test(settings));
}

export function appliesLibGradle(dir: string): boolean {
  const bg = readTextSafe(path.join(dir, 'TeamCode', buildFile(dir) ?? 'build.gradle')) ?? '';
  return bg.split(/\r?\n/).some((l) => !/^\s*\/\//.test(l) && l.includes(LIB_GRADLE));
}

export async function projectInfo(dirArg: unknown): Promise<ProjectInfo> {
  const dir = absPath(dirArg, 'dir');
  if (!isDir(dir)) throw new Error(`Folder not found: ${dir}`);
  return {
    dir,
    isFtcProject: isFtcProject(dir),
    hasKinetic: isDir(libJavaDir(dir)),
    hasKineticGradle: appliesLibGradle(dir),
    git: exists(path.join(dir, '.git')) ? await gitInfo(dir) : null,
  };
}

async function copyTree(from: string, to: string, log: string[]) {
  await fsp.mkdir(to, { recursive: true });
  for (const e of await fsp.readdir(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) await copyTree(a, b, log);
    else if (e.isFile()) {
      await fsp.copyFile(a, b);
      log.push(b);
    }
  }
}

/** The build file with the line that applies kinetic.gradle, ready to save; null when it has the line.  Throws before anything is copied. */
async function gradleEdit(dir: string): Promise<{ file: string; name: string; line: string; data: Uint8Array } | null> {
  if (appliesLibGradle(dir)) return null;
  const name = buildFile(dir);
  if (!name) throw new Error(`${path.join(dir, 'TeamCode')} has no build.gradle or build.gradle.kts, so nothing was copied. Choose your FTC project folder.`);
  const file = await fsp.realpath(path.join(dir, 'TeamCode', name)); // a save would replace a link, not its file
  await fsp.access(file, fsp.constants.W_OK).catch(() => {
    throw new Error(`TeamCode/${name} is read-only, so nothing was copied. Allow changes to the file, then install again.`);
  });
  const bytes = await fsp.readFile(file);
  const text = decodeSource(bytes);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const sep = text.endsWith('\n') ? '' : eol;
  const line = name.endsWith('.kts') ? APPLY_LINE_KTS : APPLY_LINE;
  return { file, name, line, data: encodeSource(`${text}${sep}${eol}// ${PRODUCT}: embeds build info + a source snapshot in the APK${eol}${line}${eol}`, bytes, file) };
}

export async function installLib(dirArg: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const lines: string[] = [];
  try {
    if (!isDir(path.join(dir, 'TeamCode'))) throw new Error(`${dir} has no TeamCode folder: choose your FTC project folder.`);
    const lib = appInfo().robotLibDir;
    const src = path.join(lib, 'src', 'com', LIB);
    const gradleSrc = path.join(lib, LIB_GRADLE);
    if (!isDir(src)) throw new Error(`The ${PRODUCT} robot library was not found at ${src}.`);
    const hook = exists(gradleSrc);
    const edit = hook ? await gradleEdit(dir) : null;
    const copied: string[] = [];
    await copyTree(src, libJavaDir(dir), copied);
    lines.push(`Copied ${plural(copied.length, 'file')} to ${libJavaDir(dir)}`);
    const leftovers = await libLeftovers(src, libJavaDir(dir));
    if (leftovers.length) lines.push(leftoversText(leftovers));
    if (hook) {
      await fsp.copyFile(gradleSrc, path.join(dir, 'TeamCode', LIB_GRADLE));
      lines.push(`Copied ${LIB_GRADLE} to TeamCode/`);
      if (edit) {
        await replaceFile(edit.file, edit.data);
        lines.push(`Added "${edit.line}" to TeamCode/${edit.name}`);
      } else lines.push(`TeamCode/${buildFile(dir)} already applies ${LIB_GRADLE}`);
    } else lines.push(`Note: ${gradleSrc} does not exist yet, so the build info / source snapshot step was skipped.`);
    return { ok: true, code: 0, stdout: lines.join('\n'), stderr: '' };
  } catch (e) {
    return { ok: false, code: -1, stdout: lines.join('\n'), stderr: errText(e) };
  }
}
