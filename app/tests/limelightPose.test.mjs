// Unit tests for src/widgets/special/limelightPose.ts: a camera's pose in the dashboard's field frame, as text.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertPose, frameLabel, posePartsText, rawPoseText } from '../src/widgets/special/limelightPose.ts';

const S = 144;

test('an FTC pose converts to the Pedro frame and back', () => {
  const ftc = [12, -30, Math.PI / 3];
  const pedro = convertPose(ftc, 'ftc', 'pedro', S);
  assert.ok(Math.hypot(pedro[0] - ftc[0], pedro[1] - ftc[1]) > 1, 'the numbers change');
  const back = convertPose(pedro, 'pedro', 'ftc', S);
  assert.deepEqual(posePartsText(back), posePartsText(ftc));
  const center = convertPose([0, 0], 'ftc', 'pedro', S);
  assert.deepEqual(posePartsText(center), ['x 72.0', 'y 72.0 in'], 'the field center, without a heading');
});

test('the text: one decimal, a real minus sign, a wrapped heading, and a dash without a pose', () => {
  assert.deepEqual(posePartsText([12.34, -45.6, (270 * Math.PI) / 180]), ['x 12.3', 'y −45.6 in', '−90.0°']);
  assert.deepEqual(posePartsText([-0.01, 0, 0]), ['x 0.0', 'y 0.0 in', '0.0°']);
  assert.deepEqual(posePartsText(null), ['—']);
});

test('the tooltip has the pose as sent, with its frame', () => {
  assert.equal(rawPoseText([61.7, -12.6, 0], 'ftc'), 'As sent (FTC frame): x 61.7, y −12.6 in, 0.0°');
  assert.equal(rawPoseText(null, 'ftc'), '');
  assert.equal(frameLabel('pedro'), 'Pedro');
});
