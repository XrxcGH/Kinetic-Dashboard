// build.* : run the project's own Gradle wrapper (same as Android Studio) with a chosen JDK.
import path from 'node:path';
import type { BuildOptions, ProcHandle } from '../../shared/ipc';
import { checkInternet } from './appHandlers';
import { emitOutput, startProc } from './proc';
import { detectTools, readJdk } from './tools';
import { absPath, exists, isDir, isWin } from './util';

export const DEFAULT_TASK = ':TeamCode:assembleDebug';
export const APK_REL = path.join('TeamCode', 'build', 'outputs', 'apk', 'debug', 'TeamCode-debug.apk');

/** Gradle task names and flags only: no spaces or shell characters (they go through cmd.exe on Windows). */
const SAFE_ARG = /^[A-Za-z0-9_:.\-=/@+,]+$/;
export function checkGradleArg(a: unknown): string {
  if (typeof a !== 'string' || !SAFE_ARG.test(a)) throw new Error(`Invalid Gradle argument: ${String(a)}`);
  return a;
}

export function apkPath(dirArg: unknown): string | null {
  const p = path.join(absPath(dirArg, 'dir'), APK_REL);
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
  if (!jdk || !isDir(jdk)) throw new Error('No JDK found. Install JDK 17 (for example Eclipse Temurin 17) and press Refresh tools.');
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
  env[pathKey] = path.join(jdk, 'bin') + path.delimiter + (env[pathKey] ?? '');
  // A fresh clone or downloaded robot code has no local.properties: tell Gradle where the SDK is without writing files.
  if (!exists(path.join(dir, 'local.properties')) && !env.ANDROID_HOME && tools.androidSdk) env.ANDROID_HOME = tools.androidSdk;

  const banner = [
    `> ${path.basename(wrapper)} ${args.join(' ')}`,
    `  in ${dir}`,
    `  JAVA_HOME=${jdk}${jdkInfo ? ` (Java ${jdkInfo.version})` : ''}`,
    autoOffline ? '  No internet: building offline (uses the Gradle cache).' : '',
  ]
    .filter(Boolean)
    .join('\n');

  const onExit = (code: number, id: string) => {
    if (code === 0) {
      const apk = path.join(dir, APK_REL);
      if (exists(apk)) emitOutput(id, 'info', `APK: ${apk}`);
    }
  };
  if (isWin) {
    // .bat files need cmd.exe; every argument was checked against SAFE_ARG above.  An explicit .\ because cmd.exe
    // may be told not to search the current folder (NoDefaultCurrentDirectoryInExePath).
    const cmd = process.env.ComSpec || 'cmd.exe';
    return startProc(cmd, ['/d', '/c', '.\\gradlew.bat', ...args], { cwd: dir, env, banner, label: 'gradle', onExit });
  }
  return startProc(wrapper, args, { cwd: dir, env, banner, label: 'gradle', onExit });
}
