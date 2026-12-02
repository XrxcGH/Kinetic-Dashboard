// Unit tests for the UI audit's robot states (scripts/ui-audit/audit.mjs): the competition state (item 5 C1, AUDIT-45)
// is in the quick and full matrices on the pages where it matters, seeds competitionMode, and is selectable with
// --states. Uses --list, which prints the combos and exits without the app, the simulator, or a browser.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AUDIT = fileURLToPath(new URL('../scripts/ui-audit/audit.mjs', import.meta.url));

/** Runs the audit with --list and the given options; returns { status, combos, stderr }. */
function list(...args) {
  const r = spawnSync(process.execPath, [AUDIT, '--list', ...args], { encoding: 'utf8', env: { ...process.env, UI_AUDIT_APP_SETTINGS: '' } });
  const combos = r.status === 0 ? r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { status: r.status, combos, stderr: r.stderr };
}

test('quick run: competition at 1366x768 in both themes on the Dashboard, Drive Station, and Settings', () => {
  const { status, combos } = list('--quick');
  assert.equal(status, 0);
  const comp = combos.filter((c) => c.state === 'competition');
  assert.deepEqual(comp.map((c) => c.theme).sort(), ['dark', 'light']);
  for (const c of comp) {
    assert.deepEqual(c.size, [1366, 768]);
    for (const p of ['dashboard', 'driver', 'settings']) assert.ok(c.pages.includes(p), `${c.id} visits ${p}`);
    assert.equal(c.appSettings.competitionMode, true);
  }
  // the other states keep their combos and do not seed competition mode
  for (const s of ['connected', 'disconnected']) assert.ok(combos.some((c) => c.state === s), `quick has ${s}`);
  for (const c of combos.filter((c) => c.state !== 'competition')) assert.ok(!('competitionMode' in c.appSettings), `${c.id} has no competitionMode`);
});

test('full run: competition at 1024x640 and 1366x768 in both themes', () => {
  const { status, combos } = list();
  assert.equal(status, 0);
  const comp = combos.filter((c) => c.state === 'competition');
  assert.equal(comp.length, 4);
  assert.deepEqual([...new Set(comp.map((c) => c.size.join('x')))].sort(), ['1024x640', '1366x768']);
  for (const c of comp) for (const p of ['dashboard', 'driver', 'settings']) assert.ok(c.pages.includes(p));
});

test('--states selects states, and --pages narrows the competition pages', () => {
  const only = list('--quick', '--states', 'competition', '--pages', 'dashboard,driver,settings');
  assert.equal(only.status, 0);
  assert.equal(only.combos.length, 2);
  for (const c of only.combos) {
    assert.equal(c.state, 'competition');
    assert.deepEqual(c.pages, ['dashboard', 'driver', 'settings']);
  }
  const two = list('--quick', '--states', 'connected,disconnected');
  assert.ok(two.combos.length > 0 && two.combos.every((c) => c.state === 'connected' || c.state === 'disconnected'));
  const run = list('--quick', '--states', 'running');
  assert.deepEqual(run.combos.map((c) => c.state).sort(), ['auto', 'teleop']);
});

test('--app-settings cannot turn competition mode off in the competition state', () => {
  const { combos } = list('--quick', '--states', 'competition', '--app-settings', '{"competitionMode":false}');
  assert.ok(combos.length > 0 && combos.every((c) => c.appSettings.competitionMode === true));
});

test('an unknown state is refused', () => {
  const r = list('--states', 'competiton');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--states takes/);
});
