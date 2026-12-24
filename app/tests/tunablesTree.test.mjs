// The Tunables page tree (src/pages/tunables/tree.ts) with nested-object tunables: the
// robot sends a PARAMS-style object as the group "Owner.PARAMS" (and deeper objects as "Owner.PARAMS.inner"), and the
// tree nests each one under its owner by splitting on dots, with no tree change. Totals, modified counts, collapse,
// selection, and doc lookup work for the nested groups as for nested classes; the per-field source key passes through.
// tree.ts imports its search helpers without a file extension, so it is bundled with esbuild into a fresh OS temp folder.
// Run: npm test
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp;
let T;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-tunables-tree-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  const entry = path.join(APP, 'src/pages/tunables/tree.ts').replace(/\\/g, '/');
  await build({
    stdin: { contents: `export * from ${JSON.stringify(entry)};`, resolveDir: APP, loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    alias: { '@shared': path.join(APP, 'shared') },
  });
  T = createRequire(import.meta.url)(bundle);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const PKG = 'org.firstinspires.ftc.teamcode.';

/** One field as the robot sends it (Tunables.fieldJson), source key included. */
function field(group, name, extra = {}) {
  return {
    id: `${group}.${name}`,
    group,
    name,
    className: `${PKG}MecanumDrive$Params`,
    type: 'double',
    value: 1,
    defaultValue: 1,
    saved: false,
    modified: false,
    source: 'kinetic',
    ...extra,
  };
}

/** A drive class with one static field, a PARAMS object, and two object levels inside it. */
function groups() {
  return [
    { name: 'MecanumDrive.PARAMS.feedforward', className: `${PKG}MecanumDrive$Feedforward`, fields: [field('MecanumDrive.PARAMS.feedforward', 'kS'), field('MecanumDrive.PARAMS.feedforward', 'kV', { modified: true })] },
    { name: 'MecanumDrive', className: `${PKG}MecanumDrive`, fields: [field('MecanumDrive', 'MAX_POWER', { className: `${PKG}MecanumDrive` })] },
    { name: 'MecanumDrive.PARAMS', className: `${PKG}MecanumDrive$Params`, fields: [field('MecanumDrive.PARAMS', 'inPerTick', { modified: true }), field('MecanumDrive.PARAMS', 'lateralInPerTick'), field('MecanumDrive.PARAMS', 'trackWidthTicks')] },
    { name: 'MecanumDrive.PARAMS.feedforward.limits', className: `${PKG}MecanumDrive$Limits`, fields: [field('MecanumDrive.PARAMS.feedforward.limits', 'maxVel')] },
    { name: 'DemoParams.PARAMS', className: 'com.kinetic.sim.interop.DemoParams$Params', fields: [field('DemoParams.PARAMS', 'trackWidth', { source: 'ftcDashboard' })] },
  ];
}

test('Owner.PARAMS.leaf nests under its owner, one node per object level', () => {
  const roots = T.buildTree(groups());
  assert.deepEqual(roots.map((n) => n.key), ['DemoParams', 'MecanumDrive']);
  const drive = roots[1];
  assert.equal(drive.label, 'MecanumDrive');
  assert.equal(drive.depth, 0);
  assert.deepEqual(drive.children.map((n) => n.key), ['MecanumDrive.PARAMS']);
  const params = drive.children[0];
  assert.equal(params.label, 'PARAMS');
  assert.equal(params.depth, 1);
  assert.deepEqual(params.children.map((n) => n.key), ['MecanumDrive.PARAMS.feedforward']);
  const ff = params.children[0];
  assert.equal(ff.depth, 2);
  assert.deepEqual(ff.children.map((n) => [n.key, n.label, n.depth]), [['MecanumDrive.PARAMS.feedforward.limits', 'limits', 3]]);
});

test('totals and modified counts add up through the object levels', () => {
  const [demo, drive] = T.buildTree(groups());
  assert.equal(drive.total, 7);
  assert.equal(drive.modified, 2);
  const params = drive.children[0];
  assert.equal(params.total, 6);
  assert.equal(params.modified, 2);
  assert.equal(params.children[0].total, 3);
  // an owner with no fields of its own still gets a node for its object
  assert.equal(demo.total, 1);
  assert.deepEqual(demo.children.map((n) => n.key), ['DemoParams.PARAMS']);
});

test('collapsing the owner hides its object groups; selecting an object includes the deeper ones', () => {
  const roots = T.buildTree(groups());
  const open = T.flattenTree(roots, new Set()).map((n) => n.key);
  assert.deepEqual(open, ['DemoParams', 'DemoParams.PARAMS', 'MecanumDrive', 'MecanumDrive.PARAMS', 'MecanumDrive.PARAMS.feedforward', 'MecanumDrive.PARAMS.feedforward.limits']);
  const shut = T.flattenTree(roots, new Set(['MecanumDrive.PARAMS'])).map((n) => n.key);
  assert.deepEqual(shut, ['DemoParams', 'DemoParams.PARAMS', 'MecanumDrive', 'MecanumDrive.PARAMS']);
  assert.equal(T.groupInSelection('MecanumDrive.PARAMS.feedforward', 'MecanumDrive.PARAMS'), true);
  assert.equal(T.groupInSelection('MecanumDrive.PARAMS', 'MecanumDrive'), true);
  assert.equal(T.groupInSelection('MecanumDrive', 'MecanumDrive.PARAMS'), false);
  assert.equal(T.groupInSelection('MecanumDrive.PARAMSX', 'MecanumDrive.PARAMS'), false);
});

test('a nested leaf finds its doc by the class that declares it, and the source key changes no lookup', () => {
  const doc = { className: `${PKG}MecanumDrive.Params`, field: 'inPerTick', doc: 'Inches per encoder tick.' };
  const index = T.indexDocs([doc]);
  const leaf = groups()[2].fields[0];
  assert.equal(T.lookupDoc(index, leaf), doc);
  assert.equal(T.docKey(leaf.className, leaf.name), `${PKG}MecanumDrive.Params#inPerTick`);
  assert.equal(T.simpleClass(leaf.className), 'Params');
  const filters = { modified: false, saved: false, readOnly: false };
  assert.equal(T.fieldMatches(leaf, ['params', 'inpertick'], filters), true);
  // the source key never changes how a field is found, and buildTree counts every field whatever its source
  for (const source of ['kinetic', 'ftcDashboard', 'panels', undefined]) {
    assert.equal(T.fieldMatches({ ...leaf, source }, ['params', 'inpertick'], filters), true, String(source));
  }
  const mixed = groups().map((g) => ({ ...g, fields: g.fields.map((f, i) => ({ ...f, source: ['kinetic', 'ftcDashboard', 'panels'][i % 3] })) }));
  assert.equal(T.buildTree(mixed)[1].total, 7);
});

test('row text: the marker word leaves the doc (a note in parentheses is kept), long docs get an excerpt', () => {
  assert.deepEqual(T.splitDocMarker('TUNE: Heading tolerance in degrees.', 'TUNE'), { text: 'Heading tolerance in degrees.', note: '' });
  assert.deepEqual(T.splitDocMarker('FIXED (CAD): Wheel base, center to center.', 'FIXED'), { text: 'Wheel base, center to center.', note: 'CAD' });
  assert.deepEqual(T.splitDocMarker('// VERIFY - measure on the real robot', 'VERIFY'), { text: 'measure on the real robot', note: '' });
  // no badge, or a doc that does not start with the badge's marker: unchanged
  assert.deepEqual(T.splitDocMarker('TUNE: x', undefined), { text: 'TUNE: x', note: '' });
  assert.deepEqual(T.splitDocMarker('Tune this on the field.', 'TUNE'), { text: 'Tune this on the field.', note: '' });

  assert.equal(T.docExcerpt('Short doc.'), null);
  assert.equal(T.docExcerpt('x'.repeat(T.DOC_LONG)), null);
  const sentences = 'The flywheel speed for each distance, from the shot table on the robot. ' + 'Add one row per distance you tested, closest first, and keep the speeds in ticks per second. '.repeat(3);
  assert.equal(T.docExcerpt(sentences), 'The flywheel speed for each distance, from the shot table on the robot.');
  const words = 'word '.repeat(60).trim();
  const cut = T.docExcerpt(words);
  assert.ok(cut.endsWith('word…') && cut.length <= 162, cut);
});

test('row values: at most 6 significant digits, whole numbers exact, enums unquoted', () => {
  assert.equal(T.shortValueText(58.92400000000001), '58.924');
  assert.equal(T.shortValueText(0.1 + 0.2), '0.3');
  assert.equal(T.shortValueText(2147483647), '2147483647');
  assert.equal(T.shortValueText([1.23456789, 2]), '[1.23457, 2]');
  assert.equal(T.shortValueText('RED', 'enum'), 'RED');
  assert.equal(T.shortValueText('RED', 'String'), '"RED"');
  assert.equal(T.shortValueText(true), 'true');
});

test('read-only words: the robot library\'s final reasons read plainly, any other reason stays as sent', () => {
  const plain = "This value is fixed in the code. Remove the word 'final' in your code to change it here.";
  for (const r of [
    "static final: javac copies the value into the code; remove 'final' to tune it",
    "static final: remove 'final' to tune it",
    "final: remove 'final' to tune it",
  ]) assert.equal(T.readOnlyWords(r), plain, r);
  assert.equal(T.readOnlyWords(' Not a supported type '), 'Not a supported type');
});

test('read-only summary: the count, the most common reason, and its short form', () => {
  const long = "static final: javac copies the value into the code; remove 'final' to tune it";
  const fields = [
    { readOnly: true, readOnlyReason: long },
    { readOnly: true, readOnlyReason: long },
    { readOnly: true, readOnlyReason: "static final: remove 'final' to tune it" },
    { readOnly: false },
  ];
  assert.deepEqual(T.readOnlySummary(fields), { count: 3, reason: long, short: 'static final', words: T.readOnlyWords(long) });
  assert.deepEqual(T.readOnlySummary([{ readOnly: true }]), { count: 1, reason: '', short: '', words: '' });
  assert.deepEqual(T.readOnlySummary([{ readOnly: true, readOnlyReason: 'Not a supported type' }]), { count: 1, reason: 'Not a supported type', short: '', words: 'Not a supported type' });
  assert.deepEqual(T.readOnlySummary([]), { count: 0, reason: '', short: '', words: '' });
});
