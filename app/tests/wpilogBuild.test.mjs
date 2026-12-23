// The robot code build in a WPILOG export's extra header (PS3 amendment R35, QB-F16; INTEROP-SPEC §6.6): the header
// text is pinned, a recording without a build keeps the plain "Kinetic" header, the builder's user, computer, and
// commit message stay out of the file, the import reads the build back into the summary's build label, other tools'
// headers are not read as a build, and "Open in AdvantageScope" writes the same header.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KINETIC_EXTRA_HEADER, WpilogWriter, kineticExtraHeader, readKineticBuild, readWpilog } from '../src/lib/wpilog.ts';
import { recordingToWpilog } from '../src/lib/wpilogMap.ts';
import { buildText, parseRecording, recordingBuild, summarize, wpilogToRecording } from '../src/pages/logs/recording.ts';
import { advantageScopeWpilog } from '../src/pages/logs/advantageScope.ts';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const BUILD = {
  commit: COMMIT,
  branch: 'main',
  dirty: true,
  time: '2026-12-20T10:00:00Z',
  user: 'student',
  host: 'laptop',
  message: 'Tune the lift',
  project: 'RobotCode',
};

const line = (o) => JSON.stringify(o);

function recording(build) {
  const hello = { t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 0, robot: { name: 'Build', sim: true }, build, cameras: [], features: {} };
  return parseRecording(
    'build.jsonl',
    [
      line({ lt: 1000, m: hello }),
      line({ lt: 1005, m: { t: 'topics', topics: [{ name: 'Lift/Position', type: 'double', writable: false }] } }),
      line({ lt: 1020, m: { t: 'values', ts: 20, v: { 'Lift/Position': 3 } } }),
    ].join('\n'),
  );
}

function exportWithBuild(rec) {
  return recordingToWpilog({ entries: rec.entries, marks: rec.marks }, { extraHeader: kineticExtraHeader(recordingBuild(rec.entries)) });
}

test('the build header text is pinned, and leaves out the user, computer, message, and project', () => {
  assert.equal(
    kineticExtraHeader(BUILD),
    `{"source":"kinetic","build":{"commit":"${COMMIT}","branch":"main","dirty":true,"time":"2026-12-20T10:00:00Z"}}`,
  );
  assert.equal(kineticExtraHeader({ commit: COMMIT, dirty: false }), `{"source":"kinetic","build":{"commit":"${COMMIT}","dirty":false}}`);
});

test('without a build with a commit, the header stays "Kinetic"', () => {
  assert.equal(KINETIC_EXTRA_HEADER, 'Kinetic');
  for (const b of [null, undefined, {}, { branch: 'main', dirty: true }, { commit: '' }, { commit: 7 }]) {
    assert.equal(kineticExtraHeader(b), 'Kinetic');
  }
  const rec = recording(null);
  assert.equal(recordingBuild(rec.entries), null);
  assert.equal(readWpilog(exportWithBuild(rec).bytes).extraHeader, 'Kinetic');
});

test('the recording build is the last hello that names a commit', () => {
  const rec = recording(BUILD);
  const later = { t: 'hello', protocol: 1, server: 'x', ts: 0, robot: { name: 'Build', sim: true }, build: null, cameras: [], features: {} };
  rec.entries.push({ lt: 2000, m: later });
  assert.equal(recordingBuild(rec.entries)?.commit, COMMIT);
  const newer = { ...BUILD, commit: 'fedcba9876543210', dirty: false };
  rec.entries.push({ lt: 3000, m: { ...later, build: newer } });
  assert.equal(recordingBuild(rec.entries)?.commit, 'fedcba9876543210');
});

test('export then import keeps the build: the summary label and the words match the recording', () => {
  const rec = recording(BUILD);
  assert.equal(summarize(rec).build, 'main@0123456*');
  const back = wpilogToRecording('build.wpilog', exportWithBuild(rec).bytes);
  assert.deepEqual(back.wpilog.build, { commit: COMMIT, branch: 'main', dirty: true, time: '2026-12-20T10:00:00Z' });
  assert.equal(summarize(back).build, 'main@0123456*');
  assert.equal(buildText(back.wpilog.build), 'main@0123456, with uncommitted changes');
  assert.equal(buildText({ commit: COMMIT, dirty: false }), '0123456');
});

test('exporting an imported Kinetic WPILOG again keeps its build header', () => {
  const back = wpilogToRecording('build.wpilog', exportWithBuild(recording(BUILD)).bytes);
  assert.equal(recordingBuild(back.entries), null);
  const again = recordingToWpilog({ entries: back.entries, marks: back.marks }, { extraHeader: kineticExtraHeader(recordingBuild(back.entries, back.wpilog)) });
  assert.equal(readWpilog(again.bytes).extraHeader, kineticExtraHeader(BUILD));
  assert.equal(readWpilog(advantageScopeWpilog(back).bytes).extraHeader, kineticExtraHeader(BUILD));
});

test('other headers are not read as a build, and a file without one has no build key', () => {
  for (const h of [
    '',
    'Kinetic',
    'AdvantageKit',
    '{"source":"kinetic"}',
    '{"source":"other","build":{"commit":"abcdef1"}}',
    '{"source":"kinetic","build":{"commit":"not a hash"}}',
    '{"source":"kinetic","build":["abcdef1"]}',
    '{"source":"kinetic","build":{"commit":"abcdef1"',
  ]) {
    assert.equal(readKineticBuild(h), null, h);
  }
  const long = 'x'.repeat(500);
  assert.equal(readKineticBuild(JSON.stringify({ source: 'kinetic', build: { commit: 'abcdef1', branch: long } })).branch.length, 200);
  const w = new WpilogWriter('AdvantageKit');
  const imported = wpilogToRecording('other.wpilog', w.toBytes());
  assert.equal('build' in imported.wpilog, false);
  assert.equal(summarize(imported).build, undefined);
});

test('Open in AdvantageScope writes the same build header', () => {
  const rec = recording(BUILD);
  assert.equal(readWpilog(advantageScopeWpilog(rec).bytes).extraHeader, kineticExtraHeader(BUILD));
  assert.equal(readWpilog(advantageScopeWpilog(recording(null)).bytes).extraHeader, 'Kinetic');
});
