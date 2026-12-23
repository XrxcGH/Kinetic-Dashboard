// The files an update of the robot library leaves in a project (electron/lib/libLeftovers.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { leftoversText, libLeftovers } from '../electron/lib/libLeftovers.ts';

function tree(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-left-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), '');
  }
  return dir;
}

test('names code files the new version does not have, in any folder, and nothing else', async (t) => {
  const lib = tree(t, ['Kinetic.java', 'core/HttpUtil.java']);
  const project = tree(t, ['Kinetic.java', 'core/HttpUtil.java', 'core/OldServer.java', 'TeamThing.kt', 'notes.txt']);
  assert.deepEqual(await libLeftovers(lib, project), ['TeamThing.kt', 'core/OldServer.java']);
  assert.deepEqual(await libLeftovers(lib, lib), []);
  assert.deepEqual(await libLeftovers(lib, path.join(project, 'missing')), []);
});

test('the text names up to ten files', () => {
  assert.match(leftoversText(['A.java']), /^1 file in com\/kinetic is not part of this version: A\.java\. /);
  assert.match(leftoversText(['A', 'B', 'C', 'D', 'E', 'F', 'G']), /^7 files .* are not .*: A, B, C, D, E, F, G\. /);
  assert.match(leftoversText(Array.from({ length: 13 }, (_, i) => `F${i}`)), /F9, and 3 more\. /);
});
