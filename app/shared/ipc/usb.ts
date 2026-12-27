// The robot over a USB cable: adb devices, the robot link, and the robot's log files. Pure and node-importable.

export interface AdbDevice { serial: string; state: string; model?: string; transport: 'usb' | 'wifi' }

// ---------------------------------------------------------------------------------------------------------------
// Robot link over a USB cable (usbLink.*): adb forwards the robot ports Kinetic uses to free ports on this laptop, so
// the app reaches the robot at 127.0.0.1 while the laptop's Wi-Fi stays on another network.  Host-side adb commands
// only (devices, forward, forward --list, forward --remove): nothing on the robot changes.  The helpers below are pure,
// so tests/usbLink.test.mjs loads them directly.
// ---------------------------------------------------------------------------------------------------------------

/** How the app reaches the robot: Automatic (USB when exactly one Control Hub is plugged in), Wi-Fi, or a USB cable. */
export type ConnectOver = 'auto' | 'wifi' | 'usb';
export const CONNECT_OVER: readonly ConnectOver[] = ['auto', 'wifi', 'usb'];

/** A USB device adb lists, with whether it looks like a REV Control Hub. */
export interface UsbRobotDevice extends AdbDevice {
  controlHub: boolean;
}

/** What usbLink.status() found: adb (or where Kinetic looked for it) and the USB devices. */
export interface UsbLinkStatus {
  /** The adb Kinetic runs, or null when it was not found. */
  adb: string | null;
  /** Where Kinetic looks for adb, and how to get it (shown when adb is null). */
  adbHelp: string;
  /** The USB devices adb lists (Wi-Fi adb devices are left out). */
  devices: UsbRobotDevice[];
  /** adb failed to list devices (its message); the list is empty then. */
  error?: string;
}

/** The forwards of one device: robot port -> laptop port on 127.0.0.1. */
export interface UsbLinkInfo {
  serial: string;
  model?: string;
  ports: Record<number, number>;
}

/** One IPv4 address of a laptop network adapter (os.networkInterfaces). */
export interface NetAdapter {
  /** The adapter's name as the system shows it ("Wi-Fi 2", "en0"). */
  name: string;
  address: string;
  netmask: string;
  internal: boolean;
}

/**
 * A REV Control Hub by what `adb devices -l` says (its model or product names a Control Hub, or a REV hub).  Every REV
 * Control Hub v1.0 reports "product:ch_v1_box model:Control_Hub_v1_0 device:rk3328_box": either the model or the
 * product (ch_v<n>) is enough, and the device word (the board's chip) is not used.  A phone used as a Robot Controller
 * is not one: pick it by serial (Connect over: USB cable).
 */
export function isControlHub(d: { model?: string; product?: string }): boolean {
  const s = `${d.model ?? ''} ${d.product ?? ''}`;
  if (/control[\s_-]*hub|\brev[\s_-]*ch\b|\brev\b.*\bhub\b/i.test(s)) return true;
  return /^ch_v\d+(?:_|$)/i.test((d.product ?? '').trim());
}

/** Why there is no USB device to use. */
export type UsbPickError = 'none' | 'several' | 'missing' | 'unauthorized' | 'offline';

/**
 * The USB device to use, or why there is none.  serial: the one the user picked (it must be listed and ready).  No
 * serial: in `controlHubOnly` mode (Automatic) exactly one ready Control Hub; else exactly one ready Control Hub, or
 * the only ready USB device.
 */
export function pickUsbDevice(
  devices: readonly UsbRobotDevice[],
  serial: string | null | undefined,
  controlHubOnly: boolean,
): { device: UsbRobotDevice; error?: undefined } | { device?: undefined; error: UsbPickError } {
  const usb = devices.filter((d) => d.transport === 'usb');
  if (serial) {
    const d = usb.find((x) => x.serial === serial);
    if (!d) return { error: 'missing' };
    if (d.state === 'unauthorized') return { error: 'unauthorized' };
    if (d.state !== 'device') return { error: 'offline' };
    return { device: d };
  }
  const ready = usb.filter((d) => d.state === 'device');
  const hubs = ready.filter((d) => d.controlHub);
  if (hubs.length === 1) return { device: hubs[0] };
  if (hubs.length > 1) return { error: 'several' };
  if (controlHubOnly) return { error: 'none' };
  if (ready.length === 1) return { device: ready[0] };
  if (ready.length > 1) return { error: 'several' };
  if (usb.some((d) => d.state === 'unauthorized')) return { error: 'unauthorized' };
  if (usb.length) return { error: 'offline' };
  return { error: 'none' };
}

/** A device as the user knows it: "REV Control Hub (serial 1234ABCD)". */
export function usbDeviceLabel(d: { serial: string; model?: string }): string {
  return d.model ? `${d.model} (serial ${d.serial})` : `Serial ${d.serial}`;
}

/** The sentence for a pickUsbDevice error (the serial when the user picked one). */
export function usbPickErrorText(error: UsbPickError, serial?: string | null): string {
  switch (error) {
    case 'missing':
      return `The USB device ${serial ? `${serial} ` : ''}is not plugged in. Plug in the robot's USB cable, or pick another device in Settings > Network.`;
    case 'several':
      return 'Several USB devices are plugged in. Pick the robot in Settings > Network > Connect over.';
    case 'unauthorized':
      return 'The USB device has not allowed USB debugging from this laptop. Allow it on the device (a phone asks on its screen), then try again.';
    case 'offline':
      return 'The USB device is still starting or offline. Wait for the robot to finish starting, or plug the cable in again.';
    default:
      return 'No robot is plugged into this laptop by USB. Connect the Control Hub with a USB-C cable (a data cable, not a charge-only one).';
  }
}

/** One regular file on an Android device, from `ls -l` (adb.listFiles). */
export interface AdbFile {
  /** Full device path, e.g. /sdcard/robotControllerLog.txt. */
  path: string;
  /** The file name as `ls` printed it (may contain spaces). */
  name: string;
  size: number;
  /** Modification time, epoch ms, by the device's clock. */
  modified: number;
}

// ---------------------------------------------------------------------------------------------------------------
// USB log pull rules, shared by electron/ipc/adb.ts (which enforces them)
// and the USB panel (pages/logs/UsbLogs.tsx).  Pure, so tests/diag/usbLogs.test.mjs loads them directly.
// ---------------------------------------------------------------------------------------------------------------

/** The device folders the USB panel lists: the top of shared storage, FIRST, and the match logs. */
export const USB_LOG_DIRS: readonly string[] = ['/sdcard/', '/sdcard/FIRST/', '/sdcard/FIRST/matchlogs/'];

/** A folder adb.listFiles may list: under /sdcard/, only letters, digits, space, and _ . / -, and no "..". */
export function isDeviceLogDir(dir: unknown): dir is string {
  return typeof dir === 'string' && dir.length <= 200 && /^\/sdcard\/[A-Za-z0-9 _./-]*$/.test(dir) && !dir.includes('..');
}

/** A file adb.pullLog may pull: under /sdcard/, not a folder, no "..", no backslash or control characters. */
export function isDevicePullPath(p: unknown): p is string {
  return (
    typeof p === 'string' &&
    p.length <= 300 &&
    p.startsWith('/sdcard/') &&
    !p.endsWith('/') &&
    !p.includes('..') &&
    !/[\u0000-\u001f\u007f\\]/.test(p)
  );
}

/** What a device file is to the USB panel: a robot or driver station log, a match log, or a configuration file. */
export type UsbFileKind = 'log' | 'match' | 'config';

/**
 * The panel's candidates: `*Log*.txt` (and rotated `.txt.1`) at the top of shared storage and in FIRST, every file in
 * FIRST/matchlogs, and the configuration files FIRST/*.xml.  Anything else is null (not offered).
 */
export function usbFileKind(path: string): UsbFileKind | null {
  const m = /^\/sdcard\/(?:(FIRST\/matchlogs\/)|(FIRST\/))?([^/]+)$/.exec(path);
  if (!m) return null;
  const name = m[3];
  if (m[1]) return 'match';
  if (m[2] && /\.xml$/i.test(name)) return 'config';
  return /log/i.test(name) && /\.txt(\.\d+)?$/i.test(name) ? 'log' : null;
}

/** The candidate files of an adb.listFiles result, each once: logs, then match logs (newest first), then configurations by name. */
export function usbCandidates(files: readonly AdbFile[]): (AdbFile & { kind: UsbFileKind })[] {
  const seen = new Set<string>();
  const out: (AdbFile & { kind: UsbFileKind })[] = [];
  for (const f of files) {
    const kind = usbFileKind(f.path);
    if (!kind || seen.has(f.path)) continue;
    seen.add(f.path);
    out.push({ ...f, kind });
  }
  const order: Record<UsbFileKind, number> = { log: 0, match: 1, config: 2 };
  return out.sort(
    (a, b) =>
      order[a.kind] - order[b.kind] ||
      (a.kind === 'config' ? a.name.localeCompare(b.name) : b.modified - a.modified || a.name.localeCompare(b.name)),
  );
}

/** The laptop folder name for a device's pulled files (`<userData>/robot-logs/<this>/`): the serial, safe on every OS. */
export function usbDeviceFolder(serial: string | null | undefined): string {
  const s = (serial ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return !s || /^\.+$/.test(s) ? 'device' : s;
}

/** The laptop file name for a pulled device file: its base name with the characters Windows refuses replaced. */
export function usbLocalName(devicePath: string): string {
  const base = devicePath.slice(devicePath.lastIndexOf('/') + 1);
  let s = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (!s) s = 'file.txt';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`;
  return s.slice(0, 180);
}
