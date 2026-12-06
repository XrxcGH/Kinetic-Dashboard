// 1.9.0 fix (b10): Model check counts only a link lost and back, or a slow round trip, as a Wi-Fi gap; a stretch with no
// samples (the idle time between OpMode runs) is said apart.  ModelCheck.tsx gapText runs from an esbuild bundle.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from './bundle.mjs';

let M;
let cleanup;
before(async () => {
  ({ mod: M, cleanup } = await bundle('modelcheck', [`export { gapText } from './src/pages/logs/ModelCheck.tsx';`]));
});
after(() => cleanup?.());

test('idle time between OpMode runs is not a Wi-Fi gap', () => {
  // the walk: 39.9 s between runs read as "Wi-Fi gaps"
  assert.equal(M.gapText([{ start: 10, end: 49.9, why: 'samples' }]), 'Left out 1 stretch with no samples, such as between OpMode runs (39.9 s). No Wi-Fi gaps.');
  assert.equal(M.gapText([]), 'No Wi-Fi gaps.');
});

test('link and round-trip gaps are Wi-Fi gaps, and both kinds are counted apart', () => {
  assert.equal(M.gapText([{ start: 1, end: 2.5, why: 'link' }, { start: 4, end: 4.5, why: 'latency' }]), 'Left out 2 Wi-Fi gaps (2.0 s).');
  assert.equal(
    M.gapText([{ start: 1, end: 2, why: 'link' }, { start: 10, end: 30, why: 'samples' }, { start: 40, end: 50, why: 'samples' }]),
    'Left out 1 Wi-Fi gap (1.0 s) and 2 stretches with no samples, such as between OpMode runs (30.0 s).',
  );
  assert.match(read('src/pages/logs/ModelCheck.tsx'), /\{gapText\(result\.gaps\)\}/);
});
