// usbLink.* : the robot over a USB cable.  adb forwards each robot port Kinetic uses (the Kinetic server 5810/5812, the
// Robot Controller console 8080, the Limelight forwarders 5800/5801, and the other robot web apps) to a free port on
// 127.0.0.1, so the app reaches the robot while the laptop's Wi-Fi stays on another network.
//
// Host-side adb commands only: `devices -l`, `forward tcp:0 tcp:<port>`, `forward --list`, and `forward --remove
// tcp:<local>` for Kinetic's own forwards.  Nothing is installed, restarted, or written on the robot.  Kinetic's forwards
// are kept in <userData>/usb-forwards.json, so a Kinetic that crashed removes its old ones the next time; on quit they
// are removed (will-quit).  Pure bookkeeping in electron/lib/usbForwards.ts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import type { NetAdapter, UsbLinkInfo, UsbLinkStatus } from '../../shared/ipc';
import { pickUsbDevice, usbPickErrorText } from '../../shared/ipc';
import { adbHelpText } from '../lib/toolPaths';
import {
  ipv4Adapters,
  ownForwardsToRemove,
  parseForwardList,
  parseForwardPort,
  parseUsbDevices,
  planForwards,
  readSavedForwards,
  type Forward,
} from '../lib/usbForwards';
import { detectTools } from './tools';
import { errText, run, spawnEnv, type Handler } from './util';

/** At most this many robot ports per open() call. */
const MAX_PORTS = 16;

/** Kinetic's forwards (this run, plus any a crashed run left, until they are removed). */
let ours: Forward[] = [];
let loadedSaved = false;
let quitHooked = false;
/** One adb sequence at a time, so two connects never create the same forward twice. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

const savedFile = () => path.join(app.getPath('userData'), 'usb-forwards.json');

function save() {
  try {
    fs.writeFileSync(savedFile(), JSON.stringify(ours));
  } catch {
    /* best effort: only the crash cleanup needs it */
  }
}

function loadSaved() {
  if (loadedSaved) return;
  loadedSaved = true;
  try {
    const saved = readSavedForwards(JSON.parse(fs.readFileSync(savedFile(), 'utf8')));
    for (const f of saved) if (!ours.some((o) => o.serial === f.serial && o.local === f.local && o.remote === f.remote)) ours.push(f);
  } catch {
    /* no file yet */
  }
}

function adbOrThrow(): string {
  const p = detectTools().adb;
  if (!p) throw new Error(`Connecting over USB needs adb, and Kinetic did not find it. ${adbHelpText(process.platform)}`);
  return p;
}

async function listForwards(adb: string): Promise<Forward[]> {
  const r = await run(adb, ['forward', '--list'], { timeoutMs: 10_000 });
  if (!r.ok) throw new Error((r.stderr || r.stdout).trim() || 'adb forward --list failed');
  return parseForwardList(r.stdout);
}

async function removeForward(adb: string, f: Forward): Promise<void> {
  await run(adb, ['-s', f.serial, 'forward', '--remove', `tcp:${f.local}`], { timeoutMs: 10_000 });
}

/** A free port on 127.0.0.1 (for an adb that does not print the port tcp:0 picked). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const a = srv.address();
      const p = typeof a === 'object' && a ? a.port : 0;
      srv.close(() => (p ? resolve(p) : reject(new Error('No free port on this laptop'))));
    });
  });
}

async function createForward(adb: string, serialNo: string, remote: number, before: Forward[]): Promise<Forward> {
  const r = await run(adb, ['-s', serialNo, 'forward', 'tcp:0', `tcp:${remote}`], { timeoutMs: 10_000 });
  if (!r.ok) throw new Error((r.stderr || r.stdout).trim() || `adb forward for port ${remote} failed`);
  let local = parseForwardPort(r.stdout);
  if (local == null) {
    // An older adb picks a port without printing it: find the new forward in the list.
    const after = await listForwards(adb);
    local = after.find((f) => f.serial === serialNo && f.remote === remote && !before.some((b) => b.local === f.local))?.local ?? null;
  }
  if (local == null) {
    const p = await freePort();
    const r2 = await run(adb, ['-s', serialNo, 'forward', `tcp:${p}`, `tcp:${remote}`], { timeoutMs: 10_000 });
    if (!r2.ok) throw new Error((r2.stderr || r2.stdout).trim() || `adb forward for port ${remote} failed`);
    local = p;
  }
  return { serial: serialNo, local, remote };
}

function hookQuit() {
  if (quitHooked) return;
  quitHooked = true;
  // Synchronous: the app is about to end, and a promise would not finish.  Only Kinetic's own forwards.
  app.on('will-quit', () => {
    if (!ours.length) return;
    const adb = detectTools().adb;
    if (adb) {
      for (const f of ours) {
        try {
          spawnSync(adb, ['-s', f.serial, 'forward', '--remove', `tcp:${f.local}`], { timeout: 3000, windowsHide: true, env: spawnEnv() });
        } catch {
          /* the device may be gone: adb dropped the forward with it */
        }
      }
    }
    ours = [];
    save();
  });
}

async function listUsbDevices(adb: string) {
  const r = await run(adb, ['devices', '-l'], { timeoutMs: 15_000 });
  if (!r.ok) throw new Error((r.stderr || r.stdout).trim() || 'adb devices failed');
  return parseUsbDevices(r.stdout);
}

async function status(): Promise<UsbLinkStatus> {
  const adbHelp = adbHelpText(process.platform);
  const adb = detectTools().adb;
  if (!adb) return { adb: null, adbHelp, devices: [] };
  try {
    return { adb, adbHelp, devices: await listUsbDevices(adb) };
  } catch (e) {
    return { adb, adbHelp, devices: [], error: errText(e) };
  }
}

function robotPorts(v: unknown): number[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_PORTS) throw new Error(`robotPorts must be a list of 1 to ${MAX_PORTS} ports`);
  return v.map((p) => {
    if (!Number.isInteger(p) || (p as number) < 1 || (p as number) > 65535) throw new Error(`Invalid robot port: ${String(p)}`);
    return p as number;
  });
}

function open(serialArg: unknown, portsArg: unknown, hubOnlyArg: unknown): Promise<UsbLinkInfo> {
  const wanted = serialArg === undefined || serialArg === null || serialArg === '' ? null : String(serialArg);
  if (wanted != null && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(wanted)) throw new Error(`Invalid serial: ${wanted}`);
  const ports = robotPorts(portsArg);
  const hubOnly = hubOnlyArg === true;
  return serial(async () => {
    const adb = adbOrThrow();
    loadSaved();
    const devices = await listUsbDevices(adb);
    const pick = pickUsbDevice(devices, wanted, hubOnly);
    if (!pick.device) throw new Error(usbPickErrorText(pick.error, wanted));
    const dev = pick.device;
    const listed = await listForwards(adb);
    const plan = planForwards(ours, listed, dev.serial, ports);
    for (const f of plan.remove) await removeForward(adb, f);
    // Forgotten: the removed ones, and every one adb no longer lists (the cable came out, or adb restarted).
    ours = ours.filter((f) => !plan.remove.includes(f) && listed.some((l) => l.serial === f.serial && l.local === f.local && l.remote === f.remote));
    hookQuit();
    try {
      for (const remote of plan.create) {
        ours.push(await createForward(adb, dev.serial, remote, listed));
        save();
      }
    } finally {
      save();
    }
    const mine = ours.filter((f) => f.serial === dev.serial);
    const map: Record<number, number> = {};
    for (const f of mine) map[f.remote] = f.local;
    return { serial: dev.serial, model: dev.model, ports: map };
  });
}

function close(): Promise<void> {
  return serial(async () => {
    loadSaved();
    if (!ours.length) return;
    const adb = detectTools().adb;
    if (!adb) return;
    const listed = await listForwards(adb).catch(() => [] as Forward[]);
    for (const f of ownForwardsToRemove(ours, listed)) await removeForward(adb, f);
    ours = [];
    save();
  });
}

async function adapters(): Promise<NetAdapter[]> {
  return ipv4Adapters(os.networkInterfaces());
}

export const usbLinkHandlers = {
  'usbLink.status': status,
  'usbLink.open': open,
  'usbLink.close': close,
  'usbLink.adapters': adapters,
} satisfies Record<string, Handler>;
