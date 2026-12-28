// Auto Builder recovery drafts and unsaved work: what the draft keeper does with the stored draft, and when a project
// counts as unsaved (src/autobuilder/ioCore.ts).
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftKeeperAction, projectUnsaved } from '../../src/autobuilder/ioCore.ts';
import { HISTORY_LIMIT, emptyHistory, record, undo } from '../../src/autobuilder/history.ts';
import { defaultProject } from '../../src/autobuilder/model.ts';
import { serializeProject } from '../../src/autobuilder/modelSerialize.ts';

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
  // Simulates the keeper's flag through one session, the way files/drafts.ts drives it.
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

test('projectUnsaved: a never-saved project counts only while it differs from how it started', () => {
  // an edit put back as it started (the Mechanisms page's set up and Remove setup), and real work past a full, partly
  // undone history
  const base = defaultProject();
  const baseJson = serializeProject(base);
  const edited = { ...base, robot: { ...base.robot, massLb: 31 } };
  const entry = (history) => ({ dirty: true, savedJson: null, baseJson, history });
  assert.equal(projectUnsaved(entry(emptyHistory()), base), false, 'nobody touched it');
  let h = record(emptyHistory(), base);
  assert.equal(projectUnsaved(entry(h), edited), true, 'edited');
  h = record(h, edited);
  assert.equal(projectUnsaved(entry(h), base), false, 'put back as it started');
  // 201 edits drop the start from the history; undoing twice lands on a state equal to the oldest kept step
  h = record(emptyHistory(), base);
  let cur = edited;
  for (let i = 0; i < 200; i++) {
    const next = i % 2 ? edited : { ...edited, robot: { ...edited.robot, wheelbaseIn: 12 } };
    h = record(h, cur);
    cur = next;
  }
  assert.equal(h.past.length, HISTORY_LIMIT);
  for (let i = 0; i < 2; i++) [cur, h] = undo(h, cur);
  assert.equal(serializeProject(cur), serializeProject(h.past[0]), 'the case the old past[0] rule read as saved');
  assert.equal(projectUnsaved(entry(h), cur), true, 'the first edit is still unsaved');
  assert.equal(projectUnsaved({ ...entry(h), dirty: false }, cur), false);
  assert.equal(projectUnsaved({ ...entry(emptyHistory()), savedJson: baseJson }, base), true, 'saved before and dirty');
});
