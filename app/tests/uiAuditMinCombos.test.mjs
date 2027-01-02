// Unit tests for the UI audit's 1000x640 combos (scripts/ui-audit/combos.mjs combos()): Kinetic's smallest window
// checks the Hardware page (the Device tester) and Settings (Robot health, every tab) deep, in both themes, in the
// quick and the full run.  Uses --list, which prints the combos and exits without the app, the simulator, or a browser.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { notChecked, readPages, whyNotChecked } from '../scripts/ui-audit/combos.mjs';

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
    // the other pages only as they open: the min size stays a short pass
    for (const c of minCombos(list(...args))) assert.ok(c.plain || c.pages.length <= 2, c.id);
  });
}

test('--pages hardware keeps the Hardware min combos with Hardware alone', () => {
  const hw = minCombos(list('--quick', '--pages', 'hardware'));
  assert.equal(hw.length, 2);
  for (const c of hw) assert.deepEqual(c.pages, ['hardware']);
});

test('theme colors (THEME-SPEC 5.3): the light min Hardware and Settings combo and both level-4 combos use custom unlinked colors', () => {
  const UNLINKED = { preset: 'custom', primary: '#2f6f8f', accent: '#e0a040', linkAccent: false };
  const full = list();
  const hw = minCombos(full).filter((c) => c.pages.includes('hardware'));
  assert.deepEqual(hw.find((c) => c.theme === 'light').colors, UNLINKED);
  assert.equal(hw.find((c) => c.theme === 'dark').colors, null);
  // (ids are cut to 60 characters, so the level-4 combos are found by their shape: s x 125 %, Dashboard and Settings)
  const isLevel4 = (c) => c.size.join('x') === '1024x640' && c.scale === 1.25 && c.pages.join(',') === 'dashboard,settings';
  const level4 = full.filter(isLevel4);
  assert.equal(level4.length, 2);
  for (const c of level4) assert.deepEqual(c.colors, UNLINKED, c.id);
  // the full run's theme combos: Slate at m and the light linked custom primary at l, both modes; no Gold combo is left
  const colored = full.filter((c) => c.colors && !isLevel4(c) && !(c.size[0] === 1000 && c.pages.includes('hardware')));
  assert.deepEqual(colored.map((c) => `${c.size.join('x')} ${c.theme} ${c.colors.preset}`).sort(), ['1366x768 dark slate', '1366x768 light slate', '1920x1080 dark custom', '1920x1080 light custom']);
  assert.ok(full.every((c) => !/gold/.test(c.id)), 'no Gold combo in the full run');
  // the quick run: the light linked custom primary, in both modes
  const quick = list('--quick').filter((c) => c.colors && c.size[0] !== 1000);
  assert.deepEqual(quick.map((c) => [c.theme, c.colors.primary, c.colors.linkAccent]), [['dark', '#f5e56b', true], ['light', '#f5e56b', true]]);
  // --colored keeps only the combos with theme colors
  const onlyColored = list('--colored');
  assert.ok(onlyColored.length > 0 && onlyColored.every((c) => c.colors), 'only colored combos with --colored');
  assert.equal(onlyColored.length, full.filter((c) => c.colors).length);
});

test('the theme sweep: every preset in both modes on the Dashboard, plus two custom themes that also visit Settings', () => {
  const all = list('--sweep');
  assert.equal(new Set(all.map((c) => c.id)).size, all.length, 'combo ids stay unique');
  const sweep = all.filter((c) => c.colors && c.size.join('x') === '1024x640' && c.scale === 1.25 && !(c.colors.primary === '#2f6f8f'));
  const presets = sweep.filter((c) => c.colors.preset !== 'custom');
  assert.equal(presets.length, 20); // 10 presets (Iris, Graphite, and the 8 colors), both modes
  for (const c of presets) assert.deepEqual(c.pages, ['dashboard'], c.id);
  const custom = sweep.filter((c) => c.colors.preset === 'custom');
  assert.equal(custom.length, 4);
  for (const c of custom) assert.deepEqual(c.pages, ['dashboard', 'settings'], c.id);
  assert.ok(custom.some((c) => c.id.includes('custom-1a1a1a-00ffff')));
  assert.ok(custom.some((c) => c.id.includes('custom-f5e56b-f5e56b')));
});

test('every page has a connected visit at 1000x640 in both themes, with --sizes min also in the quick run', () => {
  for (const args of [[], ['--sizes', 'min'], ['--quick', '--sizes', 'min']])
    for (const theme of ['dark', 'light']) {
      const seen = minCombos(list(...args)).filter((c) => c.theme === theme && c.state === 'connected').flatMap((c) => c.pages);
      assert.deepEqual([...new Set(seen)].sort(), readPages().map((p) => p.id).sort(), `${args.join(' ')} ${theme}`);
      assert.equal(seen.length, new Set(seen).size, 'each page once');
    }
  const f3 = list('--sizes', 'min', '--pages', 'field3d');
  assert.deepEqual(f3.map((c) => [c.theme, c.plain, c.pages.join()]), [['dark', true, 'field3d'], ['light', true, 'field3d']]);
});

test('a run fails when a page that was asked for has no screen at a size that was asked for', () => {
  const allPages = [{ id: 'autos' }, { id: 'field3d' }];
  const list = [{ id: 'a', size: 'min', pages: ['autos'] }, { id: 'b', size: 'm', pages: null }];
  const screens = (...s) => s.map(([comboId, page]) => ({ comboId, page }));
  const every = screens(['a', 'autos'], ['b', 'autos'], ['b', 'field3d']);
  assert.deepEqual(notChecked({ list, results: every, allPages, sizes: ['min', 'm'] }), ['field3d at min (1000x640)']);
  assert.deepEqual(notChecked({ list, results: every, allPages, sizes: ['min'], pages: ['autos'] }), []);
  assert.deepEqual(notChecked({ list, results: every, allPages }), [], 'no size named: one screen at any size');
  assert.deepEqual(notChecked({ list, results: every.slice(0, 2), allPages }), ['field3d']);
  assert.deepEqual(notChecked({ list, results: every, allPages, pages: ['feild3d'] }), ['feild3d'], 'a page that does not exist');
  assert.deepEqual(notChecked({ list: [list[0]], results: every.slice(0, 1), allPages, filtered: true }), [], '--states picks combos with some pages');
  assert.deepEqual(notChecked({ list: [], results: [], allPages, filtered: true }), ['any page']);
  // the message names the combos that should have checked the screen, and the first error one of them recorded
  const named = list.map((c) => ({ ...c, label: `combo ${c.id}` }));
  const errors = [{ combo: 'combo a', where: 'start', message: 'no' }, { combo: 'combo a', where: 'later', message: 'x' }];
  assert.equal(whyNotChecked('field3d at min (1000x640)', { list: named, allPages, errors }), 'no combo of this run visits it');
  assert.equal(whyNotChecked('autos at min (1000x640)', { list: named, allPages, errors }), '1 combo should have, and the first error there is at start: no');
  assert.equal(whyNotChecked('field3d', { list: named, allPages, errors }), '1 combo should have, and recorded neither a screen nor an error');
  const src = fs.readFileSync(AUDIT, 'utf8');
  assert.match(src, /return errors\.length \? 1 : 0;/);
  assert.match(src, /process\.exit\(code \|\| 0\)/);
});
