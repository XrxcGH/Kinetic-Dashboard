// Season store tests: the automatic pack by date, the project > choice >
// automatic order, "None", packs with errors never active, params over defaults, staleness, the Score Calculator
// link, the Match timer's endgame, and Import pack / Remove (the browser fallback in localStorage).  Synthetic packs
// from ./packs.mjs; src/lib/season.ts is loaded as it is through ./seasonHooks.mjs.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './seasonHooks.mjs';
import { biobuzzPack, decodePack, ultimateGoalPack } from './packs.mjs';

const S = await import('../../src/lib/season.ts');
const { NO_SEASON_TIMING, seasonTiming } = await import('../../shared/season.ts');
const { setAppSetting, flushAppSettings } = await import('../../src/lib/appSettings.ts');

const entry = (raw, origin = 'imported') => S.makeEntry(raw, JSON.stringify(raw), origin, 'file');
const shippedEntries = () => [entry(biobuzzPack(), 'shipped'), entry(decodePack(), 'shipped'), entry(ultimateGoalPack(), 'shipped')];
const pick = (over = {}) => S.pickActiveSeason({ shipped: shippedEntries(), imported: [], choice: undefined, project: null, today: '2026-12-02', ...over });

test('the shipped BIOBUZZ pack validates and is the automatic pack for its season', () => {
  const shipped = S.useSeason.getState().shipped;
  assert.equal(shipped.length, 1);
  assert.equal(shipped[0].id, 'ftc-2026-biobuzz');
  assert.deepEqual(shipped[0].errors, []);
  assert.equal(shipped[0].origin, 'shipped');
  assert.equal(shipped[0].label, 'BIOBUZZ 2026-27');
  assert.equal(S.defaultPackId(shipped, '2026-12-02'), 'ftc-2026-biobuzz');
  assert.equal(S.defaultPackId(shipped, '2031-01-01'), 'ftc-2026-biobuzz', 'the newest pack after its season');
  assert.equal(JSON.parse(S.seasonExportText(shipped[0])).id, 'ftc-2026-biobuzz', 'Export pack saves the JSON');
});

test('the tag layout of a season: its own, else its field\'s, else none; no pack means the current field', () => {
  const layout = (over) => S.seasonTagLayoutId({ ...biobuzzPack(), ...over });
  assert.equal(layout({ tagLayout: 'decode' }), 'decode');
  assert.equal(layout({ tagLayout: 'unknown', fieldPreset: 'biobuzz-2026' }), 'biobuzz');
  assert.equal(layout({ tagLayout: undefined, fieldPreset: 'unknown' }), undefined);
  assert.equal(layout({ tagLayout: undefined, fieldPreset: undefined }), undefined);
  assert.equal(S.seasonTagLayoutId(null), 'biobuzz');
  // the 3D Field gives the drawing it shows
  assert.equal(S.seasonTagLayoutId({ ...biobuzzPack(), tagLayout: undefined }, 'biobuzz-2026'), 'biobuzz');
  assert.equal(S.seasonTagLayoutId(null, 'plain'), undefined);
});

test('the automatic pack: the one whose dates hold today, else the newest', () => {
  const shipped = shippedEntries();
  assert.equal(S.defaultPackId(shipped, '2026-12-02'), 'ftc-2026-biobuzz');
  assert.equal(S.defaultPackId(shipped, '2025-10-15'), 'ftc-2025-decode');
  assert.equal(S.defaultPackId(shipped, '2026-08-31'), 'ftc-2025-decode', 'activeTo is inclusive');
  assert.equal(S.defaultPackId(shipped, '2026-09-01'), 'ftc-2026-biobuzz', 'activeFrom is inclusive');
  assert.equal(S.defaultPackId(shipped, '2019-01-01'), 'ftc-2026-biobuzz', 'no match: the newest');
  assert.equal(S.defaultPackId([], '2026-12-02'), null);
  const broken = biobuzzPack();
  broken.format = 'kinetic.season/2';
  assert.equal(S.defaultPackId([entry(broken, 'shipped')], '2026-12-02'), null, 'a pack with errors is never the default');
});

test("no season rules for today's date: said while the automatic pack is a fallback, and never about a chosen pack", () => {
  assert.equal(S.seasonGapText(pick(), '2026-12-02'), null);
  assert.equal(S.seasonGapText(pick({ today: '2027-08-31' }), '2027-08-31'), null, 'the last day');
  assert.equal(
    S.seasonGapText(pick({ today: '2028-10-01' }), '2028-10-01'),
    "No season rules cover today's date, so Kinetic uses BIOBUZZ 2026-27. Update Kinetic, or import a pack and choose it.",
  );
  assert.equal(S.seasonGapText(pick({ choice: 'ftc-2025-decode' }), '2028-10-01'), null);
  assert.equal(S.seasonGapText(pick({ choice: S.SEASON_NONE }), '2028-10-01'), null);
});

test('choice: automatic, a pack, None, and a choice that is gone', () => {
  const auto = pick();
  assert.equal(auto.source, 'automatic');
  assert.equal(auto.pack.id, 'ftc-2026-biobuzz');
  assert.equal(pick({ choice: 'ftc-2025-decode' }).pack.id, 'ftc-2025-decode');
  assert.equal(pick({ choice: 'ftc-2025-decode' }).source, 'choice');
  const none = pick({ choice: S.SEASON_NONE });
  assert.equal(none.pack, null);
  assert.equal(none.source, 'none');
  const gone = pick({ choice: 'ftc-2099-nothing' });
  assert.equal(gone.pack.id, 'ftc-2026-biobuzz');
  assert.equal(gone.choiceMissing, true);
  assert.equal(pick({ choice: 42 }).choiceMissing, false, 'only a string counts as a choice');
});

test('a pack with validation errors cannot be selected', () => {
  const bad = decodePack();
  bad.id = 'my-broken-pack';
  bad.periods = [];
  const e = entry(bad);
  assert.equal(e.pack, null);
  assert.ok(e.errors.length > 0);
  assert.equal(e.id, 'my-broken-pack');
  const a = pick({ imported: [e], choice: 'my-broken-pack' });
  assert.equal(a.pack.id, 'ftc-2026-biobuzz');
  assert.equal(a.choiceMissing, true);
});

test('an imported pack is chosen by id, and never shadows a shipped pack with the same id', () => {
  const mine = decodePack();
  mine.id = 'team-practice-pack';
  assert.equal(pick({ imported: [entry(mine)], choice: 'team-practice-pack' }).pack.id, 'team-practice-pack');
  const twin = decodePack();
  twin.id = 'ftc-2026-biobuzz';
  const p = pick({ imported: [entry(twin)], choice: 'ftc-2026-biobuzz' }).pack;
  assert.equal(p.name, 'BIOBUZZ', 'the shipped pack wins');
});

test('kinetic.project.json season wins over the choice; none and a missing pack', () => {
  const project = (season) => ({ dir: 'C:/team', season, fieldPreset: null });
  const a = pick({ choice: S.SEASON_NONE, project: project('ftc-2025-decode') });
  assert.equal(a.pack.id, 'ftc-2025-decode');
  assert.equal(a.source, 'project');
  assert.equal(a.projectSeason, 'ftc-2025-decode');
  const n = pick({ choice: 'ftc-2025-decode', project: project('none') });
  assert.equal(n.pack, null);
  assert.equal(n.source, 'project');
  const m = pick({ choice: 'ftc-2025-decode', project: project('ftc-2099-nothing') });
  assert.equal(m.pack.id, 'ftc-2025-decode', 'falls back to the choice');
  assert.equal(m.projectMissing, true);
  assert.equal(pick({ project: project(null) }).source, 'automatic');
});

test('readProjectSeason reads the season and fieldPreset keys and nothing else', () => {
  assert.deepEqual(S.readProjectSeason('{"version":1,"season":" ftc-2026-biobuzz ","fieldPreset":"biobuzz-2026"}', 'D'), {
    dir: 'D',
    season: 'ftc-2026-biobuzz',
    fieldPreset: 'biobuzz-2026',
  });
  assert.deepEqual(S.readProjectSeason('{"season":3}', 'D'), { dir: 'D', season: null, fieldPreset: null });
  assert.deepEqual(S.readProjectSeason('{broken', 'D'), { dir: 'D', season: null, fieldPreset: null });
  assert.deepEqual(S.readProjectSeason(null, 'D'), { dir: 'D', season: null, fieldPreset: null });
  assert.deepEqual(S.readProjectSeason('[1]', 'D'), { dir: 'D', season: null, fieldPreset: null });
});

test('"None" and BIOBUZZ give every timing call site today\'s numbers', () => {
  const none = seasonTiming(pick({ choice: 'none' }).pack);
  assert.equal(none, NO_SEASON_TIMING);
  const bio = seasonTiming(pick().pack);
  for (const t of [none, bio]) {
    assert.equal(t.autoS, 30, 'OpMode Control auto-stop, Autos & Field countdown, and the Auto Builder AUTO limit');
    assert.equal(t.teleopS, 120, 'Match timer TeleOp');
    assert.deepEqual({ ...S.matchTimerEndgame(t), label: undefined }, { seconds: 20, label: undefined }, 'Match timer endgame at 20 s left');
  }
  assert.equal(S.matchTimerEndgame(none).label, 'Endgame');
  assert.equal(S.matchTimerEndgame(bio).label, 'Final 20 seconds', 'the pack\'s style: endgame cue');
  const noCue = ultimateGoalPack();
  noCue.cues = [];
  assert.equal(S.matchTimerEndgame(seasonTiming(entry(noCue).pack)), null);
  assert.equal(S.secondsLabel(30), '30 s');
  assert.equal(S.secondsLabel(7.5), '7.5 s');
  assert.equal(S.secondsWords(30), '30 seconds');
  assert.equal(S.secondsWords(1), '1 second');
});

test('params: stored team values over the pack defaults', () => {
  const pack = entry(biobuzzPack()).pack;
  const ids = pack.params.map((p) => p.id);
  assert.ok(ids.length > 0);
  const defaults = S.mergeSeasonParams(pack, undefined);
  assert.deepEqual(Object.keys(defaults), ids);
  for (const p of pack.params) assert.equal(defaults[p.id], p.default);
  const merged = S.mergeSeasonParams(pack, { [ids[0]]: 7, stranger: 3, [ids[1] ?? 'x']: 'nine' });
  assert.equal(merged[ids[0]], 7);
  assert.equal('stranger' in merged, false);
  if (ids[1]) assert.equal(merged[ids[1]], pack.params[1].default, 'a non-number is ignored');
  assert.deepEqual(S.mergeSeasonParams(null, { a: 1 }), {});
  assert.equal(S.seasonParamsKey('ftc-2026-biobuzz'), 'season.params.ftc-2026-biobuzz');
});

test('staleness after 14 days, the hint, and the Score Calculator link', () => {
  const pack = entry(biobuzzPack()).pack;
  assert.equal(S.daysBetween('2026-12-02', '2026-12-16'), 14);
  assert.equal(S.isSeasonStale(pack, '2026-12-16'), false);
  assert.equal(S.isSeasonStale(pack, '2026-12-17'), true);
  assert.equal(S.isSeasonStale(pack, '2026-11-01'), false);
  assert.equal(S.staleHint(pack), 'Team Updates come out weekly. Check the manual for changes since TU11.');
  assert.equal(S.scoreCalculatorUrl(pack), 'https://event-portal.firstinspires.org/ftc/2027/scoreCalculator');
  const plain = entry(ultimateGoalPack()).pack;
  if (plain.seasonIds?.eventPortal === undefined) assert.equal(S.scoreCalculatorUrl(plain), null);
  assert.match(S.todayIso(new Date(2026, 0, 5)), /^2026-01-05$/);
});

test('Import pack: bad JSON, errors with paths and fixes, and a shipped id are refused', () => {
  const json = S.checkSeasonImport('{ not json', 'x');
  assert.equal(json.entry.pack, null);
  assert.equal(json.entry.errors[0].path, '');
  assert.ok(json.entry.errors[0].fix);

  const future = decodePack();
  future.format = 'kinetic.season/9';
  const f = S.checkSeasonImport(JSON.stringify(future));
  assert.equal(f.entry.pack, null);
  assert.equal(f.entry.errors[0].path, 'format');
  assert.match(f.entry.errors[0].fix, /Update Kinetic/);

  const broken = decodePack();
  broken.id = 'team-broken';
  broken.periods = [];
  const b = S.checkSeasonImport(JSON.stringify(broken));
  assert.equal(b.entry.pack, null);
  for (const e of b.entry.errors) {
    assert.equal(typeof e.path, 'string');
    assert.ok(e.message && e.fix, 'every error has a message and a fix');
  }

  const shippedId = S.checkSeasonImport(JSON.stringify(biobuzzPack()));
  assert.equal(shippedId.conflict, 'shipped');
  assert.equal(shippedId.entry.pack, null);
  assert.equal(shippedId.entry.errors[0].path, 'id');
});

test('Import pack, choose it, and remove it (browser fallback in localStorage)', async () => {
  await S.loadImportedSeasons(true);
  assert.deepEqual(S.useSeason.getState().imported, []);
  const mine = decodePack();
  mine.id = 'team-practice-pack';
  const text = JSON.stringify(mine, null, 2);
  const check = S.checkSeasonImport(text, 'team-practice-pack');
  assert.equal(check.conflict, null);
  assert.ok(check.entry.pack);
  await S.saveImportedSeason(check.entry);
  assert.equal(JSON.parse(localStorage.getItem(S.SEASON_LS_KEY))['team-practice-pack'], text);
  const imported = S.useSeason.getState().imported;
  assert.equal(imported.length, 1);
  assert.equal(imported[0].pack.id, 'team-practice-pack');
  assert.equal(S.seasonExportText(imported[0]), text, 'Export pack saves the file as imported');
  assert.equal(S.checkSeasonImport(text).conflict, 'imported', 'a second import replaces it');

  await S.setSeasonChoice('team-practice-pack');
  assert.equal(S.activeSeason().pack.id, 'team-practice-pack');
  assert.equal(S.getSeasonTiming(), seasonTiming(S.activeSeason().pack));

  await S.setSeasonChoice(S.SEASON_NONE);
  assert.equal(S.getSeasonTiming(), NO_SEASON_TIMING, '"None" is today\'s timing');

  await S.setSeasonChoice('team-practice-pack');
  await S.removeImportedSeason(S.useSeason.getState().imported[0]);
  assert.deepEqual(S.useSeason.getState().imported, []);
  assert.equal(S.activeSeason().source, 'automatic', 'a choice that named the removed pack goes back to automatic');
  assert.deepEqual(JSON.parse(localStorage.getItem(S.SEASON_LS_KEY)), {});
  await assert.rejects(S.saveImportedSeason(S.checkSeasonImport('{').entry), /errors/);
});

test('Remove finds a pack stored under another name, and removes a pack with errors', async () => {
  const mine = decodePack();
  mine.id = 'team-renamed-pack';
  const broken = decodePack();
  broken.id = 'team-broken-pack';
  broken.periods = [];
  localStorage.setItem(S.SEASON_LS_KEY, JSON.stringify({ 'hand-copied': JSON.stringify(mine), 'old-broken': JSON.stringify(broken) }));
  await S.loadImportedSeasons(true);
  const [renamed, bad] = S.useSeason.getState().imported;
  assert.deepEqual([renamed.id, renamed.file, !!renamed.pack], ['team-renamed-pack', 'hand-copied', true]);
  assert.deepEqual([bad.id, bad.file, bad.pack], ['team-broken-pack', 'old-broken', null]);
  await S.removeImportedSeason(bad);
  await S.removeImportedSeason(renamed);
  assert.deepEqual(S.useSeason.getState().imported, []);
  assert.deepEqual(JSON.parse(localStorage.getItem(S.SEASON_LS_KEY)), {});
});

test('activeSeason() uses the project season only for the project folder in the settings', async () => {
  await S.setSeasonChoice(null);
  S.useSeason.setState({ project: { dir: 'C:/team-a', season: 'none', fieldPreset: null } });
  await setAppSetting('projectDir', 'C:/team-b');
  assert.equal(S.activeSeason().source, 'automatic');
  await setAppSetting('projectDir', 'C:/team-a');
  assert.equal(S.activeSeason().source, 'project');
  assert.equal(S.activeSeason().pack, null);
  await setAppSetting('projectDir', undefined);
  S.useSeason.setState({ project: null });
  await flushAppSettings();
});
