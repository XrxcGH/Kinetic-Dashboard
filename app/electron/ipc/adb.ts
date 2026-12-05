// adb.* : list devices, connect over Wi-Fi, install the APK, restart the Robot Controller app, and the read-only USB
// log pull (listFiles, pullLog: DIAGNOSTICS-SPEC §4.6, plan 6b T17 and P8).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { AdbDevice, AdbFile, CommandResult, ProcHandle } from '../../shared/ipc';
import { isDeviceLogDir, isDevicePullPath, usbDeviceFolder, usbLocalName } from '../../shared/ipc';
import { parseDevices, parseLsLong } from '../lib/parse';
import { startProc } from './proc';
import { detectTools } from './tools';
import { absPath, exists, isMac, notOption, run, str, type Handler } from './util';

/** applicationId of every FTC SDK project (build.common.gradle) and its launcher activity (FtcRobotController manifest). */
export const RC_PACKAGE = 'com.qualcomm.ftcrobotcontroller';
export const RC_ACTIVITY = 'org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper';

function adb(): string {
  const p = detectTools().adb;
  if (!p) {
    throw new Error(
      isMac
        ? 'adb was not found. Install Android Studio and open it once (it installs the Android SDK platform-tools), or run brew install --cask android-platform-tools.'
        : 'adb was not found. Install the Android SDK platform-tools (Android Studio installs them).',
    );
  }
  return p;
}
function serialArgs(serial: unknown): string[] {
  if (serial === undefined || serial === null || serial === '') return [];
  return ['-s', notOption(serial, 'serial')];
}

async function devices(): Promise<AdbDevice[]> {
  const r = await run(adb(), ['devices', '-l'], { timeoutMs: 15_000 });
  if (!r.ok) throw new Error(r.stderr.trim() || 'adb devices failed');
  return parseDevices(r.stdout);
}

function hostPort(hostArg: unknown): string {
  const h = notOption(hostArg, 'host');
  if (!/^[A-Za-z0-9.\-_[\]:]+$/.test(h)) throw new Error(`Invalid address: ${h}`);
  return /:\d+$/.test(h) ? h : `${h}:5555`;
}

async function connect(hostArg: unknown): Promise<CommandResult> {
  const target = hostPort(hostArg);
  const r = await run(adb(), ['connect', target], { timeoutMs: 20_000 });
  const text = (r.stdout + r.stderr).trim();
  // adb connect exits 0 even when it fails; read the message.
  const ok = /connected to|already connected/i.test(text) && !/failed|cannot|unable/i.test(text);
  return { ...r, ok, code: ok ? 0 : r.code || 1 };
}

async function disconnect(hostArg: unknown): Promise<CommandResult> {
  const args = hostArg ? ['disconnect', hostPort(hostArg)] : ['disconnect'];
  return run(adb(), args, { timeoutMs: 15_000 });
}

function install(apkArg: unknown, serial: unknown): ProcHandle {
  const apk = absPath(apkArg, 'apk');
  if (!apk.toLowerCase().endsWith('.apk')) throw new Error(`Not an APK file: ${apk}`);
  if (!exists(apk)) throw new Error(`APK not found: ${apk}. Build first.`);
  const args = [...serialArgs(serial), 'install', '-r', apk];
  return startProc(adb(), args, { banner: `> adb ${args.join(' ')}`, label: 'adb install' });
}

async function restartRobotApp(serial: unknown): Promise<CommandResult> {
  const s = serialArgs(serial);
  const stop = await run(adb(), [...s, 'shell', 'am', 'force-stop', RC_PACKAGE], { timeoutMs: 20_000 });
  if (!stop.ok) return stop;
  const start = await run(adb(), [...s, 'shell', 'am', 'start', '-n', `${RC_PACKAGE}/${RC_ACTIVITY}`], { timeoutMs: 20_000 });
  if (start.ok && /Error/i.test(start.stdout + start.stderr)) {
    // Fall back to the launcher intent (another activity name in a modified project).
    return run(adb(), [...s, 'shell', 'monkey', '-p', RC_PACKAGE, '-c', 'android.intent.category.LAUNCHER', '1'], { timeoutMs: 20_000 });
  }
  return start;
}

async function pull(remote: unknown, local: unknown, serial: unknown): Promise<CommandResult> {
  const r = notOption(remote, 'remote path');
  const l = absPath(local, 'local path');
  return run(adb(), [...serialArgs(serial), 'pull', r, l], { timeoutMs: 120_000 });
}

async function shellCmd(cmd: unknown, serial: unknown): Promise<CommandResult> {
  const c = str(cmd, 'cmd');
  return run(adb(), [...serialArgs(serial), 'shell', c], { timeoutMs: 60_000 });
}

/**
 * adb's own failures (no device, unauthorized, offline, more than one device), as opposed to a folder `ls` cannot read.
 * adb prefixes them with its own file name, so on Windows they start with "adb.exe:".
 */
const ADB_ERROR = /(^|\n)\s*(error|adb(?:\.exe)?):/i;

/** At most this many folders per listFiles call (the panel asks for three). */
const MAX_LIST_DIRS = 8;

async function listFiles(dirsArg: unknown, serial: unknown): Promise<AdbFile[]> {
  if (!Array.isArray(dirsArg) || dirsArg.length === 0 || dirsArg.length > MAX_LIST_DIRS) {
    throw new Error(`dirs must be a list of 1 to ${MAX_LIST_DIRS} device folders`);
  }
  const dirs = dirsArg.map((d) => {
    if (!isDeviceLogDir(d)) throw new Error(`Kinetic lists only folders under /sdcard/: ${String(d)}`);
    // A trailing slash lists the folder's contents even when it is a symlink (/sdcard itself is one).
    return d.endsWith('/') ? d : `${d}/`;
  });
  const s = serialArgs(serial);
  const out: AdbFile[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    // One string for the device shell; isDeviceLogDir allows no quote, so single quotes keep spaces in one argument.
    const r = await run(adb(), [...s, 'shell', `ls -l '${dir}'`], { timeoutMs: 20_000 });
    if (!r.ok && ADB_ERROR.test(r.stderr)) throw new Error(r.stderr.trim());
    if (r.code === -1 && !r.stdout) throw new Error(r.stderr.trim() || 'adb did not answer');
    // A missing or unreadable folder prints its error and lists nothing; the readable entries still count.
    for (const f of parseLsLong(r.stdout, { dir })) {
      if (seen.has(f.path)) continue;
      seen.add(f.path);
      out.push(f);
    }
  }
  return out;
}

async function pullLog(remoteArg: unknown, serial: unknown, destArg: unknown): Promise<string> {
  if (!isDevicePullPath(remoteArg)) throw new Error(`Kinetic pulls only files under /sdcard/: ${String(remoteArg)}`);
  const s = serialArgs(serial);
  const dest =
    destArg === undefined || destArg === null || destArg === ''
      ? path.join(app.getPath('userData'), 'robot-logs', usbDeviceFolder(s[1]), usbLocalName(remoteArg))
      : absPath(destArg, 'destination file');
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  // Pull next to the destination, then rename, so a pull that fails halfway never leaves a cut file under the real name.
  const part = `${dest}.kinetic-part`;
  const r = await run(adb(), [...s, 'pull', remoteArg, part], { timeoutMs: 180_000 });
  if (!r.ok) {
    await fsp.rm(part, { force: true }).catch(() => undefined);
    throw new Error((r.stderr || r.stdout).trim() || 'adb pull failed');
  }
  await fsp.rename(part, dest);
  return dest;
}

export const adbHandlers = {
  'adb.devices': devices,
  'adb.connect': connect,
  'adb.disconnect': disconnect,
  'adb.install': install,
  'adb.restartRobotApp': restartRobotApp,
  'adb.pull': pull,
  'adb.shell': shellCmd,
  'adb.listFiles': listFiles,
  'adb.pullLog': pullLog,
} satisfies Record<string, Handler>;
