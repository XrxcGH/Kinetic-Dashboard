// Auto Builder store (src/autobuilder/store.ts): uniqueName keeps "Name N" a valid name when the base is long (names are
// at most 64 characters, model.ts isValidName), and a read-only sampled path refuses edits except
// a folder move, "Make editable (re-fit)", and a whole-document replace (the robot's copy, a draft).
// Run: npm test
//
// store.ts imports zustand and its modules without the .ts extension, which plain Node cannot load, so esbuild bundles
// it on its own ('@shared/protocol' is the real module; the rest are the real files).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { defaultProject, isValidName, newPath } from '../../src/autobuilder/model.ts';
import { isSampledPath } from '../../src/autobuilder/modelParse.ts';
import { refitPath } from '../../src/autobuilder/interop/refit.ts';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const alias = {
  name: 'shared-alias',
  setup(b) {
    b.onResolve({ filter: /^@shared\/protocol$/ }, () => ({ path: join(APP, 'shared', 'protocol.ts') }));
  },
};
const out = await build({
  entryPoints: [join(APP, 'src', 'autobuilder', 'store.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  plugins: [alias],
});
const { fileKey, refusedSampledEdit, uniqueName, useAutoBuilder } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const stateWith = (kind, names) => ({ files: Object.fromEntries(names.map((n) => [fileKey(kind, n), {}])), loadErrors: [] });

test('uniqueName: a free name is kept, a taken one gets the next number', () => {
  assert.equal(uniqueName(stateWith('path', []), 'path', 'Left'), 'Left');
  assert.equal(uniqueName(stateWith('path', ['Left']), 'path', 'Left'), 'Left 2');
  assert.equal(uniqueName(stateWith('path', ['Left', 'Left 2']), 'path', 'Left'), 'Left 3');
  assert.equal(uniqueName(stateWith('auto', ['Left']), 'path', 'Left'), 'Left', 'kinds do not share names');
});

test('uniqueName: a 63- or 64-character base is cut so "Name N" stays a valid name', () => {
  for (const len of [62, 63, 64]) {
    const base = 'L'.repeat(len);
    assert.ok(isValidName(base));
    const name = uniqueName(stateWith('path', [base]), 'path', base);
    assert.ok(name.length <= 64, `${len}: ${name.length} characters`);
    assert.ok(isValidName(name), `${len}: ${name}`);
    assert.ok(name.endsWith(' 2'));
  }
  assert.equal(uniqueName(stateWith('path', ['L'.repeat(64)]), 'path', 'L'.repeat(64)), `${'L'.repeat(62)} 2`);
  // the cut lands on a space or a dot: they are trimmed so the name does not end "  2" or ". 2"
  const spaced = `${'A'.repeat(61)} xy`;
  assert.equal(uniqueName(stateWith('auto', [spaced]), 'auto', spaced), `${'A'.repeat(61)} 2`);
  const dotted = `${'B'.repeat(61)}.xy`;
  assert.equal(uniqueName(stateWith('auto', [dotted]), 'auto', dotted), `${'B'.repeat(61)} 2`);
  // two-digit numbers cut one more character
  const long = 'C'.repeat(64);
  const taken = [long, ...Array.from({ length: 8 }, (_, i) => `${'C'.repeat(62)} ${i + 2}`)];
  const tenth = uniqueName(stateWith('path', taken), 'path', long);
  assert.equal(tenth, `${'C'.repeat(61)} 10`);
  assert.ok(isValidName(tenth));
});

/** A sampled path: two locked waypoints and source.sampled (what the Choreo importer writes). */
function sampledPath(name) {
  const p = newPath(name, defaultProject());
  return {
    ...p,
    waypoints: [
      { anchor: { x: 10, y: 10 }, prevControl: null, nextControl: { x: 20, y: 10 }, locked: true },
      { anchor: { x: 40, y: 30 }, prevControl: { x: 30, y: 30 }, nextControl: null, locked: true },
    ],
    source: { tool: 'choreo', file: `${name}.traj`, sampled: true },
  };
}

test('refusedSampledEdit: only a sampled path refuses, and a folder move or clearing sampled goes through', () => {
  const s = sampledPath('Swoop');
  const plain = { ...s, source: undefined };
  assert.equal(refusedSampledEdit(plain, { ...plain, reversed: true }), false, 'a path without source');
  assert.equal(refusedSampledEdit(s, { ...s, reversed: true }), true);
  assert.equal(refusedSampledEdit(s, { ...s, waypoints: s.waypoints.map((w) => ({ ...w, locked: undefined })) }), true, 'unlocking');
  assert.equal(refusedSampledEdit(s, { ...s, folder: 'Choreo' }), false, 'a folder move');
  assert.equal(refusedSampledEdit(s, { ...s, source: { ...s.source, sampled: false } }), false, 'Make editable');
});

test('store: edits to a sampled path are refused; re-fit makes it editable in one undoable step; a whole-document replace goes through', () => {
  const st = () => useAutoBuilder.getState();
  const key = st().addFile({ kind: 'path', name: 'Swoop', doc: sampledPath('Swoop'), savedJson: null, origin: 'import' });
  assert.ok(key);
  const doc = () => st().files[key].doc;
  const before = doc();

  st().editPath('Swoop', (p) => ({ ...p, reversed: true }));
  st().editPath('Swoop', (p) => ({ ...p, waypoints: [...p.waypoints, { anchor: { x: 60, y: 60 }, prevControl: { x: 50, y: 60 }, nextControl: null }] }));
  assert.equal(doc(), before, 'refused edits leave the document as it was');
  assert.equal(st().files[key].history.past.length, 0, 'and record no undo step');

  st().editPath('Swoop', (p) => ({ ...p, folder: 'Choreo' }));
  assert.equal(doc().folder, 'Choreo', 'a folder move goes through');

  const r = refitPath(doc());
  st().editPath('Swoop', () => r.kpath);
  assert.equal(isSampledPath(doc()), false, 'Make editable (re-fit) clears sampled');
  assert.ok(doc().waypoints.every((w) => !w.locked));
  st().editPath('Swoop', (p) => ({ ...p, reversed: true }));
  assert.equal(doc().reversed, true, 'the re-fitted path takes edits');
  st().undo(key);
  st().undo(key);
  assert.equal(isSampledPath(doc()), true, 'Undo brings the sampled path back');

  const robotCopy = { ...sampledPath('Swoop'), goalEndState: { velocityIn: 0, rotationDeg: 90 } };
  st().editPath('Swoop', () => robotCopy, { replace: true });
  assert.equal(doc().goalEndState.rotationDeg, 90, 'the robot copy or a draft replaces it');
});

