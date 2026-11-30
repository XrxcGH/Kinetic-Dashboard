// adb.* : list devices, connect over Wi-Fi, install the APK, restart the Robot Controller app.
import path from 'node:path';
import type { AdbDevice, CommandResult, ProcHandle } from '../../shared/ipc';
import { parseDevices } from '../lib/parse';
import { startProc } from './proc';
import { detectTools } from './tools';
import { absPath, exists, notOption, run, str } from './util';

/** applicationId of every FTC SDK project (build.common.gradle) and its launcher activity (FtcRobotController manifest). */
export const RC_PACKAGE = 'com.qualcomm.ftcrobotcontroller';
export const RC_ACTIVITY = 'org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper';

function adb(): string {
  const p = detectTools().adb;
  if (!p) throw new Error('adb was not found. Install the Android SDK platform-tools (Android Studio installs them).');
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

type Handler = (...args: unknown[]) => unknown;
export const adbHandlers = {
  'adb.devices': devices,
  'adb.connect': connect,
  'adb.disconnect': disconnect,
  'adb.install': install,
  'adb.restartRobotApp': restartRobotApp,
  'adb.pull': pull,
  'adb.shell': shellCmd,
} satisfies Record<string, Handler>;

export const adbDir = () => {
  const p = detectTools().adb;
  return p ? path.dirname(p) : null;
};
