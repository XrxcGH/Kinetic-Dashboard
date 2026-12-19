// Practice match sound schedule tests (practice-real plan, decision 2 and the timing source): every sound moment comes
// from the season timing (the shipped BIOBUZZ pack, the DECODE test pack, and "None"), the transition carries the
// "Drivers" line and a 3-2-1 that fit after the end of AUTO, "None" has neither, the endgame cue plays a whistle, the
// Ready countdown is FTC Live's 6 s and ends on "Go", every moment has words for the screen and a recording, the
// official FIRST sounds at FTC Live's moments (one countdown, never doubled; the 3-2-1 over before the fire bell on
// TELEOP; the wind chimes at the FLOWER cue; the whistle at 0:20; the foghorn on abort) with Kinetic's own as the
// fallback, the tick window, the team's own file playing once per run, the abort sound, the Match timer's opt-in cues,
// the status line, and the settings with the migration from the old off-by-default tones.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NO_SEASON_TIMING, seasonTiming, validateSeason } from '../../shared/season.ts';
import * as S from '../../src/practice/soundCues.ts';
import { BUNDLED_SOUND_DATA } from '../../src/practice/bundledSoundData.ts';
import { decodePack } from './packs.mjs';

const BIOBUZZ = seasonTiming(validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack);
const DECODE = seasonTiming(validateSeason(decodePack()).pack);
const brief = (sched) => sched.map((m) => `${m.atS}:${m.slot}:${m.tone ?? m.say}`);

test('BIOBUZZ: charge at 0, end of AUTO at 0:30, "Drivers" at 32 s, 3-2-1 at 35-37 s, TELEOP at 38 s, cues, end at 158 s', () => {
  // AUTO 0-30, transition 30-38 (8 s: the line at 30 + 2, the numbers at 38 - 3, 38 - 2, 38 - 1), TELEOP 38-158;
  // FLOWER unlock at 158 - 60 = 98 (chime), final 20 at 158 - 20 = 138 (whistle).
  assert.deepEqual(brief(S.matchSoundSchedule(BIOBUZZ)), [
    '0:autoStart:charge',
    '30:autoEnd:buzzer',
    `32:pickUp:${S.PICK_UP_LINE}`,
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
  // 3 s: no room for the line; "3" would land on the end of AUTO, so only 2 and 1, and FIRST's 3-2-1 starts at its "two".
  const short = S.matchSoundSchedule(t(3));
  assert.deepEqual(brief(short).slice(1, 4), ['30:autoEnd:buzzer', '31:countdown:2', '32:countdown:1']);
  assert.deepEqual([short[2].firstSound, short[2].firstFromS, short[3].insideFirst], ['first-3-2-1', 1, 'first-3-2-1']);
});

test('the Ready countdown: 6 s as in FTC Live; FIRST\'s countdown 5.15 s before AUTO, then 3, 2, 1 a second apart, "Go" at 6 s', () => {
  assert.equal(S.READY_COUNTDOWN_S, 6, "FTC Live's matchTime.countdownDuration");
  assert.equal(S.COUNTDOWN_S, 3, 'the 3-2-1 beats');
  assert.deepEqual(
    S.countdownSchedule().map((m) => [m.atS, m.say, m.caption, m.first]),
    [
      [0.85, null, '', false],
      [3, '3', '3', true],
      [4, '2', '2', false],
      [5, '1', '1', false],
      [6, 'Go', 'Go', false],
    ],
  );
});

test('the Ready countdown\'s captions: none in its first 3 s (the clock counts 6, 5, 4), then 3, 2, 1, and Go on their beats', () => {
  const cd = S.countdownSchedule();
  for (const s of [0, 0.85, 1, 2.5, 2.99]) assert.equal(S.captionAt(cd, s), null, `nothing written at ${s} s`);
  assert.deepEqual([3, 3.5, 4, 5, 5.9, 6, 7].map((s) => S.captionAt(cd, s)), ['3', '3', '2', '1', '1', 'Go', 'Go']);
});

test("a late tick: FIRST's countdown starts that much later into its file; other moments are unchanged", () => {
  const [lead, three] = S.countdownSchedule();
  assert.equal(S.lateMoment(lead, 0), lead, 'on time: from its start');
  assert.equal(S.lateMoment(lead, 0.08).firstFromS, 0.08, 'a tick 80 ms late starts 0.08 s into the file');
  assert.equal(S.lateMoment(lead, 1.4).firstFromS, 1.4);
  assert.equal(lead.firstFromS, undefined, 'the schedule is not changed');
  assert.equal(S.lateMoment(three, 0.5), three);
  const [charge] = S.matchSoundSchedule(BIOBUZZ);
  assert.equal(S.lateMoment(charge, 0.5), charge, 'the other FIRST sounds play as before');
});

test('the tick window and the captions', () => {
  const sched = S.matchSoundSchedule(BIOBUZZ);
  assert.deepEqual(S.dueMoments(sched, -Infinity, 0).map((m) => m.slot), ['autoStart'], 'the charge at the start');
  assert.deepEqual(S.dueMoments(sched, 0, 30).map((m) => m.slot), ['autoEnd']);
  assert.deepEqual(S.dueMoments(sched, 30, 30), [], 'nothing twice');
  assert.deepEqual(S.dueMoments(sched, 34.9, 37.05).map((m) => m.say), ['3', '2', '1']);
  assert.equal(S.captionAt(sched, 32.5), S.PICK_UP_LINE);
  assert.equal(S.captionAt(sched, 35.2), '3');
  assert.equal(S.captionAt(sched, 34.6), null, 'a caption holds 2.5 s');
  assert.equal(S.captionAt(sched, 138.4), 'Final 20 seconds');
  assert.equal(S.captionAt(S.countdownSchedule(), 6), 'Go');
});

test('own files: once per run of a slot; Kinetic sound otherwise', () => {
  const own = { custom: { countdown: { file: 'x', name: 'x.wav' } } };
  const [lead, three, two] = S.countdownSchedule();
  assert.equal(S.momentSource(lead, own), 'none', "the team's file waits for \"3\", and FIRST's countdown does not start");
  assert.equal(S.momentSource(three, own), 'custom');
  assert.equal(S.momentSource(two, own), 'none');
  assert.equal(S.momentSource(lead, { custom: {} }), 'kinetic');
  assert.equal(S.momentSource(three, { custom: {} }), 'kinetic');
  assert.equal(S.soundCopyName('autoEnd', 'C:/x/Air Horn.MP3', 1700000000000), 'autoEnd-1700000000000.mp3');
  assert.equal(S.soundCopyName('autoEnd', 'notes.txt', 1), null);
  assert.equal(S.soundCopyName('autoEnd', 'noext', 1), null);
  assert.deepEqual(S.SOUND_SLOTS.map((s) => s.id).sort(), ['abort', 'autoEnd', 'autoStart', 'countdown', 'endgame', 'matchEnd', 'otherCue', 'pickUp', 'teleopStart']);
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

test('"Go" and the charge: FIRST\'s charge plays on "Go"; Kinetic\'s own (the fallback) waits until its spoken "Go" is over', () => {
  const [charge] = S.matchSoundSchedule(BIOBUZZ);
  assert.equal(charge.slot, 'autoStart');
  assert.equal(charge.atS, 0, 'AUTO still starts on "Go"');
  assert.equal(charge.firstSound, 'first-charge');
  assert.equal(charge.delayS, S.CHARGE_AFTER_GO_S, "Kinetic's charge waits (tones.ts plays FIRST's on time)");
  assert.ok(S.CHARGE_AFTER_GO_S >= 0.4 && S.CHARGE_AFTER_GO_S <= 0.6, 'about the length of the spoken "Go"');
  assert.equal(S.captionAt(S.matchSoundSchedule(BIOBUZZ), 0.1), 'AUTO started');
  for (const m of S.matchSoundSchedule(BIOBUZZ).slice(1)) assert.equal(m.delayS, undefined, `${m.slot} plays on time`);
});

test('the recordings fit their moments: "Go" is over before the charge, each number before the next, the Drivers line in its time', () => {
  const secs = (id) => BUNDLED_SOUND_DATA[id].seconds;
  for (const id of S.BUNDLED_SOUND_IDS) assert.ok(secs(id) > 0, `${id} has a length`);
  assert.ok(secs('say-go') <= S.CHARGE_AFTER_GO_S, `"Go" (${secs('say-go')} s) ends before the charge`);
  for (const id of ['say-3', 'say-2', 'say-1']) assert.ok(secs(id) < 0.9, `${id} ends before the next number`);
  assert.ok(secs('say-drivers') <= S.PICK_UP_LENGTH_S, 'the Drivers line fits its time');
});

test('every moment has a recording of its own (the beeps for a missing voice are the only tones without one)', () => {
  for (const m of [...S.countdownSchedule(), ...S.matchSoundSchedule(BIOBUZZ), ...S.matchSoundSchedule(NO_SEASON_TIMING), S.abortMoment()]) {
    assert.ok(S.bundledSoundFor(m), `${m.slot} ${m.tone ?? m.say}`);
    if (m.firstOnly) assert.equal(S.kineticSoundFor(m), null, "FIRST's countdown lead-in has no Kinetic sound: the fallback speaks on the beats");
    else assert.ok(S.kineticSoundFor(m), `${m.slot} has Kinetic's own fallback`);
  }
  assert.deepEqual(
    [...S.countdownSchedule(), ...S.matchSoundSchedule(BIOBUZZ)].filter((m) => m.firstOnly).map((m) => m.firstSound),
    ['first-countdown'],
    'only the countdown lead-in is FIRST-only',
  );
  assert.equal(S.bundledSoundFor({ tone: null, say: '3' }), 'say-3');
  assert.equal(S.bundledSoundFor({ tone: null, say: 'Go' }), 'say-go');
  assert.equal(S.bundledSoundFor({ tone: null, say: S.PICK_UP_LINE }), 'say-drivers');
  assert.equal(S.bundledSoundFor({ tone: 'pip', say: null }), null);
  assert.equal(S.bundledSoundFor({ tone: null, say: 'Four' }), null, 'a line Kinetic has not recorded uses the system voice');
  assert.equal(S.KINETIC_SOUND_IDS.length, 12);
  assert.equal(S.FIRST_SOUND_IDS.length, 10);
  assert.deepEqual(S.BUNDLED_SOUND_IDS, [...S.FIRST_SOUND_IDS, ...S.KINETIC_SOUND_IDS]);
  assert.deepEqual(Object.keys(BUNDLED_SOUND_DATA).sort(), [...S.BUNDLED_SOUND_IDS].sort(), 'bundledSoundData.ts has every recording');
  assert.deepEqual(Object.keys(BUNDLED_SOUND_DATA).slice(0, 10), [...S.FIRST_SOUND_IDS], "FIRST's first, in match order");
  assert.ok(!S.FIRST_SOUND_IDS.some((id) => /results|unmute/.test(id)), "FTC Live's results and unmute sounds are not match cues");
});

const firstBrief = (sched) => sched.map((m) => `${m.atS}:${m.slot}:${m.firstSound ?? (m.insideFirst ? `in ${m.insideFirst}` : `kinetic ${S.kineticSoundFor(m)}`)}`);

test("FIRST's sounds at FTC Live's moments in BIOBUZZ: wind chimes at the FLOWER cue, whistle at 0:20, foghorn on abort", () => {
  assert.deepEqual(firstBrief(S.matchSoundSchedule(BIOBUZZ)), [
    '0:autoStart:first-charge',
    '30:autoEnd:first-endauto',
    '32:pickUp:first-controllers', // FTC Live: 2 s into the transition
    '35:countdown:first-3-2-1', // FTC Live: 3 s before TELEOP
    '36:countdown:in first-3-2-1',
    '37:countdown:in first-3-2-1',
    '38:teleopStart:first-firebell',
    '98:otherCue:first-windchimes', // 1:00 left: FLOWER ownership unlocked (FTC Live's mid-match warning, not the endgame)
    '138:endgame:first-whistle', // 0:20 left
    '158:matchEnd:first-endmatch',
  ]);
  const flower = S.matchSoundSchedule(BIOBUZZ).find((m) => m.firstSound === 'first-windchimes');
  assert.deepEqual([flower.caption, flower.slot], ['FLOWER ownership unlocked', 'otherCue'], 'the words stay');
  assert.equal(S.abortMoment(12).firstSound, 'first-foghorn');
  assert.equal(S.abortMoment(12).caption, 'Match aborted');
  assert.deepEqual(firstBrief(S.matchSoundSchedule(NO_SEASON_TIMING)), ['0:autoStart:first-charge', '30:teleopStart:first-firebell', '130:endgame:first-whistle', '150:matchEnd:first-endmatch']);
});

test('no doubled countdown: one FIRST countdown after Ready, from its start 5.15 s before AUTO; 3, 2, 1, and Go are captions inside it', () => {
  const cd = S.countdownSchedule();
  assert.deepEqual(firstBrief(cd), ['0.85:countdown:first-countdown', '3:countdown:in first-countdown', '4:countdown:in first-countdown', '5:countdown:in first-countdown', '6:countdown:in first-countdown']);
  assert.deepEqual(cd.map((m) => m.caption), ['', '3', '2', '1', 'Go'], 'the words on screen stay on their beats');
  assert.equal(cd.filter((m) => m.firstSound).length, 1, 'one sound starts');
  // FTC Live (FTCCommon hooks.ts useMatchTimer): matchCountdown at total - countdown + 5.15 s left, so 5.15 s before
  // AUTO, from the start of the file: "three", "two", "one", and "go" 2, 3, 4, and 5 s into it, so 3.15, 2.15, 1.15,
  // and 0.15 s before AUTO.
  assert.equal(S.FIRST_COUNTDOWN_LEAD_S, 5.15);
  const [lead] = cd;
  assert.ok(Math.abs(S.READY_COUNTDOWN_S - lead.atS - S.FIRST_COUNTDOWN_LEAD_S) < 1e-9, '5.15 s before AUTO');
  assert.equal(lead.firstFromS ?? 0, 0, 'from its start');
  assert.equal(lead.firstOnly, true);
  assert.deepEqual([lead.say, lead.tone, lead.first], [null, null, false], 'nothing of Kinetic\'s, and not the team file\'s moment');
  const words = [2, 3, 4, 5].map((intoFile) => Math.round((S.READY_COUNTDOWN_S - lead.atS - intoFile) * 100) / 100);
  assert.deepEqual(words, [3.15, 2.15, 1.15, 0.15], 'its words before AUTO, as on the field');
  assert.ok(lead.atS + BUNDLED_SOUND_DATA['first-countdown'].seconds > S.READY_COUNTDOWN_S, 'it runs past "Go": every beat is inside it');
  // The charge on "Go" is FIRST's, on time; the Ready countdown has no other sound and no spoken "Go".
  const [charge] = S.matchSoundSchedule(BIOBUZZ);
  assert.equal(charge.firstSound, 'first-charge');
});

test("TELEOP: FIRST's 3-2-1 starts 3 s before TELEOP and is over by then; the fire bell plays on TELEOP's start", () => {
  const sched = S.matchSoundSchedule(BIOBUZZ);
  const teleop = BIOBUZZ.periods.find((p) => p.kind === 'teleop');
  const three = sched.find((m) => m.firstSound === 'first-3-2-1');
  const bell = sched.find((m) => m.firstSound === 'first-firebell');
  assert.equal(three.atS, teleop.startS - S.COUNTDOWN_S);
  assert.equal(three.firstFromS, undefined, 'from its start');
  assert.ok(three.atS + BUNDLED_SOUND_DATA['first-3-2-1'].seconds < teleop.startS, '"one" is the last beat before TELEOP');
  assert.equal(bell.atS, teleop.startS);
  // The "Drivers" line is over before the 3-2-1 (FTC Live would cut it).
  const pick = sched.find((m) => m.slot === 'pickUp');
  assert.ok(pick.atS + BUNDLED_SOUND_DATA['first-controllers'].seconds <= three.atS);
  assert.ok(BUNDLED_SOUND_DATA['first-controllers'].seconds <= S.PICK_UP_LENGTH_S, 'the Drivers line fits its time');
});

test("a cue FIRST has no sound for keeps Kinetic's; the Match timer's cues use FIRST's", () => {
  const timing = { ...NO_SEASON_TIMING, cues: [{ id: 'bell', label: 'Bonus open', phase: 'teleop', kind: 'teleop', remainingS: 45, atS: 105, tone: 'gong', style: 'info' }] };
  const cue = S.matchSoundSchedule(timing).find((m) => m.slot === 'otherCue');
  assert.equal(cue.firstSound, undefined);
  assert.equal(S.bundledSoundFor(cue), 'cue', "Kinetic's plain cue");
  assert.equal(S.firstSoundForTone('chime'), 'first-windchimes');
  assert.equal(S.firstSoundForTone('whistle'), 'first-whistle');
  assert.equal(S.firstSoundForTone('cue'), undefined);
  const teleop = S.timerCueSchedule({ auto: false, totalS: 120, endgameS: 20 });
  assert.deepEqual(teleop.map((m) => m.firstSound), ['first-whistle', 'first-endmatch']);
  assert.deepEqual(S.timerCueSchedule({ auto: true, totalS: 30 }).map((m) => m.firstSound), ['first-endauto']);
  assert.equal(S.timerCueSchedule({ auto: false, totalS: 120, endgameS: 20, endgameTone: 'chime' })[0].firstSound, 'first-windchimes');
  assert.equal(S.timerCueSchedule({ auto: false, totalS: 120, endgameS: 20, endgameTone: 'cue' })[0].firstSound, undefined, "Kinetic's for a tone FIRST has no sound for");
});

test("FIRST's recordings: every one has a length, and the converted files keep FTC Live's lengths", () => {
  const want = { 'first-countdown': 6.18, 'first-charge': 1.63, 'first-endauto': 2.0, 'first-controllers': 2.3, 'first-3-2-1': 2.29, 'first-firebell': 2.12, 'first-windchimes': 4.99, 'first-whistle': 2.2, 'first-endmatch': 3.0, 'first-foghorn': 2.57 };
  for (const id of S.FIRST_SOUND_IDS) assert.ok(Math.abs(BUNDLED_SOUND_DATA[id].seconds - want[id]) < 0.02, `${id}: ${BUNDLED_SOUND_DATA[id].seconds} s`);
});

test('abort: its own slot, sound, and words', () => {
  const m = S.abortMoment(42.5);
  assert.deepEqual([m.atS, m.slot, m.tone, m.say, m.caption, m.first], [42.5, 'abort', 'abort', null, 'Match aborted', true]);
  assert.ok(S.TONE_NAMES.includes('abort'));
  assert.equal(S.toneName('abort'), 'abort');
  assert.equal(S.SOUND_SLOTS.at(-1).id, 'abort');
});

test("the Match timer's cues: endgame in TeleOp, the buzzer at 0:00, nothing already past, and the Driver Station's stop at 0:00", () => {
  const teleop = S.timerCueSchedule({ auto: false, totalS: 120, endgameS: 20, endgameLabel: 'Final 20 seconds' });
  assert.deepEqual(teleop.map((m) => [m.atS, m.slot, m.tone, m.caption]), [
    [100, 'endgame', 'whistle', 'Final 20 seconds'],
    [120, 'matchEnd', 'buzzer', 'TeleOp over'],
  ]);
  assert.deepEqual(S.timerCueSchedule({ auto: true, totalS: 30, endgameS: 20 }).map((m) => [m.atS, m.slot]), [[30, 'autoEnd']], 'no endgame in AUTO');
  assert.deepEqual(S.timerCueSchedule({ auto: false, totalS: 120, endgameS: null }).map((m) => m.slot), ['matchEnd'], 'no endgame in these rules');
  assert.deepEqual(S.timerCueSchedule({ auto: false, totalS: 0 }), []);
  assert.equal(S.timerCueSchedule({ auto: false, totalS: 120, endgameS: 20, endgameTone: 'chime' })[0].tone, 'chime', "the season's endgame tone");

  assert.deepEqual(S.timerCuesDue(teleop, null, 101), [], 'a card opened in the endgame plays nothing already past');
  assert.deepEqual(S.timerCuesDue(teleop, 99.9, 100.05).map((m) => m.slot), ['endgame']);
  assert.deepEqual(S.timerCuesDue(teleop, 100.05, 100.15), [], 'once');
  assert.deepEqual(S.timerCuesDue(teleop, 90, 103), [], 'a tab that slept skips a stale cue');
  assert.deepEqual(S.timerCuesDue(teleop, 119.5, 119.6, true).map((m) => m.slot), ['matchEnd'], 'stopped at 0:00 still buzzes');
  assert.deepEqual(S.timerCuesDue(teleop, 60, 60.1, true), [], 'an early STOP does not buzz');
});

test('the status line: nothing while off, a hint before the first click, and the fallback in words', () => {
  const st = (o) => S.soundStatusText({ on: true, audio: 'ready', recorded: 'ready', voice: true, ...o });
  assert.equal(st({ on: false }), null);
  assert.equal(st({ audio: 'unsupported' }), 'This browser cannot play sound. Every cue is still written on screen.');
  assert.equal(st({ audio: 'none' }), 'Sound starts with your first click on this page.');
  assert.equal(st({}), 'Sound ready.');
  assert.equal(st({ recorded: 'loading' }), 'Getting the sounds ready…');
  assert.equal(st({ recorded: 'failed' }), "Sound ready, with simple tones and this computer's voice.");
  assert.equal(st({ recorded: 'failed', voice: false }), 'Sound ready, with simple tones. No voice is installed, so spoken lines play as beeps.');
});
