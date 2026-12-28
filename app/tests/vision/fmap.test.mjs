// Limelight .fmap read and write: a layout round-trips through the file, sizes are
// millimeters and positions meters, the 16-value transform is row-major (translation at 3, 7, and 11), tags without a
// pose are left out, bad files give plain problems and no tags, and the whole path stays hidden behind
// FMAP_FRAME_CONFIRMED = false until the V2(i) bench check records the Limelight map frame.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FMAP_FAMILY, FMAP_FRAME_CONFIRMED, FMAP_FROM_KINETIC, MM_PER_IN, fmapActions, fmapText, layoutInKineticFrame, layoutToFmap,
  matrixFromQuaternion, parseFmap, tagLayout, withTeamTags,
} from '../../src/field/tagLayouts.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
/** Same rotation: q and -q are the same orientation. */
function sameQuat(a, b, msg) {
  const s = Math.sign(a.qw * b.qw + a.qx * b.qx + a.qy * b.qy + a.qz * b.qz) || 1;
  for (const k of ['qw', 'qx', 'qy', 'qz']) close(a[k] * s, b[k], 1e-6, `${msg} ${k}`);
}

test('the .fmap part is held: the flag is false and the editor gets no actions', () => {
  assert.equal(FMAP_FRAME_CONFIRMED, false, 'flip only after V2(i) records the Limelight map frame');
  assert.deepEqual([...fmapActions()], [], 'no .fmap button or menu while the frame is unconfirmed');
  assert.deepEqual([...fmapActions(true)], ['import', 'export'], 'the actions the flag will show');
  assert.deepEqual([...FMAP_FROM_KINETIC], [1, 0, 0, 0, 1, 0, 0, 0, 1], 'identity until V2(i) gives the mapping');
});

test('the editor reaches .fmap only through fmapActions() and the flag-gated component', () => {
  const src = readFileSync(new URL('../../src/pages/vision/TagMapEditor.tsx', import.meta.url), 'utf8');
  // The one place the buttons are rendered is gated on fmapActions().length (and on a layout being picked).
  assert.match(src, /\{layoutId && fmapActions\(\)\.length > 0 && <FmapButtons /);
  assert.equal(src.match(/<FmapButtons /g)?.length, 1, 'FmapButtons is rendered once');
  // The component itself also returns nothing while the flag is false.
  assert.match(src, /function FmapButtons\([^)]*\)[^{]*\{\s*if \(!FMAP_FRAME_CONFIRMED\) return null;/);
  // The .fmap functions are used only inside FmapButtons.
  const body = src.slice(src.indexOf('function FmapButtons('));
  const before = src.slice(0, src.indexOf('function FmapButtons('));
  for (const fn of ['layoutToFmap(', 'parseFmap(', 'fmapText(']) {
    assert.ok(body.includes(fn), `${fn} lives in FmapButtons`);
    assert.ok(!before.replace(/^import[\s\S]*?from '[^']+';$/gm, '').includes(fn), `${fn} is not called outside FmapButtons`);
  }
});

test('a DECODE layout writes type ftc, the Limelight family, mm sizes, meter positions, and unique', () => {
  const { fmap, skipped } = layoutToFmap(tagLayout('decode'));
  assert.equal(fmap.type, 'ftc');
  assert.deepEqual(fmap.fiducials.map((f) => f.id), [20, 24], 'only tags with a field pose');
  assert.deepEqual(skipped, [21, 22, 23], 'the obelisk tags have no field pose');
  for (const f of fmap.fiducials) {
    assert.equal(f.family, FMAP_FAMILY);
    assert.equal(f.unique, 1);
    close(f.size, 6.5 * MM_PER_IN, 1e-9, 'size in mm');
    assert.equal(f.transform.length, 16);
    assert.deepEqual(f.transform.slice(12), [0, 0, 0, 1], 'the last row');
  }
  const blue = fmap.fiducials[0];
  // Row-major: translation is the fourth column, indices 3, 7, and 11, in meters.
  close(blue.transform[3], -58.3727 * 0.0254, 1e-7, 'x m');
  close(blue.transform[7], -55.6425 * 0.0254, 1e-7, 'y m');
  close(blue.transform[11], 29.5 * 0.0254, 1e-7, 'z m');
  // The rotation block is the quaternion's matrix row by row (not column by column).
  const r = matrixFromQuaternion(tagLayout('decode').tags[0].pose);
  const t = blue.transform;
  assert.deepEqual([t[0], t[1], t[2], t[4], t[5], t[6], t[8], t[9], t[10]].map((v) => Number(v.toFixed(6)) + 0), r.map((v) => Number(v.toFixed(6)) + 0));
  // A vertical tag: its face normal has no z, so the matrix's z row is (0, -1, 0) (tag y points down).
  assert.deepEqual([t[8], t[9], t[10]].map((v) => Number(v.toFixed(6)) + 0), [0, -1, 0]);
});

test('round trip: every posed tag of every layout comes back in inches with the same pose', () => {
  for (const id of ['centerstage', 'intothedeep', 'decode']) {
    const k = layoutInKineticFrame(tagLayout(id));
    const text = fmapText(layoutToFmap(k).fmap);
    assert.ok(text.endsWith('\n'));
    const back = parseFmap(text);
    assert.deepEqual(back.problems, [], id);
    const posed = k.tags.filter((t) => t.pose);
    assert.equal(back.tags.length, posed.length, id);
    for (const t of posed) {
      const b = back.tags.find((x) => x.id === t.id);
      assert.ok(b, `${id} tag ${t.id}`);
      close(b.size, t.size, 1e-6, `${id} ${t.id} size`);
      for (const c of ['x', 'y', 'z']) close(b.pose[c], t.pose[c], 1e-5, `${id} ${t.id} ${c}`);
      sameQuat(b.pose, t.pose, `${id} ${t.id}`);
    }
  }
});

test('team tags round-trip too (a BIOBUZZ cluster tag measured by a team)', () => {
  const tags = [{ id: 30, name: 'Red scoring 30', family: 'tag36h11', size: 3.25, x: 12.5, y: -40.25, z: 6, yawDeg: 90, tiltDeg: 15 }];
  const merged = withTeamTags(tagLayout('biobuzz'), tags);
  const { fmap, skipped } = layoutToFmap(merged);
  assert.deepEqual(fmap.fiducials.map((f) => f.id), [30]);
  assert.ok(skipped.includes(31) && !skipped.includes(30));
  const back = parseFmap(fmapText(fmap)).tags[0];
  close(back.pose.x, 12.5, 1e-5, 'x');
  close(back.pose.y, -40.25, 1e-5, 'y');
  close(back.size, 3.25, 1e-6, 'size');
  sameQuat(back.pose, merged.tags.find((t) => t.id === 30).pose, 'orientation');
});

test('bad files give plain problems and no tags', () => {
  assert.deepEqual(parseFmap('not json'), { tags: [], problems: ['The file is not JSON.'] });
  assert.match(parseFmap('{"type":"ftc"}').problems.join(' '), /no fiducials list/);
  assert.match(parseFmap('{"type":"frc","fiducials":[]}').problems.join(' '), /not ftc/);
  const good = layoutToFmap(tagLayout('decode')).fmap;
  const dup = { ...good, fiducials: [good.fiducials[0], good.fiducials[0]] };
  assert.match(parseFmap(JSON.stringify(dup)).problems.join(' '), /listed twice/);
  const short = { ...good, fiducials: [{ ...good.fiducials[0], transform: [1, 0, 0] }] };
  assert.match(parseFmap(JSON.stringify(short)).problems.join(' '), /16 numbers/);
  const skew = { ...good, fiducials: [{ ...good.fiducials[0], transform: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }] };
  assert.match(parseFmap(JSON.stringify(skew)).problems.join(' '), /not a rotation/);
  const r = parseFmap(JSON.stringify(skew));
  assert.deepEqual(r.tags, [], 'a file with problems gives no tags');
});
