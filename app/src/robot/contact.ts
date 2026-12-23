// When the robot last told Kinetic each thing it shows, so a value from a lost connection never reads as live
// (dashboard/WidgetFrame.tsx marks the card) and the connection bar can say when it last heard from the robot.
//
// A value stays true while the link is up, even when the robot does not send it again (the server sends a topic only
// when it changes).  So the age of an old value runs from the last message of the connection it came from, not from the
// moment that one value last changed, and every card that went old together shows the same age.  After a reconnect a
// value counts as live again once the robot sends it, not before.
//
// Pure: no imports, no DOM, no timers.  Every time is performance.now() ms, passed in by the caller, so a change of the
// laptop's clock never moves an age.  The robot store (robot/store.ts) owns the one instance and feeds it from the live
// connection only: a replay clears it.

/** Stamps of the messages that are not topics. */
export const ANY_VALUES = '#values';
export const TELEMETRY = '#telemetry';
export const LOGS = '#logs';
export const TUNABLES = '#tunables';
/** The OpMode in INIT or running (what the match timer counts); forgotten once none is. */
export const OPMODE = '#opMode';

/** How many lost links are remembered (a value older than all of them reads as old as the oldest one kept). */
const MAX_LOSSES = 500;

export interface Contact {
  /** A message from Kinetic on `host` arrived at `now`. */
  message(host: string, now: number): void;
  /** The time of the last message: what stamp() takes for the values it carried. */
  at(): number;
  /** These names are as fresh as the message that arrived at `at`. */
  stamp(names: Iterable<string>, at: number): void;
  /** The robot says that this is over, so nothing of it can grow old. */
  forget(name: string): void;
  /** Still connected, but the robot went silent: everything is old until the next message. */
  silent(): void;
  /** The connection ended, for whatever reason.  Nothing happens when nothing arrived since the last time. */
  lost(): void;
  /** The robot's values were cleared (a replay starts or ends).  The last contact is kept. */
  reset(): void;
  /**
   * When the newest of `names` was last known to be true, or null while one of them is live (or none ever arrived):
   * the last message of the connection it came from (of this one, while it is silent).
   */
  oldSince(names: readonly string[]): number | null;
  /** When Kinetic on `host` last sent anything, or null when it has not since the app opened. */
  last(host: string): number | null;
}

export function createContact(): Contact {
  const stamps = new Map<string, number>();
  const hosts = new Map<string, number>();
  /** The last message before each lost link, oldest first. */
  let losses: number[] = [];
  let lastAt = 0;
  let open = false;
  let quiet = false;

  return {
    message(host, now) {
      lastAt = now;
      open = true;
      quiet = false;
      hosts.set(host, now);
    },
    at: () => lastAt,
    stamp(names, at) {
      for (const n of names) stamps.set(n, at);
    },
    forget(name) {
      stamps.delete(name);
    },
    silent() {
      quiet = open;
    },
    lost() {
      if (!open) return;
      open = false;
      quiet = false;
      losses.push(lastAt);
      if (losses.length > MAX_LOSSES) losses = losses.slice(-MAX_LOSSES);
    },
    reset() {
      stamps.clear();
      losses = [];
      open = false;
      quiet = false;
    },
    oldSince(names) {
      if (!losses.length && !quiet) return null;
      let newest: number | null = null;
      for (const n of names) {
        const at = stamps.get(n);
        if (at === undefined) continue;
        const end = losses.find((l) => l >= at);
        if (end === undefined) return quiet ? lastAt : null;
        if (newest === null || end > newest) newest = end;
      }
      return newest;
    },
    last: (host) => hosts.get(host) ?? null,
  };
}
