// The project copy controls.json (CONTROLLERS-SPEC section 3.4, Q4; plan P16): a byte-stable round trip, unconfirmed
// guesses left out of the file and kept locally, pinned and activeProfileId never written, merge by `updated`,
// tombstones, and malformed files.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptySettings, newProfile } from '../../src/controllers/bindingsModel.ts';
import { mergeProjectProfiles, mergeTombstones, parseProjectFile, projectDiff, projectFileText } from '../../src/controllers/bindingsIO.ts';

let seq = 0;
const b = (pad, control, action, extra = {}) => ({ id: `k${++seq}`, pad, control, action, mode: 'press', source: 'user', confirmed: true, ...extra });

function profile(id, name, updated, bindings = []) {
  const p = newProfile(name, updated);
  p.id = id;
  p.maps[0].id = `${id}-all`;
  p.maps[0].updated = updated;
  for (const x of bindings) p.maps[0].pads[x.pad].bindings.push(x);
  return p;
}

function settings(profiles, extra = {}) {
  return { ...emptySettings(), profiles, activeProfileId: profiles[0]?.id ?? null, pinned: true, ...extra };
}

test('projectFileText: stable key order, 2-space indent, trailing newline; the round trip is byte-stable', () => {
  const p = profile('p1', 'Practice bot', 100, [
    b(1, 'left_stick', 'Drive', { mode: 'axis', ref: { snippet: 's', topic: 't' } }),
    b(1, 'a', 'Reset heading', { with: ['left_bumper'], note: 'Hold 0.5 s', initOnly: true }),
    b(2, 'Paddle 1', 'Turbo'),
  ]);
  p.robotName = 'Robot one';
  const text = projectFileText(settings([p]), { p9: 50, p0: 40 });
  assert.ok(text.endsWith('}\n'));
  assert.ok(text.startsWith('{\n  "kinetic": "controls",\n  "version": 1,\n  "profiles": [\n    {\n      "id": "p1",'));
  const parsed = parseProjectFile(text);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(projectFileText(parsed.value, parsed.value.removed), text, 'byte-stable');
  // keys of a binding come out in one order whatever order they were set in
  const shuffled = { ...p, maps: p.maps.map((m) => ({ ...m, pads: { 2: m.pads[2], 1: { bindings: m.pads[1].bindings.map((x) => Object.fromEntries(Object.entries(x).reverse())), family: m.pads[1].family, role: m.pads[1].role } } })) };
  assert.equal(projectFileText(settings([shuffled]), { p0: 40, p9: 50 }), text);
  // tombstones are sorted; none → no "removed" key
  assert.ok(text.indexOf('"p0"') < text.indexOf('"p9"'));
  assert.equal(JSON.parse(projectFileText(settings([p]))).removed, undefined);
});

test('unconfirmed guesses are left out of the file; pinned and activeProfileId are never written', () => {
  const p = profile('p1', 'P', 100, [b(1, 'a', 'Shoot'), b(1, 'b', 'Guess', { source: 'scan', confirmed: false })]);
  const text = projectFileText(settings([p], { pinned: true }));
  const j = JSON.parse(text);
  assert.deepEqual(j.profiles[0].maps[0].pads[1].bindings.map((x) => x.action), ['Shoot']);
  assert.equal('pinned' in j, false);
  assert.equal('activeProfileId' in j, false);
  assert.equal(text.includes('Guess'), false);
});

test('merge by updated: the newer side wins per profile; one-sided profiles are kept', () => {
  const local = settings([profile('a', 'A local', 200), profile('b', 'B local', 100), profile('c', 'Only here', 100)]);
  const file = parseProjectFile(projectFileText(settings([profile('a', 'A file', 150), profile('b', 'B file', 300), profile('d', 'Only in file', 100)]))).value;
  const r = mergeProjectProfiles(local, file);
  assert.deepEqual(r.settings.profiles.map((p) => p.name), ['A local', 'B file', 'Only here', 'Only in file']);
  assert.deepEqual(r.changed, ['B file', 'Only in file']);
  assert.equal(r.settings.activeProfileId, 'a');
  assert.equal(r.settings.pinned, true, 'pinned stays per laptop');
  // nothing changes when the file is what this laptop wrote
  const same = parseProjectFile(projectFileText(local)).value;
  const again = mergeProjectProfiles(local, same);
  assert.deepEqual(again.changed, []);
  assert.deepEqual(again.settings.profiles, local.profiles);
});

test('local unconfirmed bindings survive when the file profile wins', () => {
  const lp = profile('a', 'A', 100, [b(1, 'a', 'Old shoot'), b(1, 'x', 'Scan guess', { source: 'scan', confirmed: false }), b(2, 'y', 'Tunable guess', { source: 'tunable', confirmed: false })]);
  const fp = profile('a', 'A', 200, [b(1, 'a', 'New shoot')]);
  const file = parseProjectFile(projectFileText(settings([fp]))).value;
  const r = mergeProjectProfiles(settings([lp]), file);
  const m = r.settings.profiles[0].maps[0];
  assert.deepEqual(m.pads[1].bindings.map((x) => x.action), ['New shoot', 'Scan guess']);
  assert.deepEqual(m.pads[2].bindings.map((x) => x.action), ['Tunable guess']);
  assert.ok(m.pads[1].bindings[1].confirmed === false);
});

test('tombstones: an older local profile is removed; a newer one wins; deleted here stays deleted', () => {
  const older = settings([profile('gone', 'Deleted elsewhere', 100), profile('kept', 'Edited after the delete', 500)]);
  const file = { kinetic: 'controls', version: 1, profiles: [], removed: { gone: 200, kept: 400 } };
  const r = mergeProjectProfiles(older, file);
  assert.deepEqual(r.settings.profiles.map((p) => p.id), ['kept']);
  assert.deepEqual(r.changed, ['Deleted elsewhere']);
  assert.deepEqual(r.removed, { gone: 200, kept: 400 });
  assert.equal(r.settings.activeProfileId, 'kept', 'the active profile moves when it was removed');
  // this laptop deleted "x" after the teammate's copy was saved: it does not come back
  const teammate = parseProjectFile(projectFileText(settings([profile('x', 'Old copy', 100)]))).value;
  const r2 = mergeProjectProfiles(settings([]), teammate, { x: 300 });
  assert.deepEqual(r2.settings.profiles, []);
  assert.deepEqual(r2.changed, []);
  // ...but a newer teammate copy does
  const newer = parseProjectFile(projectFileText(settings([profile('x', 'New copy', 400)]))).value;
  assert.deepEqual(mergeProjectProfiles(settings([]), newer, { x: 300 }).settings.profiles.map((p) => p.name), ['New copy']);
  assert.deepEqual(mergeTombstones({ a: 1, b: 5 }, { b: 3, c: 2 }), { a: 1, b: 5, c: 2 });
});

test('a git-merged file with a profile and its newer tombstone: the delete wins on both sides', () => {
  const file = parseProjectFile(projectFileText(settings([profile('p', 'Shared', 100)]), { p: 300 })).value;
  const r = mergeProjectProfiles(settings([profile('p', 'Shared', 200)]), file);
  assert.deepEqual(r.settings.profiles, []);
  assert.deepEqual(r.changed, ['Shared']);
  // an edit after the delete keeps it
  assert.deepEqual(mergeProjectProfiles(settings([profile('p', 'Shared', 400)]), file).settings.profiles.map((x) => x.id), ['p']);
});

test('save after a pull: the merged text keeps a teammate profile and a newer teammate edit (prepareProjectSave merges first)', () => {
  const local = settings([profile('p', 'Shared', 100, [b(1, 'a', 'Old')]), profile('mine', 'Mine', 100)]);
  const pulled = parseProjectFile(projectFileText(settings([profile('p', 'Shared', 300, [b(1, 'a', 'New')]), profile('q', 'Teammate', 250)]))).value;
  const m = mergeProjectProfiles(local, pulled);
  const saved = JSON.parse(projectFileText(m.settings, m.removed));
  assert.deepEqual(saved.profiles.map((x) => x.id), ['p', 'mine', 'q']);
  assert.equal(saved.profiles[0].maps[0].pads[1].bindings[0].action, 'New');
});

test('a malformed file gives error text, never a throw', () => {
  const bad = ['', 'not json', '[]', '{"kinetic":"autos","version":1,"profiles":[]}', '{"kinetic":"controls","version":2,"profiles":[]}', '{"kinetic":"controls","version":1}', '\uFEFF{"kinetic":"controls","version":1,"profiles":"x"}'];
  for (const t of bad) {
    let r;
    assert.doesNotThrow(() => (r = parseProjectFile(t)), t);
    assert.equal(r.ok, false, t);
    assert.equal(typeof r.error, 'string');
    assert.ok(r.error.length > 0);
  }
  const partly = parseProjectFile(JSON.stringify({ kinetic: 'controls', version: 1, profiles: [{ name: 'no id' }, { id: 'a', name: 'A', maps: [] }, { id: 'a', name: 'A again', maps: [] }], removed: { z: 'x', y: 5 } }));
  assert.equal(partly.ok, true);
  assert.deepEqual(partly.value.profiles.map((p) => p.name), ['A']);
  assert.equal(partly.warnings.length, 2);
  assert.deepEqual(partly.value.removed, { y: 5 });
  // a BOM is accepted
  assert.equal(parseProjectFile('\uFEFF' + projectFileText(settings([]))).ok, true);
});

test('projectDiff lists every profile added, changed, and removed', () => {
  const before = parseProjectFile(projectFileText(settings([profile('a', 'A', 1), profile('b', 'B', 1), profile('c', 'C', 1)]))).value;
  const after = parseProjectFile(projectFileText(settings([profile('a', 'A', 1), profile('b', 'B', 2, [b(1, 'a', 'New')]), profile('d', 'D', 1)]))).value;
  assert.deepEqual(projectDiff(before, after), { added: ['D'], changed: ['B'], removed: ['C'] });
  assert.deepEqual(projectDiff(null, after), { added: ['A', 'B', 'D'], changed: [], removed: [] });
});
