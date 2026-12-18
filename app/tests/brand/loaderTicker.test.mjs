// The loaders' shared frame loop (src/components/brand/loaderTicker.ts): one requested frame however many loaders run,
// none once the last stops (a loader that settles, or unmounts), and the seconds between frames.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTicker } from '../../src/components/brand/loaderTicker.ts';

function fakeClock() {
  let next = 1;
  let t = 0;
  const pending = new Map();
  return {
    raf: (cb) => {
      const id = next++;
      pending.set(id, cb);
      return id;
    },
    caf: (id) => pending.delete(id),
    now: () => t,
    pending: () => pending.size,
    /** Runs the requested frames at t + ms. */
    frame(ms) {
      t += ms;
      const cbs = [...pending.values()];
      pending.clear();
      for (const cb of cbs) cb(t);
    },
  };
}

test('one frame loop for every loader, with dt in seconds', () => {
  const c = fakeClock();
  const tk = createTicker(c.raf, c.caf, c.now);
  const seen = [];
  const stopA = tk.add((dt) => (seen.push(['a', dt]), true));
  tk.add((dt) => (seen.push(['b', dt]), true));
  assert.equal(c.pending(), 1);
  c.frame(16);
  assert.deepEqual(seen, [
    ['a', 0.016],
    ['b', 0.016],
  ]);
  assert.equal(c.pending(), 1);
  stopA();
  stopA();
  c.frame(20);
  assert.deepEqual(seen.at(-1), ['b', 0.02]);
  assert.equal(tk.size(), 1);
});

test('a loader that returns false gets no more frames, and the loop stops with the last one', () => {
  const c = fakeClock();
  const tk = createTicker(c.raf, c.caf, c.now);
  let n = 0;
  tk.add(() => ++n < 3);
  c.frame(16);
  c.frame(16);
  c.frame(16);
  assert.equal(n, 3);
  assert.equal(tk.size(), 0);
  assert.equal(c.pending(), 0);
  assert.equal(tk.running(), false);
});

test('removing the last loader (unmount) cancels the requested frame at once', () => {
  const c = fakeClock();
  const tk = createTicker(c.raf, c.caf, c.now);
  const stop = tk.add(() => true);
  assert.equal(tk.running(), true);
  stop();
  assert.equal(c.pending(), 0);
  assert.equal(tk.running(), false);
  // A new loader starts the loop again, timing from now.
  let dt = -1;
  tk.add((d) => ((dt = d), true));
  c.frame(30);
  assert.equal(dt, 0.03);
});
