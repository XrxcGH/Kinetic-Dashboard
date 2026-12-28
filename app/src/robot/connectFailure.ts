// Why did the connection fail?  "Not reachable" vs. "the robot app runs, but without the Kinetic library".
// The Robot Controller app answers on 8080 a few seconds before the Kinetic server is up (app restart, deploy), so
// "no library" needs the RC console up and Kinetic down for a while: 20 s, or 60 s for an address that connected
// before in this session (a robot that had the library is most likely restarting).
import { COMPETITION_HOSTS_KEY, readJSON } from '../lib/storage';
import { competitionOffHint, isLocalHost, isRememberedHost } from './competitionStatus';
import { noLibraryText, unreachableText } from './connectionText';
import { RC_CONSOLE_PORT, robotUrlVia, wifiFailureHint, type RobotLink } from './link';
import type { RobotStore } from './storeTypes';
import { usbBridge, usbLinkAvailable } from './usbBridge';

export function createConnectFailure(set: (partial: Partial<RobotStore>) => void, get: () => RobotStore) {
  let probeHost = '';
  let probeAt = 0;
  let probing = false;
  let rcUpSince: number | null = null;
  const connectedHosts = new Set<string>();

  /** Says why no port of address h answered (lastError and noLibrary), and says it again when the probe has an answer. */
  function explainFailure(h: string, ports: number[]) {
    // A robot that announced competition mode keeps its server off on purpose: say so, and do not probe it.
    if (isRememberedHost(readJSON<unknown>(COMPETITION_HOSTS_KEY, []), h)) {
      set({ lastError: competitionOffHint(h), noLibrary: false });
      return;
    }
    const s = get();
    const link = s.link;
    const known = s.noLibrary && probeHost === h;
    set({ lastError: known ? noLibraryText(h, ports) : unreachableText(h, ports, link, netHintFor(h, link)) });
    // On Wi-Fi in the desktop app: which laptop adapter is on the robot network (or that none is), for the message.
    if (!known && link?.kind !== 'usb') refreshNetHint(h, ports);
    // The simulator and other local servers are not Robot Controllers (and port 8080 may be anything there).
    if (isLocalHost(h) || probing || s.competitionLocal || (probeHost === h && Date.now() - probeAt < 10_000)) return;
    if (probeHost !== h) rcUpSince = null;
    probing = true;
    probeHost = h;
    probeAt = Date.now();
    void fetch(robotUrlVia(link, h, RC_CONSOLE_PORT, '/'), { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(2500) })
      .then(
        () => true, // an opaque response still means something answered
        () => false,
      )
      .then((up) => {
        probing = false;
        const now = get();
        if (now.status === 'connected' || now.host !== h || now.source === 'replay' || now.competitionLocal) return;
        if (!up) rcUpSince = null;
        else rcUpSince ??= Date.now();
        const settle = connectedHosts.has(h) ? 60_000 : 20_000;
        const noLib = up && rcUpSince != null && Date.now() - rcUpSince >= settle;
        const l = get().link;
        set({ noLibrary: noLib, lastError: noLib ? noLibraryText(h, ports) : unreachableText(h, ports, l, netHintFor(h, l)) });
      });
  }

  // The robot network (two networks at once): the laptop adapters, read at most every 5 s while Wi-Fi fails.
  let netAdapters: { at: number; host: string; hint: string | null } | null = null;
  let netReading = false;
  function netHintFor(h: string, link: RobotLink | null): string | null {
    if (link?.kind === 'usb' || !netAdapters || netAdapters.host !== h) return null;
    return netAdapters.hint;
  }
  function refreshNetHint(h: string, ports: number[]) {
    if (!usbLinkAvailable() || isLocalHost(h) || netReading || (netAdapters?.host === h && Date.now() - netAdapters.at < 5000)) return;
    netReading = true;
    void usbBridge
      .adapters()
      .then((list) => {
        const hint = wifiFailureHint(list, h);
        const changed = netAdapters?.host !== h || netAdapters.hint !== hint;
        netAdapters = { at: Date.now(), host: h, hint };
        const now = get();
        if (!changed || now.status === 'connected' || now.host !== h || now.noLibrary || now.link?.kind === 'usb') return;
        if (now.lastError && now.lastError.startsWith('Cannot reach')) set({ lastError: unreachableText(h, ports, now.link, hint) });
      })
      .catch(() => undefined)
      .finally(() => {
        netReading = false;
      });
  }

  return {
    explain: explainFailure,
    /** Address h connected: a robot app there without Kinetic is most likely restarting. */
    connected(h: string) {
      connectedHosts.add(h);
      rcUpSince = null;
    },
  };
}
