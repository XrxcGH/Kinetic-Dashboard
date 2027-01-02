// Unit tests for the UI audit's window sizes (scripts/ui-audit/combos.mjs SIZES and combos()): the full run checks every
// page at 4K (xxl, 3840x2160) in both themes at 100 % (deep) and 125 %, the quick run keeps its sizes, --matrix adds
// 4K at 150 %, and --sizes keeps only the named sizes.  Uses --list, which prints the combos and exits without the app,
// the simulator, or a browser.  (HANDOFF 0: no clipping from 1024 px to 4K; INVENTORY-3 12 gap 1.)
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AUDIT = fileURLToPath(new URL('../scripts/ui-audit/audit.mjs', import.meta.url));

function run(...args) {
  return spawnSync(process.execPath, [AUDIT, '--list', ...args], { encoding: 'utf8', env: { ...process.env, UI_AUDIT_APP_SETTINGS: '' } });
}
function list(...args) {
  const r = run(...args);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

const is4k = (c) => c.size[0] === 3840 && c.size[1] === 2160;
const sizeKey = (c) => c.size.join('x');

test('full run: every page at 3840x2160, both themes, deep at 100 % and again at 125 %', () => {
  const all = list();
  const k4 = all.filter(is4k);
  assert.deepEqual(k4.map((c) => `${c.theme} ${c.scale} ${c.deep}`).sort(), ['dark 1 true', 'dark 1.25 false', 'light 1 true', 'light 1.25 false']);
  // the 4K combos visit the same pages as the 2560x1440 deep pass
  const xlDeep = all.find((c) => sizeKey(c) === '2560x1440' && c.deep && c.theme === 'dark');
  for (const c of k4) {
    assert.equal(c.state, 'connected', c.id);
    assert.deepEqual(c.pages, xlDeep.pages, `${c.id} visits every page`);
  }
});

test('quick run keeps its sizes: no 4K combo', () => {
  const quick = list('--quick');
  assert.ok(quick.length > 0);
  assert.equal(quick.filter(is4k).length, 0);
  assert.deepEqual([...new Set(quick.map(sizeKey))].sort(), ['1000x640', '1366x768']);
});

test('--matrix adds 4K at 150 % in both themes', () => {
  const m = list('--matrix').filter(is4k);
  assert.deepEqual(m.filter((c) => c.scale === 1.5).map((c) => c.theme).sort(), ['dark', 'light']);
  assert.equal(new Set(m.map((c) => c.id)).size, m.length, 'combo ids stay unique');
});

test('--sizes keeps only the named sizes', () => {
  const k4 = list('--sizes', 'xxl');
  assert.equal(k4.length, 4);
  assert.ok(k4.every(is4k));
  const two = list('--sizes', 'min,xxl');
  assert.deepEqual([...new Set(two.map(sizeKey))].sort(), ['1000x640', '3840x2160']);
  assert.equal(list('--quick', '--sizes', 'xxl').length, 0);
});

test('--part: the parts of a size check every page once, in every combo', () => {
  const pagesOf = (...args) => list('--sizes', 'xxl', ...args).map((c) => `${c.id}: ${[...c.pages].sort().join(' ')}`);
  const parts = [1, 2, 3, 4].map((i) => list('--sizes', 'xxl', '--part', `${i}/4`));
  const joined = list('--sizes', 'xxl').map((c) => `${c.id}: ${parts.flatMap((p) => p.find((x) => x.id === c.id).pages).sort().join(' ')}`);
  assert.deepEqual(joined, pagesOf(), 'no page is missing, and none is checked twice');
});

test('--part rejects a part that does not exist, and --pages beside it', () => {
  for (const args of [['5/4'], ['0/4'], ['2'], ['1/2', '--pages', 'dashboard']]) {
    const r = run('--part', ...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /--part takes one part of all pages/);
  }
});

test('--sizes rejects an unknown size name', () => {
  const r = run('--sizes', '4k');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--sizes takes min, s, m, w, l, xl, xxl \(got 4k\)/);
  // an inherited object key is not a size name either
  const proto = run('--sizes', 'constructor');
  assert.equal(proto.status, 2);
  assert.match(proto.stderr, /\(got constructor\)/);
});
