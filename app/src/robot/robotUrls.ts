// Every address on the robot (web pages, streams, REST endpoints, downloads), over the current route: the robot's own
// address, or the USB forwards of its ports (robot/link.ts).
import { RC_CONSOLE_PORT, robotUrlVia, routeRobot } from './link';
import { usbBridge } from './usbBridge';
import type { RobotStore } from './storeTypes';
import { useRobot } from './store';

/** A URL on the Kinetic server (the connected port), over the current route (USB forwards or the robot address). */
export function robotHttpUrl(path: string): string {
  const s = useRobot.getState();
  if (/^https?:\/\//.test(path)) return routeRobotUrl(path, s);
  return robotUrlVia(s.link, s.host, s.port, path);
}

/**
 * A full URL as reached now: one on the robot address (a camera URL the robot sent, a custom URL typed with the
 * robot's address) goes through the USB forward of its port; any other URL is returned as it is.
 */
export function routeRobotUrl(url: string, s: Pick<RobotStore, 'host' | 'link'> = useRobot.getState()): string {
  if (s.link?.kind !== 'usb') return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.hostname.replace(/^\[|\]$/g, '') !== s.host.replace(/^\[|\]$/g, '')) return url;
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  return robotUrl(port, `${u.pathname}${u.search}${u.hash}`, u.protocol.replace(/:$/, ''), s);
}

/**
 * A URL on any robot port ("http://192.168.43.1:8080/", or "http://127.0.0.1:53121/" over USB).  Every page that opens
 * a robot web page, stream, or REST endpoint builds it here.  Over USB a port with no forward yet gets one (ensureRobotPort)
 * and the URL is the robot address until it exists; the store change re-renders useRobotUrl readers.
 */
export function robotUrl(port: number, path = '/', scheme = 'http', s: Pick<RobotStore, 'host' | 'link'> = useRobot.getState()): string {
  ensureRobotPort(port, s);
  return robotUrlVia(s.link, s.host, port, path, scheme);
}

/** Where robot port `port` is reached now, for main-process calls that take a host and a port (downloads, tuners). */
export function robotEndpoint(port: number, s: Pick<RobotStore, 'host' | 'link'> = useRobot.getState()): { host: string; port: number } {
  ensureRobotPort(port, s);
  const r = routeRobot(s.link, s.host, port);
  return { host: r.host, port: r.port };
}

/**
 * robotEndpoint for an address typed on a page (Drive Tuning's Road Runner import and Pedro bridge): the robot address
 * goes through the route (the USB forward of `port`); any other address is used as typed.
 */
export function robotEndpointAt(host: string, port: number, s: Pick<RobotStore, 'host' | 'link'> = useRobot.getState()): { host: string; port: number } {
  const h = host.trim();
  return h === s.host.trim() ? robotEndpoint(port, s) : { host: h, port };
}

/**
 * The Kinetic server for main-process downloads (robot code, log files): its host and port over the current route, and
 * rcPort, where the same host reaches the Robot Controller console (the "library is missing" check after a failed
 * download), or 0 when it does not (the console's port has no forward yet), so that check is skipped.
 */
export function robotServerEndpoint(s: Pick<RobotStore, 'host' | 'link' | 'port'> = useRobot.getState()): { host: string; port: number; rcPort: number } {
  const ep = robotEndpoint(s.port, s);
  const rc = robotEndpoint(RC_CONSOLE_PORT, s);
  return { ...ep, rcPort: rc.host === ep.host ? rc.port : 0 };
}

/** robotUrl as a hook: re-renders when the address or the route changes. */
export function useRobotUrl(port: number, path = '/', scheme = 'http'): string {
  const host = useRobot((s) => s.host);
  const link = useRobot((s) => s.link);
  return robotUrl(port, path, scheme, { host, link });
}

const ensuring = new Set<string>();
/** Over a USB link, forwards robot port `port` when it has no forward yet (a camera's custom port, say). */
export function ensureRobotPort(port: number, s: Pick<RobotStore, 'link'> = useRobot.getState()): void {
  const link = s.link;
  if (link?.kind !== 'usb' || link.ports[port] != null || !Number.isInteger(port) || port < 1 || port > 65535) return;
  const key = `${link.serial}:${port}`;
  if (ensuring.has(key)) return;
  ensuring.add(key);
  void usbBridge
    .open(link.serial, [port], false)
    .then((info) => {
      const now = useRobot.getState().link;
      if (now?.kind === 'usb' && now.serial === info.serial) useRobot.setState({ link: { ...now, ports: { ...now.ports, ...info.ports } } });
    })
    .catch(() => undefined)
    .finally(() => setTimeout(() => ensuring.delete(key), 5000));
}
