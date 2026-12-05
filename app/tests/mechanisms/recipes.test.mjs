// Tune recipes (MECHANISM-TOOLS-SPEC §4.3): cards, gain labels and units, feedforward forms, and the HOLD PROBE
// presentation.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MECHANISM_TYPES, defaultGains, newMechanism } from '../../src/mechanisms/types.ts';
import {
  STARTING_POINT_NOTE, applyHoldProbe, feedforwardForm, gainLabel, gainUnits, powerAt12V, presentHoldProbe,
  profileSuggestionText, recipeFor,
} from '../../src/mechanisms/recipes.ts';
import { validArm, validLift } from './helpers.mjs';

const PRESETS = ['mechanismResponse', 'errorAndOutput', 'flywheelResponse', 'velocityAndCurrent', 'characterization'];

test('every type has a recipe with short cards and unique ids', () => {
  for (const t of MECHANISM_TYPES) {
    const r = recipeFor(t);
    assert.equal(r.type, t);
    assert.ok(r.summary.length > 0);
    assert.ok(r.cards.length > 0, t);
    assert.equal(new Set(r.cards.map((c) => c.id)).size, r.cards.length, t);
    for (const c of r.cards) {
      const sentences = c.text.split(/(?<=[.!?])\s+/).filter(Boolean);
      assert.ok(sentences.length >= 1 && sentences.length <= 2, `${t}/${c.id}: ${c.text}`);
      assert.ok(c.preset === null || PRESETS.includes(c.preset), `${t}/${c.id} preset ${c.preset}`);
    }
  }
});

test('lift and arm cards follow feedforward, then P, then D, then I only if needed', () => {
  for (const t of ['lift', 'arm']) {
    const ids = recipeFor(t).cards.map((c) => c.id);
    const at = (id) => ids.indexOf(id);
    assert.ok(at('holdProbe') < at('kP') && at('kP') < at('kD') && at('kD') < at('kI'), ids.join(','));
    const kI = recipeFor(t).cards.find((c) => c.id === 'kI');
    assert.equal(kI.optional, true);
    assert.deepEqual(recipeFor(t).cards[0].gains, ['kG', 'kS']);
    assert.equal(recipeFor(t).cards[0].test, 'holdProbe');
  }
  assert.match(recipeFor('arm').summary, /Mark horizontal/);
  const turret = recipeFor('turret').cards.map((c) => c.id);
  assert.deepEqual(turret.slice(0, 3), ['kS', 'kP', 'kD']);
  const fly = recipeFor('flywheel').cards;
  assert.deepEqual(fly[0].gains, ['kS', 'kV']);
  assert.equal(fly[0].preset, 'characterization');
  assert.equal(fly[1].id, 'kP');
  assert.deepEqual(recipeFor('roller').cards.map((c) => c.test), ['checks']);
  assert.deepEqual(recipeFor('servo').cards.map((c) => c.id), ['range', 'positions']);
});

test('the starting-point note is exact', () => {
  assert.equal(STARTING_POINT_NOTE, 'Starting point: retune with the game piece loaded.');
});

test('gain labels use kCos for arms, and units follow §3.1', () => {
  assert.equal(gainLabel('kG', 'arm'), 'kG (kCos)');
  assert.equal(gainLabel('kG', 'lift'), 'kG');
  assert.equal(gainLabel('kP', 'arm'), 'kP');
  assert.equal(gainUnits('kS', 'in'), 'V');
  assert.equal(gainUnits('kG', 'deg'), 'V');
  assert.equal(gainUnits('kV', 'in'), 'V/(in/s)');
  assert.equal(gainUnits('kA', 'in'), 'V/(in/s²)');
  assert.equal(gainUnits('kP', 'deg'), 'V/deg');
  assert.equal(gainUnits('kI', 'in'), 'V/(in·s)');
  assert.equal(gainUnits('kD', 'rev'), 'V/(rev/s)');
  // a flywheel or roller controls speed: kP acts on a speed error (as the generated code labels it)
  assert.equal(gainUnits('kP', 'ticks', 'flywheel'), 'V/(ticks/s)');
  assert.equal(gainUnits('kD', 'ticks', 'roller'), 'V/(ticks/s²)');
  assert.equal(gainUnits('kI', 'rev', 'flywheel'), 'V/rev');
  assert.equal(gainUnits('kV', 'ticks', 'flywheel'), 'V/(ticks/s)');
  assert.equal(gainUnits('kP', 'in', 'lift'), 'V/in');
  assert.equal(powerAt12V(6), 0.5);
});

test('the feedforward form is named for each gravity model', () => {
  assert.equal(feedforwardForm('STATIC').label, 'Elevator feedforward');
  assert.match(feedforwardForm('STATIC').formula, /^kG \+ kS/);
  assert.equal(feedforwardForm('COSINE').label, 'Arm feedforward');
  assert.match(feedforwardForm('COSINE').formula, /kG·cos θ/);
  assert.match(feedforwardForm('COSINE').note, /kCos/);
  assert.equal(feedforwardForm('NONE').label, 'Simple feedforward');
  for (const g of ['NONE', 'STATIC', 'COSINE']) assert.match(feedforwardForm(g).note, /kF multiplies the setpoint/);
});

test('hold probe: values, a clean verdict, and the note', () => {
  const r = { kG: 0.62, kS: 0.14, upVolts: 0.76, downVolts: 0.48, neverFalls: false, springOrTubing: false };
  const p = presentHoldProbe(r, 'lift');
  assert.deepEqual(p.values.map((v) => [v.gain, v.volts]), [['kG', 0.62], ['kS', 0.14]]);
  assert.ok(Math.abs(p.values[0].powerAt12V - 0.62 / 12) < 1e-12);
  assert.deepEqual(p.verdicts, [{ level: 'ok', text: 'Hold probe found kG = 0.62 V and kS = 0.14 V.' }]);
  assert.equal(p.note, STARTING_POINT_NOTE);
  assert.equal(presentHoldProbe(r, 'arm').values[0].label, 'kG (kCos)');
});

test('hold probe flags: never falls, and a spring or tubing', () => {
  const never = presentHoldProbe({ kG: 0.9, kS: 0.9, upVolts: 1.8, downVolts: null, neverFalls: true, springOrTubing: false }, 'lift');
  assert.equal(never.verdicts.length, 1);
  assert.equal(never.verdicts[0].level, 'warning');
  assert.match(never.verdicts[0].text, /never drifted down/);
  assert.match(never.verdicts[0].fix, /moves freely by hand/);

  const spring = presentHoldProbe({
    kG: 0.5, kS: 0.1, upVolts: 0.6, downVolts: 0.4, neverFalls: false, springOrTubing: true,
    checks: [{ atFraction: 0.25, kG: 0.8 }, { atFraction: 0.75, kG: 0.3 }],
  }, 'arm');
  assert.equal(spring.verdicts.length, 1);
  assert.match(spring.verdicts[0].text, /\(0\.8 V at 25% of travel, 0\.3 V at 75%\)/);
  assert.match(spring.verdicts[0].text, /pulling on the arm/);

  const both = presentHoldProbe({ kG: 1, kS: 1, upVolts: 2, downVolts: null, neverFalls: true, springOrTubing: true }, 'lift');
  assert.equal(both.verdicts.length, 2);
  assert.doesNotMatch(both.verdicts[1].text, /\(/);
});

test('applying a hold probe copies kG and kS and marks the source', () => {
  const g = { ...defaultGains('lift'), kP: 0.5 };
  const out = applyHoldProbe(g, { kG: 0.62, kS: 0.14, upVolts: 0.76, downVolts: 0.48, neverFalls: false, springOrTubing: false });
  assert.deepEqual(out, { ...g, kG: 0.62, kS: 0.14, source: 'holdProbe' });
  assert.equal(g.source, 'default');
});

test('profile suggestion text', () => {
  assert.match(profileSuggestionText(newMechanism('lift')), /Measure kS, kV, and kG first/);
  assert.match(profileSuggestionText(validLift()), /^Suggested max velocity 14\.9 in\/s\. kA is 0/);
  assert.match(profileSuggestionText(validArm()), /max acceleration [0-9.]+ deg\/s²\.$/);
});

test('recipe text names no team, season, or robot', () => {
  const all = MECHANISM_TYPES.flatMap((t) => [recipeFor(t).summary, ...recipeFor(t).cards.map((c) => c.title + ' ' + c.text)]).join('\n');
  assert.doesNotMatch(all, /\b\d{4,5}\b/); // team numbers
  assert.doesNotMatch(all, /BioBuzz|DECODE|INTO THE DEEP/i);
});
