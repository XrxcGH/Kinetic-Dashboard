// How the app reaches the robot (Settings > Network > Connect over): over Wi-Fi at the robot address, or over a USB
// cable through adb forwards to 127.0.0.1 (electron/ipc/usbLink.ts).  Every robot URL the app builds goes through
// routeRobot() (robot/robotUrls.ts robotUrl, robotEndpoint, robotHttpUrl), so a page never needs to know which one is in use.
//
// Also the "two networks at once" help: which laptop adapter has an address on the robot's subnet
// (findRobotAdapter), for Settings and for the Wi-Fi failure message.
//
// Pure, with no runtime imports except shared/ipc.ts and competitionStatus.ts (each with its .ts suffix), so node
// tests load it directly (tests/usbLink.test.mjs).
import type { ConnectOver, NetAdapter, UsbLinkStatus } from '../../shared/ipc.ts';
import { pickUsbDevice, usbDeviceLabel } from '../../shared/ipc.ts';
import { isLocalHost } from './competitionStatus.ts';

/** The route of the current (or last) connection attempt. */
export type RobotLink =
  | { kind: 'wifi' }
  | {
      kind: 'usb';
      serial: string;
      model?: string;
      /** robot port -> laptop port on 127.0.0.1 */
      ports: Record<number, number>;
    };

/** Port of the FTC Robot Controller app's own web server (the RC console, OnBot Java, Blocks). */
export const RC_CONSOLE_PORT = 8080;

/** Where a USB link reaches the robot ports. */
export const USB_LOCAL_HOST = '127.0.0.1';

/**
 * The robot ports Kinetic opens besides its own server, forwarded with it over USB: the Robot Controller console
 * (8080, also FTC Dashboard and road-runner's tuning files), the Limelight forwarders (5800 stream, 5801 settings),
 * Panels (8001), and Pedro Pathing's tuner (10158 pages, 12649 socket).  Any other port is forwarded when first used.
 */
export const ROBOT_WEB_PORTS: readonly number[] = [RC_CONSOLE_PORT, 5800, 5801, 8001, 10158, 12649];

/** The ports to forward for a connection: the server ports to try, then the robot web apps' ports, each once. */
export function usbForwardPorts(serverPorts: readonly number[]): number[] {
  return [...new Set([...serverPorts, ...ROBOT_WEB_PORTS])];
}

/** The settings words for each choice. */
export const CONNECT_OVER_LABEL: Record<ConnectOver, string> = { auto: 'Automatic', wifi: 'Wi-Fi', usb: 'USB cable' };

/** Said when USB is chosen in the plain-browser build. */
export const USB_BROWSER_TEXT =
  'Connecting over USB needs the Kinetic desktop app (it runs adb). This browser version connects over Wi-Fi only.';

/**
 * Where robot host:port is reached now: the forwarded 127.0.0.1:<local> over a USB link that forwards that port, else
 * the robot address itself.  `usb` says which.
 */
export function routeRobot(link: RobotLink | null | undefined, host: string, port: number): { host: string; port: number; usb: boolean } {
  if (link?.kind === 'usb') {
    const local = link.ports[port];
    if (typeof local === 'number' && local > 0) return { host: USB_LOCAL_HOST, port: local, usb: true };
  }
  return { host, port, usb: false };
}

/** A URL on the robot ("http://192.168.43.1:8080/" or, over USB, "http://127.0.0.1:53121/"). */
export function robotUrlVia(link: RobotLink | null | undefined, host: string, port: number, path = '/', scheme = 'http'): string {
  const r = routeRobot(link, host, port);
  const h = r.host.includes(':') && !r.host.startsWith('[') ? `[${r.host}]` : r.host;
  return `${scheme}://${h}:${r.port}${path.startsWith('/') ? '' : '/'}${path}`;
}

/** What connect() does for a choice: Wi-Fi at the address, USB (a serial, or the one device), or say why it cannot. */
export type LinkPlan = { kind: 'wifi' } | { kind: 'usb'; serial: string | null; hubOnly: boolean } | { kind: 'error'; message: string };

/**
 * The plan for `over`.  Automatic: USB when exactly one Control Hub is ready on adb and the address is not this laptop
 * (the simulator), else Wi-Fi.  `status` null = no adb answer yet (or the plain-browser build).  USB cable: the picked
 * serial, or the one device (the main process says why when there is none).
 */
export function chooseLink(over: ConnectOver, opts: { desktop: boolean; host: string; serial?: string | null; status?: UsbLinkStatus | null }): LinkPlan {
  if (over === 'wifi') return { kind: 'wifi' };
  if (!opts.desktop) return over === 'usb' ? { kind: 'error', message: USB_BROWSER_TEXT } : { kind: 'wifi' };
  if (over === 'usb') return { kind: 'usb', serial: opts.serial || null, hubOnly: false };
  if (isLocalHost(opts.host) || !opts.status?.adb) return { kind: 'wifi' };
  const pick = pickUsbDevice(opts.status.devices, null, true);
  return pick.device ? { kind: 'usb', serial: pick.device.serial, hubOnly: true } : { kind: 'wifi' };
}

/** true when Automatic needs adb's device list to decide (the desktop app, an address that is not this laptop). */
export function autoNeedsStatus(over: ConnectOver, desktop: boolean, host: string): boolean {
  return over === 'auto' && desktop && !isLocalHost(host);
}

// ---------------------------------------------------------------------------------------- labels

/** The short link word for the bars: "USB", or null on Wi-Fi. */
export function linkWord(link: RobotLink | null | undefined): string | null {
  return link?.kind === 'usb' ? 'USB' : null;
}

/** The device behind a USB link, for tooltips: "over USB (REV Control Hub, serial 1234ABCD)". */
export function usbLinkTip(link: Extract<RobotLink, { kind: 'usb' }>): string {
  return `over USB (${link.model ? `${link.model}, serial ${link.serial}` : `serial ${link.serial}`})`;
}

/** The device as the settings list shows it. */
export { usbDeviceLabel };

// ---------------------------------------------------------------------------------------- the robot network

function ipv4(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/**
 * The laptop adapter with an address on the robot's subnet (its address and netmask cover the robot address), or
 * null when none does.  'unknown' when the robot address is not an IPv4 address (a name) or is this laptop.
 */
export function findRobotAdapter(adapters: readonly NetAdapter[], host: string): NetAdapter | null | 'unknown' {
  const robot = ipv4(host);
  if (robot == null || isLocalHost(host)) return 'unknown';
  for (const a of adapters) {
    if (a.internal) continue;
    const addr = ipv4(a.address);
    const mask = ipv4(a.netmask);
    if (addr == null || mask == null || mask === 0) continue;
    if (((addr & mask) >>> 0) === ((robot & mask) >>> 0) && addr !== robot) return a;
  }
  return null;
}

/** Said when no adapter is on the robot network. */
export const NOT_ON_ROBOT_NETWORK = 'This laptop is not on the robot network: connect over USB, or add a second Wi-Fi adapter.';

/** Settings > Network's line about the robot network. */
export function robotNetworkText(adapters: readonly NetAdapter[], host: string): string {
  if (isLocalHost(host)) return 'The robot address is this laptop (the simulator), so no robot network is needed.';
  const a = findRobotAdapter(adapters, host);
  if (a === 'unknown') return 'Kinetic can check the robot network only when the robot address is an IP address.';
  return a ? `Robot network: ${a.name} (${a.address})` : NOT_ON_ROBOT_NETWORK;
}

/**
 * The sentence a failed Wi-Fi connection ends with (instead of asking whether the laptop is on the robot Wi-Fi), or
 * null when Kinetic cannot tell (a name, or this laptop).
 */
export function wifiFailureHint(adapters: readonly NetAdapter[], host: string): string | null {
  const a = findRobotAdapter(adapters, host);
  if (a === 'unknown') return null;
  if (!a) return `${NOT_ON_ROBOT_NETWORK.replace(/\.$/, '')} (Settings > Network > Connect over).`;
  return `This laptop is on the robot network (${a.name}, ${a.address}), so check that the robot is on and its app is running.`;
}
