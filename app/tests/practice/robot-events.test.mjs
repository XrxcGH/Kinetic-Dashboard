// Robot-reported game counts (7b S10a, PRACTICE-MATCH-SPEC §3 and §4.12): discovery of the scoreCount, launchCount, and
// heldCount topics and gauges, the pure counter diff (decreases ignored and logged once), the held readout, and a replay
// of the synthetic recording fixtures/practice/robot-events.jsonl (hello.robot.sim false, so a page offers Confirm and
// Dismiss; the C5 replay fixture of the item 7b plan).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSeason } from '../../shared/season.ts';
import { counterDeltas } from '../../src/practice/score.ts';
import {
  diffRobotCounts,
  discoverRobotCounts,
  gaugeTotals,
  heldReadout,
  heldTotal,
  newRobotCountState,
  possessionLimit,
  resetRobotCounts,
} from '../../src/practice/robotEvents.ts';
import { biobuzzPack, ultimateGoalPack } from './packs.mjs';

function topics(rows) {
  const out = {};
  for (const [name, meta, type = 'double'] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

const T = topics([
  ['Score/Tips', { role: 'scoreCount', achievement: 'hiveTip', alliance: 'red' }],
  ['Score/NoId', { role: 'scoreCount' }],
  ['Score/Cell', { achievement: 'cellLeftover' }],
  ['Intake/Held', { role: 'heldCount', element: 'pollen' }],
  ['Launcher/Count', { role: 'launchCount' }],
  ['Shooter/Shots', undefined],
  ['Score/Text', { role: 'scoreCount', achievement: 'hiveTip' }, 'string'],
  ['Robot/Battery', { role: 'batteryVolts' }],
]);

// ------------------------------------------------------------------------------------------------ discovery

test('discoverRobotCounts: kinds from roles and meta, sorted by name; a scoreCount needs an achievement', () => {
  const d = discoverRobotCounts(T);
  assert.deepEqual(d.counts, [
    { name: 'Intake/Held', kind: 'held', element: 'pollen' },
    { name: 'Launcher/Count', kind: 'launch' },
    { name: 'Score/Cell', kind: 'gauge', achievement: 'cellLeftover' },
    { name: 'Score/Tips', kind: 'score', achievement: 'hiveTip', alliance: 'red' },
  ]);
  assert.deepEqual(d.missingAchievement, ['Score/NoId']);
});

test('discoverRobotCounts: Shooter/Shots is the launch count only when no topic has the role', () => {
  const legacy = topics([['Shooter/Shots', { group: 'Shooter' }], ['Shooter/VelocityTps', undefined]]);
  assert.deepEqual(discoverRobotCounts(legacy).counts, [{ name: 'Shooter/Shots', kind: 'launch' }]);
  // a gauge meta on the older name does not make it a gauge too
  const both = topics([['Shooter/Shots', { achievement: 'cellLeftover' }]]);
  assert.deepEqual(discoverRobotCounts(both).counts, [{ name: 'Shooter/Shots', kind: 'launch' }]);
  // an older name that has another count role keeps that role
  const held = topics([['Shooter/Shots', { role: 'heldCount' }]]);
  assert.deepEqual(discoverRobotCounts(held).counts, [{ name: 'Shooter/Shots', kind: 'held' }]);
  assert.deepEqual(discoverRobotCounts({}).counts, []);
  assert.deepEqual(discoverRobotCounts(topics([['Shooter/Shots', undefined, 'string']])).counts, []);
});

test('discoverRobotCounts: an alliance other than red or blue is dropped, blank ids are missing', () => {
  const d = discoverRobotCounts(topics([
    ['A', { role: 'scoreCount', achievement: 'tip', alliance: 'green' }],
    ['B', { role: 'scoreCount', achievement: '  ' }],
    ['C', { role: 'launchCount', element: '' }],
  ]));
  assert.deepEqual(d.counts, [{ name: 'A', kind: 'score', achievement: 'tip' }, { name: 'C', kind: 'launch' }]);
  assert.deepEqual(d.missingAchievement, ['B']);
});

// ------------------------------------------------------------------------------------------------ diff

const C = discoverRobotCounts(T).counts;

test('diffRobotCounts after an OpMode start: counters count from 0; rises are events with the delta', () => {
  let s = resetRobotCounts(newRobotCountState());
  let r = diffRobotCounts(s, C, { 'Score/Tips': 0, 'Launcher/Count': 0 }, 100);
  assert.deepEqual(r.events, []);
  s = r.state;
  r = diffRobotCounts(s, C, { 'Score/Tips': 2, 'Launcher/Count': 1, 'Robot/Battery': 12 }, 200);
  assert.deepEqual(r.events, [
    { kind: 'launch', topic: 'Launcher/Count', delta: 1, value: 1, ts: 200 },
    { kind: 'score', topic: 'Score/Tips', achievement: 'hiveTip', alliance: 'red', delta: 2, value: 2, ts: 200 },
  ]);
  assert.deepEqual(r.logs, []);
  // the first value after a reset counts from 0 even without a 0 sample
  r = diffRobotCounts(resetRobotCounts(newRobotCountState()), C, { 'Score/Tips': 1 }, 5);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].delta, 1);
});

test('diffRobotCounts on a running robot: the first value is the baseline, so old counts are never new', () => {
  let r = diffRobotCounts(newRobotCountState(), C, { 'Score/Tips': 3, 'Launcher/Count': 7 }, 0);
  assert.deepEqual(r.events, []);
  r = diffRobotCounts(r.state, C, { 'Score/Tips': 4 }, 10);
  assert.deepEqual(r.events.map((e) => [e.topic, e.delta, e.value]), [['Score/Tips', 1, 4]]);
});

test('diffRobotCounts: a decrease is ignored and logged once per topic until the next reset', () => {
  let s = resetRobotCounts(newRobotCountState());
  s = diffRobotCounts(s, C, { 'Score/Tips': 3 }, 1).state;
  let r = diffRobotCounts(s, C, { 'Score/Tips': 1 }, 2);
  assert.deepEqual(r.events, []);
  assert.equal(r.logs.length, 1);
  assert.match(r.logs[0], /^Score\/Tips went down from 3 to 1\. Kinetic ignores the decrease: a scoreCount topic/);
  r = diffRobotCounts(r.state, C, { 'Score/Tips': 0 }, 3);
  assert.deepEqual(r.logs, [], 'logged once');
  r = diffRobotCounts(r.state, C, { 'Score/Tips': 3 }, 4);
  assert.deepEqual(r.events, [], 'back to the highest value is not a rise');
  r = diffRobotCounts(r.state, C, { 'Score/Tips': 4 }, 5);
  assert.equal(r.events[0].delta, 1);
  // after a reset the counter starts over and a new decrease is logged again
  s = resetRobotCounts(r.state);
  s = diffRobotCounts(s, C, { 'Launcher/Count': 2 }, 6).state;
  r = diffRobotCounts(s, C, { 'Launcher/Count': 1 }, 7);
  assert.match(r.logs[0], /a launchCount topic/);
});

test('diffRobotCounts: held and gauge values are kept, never events; non-numbers are skipped; the input is unchanged', () => {
  const s0 = resetRobotCounts(newRobotCountState());
  const frozen = JSON.stringify(s0);
  const r = diffRobotCounts(s0, C, { 'Intake/Held': 3, 'Score/Cell': 5, 'Score/Tips': 'x', 'Launcher/Count': Number.NaN }, 1);
  assert.deepEqual(r.events, []);
  assert.deepEqual(r.state.last, { 'Intake/Held': 3, 'Score/Cell': 5 });
  assert.deepEqual(r.state.high, {});
  assert.equal(JSON.stringify(s0), frozen);
  // a reset keeps the held and gauge values
  assert.deepEqual(resetRobotCounts(r.state).last, r.state.last);
});

// ------------------------------------------------------------------------------------------------ readouts

test('gaugeTotals and heldTotal', () => {
  const counts = discoverRobotCounts(topics([
    ['G1', { achievement: 'cellLeftover' }],
    ['G2', { achievement: 'cellLeftover' }],
    ['H1', { role: 'heldCount', element: 'pollen' }],
    ['H2', { role: 'heldCount', element: 'other' }],
    ['H3', { role: 'heldCount' }],
  ])).counts;
  let s = newRobotCountState();
  assert.deepEqual(gaugeTotals(s, counts), {});
  assert.equal(heldTotal(s, counts), undefined);
  s = diffRobotCounts(s, counts, { G1: 2, G2: 1, H1: 1, H2: 2, H3: 1 }, 0).state;
  assert.deepEqual(gaugeTotals(s, counts), { cellLeftover: 3 });
  assert.equal(heldTotal(s, counts), 4);
  assert.equal(heldTotal(s, counts, ['pollen', 'nectar']), 2, 'H2 names another element; H3 names none');
});

test('possessionLimit and heldReadout: "Held 3 of 4 (G407)", in words above the limit', () => {
  const pack = validateSeason(biobuzzPack()).pack;
  const limit = possessionLimit(pack);
  assert.deepEqual(limit, { rule: 'G407', max: 4, elements: ['pollen', 'nectar'] });
  assert.deepEqual(possessionLimit(validateSeason(ultimateGoalPack()).pack), { rule: 'GS6', max: 3, elements: ['ring'] });
  assert.equal(possessionLimit(null), null);
  assert.deepEqual(heldReadout(3, limit), { text: 'Held 3 of 4 (G407)', over: false });
  assert.deepEqual(heldReadout(4, limit), { text: 'Held 4 of 4 (G407)', over: false });
  assert.deepEqual(heldReadout(5, limit), { text: 'Held 5 of 4 (G407), risk of G407', over: true });
  assert.deepEqual(heldReadout(2.5, null), { text: 'Held 2.5', over: false });
  assert.deepEqual(heldReadout(undefined, limit), { text: 'Held: no data', over: false });
});

// ------------------------------------------------------------------------------------------------ replay fixture

test('the robot-events recording replays to the expected chips, log line, gauge, and held count', () => {
  const lines = readFileSync(new URL('../fixtures/practice/robot-events.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean);
  const entries = lines.map((l) => JSON.parse(l));
  const hello = entries.find((e) => e.m.t === 'hello').m;
  assert.equal(hello.robot.sim, false, 'a real robot: chips are offered, never auto-applied');

  let counts = [];
  let missing = [];
  let state = newRobotCountState();
  const events = [];
  const logs = [];
  const tipSamples = [];
  let runStartTs = 0;
  const limit = possessionLimit(validateSeason(biobuzzPack()).pack);
  const overReadouts = [];
  for (const { m } of entries) {
    if (m.t === 'topics') {
      const d = discoverRobotCounts(Object.fromEntries(m.topics.map((t) => [t.name, t])));
      counts = d.counts;
      missing = d.missingAchievement;
    } else if (m.t === 'opmodeState' && m.state === 'RUNNING') {
      state = resetRobotCounts(state);
      runStartTs = m.ts;
    } else if (m.t === 'values') {
      const r = diffRobotCounts(state, counts, m.v, m.ts);
      state = r.state;
      events.push(...r.events);
      logs.push(...r.logs);
      const held = heldReadout(heldTotal(state, counts, limit.elements), limit);
      if (held.over) overReadouts.push(`${m.ts} ${held.text}`);
      if ('Score/Tips' in m.v) tipSamples.push({ achievement: 'hiveTip', matchS: (m.ts - runStartTs) / 1000, value: m.v['Score/Tips'] });
    }
  }

  assert.deepEqual(counts.map((c) => `${c.kind}:${c.name}`), ['held:Intake/Held', 'gauge:Score/CellCount', 'score:Score/Tips', 'launch:Shooter/Shots']);
  assert.deepEqual(missing, ['Score/Unlabeled']);
  assert.deepEqual(events.map((e) => `${e.ts} ${e.kind} ${e.topic} +${e.delta}`), [
    '2000 launch Shooter/Shots +1',
    '2600 launch Shooter/Shots +1',
    '3200 score Score/Tips +1',
    '3200 launch Shooter/Shots +1',
    '16000 score Score/Tips +1',
    '16000 launch Shooter/Shots +2',
  ]);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^Score\/Tips went down from 1 to 0\./);
  assert.deepEqual(gaugeTotals(state, counts), { cellLeftover: 2 });
  assert.deepEqual(overReadouts, ['9000 Held 5 of 4 (G407), risk of G407', '12000 Held 5 of 4 (G407), risk of G407', '12500 Held 5 of 4 (G407), risk of G407']);
  assert.equal(heldReadout(heldTotal(state, counts, limit.elements), limit).text, 'Held 3 of 4 (G407)');

  // the live diff and the scoring engine's batch rule (score.ts counterDeltas) agree on the same samples
  const batch = counterDeltas(tipSamples, 'robot');
  assert.equal(batch.decreases, 1);
  assert.deepEqual(batch.events.map((e) => e.delta), events.filter((e) => e.kind === 'score').map((e) => e.delta));
});
