// The app's names for the robot's CHECKS ids and its MechTestKind union follow the library (MECHANISM-TOOLS-SPEC §4.5,
// §3.6): every id in MechanismTests.CHECK_IDS has a label in CHECK_LABELS (so the Check step never shows a raw id), and
// MechTestKind lists exactly MechanismTests.KINDS with nothing left in RESERVED.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_LABELS } from '../../src/mechanisms/mechanismStore.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const java = fs.readFileSync(path.join(REPO, 'robot', 'src', 'com', 'kinetic', 'tuning', 'MechanismTests.java'), 'utf8');
const store = fs.readFileSync(path.join(REPO, 'app', 'src', 'mechanisms', 'mechanismStore.ts'), 'utf8');

/** The string literals of a `public static final List<String> NAME = ...asList(...)` in MechanismTests.java. */
function javaList(name) {
  const m = new RegExp(`List<String> ${name} = [^;]*?asList\\(([^;]*?)\\)\\);`, 's').exec(java);
  assert.ok(m, `MechanismTests.${name} not found`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

test('CHECK_LABELS names every check id the library runs, and nothing else', () => {
  const ids = javaList('CHECK_IDS');
  assert.ok(ids.includes('zeroPowerFloat') && ids.includes('countedVsFed'));
  assert.deepEqual(Object.keys(CHECK_LABELS).sort(), [...ids].sort());
  assert.equal(CHECK_LABELS.zeroPowerFloat, 'Zero-power FLOAT');
  assert.equal(CHECK_LABELS.countedVsFed, 'Counted versus fed');
  for (const [id, label] of Object.entries(CHECK_LABELS)) {
    assert.match(label, /^[A-Z]/, `${id}: sentence case`);
    assert.ok(!/\.$/.test(label), `${id}: a label, not a sentence`);
  }
});

test('MechTestKind is MechanismTests.KINDS, and no kind is reserved any more', () => {
  const kinds = javaList('KINDS');
  assert.equal(kinds.length, 12);
  assert.deepEqual(javaList('RESERVED'), []);
  const union = /export type MechTestKind =([^;]*);/s.exec(store);
  assert.ok(union, 'MechTestKind not found');
  const ts = [...union[1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]);
  assert.deepEqual([...ts].sort(), [...kinds].sort());
  // the comment above the union no longer says the library refuses the Phase 2 kinds
  const before = store.slice(Math.max(0, union.index - 500), union.index);
  assert.ok(!/refuses them/.test(before), 'stale "refuses" comment on MechTestKind');
});
