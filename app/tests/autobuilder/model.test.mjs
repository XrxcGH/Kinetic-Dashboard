// Auto Builder file model: path rule, content hash, defaults, parse/serialize round trips, frames, history.
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFileHash, isValidAutoPath } from '../../shared/protocol.ts';
import {
  defaultProject, newAuto, newPath, parseRelPath, physicalLimits, relPathFor, sanitizeName,
} from '../../src/autobuilder/model.ts';
import { normalizePath, parseAutoText, parsePathText, parseProjectText } from '../../src/autobuilder/modelParse.ts';
import { serializeAuto, serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { flipPoint, flipRotation, fromPedro, rotationFromPedro, rotationToPedro, toPedro } from '../../src/autobuilder/math/frames.ts';
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame } from '../../src/field/routePlan.ts';
import { emptyHistory, record, redo, undo } from '../../src/autobuilder/history.ts';
import { keepOutsForProject } from '../../src/autobuilder/presets.ts';

test('auto file paths: the shared rule (same cases as Java AutoFiles.validPath)', () => {
  for (const ok of ['paths/Left 1.kpath', 'autos/a.kauto', 'kinetic.project.json', 'paths/a.b-c_d.kpath']) assert.equal(isValidAutoPath(ok), true, ok);
  for (const bad of [
    '../x.kpath', 'paths/../x.kpath', 'paths/a/b.kpath', 'paths/x.kauto', 'paths/.kpath', 'paths/con.kpath', 'paths/a .kpath',
    '/paths/a.kpath', 'paths\\a.kpath', 'paths/a..b.kpath', 'project.json', '',
  ])
    assert.equal(isValidAutoPath(bad), false, bad);
});

test('content hash: FNV-1a 32 vectors (same as Java AutoFiles.hash)', () => {
  assert.equal(autoFileHash(''), '811c9dc5');
  assert.equal(autoFileHash('a'), 'e40c292c');
  assert.equal(autoFileHash('kinetic'), autoFileHash(new TextEncoder().encode('kinetic')));
  assert.equal(autoFileHash('é'), autoFileHash(new Uint8Array([0xc3, 0xa9])));
});

test('names and relative paths', () => {
  assert.equal(relPathFor('path', 'Left 1'), 'paths/Left 1.kpath');
  assert.deepEqual(parseRelPath('autos/Two piece.kauto'), { kind: 'auto', name: 'Two piece' });
  assert.equal(parseRelPath('kinetic.project.json'), 'project');
  assert.equal(parseRelPath('paths/../a.kpath'), null);
  assert.equal(sanitizeName('  ../Score: 3 pieces!! '), 'Score 3 pieces');
  assert.equal(sanitizeName('???'), 'New path');
});

test('defaults: physical limits from the robot block', () => {
  const p = defaultProject();
  const lim = physicalLimits(p);
  assert.ok(Math.abs(lim.velIn - (312 / 60) * Math.PI * 4.094) < 1e-9);
  // mecanum: a turn needs omega·(trackWidth/2 + wheelbase/2) of wheel speed (KineticMecanum)
  assert.ok(Math.abs(lim.radiusIn - (7 + 6.5)) < 1e-12);
  // swerve and X-drive: the distance to the wheel; tank: half the track width
  const swerve = physicalLimits({ ...p, robot: { ...p.robot, drivetrain: 'swerve' } });
  assert.ok(Math.abs(swerve.radiusIn - Math.sqrt(7 * 7 + 6.5 * 6.5)) < 1e-12);
  assert.ok(Math.abs(physicalLimits({ ...p, robot: { ...p.robot, drivetrain: 'tank' } }).radiusIn - 7) < 1e-12);
});

test('project, path, and auto round trip through text', () => {
  const project = defaultProject();
  project.keepOut = keepOutsForProject('biobuzz-2026', 'pedro', project.fieldSizeIn);
  const pt = serializeProject(project);
  const pr = parseProjectText(pt);
  assert.equal(pr.ok, true);
  assert.equal(serializeProject(pr.value), pt);

  const path = newPath('Left 1', project);
  path.eventMarkers.push({ name: 'intake', t: 0.5, endT: 0.8, command: null });
  const text = serializePath(path);
  const back = parsePathText(text, 'Left 1');
  assert.equal(back.ok, true);
  assert.equal(serializePath(back.value), text);

  const auto = newAuto('Two piece');
  auto.command = { type: 'sequential', children: [{ type: 'path', path: 'Left 1' }, { type: 'wait', seconds: 0.5 }, { type: 'named', name: 'score' }] };
  const at = serializeAuto(auto);
  const ab = parseAutoText(at, 'Two piece');
  assert.equal(ab.ok, true);
  assert.equal(serializeAuto(ab.value), at);
});

test('parse errors name the field', () => {
  const r = normalizePath({ version: 1, name: 'x', waypoints: [{ anchor: { x: 1, y: 2 } }, { anchor: { x: 'a', y: 2 } }] }, 'x');
  assert.equal(r.ok, false);
  assert.match(r.error, /waypoints\[1\]\.anchor\.x is not a number/);
  assert.equal(normalizePath({ version: 2, waypoints: [] }).ok, false);
});

test('frames match the Field widget convention (field/routePlan.ts)', () => {
  const S = 141.348;
  const wrapRad = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  for (const [x, y] of [[0, 0], [10, -20], [-60, 35.5], [70.674, -70.674]]) {
    const a = toPedro('ftc', S, x, y);
    const b = framePointToPedro('ftc', S, x, y);
    assert.ok(Math.abs(a.x - b[0]) < 1e-12 && Math.abs(a.y - b[1]) < 1e-12);
    const c = fromPedro('ftc', S, a.x, a.y);
    const d = pedroPointToFrame('ftc', S, a.x, a.y);
    assert.ok(Math.abs(c.x - d[0]) < 1e-12 && Math.abs(c.y - d[1]) < 1e-12);
    assert.ok(Math.abs(c.x - x) < 1e-12 && Math.abs(c.y - y) < 1e-12);
  }
  for (const deg of [0, 45, 90, -135, 180]) {
    const want = wrapRad(frameHeadingToPedro('ftc', (deg * Math.PI) / 180));
    assert.ok(Math.abs(wrapRad((rotationToPedro('ftc', deg) * Math.PI) / 180) - want) < 1e-12, `heading ${deg}`);
    const back = wrapRad(pedroHeadingToFrame('ftc', (deg * Math.PI) / 180));
    assert.ok(Math.abs(wrapRad((rotationFromPedro('ftc', deg) * Math.PI) / 180) - back) < 1e-12, `heading back ${deg}`);
  }
  assert.deepEqual(toPedro('pedro', S, 3, 4), { x: 3, y: 4 });
});

test('alliance flips are defined in pedro and agree across frames', () => {
  const S = 141.348;
  const p = flipPoint('mirrorX', 'pedro', S, 10, 20);
  assert.ok(Math.abs(p.x - (S - 10)) < 1e-12 && p.y === 20);
  assert.equal(flipRotation('mirrorX', 'pedro', 30), 150);
  assert.equal(flipRotation('mirrorY', 'pedro', 180), 180);
  assert.equal(flipRotation('rotate180', 'pedro', 90), -90);
  for (const flip of ['mirrorX', 'mirrorY', 'rotate180']) {
    for (const [x, y, r] of [[20, 30, 15], [100, 7, -120]]) {
      // flip in pedro, then convert == convert, then flip in ftc
      const a = flipPoint(flip, 'pedro', S, x, y);
      const aF = fromPedro('ftc', S, a.x, a.y);
      const f = fromPedro('ftc', S, x, y);
      const b = flipPoint(flip, 'ftc', S, f.x, f.y);
      assert.ok(Math.abs(aF.x - b.x) < 1e-9 && Math.abs(aF.y - b.y) < 1e-9, flip);
      const ra = rotationFromPedro('ftc', flipRotation(flip, 'pedro', r));
      const rb = flipRotation(flip, 'ftc', rotationFromPedro('ftc', r));
      assert.ok(Math.abs(ra - rb) < 1e-9, `${flip} rotation`);
    }
  }
});

test('history: gestures collapse into one undo step', () => {
  let h = emptyHistory();
  let doc = 0;
  for (const v of [1, 2, 3]) {
    h = record(h, doc, 'drag:1');
    doc = v;
  }
  h = record(h, doc);
  doc = 10;
  let r = undo(h, doc);
  assert.equal(r[0], 3);
  r = undo(r[1], r[0]);
  assert.equal(r[0], 0);
  assert.equal(undo(r[1], r[0]), null);
  const f = redo(r[1], r[0]);
  assert.equal(f[0], 3);
});
