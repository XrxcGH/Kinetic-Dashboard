// Season packs on the FRC branch (item 12 plan P4, P12, P22): the active pack is chosen only from the active program's
// packs (FTC until the program switch), `seasonIds` takes keys this version does not use with a note, and packs carry
// `units`, `frame`, and event `tiers`, with `minVersions`, the endgame cue, and the alliance message checked per program.
// BIOBUZZ behaves as before.  Synthetic packs only (numbers are test values, not game truth); no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../practice/seasonHooks.mjs';
import { biobuzzPack, decodePack } from '../practice/packs.mjs';

const S = await import('../../src/lib/season.ts');
const { EVENT_TIERS, packFrame, packUnits, rpThresholdFor, seasonTiming, tierValue, validateSeason } = await import('../../shared/season.ts');

const shippedRaw = () => JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'));
const entry = (raw, origin = 'imported') => S.makeEntry(raw, JSON.stringify(raw), origin, 'file');

/** A synthetic pack of another program, built from the BIOBUZZ test copy (dates cover every test day). */
function otherProgramPack(over = {}) {
  return {
    ...biobuzzPack(),
    id: 'frc-test-pack',
    name: 'Test game',
    program: 'FRC',
    robotsPerAlliance: 3,
    activeFrom: '2026-01-01',
    activeTo: '2031-12-31',
    units: 'm',
    frame: 'wpilib-blue',
    fieldPreset: undefined,
    launch: { rules: [] },
    staging: undefined,
    ...over,
  };
}

const messages = (list) => list.map((e) => `${e.path}: ${e.message}`);
const PROGRAM_NOTE = (program) => `program: This version of Kinetic knows the FTC program only, so a pack for "${program}" can be imported but never becomes active.`;

// ------------------------------------------------------------------------------------------------ P4

test('P4: a pack of another program is never the automatic pack while FTC is active', () => {
  const frc = entry(otherProgramPack(), 'shipped');
  assert.deepEqual(frc.errors, []);
  assert.ok(frc.pack, 'the other program pack is valid');
  const shipped = [entry(biobuzzPack(), 'shipped'), frc];
  // its dates hold today and it starts later than BIOBUZZ, so without the program filter it would win
  assert.equal(S.defaultPackId(shipped, '2026-12-02'), 'ftc-2026-biobuzz');
  assert.equal(S.defaultPackId([frc], '2026-12-02'), null, 'no FTC pack: no automatic pack');
  assert.equal(S.defaultPackId(shipped, '2026-12-02', 'frc'), 'frc-test-pack', 'the filter follows the program it is given');
});

test('P4: a choice or a project that names another program\'s pack falls back like a missing pack', () => {
  const shipped = [entry(biobuzzPack(), 'shipped')];
  const imported = [entry(otherProgramPack())];
  const pick = (over = {}) => S.pickActiveSeason({ shipped, imported, choice: undefined, project: null, today: '2026-12-02', ...over });
  const chosen = pick({ choice: 'frc-test-pack' });
  assert.equal(chosen.pack.id, 'ftc-2026-biobuzz');
  assert.equal(chosen.source, 'automatic');
  assert.equal(chosen.choiceMissing, true);
  const project = pick({ project: { dir: 'C:/team', season: 'frc-test-pack', fieldPreset: null } });
  assert.equal(project.pack.id, 'ftc-2026-biobuzz');
  assert.equal(project.projectMissing, true);
  assert.equal(S.findPack('frc-test-pack', shipped, imported), null);
  assert.equal(S.findPack('frc-test-pack', shipped, imported, 'frc').id, 'frc-test-pack');
  assert.equal(pick({ choice: 'frc-test-pack', program: 'frc' }).pack.id, 'frc-test-pack');
  // the store's own pick (no program passed) is FTC
  assert.equal(S.SEASON_DEFAULT_PROGRAM, 'ftc');
  assert.equal(S.packIsForProgram({ program: 'FTC' }), true);
  assert.equal(S.packIsForProgram({ program: ' ftc ' }, 'FTC'), true);
  assert.equal(S.packIsForProgram({ program: 'FRC' }), false);
});

test('P4: the validator notes a pack whose program is unknown or not active, and names the known programs', () => {
  for (const program of ['FRC', ' frc ', 'VEX']) {
    const v = validateSeason(otherProgramPack({ program }));
    assert.deepEqual(v.errors, []);
    assert.ok(v.pack, `a "${program}" pack still validates`);
    assert.deepEqual(messages(v.warnings), [PROGRAM_NOTE(program.trim())]);
    assert.equal(v.warnings[0].fix, 'Use "program": "FTC" for a pack Kinetic can make active.');
  }
  for (const program of ['FTC', 'ftc', ' Ftc ']) {
    assert.deepEqual(validateSeason({ ...biobuzzPack(), program }).warnings, [], `"${program}" is known`);
  }
  const empty = validateSeason({ ...biobuzzPack(), program: ' ' });
  assert.equal(messages(empty.errors)[0], 'program: "program" must be non-empty text.');
  assert.deepEqual(empty.warnings, [], 'an empty program gets the text error, not the note');
});

test('P4: FTC picks are unchanged (choice, None, and the shipped pack)', () => {
  const shipped = [entry(biobuzzPack(), 'shipped'), entry(decodePack(), 'shipped')];
  const pick = (over = {}) => S.pickActiveSeason({ shipped, imported: [], choice: undefined, project: null, today: '2026-12-02', ...over });
  assert.equal(pick().pack.id, 'ftc-2026-biobuzz');
  assert.equal(pick({ choice: 'ftc-2025-decode' }).pack.id, 'ftc-2025-decode');
  assert.equal(pick({ choice: S.SEASON_NONE }).pack, null);
  assert.equal(S.useSeason.getState().shipped[0].id, 'ftc-2026-biobuzz');
});

// ------------------------------------------------------------------------------------------------ P12

test('P12: seasonIds takes keys this version does not use, with a note', () => {
  const raw = biobuzzPack();
  raw.seasonIds = { ...raw.seasonIds, tba: 2026, futureSource: 'x' };
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, []);
  assert.ok(v.pack, 'the pack validates');
  assert.equal(v.pack.seasonIds.tba, 2026, 'the key is kept');
  assert.equal(v.pack.seasonIds.futureSource, 'x');
  assert.deepEqual(messages(v.warnings), [
    'seasonIds.tba: This version of Kinetic keeps the season id "tba" but does not use it yet.',
    'seasonIds.futureSource: This version of Kinetic keeps the season id "futureSource" but does not use it yet.',
  ]);
  const bad = biobuzzPack();
  bad.seasonIds = { tba: { year: 2026 } };
  assert.deepEqual(messages(validateSeason(bad).errors), ['seasonIds.tba: "tba" must be a number or text.']);
  assert.deepEqual(validateSeason(biobuzzPack()).warnings, [], 'the FTC keys get no note');
});

// ------------------------------------------------------------------------------------------------ P22

test('P22: the shipped BIOBUZZ pack names inches and Pedro, and behaves as before', () => {
  const raw = shippedRaw();
  assert.equal(raw.units, 'in');
  assert.equal(raw.frame, 'pedro');
  assert.equal(raw.tiers, undefined, 'BIOBUZZ has no tiers');
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
  const old = shippedRaw();
  delete old.units;
  delete old.frame;
  const before = validateSeason(old).pack;
  assert.deepEqual(seasonTiming(v.pack), seasonTiming(before), 'same timing');
  assert.equal(packUnits(v.pack), 'in');
  assert.equal(packFrame(v.pack), 'pedro');
  assert.equal(packUnits(before), 'in', 'an FTC pack without units reads as inches');
  assert.equal(packFrame(before), 'pedro');
  // every ranking point threshold reads as the Practice page read it before: the tier's key, else default
  for (const rp of v.pack.rankingPoints) {
    for (const tier of EVENT_TIERS) {
      const t = rp.threshold;
      const legacy = !t ? null : tier !== 'default' && tier in t ? (t[tier] ?? null) : t.default;
      assert.equal(rpThresholdFor(rp, tier), legacy, `${rp.id} at ${tier}`);
    }
  }
});

test('P22: a tiered pack resolves each number per event tier', () => {
  const raw = otherProgramPack({
    tiers: { district: { label: 'Regional and district events' }, dcmp: { label: 'District championship' }, cmp: { label: 'Championship' } },
  });
  raw.rankingPoints = [
    { id: 'win', label: 'Win', rp: 3 },
    { id: 'bonusA', label: 'Bonus A', rp: 1, metric: 'points:total', threshold: { default: 100, byTier: { dcmp: 240, cmp: 360 } } },
    { id: 'bonusB', label: 'Bonus B', rp: 1, metric: 'points:total', threshold: { default: 50 } },
    { id: 'bonusC', label: 'Bonus C', rp: 1, metric: 'points:total', threshold: { default: 360, byTier: { cmp: null } } },
  ];
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, []);
  const [, a, b, c] = v.pack.rankingPoints;
  assert.deepEqual(['district', 'dcmp', 'cmp'].map((t) => rpThresholdFor(a, t)), [100, 240, 360]);
  assert.deepEqual(['district', 'dcmp', 'cmp'].map((t) => rpThresholdFor(b, t)), [50, 50, 50]);
  assert.deepEqual(['district', 'dcmp', 'cmp'].map((t) => rpThresholdFor(c, t)), [360, 360, null], 'null: not announced');
  assert.equal(rpThresholdFor(v.pack.rankingPoints[0], 'cmp'), null, 'no threshold');
  assert.equal(tierValue(7, 'cmp'), 7);
  assert.equal(tierValue({ default: 1, byTier: { cmp: 2 } }, 'cmp'), 2);
  assert.equal(tierValue({ default: 1, byTier: { cmp: 2 } }, 'district'), 1);
  assert.equal(tierValue(undefined, 'cmp'), null);
});

test('P22: tiers, units, and frame are checked', () => {
  const undeclared = otherProgramPack({ tiers: { district: { label: 'Districts' } } });
  undeclared.rankingPoints = [{ id: 'bonus', label: 'Bonus', rp: 1, metric: 'points:total', threshold: { default: 1, byTier: { cmp: 2 } } }];
  assert.deepEqual(messages(validateSeason(undeclared).errors), ['rankingPoints[0].threshold.byTier.cmp: "cmp" is not one of the pack\'s tiers.']);
  assert.deepEqual(messages(validateSeason(otherProgramPack({ tiers: { default: { label: 'Default' } } })).errors), ['tiers.default: The tier id "default" is not allowed.']);
  assert.deepEqual(messages(validateSeason(otherProgramPack({ tiers: { cmp: 'Championship' } })).errors), ['tiers.cmp: Tier "cmp" must be an object.']);
  // another program must name its units and frame; FTC may leave them out
  const bare = otherProgramPack();
  delete bare.units;
  delete bare.frame;
  assert.deepEqual(messages(validateSeason(bare).errors), ['units: "units" is missing.', 'frame: "frame" is missing.']);
  assert.deepEqual(validateSeason(biobuzzPack()).errors, []);
  assert.deepEqual(messages(validateSeason({ ...biobuzzPack(), frame: 'blue' }).errors), ['frame: "frame" is "blue", which is not a frame Kinetic knows.']);
  assert.deepEqual(messages(validateSeason({ ...biobuzzPack(), units: 'cm' }).errors), ['units: "units" is "cm", which is not allowed.']);
  assert.deepEqual(messages(validateSeason({ ...biobuzzPack(), units: 'm', frame: 'pedro' }).warnings), ['frame: The frame "pedro" is in inches, but the pack\'s units are meters.']);
});

test('P22: minVersions, the endgame cue, and the alliance message per program', () => {
  const ftc = biobuzzPack();
  ftc.minVersions = { sdk: '11.0', wpilib: '2027.1.1' };
  assert.deepEqual(messages(validateSeason(ftc).warnings), ['minVersions.wpilib: This version of Kinetic does not use the minimum "wpilib" for FTC packs.']);
  const frc = otherProgramPack({ minVersions: { wpilib: '2027.1.1', phoenix: '27.0.0' } });
  assert.deepEqual(messages(validateSeason(frc).warnings), [PROGRAM_NOTE('FRC')], 'another program names its own minimums');
  assert.deepEqual(messages(validateSeason(otherProgramPack({ minVersions: { wpilib: 2027 } })).errors), ['minVersions.wpilib: "wpilib" must be non-empty text.']);
  const twoEndgames = biobuzzPack();
  twoEndgames.cues = [...twoEndgames.cues, { id: 'last10', label: 'Last 10 seconds', phase: 'teleop', remainingS: 10, style: 'endgame' }];
  const v = validateSeason(twoEndgames);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(messages(v.warnings), ['cues[2].style: Cues "final20" and "last10" are both endgame cues; only the earlier one in the match starts the endgame.']);
  assert.equal(seasonTiming(v.pack).cues.find((c) => c.style === 'endgame').id, 'final20');
  assert.deepEqual(messages(validateSeason({ ...biobuzzPack(), alliances: ['red'] }).errors), ['alliances: FTC matches have a red and a blue alliance.']);
  assert.deepEqual(messages(validateSeason(otherProgramPack({ alliances: ['red'] })).errors), ['alliances: FRC matches have a red and a blue alliance.']);
});
