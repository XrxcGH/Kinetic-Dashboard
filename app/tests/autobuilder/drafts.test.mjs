// Auto Builder recovery drafts: what the draft keeper does with the stored draft (src/autobuilder/ioCore.ts).
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftKeeperAction } from '../../src/autobuilder/ioCore.ts';

test('draft keeper: unsaved work is written, replacing any offered draft', () => {
  assert.equal(draftKeeperAction(true, false), 'write');
  assert.equal(draftKeeperAction(true, true), 'write');
});

test('draft keeper: an offered draft that was not restored survives while nothing is unsaved', () => {
  // The location reopens with nothing unsaved and the Restore offer is up: the debounced write and the window
  // closing (or the offer being dismissed) must keep the draft so it is offered again next time.
  assert.equal(draftKeeperAction(false, true), 'keep');
});

test('draft keeper: with no offered draft and nothing unsaved, the draft is removed', () => {
  assert.equal(draftKeeperAction(false, false), 'remove');
});

test('draft keeper: a session that offers, ignores, and closes keeps the draft; new work then undo removes it', () => {
  // Simulates the keeper's flag through one session, the way io.ts drives it.
  let stored = true;
  let pending = false;
  const tick = (unsaved) => {
    const a = draftKeeperAction(unsaved, pending);
    if (a === 'write') {
      pending = false;
      stored = true;
    } else if (a === 'remove') stored = false;
  };
  pending = true; // offerDrafts showed Restore
  tick(false); // debounced write after the location loaded
  tick(false); // window closes (pagehide)
  assert.equal(stored, true);
  tick(true); // the user edits instead of restoring: the new work replaces the draft
  assert.equal(pending, false);
  tick(false); // the user undoes back to the saved state: nothing to recover
  assert.equal(stored, false);
});
