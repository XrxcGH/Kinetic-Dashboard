// The season guides stay true to the code (item 7b plan S11):
//   - the example pack in docs/seasons.md loads with no errors and no notes, and times a 30 s AUTO;
//   - the validation messages docs/seasons.md quotes are the validator's own words;
//   - docs/practice-match.md names the shipped pack's tip count params by their labels in Settings, and the
//     practice-estimate line every export carries.
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NO_SEASON_TIMING, seasonTiming, validateSeason } from '../../shared/season.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => readFileSync(REPO + rel, 'utf8');
const seasonsDoc = read('docs/seasons.md');
const practiceDoc = read('docs/practice-match.md');
const biobuzz = JSON.parse(read('app/shared/seasons/ftc-2026-biobuzz.season.json'));

/** The first ```json block of a markdown text. */
function firstJsonBlock(md) {
  const m = /```json\r?\n([\s\S]*?)\r?\n```/.exec(md);
  assert.ok(m, 'docs/seasons.md needs a ```json example');
  return JSON.parse(m[1]);
}

test('the example pack in docs/seasons.md validates cleanly', () => {
  const v = validateSeason(firstJsonBlock(seasonsDoc));
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
  const t = seasonTiming(v.pack);
  assert.equal(t.autoS, 30);
  assert.equal(t.transitionS, 8);
  assert.equal(t.teleopS, 120);
  assert.equal(t.cues.find((c) => c.style === 'endgame')?.label, 'Final 20 seconds');
});

test('docs/seasons.md quotes the validator and the timing it describes', () => {
  const messages = (raw) => validateSeason(raw).errors.map((e) => e.message);
  const fmt = messages({ ...biobuzz, format: 'kinetic.season/2' });
  assert.ok(fmt.includes('This pack uses season format 2, and this version of Kinetic reads format 1.'));
  assert.ok(seasonsDoc.includes(fmt[0]));
  const noTeleop = messages({ ...biobuzz, periods: biobuzz.periods.filter((p) => p.driverControl === false) });
  assert.ok(noTeleop.some((m) => m.startsWith('There is no TELEOP period') && seasonsDoc.includes(m)), 'the "no TELEOP period" message');
  // "None" in the guide: AUTO 30 s, no transition, TELEOP 120 s, Endgame at 20 s left.
  assert.equal(NO_SEASON_TIMING.autoS, 30);
  assert.equal(NO_SEASON_TIMING.transitionS, 0);
  assert.equal(NO_SEASON_TIMING.teleopS, 120);
  assert.equal(NO_SEASON_TIMING.cues[0].label, 'Endgame');
  assert.equal(NO_SEASON_TIMING.cues[0].remainingS, 20);
  assert.match(seasonsDoc, /AUTO 30 s, no transition, TELEOP 120 s, and an \*\*Endgame\*\* cue at 20 s left/);
});

test('docs/practice-match.md uses the shipped pack param labels and the estimate line', () => {
  for (const p of biobuzz.params) assert.ok(practiceDoc.includes(`**${p.label}**`), `practice-match.md should name "${p.label}"`);
  assert.ok(practiceDoc.includes('Practice estimate. Official scores come from the referees.'));
});
