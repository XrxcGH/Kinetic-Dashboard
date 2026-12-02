// Unit tests for src/lib/paths.ts (joinPath, dirName, baseName, sameFile) with Windows and POSIX paths.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseName, dirName, joinPath, sameFile } from '../src/lib/paths.ts';

test('joinPath: uses the folder separator style and drops trailing separators', () => {
  assert.equal(joinPath('C:\\Robot\\FtcRobotController', 'TeamCode'), 'C:\\Robot\\FtcRobotController\\TeamCode');
  assert.equal(joinPath('C:\\Robot', 'TeamCode/build.gradle'), 'C:\\Robot\\TeamCode\\build.gradle');
  assert.equal(joinPath('C:\\Robot\\', 'docs'), 'C:\\Robot\\docs');
  assert.equal(joinPath('/home/team/robot', 'docs'), '/home/team/robot/docs');
  assert.equal(joinPath('/home/team/robot/', 'TeamCode\\build.gradle'), '/home/team/robot/TeamCode/build.gradle');
  assert.equal(joinPath('/home/team/robot', '../shared/README.md'), '/home/team/robot/../shared/README.md');
  assert.equal(joinPath('/docs', 'guide.md#setup'), '/docs/guide.md#setup');
});

test('dirName: the folder part; no separator after index 0 returns the path', () => {
  assert.equal(dirName('C:\\Robot\\docs\\guide.md'), 'C:\\Robot\\docs');
  assert.equal(dirName('/home/team/robot/docs/guide.md'), '/home/team/robot/docs');
  assert.equal(dirName('C:\\Robot/docs\\guide.md'), 'C:\\Robot/docs');
  assert.equal(dirName('guide.md'), 'guide.md');
  // Index 0 (a root-level POSIX file) keeps the whole path, unlike TestDayPage's dirOf (which returns '').
  assert.equal(dirName('/guide.md'), '/guide.md');
});

test('baseName: the last part of a path', () => {
  assert.equal(baseName('C:\\Robot\\logs\\run 1.jsonl'), 'run 1.jsonl');
  assert.equal(baseName('/home/team/robot/logs/run.jsonl'), 'run.jsonl');
  assert.equal(baseName('C:\\Robot/mixed\\file.kpath'), 'file.kpath');
  assert.equal(baseName('file.kauto'), 'file.kauto');
  assert.equal(baseName('/guide.md'), 'guide.md');
  assert.equal(baseName('../up/one.md'), 'one.md');
  assert.equal(baseName('C:\\Robot\\'), '');
});

test('sameFile: ignores separator style and letter case', () => {
  assert.equal(sameFile('C:\\Robot\\Docs\\README.md', 'c:/robot/docs/readme.md'), true);
  assert.equal(sameFile('/a/b.md', '/a/c.md'), false);
});
