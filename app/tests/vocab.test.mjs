// The program vocabulary helper (FRC plan P24; app/src/lib/vocab.ts): on FTC every key reads exactly the word Kinetic
// shows today, so text routed through vocab(key) renders identically; the pair setter switches the words.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VOCAB_KEYS, hasVocabulary, setVocabularyPair, vocab, vocabulary } from '../src/lib/vocab.ts';

const FTC = { program: 'FTC', opMode: 'OpMode', opModes: 'OpModes', controller: 'Control Hub', controllers: 'Control Hubs', driverDevice: 'Driver Hub' };

test('the FTC words are exactly the ones Kinetic shows today', () => {
  assert.deepEqual({ ...vocabulary('ftc', 'ftc-rc') }, FTC);
  assert.deepEqual([...VOCAB_KEYS].sort(), Object.keys(FTC).sort());
  assert.ok(Object.isFrozen(vocabulary('ftc', 'ftc-rc')));
});

test('vocab() reads the FTC words by default, so routed text renders identically', () => {
  setVocabularyPair('ftc', 'ftc-rc');
  for (const k of VOCAB_KEYS) assert.equal(vocab(k), FTC[k], k);
  const routed = `Connect to the ${vocab('controller')} Wi-Fi, then pick an ${vocab('opMode')} on the ${vocab('driverDevice')}.`;
  assert.equal(routed, 'Connect to the Control Hub Wi-Fi, then pick an OpMode on the Driver Hub.');
  assert.equal(`Choose your ${vocab('program')} project folder.`, 'Choose your FTC project folder.');
});

test('a pair without its own table yet reads the FTC words, and says so', () => {
  assert.equal(hasVocabulary('ftc', 'ftc-rc'), true);
  for (const [p, q] of [['frc', 'roborio'], ['frc', 'systemcore'], ['ftc', 'systemcore']]) {
    assert.equal(hasVocabulary(p, q), false, `${p}/${q} gets its table in FRC plan S13 or S146`);
    assert.deepEqual(vocabulary(p, q), vocabulary('ftc', 'ftc-rc'));
  }
  setVocabularyPair('frc', 'systemcore');
  assert.equal(vocab('program'), 'FTC');
  setVocabularyPair('ftc', 'ftc-rc');
});
