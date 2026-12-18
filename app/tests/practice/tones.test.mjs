// Practice sounds tests (practice-real plan, decision 2; replaces the 7b S5 tones tests): sounds on by default (the old
// off-by-default `practice.tones` gives only its volume), the note tables of Kinetic's own look-alike sounds, a spoken
// line through a local voice or its tone when none is installed, the team's own file playing once per run of its slot,
// and that the AudioContext is made only by prepareSounds() (a click) and only while sounds are on. A fake
// AudioContext and speech synthesis stand in; src/practice/tones.ts and src/lib/appSettings.ts load as they are through
// ./seasonHooks.mjs.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './seasonHooks.mjs';

let made = 0;
let oscillators = 0;
let buffersPlayed = 0;
class FakeParam {
  setValueAtTime() {}
  linearRampToValueAtTime() {}
}
class FakeNode {
  constructor() {
    this.gain = new FakeParam();
    this.frequency = new FakeParam();
  }
  connect(n) {
    return n;
  }
  start() {}
  stop() {}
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
    n.start = () => {
      buffersPlayed++;
    };
    return n;
  }
  decodeAudioData(buf) {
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
});
