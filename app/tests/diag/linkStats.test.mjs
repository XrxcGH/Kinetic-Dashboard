// The laptop link record (DIAGNOSTICS plan T8, src/robot/linkStats.ts): round trips per pong, missed pongs after 2 s
// (and a late pong counted once), lost and restored links in wall and robot time with their events, values messages
// per second, the 10-minute window (older entries drop off), median and worst, reset, and the subscription.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createLinkStats,
  LINK_LATENCY_KEY,
  LINK_LATENCY_LABEL,
  LINK_WINDOW_MS,
  MISSED_PONG_MS,
  median,
  worst,
} from '../../src/robot/linkStats.ts';

/** A moment on the three clocks: mono ms, wall = mono + 1e12, robot seconds = mono / 1000 + 100. */
const at = (mono) => ({ mono, wall: 1_000_000_000_000 + mono, robot: mono / 1000 + 100 });

test('constants: the reserved history key, the series label, and the defaults', () => {
  assert.equal(LINK_LATENCY_KEY, '$link/latencyMs');
  assert.ok(LINK_LATENCY_KEY.startsWith('$'), 'never a topic name');
  assert.equal(LINK_LATENCY_LABEL, 'Laptop link (ms)');
  assert.equal(LINK_WINDOW_MS, 600_000);
  assert.equal(MISSED_PONG_MS, 2000);
});

test('median and worst', () => {
  assert.equal(median([]), null);
  assert.equal(worst([]), null);
  assert.equal(median([5]), 5);
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([1, NaN, 3]), 2);
  assert.equal(worst([3, 12, 7]), 12);
  assert.equal(worst([NaN, -1]), -1);
});

test('a pong gives one round trip; an unknown pong gives none', () => {
  const s = createLinkStats();
  s.connected(at(0));
  s.ping(1, at(1000));
  const r = s.pong(1, at(1012));
  assert.equal(r.ms, 12);
  assert.equal(r.id, 1);
  assert.equal(r.at.robot, 101.012);
  assert.equal(s.latest(), r);
  assert.equal(s.pong(1, at(1013)), null, 'the same pong twice counts once');
  assert.equal(s.pong(99, at(1014)), null);
  assert.equal(s.latencies().length, 1);
});

test('a ping without a pong for 2 s is missed, counted once; a late pong is still a round trip', () => {
  const s = createLinkStats();
  s.connected(at(0));
  s.ping(1, at(1000));
  assert.deepEqual(s.checkMissed(2999), [], 'not yet at 1.999 s');
  const missed = s.checkMissed(3000);
  assert.equal(missed.length, 1);
  assert.equal(missed[0].id, 1);
  assert.equal(missed[0].at.mono, 1000, 'the tick sits at the ping');
  assert.deepEqual(s.checkMissed(5000), [], 'counted once');
  const late = s.pong(1, at(3500));
  assert.equal(late.ms, 2500);
  assert.equal(s.missedPongs().length, 1, 'the late pong does not count it again');
  // the next ping also checks the pending ones
  s.ping(2, at(4000));
  s.ping(3, at(6100));
  assert.deepEqual(s.missedPongs().map((m) => m.id), [1, 2]);
  // a pong that arrives after 2 s before anything checked is missed too, once
  s.ping(4, at(10_000));
  s.pong(4, at(12_500));
  assert.deepEqual(s.missedPongs().map((m) => m.id), [1, 2, 3, 4], 'ping 3 went unanswered too (checked by ping 4)');
  const sum = s.summary(12_500);
  assert.equal(sum.missed, 4);
});

test('lost and restored links: spans in wall and robot time, events, and no outage for the app closing the link', () => {
  const s = createLinkStats();
  const events = [];
  s.onEvent((e) => events.push(e));
  s.disconnected(at(0));
  assert.equal(s.outages().length, 0, 'never up: nothing lost');
  s.connected(at(1000));
  assert.equal(events.length, 0, 'the first connection is not a link back');
  s.ping(1, at(1500));
  s.disconnected(at(2000));
  assert.equal(s.isUp(), false);
  assert.equal(s.outages().length, 1);
  assert.deepEqual(s.outages()[0].lost, at(2000));
  assert.equal(s.outages()[0].back, null);
  assert.equal(s.summary(2500).lostSince.wall, at(2000).wall);
  assert.deepEqual(s.checkMissed(10_000), [], 'pings pending at the loss are not missed pongs');
  s.disconnected(at(3000));
  assert.equal(s.outages().length, 1, 'a failed reconnect is the same loss');
  s.connected(at(5200));
  assert.deepEqual(s.outages()[0].back, at(5200));
  assert.equal(s.summary(5300).lostSince, null);
  assert.deepEqual(events.map((e) => e.type), ['lost', 'back']);
  assert.equal(events[1].downMs, 3200);
  assert.equal(events[0].at.robot, 102);
  // the app closes it (Disconnect, replay): not a lost link, and a later connection is not "back"
  s.idle();
  assert.equal(s.isUp(), false);
  s.connected(at(9000));
  assert.equal(s.outages().length, 1);
  assert.equal(events.length, 2);
  assert.equal(s.summary(9000).disconnects, 1);
});

test('values messages per second over the last 5 whole seconds, only while the link is up', () => {
  const s = createLinkStats();
  assert.equal(s.summary(0).valuesPerSec, null);
  s.connected(at(0));
  for (let t = 0; t < 6000; t += 20) s.values(t); // 50 per second
  assert.equal(s.summary(6000).valuesPerSec, 50);
  assert.equal(s.summary(6500).valuesPerSec, 50, 'the current partial second is left out');
  assert.equal(s.summary(20_000).valuesPerSec, 0, 'nothing recent');
  s.disconnected(at(20_000));
  assert.equal(s.summary(20_000).valuesPerSec, null);
});

test('the 10-minute window: older round trips, missed pongs, and closed outages drop off (the ring wraps)', () => {
  const s = createLinkStats();
  s.connected(at(0));
  let id = 0;
  // 11 minutes of pings once a second, each answered in (id % 7) ms; every 60th unanswered
  for (let t = 0; t <= 11 * 60_000; t += 1000) {
    id++;
    s.ping(id, at(t));
    if (id % 60 !== 0) s.pong(id, at(t + (id % 7)));
  }
  const lat = s.latencies();
  assert.ok(lat[0].at.mono >= 11 * 60_000 - LINK_WINDOW_MS, 'nothing older than 10 minutes');
  assert.ok(lat.length <= 601 && lat.length >= 580, `about 10 minutes at 1 Hz (${lat.length})`);
  assert.ok(s.missedPongs().every((m) => m.at.mono >= 11 * 60_000 - LINK_WINDOW_MS - 2000));
  // a capped record keeps the newest
  const small = createLinkStats({ cap: 5 });
  small.connected(at(0));
  for (let i = 1; i <= 8; i++) {
    small.ping(i, at(i * 10));
    small.pong(i, at(i * 10 + i));
  }
  assert.deepEqual(small.latencies().map((x) => x.ms), [4, 5, 6, 7, 8]);
  // an old closed outage drops off; an open one stays
  const o = createLinkStats();
  o.connected(at(0));
  o.disconnected(at(1000));
  o.connected(at(2000));
  o.ping(1, at(LINK_WINDOW_MS + 5000));
  o.pong(1, at(LINK_WINDOW_MS + 5001));
  assert.equal(o.outages().length, 0);
  o.disconnected(at(LINK_WINDOW_MS + 6000));
  o.ping(2, at(3 * LINK_WINDOW_MS)); // not up: still pending-checked, the outage stays open
  assert.equal(o.outages().length, 1);
});

test('summary: median and worst in the window only', () => {
  const s = createLinkStats();
  s.connected(at(0));
  const ms = [4, 6, 5, 40, 3];
  ms.forEach((m, i) => {
    s.ping(i + 1, at(i * 60_000));
    s.pong(i + 1, at(i * 60_000 + m));
  });
  const all = s.summary(4 * 60_000 + 10, 10 * 60_000);
  assert.equal(all.samples, 5);
  assert.equal(all.medianMs, 5);
  assert.equal(all.worstMs, 40);
  const last2 = s.summary(4 * 60_000 + 10, 2 * 60_000 + 100);
  assert.equal(last2.samples, 3, 'minutes 2, 3, and 4');
  assert.equal(last2.medianMs, 5);
  assert.equal(last2.worstMs, 40);
  const lastMin = s.summary(4 * 60_000 + 10, 30_000);
  assert.equal(lastMin.worstMs, 3);
});

test('subscribe and version follow every change; reset forgets everything', () => {
  const s = createLinkStats();
  let calls = 0;
  const off = s.subscribe(() => calls++);
  const v0 = s.version();
  s.connected(at(0));
  s.ping(1, at(10));
  s.pong(1, at(15));
  assert.ok(s.version() > v0);
  assert.equal(calls, 2, 'connected and pong (a ping alone changes nothing visible)');
  s.values(20);
  assert.equal(calls, 2, 'values messages do not re-render (the next pong does)');
  off();
  s.reset();
  assert.equal(calls, 2);
  assert.equal(s.latencies().length, 0);
  assert.equal(s.outages().length, 0);
  assert.equal(s.isUp(), false);
});
