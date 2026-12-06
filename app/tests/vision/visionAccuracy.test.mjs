// Unit tests for tuning/visionAccuracy.ts, the Vision accuracy test's math (VISION-TOOLS-SPEC §4.6, §9 V20, and §10;
// item 7c plan S26): marks at 0 and 30 degrees, bias and std dev on synthetic samples, dropout, the §10 expected error at
// 24 and 96 in, the std dev suggestion with KineticPoseEstimator's distance factor at 60 in, and the CSV columns and
// units.  Synthetic fixtures only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CSV_COLUMNS,
  CSV_SUGGESTION_COLUMNS,
  DEFAULT_ANGLES_DEG,
  DEFAULT_DISTANCES_IN,
  ESTIMATOR_DEFAULT_STD,
  ESTIMATOR_KD_IN2,
  MIN_SAMPLES,
  STD_FLOOR,
  accuracyCsv,
  buildMarks,
  classifyFrame,
  distanceFactor,
  expectedError,
  markOnField,
  markPose,
  markStats,
  parseNumberList,
  stdDevSnippet,
  suggestStdDevs,
  syntheticFrames,
  wrapRad,
} from '../../src/tuning/visionAccuracy.ts';

const D = Math.PI / 180;
const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b}, got ${a}`);
// A tag on the +X wall facing the field center (yaw 180 degrees).
const TAG = { id: 7, x: 70, y: 0, yawDeg: 180 };
/** One CSV line's cells (quoted cells keep their quotes). */
function splitCsv(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    if (ch === ',' && !q) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

test('the default marks are 24, 48, 72, and 96 in at 0 and 30 degrees, robot facing the tag', () => {
  assert.deepEqual([...DEFAULT_DISTANCES_IN], [24, 48, 72, 96]);
  assert.deepEqual([...DEFAULT_ANGLES_DEG], [0, 30]);
  const marks = buildMarks(TAG, DEFAULT_DISTANCES_IN, DEFAULT_ANGLES_DEG);
  assert.equal(marks.length, 8);
  assert.deepEqual(marks.map((m) => [m.distanceIn, m.angleDeg]), [
    [24, 0], [48, 0], [72, 0], [96, 0], [24, 30], [48, 30], [72, 30], [96, 30],
  ]);
  const m0 = marks[1];
  near(m0.x, 22, 1e-9, '48 in straight out x');
  near(m0.y, 0, 1e-9, '48 in straight out y');
  near(Math.abs(m0.headingRad), 0, 1e-9, 'faces +X, toward the tag');
});

test('a mark at 30 degrees is off the tag normal, counterclockwise, and faces the tag', () => {
  const m = markPose(TAG, 48, 30);
  // direction 210 degrees from the tag
  near(m.x, 70 + 48 * Math.cos(210 * D), 1e-9);
  near(m.y, 48 * Math.sin(210 * D), 1e-9);
  near(m.y, -24, 1e-9, 'sin 210 = -0.5');
  near(Math.hypot(m.x - TAG.x, m.y - TAG.y), 48, 1e-9, 'distance from the tag');
  // facing the tag: the heading points from the mark to the tag
  near(wrapRad(m.headingRad - Math.atan2(TAG.y - m.y, TAG.x - m.x)), 0, 1e-9, 'faces the tag');
  near(m.headingRad, 30 * D, 1e-9);
  const neg = markPose(TAG, 48, -30);
  near(neg.y, 24, 1e-9, '-30 degrees is the other side');
});

test('marks too close to the wall for the robot are flagged', () => {
  assert.equal(markOnField({ x: 0, y: 0 }, 72), true);
  assert.equal(markOnField({ x: 64, y: 0 }, 72), false);
  assert.equal(markOnField({ x: 62, y: -62 }, 72), true);
  const far = markPose({ id: 1, x: -70, y: 0, yawDeg: 0 }, 150, 0);
  assert.equal(markOnField(far, 72), false);
});

test('number lists parse, drop repeats, and say what is wrong', () => {
  assert.deepEqual(parseNumberList('24, 48 72;96', { min: 6, max: 200 }, 'Distance'), { values: [24, 48, 72, 96], problems: [] });
  assert.deepEqual(parseNumberList('0, 30, 30', { min: -80, max: 80 }, 'Angle').values, [0, 30]);
  const bad = parseNumberList('24, x, 500', { min: 6, max: 200 }, 'Distance');
  assert.deepEqual(bad.values, [24]);
  assert.equal(bad.problems.length, 2);
  assert.match(bad.problems[0], /"x" is not a number/);
  assert.match(bad.problems[1], /from 6 to 200/);
  assert.match(parseNumberList(' ', { min: 6, max: 200 }, 'Distance').problems[0], /at least one distance/);
});

test('frames: a new valid pose is a sample, the same one is skipped, no pose is a dropout', () => {
  assert.equal(classifyFrame(true, 100, 50), 'sample');
  assert.equal(classifyFrame(true, 100, 100), 'skip');
  assert.equal(classifyFrame(true, 100, undefined), 'sample');
  assert.equal(classifyFrame(false, 100, 50), 'drop');
});

test('bias and std dev on synthetic samples', () => {
  const mark = markPose(TAG, 48, 0); // (22, 0), heading 0
  // x: 23, 25, 24, 24 -> mean 24 (bias +2), sample sd sqrt(2/3); y: -1, 1, -1, 1 -> bias 0, sd sqrt(4/3)
  const frames = [
    [23, -1, 2 * D],
    [25, 1, 4 * D],
    [24, -1, 2 * D],
    [24, 1, 4 * D],
    [24, 0, 3 * D],
  ];
  const s = markStats(mark, frames);
  assert.equal(s.samples, 5);
  assert.equal(s.frames, 5);
  assert.equal(s.dropout, 0);
  near(s.bias.xIn, 2, 1e-9, 'bias x');
  near(s.bias.yIn, 0, 1e-9, 'bias y');
  near(s.bias.headingRad, 3 * D, 1e-9, 'bias heading');
  near(s.sd.xIn, Math.sqrt(2 / 4), 1e-9, 'sd x'); // deviations 1, 1, 0, 0, 0 -> 2 / (5 - 1)
  near(s.sd.yIn, Math.sqrt(4 / 4), 1e-9, 'sd y');
  near(s.sd.headingRad, Math.sqrt((4 * D * D) / 4), 1e-9, 'sd heading');
  near(s.meanErrorIn, 2, 1e-9);
  assert.equal(s.enough, true);
});

test('heading bias wraps across +-180 degrees', () => {
  const mark = { x: 0, y: 0, headingRad: Math.PI };
  const s = markStats(mark, [
    [0, 0, 179 * D],
    [0, 0, -179 * D],
    [0, 0, 179 * D],
    [0, 0, -179 * D],
    [0, 0, Math.PI],
  ]);
  near(s.bias.headingRad, 0, 1e-9, 'no heading bias');
  near(s.sd.headingRad, Math.sqrt((4 * D * D) / 4), 1e-9, 'heading sd about the wrapped mean');
});

test('dropout: frames with no valid pose over the window; too few samples', () => {
  const mark = markPose(TAG, 24, 0);
  const frames = [[46, 0, 0], null, [46, 0, 0], null, null, [46, 0, 0], [46, 0, 0], null];
  const s = markStats(mark, frames);
  assert.equal(s.samples, 4);
  assert.equal(s.frames, 8);
  near(s.dropout, 0.5, 1e-12);
  assert.equal(s.enough, false, `fewer than ${MIN_SAMPLES} samples`);
  const none = markStats(mark, [null, null]);
  assert.equal(none.samples, 0);
  assert.equal(none.dropout, 1);
  assert.ok(Number.isNaN(none.bias.xIn) && Number.isNaN(none.sd.xIn) && Number.isNaN(none.meanErrorIn));
  assert.equal(markStats(mark, []).dropout, 0);
  const synth = markStats(mark, syntheticFrames(mark, 40, 3, 4));
  assert.equal(synth.frames, 40);
  near(synth.dropout, 0.25, 1e-12, 'every 4th frame dropped');
});

test('the §10 expected error at 24 and 96 in (estimates)', () => {
  // 1 px of tag size: about 3% range error at 60 in and 5% at 100 in; 1 degree: about 1.75 in lateral at 100 in
  near(expectedError(60).rangeIn / 60, 0.03, 1e-12);
  near(expectedError(100).rangeIn / 100, 0.05, 1e-12);
  near(expectedError(100).lateralIn, 1.745, 0.001);
  const e24 = expectedError(24);
  near(e24.rangeIn, 0.288, 1e-9);
  near(e24.lateralIn, 24 * Math.tan(D), 1e-12);
  near(e24.totalIn, Math.hypot(0.288, 24 * Math.tan(D)), 1e-12);
  near(e24.totalIn, 0.508, 0.001);
  const e96 = expectedError(96);
  near(e96.rangeIn, 4.608, 1e-9);
  near(e96.lateralIn, 1.6757, 0.0001);
  near(e96.totalIn, 4.903, 0.001);
});

test('the distance factor matches KineticPoseEstimator (1 + d^2 / kd, kd 46,500 in^2)', () => {
  assert.equal(ESTIMATOR_KD_IN2, 46500);
  assert.deepEqual({ ...ESTIMATOR_DEFAULT_STD }, { xIn: 8, yIn: 8, headingRad: 0.5 });
  near(distanceFactor(60), 1.0774, 0.0001, 'about 1.08 at 60 in');
  near(distanceFactor(157), 1.53, 0.005, 'about 1.53 at 157 in');
  near(distanceFactor(0), 1, 0);
  // The Java source still uses these defaults and this formula.
  const java = readFileSync(new URL('../../../robot/src/com/kinetic/KineticPoseEstimator.java', import.meta.url), 'utf8');
  assert.match(java, /private double kd = 46500;/);
  assert.match(java, /return 1 \+ rangeIn \* rangeIn \/ kd;/);
  assert.match(java, /public KineticPoseEstimator visionStdDevs\(double xIn, double yIn, double headingRad\)/);
});

test('the std dev suggestion divides out the distance factor at 60 in', () => {
  const f60 = distanceFactor(60);
  const mark = { ...markPose(TAG, 60, 0) };
  const stats = (bx, sx, bh, sh) => ({
    samples: 30, frames: 30, dropout: 0, enough: true, meanErrorIn: Math.abs(bx),
    bias: { xIn: bx, yIn: 0, headingRad: bh },
    sd: { xIn: sx, yIn: 2 * f60, headingRad: sh },
  });
  // sd y = 2 x factor, no bias -> base 2 in; x: bias 1.2 x f and sd 1.6 x f -> base 2 in; heading 0.03 x f -> 0.03 rad
  const s = suggestStdDevs([{ mark, stats: stats(1.2 * f60, 1.6 * f60, 0, 0.03 * f60) }]);
  assert.deepEqual(s, { xIn: 2, yIn: 2, headingRad: 0.03, marks: 1 });
  // the root mean square over marks, rounded up; marks with too few samples are left out
  const mark96 = markPose(TAG, 96, 30);
  const f96 = distanceFactor(96);
  const two = suggestStdDevs([
    { mark, stats: stats(0, 1 * f60, 0, 0.02 * f60) },
    { mark: mark96, stats: { ...stats(0, 3 * f96, 0, 0.04 * f96), sd: { xIn: 3 * f96, yIn: 4 * f96, headingRad: 0.04 * f96 } } },
    { mark, stats: { ...stats(0, 50, 0, 1), enough: false } },
  ]);
  near(two.xIn, Math.ceil(Math.sqrt((1 + 9) / 2) * 100 - 1e-9) / 100, 1e-12);
  near(two.yIn, Math.ceil(Math.sqrt((4 + 16) / 2) * 100 - 1e-9) / 100, 1e-12);
  near(two.headingRad, Math.ceil(Math.sqrt((0.0004 + 0.0016) / 2) * 1000 - 1e-9) / 1000, 1e-12);
  assert.equal(two.marks, 2);
  // a perfect camera still gets the floor (zero would make the estimator trust vision completely)
  const perfect = suggestStdDevs([{ mark, stats: stats(0, 0, 0, 0) }]);
  assert.equal(perfect.xIn, STD_FLOOR.xIn);
  assert.equal(perfect.headingRad, STD_FLOOR.headingRad);
  assert.equal(suggestStdDevs([{ mark, stats: { ...stats(0, 1, 0, 1), enough: false } }]), null);
  assert.equal(stdDevSnippet({ xIn: 2, yIn: 2.5, headingRad: 0.03 }), 'estimator.visionStdDevs(2, 2.5, 0.03);');
});

test('the CSV has the columns with units, one row per mark, and the suggestion block', () => {
  const marks = buildMarks(TAG, [24, 96], [0, 30]);
  const stats = {};
  stats[marks[0].id] = markStats(marks[0], syntheticFrames(marks[0], 30, 1, 10));
  stats[marks[1].id] = markStats(marks[1], syntheticFrames(marks[1], 30, 2));
  const sug = suggestStdDevs(marks.filter((m) => stats[m.id]).map((m) => ({ mark: m, stats: stats[m.id] })));
  const csv = accuracyCsv('DECODE, sample', 7, marks, stats, sug);
  assert.ok(csv.endsWith('\n') && !csv.includes('\r'), 'LF line endings');
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines[0], CSV_COLUMNS.join(','));
  for (const c of CSV_COLUMNS.slice(2)) assert.match(c, /_(in|deg|pct|in_estimate)$|^(samples|frames|distance_factor)$/, `${c} names its unit`);
  assert.ok(CSV_COLUMNS.includes('expected_error_in_estimate'), 'the expected error says it is an estimate');
  assert.equal(lines.length, 1 + marks.length + 3);
  const row = splitCsv(lines[1]);
  assert.equal(row[0], '"DECODE, sample"', 'commas are quoted');
  assert.equal(row.length, CSV_COLUMNS.length);
  const col = (name) => row[CSV_COLUMNS.indexOf(name)];
  assert.equal(col('tag'), '7');
  assert.equal(col('distance_in'), '24');
  assert.equal(col('angle_deg'), '0');
  assert.equal(col('samples'), '27');
  assert.equal(col('frames'), '30');
  assert.equal(col('dropout_pct'), '10');
  assert.equal(col('expected_error_in_estimate'), '0.508');
  assert.equal(col('distance_factor'), String(Number(distanceFactor(24).toFixed(4))));
  // the mark heading in degrees: facing the tag at 0 degrees off its normal = 0
  assert.equal(col('mark_heading_deg'), '0');
  // a mark not recorded has empty stats
  const empty = splitCsv(lines[3]);
  assert.equal(empty[CSV_COLUMNS.indexOf('samples')], '');
  assert.equal(lines[1 + marks.length], '');
  assert.equal(lines[2 + marks.length], CSV_SUGGESTION_COLUMNS.join(','));
  assert.deepEqual(lines[3 + marks.length].split(','), [String(sug.xIn), String(sug.yIn), String(sug.headingRad), '2', '46500']);
  const none = accuracyCsv('Sample', 1, marks, {}, null).trimEnd().split('\n');
  assert.equal(none.at(-1), ',,,0,46500');
});
