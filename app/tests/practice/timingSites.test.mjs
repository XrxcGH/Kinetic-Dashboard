// One timing source (7b S3, PRACTICE-MATCH-SPEC 4.5): the match timing call sites read the season timing
// (lib/season.ts) and keep no hard-coded AUTO, TELEOP, or endgame numbers or "30 s" strings.  This is the plan's grep
// acceptance as a test, so a new hard-coded copy fails here.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = new URL('../../src/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, SRC), 'utf8');

/** The call sites of §4.5 plus the ones item 7b plan C1 found. */
const SITES = [
  'widgets/basic/robot.tsx',
  'pages/DriverPage.tsx',
  'components/OpModeRunner.tsx',
  'pages/AutosPage.tsx',
  'autobuilder/model.ts',
  'autobuilder/Timeline.tsx',
  'autobuilder/panels/IssuesPanel.tsx',
  'autobuilder/panels/PathPanel.tsx',
  'autobuilder/panels/Inspector.tsx',
];

const FORBIDDEN = [
  /\bAUTO_MS\b/,
  /\bAUTO_S\b/,
  /\bAUTO_PERIOD_S\b/,
  /autoSec \?\? 30/,
  /teleopSec \?\? 120/,
  /endgameSec \?\? 20/,
  /total > 30\b/,
  /countdownSec=\{30\}/,
  /\b30 s\b/,
  /\b30 seconds\b/,
];

test('no timing call site hard-codes the AUTO, TELEOP, or endgame time', () => {
  for (const rel of SITES) {
    const text = read(rel);
    for (const re of FORBIDDEN) assert.doesNotMatch(text, re, `${rel} still has ${re}`);
  }
});

test('the call sites read the one timing source', () => {
  for (const rel of SITES.filter((r) => !['components/OpModeRunner.tsx', 'autobuilder/model.ts'].includes(r))) {
    assert.match(read(rel), /useSeasonTiming\(\)/, `${rel} reads useSeasonTiming()`);
  }
  // OpModeRunner (components layer) takes the AUTO period from its caller, AutosPage.
  assert.match(read('pages/AutosPage.tsx'), /countdownSec=\{autoS > 0 \? autoS : undefined\}/);
  assert.match(read('components/OpModeRunner.tsx'), /\$\{countdownSec\} s/);
});
