// Field frames and rectangular presets (item 12 plan P2 and P6): `FrameSpec` data for the Pedro, FTC, and WPILib frames,
// and `FieldPreset` gains length, width, unit, origin, frames, and alliance flip with square defaults.  The drawing
// inputs of the BIOBUZZ and plain presets are exactly what 1.9.7 drew, and the drawing code reads none of the new
// fields, so both render pixel-identical (the browser check is scripts/ui-audit/field-parity.mjs).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

// The presets import the season module without the .ts suffix in places (Vite resolves it; plain Node does not).
const hook = [
  'export async function resolve(spec, ctx, next) {',
  '  try { return await next(spec, ctx); } catch (e) {',
  "    if (/^[.][.]?[/]/.test(spec) && !/[.][a-z]+$/.test(spec)) return next(spec + '.ts', ctx);",
  '    throw e;',
  '  }',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const { FRAME_IDS, FRAME_SPECS, convertLength, frameSpec, isFrameId, lengthFactor } = await import('../../shared/frame.ts');
const P = await import('../../src/field/presets/index.ts');
const { BIOBUZZ_2026 } = await import('../../src/field/presets/biobuzz2026.ts');
const { BIOBUZZ_2026_ZONES } = await import('../../src/field/presets/biobuzz2026.zones.ts');
const { pedroPointToFrame } = await import('../../src/field/routePlan.ts');

const NEW_KEYS = ['length', 'width', 'unit', 'origin', 'frames', 'allianceFlip'];
const without = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const src = (rel) => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8');

test('P2: the built-in frames', () => {
  assert.deepEqual([...FRAME_IDS], ['pedro', 'ftc', 'wpilib-blue']);
  assert.deepEqual(
    FRAME_IDS.map((id) => [id, FRAME_SPECS[id].unit, FRAME_SPECS[id].origin]),
    [
      ['pedro', 'in', 'red-audience-corner'],
      ['ftc', 'in', 'field-center'],
      ['wpilib-blue', 'm', 'blue-wall-corner'],
    ],
  );
  assert.ok(Object.isFrozen(FRAME_SPECS) && Object.isFrozen(FRAME_SPECS.pedro));
  assert.equal(frameSpec('ftc'), FRAME_SPECS.ftc);
  assert.equal(frameSpec('wpilib'), null);
  assert.equal(isFrameId('pedro'), true);
  assert.equal(isFrameId(3), false);
  // the FTC frame's axes, as routePlan converts them: +y of 'ftc' is +x of Pedro (red wall toward blue), and +x of 'ftc'
  // is -y of Pedro (toward the audience)
  const S = 144;
  assert.deepEqual(pedroPointToFrame('ftc', S, S / 2 + 1, S / 2), [0, 1]);
  assert.deepEqual(pedroPointToFrame('ftc', S, S / 2, S / 2 - 1), [1, 0]);
  assert.match(FRAME_SPECS.pedro.axes.x, /red alliance wall toward blue/);
  assert.match(FRAME_SPECS.ftc.axes.y, /red alliance wall toward blue/);
  assert.match(FRAME_SPECS.ftc.axes.x, /audience/);
});

test('P2: lengths convert between inches and meters', () => {
  assert.equal(lengthFactor('in', 'in'), 1);
  assert.ok(Math.abs(convertLength(0.0254, 'm', 'in') - 1) < 1e-12);
  assert.ok(Math.abs(convertLength(1, 'm', 'in') - 39.37007874015748) < 1e-12);
  assert.ok(Math.abs(convertLength(141.348, 'in', 'm') - 3.5902392) < 1e-9);
  assert.equal(convertLength(5, 'm', 'm'), 5);
});

test('P6: BIOBUZZ and plain keep exactly the drawing inputs 1.9.7 had', () => {
  const biobuzz = P.FIELD_PRESETS.find((p) => p.id === 'biobuzz-2026');
  const plain = P.FIELD_PRESETS.find((p) => p.id === 'plain');
  assert.deepEqual(without(biobuzz, NEW_KEYS), { ...BIOBUZZ_2026, zones: BIOBUZZ_2026_ZONES, tagLayout: 'biobuzz' });
  assert.equal(biobuzz.ops, BIOBUZZ_2026.ops, 'the same ops list');
  assert.deepEqual(without(plain, NEW_KEYS), { id: 'plain', name: 'Plain tiles', size: 0, tiles: 6, ops: [] });
  assert.deepEqual(P.FIELD_PRESETS.map((p) => p.id), ['biobuzz-2026', 'plain']);
  assert.equal(P.DEFAULT_FIELD_PRESET, 'biobuzz-2026');
  assert.equal(P.fieldPreset(undefined), biobuzz);
  assert.equal(P.fieldPreset('plain'), undefined, 'plain still means no drawing');
  assert.deepEqual(P.presetZoneIds('biobuzz-2026'), BIOBUZZ_2026_ZONES.map((z) => z.id));
});

test('P6: the new fields hold the square defaults', () => {
  const biobuzz = P.fieldPreset('biobuzz-2026');
  assert.deepEqual(
    Object.fromEntries(NEW_KEYS.map((k) => [k, biobuzz[k]])),
    { length: 141.348, width: 141.348, unit: 'in', origin: 'red-audience-corner', frames: ['pedro', 'ftc'], allianceFlip: 'rotate180' },
  );
  const plain = P.FIELD_PRESETS.find((p) => p.id === 'plain');
  assert.deepEqual(Object.fromEntries(NEW_KEYS.map((k) => [k, plain[k]])), { length: 0, width: 0, unit: 'in', origin: 'red-audience-corner', frames: ['pedro', 'ftc'], allianceFlip: 'rotate180' });
  for (const p of P.FIELD_PRESETS) {
    assert.equal(p.origin, FRAME_SPECS[p.frames[0]].origin, `${p.id}: the origin is the drawing frame's`);
    assert.equal(p.unit, FRAME_SPECS[p.frames[0]].unit, `${p.id}: the unit is the drawing frame's`);
  }
  assert.deepEqual(P.squareField(100, 'mirror'), { length: 100, width: 100, unit: 'in', origin: 'red-audience-corner', frames: ['pedro', 'ftc'], allianceFlip: 'mirror' });
});

test('P6: no drawing code reads the new preset fields yet', () => {
  const reads = /\b(?:preset\w*|p)\.(?:length|width|unit|origin|frames|allianceFlip)\b/;
  for (const rel of ['field/fieldView.ts', 'field/fieldScene.ts', 'field/fieldSheet.ts', 'field/3d/fieldModel.ts', 'field/3d/fieldMesh.ts', 'widgets/special/FieldWidget.tsx']) {
    const text = src(rel);
    const hits = text.split('\n').filter((l) => reads.test(l) && /preset/i.test(l));
    assert.deepEqual(hits, [], `${rel} reads a new preset field`);
  }
});
