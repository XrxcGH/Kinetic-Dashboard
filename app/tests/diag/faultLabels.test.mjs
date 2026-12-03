// One name per robot health fault (S2W8): robot/hubs.ts FAULT_LABEL is the only map of fault names, and the Hubs card,
// the status bar's fault chip, and the recording's diag marks all read it (no local copies).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAULT_LABEL } from '../../src/robot/hubs.ts';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

test('FAULT_LABEL names every fault kind once, in plain words', () => {
  assert.deepEqual(FAULT_LABEL, {
    brownout: 'Possible brownout',
    overCurrent: 'Over-current',
    hubUnresponsive: 'Hub not responding',
    testFault: 'Test stopped',
  });
  assert.ok(Object.isFrozen(FAULT_LABEL));
});

test('the Hubs card, the status bar, and the recording marks use the shared map and keep no copy', () => {
  const users = ['pages/hardware/HealthSection.tsx', 'shell/StatusBar.tsx', 'robot/diagWatch.ts'];
  for (const rel of users) {
    const src = read(rel);
    assert.match(src, /import \{[^}]*\bFAULT_LABEL\b[^}]*\} from '[./]+\/?(robot\/)?hubs'/, `${rel} imports FAULT_LABEL from robot/hubs`);
    assert.match(src, /FAULT_LABEL\[f\.kind\]/, `${rel} names faults with FAULT_LABEL`);
    for (const words of Object.values(FAULT_LABEL)) assert.ok(!src.includes(`'${words}'`), `${rel} has no copy of '${words}'`);
    assert.ok(!/Record<DiagFault(Kind|\['kind'\]), string>/.test(src), `${rel} has no local fault-name map`);
  }
  // the status bar still imports the watcher only for its side effect (healthWiring.test.mjs)
  const bar = read('shell/StatusBar.tsx');
  assert.equal((bar.match(/import '\.\.\/robot\/diagWatch';/g) ?? []).length, 1);
});
