// Unit tests for src/dashboard/topicAlias.ts: the one topic that can stand in for a missing one, and pointing a card at it.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliasFor, replaceTopicIn } from '../src/dashboard/topicAlias.ts';

/** A topic map from [name, role?, writable?] rows. */
const topics = (...rows) => Object.fromEntries(rows.map(([name, role, writable]) => [name, { name, type: 'double', writable: !!writable, ...(role ? { meta: { role } } : {}) }]));

test('the same last name part in another group', () => {
  assert.equal(aliasFor('Robot/HeadingDeg', topics(['Drive/HeadingDeg'], ['Drive/Speed'])), 'Drive/HeadingDeg');
  assert.equal(aliasFor('Robot/headingdeg', topics(['Drive/HeadingDeg'])), 'Drive/HeadingDeg', 'letter case aside');
  assert.equal(aliasFor('Arm/Angle', topics(['Drive/Speed'])), null);
  assert.equal(aliasFor('Arm/Angle', topics(['Arm/Angle'], ['Lift/Angle'])), null, 'a topic that is there needs none');
  assert.equal(aliasFor('', topics(['Drive/Speed'])), null);
});

test('the role the missing name is the usual name of', () => {
  assert.equal(aliasFor('Robot/LoopMs', topics(['Timing/Cycle', 'loopTime'], ['Drive/Speed'])), 'Timing/Cycle');
});

test('two candidates give no suggestion', () => {
  assert.equal(aliasFor('Robot/HeadingDeg', topics(['Drive/HeadingDeg'], ['Imu/HeadingDeg'])), null);
  assert.equal(aliasFor('Robot/LoopMs', topics(['A/One', 'loopTime'], ['B/Two', 'loopTime'])), null);
});

test('a card that sends its value is never offered a read-only topic', () => {
  assert.equal(aliasFor('Arm/Target', topics(['Lift/Target']), true), null);
  assert.equal(aliasFor('Arm/Target', topics(['Lift/Target', '', true], ['Turret/Target']), true), 'Lift/Target');
  assert.equal(aliasFor('Robot/LoopMs', topics(['Timing/Cycle', 'loopTime', true])), null, 'and a role match keeps a readout off inputs');
});

test('replaceTopicIn changes every place that names the topic, and nothing else', () => {
  const config = {
    topic: 'A/x',
    label: 'Speed',
    topics: ['A/x', 'B/y'],
    series: [{ topic: 'A/x', color: 'red' }, { topic: 'B/y' }],
    items: [{ topic: 'B/y', label: 'A/x' }],
    binding: { kind: 'topic', name: 'A/x' },
    roles: [{ key: 'topic', bind: 'battery' }],
  };
  assert.deepEqual(replaceTopicIn(config, 'A/x', 'C/x'), {
    ...config,
    topic: 'C/x',
    topics: ['C/x', 'B/y'],
    series: [{ topic: 'C/x', color: 'red' }, { topic: 'B/y' }],
    binding: { kind: 'topic', name: 'C/x' },
  });
  assert.equal(config.topic, 'A/x', 'the old config is kept for Undo');
  const tunable = { binding: { kind: 'tunable', name: 'A/x' } };
  assert.ok(replaceTopicIn(tunable, 'A/x', 'C/x') === tunable);
});
