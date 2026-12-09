// The Vision page's layout rule (amendment W14-b; visionPageLayout in src/pages/vision/fusionTopics.ts): with no card
// for this robot the page shows its state panel, and the Tools card stays below it while any tool exists (the tools
// work offline).  The pure decision only; the page itself is checked by the UI audit.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visionPageLayout } from '../../src/pages/vision/fusionTopics.ts';

test('disconnected with tools: the not-connected panel, and the Tools card below it', () => {
  assert.deepEqual(visionPageLayout(false, 0, 2), { state: 'notConnected', grid: true, tools: true });
});

test('disconnected with no tools: only the not-connected panel', () => {
  assert.deepEqual(visionPageLayout(false, 0, 0), { state: 'notConnected', grid: false, tools: false });
});

test('connected with no camera or vision: the empty state stays, with the tools below it', () => {
  assert.deepEqual(visionPageLayout(true, 0, 0), { state: 'empty', grid: false, tools: false });
  assert.deepEqual(visionPageLayout(true, 0, 2), { state: 'empty', grid: true, tools: true });
});

test('a robot with cards: the grid, no state panel, the Tools card after the cards', () => {
  assert.deepEqual(visionPageLayout(true, 4, 2), { state: null, grid: true, tools: true });
  assert.deepEqual(visionPageLayout(true, 4, 0), { state: null, grid: true, tools: false });
});

test('competition mode while disconnected keeps its card (the Limelight card) and no state panel, as before', () => {
  assert.deepEqual(visionPageLayout(false, 1, 2), { state: null, grid: true, tools: true });
});
