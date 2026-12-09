// The USB robot link's bookkeeping (usbLink.*, electron/ipc/usbLink.ts): reading `adb devices -l` and
// `adb forward --list`, the port adb picked for `adb forward tcp:0`, which forwards to keep, create, and remove (only
// Kinetic's own), and the laptop's IPv4 adapters from os.networkInterfaces().  Pure, with no electron import, so
// tests/usbLink.test.mjs loads it directly.
import type { NetAdapter, UsbRobotDevice } from '../../shared/ipc.ts';
import { isControlHub } from '../../shared/ipc.ts';

/** One adb forward: the device, the laptop port (tcp:local on 127.0.0.1), and the device port (tcp:remote). */
export interface Forward {
  serial: string;
  local: number;
  remote: number;
}

/** adb's model word as people read it: "Control_Hub_v1_0" -> "Control Hub v1.0", "REV_Control_Hub" -> "REV Control Hub". */
export function adbModelName(raw: string): string {
  return raw.replace(/_v(\d+)_(\d+)$/i, ' v$1.$2').replace(/_/g, ' ');
}

/** The USB devices of `adb devices -l` (Wi-Fi devices, "host:port" or mDNS serials, are left out). */
export function parseUsbDevices(text: string): UsbRobotDevice[] {
  const out: UsbRobotDevice[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue;
    const m = /^(\S+)\s+(\S+)(.*)$/.exec(line);
    if (!m) continue;
    const [, serial, state, rest] = m;
    if (/:\d+$/.test(serial) || serial.includes('._adb-tls-connect.')) continue;
    const rawModel = /\bmodel:(\S+)/.exec(rest)?.[1];
    const model = rawModel ? adbModelName(rawModel) : undefined;
    const product = /\bproduct:(\S+)/.exec(rest)?.[1];
    out.push({ serial, state, model, transport: 'usb', controlHub: isControlHub({ model, product }) });
  }
  return out;
}

const port = (s: string): number | null => {
  const m = /^tcp:(\d{1,5})$/.exec(s);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
};

/** `adb forward --list`: "<serial> tcp:<local> tcp:<remote>" per line; other kinds (localabstract, jdwp) are left out. */
export function parseForwardList(text: string): Forward[] {
  const out: Forward[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const parts = raw.trim().split(/\s+/);
    if (parts.length !== 3) continue;
    const local = port(parts[1]);
    const remote = port(parts[2]);
    if (local != null && remote != null) out.push({ serial: parts[0], local, remote });
  }
  return out;
}

/** The laptop port `adb forward tcp:0 tcp:<port>` printed (newer adb), or null (older adb prints nothing). */
export function parseForwardPort(stdout: string): number | null {
  const m = /^\s*(\d{1,5})\s*$/.exec(stdout);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
}

const same = (a: Forward, b: Forward) => a.serial === b.serial && a.local === b.local && a.remote === b.remote;

/**
 * What open() does for `serial` and `ports`: keep Kinetic's forwards of that device that adb still lists (one per
 * device port), create the ports that have none, and remove Kinetic's forwards to any other device that adb still
 * lists.  Forwards adb no longer lists (the cable came out) are forgotten; other programs' forwards are never touched.
 */
export function planForwards(
  ours: readonly Forward[],
  listed: readonly Forward[],
  serial: string,
  ports: readonly number[],
): { keep: Forward[]; create: number[]; remove: Forward[] } {
  const alive = ours.filter((f) => listed.some((l) => same(f, l)));
  const keep: Forward[] = [];
  for (const f of alive) if (f.serial === serial && !keep.some((k) => k.remote === f.remote)) keep.push(f);
  const want = [...new Set(ports.filter((p) => Number.isInteger(p) && p > 0 && p < 65536))];
  const create = want.filter((p) => !keep.some((k) => k.remote === p));
  const remove = alive.filter((f) => f.serial !== serial || !keep.includes(f));
  return { keep, create, remove };
}

/** Kinetic's forwards that adb still lists: the ones close() removes (the others are gone already). */
export function ownForwardsToRemove(ours: readonly Forward[], listed: readonly Forward[]): Forward[] {
  return ours.filter((f) => listed.some((l) => same(f, l)));
}

/** A saved forward list (the file Kinetic keeps for a crash), or [] when it is not one. */
export function readSavedForwards(raw: unknown): Forward[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (f): f is Forward =>
      !!f &&
      typeof f === 'object' &&
      typeof (f as Forward).serial === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test((f as Forward).serial) &&
      Number.isInteger((f as Forward).local) &&
      Number.isInteger((f as Forward).remote),
  );
}

/** os.networkInterfaces() as one list of IPv4 addresses, each with its adapter's name (IPv6 addresses are left out). */
export function ipv4Adapters(ifaces: Record<string, readonly { address: string; netmask: string; family: string | number; internal: boolean }[] | undefined>): NetAdapter[] {
  const out: NetAdapter[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list ?? []) {
      // Node 18.0-18.3 reported family as the number 4.
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      out.push({ name, address: a.address, netmask: a.netmask, internal: !!a.internal });
    }
  }
  return out;
}
