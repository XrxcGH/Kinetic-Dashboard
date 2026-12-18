// Practice match sound schedule tests (practice-real plan, decision 2 and the timing source): every sound moment comes
// from the season timing (the shipped BIOBUZZ pack, the DECODE test pack, and "None"), the transition carries the
// "Drivers" line and a 3-2-1 that fit after the AUTO buzzer, "None" has neither, the endgame cue plays a whistle, the
// Ready countdown ends on "Go" at 3 s, every moment has words for the screen, the tick window, the team's own file
// playing once per run, and the settings with the migration from the old off-by-default tones.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NO_SEASON_TIMING, seasonTiming, validateSeason } from '../../shared/season.ts';
import * as S from '../../src/practice/soundCues.ts';
import { decodePack } from './packs.mjs';

const BIOBUZZ = seasonTiming(validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack);
const DECODE = seasonTiming(validateSeason(decodePack()).pack);
const brief = (sched) => sched.map((m) => `${m.atS}:${m.slot}:${m.tone ?? m.say}`);

test('BIOBUZZ: charge at 0, buzzer at 0:30, "Drivers" at 31 s, 3-2-1 at 35-37 s, bells at 38 s, cues, buzzer at 158 s', () => {
  // AUTO 0-30, transition 30-38 (8 s: the line at 30 + 1, the numbers at 38 - 3, 38 - 2, 38 - 1), TELEOP 38-158;
  // FLOWER unlock at 158 - 60 = 98 (chime), final 20 at 158 - 20 = 138 (whistle).
  assert.deepEqual(brief(S.matchSoundSchedule(BIOBUZZ)), [
    '0:autoStart:charge',
    '30:autoEnd:buzzer',
    `31:pickUp:${S.PICK_UP_LINE}`,
    '35:countdown:3',
    '36:countdown:2',
    '37:countdown:1',
    '38:teleopStart:bells',
    '98:otherCue:chime',
    '138:endgame:whistle',
    '158:matchEnd:buzzer',
  ]);
  const sched = S.matchSoundSchedule(BIOBUZZ);
  assert.deepEqual(
    sched.filter((m) => m.slot === 'countdown').map((m) => m.first),
    [true, false, false],
    'the team file for the 3-2-1 plays on "3" only',
  );
  for (const m of sched) assert.ok(m.caption.length > 0, `${m.slot} has words on screen`);
  assert.equal(sched[0].caption, 'AUTO started');
  assert.equal(sched[1].caption, 'AUTO over');
  assert.equal(sched.at(-1).caption, 'Match over');
});

test('None: no transition, so no "Drivers" line and no 3-2-1 before TELEOP; the endgame cue still whistles', () => {
  // AUTO 0-30, TELEOP 30-150, "Endgame" at 150 - 20 = 130 (style endgame, no pack tone: the whistle).
  assert.deepEqual(brief(S.matchSoundSchedule(NO_SEASON_TIMING)), ['0:autoStart:charge', '30:teleopStart:bells', '130:endgame:whistle', '150:matchEnd:buzzer']);
});

test('a pack cue with no tone: an endgame cue whistles (DECODE final 20 at 138 s)', () => {
  const m = S.matchSoundSchedule(DECODE).find((x) => x.slot === 'endgame');
  assert.equal(m.atS, 138);
  assert.equal(m.tone, 'whistle');
});

test('a short transition keeps only what fits after the buzzer', () => {
  const t = (secs) => ({
    autoS: 30,
    transitionS: secs,
    teleopS: 120,
    totalS: 150 + secs,
    cues: [],
    periods: [
      { id: 'auto', label: 'AUTO', kind: 'auto', startS: 0, endS: 30, seconds: 30, driverControl: false, penalized: false },
      { id: 'transition', label: 'Transition', kind: 'transition', startS: 30, endS: 30 + secs, seconds: secs, driverControl: false, penalized: true },
      { id: 'teleop', label: 'TELEOP', kind: 'teleop', startS: 30 + secs, endS: 150 + secs, seconds: 120, driverControl: true, penalized: false },
    ],
  });
  // 5.5 s: room 0, so the line starts with the transition; the numbers at 32.5, 33.5, 34.5.
  assert.deepEqual(brief(S.matchSoundSchedule(t(5.5))).slice(1, 6), ['30:autoEnd:buzzer', `30:pickUp:${S.PICK_UP_LINE}`, '32.5:countdown:3', '33.5:countdown:2', '34.5:countdown:1']);
  // 3 s: no room for the line; "3" would land on the buzzer, so only 2 and 1.
  assert.deepEqual(brief(S.matchSoundSchedule(t(3))).slice(1, 4), ['30:autoEnd:buzzer', '31:countdown:2', '32:countdown:1']);
});

test('the Ready countdown: 3, 2, 1 a second apart, "Go" at 3 s', () => {
  assert.equal(S.COUNTDOWN_S, 3);
  assert.deepEqual(
    S.countdownSchedule().map((m) => [m.atS, m.say, m.caption, m.first]),
    [
      [0, '3', '3', true],
      [1, '2', '2', false],
      [2, '1', '1', false],
      [3, 'Go', 'Go', false],
    ],
  );
});

test('the tick window and the captions', () => {
  const sched = S.matchSoundSchedule(BIOBUZZ);
  assert.deepEqual(S.dueMoments(sched, -Infinity, 0).map((m) => m.slot), ['autoStart'], 'the charge at the start');
  assert.deepEqual(S.dueMoments(sched, 0, 30).map((m) => m.slot), ['autoEnd']);
  assert.deepEqual(S.dueMoments(sched, 30, 30), [], 'nothing twice');
  assert.deepEqual(S.dueMoments(sched, 34.9, 37.05).map((m) => m.say), ['3', '2', '1']);
  assert.equal(S.captionAt(sched, 31.5), S.PICK_UP_LINE);
  assert.equal(S.captionAt(sched, 35.2), '3');
  assert.equal(S.captionAt(sched, 33.6), null, 'a caption holds 2.5 s');
  assert.equal(S.captionAt(sched, 138.4), 'Final 20 seconds');
  assert.equal(S.captionAt(S.countdownSchedule(), 3), 'Go');
});

test('own files: once per run of a slot; Kinetic sound otherwise', () => {
  const own = { custom: { countdown: { file: 'x', name: 'x.wav' } } };
  const [three, two] = S.countdownSchedule();
  assert.equal(S.momentSource(three, own), 'custom');
  assert.equal(S.momentSource(two, own), 'none');
  assert.equal(S.momentSource(three, { custom: {} }), 'kinetic');
  assert.equal(S.soundCopyName('autoEnd', 'C:/x/Air Horn.MP3', 1700000000000), 'autoEnd-1700000000000.mp3');
  assert.equal(S.soundCopyName('autoEnd', 'notes.txt', 1), null);
  assert.equal(S.soundCopyName('autoEnd', 'noext', 1), null);
  assert.deepEqual(S.SOUND_SLOTS.map((s) => s.id).sort(), ['autoEnd', 'autoStart', 'countdown', 'endgame', 'matchEnd', 'otherCue', 'pickUp', 'teleopStart']);
});

test('settings: on by default; the old tones setting gives only its volume', () => {
  assert.deepEqual(S.normalizeSoundSettings(undefined), { on: true, volume: 0.6, custom: {} });
  assert.deepEqual(S.normalizeSoundSettings(undefined, { on: false, volume: 0.25 }), { on: true, volume: 0.25, custom: {} }, 'tones off before: sounds on now');
  assert.deepEqual(S.normalizeSoundSettings(undefined, { on: true, volume: 9 }), { on: true, volume: 1, custom: {} });
  assert.deepEqual(S.normalizeSoundSettings({ on: false, volume: 0.4 }, { volume: 0.1 }), { on: false, volume: 0.4, custom: {} }, 'the new setting wins');
  assert.deepEqual(
    S.normalizeSoundSettings({ on: 'x', volume: -2, custom: { autoEnd: { file: 'a.wav', name: 'a.wav' }, bogus: { file: 'b', name: 'b' }, endgame: { file: '' } } }),
    { on: true, volume: 0, custom: { autoEnd: { file: 'a.wav', name: 'a.wav' } } },
  );
});
