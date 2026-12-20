// Follower constants by the team's Pedro tuner copy (item 11 S44, K12-13; DRIVE-TUNING-SPEC §3.6): shared/
// followerConstants.json, resolved by the copy's ALPHA, then its fingerprint, else the current Quickstart entry with a
// note; never by the Pedro library version.  The PEDRO_* exports stay the current entry's values, HEADING_ID says α and
// ζ in words, and the tuner copy is read from TeamCode text.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  bridgeAlphaText,
  CURRENT_FOLLOWER_CONSTANTS,
  FOLLOWER_CONSTANTS,
  headingAlphaText,
  PEDRO_BRAKE_KV_RATIO,
  PEDRO_HEADING_ALPHA,
  PEDRO_PIECEWISE_BREAKPOINT_IN,
  PEDRO_PRIMARY_ALPHA,
  PEDRO_SECONDARY_ALPHA,
  resolveFollowerConstants,
} from '../../src/tuning/drive/estimators.ts';
import { pedroFingerprint, teamTunerIdentity, tunerAlpha, TEAM_TUNER_FILES } from '../../src/tuning/drive/pedroAutoTune.ts';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';

const DRIVE = fileURLToPath(new URL('../fixtures/drive/', import.meta.url));

test('the file holds the current Quickstart entry, and the PEDRO_* exports are its values', () => {
  assert.equal(FOLLOWER_CONSTANTS.format, 1);
  assert.equal(FOLLOWER_CONSTANTS.entries.filter((e) => e.status === 'current').length, 1);
  const c = CURRENT_FOLLOWER_CONSTANTS;
  assert.deepEqual(
    [c.headingAlpha, c.primaryAlpha, c.secondaryAlpha, c.breakpointIn, c.brakeKvRatio],
    [PEDRO_HEADING_ALPHA, PEDRO_PRIMARY_ALPHA, PEDRO_SECONDARY_ALPHA, PEDRO_PIECEWISE_BREAKPOINT_IN, PEDRO_BRAKE_KV_RATIO],
  );
  assert.deepEqual([PEDRO_HEADING_ALPHA, PEDRO_PRIMARY_ALPHA, PEDRO_SECONDARY_ALPHA, PEDRO_PIECEWISE_BREAKPOINT_IN, PEDRO_BRAKE_KV_RATIO], [12, 10.2, 6.2, 2.5, 0.85]);
  for (const e of FOLLOWER_CONSTANTS.entries) {
    assert.ok(!('pedroVersion' in e) && !('pedroVersion' in e.match), `${e.id}: never keyed by the Pedro version`);
    for (const f of e.match.fingerprints ?? []) assert.match(f, /^[0-9a-f]{64}$/, e.id);
  }
});

test('resolution order: the copy’s ALPHA, then its fingerprint, else the current entry with a note', () => {
  const byAlpha = resolveFollowerConstants({ file: 'HeadingTuner.java', alpha: 12 });
  assert.equal(byAlpha.by, 'alpha');
  assert.equal(byAlpha.headingAlpha, 12);
  assert.equal(byAlpha.note, null);
  assert.equal(byAlpha.file, 'HeadingTuner.java');

  // A test file with an older entry, to check each step without inventing upstream fingerprints in the shipped file.
  const sha = 'a'.repeat(64);
  const file = {
    ...FOLLOWER_CONSTANTS,
    entries: [
      ...FOLLOWER_CONSTANTS.entries,
      { ...CURRENT_FOLLOWER_CONSTANTS, id: 'older', status: 'older', headingAlpha: 9, match: { alpha: [9], fingerprints: [sha] } },
    ],
  };
  assert.equal(resolveFollowerConstants({ alpha: 9 }, file).entry, 'older');
  const byPrint = resolveFollowerConstants({ sha256: sha.toUpperCase() }, file);
  assert.deepEqual([byPrint.by, byPrint.entry, byPrint.headingAlpha], ['fingerprint', 'older', 9]);
  // ALPHA comes first: a copy whose ALPHA says current wins over a fingerprint of the older entry.
  assert.equal(resolveFollowerConstants({ alpha: 12, sha256: sha }, file).entry, CURRENT_FOLLOWER_CONSTANTS.id);

  for (const tuner of [null, undefined, {}, { alpha: 99 }, { sha256: 'b'.repeat(64) }, { pedroVersion: '2.0.0' }]) {
    const r = resolveFollowerConstants(tuner);
    assert.equal(r.by, 'unmatched', JSON.stringify(tuner));
    assert.equal(r.headingAlpha, 12, 'the current Quickstart α');
    assert.equal(r.note, 'Kinetic could not identify your Pedro tuner copy, so it used the current Quickstart heading α of 12.');
  }
});

test('α and ζ in words: under, near, and over 1', () => {
  const under = headingAlphaText(12, 0.15, 'HeadingTuner');
  assert.match(under, /^Heading α 12, from your HeadingTuner copy: /);
  assert.match(under, /ζ = 1\/\(2ατ\) is 0\.28, under 1/);
  assert.match(headingAlphaText(12, 1 / 24), /is 1, near 1/);
  assert.match(headingAlphaText(12, 0.02), /over 1/);
  assert.doesNotMatch(headingAlphaText(12, NaN), /ζ/, 'no τ, no ζ');
  const bridge = bridgeAlphaText(resolveFollowerConstants({ file: 'ForesightTuner.java', alpha: 12 }));
  assert.equal(bridge, "Heading α 12, from your ForesightTuner copy: the damping ζ = 1/(2ατ) is under 1, so the heading overshoots, when the robot's τ is above 0.042 s.");
  assert.match(bridgeAlphaText(resolveFollowerConstants(null)), /^Kinetic could not identify your Pedro tuner copy/);
});

test('the tuner copy: its ALPHA from code (comments skipped), and its identity by upstream file name', async () => {
  assert.deepEqual(TEAM_TUNER_FILES, ['ForesightTuner', 'HeadingTuner']);
  assert.equal(tunerAlpha('public class HeadingTuner { static final double ALPHA = 12; }'), 12);
  assert.equal(tunerAlpha('static double HEADING_ALPHA = 10.5d;'), 10.5);
  assert.equal(tunerAlpha('// ALPHA = 18.25;\n/* ALPHA = 4; */ double ALPHA = 12;'), 12);
  assert.equal(tunerAlpha('double alpha = Math.min(18.25, 1 / (0.8 * tau));'), null, 'a computed α is not a constant');
  assert.equal(tunerAlpha('double ALPHA = 12; double HEADING_ALPHA = 9;'), null, 'two different values: not identified');
  const text = 'public class ForesightTuner { static final double ALPHA = 12; }';
  const id = await teamTunerIdentity([
    { path: 'C:/team/TeamCode/src/main/java/pedroPathing/Other.java', text: 'double ALPHA = 3;' },
    { path: 'C:/team/TeamCode/src/main/java/pedroPathing/ForesightTuner.java', text },
  ]);
  assert.deepEqual(id, { file: 'ForesightTuner.java', alpha: 12, sha256: await pedroFingerprint(text) });
  assert.equal(await teamTunerIdentity([]), null);
});

test('HEADING_ID on Pedro Pathing 3 says α and ζ, and the note when the copy is not identified', () => {
  const j = JSON.parse(readFileSync(`${DRIVE}drive-heading-id-dt20.json`, 'utf8'));
  const run = { test: j.test, ok: j.result.ok, message: j.result.message, values: j.result.values, columns: j.columns, rows: j.rows };
  const ctx = { profile: 'pedro3', drive: j.truth.drive, localizer: j.truth.localizer, params: j.params };
  const plain = analyzeRun(run, ctx);
  assert.ok(plain.ok, plain.reason ?? '');
  assert.ok(plain.notes.some((n) => /^Heading α 12: .*ζ = 1\/\(2ατ\) is /.test(n)), plain.notes.join(' | '));
  assert.ok(plain.notes.includes('Kinetic could not identify your Pedro tuner copy, so it used the current Quickstart heading α of 12.'));
  const known = analyzeRun(run, { ...ctx, tuner: { file: 'HeadingTuner.java', alpha: 12 } });
  assert.ok(known.notes.some((n) => n.startsWith('Heading α 12, from your HeadingTuner copy:')));
  assert.ok(!known.notes.some((n) => /could not identify/.test(n)));
  assert.equal(known.values.find((v) => v.key === 'headingFeedback.kP').value, plain.values.find((v) => v.key === 'headingFeedback.kP').value, 'same α, same kP');
  // Other profiles keep their notes as before.
  assert.ok(!analyzeRun(run, { ...ctx, profile: 'kinetic' }).notes.some((n) => /Heading α/.test(n)));
});
