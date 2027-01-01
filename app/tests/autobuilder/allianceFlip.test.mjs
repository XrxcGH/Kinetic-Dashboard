// The alliance flip of this season's field: new projects, files without the key, the field choice, and the warning.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { parseProjectText } from '../../src/autobuilder/modelParse.ts';
import { serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { freshProject } from '../../src/autobuilder/ioCore.ts';
import { flipFix, flipHint, withFieldPreset } from '../../src/autobuilder/presets.ts';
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
