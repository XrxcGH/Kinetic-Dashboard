// BIOBUZZ field zones and resolveZone (7b S2, PRACTICE-MATCH-SPEC §4.4 and §7): each LOADING ZONE and GARDEN rectangle
// equals a rect op of the generated preset (drift guard), the halves and the perimeter cover the field, own/opponent
// resolve against the alliance, and shapes convert pedro <-> ftc. Coordinates only; no CAD is read.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_PRESETS, fieldPreset, presetZoneIds, resolveZone, shapeToFrame } from '../../src/field/presets/index.ts';
import { BIOBUZZ_2026 } from '../../src/field/presets/biobuzz2026.ts';
import { BIOBUZZ_2026_ZONES } from '../../src/field/presets/biobuzz2026.zones.ts';
import { framePointToPedro, frameHeadingToPedro } from '../../src/field/routePlan.ts';
import { shapePolygon } from '../../src/autobuilder/math/collision.ts';

const EPS = 1e-9;
const S = BIOBUZZ_2026.size;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

/** A zone rect as the preset's rect op corner form {x, y, w, h}. */
const asOp = (z) => ({ x: z.shape.cx - z.shape.w / 2, y: z.shape.cy - z.shape.h / 2, w: z.shape.w, h: z.shape.h });
const rectOps = BIOBUZZ_2026.ops.filter((o) => o.op === 'rect');
const matchingOp = (z) => {
  const r = asOp(z);
  return rectOps.find((o) => Math.abs(o.x - r.x) < EPS * 1e3 && Math.abs(o.y - r.y) < EPS * 1e3 && Math.abs(o.w - r.w) < EPS && Math.abs(o.h - r.h) < EPS);
};

test('the BIOBUZZ preset carries the seven zones with the planned ids', () => {
  const p = fieldPreset('biobuzz-2026');
  assert.ok(p);
  assert.deepEqual(p.zones.map((z) => z.id), ['loading.red', 'loading.blue', 'garden.red', 'garden.blue', 'half.red', 'half.blue', 'perimeter']);
  assert.equal(p.zones, BIOBUZZ_2026_ZONES);
  assert.deepEqual(presetZoneIds('biobuzz-2026'), p.zones.map((z) => z.id));
  assert.equal(presetZoneIds('plain'), undefined);
  assert.equal(presetZoneIds('no-such-field'), undefined);
  // The preset itself is unchanged apart from the zones (drawings, size, and the list order).
  assert.equal(FIELD_PRESETS[0].ops, BIOBUZZ_2026.ops);
  assert.equal(FIELD_PRESETS[0].size, BIOBUZZ_2026.size);
});

test('each LOADING ZONE and GARDEN zone equals a rect op of the preset (drift guard)', () => {
  for (const id of ['loading.red', 'loading.blue', 'garden.red', 'garden.blue']) {
    const z = BIOBUZZ_2026_ZONES.find((x) => x.id === id);
    assert.equal(z.shape.type, 'rect');
    assert.equal(z.shape.rotationDeg, 0);
    const op = matchingOp(z);
    assert.ok(op, `${id} has no matching rect op`);
    // The op's color names the same alliance (red #c8553d, blue #4a78b5).
    assert.equal(op.color, z.alliance === 'red' ? '#c8553d' : '#4a78b5', `${id} color`);
  }
  // The numbers the plan cites (C9): LOADING ZONE 11.573 x 22.69, GARDEN 22.69 x 2.
  const lr = asOp(BIOBUZZ_2026_ZONES[0]);
  near(lr.w, 11.573, 'loading width');
  near(lr.h, 22.69, 'loading height');
  const gr = asOp(BIOBUZZ_2026_ZONES[2]);
  near(gr.w, 22.69, 'garden width');
  near(gr.h, 2, 'garden height');
});

test('the halves split the field at the center line and the perimeter is the whole field', () => {
  const byId = Object.fromEntries(BIOBUZZ_2026_ZONES.map((z) => [z.id, z]));
  const red = asOp(byId['half.red']);
  const blue = asOp(byId['half.blue']);
  const all = asOp(byId.perimeter);
  near(red.x, 0, 'red half x');
  near(red.x + red.w, S / 2, 'red half end');
  near(blue.x, S / 2, 'blue half x');
  near(blue.x + blue.w, S, 'blue half end');
  for (const r of [red, blue, all]) {
    near(r.y, 0, 'y');
    near(r.h, S, 'h');
  }
  near(all.w, S, 'perimeter w');
  // The center line is the preset's dashed line.
  assert.ok(BIOBUZZ_2026.ops.some((o) => o.op === 'line' && o.dash && o.pts[0] === S / 2 && o.pts[2] === S / 2));
  // Each LOADING ZONE lies on its alliance's half; the perimeter belongs to no alliance.
  assert.equal(byId['loading.red'].alliance, 'red');
  assert.equal(byId.perimeter.alliance, null);
  assert.ok(asOp(byId['loading.red']).x + asOp(byId['loading.red']).w <= S / 2);
  assert.ok(asOp(byId['loading.blue']).x >= S / 2);
});

test('resolveZone: own and opponent resolve against the alliance; unknown ids, presets, and missing alliances give null', () => {
  assert.equal(resolveZone('biobuzz-2026', 'half.own', 'red').id, 'half.red');
  assert.equal(resolveZone('biobuzz-2026', 'half.opponent', 'red').id, 'half.blue');
  assert.equal(resolveZone('biobuzz-2026', 'loading.own', 'blue').id, 'loading.blue');
  assert.equal(resolveZone('biobuzz-2026', 'loading.red', 'blue').id, 'loading.red');
  assert.equal(resolveZone('biobuzz-2026', 'perimeter', null).id, 'perimeter');
  assert.equal(resolveZone('biobuzz-2026', 'half.own', null), null);
  assert.equal(resolveZone('biobuzz-2026', 'launch.near', 'red'), null);
  assert.equal(resolveZone('plain', 'perimeter', 'red'), null);
  assert.equal(resolveZone('nope', 'perimeter', 'red'), null);
  // Default frame is pedro and returns the stored shape.
  assert.deepEqual(resolveZone('biobuzz-2026', 'garden.red', null).shape, BIOBUZZ_2026_ZONES[2].shape);
});

test('resolveZone pedro <-> ftc: every corner converts back to the pedro corner', () => {
  for (const z of BIOBUZZ_2026_ZONES) {
    const ftc = resolveZone('biobuzz-2026', z.id, null, 'ftc');
    assert.equal(ftc.id, z.id);
    assert.equal(ftc.name, z.name);
    const pedroPoly = shapePolygon(z.shape);
    const ftcPoly = shapePolygon(ftc.shape).map((p) => framePointToPedro('ftc', S, p.x, p.y));
    // Same corners as a set (the corner order turns with the frame).
    for (const p of pedroPoly) {
      assert.ok(ftcPoly.some(([x, y]) => Math.abs(x - p.x) < 1e-6 && Math.abs(y - p.y) < 1e-6), `${z.id} corner (${p.x}, ${p.y})`);
    }
    // The rect rotation turns with the frame (pedro heading = ftc heading - 90 deg).
    near((frameHeadingToPedro('ftc', (ftc.shape.rotationDeg * Math.PI) / 180) * 180) / Math.PI, z.shape.rotationDeg, `${z.id} rotation`);
  }
  // The red LOADING ZONE center in the ftc frame: (S/2 - y, x - S/2).
  const c = resolveZone('biobuzz-2026', 'loading.red', null, 'ftc').shape;
  near(c.cx, S / 2 - 105.929, 'ftc cx');
  near(c.cy, 5.7865 - S / 2, 'ftc cy');
});

test('shapeToFrame converts circles and polygons too', () => {
  const circ = shapeToFrame({ type: 'circle', cx: 10, cy: 20, r: 3 }, 'ftc', S);
  assert.deepEqual(circ, { type: 'circle', cx: S / 2 - 20, cy: 10 - S / 2, r: 3 });
  const poly = shapeToFrame({ type: 'polygon', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }] }, 'ftc', S);
  assert.deepEqual(poly.points[1], { x: S / 2, y: 10 - S / 2 });
  const same = { type: 'circle', cx: 1, cy: 2, r: 3 };
  assert.equal(shapeToFrame(same, 'pedro', S), same);
});
