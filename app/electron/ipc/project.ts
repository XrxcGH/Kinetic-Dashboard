// project.info / project.installKinetic.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CommandResult, ProjectInfo } from '../../shared/ipc';
import { LIB_GRADLE, TEAMCODE_JAVA_PATH } from '../../shared/names';
import { plural } from '../../shared/plural';
import { leftoversText, libLeftovers } from '../lib/libLeftovers';
import { appInfo } from './settings';
import { gitInfo } from './git';
import { absPath, errText, exists, isDir, LIB, PRODUCT, readTextSafe } from './util';

export const TEAMCODE_JAVA = path.join(...TEAMCODE_JAVA_PATH.split('/'));
/** Folder of the robot library inside TeamCode's Java sources (com/<lib>). */
export const libJavaDir = (projectDir: string) => path.join(projectDir, TEAMCODE_JAVA, 'com', LIB);
const APPLY_LINE = `apply from: '${LIB_GRADLE}'`;

export function isFtcProject(dir: string): boolean {
  const gradlew = exists(path.join(dir, 'gradlew')) || exists(path.join(dir, 'gradlew.bat'));
  const teamCode = isDir(path.join(dir, 'TeamCode'));
  const settings = readTextSafe(path.join(dir, 'settings.gradle')) ?? readTextSafe(path.join(dir, 'settings.gradle.kts')) ?? '';
  return gradlew && teamCode && (isDir(path.join(dir, 'FtcRobotController')) || /TeamCode/.test(settings));
}

export function appliesLibGradle(dir: string): boolean {
  const bg = readTextSafe(path.join(dir, 'TeamCode', 'build.gradle')) ?? '';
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

export async function installLib(dirArg: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const lines: string[] = [];
  try {
    if (!isDir(path.join(dir, 'TeamCode'))) throw new Error(`${dir} has no TeamCode folder: choose your FTC project folder.`);
    const lib = appInfo().robotLibDir;
    const src = path.join(lib, 'src', 'com', LIB);
    const gradleSrc = path.join(lib, LIB_GRADLE);
    if (!isDir(src)) throw new Error(`The ${PRODUCT} robot library was not found at ${src}.`);
    const copied: string[] = [];
    await copyTree(src, libJavaDir(dir), copied);
    lines.push(`Copied ${plural(copied.length, 'file')} to ${libJavaDir(dir)}`);
    const leftovers = await libLeftovers(src, libJavaDir(dir));
    if (leftovers.length) lines.push(leftoversText(leftovers));
    if (exists(gradleSrc)) {
      await fsp.copyFile(gradleSrc, path.join(dir, 'TeamCode', LIB_GRADLE));
      lines.push(`Copied ${LIB_GRADLE} to TeamCode/`);
      const buildGradle = path.join(dir, 'TeamCode', 'build.gradle');
      if (!appliesLibGradle(dir)) {
        const text = fs.readFileSync(buildGradle, 'utf8');
        const eol = text.includes('\r\n') ? '\r\n' : '\n';
        const sep = text.endsWith('\n') ? '' : eol;
        fs.writeFileSync(buildGradle, `${text}${sep}${eol}// ${PRODUCT}: embeds build info + a source snapshot in the APK${eol}${APPLY_LINE}${eol}`, 'utf8');
        lines.push(`Added "${APPLY_LINE}" to TeamCode/build.gradle`);
      } else lines.push(`TeamCode/build.gradle already applies ${LIB_GRADLE}`);
    } else lines.push(`Note: ${gradleSrc} does not exist yet, so the build info / source snapshot step was skipped.`);
    return { ok: true, code: 0, stdout: lines.join('\n'), stderr: '' };
  } catch (e) {
    return { ok: false, code: -1, stdout: lines.join('\n'), stderr: errText(e) };
  }
}
