// Tag layout tests (7c S11, VISION-TOOLS-SPEC §4.4 and V13): every shipped layout is valid (unique ids, inches, the
// frame note, a cited SDK source, no CAD-derived values), the spec's id sets and sizes, the null poses where the SDK
// gives none, the DECODE frame record, and that field presets and every shipped season pack name known layouts.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  TAG_FRAME_NOTE, TAG_LAYOUT_FORMAT, TAG_LAYOUT_IDS, findTag, isTagLayoutId, layoutTagIds, tagLayout, tagLayoutProblems,
} from '../../src/field/tagLayouts.ts';
import { FIELD_PRESETS } from '../../src/field/presets/index.ts';
import { validateSeason } from '../../shared/season.ts';

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const rawFile = (id) => JSON.parse(readFileSync(new URL(`../../src/field/tagLayouts/${id}.json`, import.meta.url), 'utf8'));

test('the five spec layouts ship and load by id', () => {
  assert.deepEqual([...TAG_LAYOUT_IDS], ['centerstage', 'intothedeep', 'decode', 'biobuzz', 'sample']);
  for (const id of TAG_LAYOUT_IDS) {
    const l = tagLayout(id);
    assert.ok(l, id);
    assert.equal(l.id, id, 'the file id matches its name');
    assert.equal(l.format, TAG_LAYOUT_FORMAT);
    assert.deepEqual(l, rawFile(id), `${id}: the module serves the JSON file unchanged`);
  }
  assert.equal(tagLayout('nope'), undefined);
  assert.equal(tagLayout(undefined), undefined);
  assert.equal(isTagLayoutId('biobuzz'), true);
  assert.equal(isTagLayoutId('BIOBUZZ'), false);
});

test('every layout is valid: unique ids, inches, frame note, and a source', () => {
  for (const id of TAG_LAYOUT_IDS) {
    const l = tagLayout(id);
    assert.deepEqual(tagLayoutProblems(l), [], id);
    const ids = layoutTagIds(l);
    assert.equal(new Set(ids).size, ids.length, `${id}: tag ids are unique`);
    assert.equal(l.units, 'inches', id);
    assert.equal(l.frame.id, 'ftc', id);
    assert.equal(l.frame.note, TAG_FRAME_NOTE, `${id}: the shared frame note`);
    assert.equal(l.source.cadDerived, false, `${id}: no CAD-derived values`);
    assert.match(l.source.text, /AprilTagGameDatabase/, `${id}: cites the SDK database`);
    assert.match(l.source.method, /^org\.firstinspires\.ftc\.vision\.apriltag\.AprilTagGameDatabase\.get\w+TagLibrary\(\)$/);
    assert.match(l.source.artifact, /^org\.firstinspires\.ftc:Vision:\d+\.\d+\.\d+$/);
    assert.doesNotMatch(JSON.stringify(l), /\bCAD-measured|from the CAD\b/i, `${id}: no CAD wording as a source`);
  }
});

test('the frame note states the spec frame: FTC center origin, heading 0 along +X, counterclockwise positive', () => {
  assert.match(TAG_FRAME_NOTE, /origin at the field center/);
  assert.match(TAG_FRAME_NOTE, /heading 0 along \+X/);
  assert.match(TAG_FRAME_NOTE, /counterclockwise positive/);
  assert.match(TAG_FRAME_NOTE, /inches/);
});

test('ids and sizes match the spec table', () => {
  const ids = (id) => layoutTagIds(tagLayout(id)).sort((a, b) => a - b);
  assert.deepEqual(ids('centerstage'), range(1, 10));
  assert.deepEqual(ids('intothedeep'), range(11, 16));
  assert.deepEqual(ids('decode'), range(20, 24));
  assert.deepEqual(ids('biobuzz'), range(30, 45));
  assert.deepEqual(ids('sample'), range(581, 586));
  for (const t of tagLayout('intothedeep').tags) assert.equal(t.size, 4);
  for (const t of tagLayout('decode').tags) assert.equal(t.size, 6.5);
  for (const c of tagLayout('biobuzz').clusters) for (const m of c.members) assert.equal(m.size, 3.25);
});

test('every centerstage and intothedeep tag has a field pose on the walls or backdrops', () => {
  for (const id of ['centerstage', 'intothedeep']) {
    for (const t of tagLayout(id).tags) {
      assert.ok(t.pose, `${id} ${t.id}`);
      assert.ok(Math.max(Math.abs(t.pose.x), Math.abs(t.pose.y)) > 55, `${id} ${t.id} sits near a wall`);
    }
  }
  const t5 = findTag(tagLayout('centerstage'), 5);
  assert.deepEqual([t5.pose.x, t5.pose.y, t5.pose.z], [60.25, -35.41, 4]);
});

test('decode: goals 20 and 24 have poses, the obelisk 21-23 has none, and its frame is recorded', () => {
  const l = tagLayout('decode');
  const pose = (id) => findTag(l, id).pose;
  assert.ok(pose(20) && pose(24));
  for (const id of [21, 22, 23]) assert.equal(pose(id), null, `obelisk ${id}`);
  assert.equal(pose(20).y < 0 && pose(24).y > 0, true, 'blue at -Y and red at +Y in the DECODE frame');
  assert.equal(l.frame.convention, 'decode');
  assert.match(l.frame.seasonNote, /inverted/);
  for (const id of ['centerstage', 'intothedeep', 'biobuzz', 'sample']) assert.equal(tagLayout(id).frame.convention, undefined, id);
});

test('biobuzz: four clusters of four, 3.25 in tags, and no field poses (spec Q2)', () => {
  const l = tagLayout('biobuzz');
  assert.equal(l.tags.length, 0);
  assert.deepEqual(l.clusters.map((c) => c.members.map((m) => m.id)), [range(30, 33), range(34, 37), range(38, 41), range(42, 45)]);
  for (const c of l.clusters) assert.equal(c.pose, null, c.id);
  const t31 = findTag(l, 31);
  assert.equal(t31.pose, null);
  assert.equal(t31.cluster.id, 'red-scoring');
  assert.deepEqual(t31.cluster.offset, { x: -2.75, y: 7.1874, z: -5.622 });
});

test('sample: single tags 583-586 and the 581/582 cluster, all without field poses', () => {
  const l = tagLayout('sample');
  assert.deepEqual(l.tags.map((t) => t.id), range(583, 586));
  assert.deepEqual(l.clusters.map((c) => c.members.map((m) => m.id)), [[581, 582]]);
  for (const t of l.tags) assert.equal(t.pose, null);
  assert.equal(l.clusters[0].pose, null);
});

test('tagLayoutProblems catches duplicates, wrong units, a missing frame note or source, and off-field poses', () => {
  const base = () => structuredClone(tagLayout('intothedeep'));
  let l = base();
  l.tags[1].id = l.tags[0].id;
  assert.ok(tagLayoutProblems(l).some((p) => /used twice/.test(p)));
  l = base();
  l.units = 'mm';
  assert.ok(tagLayoutProblems(l).includes('units: must be inches'));
  l = base();
  l.frame.note = '';
  assert.ok(tagLayoutProblems(l).includes('frame.note: missing'));
  l = base();
  delete l.source;
  assert.ok(tagLayoutProblems(l).includes('source.text: missing'));
  l = base();
  l.source.cadDerived = true;
  assert.ok(tagLayoutProblems(l).includes('source.cadDerived: must be false'));
  l = base();
  l.tags[0].pose.x = 1784; // millimeters, not inches
  assert.ok(tagLayoutProblems(l).some((p) => /off the field/.test(p)));
  l = base();
  l.tags[0].pose.qw = 2;
  assert.ok(tagLayoutProblems(l).some((p) => /unit length/.test(p)));
  const b = structuredClone(tagLayout('biobuzz'));
  b.clusters[1].members[0].id = 30;
  assert.ok(tagLayoutProblems(b).some((p) => /30 is used twice/.test(p)), 'ids are unique across clusters');
  assert.deepEqual(tagLayoutProblems(null), ['layout: not an object']);
});

test('field presets name known layouts, and BIOBUZZ names biobuzz', () => {
  for (const p of FIELD_PRESETS) if (p.tagLayout !== undefined) assert.ok(isTagLayoutId(p.tagLayout), `${p.id} -> ${p.tagLayout}`);
  assert.equal(FIELD_PRESETS.find((p) => p.id === 'biobuzz-2026').tagLayout, 'biobuzz');
  assert.equal(FIELD_PRESETS.find((p) => p.id === 'plain').tagLayout, undefined);
});

test("every shipped season pack's optional tagLayout names a known layout", () => {
  const dir = new URL('../../shared/seasons/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.season.json'));
  assert.ok(files.includes('ftc-2026-biobuzz.season.json'), 'the BIOBUZZ pack ships');
  const packs = {};
  for (const f of files) {
    const { pack, errors } = validateSeason(JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
    assert.deepEqual(errors, [], f);
    packs[f] = pack;
    if (pack.tagLayout === undefined || pack.tagLayout === '') continue;
    assert.ok(isTagLayoutId(pack.tagLayout), `${f} -> ${pack.tagLayout}`);
    const preset = FIELD_PRESETS.find((p) => p.id === pack.fieldPreset);
    if (preset?.tagLayout) assert.equal(preset.tagLayout, pack.tagLayout, `${f}: the pack and its field preset agree`);
  }
  assert.equal(packs['ftc-2026-biobuzz.season.json'].tagLayout, 'biobuzz');
});
