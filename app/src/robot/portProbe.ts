// The robot server's port, from the app's side: reading a typed address, the ports to try in order,
// the port each robot address answered on last time, the check that a server is Kinetic, the words for why the robot
// is on its port, and the checks for the robot's server settings (the same sentences as ServerConfig.validate).
//
// The robot listens on 5810 (DEFAULT_PORT) and moves to 5812 (FALLBACK_PORT) when 5810 is in use or NextFTC's telemetry
// server is in the robot code.  When the user types no port, the app tries the port that worked last time for that
// address, then the other one.  A typed port is the only one tried.
//
// Pure, with no runtime imports (only types), so node tests load it directly: callers pass the port constants in.
import type { ServerConfigInfo, ServerPortInfo } from '../../shared/protocol.ts';
import { listText } from '../lib/text.ts';

/** localStorage key (robot/store.ts): the port each robot address last connected on, {host: port}. */
export const ROBOT_PORTS_KEY = 'kinetic.robotPorts';
/** How many addresses the remembered-port list keeps (the oldest go first). */
export const ROBOT_PORTS_MAX = 20;
/** How long a socket that opened may take to send Kinetic's hello before the next port is tried (automatic mode). */
export const HELLO_WAIT_MS = 3000;
/** The lowest and highest port the robot's server settings accept (ServerConfig.MIN_PORT and MAX_PORT). */
export const MIN_SERVER_PORT = 1024;
export const MAX_SERVER_PORT = 65535;

/** The toast after Settings > Network > Robot server port saved the settings on the robot. */
export const SERVER_PORT_SAVED = 'Saved. Restart the robot app to use it.';

/** A typed address: the host, and the port, or null when none was typed (automatic). */
export interface ParsedAddress {
  host: string;
  port: number | null;
}

function validPort(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

/**
 * Splits "host", "host:port", "[v6]", or "[v6]:port".  A port that is not a whole number from 1 to 65535 ("abc",
 * "0", "99999") gives `defaultPort`, as the connection bar always did; no port, or an empty one ("host:"), gives null.
 * A bare IPv6 address (more than one colon, no brackets) is all host.  A pasted web address loses its http:// and path.
 */
export function parseAddress(text: string, defaultPort: number): ParsedAddress {
  const t = bareAddress(text);
  if (t.startsWith('[')) {
    const end = t.indexOf(']');
    if (end > 0) {
      const host = t.slice(0, end + 1);
      const rest = t.slice(end + 1);
      if (!rest.startsWith(':')) return { host, port: null };
      return { host, port: portPart(rest.slice(1), defaultPort) };
    }
  }
  const first = t.indexOf(':');
  if (first < 0 || first !== t.lastIndexOf(':')) return { host: t, port: null };
  return { host: t.slice(0, first).trim(), port: portPart(t.slice(first + 1), defaultPort) };
}

/** `text` without the scheme and the path of a web address, and without 8080, the Robot Controller console's port. */
function bareAddress(text: string): string {
  const t = (text ?? '').trim();
  const bare = t.replace(/^(https?|wss?):\/\//i, '').replace(/\/.*$/, '').trim();
  return bare === t ? bare : bare.replace(/:8080$/, '');
}

const HOST_LABEL = /^[\p{L}\p{N}_]([\p{L}\p{N}_-]{0,61}[\p{L}\p{N}_])?$/u;

function validHost(host: string): boolean {
  if (host.startsWith('[') || host.includes(':')) {
    try {
      return !!new URL(`http://${host.startsWith('[') ? host : `[${host}]`}/`).hostname;
    } catch {
      return false;
    }
  }
  const labels = host.replace(/\.$/, '').split('.');
  const isNumber = (s: string | undefined) => !!s && /^\d+$/.test(s);
  // It ends in a number, or starts like an IP address: then it is one, or a typing slip (192.168.43.l).
  if (isNumber(labels.at(-1)) || (labels.length <= 4 && isNumber(labels[0]) && isNumber(labels[1]))) {
    return labels.length === 4 && labels.every((l) => /^\d{1,3}$/.test(l) && Number(l) <= 255);
  }
  return labels.every((l) => HOST_LABEL.test(l));
}

/** What is wrong with a typed robot address, for the person who typed it; null when it can be tried (empty: the default). */
export function addressProblem(text: string): string | null {
  const typed = (text ?? '').trim();
  if (!typed) return null;
  const { host, port } = parseAddress(typed, NaN);
  // "http//192.168.43.1": a web address with a slip, not a computer called http.
  if (!validHost(host) || /^(https?|wss?)$/i.test(host)) return `"${typed}" is not a robot address. Type an IP address, such as 192.168.43.1, or a host name, such as localhost.`;
  return Number.isNaN(port) ? 'The port must be a number from 1 to 65535.' : null;
}

function portPart(s: string, defaultPort: number): number | null {
  const p = s.trim();
  if (!p) return null;
  const n = /^\d+$/.test(p) ? parseInt(p, 10) : NaN;
  return validPort(n) ? n : defaultPort;
}

/**
 * The address as the user would type it: the host alone in automatic mode, "host:port" for a typed port.  (The
 * connection bar's field and its recent list; robot/selectors.ts addrText shows the effective address instead.)
 */
export function typedAddress(host: string, port: number, auto: boolean): string {
  return auto ? host : `${host}:${port}`;
}

/**
 * The ports to try, in order.  A typed port: only that one.  Automatic: the port this address answered on last time
 * when it is one of the two, else `def`, then the other of the two.  Each port once.
 */
export function portCandidates(requested: number | null, remembered: number | undefined, def: number, fallback: number): number[] {
  if (requested != null) return [requested];
  const first = remembered === fallback ? fallback : def;
  const second = first === def ? fallback : def;
  return first === second ? [first] : [first, second];
}

/** The port remembered for `host`, or undefined. */
export function rememberedPort(map: unknown, host: string): number | undefined {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return undefined;
  const v = (map as Record<string, unknown>)[host.trim().toLowerCase()];
  return typeof v === 'number' && validPort(v) ? v : undefined;
}

/**
 * A copy of `map` with `port` remembered for `host` (moved to the newest place), keeping the newest ROBOT_PORTS_MAX
 * addresses.  Bad entries in a stored map are dropped.
 */
export function rememberPort(map: unknown, host: string, port: number): Record<string, number> {
  const key = host.trim().toLowerCase();
  const entries: [string, number][] = [];
  if (map && typeof map === 'object' && !Array.isArray(map)) {
    for (const [k, v] of Object.entries(map as Record<string, unknown>)) {
      if (k && k !== key && typeof v === 'number' && validPort(v)) entries.push([k, v]);
    }
  }
  if (key && validPort(port)) entries.push([key, port]);
  return Object.fromEntries(entries.slice(-ROBOT_PORTS_MAX));
}

/** True for Kinetic's hello message (another program's server on the port sends something else, or nothing). */
export function isKineticHello(msg: unknown): boolean {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as { t?: unknown; server?: unknown };
  return m.t === 'hello' && typeof m.server === 'string' && m.server.startsWith('kinetic-robot/');
}

/** "port 5810" or "ports 5810 and 5812" (for the connection error texts). */
export function portsText(ports: number[]): string {
  const list = ports.length ? ports : [];
  if (list.length <= 1) return `port ${list[0] ?? ''}`.trim();
  return `ports ${listText(list.map(String))}`;
}

/** Why the robot is on its port, in words: `short` for a details row, `tip` for a tooltip or a card. */
export interface PortReasonText {
  short: string;
  tip: string;
}

/**
 * The words for hello.serverPort, or null when there is nothing to say (the default port, as configured, or a robot
 * that does not report it).  `def` is DEFAULT_PORT: the port NextFTC's telemetry server uses, and the one the robot
 * tries first unless its settings say otherwise.
 */
export function portReasonText(info: ServerPortInfo | null | undefined, def: number): PortReasonText | null {
  if (!info || typeof info.port !== 'number') return null;
  const port = info.port;
  if (info.reason === 'fallback-nextftc') {
    return {
      short: `${port} (NextFTC uses ${def})`,
      tip: `${def} is used by NextFTC's telemetry server, so Kinetic moved to ${port}.`,
    };
  }
  if (info.reason === 'fallback-busy') {
    // The port the robot wanted is the other of its two: with the NextFTC "yield" order the robot tries fallbackPort
    // first, so a busy fallbackPort leaves it on port.
    const cfg = info.config;
    const wanted = cfg ? (port === cfg.port ? cfg.fallbackPort : cfg.port) : port === def ? null : def;
    if (wanted == null) {
      return {
        short: `${port} (first port in use)`,
        tip: `Another program was using the robot's first port when the robot app started, so Kinetic moved to ${port}.`,
      };
    }
    return {
      short: `${port} (${wanted} in use)`,
      tip: `Another program was using ${wanted} when the robot app started, so Kinetic moved to ${port}.`,
    };
  }
  if (port === def) return null;
  return { short: `${port} (set on the robot)`, tip: 'Set in the robot’s server settings.' };
}

/** The robot's saved port settings, or the defaults when the robot did not report them. */
export function serverConfigOrDefaults(info: ServerPortInfo | null | undefined, def: number, fallback: number): ServerConfigInfo {
  const c = info?.config;
  if (c && typeof c.port === 'number' && typeof c.fallbackPort === 'number' && (c.nextFtc === 'yield' || c.nextFtc === 'keep')) {
    return { port: c.port, fallbackPort: c.fallbackPort, nextFtc: c.nextFtc };
  }
  return { port: def, fallbackPort: fallback, nextFtc: 'yield' };
}

/** Who uses a port Kinetic must not take, or null (ServerConfig.reservedBy). */
export function reservedBy(p: number): string | null {
  if (p >= 5800 && p <= 5809) return 'the Limelight (5800 to 5809)';
  if (p === 8000) return 'FTC Dashboard';
  if (p === 8001 || p === 8002) return 'Panels';
  if (p === 8080) return "the Robot Controller's web server";
  return null;
}

function rangeSentence(label: string): string {
  return `The ${label} must be a whole number from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT}.`;
}

function checkPort(p: unknown, label: string, subject: string): string | null {
  if (typeof p !== 'number' || !Number.isInteger(p) || p < MIN_SERVER_PORT || p > MAX_SERVER_PORT) return rangeSentence(label);
  const user = reservedBy(p);
  return user ? `${subject} cannot be ${p}: ${user} uses it. Pick another port.` : null;
}

/** The first problem with the field, for an inline message: port, fallbackPort, or nextFtc. */
export type ServerConfigField = 'port' | 'fallbackPort' | 'nextFtc';

/**
 * Checks the robot's server settings before they are sent: the first problem as the robot's sentence (ServerConfig.
 * validate, word for word), with the field it is about, or null when they are fine.
 */
export function serverConfigProblem(c: { port: unknown; fallbackPort: unknown; nextFtc: unknown }): { field: ServerConfigField; message: string } | null {
  const a = checkPort(c.port, 'port', 'The port');
  if (a) return { field: 'port', message: a };
  const b = checkPort(c.fallbackPort, 'fallback port', 'The fallback port');
  if (b) return { field: 'fallbackPort', message: b };
  if (c.port === c.fallbackPort) return { field: 'fallbackPort', message: 'The port and the fallback port must be different.' };
  if (c.nextFtc !== 'yield' && c.nextFtc !== 'keep') return { field: 'nextFtc', message: 'The NextFTC setting must be "yield" or "keep".' };
  return null;
}

/** serverConfigProblem's sentence alone, or null. */
export function validateServerConfig(c: { port: unknown; fallbackPort: unknown; nextFtc: unknown }): string | null {
  return serverConfigProblem(c)?.message ?? null;
}

/** A port field's text as a number for validateServerConfig: digits only, else NaN (the range sentence). */
export function portFieldValue(text: string): number {
  const t = (text ?? '').trim();
  return /^\d+$/.test(t) ? parseInt(t, 10) : NaN;
}
