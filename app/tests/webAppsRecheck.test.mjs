// Robot Web Apps' recheck (lane 1913-tools, L12 and L72): the 20 s recheck keeps each card's last answer, so the cards
// do not reset to Checking; a manual Check again, a new address, or a card with no answer yet shows Checking
// (src/pages/integrations/reachCheck.ts), and the Check again button shows a check in progress.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reachAtStart } from '../src/pages/integrations/reachCheck.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('the recheck keeps answers; a fresh check or an unanswered card shows Checking', () => {
  const prev = { rc: 'up', ll: 'down', dash: 'off' };
  assert.deepEqual(reachAtStart(prev, ['rc', 'll', 'dash', 'panels'], false), { rc: 'up', ll: 'down', dash: 'checking', panels: 'checking' });
  assert.deepEqual(reachAtStart(prev, ['rc', 'll'], true), { rc: 'checking', ll: 'checking' });
  assert.deepEqual(reachAtStart({}, ['rc'], false), { rc: 'checking' }, 'the first check');
  assert.deepEqual(reachAtStart({ rc: 'checking' }, ['rc'], false), { rc: 'checking' });
});

test('the page: fresh on mount and on Check again, kept answers every 20 s, and a busy button while any check runs', () => {
  const page = read('../src/pages/IntegrationsPage.tsx');
  assert.match(page, /setReach\(\(r\) => reachAtStart\(r, APPS\.map\(\(a\) => a\.id\), fresh\)\)/);
  assert.match(page, /void check\(true\);\s*const t = window\.setInterval\(\(\) => document\.visibilityState === 'visible' && void check\(false\), 20_000\)/);
  assert.match(page, /onClick=\{\(\) => void check\(true\)\}/);
  assert.match(page, /const checking = running \|\| Object\.values\(reach\)\.some/);
  assert.doesNotMatch(page, /APPS\.map\(\(a\) => \[a\.id, 'checking'/, 'no reset of every card on the recheck');
});
