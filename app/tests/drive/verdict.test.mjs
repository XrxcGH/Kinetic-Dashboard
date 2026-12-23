// Unit tests for the one-line verdict of a Run tests result (SOLO-TESTING-SPEC §4.1.5, §9;
// app/src/pages/drivetuning/verdict.ts): every branch, its tone and words, and that a flagged result is never accepted
// by itself (soloPlan.ts autoAccepts).  Pure: no DOM.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { R2_LIMIT, SPREAD_LIMIT, verdictFor } from '../../src/pages/drivetuning/verdict.ts';
import { autoAccepts } from '../../src/pages/drivetuning/soloPlan.ts';

const value = (o = {}) => ({ key: 'k', label: 'Value', value: 1, units: '', estimator: 'mean', ...o });
const analysis = (o = {}) => ({ ok: true, reason: null, values: [], warnings: [], ...o });
const accepts = (v, kind = 'stand') => autoAccepts({ kind, liveEdit: false, ok: true, flagged: v.flagged, finished: true });

test('no result: tone none, the reason in words, flagged', () => {
  const v = verdictFor(analysis({ ok: false, reason: 'The robot did not move.' }));
  assert.deepEqual(v, { tone: 'none', text: 'No result: The robot did not move.', flagged: true });
  assert.equal(verdictFor(analysis({ ok: false })).text, 'No result to accept.');
});

test('trials that spread more than 5 percent ask to run it again', () => {
  assert.equal(SPREAD_LIMIT, 0.05);
  const v = verdictFor(analysis({ values: [value({ spread: 0.09, n: 3 })] }));
  assert.deepEqual(v, { tone: 'check', text: 'Check it: the trials differ by 9%. Run it again.', flagged: true });
  assert.equal(accepts(v), false);
  // The widest spread of several values counts.
  assert.equal(verdictFor(analysis({ values: [value({ spread: 0.01 }), value({ key: 'b', spread: -0.12 })] })).text, 'Check it: the trials differ by 12%. Run it again.');
});

test('a fit below R² 0.9 asks to run it again', () => {
  assert.equal(R2_LIMIT, 0.9);
  const v = verdictFor(analysis({ values: [value({ r2: 0.81 })] }));
  assert.deepEqual(v, { tone: 'check', text: 'Check it: the measured points do not line up. Run it again.', flagged: true });
  assert.equal(accepts(v), false);
});

test('a warning is flagged with its own sentence', () => {
  const v = verdictFor(analysis({ values: [value({ r2: 0.99 })], warnings: ['The wheels slipped at the start.', 'Second.'] }));
  assert.deepEqual(v, { tone: 'check', text: 'Check it: The wheels slipped at the start.', flagged: true });
  assert.equal(accepts(v), false);
});

test('a run that stopped before it finished is flagged', () => {
  const v = verdictFor(analysis({ values: [value({ r2: 0.99 })] }), false);
  assert.deepEqual(v, { tone: 'check', text: 'Check it: the run stopped before it finished.', flagged: true });
  assert.equal(accepts(v), false);
});

test('good results: trials that agree, a close fit, checks that passed', () => {
  const trials = verdictFor(analysis({ values: [value({ spread: 0.02, n: 3 })] }));
  assert.deepEqual(trials, { tone: 'good', text: 'Good: 3 trials agree within 2%.', flagged: false });
  assert.equal(verdictFor(analysis({ values: [value({ spread: 0.004, n: 2 })] })).text, 'Good: 2 trials agree within 0.4%.');
  const fit = verdictFor(analysis({ values: [value({ r2: 0.987 })] }));
  assert.deepEqual(fit, { tone: 'good', text: 'Good: the measured points line up closely.', flagged: false });
  assert.deepEqual(verdictFor(analysis()), { tone: 'good', text: 'Good: the checks passed.', flagged: false });
  assert.deepEqual(verdictFor(analysis({ values: [value()] })), { tone: 'good', text: 'Good: the run finished and its checks passed.', flagged: false });
  // A single trial's spread says nothing about agreement.
  assert.equal(verdictFor(analysis({ values: [value({ spread: 0.01, n: 1 })] })).text, 'Good: the run finished and its checks passed.');
  for (const v of [trials, fit]) {
    assert.equal(accepts(v), true);
    assert.equal(accepts(v, 'hand'), false);
  }
});

test('a short push is the verdict itself, never under a "Good"', () => {
  const short = 'Short push: the robot moved 24 in of 48. Push again.';
  assert.deepEqual(verdictFor(analysis(), true, short), { tone: 'check', text: short, flagged: true });
  assert.equal(verdictFor(analysis({ values: [value()], warnings: ['W.'] }), true, short).text, short);
  assert.equal(verdictFor(analysis({ ok: false, reason: 'The robot did not move.' }), true, short).tone, 'none');
  assert.equal(verdictFor(analysis(), true, null).tone, 'good');
});

test('the spread rule wins over the fit rule, and the fit rule over warnings', () => {
  assert.match(verdictFor(analysis({ values: [value({ spread: 0.2, r2: 0.5 })], warnings: ['W.'] })).text, /differ by 20%/);
  assert.match(verdictFor(analysis({ values: [value({ r2: 0.5 })], warnings: ['W.'] })).text, /do not line up/);
  // R² stays under Details: the verdict line never shows it.
  assert.doesNotMatch(verdictFor(analysis({ values: [value({ r2: 0.5 })] })).text, /R²/);
  assert.doesNotMatch(verdictFor(analysis({ values: [value({ r2: 0.99 })] })).text, /R²/);
});

test('every verdict is one sentence in plain words', () => {
  const cases = [
    analysis({ ok: false, reason: 'Nothing moved.' }),
    analysis({ values: [value({ spread: 0.3, n: 3 })] }),
    analysis({ values: [value({ r2: 0.2 })] }),
    analysis({ warnings: ['Low battery.'] }),
    analysis({ values: [value({ spread: 0.01, n: 4 })] }),
    analysis(),
  ];
  for (const a of cases) {
    const v = verdictFor(a);
    assert.match(v.text, /^(Good|Check it|No result)[: ]/);
    assert.match(v.text, /\.$/);
    assert.equal(v.flagged, v.tone !== 'good');
  }
});
