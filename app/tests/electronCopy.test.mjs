// Copy rules for text the main process and shared modules write (item 6 S10): real plurals instead of "file(s)", and
// a cut-off message ends with the ellipsis character, not three dots.
// Run: npm test   (node --test; Node runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plural } from '../shared/plural.ts';
import { classifyUpdateError } from '../electron/lib/updateLogic.ts';
import { parseRobot3d } from '../shared/robot3d.ts';

test('shared plural: "1 file", "2 files", "0 files"', () => {
  assert.equal(plural(1, 'file'), '1 file');
  assert.equal(plural(2, 'file'), '2 files');
  assert.equal(plural(0, 'comment'), '0 comments');
});

test('a long update error is cut to 200 characters and ends with "…"', () => {
  const long = 'x'.repeat(300);
  const { kind, message } = classifyUpdateError(new Error(long));
  assert.equal(kind, 'other');
  assert.equal(message.length, 200);
  assert.ok(message.endsWith('…'));
  assert.ok(!message.includes('...'));
  // Exactly 200 characters is not cut.
  assert.equal(classifyUpdateError(new Error('y'.repeat(200))).message, 'y'.repeat(200));
});

test('a long value in a robot3d.json error is cut with "…"', () => {
  const { value, errors } = parseRobot3d({ format: 'z'.repeat(60) });
  assert.equal(value, null);
  assert.equal(errors[0].path, 'format');
  assert.match(errors[0].message, /found "z{40}…"\.$/);
});
