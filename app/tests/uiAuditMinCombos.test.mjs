// Unit tests for the UI audit's 1000x640 combos (scripts/ui-audit/audit.mjs combos()): Kinetic's smallest window
// checks the Hardware page (the Device tester) and Settings (Robot health, every tab) deep, in both themes, in the
// quick and the full run.  Uses --list, which prints the combos and exits without the app, the simulator, or a browser.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AUDIT = fileURLToPath(new URL('../scripts/ui-audit/audit.mjs', import.meta.url));

function list(...args) {
  const r = spawnSync(process.execPath, [AUDIT, '--list', ...args], { encoding: 'utf8', env: { ...process.env, UI_AUDIT_APP_SETTINGS: '' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

const minCombos = (combos) => combos.filter((c) => c.size[0] === 1000 && c.size[1] === 640);

for (const [name, args] of [
  ['quick', ['--quick']],
  ['full', []],
]) {
  test(`${name} run: Hardware and Settings, deep, at 1000x640 in both themes`, () => {
    const hw = minCombos(list(...args)).filter((c) => c.pages.includes('hardware'));
    assert.deepEqual(hw.map((c) => c.theme).sort(), ['dark', 'light']);
    for (const c of hw) {
      assert.equal(c.deep, true, `${c.id} is deep (visitHardware runs in deep combos only)`);
      assert.equal(c.state, 'connected', `${c.id} is connected (the Device tester needs the simulator)`);
      assert.equal(c.scale, 1);
      assert.deepEqual(c.pages, ['hardware', 'settings']);
      assert.ok(!('textInputSendButton' in c.appSettings), `${c.id} seeds no Dashboard-only setting`);
    }
  });

  test(`${name} run: the other 1000x640 combos keep their pages`, () => {
    const pages = minCombos(list(...args)).map((c) => c.pages.join(','));
    assert.equal(pages.filter((p) => p === 'drivetuning').length, 2);
    if (name === 'full') assert.equal(pages.filter((p) => p === 'dashboard').length, 2);
    // nothing at 1000x640 visits every page: the min size stays a targeted pass
    for (const c of minCombos(list(...args))) assert.ok(c.pages.length <= 2, c.id);
  });
}

test('--pages hardware keeps the Hardware min combos with Hardware alone', () => {
  const hw = minCombos(list('--quick', '--pages', 'hardware'));
  assert.equal(hw.length, 2);
  for (const c of hw) assert.deepEqual(c.pages, ['hardware']);
});
