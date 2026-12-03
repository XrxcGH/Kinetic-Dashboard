// Laptop link statistics (DIAGNOSTICS-SPEC §4.1, §4.2, plan T8): Kinetic's own WebSocket connection between this laptop
// and the robot, NOT the Driver Station link.  A 10-minute rolling record of
//   - the round trip of each ping (the robot store already pings once a second),
//   - missed pongs (no pong within 2 s of its ping),
//   - link lost and back (the socket closed on its own, then a new connection), in wall and robot time, and
//   - how many values messages arrive each second.
// The robot store (robot/store.ts) owns the one instance and feeds it from the handlers it already has (the ping
// interval, the pong case, the socket's open and close, and the values case); no timer lives here.  The Link and power
// card and widget (widgets/special/LinkPowerWidget.tsx) read it, the recorder writes the latency into recordings, and
// the health watcher (robot/diagWatch.ts) marks link lost and back in a recording.
//
// Pure and node-importable: no imports, no DOM, no timers.  Times are passed in by the caller:
//   mono  = performance.now() ms (never jumps; every duration and the 10-minute window use it),
//   wall  = Date.now() ms (for "14:02:05" in the UI and robot-log links),
//   robot = robot seconds (the time axis of robot/history.ts and every live graph); NaN before the robot's clock is
//           known (no hello yet).  It may be negative after rebase(): before the robot restarted its clock.

/** The robot/history.ts key of the laptop link latency (ms).  Not a topic name: `$` never starts one. */
export const LINK_LATENCY_KEY = '$link/latencyMs';
/** What the latency series is called in a recording and in the recording viewer. */
export const LINK_LATENCY_LABEL = 'Laptop link (ms)';
/** How long the record reaches back. */
export const LINK_WINDOW_MS = 10 * 60_000;
/** A ping without a pong for this long is a missed pong. */
export const MISSED_PONG_MS = 2000;
/** values messages per second are averaged over this many whole seconds. */
export const VALUES_RATE_SECONDS = 5;

/** One moment, on the three clocks (see the header). */
export interface LinkTime {
  mono: number;
  wall: number;
  robot: number;
}

/** One measured round trip. `at` is when the pong arrived. */
export interface LatencySample {
  id: number;
  at: LinkTime;
  ms: number;
}

/** One ping whose pong did not arrive within MISSED_PONG_MS.  `at` is when the ping was sent. */
export interface MissedPong {
  id: number;
  at: LinkTime;
}

/** One time the link was lost: `back` is null while it still is. */
export interface LinkOutage {
  lost: LinkTime;
  back: LinkTime | null;
}

export type LinkEvent = { type: 'lost'; at: LinkTime } | { type: 'back'; at: LinkTime; downMs: number };

/** The readouts of one window (the chart's 2, 5, or 10 minutes). */
export interface LinkSummary {
  /** Pongs measured in the window. */
  samples: number;
  medianMs: number | null;
  worstMs: number | null;
  /** Missed pongs in the window. */
  missed: number;
  /** Times the link was lost in the window. */
  disconnects: number;
  /** values messages per second over the last VALUES_RATE_SECONDS seconds; null while the link is not up. */
  valuesPerSec: number | null;
  /** When the link was lost, while it still is; null otherwise. */
  lostSince: LinkTime | null;
}

export interface LinkStats {
  /** A ping was sent (also counts the pings that have now waited too long as missed). */
  ping(id: number, at: LinkTime): void;
  /** Its pong arrived: returns the measured round trip, or null for a pong this record did not send. */
  pong(id: number, at: LinkTime): LatencySample | null;
  /** Counts the pings that have waited MISSED_PONG_MS or more as missed and returns the new ones. */
  checkMissed(mono: number): MissedPong[];
  /** A connection to the robot is up.  After a lost link, the link is back. */
  connected(at: LinkTime): void;
  /** The connection closed on its own (the link is lost).  Nothing happens when it was not up. */
  disconnected(at: LinkTime): void;
  /** The app closed the connection itself (Disconnect, another address, replay): no lost link, pending pings dropped. */
  idle(): void;
  /** One values message arrived. */
  values(mono: number): void;
  /** Whether a connection is up. */
  isUp(): boolean;

  /** Round trips, oldest first (the newest 10 minutes). */
  latencies(): readonly LatencySample[];
  /** The newest round trip, or null. */
  latest(): LatencySample | null;
  /** Missed pongs, oldest first. */
  missedPongs(): readonly MissedPong[];
  /** Lost links, oldest first; the last one may still be open. */
  outages(): readonly LinkOutage[];
  /** The readouts for the last `windowMs` before `mono`. */
  summary(mono: number, windowMs?: number): LinkSummary;

  /** Increments on every change (for React's useSyncExternalStore). */
  version(): number;
  /** Calls `listener` after every change; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Calls `listener` when the link is lost and when it is back; returns the unsubscribe function. */
  onEvent(listener: (e: LinkEvent) => void): () => void;
  /**
   * Moves every robot time by dtSec seconds: the robot restarted its clock (its app restarted), and the store keeps the
   * record on the robot's new clock so lost links and ticks stay where they happened on the graphs.
   */
  rebase(dtSec: number): void;
  /** Forgets everything (a different robot). */
  reset(): void;
}

/** The median of some numbers (the mean of the middle two for an even count), or null for none. */
export function median(values: readonly number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** The largest of some numbers, or null for none. */
export function worst(values: readonly number[]): number | null {
  let w = -Infinity;
  for (const x of values) if (Number.isFinite(x) && x > w) w = x;
  return w === -Infinity ? null : w;
}

/** Drops entries older than `oldest` from the front of a time-ordered list, and the oldest beyond `cap`. */
function prune<T>(list: T[], monoOf: (x: T) => number, oldest: number, cap: number): void {
  let drop = 0;
  while (drop < list.length && monoOf(list[drop]) < oldest) drop++;
  drop = Math.max(drop, list.length - cap);
  if (drop > 0) list.splice(0, drop);
}

export interface LinkStatsOptions {
  /** How far back the record reaches (default LINK_WINDOW_MS). */
  windowMs?: number;
  /** A ping without a pong for this long is missed (default MISSED_PONG_MS). */
  missAfterMs?: number;
  /** The most entries kept per list, whatever their age (default 5000). */
  cap?: number;
}

export function createLinkStats(opts: LinkStatsOptions = {}): LinkStats {
  const windowMs = opts.windowMs ?? LINK_WINDOW_MS;
  const missAfter = opts.missAfterMs ?? MISSED_PONG_MS;
  const cap = Math.max(1, opts.cap ?? 5000);

  let lat: LatencySample[] = [];
  let missed: MissedPong[] = [];
  let outs: LinkOutage[] = [];
  /** values messages per whole second (mono seconds), oldest first. */
  let buckets: { sec: number; n: number }[] = [];
  const pending = new Map<number, LinkTime>();
  /** Pings counted missed whose pong may still come (a late pong is still a measured round trip). */
  const late = new Map<number, LinkTime>();
  let up = false;
  let ver = 0;
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(e: LinkEvent) => void>();

  const changed = () => {
    ver++;
    for (const l of Array.from(listeners)) l();
  };
  const emit = (e: LinkEvent) => {
    for (const l of Array.from(eventListeners)) l(e);
  };
  const pruneAll = (mono: number) => {
    const oldest = mono - windowMs;
    prune(lat, (x) => x.at.mono, oldest, cap);
    prune(missed, (x) => x.at.mono, oldest, cap);
    prune(buckets, (x) => x.sec * 1000, oldest, cap);
    // an outage stays while it is open or ended inside the window
    let drop = 0;
    while (drop < outs.length && outs[drop].back != null && outs[drop].back!.mono < oldest) drop++;
    drop = Math.max(drop, outs.length - cap);
    if (drop > 0) outs.splice(0, drop);
    for (const [id, at] of late) if (at.mono < oldest) late.delete(id);
  };

  const checkMissed = (mono: number): MissedPong[] => {
    const out: MissedPong[] = [];
    for (const [id, at] of pending) {
      if (mono - at.mono < missAfter) continue;
      pending.delete(id);
      late.set(id, at);
      const m = { id, at };
      missed.push(m);
      out.push(m);
    }
    if (out.length) {
      missed.sort((a, b) => a.at.mono - b.at.mono);
      pruneAll(mono);
      changed();
    }
    return out;
  };

  const stats: LinkStats = {
    ping(id, at) {
      checkMissed(at.mono);
      pending.set(id, at);
    },
    pong(id, at) {
      let sent = pending.get(id);
      let wasLate = false;
      if (sent) pending.delete(id);
      else {
        sent = late.get(id);
        if (!sent) return null;
        late.delete(id);
        wasLate = true;
      }
      const ms = Math.max(0, at.mono - sent.mono);
      // A pong after MISSED_PONG_MS is missed (counted once), and still a measured round trip.
      if (!wasLate && ms >= missAfter) {
        missed.push({ id, at: sent });
        missed.sort((a, b) => a.at.mono - b.at.mono);
      }
      const s: LatencySample = { id, at, ms };
      lat.push(s);
      pruneAll(at.mono);
      changed();
      return s;
    },
    checkMissed,
    connected(at) {
      const open = outs.length ? outs[outs.length - 1] : null;
      const wasUp = up;
      up = true;
      pending.clear();
      if (open && open.back == null) {
        open.back = at;
        emit({ type: 'back', at, downMs: Math.max(0, at.mono - open.lost.mono) });
      }
      if (!wasUp || open) changed();
    },
    disconnected(at) {
      pending.clear();
      if (!up) return;
      up = false;
      outs.push({ lost: at, back: null });
      pruneAll(at.mono);
      emit({ type: 'lost', at });
      changed();
    },
    idle() {
      pending.clear();
      if (!up) return;
      up = false;
      changed();
    },
    values(mono) {
      const sec = Math.floor(mono / 1000);
      const last = buckets[buckets.length - 1];
      if (last && last.sec === sec) last.n++;
      else {
        buckets.push({ sec, n: 1 });
        pruneAll(mono);
      }
    },
    isUp: () => up,
    latencies: () => lat,
    latest: () => (lat.length ? lat[lat.length - 1] : null),
    missedPongs: () => missed,
    outages: () => outs,
    summary(mono, win = windowMs) {
      const from = mono - win;
      const inWin = lat.filter((s) => s.at.mono >= from && s.at.mono <= mono).map((s) => s.ms);
      const nowSec = Math.floor(mono / 1000);
      let n = 0;
      for (const b of buckets) if (b.sec >= nowSec - VALUES_RATE_SECONDS && b.sec < nowSec) n += b.n;
      const open = outs.length && outs[outs.length - 1].back == null ? outs[outs.length - 1] : null;
      return {
        samples: inWin.length,
        medianMs: median(inWin),
        worstMs: worst(inWin),
        missed: missed.filter((m) => m.at.mono >= from && m.at.mono <= mono).length,
        disconnects: outs.filter((o) => o.lost.mono >= from && o.lost.mono <= mono).length,
        valuesPerSec: up ? n / VALUES_RATE_SECONDS : null,
        lostSince: open ? open.lost : null,
      };
    },
    version: () => ver,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    rebase(dt) {
      if (!Number.isFinite(dt) || dt === 0) return;
      // A ping's time is shared by its pending entry, its missed pong, and its late entry: move each object once.
      const moved = new Set<LinkTime>();
      const move = (t: LinkTime) => {
        if (moved.has(t)) return;
        moved.add(t);
        t.robot += dt;
      };
      for (const s of lat) move(s.at);
      for (const m of missed) move(m.at);
      for (const o of outs) {
        move(o.lost);
        if (o.back) move(o.back);
      }
      for (const t of pending.values()) move(t);
      for (const t of late.values()) move(t);
      changed();
    },
    reset() {
      lat = [];
      missed = [];
      outs = [];
      buckets = [];
      pending.clear();
      late.clear();
      up = false;
      changed();
    },
  };
  return stats;
}
