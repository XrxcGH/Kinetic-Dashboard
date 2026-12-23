// When a robot that is still "connected" has gone silent.  A robot that loses power or drives out of Wi-Fi range does
// not close its socket, so the only sign is that nothing arrives any more.  The robot store (robot/store.ts) asks for a
// pong every second (linkStats.ts), so a healthy link is never quiet for much more than a second, whatever the robot
// does: its server answers from its own threads, also while an OpMode is slow in INIT.
//
//   ok      something arrived a moment ago
//   quiet   nothing for QUIET_MS: "Not responding", and the values are old.  One message of any kind ends it.
//   lost    nothing for LOST_MS: the store closes the socket and reconnects as after any lost link
//
// Only time the app watched counts.  A look that comes late (the laptop slept, the window was hidden and its timers
// throttled, a debugger paused the page) adds at most MAX_LOOK_MS: what arrived meanwhile is still waiting to be read.
//
// Pure: no imports, no DOM, no timers.  Every time is performance.now() ms.

/** The 1 s between pings, plus 1.5 s for a Wi-Fi scan or a few lost packets. */
export const QUIET_MS = 2500;
/**
 * A lost packet is sent again after about 0.3, 0.9, 2.1, and 4.5 s, then only after 9 s.  A link that comes back by the
 * fourth try carries on; after that, a new connection is faster than waiting.
 */
export const LOST_MS = 6000;
/** How often the store looks. */
export const LOOK_MS = 250;
/** The most one look can add: a hidden window's timers run once a second. */
export const MAX_LOOK_MS = 1000;

export type Hearing = 'ok' | 'quiet' | 'lost';

export interface Silence {
  /** Something arrived (or a connection opened) at `now`. */
  heard(now: number): void;
  /** One look at `now`. */
  look(now: number): Hearing;
}

export function createSilence(): Silence {
  let silentMs = 0;
  /** Silence is counted up to here. */
  let upTo = 0;
  return {
    heard(now) {
      silentMs = 0;
      upTo = now;
    },
    look(now) {
      silentMs += Math.min(Math.max(0, now - upTo), MAX_LOOK_MS);
      upTo = now;
      return silentMs >= LOST_MS ? 'lost' : silentMs >= QUIET_MS ? 'quiet' : 'ok';
    },
  };
}
