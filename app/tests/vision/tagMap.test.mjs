// Tag map editor logic (7c S28, VISION-TOOLS-SPEC §4.4 and §4.6 V22): team-measured tags validate (and bad ones give
// plain problems), the facing and tilt helpers reproduce the SDK quaternions, the 180-degree turn of non-DECODE layouts
// into Kinetic's FTC frame, the default layout choice, the stored-tag reader, the editor's tools entry, and the exact
// Java AprilTagLibrary text for a known layout.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  KINETIC_FRAME_CONVENTION, TAG_LAYOUT_IDS, defaultTagLayoutId, javaTagLibrarySnippet, layoutInKineticFrame, layoutTurns,
  newTeamTag, quaternionFromFacing, readTeamTags, tagFacing, tagLayout, tagLayoutProblems, teamTagFromEntry, teamTagPose,
  teamTagProblems, turnPose180, withTeamTags,
} from '../../src/field/tagLayouts.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
function sameQuat(a, b, msg) {
  const s = Math.sign(a.qw * b.qw + a.qx * b.qx + a.qy * b.qy + a.qz * b.qz) || 1;
  for (const k of ['qw', 'qx', 'qy', 'qz']) close(a[k] * s, b[k], 1e-6, `${msg} ${k}`);
}
const tag = (o) => ({ id: 30, name: 'Red scoring 30', family: 'tag36h11', size: 3.25, x: 10, y: -40, z: 6, yawDeg: 90, tiltDeg: 0, ...o });

test('facing and tilt reproduce every SDK quaternion of the shipped layouts', () => {
  for (const id of TAG_LAYOUT_IDS) {
    for (const t of tagLayout(id).tags) {
      if (!t.pose) continue;
      const f = tagFacing(t.pose);
      sameQuat(quaternionFromFacing(f.yawDeg, f.tiltDeg), t.pose, `${id} tag ${t.id}`);
    }
  }
  // CENTERSTAGE tag 1 (a backdrop tag): faces -X in its own frame and leans back 30 degrees.
  const f1 = tagFacing(tagLayout('centerstage').tags[0].pose);
  close(f1.yawDeg, 180, 1e-4, 'yaw');
  close(f1.tiltDeg, 30, 1e-4, 'tilt');
  // A vertical tag facing +Y, and a floor tag facing up.
  close(tagFacing(quaternionFromFacing(90, 0)).yawDeg, 90, 1e-9, 'yaw 90');
  close(tagFacing(quaternionFromFacing(0, 90)).tiltDeg, 90, 1e-6, 'flat');
});

test('non-DECODE layouts are turned 180 degrees into Kinetic\'s FTC frame; DECODE is not', () => {
  assert.equal(KINETIC_FRAME_CONVENTION, 'decode');
  assert.equal(layoutTurns(tagLayout('decode')), false);
  for (const id of ['centerstage', 'intothedeep', 'biobuzz', 'sample']) assert.equal(layoutTurns(tagLayout(id)), true, id);
  assert.equal(layoutInKineticFrame(tagLayout('decode')), tagLayout('decode'), 'DECODE is used as it is');

  const cs = tagLayout('centerstage');
  const k = layoutInKineticFrame(cs);
  assert.equal(k.frame.convention, 'decode');
  assert.match(k.frame.seasonNote, /Turned 180 degrees/);
  assert.deepEqual(tagLayoutProblems(k), [], 'the turned layout is still valid');
  assert.notEqual(k.tags, cs.tags, 'a copy: the shipped layout is not changed');
  assert.equal(cs.tags[0].pose.x, 60.25, 'the shipped values stay');
  const a = cs.tags[0].pose;
  const b = k.tags[0].pose;
  assert.equal(b.x, -60.25);
  assert.equal(b.y, -41.41);
  assert.equal(b.z, a.z);
  // The facing turns by 180 degrees and the tilt stays.
  const fa = tagFacing(a);
  const fb = tagFacing(b);
  close(Math.abs(((fb.yawDeg - fa.yawDeg + 540) % 360) - 180), 180, 1e-4, 'half a turn');
  close(fb.tiltDeg, fa.tiltDeg, 1e-6, 'tilt');
  // Turning twice gives the same pose back (as a rotation).
  const twice = turnPose180(turnPose180(a));
  for (const c of ['x', 'y', 'z']) assert.equal(twice[c], a[c]);
  sameQuat(twice, a, 'twice');
  // INTO THE DEEP audience wall tags (x = -70.25 in its frame) land at +70.25, Kinetic's audience side.
  const itd = layoutInKineticFrame(tagLayout('intothedeep'));
  const audience = tagLayout('intothedeep').tags.filter((t) => t.pose && t.pose.x < -70);
  assert.ok(audience.length > 0);
  for (const t of audience) assert.equal(itd.tags.find((x) => x.id === t.id).pose.x, 70.25);
});

test('team tags validate and merge: a measured BIOBUZZ cluster tag replaces its cluster member', () => {
  const layout = tagLayout('biobuzz');
  const tags = [tag(), tag({ id: 99, name: 'Practice wall', x: -70, y: 0, z: 5, yawDeg: 0 })];
  assert.deepEqual(teamTagProblems(layout, tags), []);
  const merged = withTeamTags(layout, tags);
  assert.deepEqual(tagLayoutProblems(merged), [], 'the merged layout passes tagLayoutProblems');
  assert.deepEqual(merged.tags.map((t) => t.id), [30, 99]);
  assert.ok(!merged.clusters.some((c) => c.members.some((m) => m.id === 30)), 'tag 30 left its cluster');
  assert.equal(merged.clusters.find((c) => c.id === 'red-scoring').members.length, 3);
  sameQuat(merged.tags[0].pose, teamTagPose(tags[0]), 'the pose comes from the team tag');
  assert.equal(withTeamTags(layout, []).clusters.length, layout.clusters.length);
});

test('bad team tags give plain problems', () => {
  const layout = tagLayout('decode');
  const p = (o) => teamTagProblems(layout, [tag(o)]);
  assert.match(p({ id: 1.5 }).join(' '), /whole number/);
  assert.match(p({ id: -1 }).join(' '), /whole number/);
  assert.match(p({ name: ' ' }).join(' '), /give it a name/);
  assert.match(p({ size: 0 }).join(' '), /size must be more than 0/);
  assert.match(p({ size: 30 }).join(' '), /at most 24 inches/);
  assert.match(p({ x: 90 }).join(' '), /within 72 inches/);
  assert.match(p({ z: -2 }).join(' '), /z must be from 0 to 80/);
  assert.match(p({ tiltDeg: 120 }).join(' '), /tilt must be from -90 to 90/);
  assert.match(p({ yawDeg: Number.NaN }).join(' '), /must be numbers/);
  assert.match(teamTagProblems(layout, [tag(), tag()]).join(' '), /Tag 30: the id is used twice/);
  // A team tag may re-measure a layout tag (DECODE obelisk 21, which has no SDK pose).
  assert.deepEqual(teamTagProblems(layout, [tag({ id: 21, name: 'Obelisk_GPP', size: 6.5 })]), []);
});

test('new team tags start from the layout (name, size, and the pose in Kinetic\'s frame)', () => {
  const t20 = newTeamTag(tagLayout('decode'), 20);
  assert.equal(t20.name, 'BlueTarget');
  assert.equal(t20.size, 6.5);
  assert.equal(t20.x, -58.37);
  assert.equal(t20.y, -55.64);
  const t1 = newTeamTag(tagLayout('centerstage'), 1);
  assert.equal(t1.x, -60.25, 'turned into Kinetic\'s frame');
  assert.equal(t1.tiltDeg, 30);
  const t30 = newTeamTag(tagLayout('biobuzz'), 30);
  assert.equal(t30.size, 3.25);
  assert.match(t30.name, /30$/);
  assert.deepEqual([t30.x, t30.y, t30.z], [0, 0, 0], 'no SDK pose: the team measures it');
  const fresh = newTeamTag(tagLayout('decode'), 77);
  assert.equal(fresh.name, 'Tag 77');
  assert.equal(fresh.family, 'tag36h11');
  const back = teamTagFromEntry({ ...tagLayout('decode').tags[0] });
  sameQuat(teamTagPose(back), tagLayout('decode').tags[0].pose, 'from an entry');
});

test('stored team tags are read per layout and malformed entries are dropped', () => {
  const stored = { biobuzz: [tag(), { id: 'x' }, null, tag({ id: 31, name: 5 })], decode: 'nope' };
  const got = readTeamTags(stored, 'biobuzz');
  assert.deepEqual(got.map((t) => t.id), [30, 31]);
  assert.equal(got[1].name, 'Tag 31');
  assert.deepEqual(readTeamTags(stored, 'decode'), []);
  assert.deepEqual(readTeamTags(null, 'decode'), []);
  assert.deepEqual(readTeamTags([], 'decode'), []);
});

test('the default layout: the season pack\'s, else its field preset\'s, else DECODE', () => {
  assert.equal(defaultTagLayoutId('intothedeep', 'biobuzz'), 'intothedeep');
  assert.equal(defaultTagLayoutId(undefined, 'biobuzz'), 'biobuzz');
  assert.equal(defaultTagLayoutId('unknown', 'nope'), 'decode');
  assert.equal(defaultTagLayoutId(null, null), 'decode');
});

test('the Java AprilTagLibrary text for DECODE (inches, Java 8, the SDK builder calls)', () => {
  const want = [
    '// AprilTag library for DECODE, from the Kinetic tag map editor.',
    "// Kinetic's FTC frame (the DECODE frame): origin at the field center, +X toward the audience wall,",
    '// +Z up, inches. Each orientation is the SDK quaternion (w, x, y, z).',
    '// Add your package line, then pass get() to AprilTagProcessor.Builder.setTagLibrary(...).',
    'import org.firstinspires.ftc.robotcore.external.matrices.VectorF;',
    'import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;',
    'import org.firstinspires.ftc.robotcore.external.navigation.Quaternion;',
    'import org.firstinspires.ftc.vision.apriltag.AprilTagLibrary;',
    '',
    'public final class TeamTagLibrary {',
    '    private TeamTagLibrary() {',
    '    }',
    '',
    '    public static AprilTagLibrary get() {',
    '        return new AprilTagLibrary.Builder()',
    '                .addTag(20, "BlueTarget", 6.5,',
    '                        new VectorF(-58.3727f, -55.6425f, 29.5f), DistanceUnit.INCH,',
    '                        new Quaternion(0.2182149f, -0.2182149f, -0.6725937f, 0.6725937f, 0))',
    '                .addTag(21, "Obelisk_GPP", 6.5, DistanceUnit.INCH)',
    '                .addTag(22, "Obelisk_PGP", 6.5, DistanceUnit.INCH)',
    '                .addTag(23, "Obelisk_PPG", 6.5, DistanceUnit.INCH)',
    '                .addTag(24, "RedTarget", 6.5,',
    '                        new VectorF(-58.3727f, 55.6425f, 29.5f), DistanceUnit.INCH,',
    '                        new Quaternion(0.6725937f, -0.6725937f, -0.2182149f, 0.2182149f, 0))',
    '                .build();',
    '    }',
    '}',
    '',
  ].join('\n');
  assert.equal(javaTagLibrarySnippet(tagLayout('decode')), want);
});

test('the Java text turns a CENTERSTAGE layout, lists cluster members without a pose, and escapes names', () => {
  const cs = javaTagLibrarySnippet(tagLayout('centerstage'));
  assert.match(cs, /The CENTERSTAGE SDK poses are turned 180 degrees about \+Z into this frame\./);
  assert.match(cs, /\.addTag\(1, "BlueAllianceLeft", 2\.0,\n\s+new VectorF\(-60\.25f, -41\.41f, 4f\), DistanceUnit\.INCH,/);
  const bb = javaTagLibrarySnippet(withTeamTags(tagLayout('biobuzz'), [tag({ name: 'Wall "A" \\ left' })]));
  assert.match(bb, /\.addTag\(30, "Wall \\"A\\" \\\\ left", 3\.25,\n\s+new VectorF\(10f, -40f, 6f\)/);
  assert.match(bb, /\.addTag\(31, "RED SCORING 31", 3\.25, DistanceUnit\.INCH\)/);
  const ids = [...bb.matchAll(/\.addTag\((\d+),/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b), 'tags in id order');
  assert.equal(new Set(ids).size, ids.length, 'each id once');
  for (const line of bb.split('\n')) assert.ok(!/\bvar\b|->/.test(line), 'Java 8: no var, no lambdas');
});

test('the editor exports its tools entry and opener for the Vision page', () => {
  const src = readFileSync(new URL('../../src/pages/vision/TagMapEditor.tsx', import.meta.url), 'utf8');
  assert.match(src, /export const TAG_MAP_TOOL = \{\n\s+id: 'tagMap',\n\s+label: 'Tag map',\n\s+hint: "[^"]+\.",\n\s*\} as const;/);
  assert.match(src, /export function openTagMapEditor\(\): void \{/);
  assert.doesNotMatch(src, /\b(upload|uploadFieldmap)\(/i, 'no upload');
});

test('the turn note appears only when a layout has poses to turn', async () => {
  const { layoutHasPoses } = await import('../../src/field/tagLayouts.ts');
  assert.equal(layoutHasPoses(tagLayout('centerstage')), true);
  assert.equal(layoutHasPoses(tagLayout('biobuzz')), false);
  assert.doesNotMatch(javaTagLibrarySnippet(tagLayout('biobuzz')), /turned 180 degrees/);
  assert.doesNotMatch(javaTagLibrarySnippet(tagLayout('sample')), /turned 180 degrees/);
  // The editor exports withTeamTags(layout, tags), which is already turned: the note must survive the merge.
  const cs = withTeamTags(tagLayout('centerstage'), [tag({ id: 50, name: 'Practice wall', x: 0, y: 60, yawDeg: -90 })]);
  assert.equal(cs.frame.turned, true);
  assert.match(javaTagLibrarySnippet(cs), /The CENTERSTAGE SDK poses are turned 180 degrees about \+Z into this frame\./);
  assert.match(javaTagLibrarySnippet(cs), /\.addTag\(1, "BlueAllianceLeft", 2\.0,\n\s+new VectorF\(-60\.25f,/, 'turned once, not twice');
  // A layout with no pose is not called turned, and keeps its own season note.
  const bb = layoutInKineticFrame(tagLayout('biobuzz'));
  assert.equal(bb.frame.turned, undefined);
  assert.equal(bb.frame.seasonNote, tagLayout('biobuzz').frame.seasonNote);
  assert.doesNotMatch(javaTagLibrarySnippet(withTeamTags(tagLayout('biobuzz'), [tag()])), /turned 180 degrees/);
});
