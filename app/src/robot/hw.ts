// Hardware monitor helpers: HW/<device>/<prop> topics and the monitor command, shared by the Hardware page, the
// hardware monitor widget, and the Robot health cards.  The robot runs one monitor; the user's switch (every device,
// scope 'all') and the health cards (hub readings only, scope 'hubs') each make a request, and the app sends one merged
// hwMonitor command (robot/hwRequests.ts).
import { create } from 'zustand';
import { useRobot } from './store';
import { notify } from '../components/toast';
import { errorText } from '../lib/text';
import { clampMonitorHz, mergeMonitorRequests, monitorCmd, sameMonitor, type MergedMonitor, type MonitorRequest } from './hwRequests';

export const HW_PREFIX = 'HW/';

/** device -> props (from topic names "HW/<device>/<prop>"). */
export function groupHwNames(names: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of names) {
    if (!n.startsWith(HW_PREFIX)) continue;
    const rest = n.slice(HW_PREFIX.length);
    const i = rest.lastIndexOf('/');
    if (i <= 0) continue;
    const dev = rest.slice(0, i);
    const prop = rest.slice(i + 1);
    const list = out.get(dev) ?? [];
    list.push(prop);
    out.set(dev, list);
  }
  return out;
}

export const PROP_ORDER = [
  'power', 'position', 'velocity', 'current', 'voltage', 'distance', 'pressed', 'state', 'heading',
  // hub readings (HW/<hub>/<prop>)
  'inputV', 'minInputV', 'currentA', 'auxV', 'gpioA', 'i2cA', 'tempC', 'notResponding', 'bulkMode',
];
export function sortProps(props: string[]): string[] {
  return [...props].sort((a, b) => {
    const ia = PROP_ORDER.indexOf(a);
    const ib = PROP_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
}

export type { MergedMonitor, MonitorRequest } from './hwRequests';

interface HwMonitorState {
  /** The user's request for every device's readings (the monitor switch); false after a disconnect. */
  enabled: boolean;
  /** The rate of the user's request. */
  hz: number;
  busy: boolean;
  /** The merged request the robot last accepted on this connection; null before the first one and after a disconnect. */
  sent: MergedMonitor | null;
  /** Other consumers' requests by id (for example a visible Hubs card asking for hub readings at 1 Hz). */
  requests: Readonly<Record<string, MonitorRequest>>;
  /** Turns the user's request on or off (a toast says why when the robot refuses). */
  set(enabled: boolean, hz?: number): Promise<void>;
  /**
   * Adds, changes, or (with null) removes one consumer's request, then sends the merged request when it changed.
   * Quiet: a request made while disconnected is sent after the next connection.  A removed request stays in force for
   * REQUEST_LINGER_MS, so moving between pages that ask for the same readings does not switch the robot's monitor off
   * and on again (the robot logs a line for each switch).
   */
  request(id: string, req: MonitorRequest | null): Promise<void>;
}

/** How long a removed request stays in force, unless the same consumer asks again first (ms). */
export const REQUEST_LINGER_MS = 5000;
/** The removals waiting out their linger, by request id. */
const lingering = new Map<string, ReturnType<typeof setTimeout>>();

/** Drops the requests that are only lingering (the connection is gone, so there is nothing to keep steady). */
function dropLingering() {
  if (!lingering.size) return;
  const requests = { ...useHwMonitor.getState().requests };
  for (const [id, t] of lingering) {
    clearTimeout(t);
    delete requests[id];
  }
  lingering.clear();
  useHwMonitor.setState({ requests });
}

// one hwMonitor command at a time, in order
let chain: Promise<unknown> = Promise.resolve();

/**
 * true after a hwMonitor command failed: the robot may or may not have applied it (one that timed out often was), so
 * `sent` cannot be trusted and the next push sends even when the merged request looks unchanged.  Without this, a
 * request dropped while the window was hidden (a timed-out "off") left the app sure the robot still sampled, and the
 * same request made again when the window showed was never sent: no hub readings for the rest of the session.
 */
let unsure = false;
/** Retries of a failed quiet sync on this connection (a few, a few seconds apart). */
let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
export const SYNC_RETRY_MS = 3000;
const SYNC_RETRY_MAX = 5;

function clearRetry() {
  if (retryTimer != null) clearTimeout(retryTimer);
  retryTimer = null;
}
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

function userRequest(enabled: boolean, hz: number): MonitorRequest | null {
  return enabled ? { scope: 'all', hz } : null;
}

/**
 * Sends the merged request for `user` plus every other request when it differs from what the robot has (`force`:
 * always send, for the user's own switch).  Resolves with the merged request, or rejects with the robot's error.
 */
async function push(user: MonitorRequest | null, force: boolean): Promise<MergedMonitor> {
  const robot = useRobot.getState();
  const diag = !!robot.hello?.features.diag;
  const st = useHwMonitor.getState();
  const merged = mergeMonitorRequests([user, ...Object.values(st.requests)], diag);
  if (!force && !unsure && (st.sent ? sameMonitor(st.sent, merged) : !merged.enabled)) return merged;
  try {
    const r = await robot.request(monitorCmd(merged, diag));
    if (!r.ok) throw new Error(r.error || 'refused');
  } catch (e) {
    unsure = true;
    throw e;
  }
  unsure = false;
  retries = 0;
  clearRetry();
  useHwMonitor.setState({ sent: merged });
  return merged;
}

/** Re-sends the merged request quietly (after another consumer changed its request, or after a reconnect). */
function sync(): Promise<void> {
  return enqueue(async () => {
    const robot = useRobot.getState();
    if (robot.status !== 'connected' || robot.source === 'replay' || !robot.hello) return;
    const st = useHwMonitor.getState();
    try {
      await push(userRequest(st.enabled, st.hz), false);
    } catch {
      // quiet: the user's switch reports its own errors; tried again a few times, and at the next change or connection
      if (retryTimer == null && retries < SYNC_RETRY_MAX) {
        retries++;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void sync();
        }, SYNC_RETRY_MS);
      }
    }
  });
}

/** What this app asked the robot for (the robot does not report it back). */
export const useHwMonitor = create<HwMonitorState>((setState, get) => ({
  enabled: false,
  hz: 10,
  busy: false,
  sent: null,
  requests: {},
  async set(enabled, hz) {
    const rate = clampMonitorHz(hz ?? get().hz);
    setState({ busy: true });
    try {
      await enqueue(async () => {
        await push(userRequest(enabled, rate), true);
        setState({ enabled, hz: rate });
      });
    } catch (e) {
      notify(`Hardware monitor: ${errorText(e)}`, 'err');
    } finally {
      setState({ busy: false });
    }
  },
  request(id, req) {
    const waiting = lingering.get(id);
    if (!req) {
      if (waiting != null || !get().requests[id]) return Promise.resolve();
      const remove = () => {
        lingering.delete(id);
        const requests = { ...get().requests };
        delete requests[id];
        setState({ requests });
        return sync();
      };
      if (useRobot.getState().status !== 'connected') return remove();
      lingering.set(id, setTimeout(() => void remove(), REQUEST_LINGER_MS));
      return Promise.resolve();
    }
    if (waiting != null) clearTimeout(waiting);
    lingering.delete(id);
    setState({ requests: { ...get().requests, [id]: { scope: req.scope, hz: clampMonitorHz(req.hz) } } });
    return sync();
  },
}));

useRobot.subscribe((s, p) => {
  // forget the monitor state when the connection drops (the robot turns it off on disconnect)
  if (s.status !== p.status && s.status !== 'connected') {
    useHwMonitor.setState({ enabled: false, sent: null });
    dropLingering();
    unsure = false;
    retries = 0;
    clearRetry();
  }
  // a new hello (a new connection): send the other consumers' requests again
  else if (s.hello !== p.hello && s.hello && s.status === 'connected' && Object.keys(useHwMonitor.getState().requests).length) {
    void sync();
  }
});
