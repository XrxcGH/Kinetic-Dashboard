// The shared camera poller's schedule (amendment W14-c, the S3W13/G5 follow-up): src/widgets/special/CameraWidget.tsx
// keeps the schedule in its <camera-poller> block (no imports, no JSX), which this test cuts out, strips of its types
// (node:module stripTypeScriptTypes), and drives with fake timers, a fake document visibility, and a counting read.
// While the window is hidden nothing is read; when it shows again one read happens at once and then the normal
// schedule (LIVE_MS with a live view, else LIST_MS); the visibilitychange listener goes when the last view leaves.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'widgets', 'special', 'CameraWidget.tsx');
const src = fs.readFileSync(FILE, 'utf8');
const m = /\/\/ <camera-poller>[^\n]*\n([\s\S]*?)\/\/ <\/camera-poller>/.exec(src);
assert.ok(m, 'CameraWidget.tsx has no <camera-poller> block');
const block = m[1];
assert.doesNotMatch(block, /^\s*import\s/m, 'the <camera-poller> block must not import anything');
const js = stripTypeScriptTypes(block, { mode: 'strip' });
const P = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

/** A fake world: timers that run when told, a hidden flag, one listener set, and a read that counts. */
function world({ hidden = false } = {}) {
  const w = {
    now: 0,
    hidden,
    reads: 0,
    timers: new Map(),
    nextId: 1,
    listeners: new Set(),
    firsts: 0,
    lasts: 0,
  };
  const deps = {
    read: async () => {
      w.reads++;
    },
    isHidden: () => w.hidden,
    listen: (cb) => w.listeners.add(cb),
    unlisten: (cb) => w.listeners.delete(cb),
    setTimer: (cb, ms) => {
      const id = w.nextId++;
      w.timers.set(id, { at: w.now + ms, cb, ms });
      return id;
    },
    clearTimer: (id) => {
      if (id != null) w.timers.delete(id);
    },
    onFirstUser: () => w.firsts++,
    onLastUser: () => w.lasts++,
  };
  /** Moves the clock, running each timer that comes due (and the reads it starts) in order. */
  w.advance = async (ms) => {
    const end = w.now + ms;
    for (;;) {
      const due = [...w.timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      w.timers.delete(due[0]);
      w.now = due[1].at;
      due[1].cb();
      await flush();
    }
    w.now = end;
  };
  /** The delays of the timers waiting now. */
  w.pending = () => [...w.timers.values()].map((t) => t.ms);
  w.setHidden = async (h) => {
    w.hidden = h;
    for (const l of [...w.listeners]) l();
    await flush();
  };
  w.poller = P.createCameraPoller(deps);
  return w;
}

const flush = () => new Promise((r) => setImmediate(r));

test('the delay: none without a view or while hidden, LIVE_MS with a live view, else LIST_MS', () => {
  assert.equal(P.cameraPollDelay(0, 0, false), null);
  assert.equal(P.cameraPollDelay(1, 0, true), null);
  assert.equal(P.cameraPollDelay(2, 1, true), null);
  assert.equal(P.cameraPollDelay(1, 0, false), P.LIST_MS);
  assert.equal(P.cameraPollDelay(2, 1, false), P.LIVE_MS);
  assert.equal(P.LIVE_MS, 2000);
  assert.equal(P.LIST_MS, 15000);
});

test('visible: one read at the start, then every LIVE_MS for a live view', async () => {
  const w = world();
  const leave = w.poller.start(true);
  await flush();
  assert.equal(w.reads, 1);
  assert.deepEqual(w.pending(), [P.LIVE_MS]);
  await w.advance(P.LIVE_MS * 3);
  assert.equal(w.reads, 4);
  assert.equal(w.timers.size, 1);
  leave();
});

test('hidden: no list or live reads at all, however long', async () => {
  const w = world();
  const leave = w.poller.start(true);
  await flush();
  assert.equal(w.reads, 1);
  await w.setHidden(true);
  assert.equal(w.timers.size, 0, 'the timer stops while hidden');
  await w.advance(P.LIST_MS * 4);
  assert.equal(w.reads, 1);
  leave();
});

test('a view that starts while hidden reads nothing until the window shows', async () => {
  const w = world({ hidden: true });
  const leave = w.poller.start(false);
  await flush();
  assert.equal(w.reads, 0);
  assert.equal(w.timers.size, 0);
  await w.setHidden(false);
  assert.equal(w.reads, 1, 'one read at once when it shows');
  assert.deepEqual(w.pending(), [P.LIST_MS]);
  leave();
});

test('visible again: one read at once, then the normal schedule (no 15 s wait for the live counters)', async () => {
  const w = world();
  const leave = w.poller.start(true);
  await flush();
  await w.setHidden(true);
  await w.advance(60_000);
  assert.equal(w.reads, 1);
  await w.setHidden(false);
  assert.equal(w.reads, 2, 'read at once');
  assert.deepEqual(w.pending(), [P.LIVE_MS], 'then the live schedule, not LIST_MS');
  await w.advance(P.LIVE_MS);
  assert.equal(w.reads, 3);
  // a second visibility event while visible does not stack timers
  await w.setHidden(false);
  assert.equal(w.timers.size, 1);
  leave();
});

test('the last view leaving removes the listener and stops the timer; a live view leaving goes back to LIST_MS', async () => {
  const w = world();
  const a = w.poller.start(false);
  const b = w.poller.start(true);
  await flush();
  assert.equal(w.listeners.size, 1, 'one listener for every view');
  assert.equal(w.firsts, 1);
  assert.equal(w.poller.users, 2);
  assert.deepEqual(w.pending(), [P.LIVE_MS]);
  b();
  b(); // leaving twice counts once
  assert.equal(w.poller.liveUsers, 0);
  assert.deepEqual(w.pending(), [P.LIST_MS]);
  a();
  assert.equal(w.poller.users, 0);
  assert.equal(w.listeners.size, 0, 'the listener is removed with the last view');
  assert.equal(w.poller.listening, false);
  assert.equal(w.lasts, 1);
  assert.equal(w.timers.size, 0);
  const before = w.reads;
  await w.setHidden(true);
  await w.setHidden(false);
  await w.advance(P.LIST_MS * 2);
  assert.equal(w.reads, before, 'no reads after everyone left');
});

test('CameraWidget.tsx wires the poller to document.hidden and visibilitychange', () => {
  assert.match(src, /isHidden: \(\) => document\.hidden/);
  assert.match(src, /addEventListener\('visibilitychange', cb\)/);
  assert.match(src, /removeEventListener\('visibilitychange', cb\)/);
});
