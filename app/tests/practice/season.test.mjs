// Season pack format tests (7b S1, PRACTICE-MATCH-SPEC §4.1, §4.5, and §7): validation with paths and fixes, the metric
// grammar, the zone and element id grammars, and seasonTiming(). Inline packs come from ./packs.mjs (synthetic; the
// shipped pack and the fixture files arrive in 7b S2).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GENERIC_RESULTS, NO_SEASON_TIMING, SEASON_FORMAT, endgameCue, isZoneRef, parseElementRef, parseMetric, parseZoneRef,
  periodKind, resolveZoneRef, resultsFor, seasonTiming, sourceLine, validateSeason,
} from '../../shared/season.ts';
import { biobuzzPack, decodePack, ultimateGoalPack } from './packs.mjs';

const ok = (raw) => {
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, [], JSON.stringify(v.errors, null, 2));
  assert.ok(v.pack);
  return v;
};
const errorPaths = (raw) => validateSeason(raw).errors.map((e) => e.path);

test('the three test packs validate with no errors or warnings', () => {
  for (const make of [biobuzzPack, decodePack, ultimateGoalPack]) {
    const v = ok(make());
    assert.deepEqual(v.warnings, []);
    assert.equal(v.pack.format, SEASON_FORMAT);
  }
});

test('validation fills optional lists and keeps unknown keys such as note', () => {
  const raw = biobuzzPack();
  delete raw.results;
  delete raw.launch;
  delete raw.matchSetup;
  delete raw.cues;
  const { pack } = ok(raw);
  assert.deepEqual(pack.results, []);
  assert.deepEqual(pack.launch, { rules: [] });
  assert.deepEqual(pack.matchSetup, []);
  assert.deepEqual(pack.cues, []);
  assert.equal(pack.periods[0].note, 'Section 10.1');
});

test('validation never changes the raw object', () => {
  const raw = biobuzzPack();
  raw.reserve = raw.staging.reserve;
  delete raw.staging.reserve;
  const before = JSON.stringify(raw);
  validateSeason(raw);
  assert.equal(JSON.stringify(raw), before);
});

test('a top-level reserve is accepted and moved into staging', () => {
  const raw = biobuzzPack();
  raw.reserve = raw.staging.reserve;
  delete raw.staging.reserve;
  const { pack } = ok(raw);
  assert.equal(pack.reserve, undefined);
  assert.equal(pack.staging.reserve.staged, 5);
});

test('a top-level reserve is never dropped silently', () => {
  // No staging block to hold it.
  const noStaging = biobuzzPack();
  noStaging.reserve = noStaging.staging.reserve;
  delete noStaging.staging;
  assert.deepEqual(errorPaths(noStaging), ['reserve']);
  // A second reserve already in staging.
  const twice = biobuzzPack();
  twice.reserve = { ...twice.staging.reserve, staged: 3 };
  assert.deepEqual(errorPaths(twice), ['reserve']);
});

test('an unknown achievement in a metric fails with the metric path', () => {
  const raw = biobuzzPack();
  raw.rankingPoints[1].metric = 'count:hiveTips';
  const v = validateSeason(raw);
  assert.equal(v.pack, null);
  assert.deepEqual(v.errors.map((e) => e.path), ['rankingPoints[1].metric']);
  assert.match(v.errors[0].message, /hiveTips/);
  assert.match(v.errors[0].fix, /hiveTip/);
});

test('unknown ids are reported in tiebreakers, import maps, results, reserves, and value models', () => {
  const raw = biobuzzPack();
  raw.tiebreakers[2] = 'avg:count:tips';
  raw.importMap.ftcScout.tips = 'count:tip';
  raw.results[0].feeds = 'tip';
  raw.staging.reserve.perAchievement.id = 'tip';
  raw.valueModels[0].perPiece[0].factor = { per: 'threshold' };
  assert.deepEqual(errorPaths(raw), [
    'staging.reserve.perAchievement.id',
    'tiebreakers[2]',
    'results[0].feeds',
    'valueModels[0].perPiece[0].factor.per',
    'importMap.ftcScout.tips',
  ]);
});

test('negative points fail with the points path', () => {
  const raw = biobuzzPack();
  raw.achievements[2].points.auto = -20;
  const v = validateSeason(raw);
  assert.deepEqual(v.errors.map((e) => e.path), ['achievements[2].points.auto']);
  assert.match(v.errors[0].fix, /0 or more/);
});

test('a missing period fails with the periods path', () => {
  const noTeleop = biobuzzPack();
  noTeleop.periods = noTeleop.periods.filter((p) => p.id !== 'teleop');
  noTeleop.cues = [];
  noTeleop.achievements.find((a) => a.id === 'flower').unlock = { phase: 'auto', remainingS: 10 };
  assert.deepEqual(errorPaths(noTeleop), ['periods']);
  assert.match(validateSeason(noTeleop).errors[0].message, /TELEOP/);

  const noPeriods = biobuzzPack();
  delete noPeriods.periods;
  assert.ok(errorPaths(noPeriods).includes('periods'));

  const noAuto = biobuzzPack();
  noAuto.periods = noAuto.periods.filter((p) => p.id === 'teleop');
  assert.ok(errorPaths(noAuto).includes('periods'));
  assert.match(validateSeason(noAuto).errors.find((e) => e.path === 'periods').message, /AUTO/);
});

test('periods out of order and cue or unlock references are checked', () => {
  const raw = biobuzzPack();
  raw.periods.reverse();
  assert.deepEqual(errorPaths(raw), ['periods[1]']);

  const cue = biobuzzPack();
  cue.cues[0].phase = 'endgame';
  cue.cues[1].remainingS = 200;
  assert.deepEqual(errorPaths(cue), ['cues[0].phase', 'cues[1].remainingS']);

  const zero = biobuzzPack();
  zero.periods[1].seconds = 0;
  assert.deepEqual(errorPaths(zero), ['periods[1].seconds']);
});

test('an unknown format major is refused with a plain message, before anything else', () => {
  const raw = biobuzzPack();
  raw.format = 'kinetic.season/2';
  delete raw.periods;
  const v = validateSeason(raw);
  assert.equal(v.pack, null);
  assert.equal(v.errors.length, 1);
  assert.equal(v.errors[0].path, 'format');
  assert.match(v.errors[0].message, /format 2/);
  assert.match(v.errors[0].fix, /Update Kinetic/);

  assert.deepEqual(errorPaths({ ...biobuzzPack(), format: 'something/1' }), ['format']);
  const missing = biobuzzPack();
  delete missing.format;
  assert.deepEqual(errorPaths(missing), ['format']);
  assert.deepEqual(errorPaths('not a pack'), ['']);
  assert.deepEqual(errorPaths(null), ['']);
});

test('optional tagLayout and minVersions validate when present', () => {
  const raw = biobuzzPack();
  raw.minVersions = { sdk: '11.0', rcApp: '11.0', hubFirmware: '1.8.2', rule: 'R710' };
  ok(raw);
  const absent = biobuzzPack();
  delete absent.tagLayout;
  ok(absent);
  const bad = biobuzzPack();
  bad.minVersions = { sdk: 11 };
  bad.tagLayout = '';
  assert.deepEqual(errorPaths(bad), ['tagLayout', 'minVersions.sdk']);
});

test('ids: duplicates, reserved metric names, and bad characters are refused', () => {
  const dup = biobuzzPack();
  dup.achievements.push({ ...dup.achievements[0] });
  assert.deepEqual(errorPaths(dup), ['achievements[6].id']);

  const reserved = biobuzzPack();
  reserved.achievements[5].id = 'total';
  reserved.valueModels[2].perPiece[0].achievement = 'total';
  assert.ok(errorPaths(reserved).includes('achievements[5].id'));

  const chars = biobuzzPack();
  chars.id = 'FTC 2026';
  chars.elements.push({ id: 'honey:gold', label: 'Honey', colorName: 'gold' });
  assert.deepEqual(errorPaths(chars), ['id', 'elements[2].id']);
});

test('element refs: variants need an owned element', () => {
  const raw = biobuzzPack();
  raw.staging.startInZones[0].element = 'pollen:red';
  raw.staging.preload.element = 'honey';
  assert.deepEqual(errorPaths(raw), ['staging.preload.element', 'staging.startInZones[0].element']);
  assert.deepEqual(parseElementRef('nectar:blue'), { element: 'nectar', alliance: 'blue' });
  assert.deepEqual(parseElementRef('pollen'), { element: 'pollen', alliance: null });
  assert.equal(parseElementRef('nectar:green'), null);
});

test('input-specific blocks are required and checked', () => {
  const stack = biobuzzPack();
  delete stack.achievements[4].stack;
  assert.deepEqual(errorPaths(stack), ['achievements[4].stack']);

  const names = biobuzzPack();
  names.achievements[4].stack.names.pop();
  names.achievements[4].stack.owner.element = 'pollen';
  assert.deepEqual(errorPaths(names), ['achievements[4].stack.names', 'achievements[4].stack.owner.element']);

  const levels = decodePack();
  levels.achievements[5].allianceBonus.when.allRobots = 'deep';
  assert.deepEqual(errorPaths(levels), ['achievements[5].allianceBonus.when.allRobots']);

  const pattern = decodePack();
  pattern.achievements[4].pattern.setup = 'motive';
  assert.deepEqual(errorPaths(pattern), ['achievements[4].pattern.setup']);

  const noPattern = decodePack();
  delete noPattern.matchSetup[0].choices[1].pattern;
  assert.deepEqual(errorPaths(noPattern), ['achievements[4].pattern.setup']);

  const input = biobuzzPack();
  input.achievements[0].input = 'switch';
  input.achievements[0].assess = ['endOfAuto', 'sometime'];
  assert.deepEqual(errorPaths(input), ['achievements[0].input', 'achievements[0].assess[1]']);
});

test('ranking points: metrics, thresholds, and tiers', () => {
  const raw = biobuzzPack();
  raw.rankingPoints[0].metric = 'avg:points:leave+park';
  raw.rankingPoints[1].metric = 'rankingScore';
  delete raw.rankingPoints[2].threshold;
  raw.rankingPoints[3].threshold = { default: 1 };
  assert.deepEqual(errorPaths(raw), ['rankingPoints[0].metric', 'rankingPoints[1].metric', 'rankingPoints[2].threshold', 'rankingPoints[3].threshold']);

  const random = biobuzzPack();
  random.tiebreakers = ['random', 'rankingScore'];
  assert.deepEqual(errorPaths(random), ['tiebreakers[0]']);
});

test("rule headlines stay short (Kinetic's own words) and roles are unique", () => {
  const raw = biobuzzPack();
  raw.rules[0].headline = 'One two three four five six seven eight nine ten eleven twelve thirteen';
  raw.rules[10].role = 'wireless';
  const v = validateSeason(raw);
  assert.deepEqual(v.errors.map((e) => e.path), ['rules[0].headline', 'rules[11].role']);
  assert.match(v.errors[0].message, /13 words/);
});

test('an unknown rule check kind loads with a warning; known kinds are checked', () => {
  const raw = biobuzzPack();
  raw.rules[0].check = { kind: 'zoneTime', remainingS: 20 };
  const v = ok(raw);
  assert.deepEqual(v.warnings.map((w) => w.path), ['rules[0].check.kind']);

  const bad = biobuzzPack();
  bad.rules[2].check.max = -1;
  bad.rules[6].check.in = [18, 18];
  bad.rules[4].check.notBefore = { remainingS: 60, phase: 'endgame' };
  assert.deepEqual(errorPaths(bad), ['rules[2].check.max', 'rules[4].check.notBefore.phase', 'rules[6].check.in']);
});

test('launch rules name achievements and zone refs', () => {
  const raw = ultimateGoalPack();
  raw.launch.rules[0].areas = ['Launch Zone'];
  raw.launch.rules[0].achievements = ['ultra'];
  raw.launch.rules[1].illegal.foul = 'yellow';
  assert.deepEqual(errorPaths(raw), ['launch.rules[0].achievements[0]', 'launch.rules[0].areas[0]', 'launch.rules[1].illegal.foul']);
});

test('dates and alliances', () => {
  const raw = biobuzzPack();
  raw.activeFrom = '2026-13-01';
  raw.source.checkedOn = 'Dec 2';
  raw.alliances = ['red', 'green'];
  assert.deepEqual(errorPaths(raw), ['activeFrom', 'source.checkedOn', 'alliances']);
  const order = biobuzzPack();
  order.activeTo = '2026-01-01';
  assert.deepEqual(errorPaths(order), ['activeTo']);
});

test('match setup accepts plain text choices', () => {
  const raw = decodePack();
  raw.matchSetup.push({ id: 'side', label: 'Start side', choices: ['near', 'far'] });
  const { pack } = ok(raw);
  assert.deepEqual(pack.matchSetup[1].choices, [{ id: 'near', label: 'near' }, { id: 'far', label: 'far' }]);
});

test('metric grammar', () => {
  assert.deepEqual(parseMetric('count:hiveTip'), { ok: true, metric: { kind: 'count', achievements: ['hiveTip'], period: null } });
  assert.deepEqual(parseMetric('count:hiveTip@auto'), { ok: true, metric: { kind: 'count', achievements: ['hiveTip'], period: 'auto' } });
  assert.deepEqual(parseMetric('count:classified+overflow'), { ok: true, metric: { kind: 'count', achievements: ['classified', 'overflow'], period: null } });
  assert.deepEqual(parseMetric('points:leave+park'), { ok: true, metric: { kind: 'points', achievements: ['leave', 'park'], period: null } });
  assert.deepEqual(parseMetric('points:park@teleop'), { ok: true, metric: { kind: 'points', achievements: ['park'], period: 'teleop' } });
  for (const part of ['auto', 'teleop', 'noFouls', 'foulsReceived', 'foulsCommitted', 'total']) {
    assert.deepEqual(parseMetric(`points:${part}`), { ok: true, metric: { kind: 'pointsPart', part } });
  }
  assert.deepEqual(parseMetric('rankingScore'), { ok: true, metric: { kind: 'rankingScore' } });
  assert.deepEqual(parseMetric('random'), { ok: true, metric: { kind: 'random' } });
  const avg = parseMetric('avg:points:noFouls');
  assert.equal(avg.ok, true);
  assert.equal(avg.metric.kind, 'avg');
  assert.equal(avg.metric.inner, 'points:noFouls');
  assert.deepEqual(avg.metric.of, { kind: 'pointsPart', part: 'noFouls' });
  for (const bad of ['', 'count:', 'count:hive tip', 'count:a@endgame', 'points:a++b', 'avg:avg:points:total', 'avg:random', 'score', 'points:2x']) {
    assert.equal(parseMetric(bad).ok, false, bad);
  }
  // Messages list the allowed forms with the Oxford comma.
  assert.match(parseMetric('points:2x').error, /points:<id>, points:<id>\+<id>, points:<id>@auto, or points:auto\|teleop/);
  assert.match(parseMetric('count:a@endgame').error, /count:<id>, count:<id>\+<id>, or count:<id>@auto\.$/);
});

test('zone ref grammar and alliance resolution', () => {
  assert.deepEqual(parseZoneRef('loading.red'), { base: 'loading', alliance: 'red' });
  assert.deepEqual(parseZoneRef('perimeter'), { base: 'perimeter', alliance: null });
  assert.deepEqual(parseZoneRef('half.own'), { base: 'half', alliance: 'own' });
  assert.equal(parseZoneRef('Loading Zone'), null);
  assert.equal(isZoneRef('launch.near'), true);
  assert.equal(isZoneRef(3), false);
  assert.equal(resolveZoneRef('half.own', 'red'), 'half.red');
  assert.equal(resolveZoneRef('half.opponent', 'red'), 'half.blue');
  assert.equal(resolveZoneRef('loading.blue', 'red'), 'loading.blue');
  assert.equal(resolveZoneRef('perimeter', 'blue'), 'perimeter');
  assert.equal(resolveZoneRef('bad zone', 'blue'), null);
});

test('seasonTiming(null) is today: 30, 0, 120, and Endgame at 20 s', () => {
  const t = seasonTiming(null);
  assert.equal(t, NO_SEASON_TIMING);
  assert.equal(t.autoS, 30);
  assert.equal(t.transitionS, 0);
  assert.equal(t.teleopS, 120);
  assert.equal(t.totalS, 150);
  assert.equal(t.cues.length, 1);
  const eg = endgameCue(t);
  assert.equal(eg.label, 'Endgame');
  assert.equal(eg.remainingS, 20);
  assert.equal(eg.phase, 'teleop');
  assert.equal(eg.atS, 130);
  assert.ok(Object.isFrozen(t) && Object.isFrozen(t.cues));
  assert.equal(seasonTiming(undefined), NO_SEASON_TIMING);
});

test('seasonTiming(pack) reads periods and cues from the pack', () => {
  const { pack } = ok(biobuzzPack());
  const t = seasonTiming(pack);
  assert.equal(t.autoS, 30);
  assert.equal(t.transitionS, 8);
  assert.equal(t.teleopS, 120);
  assert.equal(t.totalS, 158);
  assert.deepEqual(t.periods.map((p) => [p.id, p.kind, p.startS, p.endS]), [
    ['auto', 'auto', 0, 30],
    ['transition', 'transition', 30, 38],
    ['teleop', 'teleop', 38, 158],
  ]);
  assert.deepEqual(t.cues.map((c) => [c.id, c.atS, c.kind]), [['flowerUnlock', 98, 'teleop'], ['final20', 138, 'teleop']]);
  assert.equal(endgameCue(t).label, 'Final 20 seconds');
  assert.equal(seasonTiming(pack), t, 'cached per pack');

  const ug = seasonTiming(ok(ultimateGoalPack()).pack);
  assert.equal(endgameCue(ug).remainingS, 30);
});

test('periodKind', () => {
  assert.equal(periodKind({ driverControl: false }), 'auto');
  assert.equal(periodKind({ driverControl: false, scoring: 'penalized' }), 'transition');
  assert.equal(periodKind({ driverControl: true }), 'teleop');
});

test('generic results are today\'s shot-log set', () => {
  assert.deepEqual(GENERIC_RESULTS.map((r) => r.id), ['score', 'high', 'low', 'miss']);
  assert.deepEqual(GENERIC_RESULTS.map((r) => r.hit), [true, false, false, false]);
  assert.equal(resultsFor(null), GENERIC_RESULTS);
  const { pack } = ok(biobuzzPack());
  assert.deepEqual(resultsFor(pack).map((r) => r.id), ['intoCell', 'bouncedOut', 'missedHive', 'wrongCell']);
  assert.equal(resultsFor(ok(decodePack()).pack), GENERIC_RESULTS);
});

test('source line', () => {
  const { pack } = ok(biobuzzPack());
  assert.equal(sourceLine(pack), 'Rules from Competition Manual TU11 (checked 2026-12-02)');
});
