// Target pose, its "Target" legend entry, and the pose error readout.  The legend layout
// case: legendStackBox in src/field/targetLegend.ts puts the one-row "Target" box right under (or over) the route legend,
// on the same side edge, else in the least crowded corner, never outside the canvas or over the info boxes, and leaves
// it out when nothing fits.  targetLegend.ts and the Field widget's files draw on a DOM canvas and cannot be loaded under node
// --test, so their self-contained functions are taken from the files' text, the types stripped (node:module
// stripTypeScriptTypes), and run; the wiring is checked in the source.  The drawing itself is checked by the UI audit
// (dashboard and autos, with the simulator's --interop-demo).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = (rel) => readFileSync(join(here, '..', 'src', rel), 'utf8').replace(/\r\n/g, '\n');
const LEGEND = src('field/targetLegend.ts');
const ROBOT = src('field/robotDraw.ts');
const WIDGET = ['FieldWidget.tsx', 'fieldExport.ts', 'fieldMarks.ts', 'fieldReadout.ts', 'fieldTopics.ts'].map((f) => src(`widgets/special/${f}`)).join('\n');

/** A top-level function (from its signature to the closing brace at column 0), as TypeScript text. */
function fnText(text, name) {
  let at = text.indexOf(`export function ${name}(`);
  if (at < 0) at = text.indexOf(`\nfunction ${name}(`) + 1;
  assert.ok(at > 0, `${name} exists`);
  return text.slice(at, text.indexOf('\n}\n', at) + 2).replace(/^export /, '');
}

/** One function of `text` as runnable JS; `deps` are the module names it uses, passed in. */
function load(text, name, deps = {}) {
  const names = Object.keys(deps);
  return new Function(...names, `${stripTypeScriptTypes(fnText(text, name))}\nreturn ${name};`)(...names.map((k) => deps[k]));
}

const legendStackBox = load(LEGEND, 'legendStackBox');
const W = 600;
const H = 500;
const BW = 120;
const BH = 30;
/** The four corner spots drawLegend and drawTargetLegend try (tl, bl, tr, br), 8 px in, for a BW x BH box. */
const CORNERS = [
  [8, 8],
  [8, H - 8 - BH],
  [W - 8 - BW, 8],
  [W - 8 - BW, H - 8 - BH],
];
const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const inside = (r, w = W, h = H) => r.x >= 4 && r.y >= 4 && r.x + r.w <= w - 4 && r.y + r.h <= h - 4;

test('stacked under the route legend in the top-left corner, left edges lined up, 4 px apart', () => {
  const main = { x: 8, y: 8, w: BW, h: 80 };
  assert.deepEqual(legendStackBox(main, BW, BH, W, H, [main], CORNERS), { x: 8, y: 92, w: BW, h: BH });
});

test('over the route legend when it sits in the lower half', () => {
  const main = { x: 8, y: H - 8 - 80, w: BW, h: 80 };
  assert.deepEqual(legendStackBox(main, BW, BH, W, H, [main], CORNERS), { x: 8, y: main.y - 4 - BH, w: BW, h: BH });
});

test('right edges lined up when the route legend is on the right', () => {
  const main = { x: W - 8 - 150, y: 8, w: 150, h: 60 };
  const r = legendStackBox(main, BW, BH, W, H, [main], CORNERS);
  assert.equal(r.x + r.w, main.x + main.w);
  assert.equal(r.y, main.y + main.h + 4);
});

test('the other side of the route legend when the first side is taken by an info box', () => {
  const main = { x: 8, y: 200, w: BW, h: 60 }; // upper half: below first
  const info = { x: 0, y: 262, w: 300, h: 100 };
  const r = legendStackBox(main, BW, BH, W, H, [main, info], CORNERS);
  assert.deepEqual(r, { x: 8, y: 200 - 4 - BH, w: BW, h: BH });
});

test('a corner when neither side of the route legend fits; the least costly corner, order breaking ties', () => {
  const main = { x: 8, y: 8, w: BW, h: H - 16 - 20 }; // fills the left side
  const r = legendStackBox(main, BW, BH, W, H, [main], CORNERS);
  assert.deepEqual(r, { x: CORNERS[2][0], y: CORNERS[2][1], w: BW, h: BH }, 'top right: the first free corner');
  const cost = (b) => (b.y < H / 2 ? 10 : 0);
  assert.deepEqual(legendStackBox(main, BW, BH, W, H, [main], CORNERS, cost), { x: CORNERS[3][0], y: CORNERS[3][1], w: BW, h: BH }, 'bottom right: less under it');
});

test('without a route legend: the corners, skipping one an info box covers', () => {
  assert.deepEqual(legendStackBox(null, BW, BH, W, H, [], CORNERS), { x: 8, y: 8, w: BW, h: BH });
  const info = { x: 0, y: 0, w: 200, h: 60 };
  assert.deepEqual(legendStackBox(null, BW, BH, W, H, [info, null, undefined], CORNERS), { x: 8, y: H - 8 - BH, w: BW, h: BH });
});

test('left out (null) when nothing fits, never clipped', () => {
  const tiny = [[8, 8]];
  assert.equal(legendStackBox(null, BW, BH, 100, 40, [], tiny), null, 'wider than the canvas');
  const main = { x: 8, y: 8, w: BW, h: H - 16 };
  assert.equal(legendStackBox(main, BW, BH, W, H, [main, { x: W / 2, y: 0, w: W / 2, h: H }], CORNERS), null, 'every spot taken');
});

test('every placed box is inside the canvas and off the route legend and the info boxes', () => {
  let placed = 0;
  for (let mx = 8; mx < W - BW; mx += 37) {
    for (let my = 8; my < H - 40; my += 29) {
      for (const mh of [20, 80, 200]) {
        const main = { x: mx, y: my, w: BW + (mx % 3) * 20, h: mh };
        if (!inside(main)) continue;
        const info = { x: (mx * 7) % W, y: (my * 3) % H, w: 140, h: 50 };
        const r = legendStackBox(main, BW, BH, W, H, [main, info], CORNERS);
        if (!r) continue;
        placed++;
        assert.ok(inside(r), `inside: ${JSON.stringify(r)}`);
        assert.ok(!overlap(r, main) && !overlap(r, info), `clear of the boxes: ${JSON.stringify({ r, main, info })}`);
      }
    }
  }
  assert.ok(placed > 100, `placed ${placed}`);
});

test('the legend entry is the word "Target" next to a dashed glyph, stacked on the route legend', () => {
  assert.match(LEGEND, /export const TARGET_LEGEND_TEXT = 'Target';/);
  const draw = fnText(LEGEND, 'drawTargetLegend');
  assert.match(draw, /legendStackBox\(main, bw, bh, w, h,/);
  assert.match(draw, /ctx\.setLineDash\(\[4, 2\.5\]\)/, 'the glyph is dashed');
  assert.match(draw, /ctx\.fillText\(TARGET_LEGEND_TEXT,/, 'and has its word');
  assert.match(draw, /fillStyle = P\.text;/, 'in the text color');
  assert.match(draw, /pl\?\.box\(at, 4\)/, 'registered in the placer');
  // drawn under the route legend, while a target is drawn, its glyph 3:1 on the legend panel
  assert.match(WIDGET, /const legendBox = drawLegend\(/);
  assert.match(WIDGET, /if \(targetInk\) drawTargetLegend\(ctx, readableInk\(targetInk, P\.panel, P\.text, 3\), P, w, h, legendBox, \[infoBox, tipBox\]/);
});

test('a target pose draws as a dashed outline with a cross, never as a robot', () => {
  const robot = fnText(ROBOT, 'drawRobot');
  assert.match(robot, /if \(st\.target\) \{\n\s+ctx\.setLineDash\(TARGET_DASH/);
  assert.match(ROBOT, /export const TARGET_DASH: readonly number\[\] = \[8, 4\];/);
  assert.match(fnText(ROBOT, 'drawTargetPose'), /drawRobot\(ctx, v, x, y, h, \{ \.\.\.st, target: true \}\);/);
  // the widget: role targetPose topics leave the pose list and are drawn by drawTargetPose (the palette in), with a label
  assert.match(WIDGET, /const isTargetPoseTopic = \(t: TopicInfo\) => t\.kind === 'pose' && roleMetaOf\(t\)\.role === 'targetPose';/);
  // in the live view and in the PNG export's pose list alike
  assert.match(fnText(WIDGET, 'useFieldTopics'), /poseTopics: fieldPoseTopics\(config\.poseTopics, rankedPoses, compareTopic, topicMap\)\.filter\(\(n\) => !targetTopics\.includes\(n\)\)/);
  assert.equal(WIDGET.match(/fieldPoseTopics\(/g)?.length, 1, 'no other pose list');
  for (const f of ['FieldWidget.tsx', 'fieldExport.ts']) assert.match(src(`widgets/special/${f}`), /= useFieldTopics\(config\);/, f);
  assert.match(WIDGET, /drawTargetPose\(ctx, v, gx, gy, [^{]*\{\n\s+color,\n\s+P,\n\s+w: rs\.w,\n\s+l: rs\.l,\n\s+label: c\.showLabels \? \(g \? `\$\{g\} target` : 'Target'\) : undefined,/);
  assert.match(fnText(WIDGET, 'fieldDataChanged'), /for \(const n of targets\) if \(s\.values\[n\] !== p\.values\[n\]\) return true;/, 'a moving target redraws');
  assert.match(WIDGET, /if \(fieldDataChanged\(s, p, cfgRef\.current, listsRef\.current\)\) markDirty\(\);/);
});

const fx = (v, digits = 1) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(digits));
const deg = (r) => (r * 180) / Math.PI;
const wrapDeg = (d) => {
  let a = d % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
};
const poseErrorText = load(WIDGET, 'poseErrorText', { fx, deg, wrapDeg });
const topicGroupOf = load(WIDGET, 'topicGroupOf');

test('pose error readout: distance and parts in the topic units, heading in degrees, robot frame by default', () => {
  const t = { name: 'RoadRunner/Error', kind: 'value', type: 'array', meta: { role: 'poseError', group: 'RoadRunner', units: 'in, in, rad', relative: 'robot' } };
  assert.equal(poseErrorText('RoadRunner', [3, -4, Math.PI / 18], t), 'RoadRunner pose error: 5.0 in (x 3.0 in, y -4.0 in, robot frame), heading 10.0°');
  // degrees as sent, wrapped; another length unit kept; field frame when the topic says so
  const m = { name: 'X/Error', kind: 'value', type: 'array', meta: { units: 'cm, cm, deg', relative: 'field' } };
  assert.equal(poseErrorText('X', [1, 0, 350], m), 'X pose error: 1.0 cm (x 1.0 cm, y 0.0 cm, field frame), heading -10.0°');
  // no meta: inches, radians, robot frame; no heading part when it is missing
  assert.equal(poseErrorText('', [0.25, 0], undefined), 'Pose error: 0.3 in (x 0.3 in, y 0.0 in, robot frame)');
  assert.match(WIDGET, /rows\.push\(poseErrorText\(topicGroupOf\(name, t\), e, t\)\);/, 'a row under the field and in the accessible name');
});

test('the group of a target or error topic: meta.group, else its folder, else the leaf without Target', () => {
  assert.equal(topicGroupOf('Field/RoadRunner/Target', { meta: { group: 'RoadRunner' } }), 'RoadRunner');
  assert.equal(topicGroupOf('Field/Drive/Target', undefined), 'Drive');
  assert.equal(topicGroupOf('Drive/Error', { meta: {} }), 'Drive');
  assert.equal(topicGroupOf('Field/followerTarget', undefined), 'follower');
  assert.equal(topicGroupOf('Field/followerTarget', { meta: { group: 'follower' } }), 'follower');
});
