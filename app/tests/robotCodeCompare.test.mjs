// Code & Deploy: what the Robot tab says about the code on the robot, compared with the open project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRobotCode } from '../src/pages/code/logic.ts';

const build = { commit: '0123456789abcdef', branch: 'main', dirty: false, time: 0, user: '', host: '' };

test('without an open project there is nothing to differ from', () => {
  const c = compareRobotCode(build, null);
  assert.equal(c.kind, 'unknown');
  assert.match(c.text, /^No project to compare with/);
});

test('another commit in the folder reads as different, the same one as the same', () => {
  assert.equal(compareRobotCode(build, 'fedcba9876543210').kind, 'different');
  assert.equal(compareRobotCode(build, '0123456').kind, 'same');
});
