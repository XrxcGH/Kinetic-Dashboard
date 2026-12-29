// The Accuracy test's Copy line: 999 for the heading of a MegaTag 2 pose, the measured value for any other pose.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HELLO, setupDom } from '../solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('accuracymegatag2', [
    `export { seedAccuracyTest } from './src/pages/vision/AccuracyTest.tsx';`,
    `export { syntheticFrames } from './src/tuning/visionAccuracy.ts';`,
  ]);
  M = D.M;
});
after(() => D?.cleanup());

const pose = (name, role) => ({ name, type: 'pose', kind: 'pose', writable: false, meta: { role, group: 'Limelight', frame: 'ftc' } });

test('the line for a MegaTag 2 pose has 999 as its heading, and it stays when the robot is gone', async () => {
  let sock;
  await M.act(async () => {
    sock = D.connect();
    sock.deliver(HELLO);
    sock.deliver({ t: 'topics', topics: [pose('Field/Limelight', 'visionPose'), pose('Field/Limelight MT1', 'visionPoseAlt')] });
  });
  await M.act(async () => {
    M.seedAccuracyTest({ layoutId: 'decode', frames: (marks) => Object.fromEntries(marks.map((m, i) => [m.id, M.syntheticFrames(m, 30, i + 1)])) });
    await new Promise((r) => setTimeout(r, 200));
  });
  const text = () => document.querySelector('.vp-acc-suggest').textContent;
  assert.match(text(), /estimator\.visionStdDevs\([\d.]+, [\d.]+, 999\);/);
  assert.match(text(), /MegaTag 2 only returns the heading that your robot sent/);
  await M.act(async () => {
    sock.deliver({ t: 'topics', topics: [] });
    await new Promise((r) => setTimeout(r, 200));
  });
  assert.match(text(), /, 999\);/, 'the topics are gone, the results stay');
  await M.act(async () => {
    sock.deliver({ t: 'topics', topics: [pose('Field/Limelight', 'visionPose'), pose('Field/Limelight MT2', 'visionPoseAlt')] });
    await new Promise((r) => setTimeout(r, 200));
  });
  assert.match(text(), /estimator\.visionStdDevs\([\d.]+, [\d.]+, 0\.\d+\);/, 'MegaTag 1 measures its heading');
  assert.doesNotMatch(text(), /MegaTag 2 only/);
});

const SEED_LAYOUT = () => M.TAG_LAYOUT_IDS[0];