// Shot legality: full vs partial containment at zone edges, null without
// rules, pose, or robot size, pedro <-> ftc frames, own/opponent areas, the robot size sources, and the status column
// ("Scored but penalized" with the rule and foul from the Ultimate Goal fixture). envelopeCheck:
// inside, at, and past each limit, longAxis, height, opposite-side sums, reach from ticks and from limits.max, the
// software stop warning, and a missing mechanism named in words (synthetic robots and mechanisms only).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  containmentIn, DEFAULT_ENVELOPE_BOX, envelopeBoxFor, envelopeCheck, extensionReach, footprintAt, foulText, launchRuleFor,
  resultAchievement, robotForLegality, shotLegality, shotStatus,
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

// ---- envelopeCheck ----

/** A 16 x 16 in frame with 1 in bumpers: an 18 x 18 in footprint. */
const FRAME = { widthIn: 16, lengthIn: 16, bumperIn: 1 };
const env = (extensions = [], extra = {}) => ({ longAxis: 'length', heightIn: 16, extensions, ...extra });
const front = (reach, name = 'Intake') => ({ name, side: 'front', mechanicalMaxIn: reach });
/** A synthetic lift in inches: 100 ticks per inch, hard stops at 0 and `top` ticks, software max `max` in. */
const lift = (top, max, extra = {}) => ({
  name: 'Lift', xIn: 0, yIn: 0, headingDeg: 0,
  kinetic: { version: 2, type: 'lift', units: 'in', ticksPerUnit: 100, calibration: { zeroTicks: 0, topTicks: top, encoderSign: 1 }, limits: { min: 0, max }, ...extra },
});
const noLegalWord = (r) => {
  for (const t of [r.text, ...r.issues.map((i) => i.text), ...r.reaches.map((x) => x.note ?? '')]) assert.ok(!/\blegal\b/i.test(t), t);
};

test('envelope: no envelope is not checked; a frame inside the box is inside', () => {
  for (const e of [null, undefined]) {
    const r = envelopeCheck(e, FRAME, []);
    assert.equal(r.status, 'none');
    assert.equal(r.text, 'Not checked: the project has no robot envelope');
  }
  const r = envelopeCheck(env(), FRAME, []);
  assert.equal(r.status, 'inside');
  assert.deepEqual([r.lengthIn, r.widthIn, r.heightIn], [18, 18, 16]);
  assert.deepEqual(r.limits, { lengthIn: 24, widthIn: 18, heightIn: 29 });
  assert.equal(r.text, 'Inside the 18 × 24 in footprint and 29 in height');
  assert.deepEqual(r.issues, []);
  noLegalWord(r);
});

test('envelope: inside, at, and past the long side, with opposite sides adding', () => {
  // 18 + 3 front + 3 back = 24: at the limit is inside.
  const at = envelopeCheck(env([front(3), { name: 'Arm', side: 'back', mechanicalMaxIn: 3 }]), FRAME, []);
  assert.deepEqual([at.status, at.lengthIn, at.over.length], ['inside', 24, false]);
  assert.deepEqual(at.sides, { front: 3, back: 3, left: 0, right: 0 });
  const past = envelopeCheck(env([front(3), { name: 'Arm', side: 'back', mechanicalMaxIn: 3.5 }]), FRAME, []);
  assert.deepEqual([past.status, past.lengthIn, past.over.length], ['risk', 24.5, true]);
  assert.equal(past.text, 'Risk of R105: 24.5 in front to back (limit 24 in)');
  assert.deepEqual(past.issues, [{ kind: 'over', extension: null, text: '24.5 in front to back is over the 24 in limit: risk of R105.' }]);
  noLegalWord(past);
  // Two extensions on the same side do not add: the longer one counts.
  const same = envelopeCheck(env([front(4), front(2, 'Wrist')]), FRAME, []);
  assert.deepEqual([same.status, same.lengthIn, same.sides.front], ['inside', 22, 4]);
});

test('envelope: the short side is 18 in, and longAxis picks which side may reach 24', () => {
  const sides = [{ name: 'Left arm', side: 'left', mechanicalMaxIn: 2 }, { name: 'Right arm', side: 'right', mechanicalMaxIn: 1 }];
  const length = envelopeCheck(env(sides), FRAME, []);
  assert.deepEqual([length.status, length.widthIn, length.over.width], ['risk', 21, true]);
  assert.equal(length.text, 'Risk of R105: 21 in side to side (limit 18 in)');
  const width = envelopeCheck(env(sides, { longAxis: 'width' }), FRAME, []);
  assert.deepEqual([width.status, width.widthIn], ['inside', 21]);
  assert.deepEqual(width.limits, { lengthIn: 18, widthIn: 24, heightIn: 29 });
  // With longAxis "width", the front reach is held to 18.
  const frontOnWidth = envelopeCheck(env([front(0.5)], { longAxis: 'width' }), FRAME, []);
  assert.deepEqual([frontOnWidth.status, frontOnWidth.over.length], ['risk', true]);
  // Inside, at, and past the short side.
  const narrow = { ...FRAME, widthIn: 15 };
  assert.equal(envelopeCheck(env([{ name: 'Arm', side: 'left', mechanicalMaxIn: 0.5 }]), narrow, []).status, 'inside');
  assert.equal(envelopeCheck(env([{ name: 'Arm', side: 'left', mechanicalMaxIn: 1 }]), narrow, []).status, 'inside');
  const justPast = envelopeCheck(env([{ name: 'Arm', side: 'left', mechanicalMaxIn: 1.01 }]), narrow, []);
  assert.equal(justPast.status, 'risk');
  // A breach smaller than the shown precision is never written as the limit itself.
  assert.equal(justPast.text, 'Risk of R105: 18.01 in side to side (limit 18 in)');
  assert.match(envelopeCheck(env([{ name: 'Arm', side: 'left', mechanicalMaxIn: 1.0004 }]), narrow, []).text, /^Risk of R105: 18\.001 in side to side/);
  // Every side past the box at once: one line with the Oxford comma.
  const all = envelopeCheck(env([front(7), { name: 'Arm', side: 'right', mechanicalMaxIn: 1 }, { name: 'Mast', side: 'up', mechanicalMaxIn: 30 }]), FRAME, []);
  assert.equal(all.text, 'Risk of R105: 25 in front to back (limit 24 in), 19 in side to side (limit 18 in), and 30 in tall (limit 29 in)');
});

test('envelope: height inside, at, and past 29 in, from the robot or an up extension', () => {
  assert.equal(envelopeCheck(env([], { heightIn: 28 }), FRAME, []).status, 'inside');
  assert.equal(envelopeCheck(env([], { heightIn: 29 }), FRAME, []).status, 'inside');
  const tall = envelopeCheck(env([], { heightIn: 29.2 }), FRAME, []);
  assert.deepEqual([tall.status, tall.over.height, tall.text], ['risk', true, 'Risk of R105: 29.2 in tall (limit 29 in)']);
  // An up reach is a height from the floor; a lower one does not shrink the robot.
  const mast = (h) => envelopeCheck(env([{ name: 'Mast', side: 'up', mechanicalMaxIn: h }]), FRAME, []);
  assert.deepEqual([mast(10).heightIn, mast(10).status], [16, 'inside']);
  assert.deepEqual([mast(29).heightIn, mast(29).status], [29, 'inside']);
  assert.deepEqual([mast(29.5).heightIn, mast(29.5).status], [29.5, 'risk']);
  // Up reaches never count toward the footprint.
  assert.deepEqual([mast(29.5).lengthIn, mast(29.5).widthIn], [18, 18]);
});

test('envelope: a mechanism reach comes from its calibrated travel, never from a copy', () => {
  // 1300 ticks / 100 per in = 13 in of travel above a 16 in base: 29 in, at the limit.
  const ext = { name: 'Lift', side: 'up', mechanism: 'Lift', inPerUnit: 1, baseIn: 16 };
  const at = envelopeCheck(env([ext]), FRAME, [lift(1300, 12)]);
  assert.deepEqual([at.status, at.heightIn], ['inside', 29]);
  assert.deepEqual(at.reaches[0], { name: 'Lift', side: 'up', mechanism: 'Lift', mechanicalIn: 29, softwareIn: 28, reachIn: 29, source: 'mechanical', note: null });
  // The hard stop 10 ticks higher is past the box, though the software max (12 in) would stop it at 28 in.
  const past = envelopeCheck(env([ext]), FRAME, [lift(1310, 12)]);
  assert.deepEqual([past.status, past.heightIn, past.text], ['risk', 29.1, 'Risk of R105: 29.1 in tall (limit 29 in)']);
  assert.ok(!past.issues.some((i) => i.kind === 'software'), 'a calibrated mechanism has a mechanical reach');
  // The envelope keeps no reach of its own: changing the calibration changes the answer.
  assert.equal(ext.mechanicalMaxIn, undefined);
  // A reversed encoder (top below zero) gives the same travel.
  assert.equal(envelopeCheck(env([ext]), FRAME, [lift(-1300, 12, { calibration: { zeroTicks: 0, topTicks: -1300, encoderSign: -1 } })]).heightIn, 29);
  // Units of "in" need no inPerUnit; baseIn defaults to 0.
  assert.equal(extensionReach({ name: 'Slide', side: 'front', mechanism: 'Lift' }, [lift(500, 4)]).reachIn, 5);
  // Another unit maps through inPerUnit: an arm swinging 90 degrees, 0.05 in past the bumpers per degree, from 1 in.
  const arm = { name: 'Arm', xIn: 0, yIn: 0, headingDeg: 0, kinetic: { type: 'arm', units: 'deg', ticksPerUnit: 10, calibration: { zeroTicks: 100, topTicks: 1000 }, limits: { max: 80 } } };
  const r = extensionReach({ name: 'Arm', side: 'front', mechanism: 'Arm', inPerUnit: 0.05, baseIn: 1 }, [arm]);
  assert.deepEqual([r.mechanicalIn, r.softwareIn, r.source], [5.5, 5, 'mechanical']);
  // Ticks as the unit: travel is the tick span.
  const ticks = { name: 'Arm', xIn: 0, yIn: 0, headingDeg: 0, kinetic: { units: 'ticks', calibration: { zeroTicks: 0, topTicks: 400 } } };
  assert.equal(extensionReach({ name: 'Arm', side: 'back', mechanism: 'Arm', inPerUnit: 0.01 }, [ticks]).reachIn, 4);
});

test('envelope: a reach from limits.max alone warns that software stops do not count', () => {
  // No calibration yet: the software max (10 in above a 16 in base) is the only reach known.
  const uncal = lift(0, 10, { calibration: null });
  const r = envelopeCheck(env([{ name: 'Lift', side: 'up', mechanism: 'Lift', baseIn: 16 }]), FRAME, [uncal]);
  assert.deepEqual([r.status, r.heightIn, r.reaches[0].source], ['inside', 26, 'software']);
  assert.deepEqual(r.issues, [{ kind: 'software', extension: 'Lift', text: 'Lift: only a software stop limits it (26 in). Software stops do not count for R105; calibrate Lift between its hard stops.' }]);
  assert.match(r.issues[0].text, /Software stops do not count for R105/);
  // A typed extension with only softwareMaxIn warns the same way, and still flags a breach.
  const typed = envelopeCheck(env([{ name: 'Intake', side: 'front', softwareMaxIn: 7 }]), FRAME, []);
  assert.equal(typed.status, 'risk');
  assert.deepEqual(typed.issues.map((i) => i.kind), ['software', 'over']);
  assert.equal(typed.issues[0].text, 'Intake: only a software stop limits it (7 in). Software stops do not count for R105; set its mechanical reach.');
  // A typed mechanical max wins over the software max, with no warning.
  const both = envelopeCheck(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 6, softwareMaxIn: 5 }]), FRAME, []);
  assert.deepEqual([both.status, both.lengthIn, both.issues], ['inside', 24, []]);
  // A rule where software stops count uses the shorter one, with no warning.
  const soft = { ...DEFAULT_ENVELOPE_BOX, rule: 'T9', softwareLimitsCount: true };
  const counted = envelopeCheck(env([{ name: 'Intake', side: 'front', mechanicalMaxIn: 8, softwareMaxIn: 5 }]), FRAME, [], soft);
  assert.deepEqual([counted.status, counted.lengthIn, counted.reaches[0].source, counted.issues], ['inside', 23, 'software', []]);
  noLegalWord(r);
  noLegalWord(typed);
});

test('envelope: an unknown reach is named in words and never hides a breach', () => {
  const ext = { name: 'Lift', side: 'up', mechanism: 'Lift', inPerUnit: 1, baseIn: 16 };
  const missing = envelopeCheck(env([ext]), FRAME, [{ name: 'Shooter', xIn: 0, yIn: 0, headingDeg: 0 }]);
  assert.equal(missing.status, 'unknown');
  assert.equal(missing.text, 'Not fully checked: the reach of Lift is not known');
  assert.deepEqual(missing.issues, [{ kind: 'unknown', extension: 'Lift', text: 'Lift: the robot has no mechanism named "Lift", so its reach is not known.' }]);
  assert.equal(envelopeCheck(env([ext]), FRAME, null).status, 'unknown');
  // A mechanism with no calibration and no limits, or units with no inPerUnit.
  const bare = extensionReach(ext, [{ name: 'Lift', xIn: 0, yIn: 0, headingDeg: 0, kinetic: { units: 'in' } }]);
  assert.deepEqual([bare.reachIn, bare.note], [null, 'Lift: Lift is not calibrated and has no software limit, so its reach is not known.']);
  const arm = { name: 'Arm', xIn: 0, yIn: 0, headingDeg: 0, kinetic: { units: 'deg', ticksPerUnit: 10, calibration: { zeroTicks: 0, topTicks: 900 } } };
  assert.equal(extensionReach({ name: 'Arm', side: 'front', mechanism: 'Arm' }, [arm]).note, 'Arm: set its inches per degree so the travel of Arm can be read in inches.');
  const tickArm = { ...arm, kinetic: { units: 'ticks', calibration: { zeroTicks: 0, topTicks: 900 } } };
  assert.equal(extensionReach({ name: 'Arm', side: 'front', mechanism: 'Arm' }, [tickArm]).note, 'Arm: set its inches per tick so the travel of Arm can be read in inches.');
  assert.equal(extensionReach({ name: 'Wrist', side: 'front' }, []).note, 'Wrist: no reach is set, so it is not checked.');
  // Three unknown names in one line; a known breach still reads as a risk.
  const three = envelopeCheck(env([{ name: 'A', side: 'front' }, { name: 'B', side: 'back' }, { name: 'C', side: 'up' }]), FRAME, []);
  assert.equal(three.text, 'Not fully checked: the reach of A, B, and C is not known');
  const breach = envelopeCheck(env([ext, front(7)]), FRAME, []);
  assert.deepEqual([breach.status, breach.lengthIn], ['risk', 25]);
  // No robot size: the footprint is not checked, but a height breach still shows.
  assert.equal(envelopeCheck(env(), null, []).text, 'Not fully checked: no robot size');
  assert.equal(envelopeCheck(env(), { widthIn: 0, lengthIn: 18, bumperIn: 0 }, []).status, 'unknown');
  assert.equal(envelopeCheck(env([], { heightIn: 30 }), null, []).status, 'risk');
  noLegalWord(missing);
  noLegalWord(three);
});

test('envelope box: from the season pack, and no box (nothing checked) for a season without a size limit', () => {
  assert.deepEqual(envelopeBoxFor(shipped), { shortIn: 18, longIn: 24, heightIn: 29, rule: 'R105', softwareLimitsCount: false });
  // Another season's rules, or none, must not be judged by R105: the sizes are added up, and nothing is called over.
  const other = { rules: [{ id: 'X1', headline: 'x', penalty: 'x', check: { kind: 'preload' } }] };
  for (const pack of [null, undefined, other]) assert.equal(envelopeBoxFor(pack), null);
  const big = envelopeCheck(env([front(20), { name: 'Lift', side: 'up', softwareMaxIn: 60 }]), FRAME, [], envelopeBoxFor(other));
  assert.equal(big.status, 'none');
  assert.equal(big.text, 'Not checked: the season rules have no size limit');
  assert.deepEqual([big.lengthIn, big.heightIn, big.box, big.limits], [38, 60, null, null]);
  assert.deepEqual(big.over, { length: false, width: false, height: false });
  assert.deepEqual(big.issues, []);
  // A pack limit with a fraction is shown as it is, so a size past it never reads as equal to it.
  const fine = { shortIn: 18.25, longIn: 24, heightIn: 29, rule: 'X2', softwareLimitsCount: false };
  const fineR = envelopeCheck(env([{ name: 'Arm', side: 'left', mechanicalMaxIn: 0.26 }]), FRAME, [], fine);
  assert.equal(fineR.text, 'Risk of X2: 18.3 in side to side (limit 18.25 in)');
  assert.equal(envelopeCheck(env(), FRAME, [], fine).text, 'Inside the 18.25 × 24 in footprint and 29 in height');
  assert.deepEqual(envelopeBoxFor({ rules: [{ id: 'X1', headline: 'x', penalty: 'x', check: [{ kind: 'preload' }, { kind: 'expansionBox', in: [30, 20, 40], softwareLimitsCount: true }] }] }), {
    shortIn: 20, longIn: 30, heightIn: 40, rule: 'X1', softwareLimitsCount: true,
  });
});
