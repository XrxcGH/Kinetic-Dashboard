// Practice sounds tests (practice-real plan, decision 2; FIVE-FEATURES decisions 5; replaces the 7b S5 tones tests):
// sounds on by default (the old off-by-default `practice.tones` gives only its volume), the note tables of Kinetic's
// own look-alike sounds, a spoken line through a local voice or its tone when none is installed, the team's own file
// playing once per run of its slot, that the AudioContext is made only by prepareSounds() (a click) and only while
// sounds are on, the recordings played first once they decode (FIRST's at their moments, Kinetic's own for the rest;
// the tones and the voice stay the fallback), one FIRST countdown with no spoken numbers over it, a FIRST sound
// stopping the one before it, Kinetic's charge waiting for its "Go", the limiter, Stop, Test sounds, and the status. A fake AudioContext and speech synthesis
// stand in; src/practice/tones.ts and src/lib/appSettings.ts load as they are through ./seasonHooks.mjs.
// Run: npm test
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './seasonHooks.mjs';

let made = 0;
let oscillators = 0;
let buffersPlayed = 0;
let stopped = 0;
let limiters = 0;
/** Bundled recordings (MP3 bytes start with 0xFF) decode only while this is true. */
let recordingsDecode = false;
const ramps = [];
const starts = [];
class FakeParam {
  setValueAtTime() {}
  linearRampToValueAtTime(v) {
    ramps.push(v);
  }
}
class FakeNode {
  constructor() {
    this.gain = new FakeParam();
    this.frequency = new FakeParam();
    this.to = null;
  }
  connect(n) {
    this.to = n;
    return n;
  }
  start() {}
  stop() {
    stopped++;
  }
}
class FakeAudioContext {
  constructor() {
    made++;
    this.state = 'suspended';
    this.currentTime = 0;
    this.destination = {};
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  createOscillator() {
    oscillators++;
    return new FakeNode();
  }
  createGain() {
    return new FakeNode();
  }
  createBufferSource() {
    const n = new FakeNode();
    n.start = (when, offset) => {
      buffersPlayed++;
      starts.push({ buffer: n.buffer, when, offset, node: n });
    };
    return n;
  }
  createDynamicsCompressor() {
    limiters++;
    const n = new FakeNode();
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = { value: 0 };
    this.limiter = n;
    return n;
  }
  decodeAudioData(buf) {
    const bytes = new Uint8Array(buf);
    if (bytes[0] === 0xff) return recordingsDecode ? Promise.resolve({ duration: 1, recorded: true, b64: Buffer.from(bytes).toString('base64') }) : Promise.reject(new Error('no MP3 here'));
    return buf.byteLength > 0 ? Promise.resolve({ duration: 1 }) : Promise.reject(new Error('not audio'));
  }
}
globalThis.window.AudioContext = FakeAudioContext;

const spoken = [];
let voices = [];
globalThis.speechSynthesis = {
  getVoices: () => voices,
  speak: (u) => spoken.push(u.text),
  cancel: () => spoken.push('<cancel>'),
};
globalThis.SpeechSynthesisUtterance = class {
  constructor(text) {
    this.text = text;
  }
};

const T = await import('../../src/practice/tones.ts');

const S = await import('../../src/practice/soundCues.ts');
const A = await import('../../src/lib/appSettings.ts');
const { BUNDLED_SOUND_DATA } = await import('../../src/practice/bundledSoundData.ts');

/** The recording a fake decoded buffer came from (by its bytes). */
const RECORDING_BY_BYTES = new Map(Object.entries(BUNDLED_SOUND_DATA).map(([id, d]) => [d.mp3, id]));
const idOf = (start) => (start.buffer?.recorded ? RECORDING_BY_BYTES.get(start.buffer.b64) : start.buffer ? 'own file' : 'tone');

const moment = (slot, tone, say = null, first = true) => ({ atS: 0, slot, tone, say, caption: '', first });

test('every tone is short, audible, and made by the app', () => {
  for (const name of T.TONE_NAMES) {
    const notes = T.toneNotes(name);
    assert.ok(notes.length > 0, name);
    for (const n of notes) {
      assert.ok(n.hz >= 100 && n.hz <= 2000, `${name} pitch`);
      assert.ok(n.at >= 0 && n.dur > 0.05, `${name} timing`);
      if (n.toHz) assert.ok(n.toHz >= 100 && n.toHz <= 2000);
      if (n.level !== undefined) assert.ok(n.level > 0 && n.level <= 1);
    }
    assert.ok(T.toneLength(name) <= 1.6, `${name} lasts at most 1.6 s`);
  }
  assert.equal(T.toneName('whistle'), 'whistle');
  assert.equal(T.toneName('airhorn'), 'cue', 'a tone name Kinetic does not make plays the plain cue');
  assert.equal(T.fallbackTone({ slot: 'pickUp' }), 'attention');
  assert.equal(T.fallbackTone({ slot: 'countdown' }), 'pip');
});

test('settings: on by default, volume clamped, the old tones setting gives only its volume', async () => {
  assert.deepEqual(T.getSoundSettings(), { on: true, volume: 0.6, custom: {} });
  await A.setAppSetting('practice.tones', { on: false, volume: 0.3 });
  assert.deepEqual(T.getSoundSettings(), { on: true, volume: 0.3, custom: {} }, 'a laptop that had tones off gets sounds on');
  await T.setSoundSettings({ volume: 4 });
  assert.deepEqual(A.peekAppSetting('practice.sounds'), { on: true, volume: 1, custom: {} }, 'the new setting is written');
  await T.setSoundSettings({ volume: 0.6 });
});

test('a local voice is picked, English first; none is -1', () => {
  assert.equal(T.pickVoice([{ lang: 'en-US', localService: false }, { lang: 'de-DE', localService: true }, { lang: 'en-GB', localService: true }]), 2);
  assert.equal(T.pickVoice([{ lang: 'fr-FR', localService: true }]), 0);
  assert.equal(T.pickVoice([{ lang: 'en-US', localService: false }]), -1, 'an online-only voice does not count');
  assert.equal(T.pickVoice([]), -1);
});

test('no audio before a click; spoken lines use the voice, or a tone without one; own files play once per run', async () => {
  assert.equal(made, 0, 'nothing at import');
  assert.equal(T.playTone('charge'), false, 'no click yet: a clock event never makes the AudioContext');
  assert.equal(made, 0);

  await T.setSoundSettings({ on: false });
  assert.equal(T.prepareSounds(), false, 'a click with sounds off opens no audio');
  assert.equal(made, 0);
  await T.setSoundSettings({ on: true });
  spoken.length = 0; // Sounds off stopped every sound, the system voice too ('<cancel>')
  assert.equal(T.prepareSounds(), true);
  assert.equal(made, 1);
  assert.equal(T.prepareSounds(), true);
  assert.equal(made, 1, 'one context for the app');

  assert.equal(T.playMoment(moment('teleopStart', 'bells')), true);
  assert.equal(oscillators, 8, 'eight bell notes');

  // No local voice: a number plays the pip (one note), the "Drivers" line the two-note tone.
  assert.equal(T.speechReady(), false);
  assert.equal(T.playMoment(moment('countdown', null, '3')), true);
  assert.equal(oscillators, 9);
  assert.equal(T.playMoment(moment('pickUp', null, S.PICK_UP_LINE)), true);
  assert.equal(oscillators, 11);
  assert.deepEqual(spoken, []);

  // A local voice: the line is spoken; a countdown number drops a line still being said.
  voices = [{ lang: 'en-US', localService: true }];
  assert.equal(T.speechReady(), true);
  assert.equal(T.playMoment(moment('pickUp', null, S.PICK_UP_LINE)), true);
  assert.equal(T.playMoment(moment('countdown', null, '2', false)), true);
  assert.deepEqual(spoken, [S.PICK_UP_LINE, '<cancel>', '2']);
  assert.equal(oscillators, 11, 'no tone when the voice speaks');

  // The fallback of the Ready countdown: FIRST's lead-in plays nothing of Kinetic's (no tone, no voice), and Kinetic
  // says "3", "2", "1", and "Go" on their beats.
  const cdFallback = S.countdownSchedule();
  assert.equal(T.playMoment(cdFallback[0]), false, "FIRST's countdown cannot play: nothing in its place");
  assert.equal(oscillators, 11);
  assert.deepEqual(spoken, [S.PICK_UP_LINE, '<cancel>', '2'], 'nothing said');
  for (const m of cdFallback.slice(1)) assert.equal(T.playMoment(m), true, `Kinetic says "${m.say}"`);
  assert.deepEqual(spoken.filter((x) => x !== '<cancel>').slice(-4), ['3', '2', '1', 'Go']);
  assert.equal(oscillators, 11);

  // The team's own file for the countdown: it plays on the first number only.
  T.setCustomSoundReader(async () => new Uint8Array([1, 2, 3]));
  await T.setSoundSettings({ custom: { countdown: { file: '/data/practice-sounds/countdown-1.wav', name: 'count.wav' } } });
  await T.reloadCustomSounds();
  assert.equal(T.customReady('countdown'), true);
  assert.equal(T.playMoment(moment('countdown', null, '3', true)), true);
  assert.equal(buffersPlayed, 1);
  assert.equal(T.playMoment(moment('countdown', null, '2', false)), false, 'the rest of the run is the file too');
  assert.equal(buffersPlayed, 1);
  // A file that cannot be decoded is left out: Kinetic's sound plays.
  T.setCustomSoundReader(async () => new Uint8Array([]));
  await T.setSoundSettings({ custom: { autoEnd: { file: '/data/practice-sounds/autoEnd-1.wav', name: 'bad.wav' } } });
  await T.reloadCustomSounds();
  assert.equal(T.customReady('autoEnd'), false);
  assert.equal(T.playMoment(moment('autoEnd', 'buzzer')), true);
  assert.equal(oscillators, 13);

  await T.setSoundSettings({ volume: 0 });
  assert.equal(T.playMoment(moment('matchEnd', 'buzzer')), false, 'volume 0 plays nothing');
  await T.setSoundSettings({ on: false, volume: 0.5 });
  assert.equal(T.playMoment(moment('matchEnd', 'buzzer')), false, 'Sounds off mutes everything');
  assert.equal(oscillators, 13);
  assert.equal(T.soundStatus().recorded, 'failed', 'recordings that do not decode leave the tones and the voice');
});

test('tones go through one limiter and peak at TONE_PEAK of the volume', async () => {
  await T.setSoundSettings({ on: true, volume: 0.8, custom: {} });
  T.prepareSounds();
  ramps.length = 0;
  assert.equal(T.playTone('charge'), true);
  assert.equal(limiters, 1, 'one limiter for the context');
  assert.equal(Math.max(...ramps), T.TONE_PEAK * 0.8);
  assert.ok(T.TONE_PEAK > 0.3, 'louder than 1.9.2 (0.3 of the volume)');
  assert.equal(T.LIMITER.thresholdDb < 0 && T.LIMITER.ratio >= 10, true, 'a hard limit just under full scale');
});

test("Kinetic's recordings play first once decoded; a countdown number cuts the line before it; the charge waits for Go", async () => {
  recordingsDecode = true;
  assert.equal(await T.loadBundledSounds(), true);
  assert.equal(T.soundStatus().recorded, 'ready');
  const osc = oscillators;
  const spokenBefore = spoken.length;
  starts.length = 0;
  assert.equal(T.playMoment(moment('teleopStart', 'bells')), true);
  assert.equal(T.playMoment(moment('pickUp', null, S.PICK_UP_LINE)), true);
  assert.equal(oscillators, osc, 'no tone');
  assert.equal(spoken.length, spokenBefore, 'no system voice');
  assert.equal(starts.length, 2);
  assert.equal(starts.every((x) => x.buffer?.recorded === true), true);

  T.stopSounds(); // the fake sources never end on their own: the Drivers line would still be "playing"
  const stops = stopped;
  T.playMoment(moment('countdown', null, '3'));
  T.playMoment(moment('countdown', null, '2', false));
  assert.equal(stopped, stops + 1, '"2" stops "3"');

  // FIRST's charge plays on "Go"; Kinetic's own charge (the fallback) waits until its spoken "Go" is over.
  T.stopSounds();
  starts.length = 0;
  const go = S.countdownSchedule().at(-1);
  const charge = S.matchSoundSchedule({ periods: [{ id: 'auto', label: 'AUTO', kind: 'auto', startS: 0, endS: 30, seconds: 30 }], cues: [], totalS: 30 })[0];
  assert.equal(T.playMoment(go), true, 'no FIRST countdown plays: Kinetic\'s "Go"');
  assert.equal(T.playMoment(charge), true);
  assert.deepEqual(starts.map(idOf), ['say-go', 'first-charge']);
  assert.equal(starts[0].when, 0, '"Go" now');
  assert.equal(starts[1].when, 0, "FIRST's charge on time");
  starts.length = 0;
  assert.equal(T.playMoment({ ...charge, firstSound: undefined }), true);
  assert.deepEqual([idOf(starts[0]), starts[0].when], ['charge', S.CHARGE_AFTER_GO_S], "Kinetic's charge after its \"Go\"");

  // The team's own file still wins over the recording.
  T.setCustomSoundReader(async () => new Uint8Array([1, 2, 3]));
  await T.setSoundSettings({ custom: { teleopStart: { file: '/data/practice-sounds/teleopStart-1.wav', name: 'bells.wav' } } });
  await T.reloadCustomSounds();
  starts.length = 0;
  T.playMoment(moment('teleopStart', 'bells'));
  assert.equal(starts[0].buffer?.recorded, undefined, "the team's file");
  await T.setSoundSettings({ custom: {} });
});

test('Stop cuts every sound; Abort has its own sound; Test sounds plays the charge, then the Drivers line', async () => {
  T.playMoment(moment('matchEnd', 'buzzer'));
  T.playMoment(moment('pickUp', null, S.PICK_UP_LINE));
  const stops = stopped;
  T.stopSounds();
  assert.ok(stopped >= stops + 2, 'every live sound is stopped');
  assert.equal(spoken.at(-1), '<cancel>', 'and the system voice');

  assert.ok(T.toneLength('abort') > 0.5, 'the abort tone fallback');
  starts.length = 0;
  assert.equal(T.playMoment(S.abortMoment(12)), true);
  assert.equal(idOf(starts[0]), 'first-foghorn');

  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    starts.length = 0;
    assert.equal(await T.testSounds(), true);
    assert.deepEqual(starts.map(idOf), ['first-charge'], "FIRST's charge first");
    mock.timers.tick(T.TEST_GAP_S * 1000);
    assert.deepEqual(starts.map(idOf), ['first-charge', 'first-controllers'], "then FIRST's Drivers line");
    T.stopSounds();
  } finally {
    mock.timers.reset();
  }
  assert.equal(await T.previewSlot('abort', S.abortMoment()), true, 'Play in Sound files');
  const st = T.soundStatus();
  assert.deepEqual([st.on, st.audio, st.recorded], [true, 'ready', 'ready']);
  assert.equal(S.soundStatusText(st), 'Sound ready.');
});

test("one FIRST countdown after Ready: nothing is said over it, and the charge plays over its end", () => {
  T.stopSounds();
  starts.length = 0;
  const cd = S.countdownSchedule();
  assert.equal(T.playMoment(cd[0]), true);
  assert.deepEqual([idOf(starts[0]), starts[0].when, starts[0].offset ?? 0], ['first-countdown', 0, 0], 'whole, from its start (its lead-in, then "three")');
  for (const m of cd.slice(1)) assert.equal(T.playMoment(m), false, `"${m.say}" is inside FIRST's countdown`);
  const stops = stopped;
  const [charge] = S.matchSoundSchedule({ periods: [{ id: 'auto', label: 'AUTO', kind: 'auto', startS: 0, endS: 30, seconds: 30 }], cues: [], totalS: 30 });
  assert.equal(T.playMoment(charge), true);
  assert.equal(stopped, stops, 'the charge does not stop the countdown (as in FTC Live)');
  assert.deepEqual(starts.map(idOf), ['first-countdown', 'first-charge'], 'one countdown sound, then the charge');
  // When FIRST's countdown is not playing (cut, or it could not start), "3" falls back to Kinetic's spoken number.
  T.stopSounds();
  starts.length = 0;
  assert.equal(T.playMoment(cd[1]), true);
  assert.deepEqual(starts.map(idOf), ['say-3']);
  // Reached 0.3 s late (the ticker's step), it starts 0.3 s into the file, so its words stay on the beats.
  T.stopSounds();
  starts.length = 0;
  assert.equal(T.playMoment(S.lateMoment(cd[0], 0.3)), true);
  assert.deepEqual([idOf(starts[0]), starts[0].when, starts[0].offset], ['first-countdown', 0, 0.3]);
  T.stopSounds();
});

test("the transition: FIRST's end of AUTO, Drivers line, 3-2-1 (no spoken numbers), and fire bell; each stops the one before", () => {
  T.stopSounds();
  starts.length = 0;
  const timing = {
    totalS: 158,
    cues: [{ id: 'gong', label: 'Bonus open', phase: 'teleop', kind: 'teleop', remainingS: 45, atS: 113, tone: 'gong', style: 'info' }],
    periods: [
      { id: 'auto', label: 'AUTO', kind: 'auto', startS: 0, endS: 30, seconds: 30 },
      { id: 'transition', label: 'Transition', kind: 'transition', startS: 30, endS: 38, seconds: 8 },
      { id: 'teleop', label: 'TELEOP', kind: 'teleop', startS: 38, endS: 158, seconds: 120 },
    ],
  };
  const sched = S.matchSoundSchedule(timing).filter((m) => m.atS >= 30 && m.atS <= 38);
  const stops = stopped;
  const played = sched.map((m) => T.playMoment(m));
  assert.deepEqual(played, [true, true, true, false, false, true], '"2" and "1" are inside the 3-2-1');
  assert.deepEqual(starts.map(idOf), ['first-endauto', 'first-controllers', 'first-3-2-1', 'first-firebell']);
  assert.equal(stopped, stops + 3, 'each FIRST sound stopped the one still playing before it');
  // A cue FIRST has no sound for plays Kinetic's own.
  starts.length = 0;
  assert.equal(T.playMoment(S.matchSoundSchedule(timing).find((m) => m.slot === 'otherCue')), true);
  assert.deepEqual(starts.map(idOf), ['cue']);
  T.stopSounds();
});

test("a late \"1\" just after FIRST's 3-2-1 ended is not said again; after a cut it falls back to Kinetic's", () => {
  T.stopSounds();
  starts.length = 0;
  const timing = {
    totalS: 158,
    cues: [],
    periods: [
      { id: 'auto', label: 'AUTO', kind: 'auto', startS: 0, endS: 30, seconds: 30 },
      { id: 'transition', label: 'Transition', kind: 'transition', startS: 30, endS: 38, seconds: 8 },
      { id: 'teleop', label: 'TELEOP', kind: 'teleop', startS: 38, endS: 158, seconds: 120 },
    ],
  };
  const [three, , one] = S.matchSoundSchedule(timing).filter((m) => m.slot === 'countdown');
  assert.equal(T.playMoment(three), true);
  starts[0].node.onended(); // FIRST's 3-2-1 played to its end (a slow timer fires "1" after it)
  assert.equal(T.playMoment(one), false, '"1" was already said by FIRST\'s 3-2-1');
  T.stopSounds();
  starts.length = 0;
  assert.equal(T.playMoment(one), true);
  assert.deepEqual(starts.map(idOf), ['say-1'], "with no FIRST 3-2-1, Kinetic's spoken number");
  T.stopSounds();
});

test("Match timer cues play once across cards, and stay silent while a practice match plays its own", async () => {
  const C = await import('../../src/practice/timerCues.ts');
  const sched = S.timerCueSchedule({ auto: false, totalS: 120, endgameS: 20 });
  assert.deepEqual(C.stepTimerCues('TeleOp:1', sched, 99.9), []);
  assert.deepEqual(C.stepTimerCues('TeleOp:1', sched, 100.05).map((m) => m.slot), ['endgame']);
  assert.deepEqual(C.stepTimerCues('TeleOp:1', sched, 100.05), [], 'a second card does not play it again');
  assert.deepEqual(C.stepTimerCues('TeleOp:2', sched, 99.9, false, true), []);
  assert.deepEqual(C.stepTimerCues('TeleOp:2', sched, 100.05, false, true), [], 'silent during a practice match');
  assert.deepEqual(C.stepTimerCues('TeleOp:2', sched, 100.2), [], 'and not late once it ends');
  T.stopSounds();
});
