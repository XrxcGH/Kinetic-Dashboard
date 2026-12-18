// Unit tests for a bounded run sequence (app/src/tuning/runSequence.ts; SOLO-TESTING-SPEC §2.2, §3): Measure
// automatically runs its three runs from one click and continues only after DONE; STOPPED, FAULT, a refused start, and a
// cancelled countdown end the rest and say which run ended it; every run after the first asks its card for a countdown of
// at least 3 s (the gap, with the full cancel list), so cancelling that countdown ends the rest; unmount cancels.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from '../fix19/bundle.mjs';

let M;
let cleanup;
after(() => cleanup?.());

async function mod() {
  if (!M) {
    const b = await bundle('solo-sequence', [`export * from './src/tuning/runSequence.ts';`]);
    M = b.mod;
    cleanup = b.cleanup;
  }
  return M;
}

const LABELS = ['Slow ramp', 'Quick step up', 'Quick step down'];

/** A sequence whose start calls are recorded; `refuse[i]` refuses run i. */
async function setup(refuse = {}) {
  const { createRunSequence } = await mod();
  const calls = [];
  const seq = createRunSequence(LABELS, (i, minCountdownS) => {
    calls.push([i, minCountdownS]);
    return refuse[i] ?? null;
  });
  return { seq, calls };
}

test('one click runs all three; each next run starts only after DONE, with a countdown of at least 3 s', async () => {
  const { seq, calls } = await setup();
  assert.equal(seq.start(), true);
  assert.deepEqual(calls, [[0, 0]], 'run 1 uses its own countdown');
  seq.ended(0, 'done');
  assert.deepEqual(calls, [[0, 0], [1, 3]]);
  seq.ended(1, 'done');
  assert.deepEqual(calls, [[0, 0], [1, 3], [2, 3]]);
  seq.ended(2, 'done');
  assert.equal(seq.get().state, 'finished');
  assert.equal(seq.get().message, 'All 3 runs finished.');
});

for (const end of ['stopped', 'fault', 'cancelled', 'refused']) {
  test(`${end} on a run ends the rest and says which run ended it`, async () => {
    const { seq, calls } = await setup();
    seq.start();
    seq.ended(0, 'done');
    seq.ended(1, end);
    assert.equal(calls.length, 2, 'run 3 never starts');
    assert.equal(seq.get().state, 'cancelled');
    assert.match(seq.get().message, /^Run 2 of 3 \(Quick step up\) .*, so the rest did not run\.$/);
  });
}

test('a refused start of the next run ends the sequence with the refusal', async () => {
  const { seq } = await setup({ 1: 'Clear the fault first.' });
  seq.start();
  seq.ended(0, 'done');
  assert.equal(seq.get().state, 'cancelled');
  assert.match(seq.get().message, /could not start, so the rest did not run\. Clear the fault first\./);
});

test("the robot refusing a run after its countdown ends the sequence with the robot's reason; other ends add no reason", async () => {
  const { seq } = await setup();
  seq.start();
  seq.ended(0, 'done');
  seq.ended(1, 'done');
  seq.ended(2, 'refused', 'The arm is already at its lower soft limit: move it away first.');
  assert.equal(seq.get().state, 'cancelled');
  assert.equal(seq.get().message, 'Run 3 of 3 (Quick step down) could not start. The arm is already at its lower soft limit: move it away first.');
  const b = await setup();
  b.seq.start();
  b.seq.ended(0, 'stopped', 'Stopped with a key.');
  assert.equal(b.seq.get().message, 'Run 1 of 3 (Slow ramp) stopped, so the rest did not run.');
});

test('the gap countdown being cancelled (a key, a click, leaving) ends the rest; late ends of other runs are ignored', async () => {
  const { seq, calls } = await setup();
  seq.start();
  seq.ended(0, 'done');
  seq.ended(1, 'cancelled'); // the card's countdown before run 2 was cancelled
  assert.equal(seq.get().state, 'cancelled');
  seq.ended(1, 'done');
  seq.ended(2, 'done');
  assert.equal(calls.length, 2);
});

test('cancel (unmount or leaving the page) ends the rest', async () => {
  const { seq, calls } = await setup();
  seq.start();
  seq.cancel('Canceled: you left the page.');
  assert.equal(seq.get().state, 'cancelled');
  assert.equal(seq.get().message, 'Canceled: you left the page. The rest did not run.');
  seq.ended(0, 'done');
  assert.equal(calls.length, 1);
});

test('useRunSequence cancels on unmount and starts each step through its startRef', () => {
  const src = read('src/tuning/runSequence.ts');
  assert.match(src, /return \(\) => \{\n\s+seq\.cancel\('Canceled: you left the page\.'\);/);
  assert.match(src, /fn\('laptop', \{ minCountdownS \}\)/);
  assert.doesNotMatch(src, /testSession\.start\(/, 'never a direct start');
});
