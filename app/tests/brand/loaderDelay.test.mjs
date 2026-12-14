// The full loader's wait (src/components/brand/loaderTicker.ts createRevealGate, LOADER_DELAY_MS in markGeometry.ts,
// used by KineticMark.tsx): a full loader stays hidden, holding its box, for about 300 ms, so a short load never shows a
// half-drawn trace; work that finished during the wait shows at once; an unmounted loader never shows; the small
// loader and the busy buttons do not wait.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRevealGate } from '../../src/components/brand/loaderTicker.ts';
import { LOADER_DELAY_MS, SMALL_LOADER_MAX_PX } from '../../src/components/brand/markGeometry.ts';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');

function fakeTimers() {
  let next = 1;
  let now = 0;
  const timers = new Map();
  return {
    set: (fn, ms) => {
      const id = next++;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clear: (id) => timers.delete(id),
    pending: () => timers.size,
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
  };
}

test('full loaders wait about 300 ms; the small loader is 20 px and under', () => {
  assert.equal(LOADER_DELAY_MS, 300);
  assert.equal(SMALL_LOADER_MAX_PX, 20);
});

test('the gate shows the loader once, after the wait', () => {
  const t = fakeTimers();
  let shows = 0;
  const g = createRevealGate(LOADER_DELAY_MS, () => shows++, t.set, t.clear);
  assert.equal(g.shown(), false);
  t.advance(299);
  assert.equal(g.shown(), false, 'a load shorter than the wait never shows');
  assert.equal(shows, 0);
  t.advance(1);
  assert.equal(g.shown(), true);
  assert.equal(shows, 1);
  g.showNow();
  t.advance(1000);
  assert.equal(shows, 1, 'once');
});

test('work done during the wait shows at once; an unmounted loader never shows', () => {
  let t = fakeTimers();
  let shows = 0;
  let g = createRevealGate(LOADER_DELAY_MS, () => shows++, t.set, t.clear);
  t.advance(100);
  g.showNow();
  assert.equal(g.shown(), true);
  assert.equal(shows, 1);
  assert.equal(t.pending(), 0, 'its timer is gone');

  t = fakeTimers();
  shows = 0;
  g = createRevealGate(LOADER_DELAY_MS, () => shows++, t.set, t.clear);
  g.dispose();
  t.advance(1000);
  assert.equal(shows, 0);
  assert.equal(g.shown(), false);
});

test('no wait: shown from the start, with no timer', () => {
  const t = fakeTimers();
  let shows = 0;
  for (const ms of [0, -5]) {
    const g = createRevealGate(ms, () => shows++, t.set, t.clear);
    assert.equal(g.shown(), true);
  }
  assert.equal(shows, 0, 'the caller draws as usual');
  assert.equal(t.pending(), 0);
});

test('KineticMark: the full loader waits hidden in its own box; the small loader does not wait', () => {
  const src = read('src/components/brand/KineticMark.tsx');
  assert.match(src, /delayMs = LOADER_DELAY_MS/, 'the default wait');
  assert.match(src, /createRevealGate\(\s*delayRef\.current,/);
  assert.match(src, /if \(!gate\.shown\(\)\) svg\.style\.visibility = 'hidden';/, 'hidden, not removed: the box keeps its size');
  assert.match(src, /gate\.dispose\(\);/, 'the timer goes on unmount');
  // The small branch returns before the full loader (and its wait) is reached.
  const small = src.slice(src.indexOf('if (size <= SMALL_LOADER_MAX_PX) {'), src.indexOf('return <FullLoader'));
  assert.doesNotMatch(small, /delay|setTimeout|Gate/);
  // Reduced motion: no fade when it shows (the still mark, as before).
  assert.match(src, /if \(!mq\?\.matches\) svg\.animate\?\./);
});
