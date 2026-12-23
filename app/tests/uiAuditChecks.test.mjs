// The UI audit's in-page checks are joined from scripts/ui-audit/checks/ (index.mjs): the joined source parses, holds
// every part, and a part that is missing, or that frame.js does not name, is an error instead of a check that silently
// never runs.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { CHECKS, joinChecks } from '../scripts/ui-audit/checks/index.mjs';

test('the joined checks parse and hold no unfilled part line', () => {
  assert.doesNotThrow(() => new vm.Script(CHECKS));
  assert.doesNotMatch(CHECKS, /^\s*\/\/ @part /m);
  assert.match(CHECKS, /window\.__uiAudit = \{ run, outline, clearOutline \};/);
});

test('a missing, repeated, or unnamed part is an error', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-checks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  write('frame.js', '{\n  // @part a.js\n}\n');
  assert.throws(() => joinChecks(dir), /a\.js is missing/);
  write('a.js', "'$& stays';\n");
  assert.equal(joinChecks(dir), "{\n'$& stays';\n\n}\n");
  write('b.js', '1;\n');
  assert.throws(() => joinChecks(dir), /no "@part" line for b\.js/);
  write('frame.js', '// @part a.js\n// @part b.js\n// @part a.js\n');
  assert.throws(() => joinChecks(dir), /names a\.js twice/);
});
