// The alliance flip of this season's field: new projects, files without the key, the field choice, and the warning.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { parseProjectText } from '../../src/autobuilder/modelParse.ts';
import { serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { freshProject } from '../../src/autobuilder/ioCore.ts';
import { flipFix, flipHint, withFieldPreset } from '../../src/autobuilder/presets.ts';
import { misplacedMirrors, mirrorKeepOut, syncMirrors, updateKeepOut, withAllianceFlip } from '../../src/autobuilder/panels/logic.ts';
import { flipShape } from '../../src/autobuilder/canvas/geometry.ts';
import { flipPoint } from '../../src/autobuilder/math/frames.ts';
import { BIOBUZZ_2026_3D } from '../../src/field/presets/biobuzz2026.3d.ts';
import { FIELD_PRESETS } from '../../src/field/presets/index.ts';
import { io, useAutoBuilder, useRobot } from './ioHarness.mjs';

const BIOBUZZ = FIELD_PRESETS.find((p) => p.id === 'biobuzz-2026');

test('a new project uses rotate180; a file without the key still reads as mirrorX', () => {
  assert.equal(defaultProject().allianceFlip, 'rotate180');
  assert.equal(freshProject().allianceFlip, 'rotate180');
  const file = JSON.parse(serializeProject(defaultProject()));
  delete file.allianceFlip;
  assert.equal(parseProjectText(JSON.stringify(file)).value.allianceFlip, 'mirrorX');
});

test('files without a project file keep the flip the robot runs them with', async () => {
  const text = serializePath(newPath('Lane', defaultProject()));
  globalThis.fetch = async (url) => {
    if (new URL(url).searchParams.get('path') === null)
      return Response.json({ root: '/', apkTime: null, version: 1, files: [{ path: 'paths/Lane.kpath', size: text.length, mtime: 0, hash: '0', source: 'sdcard', sdcard: true, apk: false }] });
    return new Response(text);
  };
  useRobot.setState({ status: 'connected', source: 'live' });
  assert.equal(await io.openLocation({ kind: 'robot' }, { skipConfirm: true, quiet: true }), true);
  assert.equal(useAutoBuilder.getState().project.allianceFlip, 'mirrorX');
});

test('choosing the BIOBUZZ field sets the rule in one undo step', () => {
  const st = () => useAutoBuilder.getState();
  st().reset();
  st().editProject((p) => ({ ...p, fieldPreset: 'plain', allianceFlip: 'mirrorX' }));
  const steps = st().projectEntry.history.past.length;
  st().editProject((p) => withFieldPreset(p, 'biobuzz-2026'), { gesture: 'preset-test' });
  assert.equal(st().project.allianceFlip, 'rotate180');
  assert.equal(st().projectEntry.history.past.length, steps + 1);
  st().undo('project');
  assert.equal(st().project.fieldPreset, 'plain');
  assert.equal(st().project.allianceFlip, 'mirrorX');
  assert.equal(withFieldPreset({ ...defaultProject(), allianceFlip: 'none' }, 'biobuzz-2026').allianceFlip, 'none', 'a team that draws both alliances');
  // a field with no known rule leaves the choice alone
  assert.equal(withFieldPreset({ ...defaultProject(), allianceFlip: 'mirrorY' }, 'plain').allianceFlip, 'mirrorY');
});

test('a mirrored no-go area moves with the rule and the field size, and Undo brings both back', () => {
  const st = () => useAutoBuilder.getState();
  const area = { id: 'a', name: 'A', shape: { type: 'circle', cx: 30, cy: 20, r: 5 }, marginIn: 1, alliance: 'both', autoOnly: false, enabled: true };
  const base = { ...defaultProject(), fieldPreset: 'biobuzz-2026', fieldSizeIn: 141.348, frame: 'pedro', allianceFlip: 'mirrorX', keepOut: [area] };
  const project = { ...base, keepOut: [area, mirrorKeepOut(base, area)] };
  const at = (p) => [p.keepOut[1].shape.cx, p.keepOut[1].shape.cy];
  assert.deepEqual(at(project), [111.348, 20]);
  const ways = { 'the list and both buttons': (p) => withAllianceFlip(p, 'rotate180'), 'the field preset': (p) => withFieldPreset(p, 'biobuzz-2026') };
  for (const [name, change] of Object.entries(ways)) {
    st().reset();
    st().editProject(() => project);
    const steps = st().projectEntry.history.past.length;
    st().editProject(change);
    assert.deepEqual(at(st().project), [111.348, 121.348], name);
    assert.deepEqual(st().project.keepOut[0], area, `${name}: the original stays`);
    assert.equal(st().projectEntry.history.past.length, steps + 1, `${name}: one undo step`);
    st().undo('project');
    assert.equal(st().project.allianceFlip, 'mirrorX', name);
    assert.deepEqual(at(st().project), [111.348, 20], `${name}: undone`);
  }
  assert.deepEqual(at(syncMirrors({ ...project, fieldSizeIn: 144 })), [114, 20]);
  // without a rule the copy stays, also when somebody edits the original
  const none = withAllianceFlip(project, 'none');
  assert.deepEqual(at(none), [111.348, 20]);
  assert.deepEqual(at(updateKeepOut(none, 'a', { marginIn: 2 })), [111.348, 20]);
});

test('a flipped no-go area that an older version left behind is found, and moving it settles that', () => {
  const shapes = [
    { type: 'rect', cx: 30, cy: 20, w: 12, h: 8, rotationDeg: 20 },
    { type: 'circle', cx: 30, cy: 20, r: 5 },
    { type: 'polygon', points: [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 15, y: 25 }] },
  ];
  for (const shape of shapes) {
    const area = { id: 'a', name: 'A', shape, marginIn: 1, alliance: 'red', autoOnly: false, enabled: true };
    const base = { ...defaultProject(), fieldPreset: 'biobuzz-2026', fieldSizeIn: 141.348, frame: 'pedro', allianceFlip: 'mirrorX', keepOut: [area] };
    const good = { ...base, keepOut: [area, mirrorKeepOut(base, area)] };
    const ids = (p) => misplacedMirrors(p).map((k) => k.id);
    assert.deepEqual(ids(good), [], shape.type);
    // what 1.9.39 did: only the rule changed
    const left = { ...good, allianceFlip: 'rotate180' };
    assert.deepEqual(ids(left), [good.keepOut[1].id], shape.type);
    assert.deepEqual(ids(syncMirrors(left)), [], shape.type);
    assert.deepEqual(ids({ ...left, allianceFlip: 'none' }), [], shape.type);
  }
  const rect = { id: 'a', name: 'A', shape: { ...shapes[0], rotationDeg: 0 }, marginIn: 1, alliance: 'red', autoOnly: false, enabled: true };
  const turning = { ...defaultProject(), fieldSizeIn: 141.348, frame: 'pedro', allianceFlip: 'rotate180', keepOut: [rect] };
  const copy = mirrorKeepOut(turning, rect);
  const with180 = (shape) => misplacedMirrors({ ...turning, keepOut: [rect, { ...copy, shape: { ...copy.shape, ...shape } }] }).length;
  assert.equal(with180({ rotationDeg: 0 }), 0);
  assert.equal(with180({ rotationDeg: 180 }), 0);
  assert.equal(with180({ rotationDeg: 90 }), 1);
  assert.equal(with180({ cx: copy.shape.cx + 0.01 }), 0, 'rounding');
  assert.equal(with180({ cx: copy.shape.cx + 1 }), 1);
  // the row and its button
  const panel = readFileSync(new URL('../../src/autobuilder/panels/IssuesPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /const moved = misplacedMirrors\(project\);\s+if \(moved\.length\)\s+rows\.push/);
  assert.match(panel, /kind === 'mirrors'\) \{\s+editProject\(syncMirrors\);/);
});

test('the list and both buttons set the rule with withAllianceFlip, so the mirrored no-go areas move too', () => {
  for (const [file, count] of [['IssuesPanel.tsx', 1], ['projectSettings/FieldTab.tsx', 2]]) {
    const code = readFileSync(new URL(`../../src/autobuilder/panels/${file}`, import.meta.url), 'utf8');
    assert.equal(code.split('withAllianceFlip(p, ').length - 1, count, file);
    assert.doesNotMatch(code, /\ballianceFlip:/, file);
  }
});

test('Use Rotate 180° keeps the focus on the list, and Undo works from there', () => {
  const read = (rel) => readFileSync(new URL(`../../src/autobuilder/${rel}`, import.meta.url), 'utf8');
  const tab = read('panels/projectSettings/FieldTab.tsx');
  assert.match(tab, /<div ref=\{alliancesRef\}>/);
  assert.match(tab, /withAllianceFlip\(p, fix\.flip\)[\s\S]{0,200}alliancesRef\.current\?\.querySelector\('select'\)\?\.focus\(\);/);
  // a list counts as a text target (lib/dom.ts), which keeps Ctrl+Z for itself: not one in Project settings
  assert.match(read('AutoBuilderPage.tsx'), /if \(text && !\(inProjectDialog && e\.target instanceof HTMLSelectElement\)\) return;/);
});

test('the warning: a mirror rule on BIOBUZZ only', () => {
  const p = defaultProject();
  for (const allianceFlip of ['mirrorX', 'mirrorY']) assert.equal(flipFix({ ...p, allianceFlip }).flip, 'rotate180', allianceFlip);
  for (const allianceFlip of ['rotate180', 'none']) assert.equal(flipFix({ ...p, allianceFlip }), null, allianceFlip);
  assert.equal(flipFix({ ...p, fieldPreset: 'plain', allianceFlip: 'mirrorX' }), null);
  assert.equal(flipFix({ ...p, fieldPreset: 'some-other', allianceFlip: 'mirrorX' }), null);
  const { text } = flipFix({ ...p, allianceFlip: 'mirrorX', defaultAlliance: 'blue' });
  assert.match(text, /drawn for blue .* on red/);
  assert.match(text, /paths on red change with it\. Then save the project, send it to the robot or deploy it again/);
});

test('Plain tiles with a mirror rule: one sentence in the hint, no warning', () => {
  const p = { ...defaultProject(), fieldPreset: 'plain' };
  for (const allianceFlip of ['mirrorX', 'mirrorY']) assert.match(flipHint({ ...p, allianceFlip }), /For BIOBUZZ, the rule must be Rotate 180°\./, allianceFlip);
  for (const allianceFlip of ['rotate180', 'none']) assert.doesNotMatch(flipHint({ ...p, allianceFlip }), /BIOBUZZ/, allianceFlip);
});

test('a new project gets the rule of its own field preset', () => {
  for (const preset of FIELD_PRESETS) assert.equal(freshProject({ preset: preset.id }).allianceFlip, preset.allianceFlip ?? 'rotate180', preset.id);
  // a later season whose field mirrors must not start with this season's rule
  FIELD_PRESETS.push({ id: 'test-mirrored', name: 'Test', size: 144, tiles: 6, ops: [], allianceFlip: 'mirrorY' });
  try {
    assert.equal(freshProject({ preset: 'test-mirrored' }).allianceFlip, 'mirrorY');
  } finally {
    FIELD_PRESETS.pop();
  }
});

/** The floor tape of each preset that Kinetic has in 3D. */
const TAPE = { 'biobuzz-2026': BIOBUZZ_2026_3D.tape };

test('every field with zones names its rule, and the rule takes each red zone and tape strip onto a blue one of its kind', () => {
  const withZones = FIELD_PRESETS.filter((p) => p.zones?.length);
  assert.ok(withZones.length > 0);
  for (const preset of withZones) {
    const { allianceFlip: rule, size } = preset;
    assert.ok(rule, `${preset.id} names its rule`);
    // Pedro inches as [minX, minY, maxX, maxY]; the kind is the id without the alliance and the strip's own name
    const box = (xs, ys) => [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const zoneBox = (s) => box([s.cx - s.w / 2, s.cx + s.w / 2], [s.cy - s.h / 2, s.cy + s.h / 2]);
    const items = [
      ...preset.zones.map((z) => ({ id: z.id, alliance: z.alliance, kind: `zone ${z.id.split('.')[0]}`, box: zoneBox(z.shape), turned: zoneBox(flipShape(z.shape, rule, 'pedro', size)) })),
      ...(TAPE[preset.id] ?? []).map((s) => {
        const [a, b] = [s.min, s.max].map(([x, y]) => flipPoint(rule, 'pedro', size, x, y));
        return { id: s.id, alliance: s.alliance, kind: s.id.split('.').slice(0, 2).join('.'), box: box([s.min[0], s.max[0]], [s.min[1], s.max[1]]), turned: box([a.x, b.x], [a.y, b.y]) };
      }),
    ];
    const red = items.filter((i) => i.alliance === 'red');
    assert.ok(red.length > 0, preset.id);
    // the preset's coordinates are rounded to 0.001 in
    const misses = red.filter((r) => !items.some((o) => o.alliance === 'blue' && o.kind === r.kind && o.box.every((v, k) => Math.abs(v - r.turned[k]) < 0.01)));
    assert.deepEqual(misses.map((m) => m.id), [], `${preset.id} ${rule}: ${red.length - misses.length} of ${red.length} fit`);
  }
});
