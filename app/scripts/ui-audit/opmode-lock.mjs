import { AsyncLocalStorage } from 'node:async_hooks';
import { pool, sleep } from './util.mjs';

/**
 * The OpMode lock (README, "One simulator, one OpMode at a time").  Every combo shares one simulator, and an OpMode
 * that runs on it changes what EVERY connected app shows: the Dashboard switches to its Testing tab (OpMode-driven tab
 * switching) and back to Setup when it stops, the status bar names the OpMode, and a Device Tester trip latches a
 * fault (the status bar's fault chip) in every app.  So results would depend on timing.  The lock is a reader-writer
 * lock with two holds:
 *   shared     each connected, idle combo holds it for one whole page visit (the page, its tabs, dialogs, and extras),
 *              so the robot state cannot change between two steps of a page (a tab picked, then typed into)
 *   exclusive  a visit that starts an OpMode (withOpModeLock) holds it alone: it waits for the page visits in flight to
 *              finish, and no page visit starts until it is done (requests are served in order, so a waiting
 *              exclusive request goes before every shared request after it)
 * A page visit that asks for the exclusive hold (the Device Tester inside the Hardware page) gives its own shared hold
 * up while it waits and gets it back afterwards (AsyncLocalStorage tells whose page visit asks; a nested exclusive
 * request just runs).  Each exclusive section ends a generation: every other combo reloads the app before its next page
 * (visitPage), so nothing from the OpMode run (a latched fault, a toast, a switched tab) shows in its later screens.
 * `owner` is any object with a `generation` number; the one that held the exclusive hold is brought up to date.
 */
function createOpModeLock() {
  let readers = 0;
  let writer = false;
  let generation = 0;
  const queue = []; // { kind: 'shared' | 'exclusive', grant }
  const pump = () => {
    while (queue.length) {
      const next = queue[0];
      if (next.kind === 'exclusive') {
        if (writer || readers) return;
        queue.shift();
        writer = true;
        next.grant();
        return;
      }
      if (writer) return;
      queue.shift();
      readers++;
      next.grant();
    }
  };
  /** Asks for a hold: `granted` resolves once it is held; `waiting` tells whether it has to wait for it. */
  const acquire = (kind) => {
    const entry = { kind };
    const granted = new Promise((grant) => {
      entry.grant = grant;
    });
    queue.push(entry);
    pump();
    return { granted, waiting: queue.includes(entry) };
  };
  const release = (kind) => {
    if (kind === 'exclusive') writer = false;
    else readers--;
    pump();
  };
  const holds = new AsyncLocalStorage();
  return {
    /** How many exclusive sections have ended. */
    get generation() {
      return generation;
    },
    /** Runs fn(page visit) under a shared hold for `owner`. */
    async shared(owner, fn) {
      await acquire('shared').granted;
      const hold = { owner, held: true, exclusive: false };
      try {
        return await holds.run(hold, fn);
      } finally {
        if (hold.held) release('shared');
      }
    },
    /**
     * Runs fn alone: no page visit of another combo runs meanwhile.  `idle` ({ pause, resume }, optional) is called
     * around the wait when the hold is not free at once (see withOpModeLock).
     */
    async exclusive(fn, idle) {
      const hold = holds.getStore();
      if (hold?.exclusive) return fn();
      if (hold?.held) {
        hold.held = false;
        release('shared');
      }
      const req = acquire('exclusive');
      if (req.waiting && idle) {
        await idle.pause().catch(() => {});
        try {
          await req.granted;
        } finally {
          await idle.resume().catch(() => {});
        }
      } else await req.granted;
      try {
        return await holds.run({ owner: hold?.owner, held: false, exclusive: true }, fn);
      } finally {
        generation++;
        if (hold?.owner) hold.owner.generation = generation;
        release('exclusive');
        if (hold) {
          await acquire('shared').granted;
          hold.held = true;
        }
      }
    },
  };
}
export const opModeLock = createOpModeLock();
/**
 * Runs `fn`, a visit that starts an OpMode on the shared simulator (simOp 'init' / 'start'), under the OpMode lock's
 * exclusive hold.  Every such visit must use it (the Device Tester, for example).
 * `page` (the combo's page) draws nothing while it waits for the hold, which can take minutes: other combos' page
 * visits run meanwhile, and every page of the audit browser draws through one software GPU (SwiftShader).  A waiting
 * page that stays on screen (the Dashboard's Mechanism view tab redraws on every simulator value) took most of it, and
 * the 3D Field visit of the combo that held the shared hold slowed to a few frames a second, so its steps timed out.
 * On a hardware GPU the same pages all run at 60 frames a second.  The page is hidden, not frozen: a frozen page loses
 * its dev server connection, and Vite reloads it when it wakes.
 */
export const withOpModeLock = (fn, page) => opModeLock.exclusive(fn, page ? hiddenWhileWaiting(page) : undefined);
/** Hides everything on a page (no painting; scripts and the connection keep running) until resume(). */
function hiddenWhileWaiting(page) {
  return {
    pause: () =>
      page.evaluate(() => {
        const st = document.createElement('style');
        st.id = '__audit-opmode-wait';
        st.textContent = '* { visibility: hidden !important; }';
        document.head.append(st);
      }),
    resume: () => page.evaluate(() => document.getElementById('__audit-opmode-wait')?.remove()),
  };
}

/**
 * --self-test-lock: three made-up workers (the pool) run combos of page visits through the OpMode lock, two of them with
 * an exclusive section inside a page (like the Device Tester inside Hardware), and one of them nested twice.  Prints one
 * JSON line: the trace of events ({ t, who, ev }) and each combo's reloads, for tests/uiAuditOpModeLock.test.mjs.
 */
export async function selfTestLock() {
  const lock = createOpModeLock();
  const trace = [];
  const t0 = Date.now();
  const ev = (who, e) => trace.push({ t: Date.now() - t0, who, ev: e });
  const combos = [
    { id: 'A', pages: [['dash', 60], ['hw', 30, 'x'], ['settings', 20]] },
    { id: 'B', pages: [['dash', 80], ['logs', 40], ['settings', 20]] },
    { id: 'C', pages: [['hw', 10, 'x2'], ['settings', 50]] },
    { id: 'D', pages: [['dash', 30], ['hw', 20]] },
  ];
  const reloads = {};
  await pool(
    combos.map((c) => ({ ...c, label: c.id })),
    3,
    async (c) => {
      const holder = { generation: lock.generation };
      reloads[c.id] = 0;
      for (const [name, ms, x] of c.pages) {
        await lock.shared(holder, async () => {
          if (holder.generation !== lock.generation) {
            holder.generation = lock.generation;
            reloads[c.id]++;
          }
          ev(c.id, `shared+ ${name}`);
          await sleep(ms / 2);
          if (x)
            await lock.exclusive(async () => {
              ev(c.id, 'exclusive+');
              await sleep(40);
              if (x === 'x2') await lock.exclusive(() => sleep(5)); // nested: just runs
              ev(c.id, 'exclusive-');
            });
          await sleep(ms / 2);
          ev(c.id, `shared- ${name}`);
        });
      }
    },
  );
  console.log(JSON.stringify({ trace, reloads, generation: lock.generation }));
}
