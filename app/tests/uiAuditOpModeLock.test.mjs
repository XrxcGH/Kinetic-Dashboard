// Unit tests for the UI audit's OpMode lock and fault chip combos (scripts/ui-audit/audit.mjs, S2W8).
//   OpMode lock    every combo shares one simulator, so a visit that starts an OpMode (the Device tester) runs alone:
//                  no page visit of another combo overlaps it, two never overlap each other, the page visit that asks
//                  gives its own shared hold up meanwhile, a nested request just runs, and the other combos reload the
//                  app before their next page (--self-test-lock runs the lock through a made-up schedule)
//   Fault chip     the status bar's fault chip is checked at 1000x640 (also narrowed until it says "Fault") and at
//                  1024x640, in both themes, on the Hardware page of the deep, connected, idle combos (--list)
// Neither option needs the app, the simulator, or a browser.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AUDIT = fileURLToPath(new URL('../scripts/ui-audit/audit.mjs', import.meta.url));
const env = { ...process.env, UI_AUDIT_APP_SETTINGS: '' };

function run(...args) {
  const r = spawnSync(process.execPath, [AUDIT, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
}

/** The intervals of one kind ('shared' or 'exclusive') per combo, from the self-test trace. */
function intervals(trace, kind) {
  const open = new Map();
  const out = [];
  for (const e of trace) {
    const [what, name = ''] = e.ev.split(' ');
    if (what.slice(0, -1) !== kind) continue;
    const k = `${e.who}|${name}`;
    if (what.endsWith('+')) open.set(k, e.t);
    else {
      out.push({ who: e.who, name, from: open.get(k), to: e.t });
      open.delete(k);
    }
  }
  assert.equal(open.size, 0, `every ${kind} hold ends`);
  return out;
}

test('OpMode lock: an exclusive section never overlaps another combo’s page visit or another exclusive section', () => {
  const [res] = run('--self-test-lock');
  const ex = intervals(res.trace, 'exclusive');
  assert.equal(ex.length, 2, 'two exclusive sections (the nested request is part of its outer one)');
  assert.equal(res.generation, 2);
  const [a, b] = ex.sort((x, y) => x.from - y.from);
  assert.ok(a.to <= b.from, 'exclusive sections run one at a time');
  // the owner's own page visit spans its exclusive section (its shared hold is given up meanwhile), so only other
  // combos' page visits count; the trace marks a page visit from its start to its end
  for (const x of ex) {
    for (const s of intervals(res.trace, 'shared')) {
      if (s.who === x.who) continue;
      assert.ok(s.to <= x.from || s.from >= x.to, `${s.who} ${s.name} (${s.from}-${s.to} ms) overlaps ${x.who}'s exclusive section (${x.from}-${x.to} ms)`);
    }
  }
});

test('OpMode lock: the owner keeps its app, and a combo that saw another combo’s OpMode run reloads before its next page', () => {
  const [res] = run('--self-test-lock');
  // On a slow computer, A's section can end before C's next page.  C's own section never counts.
  const order = (who, ev) => res.trace.findIndex((e) => e.who === who && e.ev === ev);
  const other = order('A', 'exclusive-') < order('C', 'shared+ settings');
  assert.equal(res.reloads.C, other ? 1 : 0, 'C reloads only for the exclusive section of another combo');
  assert.ok(res.reloads.B >= 1, 'B (no exclusive section) reloaded after another combo’s run');
  // the page visit that asked for the exclusive hold finishes after it (its shared hold came back)
  const shared = intervals(res.trace, 'shared');
  for (const x of intervals(res.trace, 'exclusive')) {
    const own = shared.find((s) => s.who === x.who && s.from <= x.from && s.to >= x.to);
    assert.ok(own, `${x.who}'s page visit spans its exclusive section`);
  }
});

test('every visit that starts an OpMode on the simulator holds the OpMode lock', () => {
  const dir = join(dirname(AUDIT), 'visits');
  // every visit module, then the module that runs a combo's pages (each file starts on a new line)
  const src = [...readdirSync(dir).map((f) => join(dir, f)), join(dirname(AUDIT), 'visit-page.mjs')].map((f) => `\n${readFileSync(f, 'utf8')}`).join('');
  // the functions that call simOp('init' | 'start') (the teleop and auto passes of audit.mjs run in their own phase)
  const fns = [...src.matchAll(/\n(?:export )?async function (\w+)\(/g)].map((m) => ({ name: m[1], at: m.index }));
  const owners = new Set();
  for (const m of src.matchAll(/simOp\('(?:init|start)'/g)) {
    const fn = fns.filter((f) => f.at < m.index).pop();
    owners.add(fn.name);
  }
  assert.ok(owners.size >= 1, 'the Device tester starts an OpMode');
  for (const name of owners) {
    const called = new RegExp(`withOpModeLock\\(\\(\\) => ${name}\\(`).test(src);
    const body = src.slice(src.indexOf(`async function ${name}(`));
    const inside = /^[\s\S]*?\n}\n/.exec(body)[0];
    const wraps = /withOpModeLock\(async/.test(inside) && inside.indexOf('with') < inside.indexOf("simOp('init'");
    assert.ok(called || wraps, `${name} runs under withOpModeLock`);
  }
  // each page visit of a connected, idle combo holds the shared lock
  assert.match(src, /if \(live\) await opModeLock\.shared\(holder, \(\) => visitPage\(page, combo, p, holder\)\)/);
  // the generation is read before the app opens, so an OpMode run that ends while it loads and connects reloads it too
  const audit = src.slice(src.indexOf('async function auditCombo('));
  assert.ok(audit.indexOf('generation: opModeLock.generation') < audit.indexOf('openCombo('), 'auditCombo reads the generation before openCombo');
});

const list = (...args) => run('--list', ...args);

for (const [name, args] of [
  ['quick', ['--quick']],
  ['full', []],
]) {
  test(`${name} run: the fault chip at 1000x640 (narrowed too) and, in the full run, at 1024x640, in both themes`, () => {
    const combos = list(...args);
    const chip = combos.filter((c) => c.faultChip);
    for (const c of chip) {
      assert.ok(c.pages.includes('hardware'), `${c.id} visits Hardware`);
      assert.equal(c.deep, true);
      assert.equal(c.state, 'connected');
      assert.equal(c.scale, 1);
    }
    const at = (w, h, kind) => chip.filter((c) => c.size[0] === w && c.size[1] === h && c.faultChip === kind).map((c) => c.theme).sort();
    assert.deepEqual(at(1000, 640, 'narrow'), ['dark', 'light']);
    if (name === 'full') assert.deepEqual(at(1024, 640, 'size'), ['dark', 'light']);
    assert.equal(chip.length, name === 'full' ? 4 : 2, 'no other combo checks the fault chip');
  });
}

test('--pages without hardware checks no fault chip', () => {
  assert.equal(list('--pages', 'dashboard,settings').filter((c) => c.faultChip).length, 0);
});
