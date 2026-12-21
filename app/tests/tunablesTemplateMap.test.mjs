// Tunables and the Kinetic starter template's map (item 9 S17a; TEMPLATE-SPEC C2): a field the map lists is written to
// the map's file through the target writer (no search), and the map's label and units fill in when the robot sends
// none.  Reads the committed fixtures item 9 S13 writes (robot/sim/assets/template/kinetic/kinetic.template.json and
// tests/fixtures/template/RobotConstants.java).  Nothing here names one template id: the template may change its entries.
// Run: npm test   (node --test; Node runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyTargetEdits } from '../electron/lib/javaPatterns.ts';
import { parseTemplateProject, sourceFieldValue } from '../src/lib/templateProject.ts';
import { changeKey, mapTargetFor, splitByMap, withMapMeta } from '../src/pages/tunables/templateMap.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAP_TEXT = readFileSync(path.join(APP, '..', 'robot', 'sim', 'assets', 'template', 'kinetic', 'kinetic.template.json'), 'utf8');
const RC_TEXT = readFileSync(path.join(APP, 'tests', 'fixtures', 'template', 'RobotConstants.java'), 'utf8');
const tpl = parseTemplateProject(MAP_TEXT);
const javaTargets = tpl.targets.filter((t) => t.shape !== 'projectJson');

/** The JVM class name the robot sends for a target ("org.example.RobotConstants$Drive"), from its runtime path. */
function jvmClass(t) {
  const segs = t.runtime.path.split('.');
  const pkg = segs.slice(0, segs.length - t.classChain.length - 1).join('.');
  return `${pkg}.${t.classChain.join('$')}`;
}

/** The tunable value the robot would send for the field's current source value (null: not a plain literal). */
function robotValue(t) {
  const v = sourceFieldValue(RC_TEXT, t.classChain, t.member);
  if (v == null) return null;
  if (t.valueKind === 'boolean') return v === 'true';
  if (t.valueKind === 'number') return Number(v.replace(/[dDfFlL]$/, ''));
  return v;
}

/** A different value of the same kind. */
function changed(t, v) {
  if (typeof v === 'boolean') return !v;
  if (typeof v === 'number') return v + 1;
  if (t.enumValues?.length > 1) return t.enumValues.find((e) => e !== v);
  return `${v}2`;
}

test('every Java target in the map is found for the field the robot sends, and a same-named class elsewhere is not', () => {
  assert.ok(javaTargets.length > 0);
  for (const t of javaTargets) {
    const hit = mapTargetFor({ className: jvmClass(t), name: t.member }, tpl);
    assert.ok(hit, `${t.id} is found`);
    assert.equal(hit.file, t.file);
    assert.equal(hit.member, t.member);
  }
  const t = javaTargets[0];
  assert.equal(mapTargetFor({ className: `com.other.${t.classChain.join('$')}`, name: t.member }, tpl), null);
  assert.equal(mapTargetFor({ className: jvmClass(t), name: 'NO_SUCH_FIELD' }, tpl), null);
  assert.equal(mapTargetFor({ className: jvmClass(t), name: t.member }, null), null);
  // Project values (kinetic.project.json) are not Java fields.
  for (const p of tpl.targets.filter((x) => x.shape === 'projectJson')) {
    assert.equal(mapTargetFor({ className: p.classChain.join('$'), name: p.member }, tpl), null, p.id);
  }
});

test('an entry without a runtime path matches by its class chain and member', () => {
  const t = { ...javaTargets[0] };
  delete t.runtime;
  const project = { ...tpl, targets: [t] };
  assert.equal(mapTargetFor({ className: `any.pkg.${t.classChain.join('$')}`, name: t.member }, project), t);
  assert.equal(mapTargetFor({ className: `any.pkg.Other$${t.classChain.at(-1)}`, name: t.member }, project), null);
});

test('the map label and units show only where the robot sends none', () => {
  const t = javaTargets.find((x) => x.label && x.units);
  assert.ok(t, 'the map has an entry with a label and units');
  const bare = { id: `${t.classChain.join('.')}.${t.member}`, group: t.classChain.join('.'), name: t.member, className: jvmClass(t), type: 'double', value: 1, defaultValue: 1, saved: false, modified: false };
  const own = { ...bare, label: 'Own label', units: 'own units' };
  const other = { ...bare, name: 'NOT_IN_MAP', id: 'x.NOT_IN_MAP' };
  const groups = [{ name: bare.group, className: bare.className, fields: [bare, own, other] }];
  const out = withMapMeta(groups, tpl);
  assert.equal(out[0].fields[0].label, t.label);
  assert.equal(out[0].fields[0].units, t.units);
  assert.equal(out[0].fields[1], own, 'the robot label and units are kept');
  assert.equal(out[0].fields[2], other, 'a field the map does not list is kept');
  assert.equal(withMapMeta(groups, null), groups);
  const unchanged = [{ name: 'g', className: 'g', fields: [own] }];
  assert.equal(withMapMeta(unchanged, tpl), unchanged, 'nothing to fill: the same groups');
});

test('changes the map lists go to its file; array values and fields it does not list keep the search', () => {
  const t = javaTargets.find((x) => x.valueKind === 'number');
  const listed = { className: jvmClass(t), field: t.member, type: 'double', value: 2.5 };
  const array = { ...listed, type: 'double[]', value: [1, 2] };
  const unlisted = { className: 'org.example.Other', field: 'GAIN', type: 'double', value: 1 };
  const { mapped, rest } = splitByMap([listed, array, unlisted], tpl);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].change, listed);
  assert.equal(mapped[0].edit.file, t.file);
  assert.deepEqual(mapped[0].edit.classChain, t.classChain);
  assert.equal(mapped[0].edit.member, t.member);
  assert.equal(mapped[0].edit.value, 2.5);
  assert.deepEqual(rest, [array, unlisted]);
  assert.deepEqual(splitByMap([listed], null), { mapped: [], rest: [listed] });
  assert.equal(changeKey(listed), `${listed.className}#${listed.field}`);
});

test('a writer dry run on the fixture RobotConstants writes every changed field the map lists, in place', () => {
  const seen = new Set();
  const changes = [];
  for (const t of javaTargets) {
    const key = `${t.classChain.join('.')}.${t.member}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const v = robotValue(t);
    if (v == null) continue;
    changes.push({ t, change: { className: jvmClass(t), field: t.member, type: typeof v === 'number' ? 'double' : typeof v, value: changed(t, v) } });
  }
  assert.ok(changes.length > 0);
  const { mapped, rest } = splitByMap(changes.map((c) => c.change), tpl);
  assert.deepEqual(rest, [], 'every listed field has a target edit');
  const files = new Set(mapped.map((m) => m.edit.file));
  assert.equal(files.size, 1, 'one file: the map names RobotConstants.java');
  const { text, results } = applyTargetEdits(RC_TEXT, [...files][0], mapped.map((m) => m.edit));
  for (const r of results) assert.equal(r.status, 'ok', `${r.id}: ${r.status} ${r.error ?? ''}`);
  for (const { t, change } of changes) {
    const now = sourceFieldValue(text, t.classChain, t.member);
    if (typeof change.value === 'number') assert.equal(Number(now.replace(/[dDfFlL]$/, '')), change.value, `${t.id} holds the new value`);
    else assert.equal(now, String(change.value), `${t.id} holds the new value`);
  }
});
