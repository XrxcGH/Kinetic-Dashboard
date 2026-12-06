// 1.9.0 fix (b11): a Run mode read (a CHECKS run of read-only checks) is not a test, so it writes no "Test start" or end
// mark; every other start still does.  testSession.ts isReadOnlyRun runs from an esbuild bundle; the mark filter is
// checked as text.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from './bundle.mjs';

let M;
let cleanup;
before(async () => {
  ({ mod: M, cleanup } = await bundle('readonly', [`export { isReadOnlyRun } from './src/robot/testSession.ts';`]));
});
after(() => cleanup?.());

test('a CHECKS run of only runMode is a read; every other start is a test', () => {
  assert.equal(M.isReadOnlyRun({ test: 'CHECKS', params: { checks: ['runMode'] } }), true);
  assert.equal(M.isReadOnlyRun({ test: 'CHECKS', params: { checks: ['runMode', 'encoder'] } }), false);
  assert.equal(M.isReadOnlyRun({ test: 'CHECKS', params: {} }), false, 'all the checks: a test');
  assert.equal(M.isReadOnlyRun({ test: 'CHECKS', params: { checks: [] } }), false);
  assert.equal(M.isReadOnlyRun({ test: 'STEP', params: { checks: ['runMode'] } }), false);
  assert.equal(M.isReadOnlyRun({ test: 'FORWARD', params: undefined }), false);
});

test('the session remembers whether the run under way is a read, and drops its start and end marks', () => {
  const src = read('src/robot/testSession.ts');
  assert.match(src, /start\(spec, opts\) \{\n\s+startingRead = isReadOnlyRun\(spec\);\n\s+return core\.start\(spec, opts\);/);
  assert.match(src, /if \(s\.phase === 'starting' && s\.startedAt != null && s\.startedAt !== prevRun\.startedAt\) runIsRead = startingRead;/);
  assert.match(src, /const read = m\.data\?\.event === 'start' \? runIsRead : prevRead;\n\s+if \(!read\) writeTuningMark\(m, m\.lt\);/);
  // the Check step's Run mode card is the read this is for
  assert.match(read('src/pages/mechanisms/CheckStep.tsx'), /params=\{\(\) => testParams\(name, k, \{ checks: \['runMode'\] \}\)\}/);
});
