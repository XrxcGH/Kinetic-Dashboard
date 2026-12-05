// Unit tests for src/shell/update/promptOffer.ts: on a Mac that installs updates from the DMG, a background check
// (available -> checking -> available) must not drop the "Kinetic X is available" offer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptOffer } from '../src/shell/update/promptOffer.ts';

const offer = { kind: 'available', version: '1.7.0', notes: 'Notes', date: null };

test('an available state is the offer only on a manual-install Mac', () => {
  assert.equal(promptOffer(offer, true, null), offer);
  assert.equal(promptOffer(offer, false, null), null);
  assert.equal(promptOffer(undefined, true, offer), null);
});

test('a check keeps the last offer, so the dialog stays open and mounted', () => {
  let last = promptOffer(offer, true, null);
  last = promptOffer({ kind: 'checking' }, true, last);
  assert.equal(last, offer, 'kept while checking');
  const again = { ...offer };
  assert.equal(promptOffer(again, true, last), again, 'the new available state replaces it');
  assert.equal(promptOffer({ kind: 'checking' }, true, null), null, 'nothing to keep before the first offer');
});

test('any state other than checking ends the offer', () => {
  for (const s of [
    { kind: 'idle' },
    { kind: 'notAvailable', version: '1.6.0' },
    { kind: 'error', message: 'offline' },
    { kind: 'downloaded', version: '1.7.0', notes: '', date: null },
  ]) {
    assert.equal(promptOffer(s, true, offer), null, s.kind);
  }
});
