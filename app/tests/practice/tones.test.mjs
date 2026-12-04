// Practice tones tests (7b S5, PRACTICE-MATCH-SPEC §4.6): off by default, the event-to-tone mapping (start, end of AUTO,
// TELEOP start, each cue with its pack tone, the end; an abort is silent), the note tables, and that the AudioContext
// is made only by prepareTones() (the Start click) and only while tones are on. A fake AudioContext stands in for Web
// Audio; src/practice/tones.ts and src/lib/appSettings.ts load as they are through ./seasonHooks.mjs.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './seasonHooks.mjs';

let made = 0;
let oscillators = 0;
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
}
globalThis.window.AudioContext = FakeAudioContext;

const T = await import('../../src/practice/tones.ts');

const cue = (tone) => ({ type: 'cue', lt: 0, cue: { id: 'c', label: 'Cue', phase: 'teleop', kind: 'teleop', remainingS: 20, atS: 0, tone } });
const phase = (kind, index) => ({ type: 'phase', lt: 0, phase: kind, index, period: { id: kind, label: kind, kind } });

test('the event-to-tone mapping', () => {
  assert.equal(T.toneForEvent({ type: 'start', lt: 0, matchId: 'm', source: 'manual', opMode: null }), 'start');
  assert.equal(T.toneForEvent(phase('auto', 0)), null, 'the start tone covers the first period');
  assert.equal(T.toneForEvent(phase('transition', 1)), 'autoEnd');
  assert.equal(T.toneForEvent(phase('teleop', 2)), 'teleopStart');
  assert.equal(T.toneForEvent(phase('teleop', 1)), 'teleopStart', 'no transition ("None"): TELEOP start');
  assert.equal(T.toneForEvent(cue('chime')), 'chime');
  assert.equal(T.toneForEvent(cue('whistle')), 'whistle');
  assert.equal(T.toneForEvent(cue('airhorn')), 'cue', 'a tone name Kinetic does not make plays the plain cue');
  assert.equal(T.toneForEvent(cue(undefined)), 'cue');
  assert.equal(T.toneForEvent({ type: 'end', lt: 0, aborted: false, matchS: 150 }), 'end');
  assert.equal(T.toneForEvent({ type: 'end', lt: 0, aborted: true, matchS: 12 }), null, 'an abort is silent');
  assert.equal(T.toneForEvent({ type: 'teleopOpMode', lt: 0, name: 'Drive', delayS: 1, label: '' }), null);
});

test('every tone is short, audible, and made by the app', () => {
  for (const name of T.TONE_NAMES) {
    const notes = T.toneNotes(name);
    assert.ok(notes.length > 0, name);
    for (const n of notes) {
      assert.ok(n.hz >= 200 && n.hz <= 2000, `${name} pitch`);
      assert.ok(n.at >= 0 && n.dur > 0.05, `${name} timing`);
      if (n.toHz) assert.ok(n.toHz >= 200 && n.toHz <= 2000);
    }
    assert.ok(T.toneLength(name) <= 1, `${name} lasts at most 1 s`);
  }
});

test('settings: off by default, volume clamped', () => {
  assert.deepEqual(T.getToneSettings(), { on: false, volume: 0.6 });
  assert.deepEqual(T.normalizeToneSettings({ on: 'yes', volume: 4 }), { on: false, volume: 1 });
  assert.deepEqual(T.normalizeToneSettings({ on: true, volume: -1 }), { on: true, volume: 0 });
  assert.deepEqual(T.normalizeToneSettings(null), { on: false, volume: 0.6 });
});

test('no audio while tones are off; the AudioContext is made by prepareTones() once they are on', async () => {
  assert.equal(made, 0, 'nothing at import');
  assert.equal(T.prepareTones(), false, 'a Start click with tones off opens no audio');
  assert.equal(T.playTone('start'), false);
  assert.equal(made, 0);

  await T.setToneSettings({ on: true });
  assert.equal(T.getToneSettings().on, true);
  assert.equal(T.playTone('start'), false, 'no click yet: a clock event never makes the AudioContext');
  assert.equal(made, 0);
  assert.equal(T.prepareTones(), true);
  assert.equal(made, 1);
  assert.equal(T.prepareTones(), true);
  assert.equal(made, 1, 'one context for the app');
  assert.equal(T.playTone('teleopStart'), true);
  assert.equal(oscillators, 3, 'three notes');
  assert.equal(T.playEventTone({ type: 'end', lt: 0, aborted: true, matchS: 1 }), false, 'silent events play nothing');

  await T.setToneSettings({ volume: 0 });
  assert.equal(T.playTone('end'), false, 'volume 0 plays nothing');
  await T.setToneSettings({ on: false, volume: 0.5 });
  assert.equal(T.playTone('end'), false);
  assert.equal(oscillators, 3);
});
