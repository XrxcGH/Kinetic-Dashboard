// Unit tests for src/autobuilder/fieldProject.ts (an Auto Builder project as the Field widget sees it: the robot with
// bumpers and the no-go areas in Pedro inches).
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../../src/autobuilder/model.ts';
import { shapeToPedro } from '../../src/autobuilder/math/collision.ts';
import { projectToField } from '../../src/autobuilder/fieldProject.ts';

const shapes = {
  rect: { type: 'rect', cx: 30, cy: 40, w: 20, h: 10, rotationDeg: 30 },
  circle: { type: 'circle', cx: 100, cy: 20, r: 8 },
  polygon: {
    type: 'polygon',
    points: [
      { x: 10, y: 10 },
      { x: 30, y: 12 },
      { x: 20, y: 35 },
    ],
  },
};

function keepOut(id, shape, patch = {}) {
  return { id, name: `Area ${id}`, shape, marginIn: 2, alliance: 'both', autoOnly: false, enabled: true, ...patch };
}

function project(frame, patch = {}) {
  const base = defaultProject();
  return {
    ...base,
    frame,
    keepOut: [keepOut('r', shapes.rect), keepOut('c', shapes.circle), keepOut('p', shapes.polygon)],
    ...patch,
  };
}

for (const frame of ['pedro', 'ftc']) {
  test(`shapes convert to the same Pedro points as shapeToPedro (${frame} frame)`, () => {
    const p = project(frame);
    const f = projectToField(p, 'folder', 'the project folder');
    assert.equal(f.keepOuts.length, 3);
    for (const k of f.keepOuts) {
      const src = p.keepOut.find((x) => x.id === k.id);
      const want = shapeToPedro(src.shape, frame, p.fieldSizeIn);
      if (src.shape.type === 'circle') {
        assert.equal(k.poly, null);
        assert.deepEqual(k.circle, { x: want.center.x, y: want.center.y, r: want.r });
      } else {
        assert.equal(k.circle, null);
        assert.deepEqual(
          k.poly,
          want.poly.map((q) => [q.x, q.y]),
        );
      }
    }
  });
}

test('the ftc frame moves the shapes (the conversion really runs)', () => {
  const a = projectToField(project('pedro'), 'robot', 'the robot').keepOuts.find((k) => k.id === 'c').circle;
  const b = projectToField(project('ftc'), 'robot', 'the robot').keepOuts.find((k) => k.id === 'c').circle;
  assert.notDeepEqual([a.x, a.y], [b.x, b.y]);
  assert.equal(a.r, b.r);
});

test('bumpers are added on every side of the robot', () => {
  const base = defaultProject();
  const p = project('pedro', { robot: { ...base.robot, widthIn: 15, lengthIn: 16.5, bumperIn: 1.25 } });
  assert.deepEqual(projectToField(p, 'autobuilder', 'x').robot, { w: 17.5, l: 19 });
  const none = project('pedro', { robot: { ...base.robot, widthIn: 15, lengthIn: 16.5, bumperIn: 0 } });
  assert.deepEqual(projectToField(none, 'autobuilder', 'x').robot, { w: 15, l: 16.5 });
});

test('scope, AUTO-only, enabled, names, margins, and the source are carried', () => {
  const p = project('pedro', {
    defaultAlliance: 'blue',
    keepOut: [
      keepOut('a', shapes.rect, { name: 'Red half', alliance: 'red', autoOnly: true, marginIn: 0 }),
      keepOut('b', shapes.circle, { name: 'Hive', enabled: false, marginIn: 3 }),
    ],
  });
  const f = projectToField(p, 'autobuilder', 'the open Auto Builder project');
  assert.equal(f.source, 'autobuilder');
  assert.equal(f.label, 'the open Auto Builder project');
  assert.equal(f.defaultAlliance, 'blue');
  assert.equal(f.fieldSizeIn, p.fieldSizeIn);
  const [a, b] = f.keepOuts;
  assert.deepEqual(
    { id: a.id, name: a.name, alliance: a.alliance, autoOnly: a.autoOnly, enabled: a.enabled, marginIn: a.marginIn },
    { id: 'a', name: 'Red half', alliance: 'red', autoOnly: true, enabled: true, marginIn: 0 },
  );
  // off areas are kept (the widget skips them)
  assert.deepEqual(
    { id: b.id, name: b.name, alliance: b.alliance, autoOnly: b.autoOnly, enabled: b.enabled, marginIn: b.marginIn },
    { id: 'b', name: 'Hive', alliance: 'both', autoOnly: false, enabled: false, marginIn: 3 },
  );
});

test('a project without no-go areas gives an empty list', () => {
  const f = projectToField(project('pedro', { keepOut: [] }), 'folder', 'the project folder');
  assert.deepEqual(f.keepOuts, []);
});
