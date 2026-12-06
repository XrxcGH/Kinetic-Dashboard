// 1.9.0 fix (a): picking another drive library in Drive Tuning's Setup clears the old library's results and apply log
// (pageStore PROFILE_WORK), so a pick by hand asks first, with the app's own dialog, when there is anything to lose;
// the automatic choice in the project read stays as it was.  The pure part (ProfilePicker.tsx profileSwitchLosses and
// profileLabel) runs for real from an esbuild bundle; the wiring is checked as text.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from './bundle.mjs';

let M;
let cleanup;
before(async () => {
  ({ mod: M, cleanup } = await bundle('profile', [`export * from './src/pages/drivetuning/ProfilePicker.tsx';`]));
});
after(() => cleanup?.());

const EMPTY = { accepted: 0, doneTests: [], resultKeys: [], targetLog: {}, applyTime: null };

test('nothing to lose: no confirm', () => {
  assert.deepEqual(M.profileSwitchLosses(EMPTY), []);
});

test('results and the apply log each get one plain line', () => {
  const r = M.profileSwitchLosses({ ...EMPTY, accepted: 3, doneTests: ['FORWARD', 'STRAFE'], resultKeys: ['a', 'b', 'c'] });
  assert.deepEqual(r, ['The results: 2 finished tests and 3 accepted values.']);
  const one = M.profileSwitchLosses({ ...EMPTY, doneTests: ['FORWARD'] });
  assert.deepEqual(one, ['The results: 1 finished test.']);
  const log = M.profileSwitchLosses({ ...EMPTY, targetLog: { kS: {}, kV: {} }, applyTime: 5 });
  assert.equal(log.length, 1);
  assert.match(log[0], /^The apply log for 2 values, so Revert can no longer put back what Drive Tuning changed\.$/);
  assert.equal(M.profileSwitchLosses({ ...EMPTY, applyTime: 5 }).length, 1, 'an apply time alone is an apply log');
  assert.equal(M.profileSwitchLosses({ ...EMPTY, accepted: 1, targetLog: { kS: {} } }).length, 2);
});

test('the libraries by the names the picker shows', () => {
  assert.equal(M.profileLabel('rr1'), 'Road Runner 1.0');
  assert.equal(M.profileLabel(null), 'the current library');
});

test('Setup asks with askConfirm before a pick by hand clears work; the project read still picks without asking', () => {
  const src = read('src/pages/drivetuning/SetupStep.tsx');
  assert.match(src, /import \{ askConfirm \} from '\.\.\/\.\.\/components\/Modal';/);
  assert.match(src, /onPick=\{\(id\) => void pickProfile\(id\)\}/);
  const fn = src.slice(src.indexOf('const pickProfile = async'), src.indexOf('// Read the project once'));
  assert.match(fn, /const losses = profileSwitchLosses\(s\);/);
  assert.match(fn, /if \(losses\.length > 0\) \{[\s\S]*await askConfirm\(\{[\s\S]*danger: true,[\s\S]*focusCancel: true,[\s\S]*if \(!ok\) return;/);
  assert.match(fn, /drivePage\.chooseProfile\(id, testActive\);/);
  // the automatic choice in read() is unchanged: no confirm there
  assert.match(src, /if \(!s\.profile \|\| s\.project\?\.dir !== folder\) drivePage\.chooseProfile\(r\.detect\.profile, testActive\);/);
  const readFn = src.slice(src.indexOf('const read = async'), src.indexOf('const pickProfile = async'));
  assert.doesNotMatch(readFn, /askConfirm/);
});
