// Unit tests for the tunable source badge helpers in src/components/tunables/tunableMeta.ts: the
// field's `source` key becomes "Kinetic", "FTC Dashboard @Config", or "Panels @Configurable", and only a field from an
// FTC Dashboard @Config class gets the note "Also editable in FTC Dashboard. The last change wins."
// Also checks that the Tunables page, the editor, and the OpMode runner use them, so the badge and "then TeleOp" line
// stay wired.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FTC_DASHBOARD_NOTE,
  SOURCE_HINT,
  SOURCE_LABEL,
  sourceNote,
  tunableSource,
} from '../src/components/tunables/tunableMeta.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

test('tunableSource: the known sources as sent, anything else Kinetic', () => {
  assert.equal(tunableSource({ source: 'ftcDashboard' }), 'ftcDashboard');
  assert.equal(tunableSource({ source: 'panels' }), 'panels');
  assert.equal(tunableSource({ source: 'kinetic' }), 'kinetic');
  assert.equal(tunableSource({}), 'kinetic', 'absent means Kinetic (protocol TunableFieldMeta.source)');
  assert.equal(tunableSource({ source: undefined }), 'kinetic');
  assert.equal(tunableSource({ source: null }), 'kinetic');
  assert.equal(tunableSource({ source: 'FTCDASHBOARD' }), 'kinetic', 'the key is case sensitive, like the robot sends it');
  assert.equal(tunableSource({ source: 'somethingNew' }), 'kinetic');
  assert.equal(tunableSource({ source: 42 }), 'kinetic');
});

test('SOURCE_LABEL: the badge text names the library and its annotation', () => {
  const label = (f) => SOURCE_LABEL[tunableSource(f)];
  assert.equal(label({ source: 'ftcDashboard' }), 'FTC Dashboard @Config');
  assert.equal(label({ source: 'panels' }), 'Panels @Configurable');
  assert.equal(label({ source: 'kinetic' }), 'Kinetic');
  assert.equal(label({}), 'Kinetic');
});

test('sourceNote: only an FTC Dashboard field gets the note', () => {
  assert.equal(FTC_DASHBOARD_NOTE, 'Also editable in FTC Dashboard. The last change wins.');
  assert.equal(sourceNote({ source: 'ftcDashboard' }), FTC_DASHBOARD_NOTE);
  assert.equal(sourceNote({ source: 'panels' }), '');
  assert.equal(sourceNote({ source: 'kinetic' }), '');
  assert.equal(sourceNote({}), '');
});

test('every source has a label and a tooltip that is a full sentence', () => {
  for (const s of ['kinetic', 'ftcDashboard', 'panels']) {
    assert.ok(SOURCE_LABEL[s] && SOURCE_LABEL[s].trim() === SOURCE_LABEL[s], `label for ${s}`);
    assert.match(SOURCE_HINT[s], /^[A-Z].*\.$/, `tooltip for ${s}`);
  }
  assert.equal(new Set(Object.values(SOURCE_LABEL)).size, 3, 'labels are distinct');
});

test('the Tunables page shows the badge when sources are mixed or the field is not from Kinetic, and the note on every row', () => {
  const page = read('pages/TunablesPage.tsx');
  const row = read('pages/tunables/TunableRow.tsx');
  assert.match(row, /\{\(showSource \|\| tunableSource\(field\) !== 'kinetic'\) && <TunableSourceBadge field=\{field\} \/>\}/);
  assert.match(page, /new Set\(allFields\.map\(\(f\) => tunableSource\(f\)\)\)\.size > 1/, 'showSource: more than one source on the page');
  assert.match(row, /<TunableSourceNote field=\{field\} \/>/);
  const editor = read('components/tunables/TunableEditor.tsx');
  assert.match(editor, /export function TunableSourceBadge/);
  assert.match(editor, /<span className="sr-only">Source: <\/span>/, 'screen readers hear "Source:" before the badge text');
  assert.match(editor, /export function TunableSourceNote/);
});

test('the OpMode runner says "Then TeleOp: <name>" under an Autonomous with an autoTransition', () => {
  const runner = read('components/OpModeRunner.tsx');
  assert.match(runner, /export function autoTransitionOf/);
  assert.match(runner, /info\.flavor !== 'AUTONOMOUS'/, 'only an Autonomous');
  assert.match(runner, /Then TeleOp: \{next\}/);
  assert.match(runner, /<AutoTransitionLine info=\{selInfo\} id=\{transitionId\} \/>/, 'under the chosen Autonomous');
  assert.match(runner, /aria-describedby=\{selTransition \? transitionId : undefined\}/, 'the select is described by it');
});
