// 1.9.0 fix (b12): the Mechanism bring-up step "Run the mechanism checks ...: ____ passed, ____ failed" is filled from a
// mechanism checks report when one exists (starter.ts checksBlanks and fillChecksStep, and the starter itself when a
// mechanism carries its report).  Pure: loaded through ../practice/seasonHooks.mjs as testDayChecks.test.mjs does.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../practice/seasonHooks.mjs';

const { checksBlanks, fillChecksStep, mechanismBringUpChecklist } = await import('../../src/pages/testday/starter.ts');

const REPORT = {
  checks: [
    { id: 'directions', result: 'pass', message: '' },
    { id: 'encoder', result: 'pass', message: '' },
    { id: 'runMode', result: 'warn', message: 'liftLeft is RUN_USING_ENCODER.' },
    { id: 'limits', result: 'fail', message: 'The top mark is past the soft limit.' },
    { id: 'gravity', result: 'skip', message: '' },
  ],
};

test('the two blanks from a report: passed (with how many had a warning) and failed', () => {
  assert.deepEqual(checksBlanks(REPORT), ['3 (1 with a warning)', '1']);
  assert.deepEqual(checksBlanks({ checks: [{ id: 'a', result: 'pass' }, { id: 'b', result: 'pass' }] }), ['2', '0']);
  assert.equal(checksBlanks({ checks: [] }), null, 'no checks: no report');
  assert.equal(checksBlanks(null), null);
});

test('a step with the blanks is filled; any other text, or no report, is left as it is', () => {
  const step = '- [ ] **3.4** Run the mechanism checks for **Lift** from the Mechanism checks card: ____ passed, ____ failed';
  assert.equal(fillChecksStep(step, REPORT), '- [ ] **3.4** Run the mechanism checks for **Lift** from the Mechanism checks card: 3 (1 with a warning) passed, 1 failed');
  assert.equal(fillChecksStep(step, null), step);
  assert.equal(fillChecksStep('- [ ] **1.1** The battery is charged: ____ V', REPORT), '- [ ] **1.1** The battery is charged: ____ V');
});

test('the bring-up starter fills the step of a mechanism that has a report, and keeps the blanks of one that has none', () => {
  const text = mechanismBringUpChecklist(
    [
      { name: 'Lift', type: 'lift', checks: REPORT },
      { name: 'Claw', type: 'servo' },
    ],
    undefined,
  );
  assert.match(text, /Run the mechanism checks for \*\*Lift\*\* from the Mechanism checks card: 3 \(1 with a warning\) passed, 1 failed/);
  assert.match(text, /Run the mechanism checks for \*\*Claw\*\* from the Mechanism checks card: ____ passed, ____ failed/);
});
