// Shot legality (7b S9, PRACTICE-MATCH-SPEC §4.10 and §7): full vs partial containment at zone edges, null without
// rules, pose, or robot size, pedro <-> ftc frames, own/opponent areas, the robot size sources, and the status column
// ("Scored but penalized" with the rule and foul from the Ultimate Goal fixture). envelopeCheck is T16 (Phase 2).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  containmentIn, footprintAt, foulText, launchRuleFor, resultAchievement, robotForLegality, shotLegality, shotStatus,
} from '../../src/practice/legality.ts';
import { pedroPointToFrame } from '../../src/field/routePlan.ts';
import { validateSeason } from '../../shared/season.ts';
import { biobuzzPack } from './packs.mjs';

const S = 141.348;
const MID = S / 2;
const ROBOT = { widthIn: 18, lengthIn: 18 };
const readPack = (rel) => validateSeason(JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'))).pack;
const shipped = readPack('../../shared/seasons/ftc-2026-biobuzz.season.json');
const ultimateGoal = readPack('../fixtures/seasons/ftc-2020-ultimategoal.season.json');

/** BIOBUZZ with a synthetic launch rule on the team's own half (test data, not game truth: BIOBUZZ has none). */
function halfRulePack(containment) {
  const raw = biobuzzPack();
  raw.launch.rules = [{ achievements: ['hiveTip'], areas: ['half.own'], containment, illegal: { scores: true, foul: 'minor', unit: 'piece', rule: 'T1' } }];
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, []);
  return v.pack;
}
const at = (pack, pose, extra = {}) => shotLegality({ pack, achievement: 'hiveTip', pose, robot: ROBOT, alliance: 'red', ...extra });

test('no launch-area rule: the shipped BIOBUZZ pack and no pack give null', () => {
  for (const pack of [shipped, null, undefined]) {
    const l = shotLegality({ pack, achievement: 'hiveTip', pose: [20, 20, 0], robot: ROBOT, alliance: 'red' });
    assert.equal(l.legal, null);
    assert.equal(l.reason, 'noRule');
    assert.equal(l.text, 'No launch-area rule');
  }
});

test('null without a pose, a robot size, or a target; legal from anywhere when the achievement has no rule', () => {
  const pack = halfRulePack('full');
  assert.equal(at(pack, null).reason, 'noPose');
  assert.equal(at(pack, [1, 2]).reason, 'noPose');
  assert.equal(at(pack, [1, NaN, 0]).reason, 'noPose');
  assert.equal(at(pack, [20, 20, 0], { robot: null }).reason, 'noRobot');
  assert.equal(at(pack, [20, 20, 0], { achievement: null }).reason, 'noTarget');
  for (const r of [at(pack, null), at(pack, [20, 20, 0], { robot: null }), at(pack, [20, 20, 0], { achievement: null })]) assert.equal(r.legal, null);
  const free = at(pack, [20, 20, 0], { achievement: 'leave' });
  assert.deepEqual([free.legal, free.reason], [true, 'notLimited']);
  // own/opponent areas need an alliance.
  const noAlliance = at(pack, [20, 20, 0], { alliance: null });
  assert.deepEqual([noAlliance.legal, noAlliance.reason, noAlliance.text], [null, 'noAlliance', 'Not checked: no alliance chosen']);
  // A pack without a field preset cannot place its areas.
  const noPreset = { ...pack, fieldPreset: undefined };
  assert.deepEqual([at(noPreset, [20, 20, 0]).legal, at(noPreset, [20, 20, 0]).reason], [null, 'noZones']);
});

test('an area missing from the field never turns a shot illegal', () => {
  // Two areas, one not on the preset: inside the one found is legal; outside it is unknown, not illegal.
  const raw = biobuzzPack();
  raw.launch.rules = [{ achievements: ['hiveTip'], areas: ['loading.red', 'launch.far'], containment: 'partial', illegal: { scores: true, foul: 'minor', unit: 'piece', rule: 'T1' } }];
  const pack = validateSeason(raw).pack;
  assert.deepEqual([at(pack, [5, 105, 0]).legal, at(pack, [5, 105, 0]).reason], [true, 'inside']);
  const far = at(pack, [MID, MID, 0]);
  assert.deepEqual([far.legal, far.reason, far.text], [null, 'noZones', 'Not checked: a launch area is not on this field']);
  // Mixed own and fixed areas without an alliance are not judged on the fixed area alone.
  raw.launch.rules[0].areas = ['half.own', 'loading.blue'];
  assert.equal(at(validateSeason(raw).pack, [MID - 20, MID, 0], { alliance: null }).reason, 'noAlliance');
});

test('full containment at the zone edge: touching counts, one inch over does not', () => {
  const pack = halfRulePack('full');
  // An 18 in robot centered 9 in from the center line touches it from inside.
  assert.deepEqual([at(pack, [MID - 9, 70, 0]).legal, at(pack, [MID - 9, 70, 0]).reason], [true, 'inside']);
  assert.equal(at(pack, [MID - 8, 70, 0]).legal, false);
  assert.equal(at(pack, [MID - 8, 70, 0]).reason, 'outside');
  // Against the red wall too (x = 0).
  assert.equal(at(pack, [9, 70, 0]).legal, true);
  assert.equal(at(pack, [8.5, 70, 0]).legal, false);
  // Turned 45 degrees the half-diagonal (12.73 in) sets the reach.
  const half = 9 * Math.SQRT2;
  assert.equal(at(pack, [MID - half - 1e-3, 70, 45]).legal, true);
  assert.equal(at(pack, [MID - half + 0.5, 70, 45]).legal, false);
  // Blue's own half is the other one.
  assert.equal(at(pack, [MID - 9, 70, 0], { alliance: 'blue' }).legal, false);
  assert.equal(at(pack, [MID + 9, 70, 0], { alliance: 'blue' }).legal, true);
});

test('partial containment at the zone edge: any overlap or touch counts', () => {
  const pack = halfRulePack('partial');
  assert.equal(at(pack, [MID + 8, 70, 0]).legal, true);
  assert.equal(at(pack, [MID + 9, 70, 0]).legal, true, 'touching the line from outside');
  assert.equal(at(pack, [MID + 9.01, 70, 0]).legal, false);
  assert.equal(at(pack, [MID + 30, 70, 0]).text, 'Outside the launch area (T1, MINOR 5)');
});

test('frames: the same pose in the ftc frame gives the same answer', () => {
  for (const containment of ['full', 'partial']) {
    const pack = halfRulePack(containment);
    for (const [x, y, h] of [[MID - 9, 70, 0], [MID - 8, 70, 0], [MID + 9.01, 30, 0], [MID - 12, 100, 30], [MID + 5, 5, -60]]) {
      const [fx, fy] = pedroPointToFrame('ftc', S, x, y);
      const pedro = at(pack, [x, y, h]);
      const ftc = at(pack, [fx, fy, h + 90], { frame: 'ftc' });
      assert.equal(ftc.legal, pedro.legal, `${containment} at (${x}, ${y}, ${h})`);
    }
  }
});

test('the tracking offset and bumpers move and grow the footprint', () => {
  const pack = halfRulePack('full');
  assert.equal(at(pack, [MID - 9, 70, 0], { robot: { ...ROBOT, bumperIn: 1 } }).legal, false);
  assert.equal(at(pack, [MID - 10, 70, 0], { robot: { ...ROBOT, bumperIn: 1 } }).legal, true);
  // Pose point 2 in toward the front: the frame center sits 2 in behind it.
  assert.equal(at(pack, [MID - 7, 70, 0], { robot: { ...ROBOT, trackingOffset: { xIn: 2, yIn: 0 } } }).legal, true);
  const corners = footprintAt({ widthIn: 10, lengthIn: 20 }, 0, 0, 0);
  assert.deepEqual(corners.map((p) => [p.x, p.y]), [[10, 5], [-10, 5], [-10, -5], [10, -5]]);
});

test('containmentIn: circles, thin strips under the robot, and concave zones', () => {
  const foot = footprintAt(ROBOT, 0, 0, 0);
  assert.equal(containmentIn(foot, { type: 'circle', cx: 0, cy: 0, r: 13 }), 'full');
  assert.equal(containmentIn(foot, { type: 'circle', cx: 0, cy: 0, r: 5 }), 'partial');
  assert.equal(containmentIn(foot, { type: 'circle', cx: 30, cy: 0, r: 21 }), 'partial', 'touches the edge');
  assert.equal(containmentIn(foot, { type: 'circle', cx: 30, cy: 0, r: 20 }), 'none');
  // A 2 in strip across the robot: no corner in, no strip corner in the robot, yet they overlap.
  assert.equal(containmentIn(foot, { type: 'rect', cx: 0, cy: 0, w: 2, h: 100, rotationDeg: 0 }), 'partial');
  assert.equal(containmentIn(foot, { type: 'rect', cx: 50, cy: 0, w: 2, h: 100, rotationDeg: 0 }), 'none');
  // A U-shaped zone whose notch pokes into the robot: every corner is in, but it is not full.
  const u = { type: 'polygon', points: [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: 1, y: 20 }, { x: 1, y: 0 }, { x: -1, y: 0 }, { x: -1, y: 20 }, { x: -20, y: 20 }] };
  assert.equal(containmentIn(foot, u), 'partial');
  assert.equal(containmentIn(foot, { type: 'polygon', points: [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }] }), 'full');
});

test('Ultimate Goal: Mid and High from outside the Launch Zone are scored but penalized; Low is legal anywhere', () => {
  // The fixture names a `launch` area with no Kinetic preset; a synthetic Launch Zone stands in (test data).
  const resolve = (presetId, zoneId) => (zoneId === 'launch' ? { id: 'launch', name: 'Launch Zone', alliance: null, shape: { type: 'rect', cx: 70, cy: 100, w: 140, h: 40, rotationDeg: 0 } } : null);
  const base = { pack: ultimateGoal, robot: ROBOT, alliance: 'red', presetId: 'test-field', resolve };
  const high = ultimateGoal.results.find((r) => r.id === 'high');
  const low = ultimateGoal.results.find((r) => r.id === 'low');
  const miss = ultimateGoal.results.find((r) => r.id === 'miss');
  const outside = shotLegality({ ...base, achievement: resultAchievement(high), pose: [70, 40, 0] });
  assert.equal(outside.legal, false);
  assert.equal(outside.rule.illegal.rule, 'GS12');
  assert.deepEqual(shotStatus(high, outside, ultimateGoal), { kind: 'penalized', text: 'Scored but penalized', detail: 'GS12, MAJOR 30' });
  const inside = shotLegality({ ...base, achievement: 'high', pose: [70, 100, 0] });
  assert.equal(inside.legal, true);
  assert.equal(shotStatus(high, inside, ultimateGoal).text, 'Scored');
  const lowShot = shotLegality({ ...base, achievement: resultAchievement(low), pose: [70, 40, 0] });
  assert.deepEqual([lowShot.legal, lowShot.reason], [true, 'notLimited']);
  assert.equal(shotStatus(low, lowShot, ultimateGoal).text, 'Scored');
  // A miss shows its own label and is never "penalized".
  assert.deepEqual(shotStatus(miss, outside, ultimateGoal), { kind: 'miss', text: 'Miss', detail: '' });
  assert.equal(launchRuleFor(ultimateGoal, 'powerShot').illegal.rule, 'GS13');
  assert.equal(launchRuleFor(ultimateGoal, 'low'), null);
});

test('status: an illegal hit that does not score; unknown legality counts as scored; no result is blank', () => {
  const hit = { id: 'in', label: 'In', symbol: '✓', tone: 'ok', hit: true };
  const rule = { achievements: ['x'], areas: ['a'], containment: 'partial', illegal: { scores: false, foul: 'major', unit: 'piece', rule: 'G416' } };
  assert.deepEqual(shotStatus(hit, { legal: false, rule }, { fouls: { minor: 5, major: 15 } }), { kind: 'notScored', text: 'Not scored: outside the launch area', detail: 'G416, MAJOR 15' });
  assert.equal(shotStatus(hit, { legal: null, rule: null }).text, 'Scored');
  assert.equal(shotStatus(hit, null).text, 'Scored');
  assert.deepEqual(shotStatus(null, null), { kind: 'none', text: '', detail: '' });
  assert.equal(foulText(null, rule), 'G416, MAJOR');
  assert.equal(resultAchievement({ feeds: 'hiveTip' }), 'hiveTip');
  assert.equal(resultAchievement({ achievement: 'high', feeds: 'x' }), 'high');
  assert.equal(resultAchievement(null), null);
});

test('robot size: pose topic meta first, then the project, then the app settings', () => {
  const project = { widthIn: 16, lengthIn: 17, bumperIn: 1, trackingOffset: { xIn: 1, yIn: 0 } };
  const settings = { widthIn: 18, lengthIn: 18 };
  assert.deepEqual(robotForLegality({ robot: { w: 14, l: 15 } }, project, settings), { widthIn: 14, lengthIn: 15 });
  assert.deepEqual(robotForLegality({ robotW: 13, robotL: 12 }, project, settings), { widthIn: 13, lengthIn: 12 });
  assert.deepEqual(robotForLegality({}, project, settings), project);
  assert.deepEqual(robotForLegality(null, { ...project, widthIn: 0 }, settings), settings);
  assert.equal(robotForLegality(null, null, null), null);
  assert.equal(robotForLegality(undefined, undefined, { widthIn: -1, lengthIn: 18 }), null);
});
