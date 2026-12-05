// poseRank.ts: the main-pose rule for robots on an older library, whose odometry adapters sent Field/<X> without
// meta.group (KineticAdapters pedro, roadRunner, pinpoint, otos before the Out.Odom fix).  A Field/<X> pose with no
// meta.group counts as group X for the odometry rule only; these cases prove the fallback never ranks Kinetic Auto's
// Field/Target or Field/AutoPose, or a vision pose, as the robot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoCompareTopic, mainPoseTopic, rankPoseTopics } from '../src/robot/poseRank.ts';

const pose = (name, meta) => ({ name, type: 'double[]', writable: false, kind: 'pose', ...(meta ? { meta } : {}) });
const value = (name, meta) => ({ name, type: 'double', writable: false, kind: 'value', meta });
const map = (...list) => Object.fromEntries(list.map((t) => [t.name, t]));
/** The heading and speeds an odometry adapter sends for group `g` (they always carried meta.group). */
const odometry = (g) => [
  value(`${g}/HeadingDeg`, { role: 'heading', group: g, units: 'deg' }),
  { name: `${g}/Velocity`, type: 'double[]', writable: false, kind: 'value', meta: { role: 'chassisSpeeds', group: g } },
];
/** Kinetic Auto's poses: the goal and the planned pose, in the auto's frame, no group. */
const AUTO = [pose('Field/Target', { frame: 'pedro' }), pose('Field/AutoPose', { frame: 'pedro' })];

test('older library, own-frame adapter (pedro, Road Runner): Field/<name> is the main pose over Kinetic Auto poses', () => {
  const pedro = map(pose('Field/Drivetrain', { frame: 'pedro' }), ...odometry('Drivetrain'), ...AUTO);
  assert.deepEqual(rankPoseTopics(pedro), ['Field/Drivetrain', 'Field/Target', 'Field/AutoPose']);
  const rr = map(pose('Field/RR', { frame: 'ftc' }), ...odometry('RR'), ...AUTO);
  assert.equal(mainPoseTopic(rr), 'Field/RR', 'a shorter odometry name than Field/Target still wins on the odometry rule');
});

test('older library, team-frame adapter (Pinpoint, OTOS): a pose with no meta at all, or only the team field meta', () => {
  const bare = map(pose('Field/Pinpoint'), ...odometry('Pinpoint'), ...AUTO);
  assert.equal(mainPoseTopic(bare), 'Field/Pinpoint');
  const teamMeta = map(pose('Field/OTOS', { frame: 'ftc', robot: { w: 18, l: 18 } }), ...odometry('OTOS'), ...AUTO);
  assert.equal(mainPoseTopic(teamMeta), 'Field/OTOS');
  // the group match is case-insensitive, like the explicit meta.group rule
  const lower = map(pose('Field/pinpoint'), ...odometry('Pinpoint'), ...AUTO);
  assert.equal(mainPoseTopic(lower), 'Field/pinpoint');
});

test('the fallback never makes Field/Target or Field/AutoPose odometry: their names own no heading or speeds', () => {
  // No odometry at all: Kinetic Auto's poses keep the plain name order (shorter first), with or without a frame.
  assert.deepEqual(rankPoseTopics(map(...AUTO)), ['Field/Target', 'Field/AutoPose']);
  assert.deepEqual(rankPoseTopics(map(pose('Field/Target'), pose('Field/AutoPose'))), ['Field/Target', 'Field/AutoPose']);
  // Field/Robot without a Robot heading group is not odometry either; it wins only by its name rule.
  const robot = map(pose('Field/Robot', { frame: 'pedro' }), ...AUTO);
  assert.deepEqual(rankPoseTopics(robot), ['Field/Robot', 'Field/Target', 'Field/AutoPose']);
  // A group with other roles (a mechanism named Target) is not odometry.
  const mech = map(...AUTO, value('Target/Pos', { role: 'measured', group: 'Target' }), pose('Field/Drive', { frame: 'pedro' }), ...odometry('Drive'));
  assert.deepEqual(rankPoseTopics(mech), ['Field/Drive', 'Field/Target', 'Field/AutoPose']);
});

test('the fallback never lifts a vision pose: vision poses stay after every other pose', () => {
  const cam = pose('Field/Limelight', { role: 'visionPose', group: 'Limelight', frame: 'ftc' });
  const t = map(cam, pose('Field/Drivetrain', { frame: 'pedro' }), ...odometry('Drivetrain'), ...AUTO);
  assert.deepEqual(rankPoseTopics(t), ['Field/Drivetrain', 'Field/Target', 'Field/AutoPose', 'Field/Limelight']);
  assert.equal(autoCompareTopic(t), 'Field/Limelight');
  // Even a vision pose whose name owns a heading group ranks last, after the Kinetic Auto poses.
  const odd = map(pose('Field/Cam', { role: 'visionPose', frame: 'ftc' }), ...odometry('Cam'), ...AUTO);
  assert.deepEqual(rankPoseTopics(odd), ['Field/Target', 'Field/AutoPose', 'Field/Cam']);
  // A lone vision pose is still the main pose (and draws no ghost).
  assert.equal(mainPoseTopic(map(cam)), 'Field/Limelight');
  assert.equal(autoCompareTopic(map(cam)), undefined);
});

test('an explicit meta.group always wins over the name, and only Field/ names fall back', () => {
  // meta.group names another group: the pose is not re-grouped by its name.
  const other = map(pose('Field/Drivetrain', { frame: 'pedro', group: 'Planner' }), ...odometry('Drivetrain'), ...AUTO);
  assert.deepEqual(rankPoseTopics(other), ['Field/Target', 'Field/AutoPose', 'Field/Drivetrain']);
  // The new library's wire shape (meta.group = name) ranks the same as the fallback.
  const grouped = map(pose('Field/Drivetrain', { frame: 'pedro', group: 'Drivetrain' }), ...odometry('Drivetrain'), ...AUTO);
  assert.equal(mainPoseTopic(grouped), 'Field/Drivetrain');
  // A pose outside Field/ never takes its leaf as a group.
  const outside = map(pose('Bot/Drivetrain'), ...odometry('Drivetrain'), ...AUTO);
  assert.equal(mainPoseTopic(outside), 'Field/Target');
});

test('visionPoseAlt and fusedPose (7c C1) never become the main pose while an odometry pose exists', () => {
  const alt = pose('Field/Limelight MT1', { role: 'visionPoseAlt', group: 'Limelight', frame: 'ftc' });
  const cam = pose('Field/Limelight', { role: 'visionPose', group: 'Limelight', frame: 'ftc' });
  const fused = pose('Field/Fused', { role: 'fusedPose', group: 'Fused', frame: 'pedro' });
  const drive = pose('Field/Drivetrain', { frame: 'pedro', group: 'Drivetrain' });
  const t = map(alt, cam, fused, drive, ...odometry('Drivetrain'));
  assert.equal(mainPoseTopic(t), 'Field/Drivetrain');
  // the three vision-half poses rank after the odometry pose, by the plain name rules among themselves
  assert.deepEqual(rankPoseTopics(t), ['Field/Drivetrain', 'Field/Fused', 'Field/Limelight', 'Field/Limelight MT1']);
  // even when the fused or alt pose's group owns a heading (an estimator that also publishes a heading), odometry wins
  const sneaky = map(fused, alt, drive, ...odometry('Drivetrain'), ...odometry('Fused'), ...odometry('Limelight'));
  assert.equal(mainPoseTopic(sneaky), 'Field/Drivetrain');
  // and a plain pose with no odometry group (Kinetic Auto's) still ranks before them
  const auto = map(fused, alt, ...AUTO);
  assert.deepEqual(rankPoseTopics(auto), ['Field/Target', 'Field/AutoPose', 'Field/Fused', 'Field/Limelight MT1']);
  // the compare ghost stays the camera's visionPose, never the alt or fused pose
  assert.equal(autoCompareTopic(t), 'Field/Limelight');
  assert.equal(autoCompareTopic(map(fused, alt, drive, ...odometry('Drivetrain'))), undefined);
});

test('a lone fused or alt pose is still the main pose (a robot that publishes nothing else)', () => {
  assert.equal(mainPoseTopic(map(pose('Field/Fused', { role: 'fusedPose', group: 'Fused' }))), 'Field/Fused');
  assert.equal(mainPoseTopic(map(pose('Field/Cam MT2', { role: 'visionPoseAlt', group: 'Cam' }))), 'Field/Cam MT2');
});
