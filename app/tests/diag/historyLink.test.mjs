// robot/history.ts for the laptop link (DIAGNOSTICS plan T8): pushSample(..., advance = false) never moves
// latestTime(); a 1 Hz series keeps its last 10 minutes (it is trimmed, never wiped); a robot that restarts its clock
// moves the right edge back and drops the old clock's samples; shiftSeries moves one series onto the new clock; and
// linkStats.rebase moves the link record's robot times the same way.
// Run: npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { clearHistory, endAfter, endValues, getSeries, latestTime, pushSample, shiftSeries } from '../../src/robot/history.ts';
import { createLinkStats } from '../../src/robot/linkStats.ts';

beforeEach(() => clearHistory());

test('advance = false keeps latestTime(); the default moves it', () => {
  pushSample('Robot/Battery', 100, 12.5);
  assert.equal(latestTime(), 100);
  pushSample('$link/latencyMs', 104, 7, false);
  assert.equal(latestTime(), 100, 'the laptop series does not move the right edge');
  assert.deepEqual(getSeries('$link/latencyMs').v, [7]);
  pushSample('Robot/Battery', 101, 12.4);
  assert.equal(latestTime(), 101);
});

test('a 1 Hz series keeps 10 minutes and is trimmed, never wiped', () => {
  for (let t = 0; t <= 1500; t++) {
    pushSample('slow', t, t);
    const s = getSeries('slow');
    assert.ok(s.t.length >= Math.min(t + 1, 601), `at ${t} s it still has the last 10 minutes (${s.t.length})`);
  }
  const s = getSeries('slow');
  assert.ok(s.t[0] >= 1500 - 660 && s.t[0] <= 1500 - 600);
});

test('a value held for longer than the history is kept survives the trim', () => {
  pushSample('target', 0, 20);
  pushSample('target', 5, 30);
  pushSample('target', 900, 80);
  assert.deepEqual(getSeries('target'), { t: [5, 900], v: [30, 80] }, 'the value held into the kept time stays');
});

test('endValues: the last value is known up to the newest robot time, once; no sample is added', () => {
  pushSample('a', 10, 1);
  pushSample('b', 12, 1);
  pushSample('$link/latencyMs', 11, 5, false);
  endValues();
  endValues();
  const a = getSeries('a');
  assert.deepEqual([a.t, a.v, a.ends], [[10], [1], [12]]);
  assert.equal(endAfter(a, 0), 12);
  assert.equal(getSeries('$link/latencyMs').ends, undefined);
  pushSample('a', 20, 2);
  assert.equal(endAfter(a, 0), 12);
  assert.equal(endAfter(a, 1), null, 'the new value stands');
  pushSample('a', 1, 3);
  assert.equal(getSeries('a').ends, undefined, 'a restarted clock starts over');
});

test('a robot clock restart moves the right edge back and drops the old clock’s samples', () => {
  for (let t = 1000; t <= 1010; t++) {
    pushSample('a', t, 1);
    pushSample('b', t, 2);
  }
  pushSample('$link/latencyMs', 1009, 5, false);
  assert.equal(latestTime(), 1010);
  // the store moves the link series onto the new clock (dt = -1000 s) before the first new robot sample
  shiftSeries('$link/latencyMs', -1000);
  assert.deepEqual(getSeries('$link/latencyMs').t, [9]);
  pushSample('a', 12, 1);
  assert.equal(latestTime(), 12, 'the right edge follows the new clock at once');
  assert.deepEqual(getSeries('a').t, [12]);
  assert.equal(getSeries('b').t.length, 0, 'a series still on the old clock starts over');
  assert.deepEqual(getSeries('$link/latencyMs').t, [9], 'the moved laptop series keeps its samples');
  // a small step back (loop-rate samples inside one batch) is not a restart
  pushSample('a', 13, 1);
  pushSample('c', 11, 1);
  assert.equal(latestTime(), 13);
  assert.deepEqual(getSeries('a').t, [12, 13]);
});

test('a sample a few ms out of order goes in its place; the series keeps its history', () => {
  clearHistory();
  for (const t of [100, 100.02, 100.04, 100.06]) pushSample('fast', t, t);
  // the next batch starts 30 ms before the last sample of the one before (overlapping batches)
  pushSample('fast', 100.03, 1);
  pushSample('fast', 100.08, 2);
  assert.deepEqual(getSeries('fast').t, [100, 100.02, 100.03, 100.04, 100.06, 100.08]);
  assert.deepEqual(getSeries('fast').v, [100, 100.02, 1, 100.04, 100.06, 2]);
  assert.equal(latestTime(), 100.08);
});

test('shiftSeries ignores a missing series and a zero or broken shift', () => {
  shiftSeries('nothing', 5);
  pushSample('x', 1, 1);
  shiftSeries('x', 0);
  shiftSeries('x', NaN);
  assert.deepEqual(getSeries('x').t, [1]);
});

test('linkStats.rebase moves every robot time (round trips, missed pongs, outages) and nothing else', () => {
  const at = (mono, robot) => ({ mono, wall: 1e12 + mono, robot });
  const s = createLinkStats();
  s.connected(at(0, 500));
  s.ping(1, at(1000, 501));
  s.pong(1, at(1010, 501.01));
  s.ping(2, at(2000, 502));
  s.checkMissed(4500);
  s.disconnected(at(5000, 505));
  s.connected(at(9000, 509));
  const v = s.version();
  s.rebase(-490);
  assert.ok(s.version() > v);
  assert.ok(Math.abs(s.latencies()[0].at.robot - 11.01) < 1e-9);
  assert.equal(s.latencies()[0].at.mono, 1010, 'mono and wall stay');
  assert.equal(s.missedPongs()[0].at.robot, 12);
  assert.equal(s.outages()[0].lost.robot, 15);
  assert.equal(s.outages()[0].back.robot, 19);
  s.rebase(0);
  assert.equal(s.outages()[0].lost.robot, 15);
});
