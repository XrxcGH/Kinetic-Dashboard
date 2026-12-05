// The Commit tab (src/pages/code/CommitTab.tsx) keeps the student's checkboxes when the changed-files list reloads
// (Save all before a commit that is then canceled reloads it), so a file they unchecked is never committed by surprise.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { keepCommitSelection } = await import('../src/pages/code/logic.ts');

test('keepCommitSelection: first load checks every file', () => {
  assert.deepEqual([...keepCommitSelection([], ['a', 'b'], new Set())], ['a', 'b']);
});

test('keepCommitSelection: a reload keeps unchecked files unchecked and checks only new ones', () => {
  const files = ['A.java', 'B.java', 'local.properties', 'Half.java', 'C.java'];
  const picked = new Set(['A.java', 'B.java', 'C.java']);
  // The same list again (a new array from IPC), plus a file just saved by Save all.
  const next = keepCommitSelection(files, [...files, 'Saved.java'], picked);
  assert.deepEqual([...next].sort(), ['A.java', 'B.java', 'C.java', 'Saved.java']);
  // After a commit of A and B, the rest keep their state.
  assert.deepEqual([...keepCommitSelection([...files, 'Saved.java'], ['local.properties', 'Half.java', 'C.java', 'Saved.java'], next)].sort(), ['C.java', 'Saved.java']);
});
