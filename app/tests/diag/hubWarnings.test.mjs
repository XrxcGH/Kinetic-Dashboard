// robot/hubWarnings.ts: the keyword-to-fix table, the raw fallback, and the one-toast-per-new-warning rule.
// Synthetic warning strings only (the exact SDK strings are unverified).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixFor, HUB_WARNING_FIXES, matchWarning, newWarnings, normalizeWarnings } from '../../src/robot/hubWarnings.ts';

test('each table row matches its keywords, case-insensitively', () => {
  const cases = [
    ['Low Battery on the robot', 0],
    ['battery voltage is low', 0],
    ['Expansion Hub 2 is NOT RESPONDING', 1],
    ['hub unresponsive', 1],
    ['Hub reset detected', 2],
    ['Hub lost power', 2],
    ['power loss on hub', 2],
    ['Old FIRMWARE on hub', 3],
    ['I2C device timeout', 4],
    ['Expansion Hub 3 missing', 5],
    ['module not found', 5],
    ['Hub not present', 5],
  ];
  for (const [text, i] of cases) assert.equal(matchWarning(text), HUB_WARNING_FIXES[i].fix, text);
});

test('the first matching row wins', () => {
  // "battery" (row 0) comes before "reset" (row 2)
  assert.equal(fixFor('hub reset after a battery dip'), HUB_WARNING_FIXES[0].fix);
});

test('raw fallback: unknown text gives no fix, and fixFor returns the SDK text', () => {
  assert.equal(matchWarning('Something new from the SDK'), null);
  assert.equal(fixFor('Something new from the SDK'), 'Something new from the SDK');
});

test('fix copy: American English, firmware is never flashed by Kinetic', () => {
  assert.match(HUB_WARNING_FIXES[3].fix, /REV Hardware Client 2/);
  for (const row of HUB_WARNING_FIXES) assert.match(row.fix, /\.$/);
});

test('normalizeWarnings: strings only, trimmed, de-duplicated, in order', () => {
  assert.deepEqual(normalizeWarnings([' a ', 'b', 'a', '', 3, null]), ['a', 'b']);
  assert.deepEqual(normalizeWarnings('one'), ['one']);
  assert.deepEqual(normalizeWarnings(undefined), []);
  assert.deepEqual(normalizeWarnings(42), []);
});

test('newWarnings: one toast per new string, and again after it clears and returns', () => {
  let r = newWarnings([], ['low battery']);
  assert.deepEqual(r.fresh, ['low battery']);
  r = newWarnings(r.seen, ['low battery']);
  assert.deepEqual(r.fresh, [], 'already shown');
  r = newWarnings(r.seen, ['low battery', 'hub reset']);
  assert.deepEqual(r.fresh, ['hub reset']);
  r = newWarnings(r.seen, ['hub reset']);
  assert.deepEqual(r.fresh, []);
  assert.deepEqual(r.seen, ['hub reset']);
  r = newWarnings(r.seen, ['hub reset', 'low battery']);
  assert.deepEqual(r.fresh, ['low battery'], 'cleared, then back: new again');
  r = newWarnings(r.seen, []);
  assert.deepEqual(r, { fresh: [], seen: [] });
  assert.deepEqual(newWarnings([], ['x', 'x']).fresh, ['x'], 'duplicates count once');
});
