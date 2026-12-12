// Unit tests for the run cues (app/src/tuning/runCues.ts; SOLO-TESTING-SPEC §2.9): every event has its own rhythm (not
// only its own pitch), the table matches the spec (660 Hz ticks, a higher last tick, two rising notes for go, three low
// 330 Hz pulses for a fault, one falling note for stopped), the spoken phrases pass the copy rules, nothing touches audio
// at import, and practice/tones.ts is not used.  Pure; no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CUE_NAMES, CUE_PHRASES, COUNT_WORDS, cueNotes, cuePhrase, cueRhythm, playCue, prepareCues } from '../../src/tuning/runCues.ts';
import { checkText } from '../../scripts/copy-lint/rules.mjs';
import { read } from '../fix19/bundle.mjs';

test('every cue has a distinct rhythm', () => {
  const rhythms = CUE_NAMES.map(cueRhythm);
  assert.equal(new Set(rhythms).size, CUE_NAMES.length, rhythms.join(' | '));
});

test('the cue table follows the spec', () => {
  assert.deepEqual(cueNotes('tick').map((n) => [n.hz, n.dur]), [[660, 0.08]]);
  assert.ok(cueNotes('tickLast')[0].hz > 660, 'the last second is higher');
  const go = cueNotes('go');
  assert.equal(go.length, 2);
  assert.ok(go[1].hz > go[0].hz, 'go rises');
  const fault = cueNotes('fault');
  assert.equal(fault.length, 3);
  assert.ok(fault.every((n) => n.hz === 330));
  const stopped = cueNotes('stopped');
  assert.equal(stopped.length, 1);
  assert.ok(stopped[0].toHz < stopped[0].hz, 'stopped falls');
  assert.equal(cueNotes('done').length, 2);
  assert.equal(cueNotes('piece').length, 1);
  assert.equal(cueNotes('push').length, 1);
});

test('the spoken phrases pass the copy rules', () => {
  const phrases = [...Object.values(CUE_PHRASES), ...COUNT_WORDS].filter(Boolean);
  for (const p of phrases) assert.deepEqual(checkText(p, { kind: 'sentence' }).map((f) => `${f.rule}: ${p}`), [], p);
  assert.equal(cuePhrase('tick', 3), 'Three');
  assert.equal(cuePhrase('fault'), 'Fault. Walk to the laptop.');
});

test('no audio at import; playing before prepareCues does nothing; tones.ts is untouched', () => {
  assert.equal(playCue('tick', { sounds: true, volume: 0.6, voice: false }), false, 'no AudioContext yet');
  assert.equal(prepareCues({ sounds: false, voice: false, volume: 0.6 }), false, 'off: no context is made');
  const src = read('src/tuning/runCues.ts');
  assert.doesNotMatch(src, /from '[^']*practice\/tones/, 'practice/tones.ts is not imported');
  assert.doesNotMatch(src, /^const ctx = new|^new AudioContext/m);
});
