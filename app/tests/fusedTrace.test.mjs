// Unit tests for src/widgets/special/fusedTrace.ts: the Field widget's fused pose trace (7c S23, VISION-TOOLS-SPEC
// §3.4): which topics it draws, the label, the frame conversion, the trace pieces, the readout row, and an absent topic.
// Synthetic topics and poses only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fusedLabel, fusedMarker, fusedReadoutRow, fusedTraceSegments, fusedTraceTopics } from '../src/widgets/special/fusedTrace.ts';

const pose = (name, meta) => ({ name, type: 'double[]', writable: false, kind: 'pose', ...(meta ? { meta } : {}) });
const map = (...list) => Object.fromEntries(list.map((t) => [t.name, t]));
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const S = 144;

test('trace topics: every fused pose the view does not draw as a robot or the ghost', () => {
  const topics = map(
    pose('Field/Drive', { group: 'Drive' }),
    pose('Field/Fused', { role: 'fusedPose', group: 'Fused', frame: 'pedro' }),
    pose('Field/Back', { role: 'fusedPose', group: 'Back', frame: 'ftc' }),
    pose('Field/Limelight', { role: 'visionPose', group: 'Limelight', frame: 'ftc' }),
  );
  assert.deepEqual(fusedTraceTopics(topics, ['Field/Drive'], 'Field/Limelight'), ['Field/Back', 'Field/Fused']);
  // the only pose stays the main robot (drawn by the robot loop, not twice)
  assert.deepEqual(fusedTraceTopics(map(pose('Field/Fused', { role: 'fusedPose' })), ['Field/Fused'], undefined), []);
  // a fused pose picked as the compare ghost is not traced too
  assert.deepEqual(fusedTraceTopics(topics, ['Field/Drive'], 'Field/Fused'), ['Field/Back']);
  // the fallback name (no role) when the view does not already draw it
  assert.deepEqual(fusedTraceTopics(map(pose('Field/Drive'), pose('Field/Fused')), ['Field/Drive'], null), ['Field/Fused']);
  // absent: no estimator, no trace
  assert.deepEqual(fusedTraceTopics(map(pose('Field/Drive')), ['Field/Drive'], undefined), []);
  assert.deepEqual(fusedTraceTopics({}, [], undefined), []);
});

test('label: "Fused", plus the topic name when more than one', () => {
  assert.equal(fusedLabel('Field/Fused', 1), 'Fused');
  assert.equal(fusedLabel('Field/Back', 1), 'Fused');
  assert.equal(fusedLabel('Field/Back', 2), 'Fused (Back)');
  assert.equal(fusedLabel('Field/Fused', 2), 'Fused (Fused)');
  assert.equal(fusedLabel('Odd', 3), 'Fused (Odd)');
  assert.equal(fusedLabel('Field/', 2), 'Fused (Field/)');
});

test('marker: pedro passes through, ftc converts like every other pose, a missing value draws nothing', () => {
  const p = fusedMarker([72, 36, Math.PI / 2], 'pedro', S);
  assert.deepEqual(p, { x: 72, y: 36, h: Math.PI / 2 });
  // FTC (0, 0, 0) is the field center facing the audience: pedro (72, 72), heading -pi/2
  const f = fusedMarker([0, 0, 0], 'ftc', S);
  near(f.x, 72);
  near(f.y, 72);
  near(f.h, -Math.PI / 2);
  // FTC (10, 20, pi/2): pedro (20 + 72, 72 - 10), heading 0
  const g = fusedMarker([10, 20, Math.PI / 2], 'ftc', S);
  near(g.x, 92);
  near(g.y, 62);
  near(g.h, 0);
  // no heading: 0 in the topic's frame
  assert.deepEqual(fusedMarker([1, 2], 'pedro', S), { x: 1, y: 2, h: 0 });
  // absent or not a pose
  assert.equal(fusedMarker(undefined, 'pedro', S), null);
  assert.equal(fusedMarker([1], 'pedro', S), null);
  assert.equal(fusedMarker('1,2,3', 'pedro', S), null);
  assert.equal(fusedMarker([NaN, 2, 0], 'pedro', S), null);
  assert.equal(fusedMarker([1, 2, NaN], 'pedro', S).h, 0);
});

test('trace pieces: the trail window and fade, newest first, converted from the topic frame', () => {
  const trail = [
    { t: 0, x: 0, y: 0 },
    { t: 1000, x: 10, y: 0 },
    { t: 2000, x: 20, y: 0 },
    { t: 3000, x: 30, y: 0 },
  ];
  const segs = fusedTraceSegments(trail, 'pedro', S, 3000, 2500);
  // pieces ending at 3000 (age 0) and 2000 (age 1000); the one ending at 1000 is 2000 ms old (inside 2500), the window
  // stops at the first point older than it
  assert.equal(segs.length, 3);
  assert.deepEqual([segs[0].x0, segs[0].x1], [20, 30]);
  near(segs[0].alpha, 0.9);
  near(segs[1].alpha, 0.9 * (1 - 1000 / 2500));
  near(segs[2].alpha, Math.max(0.05, 0.9 * (1 - 2000 / 2500)));
  assert.equal(fusedTraceSegments(trail, 'pedro', S, 3000, 1500).length, 2);
  // old pieces never fade below 0.05
  assert.ok(fusedTraceSegments(trail, 'pedro', S, 3000, 2001).every((s) => s.alpha >= 0.05));
  // the topic's frame: ftc points convert to pedro
  const ftc = fusedTraceSegments([{ t: 0, x: 0, y: 0 }, { t: 10, x: 10, y: 20 }], 'ftc', S, 10, 1000);
  near(ftc[0].x0, 72);
  near(ftc[0].y0, 72);
  near(ftc[0].x1, 92);
  near(ftc[0].y1, 62);
  // the dots' phase: the trail length at each piece's older end, counted back from the newest point's (poseTrail
  // getTravel), so it runs on from piece to piece and a spot on the field keeps its phase as the trail grows
  const phased = fusedTraceSegments(trail, 'pedro', S, 3000, 2500, 100);
  assert.deepEqual(phased.map((s) => s.along), [90, 80, 70]);
  const grown = fusedTraceSegments([...trail, { t: 4000, x: 40, y: 0 }], 'pedro', S, 4000, 2500, 110);
  assert.deepEqual(grown.map((s) => s.along), [100, 90, 80]); // the piece from x 20 to 30 still starts at 90
  assert.deepEqual(fusedTraceSegments(trail, 'pedro', S, 3000, 2500).map((s) => s.along), [-10, -20, -30]); // default 0
  // a pose reset (a step of 60 in or more) is not travel, as getTravel counts it
  const reset = fusedTraceSegments([{ t: 0, x: 0, y: 0 }, { t: 10, x: 100, y: 0 }, { t: 20, x: 105, y: 0 }], 'pedro', S, 20, 1000, 50);
  assert.deepEqual(reset.map((s) => s.along), [45, 45]);
  // trails off, or nothing recorded yet
  assert.deepEqual(fusedTraceSegments(trail, 'pedro', S, 3000, 0), []);
  assert.deepEqual(fusedTraceSegments([], 'pedro', S, 3000, 2500), []);
  assert.deepEqual(fusedTraceSegments([trail[0]], 'pedro', S, 0, 2500), []);
});

test('readout row: the display frame, the distance to the main robot, and nothing before a pose', () => {
  const p = { x: 72, y: 36, h: Math.PI / 2 };
  assert.equal(fusedReadoutRow('Fused', p, 'pedro', S), 'Fused: x 72.0, y 36.0 in, heading 90.0°');
  // in the FTC display frame: pedro (72, 36) is FTC (36, 0), heading 180°
  assert.equal(fusedReadoutRow('Fused', p, 'ftc', S), 'Fused: x 36.0, y 0.0 in, heading 180.0°');
  assert.equal(
    fusedReadoutRow('Fused (Back)', p, 'pedro', S, { label: 'Drive', pose: { x: 75, y: 40, h: 0 } }),
    'Fused (Back): x 72.0, y 36.0 in, heading 90.0°, 5.0 in from Drive',
  );
  assert.equal(fusedReadoutRow('Fused', null, 'pedro', S), null);
});
