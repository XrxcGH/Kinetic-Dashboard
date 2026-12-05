// build.* : run the project's own Gradle wrapper (same as Android Studio) with a chosen JDK.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BuildOptions, ProcHandle } from '../../shared/ipc';
import { APK_REL, DEFAULT_TASK } from '../../shared/names';
import { gradleGitDir, gradleLaunch, NO_GIT_SCRIPT } from '../lib/toolPaths';
import { checkInternet } from './settings';
import { emitOutput, startProc } from './proc';
import { detectTools, readJdk } from './tools';
import { absPath, exists, gitCommand, isDir, isWin, readTextSafe } from './util';

const APK_PATH = path.join(...APK_REL.split('/'));

/** Gradle task names and flags only: no spaces or shell characters (they go through cmd.exe on Windows). */
const SAFE_ARG = /^[A-Za-z0-9_:.\-=/@+,]+$/;
export function checkGradleArg(a: unknown): string {
  if (typeof a !== 'string' || !SAFE_ARG.test(a)) throw new Error(`Invalid Gradle argument: ${String(a)}`);
  return a;
}

export function apkPath(dirArg: unknown): string | null {
  const p = path.join(absPath(dirArg, 'dir'), APK_PATH);
  return exists(p) ? p : null;
}

export async function startBuild(optsArg: unknown): Promise<ProcHandle> {
  if (!optsArg || typeof optsArg !== 'object') throw new Error('build options missing');
  const opts = optsArg as BuildOptions;
  const dir = absPath(opts.dir, 'dir');
  const wrapper = path.join(dir, isWin ? 'gradlew.bat' : 'gradlew');
  if (!exists(wrapper)) throw new Error(`No Gradle wrapper (${path.basename(wrapper)}) in ${dir}. Choose the project folder that contains gradlew.`);
  const task = checkGradleArg(opts.task || DEFAULT_TASK);
  const extra = (opts.extraArgs ?? []).map(checkGradleArg);

  const tools = detectTools();
  const jdk = opts.jdk ? absPath(opts.jdk, 'jdk') : tools.recommendedJdk;
  if (!jdk || !isDir(jdk)) {
    throw new Error(
      process.platform === 'darwin'
        ? 'No JDK found. Install JDK 17 (the Eclipse Temurin 17 .pkg from adoptium.net, or brew install --cask temurin@17) and press Refresh tools.'
        : 'No JDK found. Install JDK 17 (for example Eclipse Temurin 17) and press Refresh tools.',
    );
  }
  const jdkInfo = readJdk(jdk, 'chosen');

  let offline = !!opts.offline;
  let autoOffline = false;
  if (!offline && !(await checkInternet())) {
    offline = true;
    autoOffline = true;
  }
  const args = [task, '--console=plain', ...(offline ? ['--offline'] : []), ...extra];

  const env: NodeJS.ProcessEnv = { ...process.env, JAVA_HOME: jdk };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = path.join(jdk, 'bin') + path.delimiter + macGradleGitDir() + (env[pathKey] ?? '');
  // A fresh clone or downloaded robot code has no local.properties: tell Gradle where the SDK is without writing files.
  if (!exists(path.join(dir, 'local.properties')) && !env.ANDROID_HOME && tools.androidSdk) env.ANDROID_HOME = tools.androidSdk;

  // Windows: cmd.exe runs gradlew.bat.  macOS and Linux: ./gradlew, through /bin/sh when it lost its executable bit, or
  // the wrapper jar through Java when it has Windows line endings (lib/toolPaths.ts gradleLaunch).
  const wrapperText = isWin ? '' : (readTextSafe(wrapper) ?? '');
  const launch = gradleLaunch({
    platform: process.platform,
    dir,
    jdk,
    comspec: process.env.ComSpec,
    wrapperRunnable: !isWin && isRunnable(wrapper),
    wrapperHasCrlf: wrapperText.split('\n', 1)[0].endsWith('\r'),
    wrapperJarExists: exists(path.join(dir, 'gradle', 'wrapper', 'gradle-wrapper.jar')),
  });

  const banner = [
    `> ${launch.shown} ${args.join(' ')}`,
    `  in ${dir}`,
    `  JAVA_HOME=${jdk}${jdkInfo ? ` (Java ${jdkInfo.version})` : ''}`,
    launch.note ?? '',
    autoOffline ? '  No internet: building offline (uses the Gradle cache).' : '',
  ]
    .filter(Boolean)
    .join('\n');

  const onExit = (code: number, id: string) => {
    if (code === 0) {
      const apk = path.join(dir, APK_PATH);
      if (exists(apk)) emitOutput(id, 'info', `APK: ${apk}`);
    }
  };
  // Every argument was checked against SAFE_ARG above (cmd.exe parses them on Windows).
  return startProc(launch.cmd, [...launch.args, ...args], { cwd: dir, env, banner, label: 'gradle', onExit });
}

/**
 * macOS: the folder (with a trailing ':') that keeps Gradle off Apple's /usr/bin/git stub, which would open the Command
 * Line Tools installer on every build (kinetic.gradle runs git for the build info).  With no usable git it holds a
 * `git` script that exits 1, so the build just has no commit info.  Empty string elsewhere or when nothing is needed.
 */
function macGradleGitDir(): string {
  if (process.platform !== 'darwin') return '';
  const noGitDir = path.join(app.getPath('userData'), 'no-git-bin');
  const dir = gradleGitDir(process.platform, gitCommand().path, noGitDir);
  if (!dir) return '';
  if (dir === noGitDir) {
    try {
      const script = path.join(noGitDir, 'git');
      if (readTextSafe(script) !== NO_GIT_SCRIPT) {
        fs.mkdirSync(noGitDir, { recursive: true });
        fs.writeFileSync(script, NO_GIT_SCRIPT, { mode: 0o755 });
      }
      fs.chmodSync(script, 0o755);
    } catch {
      return '';
    }
  }
  return dir + path.delimiter;
}

/** A file this user may execute (macOS and Linux). */
function isRunnable(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}
