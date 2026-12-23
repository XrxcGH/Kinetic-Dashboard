// FTCScout import tests: requests and mapping through the season pack's
// importMap.ftcScout and seasonIds.ftcScout, on hand-made responses shaped like FTCScout's documented REST and GraphQL
// schemas (synthetic team numbers and values; nothing copied from FTCScout).  Covers GraphQL `errors` arriving with
// ok: true, missing and odd fields ("Not available"), an unknown season, QuickStats `eg` never read, offline and failed
// Refresh (the last data is kept), competition mode blocking Load, and the panel's wiring (idle until Load, one mount).
// No network: the fetcher is a fake standing in for native.stats.fetch.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { biobuzzPack } from './packs.mjs';

const F = await import('../../src/practice/ftcscout.ts');
const { metricLabel } = await import('../../src/practice/record.ts');

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const shipped = JSON.parse(read('shared/seasons/ftc-2026-biobuzz.season.json'));

/** Synthetic team numbers: obviously made up. */
const TEAM = '99999';
const OTHER = '88888';

/** A small pack with its own made-up map, including per-robot keys. */
function testPack() {
  const p = biobuzzPack();
  p.seasonIds = { ftcScout: 2026 };
  p.importMap = {
    ftcScout: {
      note: 'Synthetic map for tests.',
      autoParkPoints: 'points:park@auto',
      dcPoints: 'points:teleop',
      'autoLeave{robot}': 'count:leave@auto',
      'dcPark{robot}': 'count:park@teleop',
      'bad name': 'points:teleop',
      'two{robot}{robot}': 'points:teleop',
      notAMetric: 'banana',
    },
  };
  return p;
}

const ok = (data, extra = {}) => ({ ok: true, status: 200, data, fetchedAt: 1_000_000, fromCache: false, ...extra });
const offline = { ok: false, status: 0, data: null, fetchedAt: 2_000_000, fromCache: false, error: 'Could not reach FTCScout. Check the internet connection and try again.' };

const eventsBody = [
  { season: 2026, eventCode: 'SYNTH1', teamNumber: 99999, stats: { rank: 4, qualMatchesPlayed: 5, opr: { autoParkPoints: 3.25, dcPoints: 41 } } },
  { season: 2026, eventCode: 'SYNTH2', teamNumber: 99999, stats: null },
  { season: 2025, eventCode: 'OLDSEASON', stats: { opr: { autoParkPoints: 99 } } },
  { season: 2026, stats: { opr: {} } },
];
const quickBody = { season: 2026, number: 99999, tot: { value: 55.5, rank: 12 }, auto: { value: 10, rank: 30 }, dc: { value: 45.5, rank: 9 }, eg: { value: 7, rank: 1 }, count: 400 };
const matchesBody = {
  data: {
    teamByNumber: {
      matches: [
        {
          eventCode: 'SYNTH1',
          alliance: 'Red',
          station: 'Two',
          match: { matchNum: 3, tournamentLevel: 'Quals', scores: { __typename: 'MatchScores2026', red: { autoParkPoints: 6, dcPoints: 30, autoLeave1: false, autoLeave2: true, dcPark2: 'Full' }, blue: { autoParkPoints: 0 } } },
        },
        { eventCode: 'SYNTH1', alliance: 'Blue', station: 'One', match: { matchNum: 4, tournamentLevel: 'Quals', scores: { __typename: 'MatchScores2025', blue: { autoParkPoints: 9 } } } },
        { eventCode: 'SYNTH1', alliance: 'Green', station: null, match: null },
      ],
    },
  },
};

/** A fake stats.fetch: answers by route, records each request. */
function fakeFetcher(answers) {
  const calls = [];
  const fn = async (req) => {
    calls.push(req);
    const a = req.route === '/graphql' ? answers.matches : req.route.endsWith('/quick-stats') ? answers.quick : answers.events;
    if (a instanceof Error) throw a;
    return typeof a === 'function' ? a(req) : a;
  };
  fn.calls = calls;
  return fn;
}

test('the shipped BIOBUZZ pack: every importMap.ftcScout key is a field, the season comes from seasonIds', () => {
  const fields = F.scoutFields(shipped);
  const expected = Object.keys(shipped.importMap.ftcScout).filter((k) => k !== 'note');
  assert.deepEqual(fields.map((f) => f.field), expected, 'in the pack order, note left out');
  for (const f of fields) assert.equal(f.metric, shipped.importMap.ftcScout[f.field]);
  assert.equal(F.scoutSeason(shipped), shipped.seasonIds.ftcScout);
  assert.ok(fields.every((f) => !f.perRobot), 'the shipped pack maps no per-robot field yet');
});

test('the map: per-robot keys, bad names, two slots, and non-metrics', () => {
  const fields = F.scoutFields(testPack());
  assert.deepEqual(
    fields.map((f) => [f.field, f.perRobot]),
    [
      ['autoParkPoints', false],
      ['dcPoints', false],
      ['autoLeave{robot}', true],
      ['dcPark{robot}', true],
    ],
  );
  assert.deepEqual(F.scoutFields(null), []);
  assert.deepEqual(F.scoutFields({ ...testPack(), importMap: undefined }), []);
});

test('seasons: a number, a year as text, and unknown or odd values', () => {
  const p = testPack();
  assert.equal(F.scoutSeason(p), 2026);
  assert.equal(F.scoutSeason({ ...p, seasonIds: { ftcScout: '2027' } }), 2027);
  for (const bad of [undefined, null, 'next year', 26, 2026.5, '20261', {}]) assert.equal(F.scoutSeason({ ...p, seasonIds: { ftcScout: bad } }), null, String(bad));
  assert.equal(F.scoutSeason({ ...p, seasonIds: undefined }), null);
});

test('requests: the REST routes of §4.15, GraphQL only for match details, refresh passed on', () => {
  const r = F.scoutRequests(testPack(), ` #${TEAM} `);
  assert.ok(r.ok);
  const { events, quick, matches } = r.requests;
  assert.deepEqual(events, { source: 'ftcscout', route: `/rest/v1/teams/${TEAM}/events/2026` });
  assert.deepEqual(quick, { source: 'ftcscout', route: `/rest/v1/teams/${TEAM}/quick-stats`, query: { season: 2026 } });
  assert.equal(matches.route, '/graphql');
  assert.deepEqual(matches.graphql.variables, { number: 99999, season: 2026 });
  const q = matches.graphql.query;
  assert.match(q, /teamByNumber\(number: \$number\)/);
  assert.match(q, /matches\(season: \$season\)/);
  assert.match(q, /\.\.\. on MatchScores2026 \{ red \{ autoParkPoints dcPoints autoLeave1 autoLeave2 dcPark1 dcPark2 \} blue \{/);
  assert.ok(!q.includes('{robot}') && !q.includes('bad name') && !q.includes('notAMetric'));
  const again = F.scoutRequests(testPack(), TEAM, true);
  assert.ok(again.ok && again.requests.events.refresh && again.requests.quick.refresh && again.requests.matches.refresh);
  for (const req of [events, quick, matches]) assert.ok(!('refresh' in req), 'Load uses the saved copy');
});

test('requests: no pack, no season, and no team number say why; no fields means no GraphQL', () => {
  assert.deepEqual(F.scoutRequests(null, TEAM), { ok: false, reason: F.SCOUT_TEXT.noPack });
  assert.deepEqual(F.scoutRequests({ ...testPack(), seasonIds: {} }, TEAM), { ok: false, reason: F.SCOUT_TEXT.noSeason });
  for (const t of ['', '   ', 'none']) assert.deepEqual(F.scoutRequests(testPack(), t), { ok: false, reason: F.SCOUT_TEXT.noTeam });
  const r = F.scoutRequests({ ...testPack(), importMap: {} }, TEAM);
  assert.ok(r.ok);
  assert.equal(r.requests.matches, null);
});

test('Load is blocked in competition mode first, then outside the desktop app, then with nothing to ask', () => {
  const p = testPack();
  assert.equal(F.loadBlock({ pack: p, team: TEAM, competition: true, desktop: true }), F.SCOUT_TEXT.competition);
  assert.equal(F.loadBlock({ pack: null, team: '', competition: true, desktop: false }), F.SCOUT_TEXT.competition);
  assert.equal(F.loadBlock({ pack: p, team: TEAM, competition: false, desktop: false }), F.SCOUT_TEXT.desktop);
  assert.equal(F.loadBlock({ pack: null, team: TEAM, competition: false, desktop: true }), F.SCOUT_TEXT.noPack);
  assert.equal(F.loadBlock({ pack: p, team: '', competition: false, desktop: true }), F.SCOUT_TEXT.noTeam);
  assert.equal(F.loadBlock({ pack: p, team: TEAM, competition: false, desktop: true }), null);
  assert.match(F.SCOUT_TEXT.competition, /competition mode/);
});

test('REST events map through importMap; other seasons, missing codes, and missing stats are handled', () => {
  const fields = F.scoutFields(testPack());
  const r = F.mapEvents(eventsBody, fields, 2026);
  assert.ok(r.ok);
  assert.deepEqual(r.value.map((e) => e.eventCode), ['SYNTH1', 'SYNTH2'], 'the 2025 entry and the one with no code are left out');
  const [a, b] = r.value;
  assert.deepEqual(a.opr, [
    { field: 'autoParkPoints', metric: 'points:park@auto', value: 3.25 },
    { field: 'dcPoints', metric: 'points:teleop', value: 41 },
  ]);
  assert.equal(a.rank, 4);
  assert.equal(a.played, 5);
  assert.equal(a.hasStats, true);
  assert.equal(b.hasStats, false);
  assert.ok(b.opr.every((v) => v.value === null), 'no stats: Not available');
  assert.deepEqual(F.mapEvents({ not: 'a list' }, fields, 2026), { ok: false, error: F.SCOUT_TEXT.unreadable });
  assert.equal(F.defaultEvent(r.value).eventCode, 'SYNTH1', 'the last event with stats');
  assert.equal(F.defaultEvent([]), null);
});

test('REST events: a field the pack maps but FTCScout leaves out, or sends as text, is Not available', () => {
  const fields = F.scoutFields(shipped);
  const r = F.mapEvents([{ season: 2026, eventCode: 'SYNTH3', stats: { opr: { autoLeavePoints: 2, autoParkPoints: '3', tips: null } } }], fields, 2026);
  assert.ok(r.ok);
  const byField = Object.fromEntries(r.value[0].opr.map((v) => [v.field, v.value]));
  assert.equal(byField.autoLeavePoints, 2);
  assert.equal(byField.autoParkPoints, null, 'text is never read as a number');
  assert.equal(byField.tips, null);
  assert.equal(byField.totalPointsNp, null, 'missing');
  assert.equal(F.statText(byField.totalPointsNp), F.NOT_AVAILABLE);
  assert.equal(F.statText(3.25), '3.3');
  assert.equal(F.statText(41), '41');
});

test('QuickStats: total, AUTO, and TELEOP with ranks; eg is never read; another season is Not available', () => {
  const r = F.mapQuick(quickBody, 2026);
  assert.ok(r.ok);
  assert.deepEqual(r.value, { tot: { value: 55.5, rank: 12 }, auto: { value: 10, rank: 30 }, dc: { value: 45.5, rank: 9 }, count: 400 });
  assert.ok(!('eg' in r.value));
  const other = F.mapQuick({ ...quickBody, season: 2025 }, 2026);
  assert.ok(other.ok && other.value.tot.value === null && other.value.count === null);
  const partial = F.mapQuick({ season: 2026, tot: { value: 'lots' } }, 2026);
  assert.deepEqual(partial.value.tot, { value: null, rank: null });
  assert.deepEqual(F.mapQuick(null, 2026), { ok: false, error: F.SCOUT_TEXT.unreadable });
  assert.ok(!read('src/practice/ftcscout.ts').match(/\.eg\b|\['eg'\]/), 'eg is never read');
});

test('GraphQL: errors that arrive with ok: true are an error, not data', () => {
  const fields = F.scoutFields(testPack());
  const withErrors = { errors: [{ message: 'Cannot query field "autoLeave1" on type "MatchScores2026Alliance".' }], data: null };
  assert.deepEqual(F.mapMatches(withErrors, fields, 2026), { ok: false, error: F.SCOUT_TEXT.gqlErrors });
  const partial = { errors: [{ message: 'Something failed' }], data: matchesBody.data };
  assert.deepEqual(F.mapMatches(partial, fields, 2026), { ok: false, error: F.SCOUT_TEXT.gqlErrors }, 'partial data with errors is not shown');
  assert.deepEqual(F.mapMatches({ data: { teamByNumber: null } }, fields, 2026), { ok: false, error: F.SCOUT_TEXT.noTeamFound });
  assert.deepEqual(F.mapMatches({ data: {} }, fields, 2026), { ok: false, error: F.SCOUT_TEXT.unreadable });
  assert.deepEqual(F.mapMatches('nope', fields, 2026), { ok: false, error: F.SCOUT_TEXT.unreadable });
});

test('GraphQL: per-match values of the team alliance, per-robot fields at its station, others Not available', () => {
  const fields = F.scoutFields(testPack());
  const r = F.mapMatches(matchesBody, fields, 2026);
  assert.ok(r.ok);
  const [m1, m2, m3] = r.value;
  assert.deepEqual({ ...m1, values: undefined }, { eventCode: 'SYNTH1', matchNum: 3, level: 'Quals', alliance: 'red', station: 2, values: undefined });
  assert.deepEqual(
    m1.values.map((v) => [v.field, v.value]),
    [
      ['autoParkPoints', 6],
      ['dcPoints', 30],
      ['autoLeave{robot}', 1],
      ['dcPark{robot}', null],
    ],
    'station Two reads autoLeave2 (true is 1); a text park state is Not available',
  );
  assert.ok(m2.values.every((v) => v.value === null), 'scores typed for another season are Not available');
  assert.equal(m3.alliance, null);
  assert.equal(m3.station, null);
  assert.equal(m3.matchNum, null);
  assert.ok(m3.values.every((v) => v.value === null));
});

test('a Load: three requests at once, mapped, with the fetch time; no requests when there is nothing to ask', async () => {
  const fetcher = fakeFetcher({ events: ok(eventsBody, { fromCache: true, fetchedAt: 500 }), quick: ok(quickBody), matches: ok(matchesBody) });
  const r = await F.loadSeasonStats(fetcher, { pack: testPack(), team: TEAM });
  assert.ok(r.ok);
  assert.equal(fetcher.calls.length, 3);
  assert.ok(fetcher.calls.every((c) => c.source === 'ftcscout'));
  const s = r.stats;
  assert.equal(s.team, TEAM);
  assert.equal(s.season, 2026);
  assert.equal(s.events.value.length, 2);
  assert.equal(s.events.fromCache, true);
  assert.equal(s.quick.value.tot.value, 55.5);
  assert.equal(s.matches.value.length, 3);
  assert.equal(F.statsFetchedAt(s), 500, 'the oldest shown data');
  assert.deepEqual(F.statsErrors(s), []);
  assert.ok(F.statsHaveData(s));

  const none = fakeFetcher({});
  assert.deepEqual(await F.loadSeasonStats(none, { pack: testPack(), team: '' }), { ok: false, reason: F.SCOUT_TEXT.noTeam });
  assert.deepEqual(await F.loadSeasonStats(none, { pack: null, team: TEAM }), { ok: false, reason: F.SCOUT_TEXT.noPack });
  assert.deepEqual(await F.loadSeasonStats(none, { pack: { ...testPack(), seasonIds: {} }, team: TEAM }), { ok: false, reason: F.SCOUT_TEXT.noSeason });
  assert.equal(none.calls.length, 0);
});

test('offline: every part says so, nothing to show', async () => {
  const r = await F.loadSeasonStats(fakeFetcher({ events: offline, quick: offline, matches: offline }), { pack: testPack(), team: TEAM });
  assert.ok(r.ok);
  assert.ok(F.statsOffline(r.stats));
  assert.equal(F.statsHaveData(r.stats), false);
  assert.deepEqual(F.statsErrors(r.stats), [offline.error], 'the same sentence once');
  assert.equal(F.statsFetchedAt(r.stats), null);
  assert.equal(F.statsKept(r.stats), false, 'nothing kept on a first Load');
});

test('a failed Refresh keeps the last loaded data next to the error', async () => {
  const first = await F.loadSeasonStats(fakeFetcher({ events: ok(eventsBody), quick: ok(quickBody), matches: ok(matchesBody) }), { pack: testPack(), team: TEAM });
  const gqlErr = ok({ errors: [{ message: 'x' }] });
  const fetcher = fakeFetcher({ events: offline, quick: ok(quickBody, { fetchedAt: 3_000_000 }), matches: gqlErr });
  const r = await F.loadSeasonStats(fetcher, { pack: testPack(), team: TEAM, refresh: true, previous: first.stats });
  assert.ok(fetcher.calls.every((c) => c.refresh === true), 'Refresh skips the saved copy');
  const s = r.stats;
  assert.deepEqual(s.events.value, first.stats.events.value, 'events kept');
  assert.equal(s.events.fetchedAt, 1_000_000, 'with its old fetch time');
  assert.equal(s.events.error, offline.error);
  assert.equal(s.events.offline, true);
  assert.equal(s.quick.fetchedAt, 3_000_000, 'the part that worked is new');
  assert.deepEqual(s.matches.value, first.stats.matches.value, 'match details kept');
  assert.equal(s.matches.error, F.SCOUT_TEXT.gqlErrors);
  assert.equal(F.statsOffline(s), false, 'one part answered');
  assert.deepEqual(F.statsErrors(s), [offline.error, F.SCOUT_TEXT.gqlErrors]);
  assert.equal(F.statsFetchedAt(s), 1_000_000);
  assert.ok(F.statsKept(s), 'a failed part still shows its earlier data');
  assert.equal(F.statsKept(first.stats), false);

  const thrown = await F.loadSeasonStats(fakeFetcher({ events: new Error('bridge gone'), quick: ok(quickBody), matches: ok(matchesBody) }), {
    pack: testPack(),
    team: TEAM,
    previous: first.stats,
  });
  assert.equal(thrown.stats.events.error, F.SCOUT_TEXT.askFailed);
  assert.deepEqual(thrown.stats.events.value, first.stats.events.value);
});

test('data from another team or season is never kept as if it were this one', async () => {
  const first = await F.loadSeasonStats(fakeFetcher({ events: ok(eventsBody), quick: ok(quickBody), matches: ok(matchesBody) }), { pack: testPack(), team: TEAM });
  const r = await F.loadSeasonStats(fakeFetcher({ events: offline, quick: offline, matches: offline }), { pack: testPack(), team: OTHER, previous: first.stats });
  assert.equal(r.stats.team, OTHER);
  assert.equal(F.statsHaveData(r.stats), false);
  const p2027 = { ...testPack(), seasonIds: { ftcScout: 2027 } };
  const r2 = await F.loadSeasonStats(fakeFetcher({ events: offline, quick: offline, matches: offline }), { pack: p2027, team: TEAM, previous: first.stats });
  assert.equal(F.statsHaveData(r2.stats), false);
});

test('practice averages per mapped metric, null when practice has none', () => {
  const p = testPack();
  const fields = F.scoutFields(p);
  const part = (points) => ({ count: points ? 1 : 0, points });
  const res = (teleop, park) => ({
    teleop, auto: park, total: teleop + park, noFouls: teleop + park, foulsReceived: 0, foulsCommitted: 0, rankingScore: 0, rp: [],
    byAchievement: { park: { ...part(park), auto: part(park), teleop: part(0) } },
  });
  const avg = F.practiceAverages(p, [res(10, 3), res(20, 6)], fields);
  assert.equal(avg.get('points:teleop'), 15);
  assert.equal(avg.get('points:park@auto'), 4.5);
  assert.equal(F.practiceAverages(p, [{ teleop: 4 }], fields).get('points:park@auto'), null, 'a match without the achievement');
  assert.equal(F.practiceAverages(p, [], fields).get('points:teleop'), null);
});

test('HIVE points: FTCScout counts the pieces left in the CELL, so the row says so and practice adds them too', () => {
  const hive = F.scoutFields(shipped).find((f) => f.field === 'dcHivePoints');
  assert.equal(metricLabel(shipped, hive.metric), 'HIVE TIP and CELL leftovers (TELEOP) points');
  const teleop = (points) => ({ count: 1, points, auto: { count: 0, points: 0 }, teleop: { count: 1, points } });
  const avg = F.practiceAverages(shipped, [{ byAchievement: { hiveTip: teleop(20), cellLeftover: teleop(6) } }], [hive]);
  assert.equal(avg.get(hive.metric), 26);
});

test('the panel: idle until Load, Refresh, offline and error states, competition mode, credit, one mount each', () => {
  const panel = read('src/practice/StatsPanel.tsx');
  assert.match(panel, /useState\(false\)/, 'starts collapsed');
  const code = panel.replace(/^\s*\/\/.*$/gm, '');
  assert.equal((code.match(/native\.stats\.fetch/g) ?? []).length, 1, 'one call site');
  const load = panel.indexOf('const load = async');
  assert.ok(load > 0 && panel.indexOf('native.stats.fetch(') > load, 'fetched only inside load()');
  assert.ok(!/useEffect/.test(panel), 'no effect fetches on its own');
  assert.match(panel, /onClick=\{\(\) => void load\(false\)\} disabled=\{!!block \|\| busy\}/, 'Load, off with a reason');
  assert.match(panel, /void load\(true\)/, 'Refresh');
  assert.match(panel, /data-practice-stats-error=\{statsOffline\(stats\) \? 'offline' : 'error'\}/);
  assert.match(panel, /Still showing the numbers fetched/);
  assert.match(panel, /`Fetched \$\{fetchedWords\(fetchedAt\)\}/);
  assert.match(panel, /useRobot\(\(s\) => s\.competitionLocal\)/);
  assert.match(panel, /Data from FTCScout/);
  assert.match(panel, /openExternal\(FTCSCOUT_SITE/);
  assert.ok(!/https?:\/\/api\.ftcscout/.test(panel + read('src/practice/ftcscout.ts')), 'the renderer never names the API host');
  assert.ok(!/\bfetch\(/.test(read('src/practice/ftcscout.ts').replace(/fetcher\(/g, '')), 'no fetch of its own');
  assert.equal(F.FTCSCOUT_SITE, 'https://ftcscout.org');
  assert.match(panel, /data lags|updates after events/);
  assert.match(panel, /OPR is an estimate made from alliance scores/);
  const page = read('src/pages/PracticePage.tsx');
  assert.equal((page.match(/<StatsPanel /g) ?? []).length, 1);
  assert.match(page, /import \{ StatsPanel \} from '\.\.\/practice\/StatsPanel';/);
  const tab = read('src/pages/settings/ProjectTab.tsx');
  assert.equal((tab.match(/<PublicStatsCard \/>/g) ?? []).length, 1);
  const card = read('src/pages/settings/PublicStatsCard.tsx');
  assert.match(card, /usePublicStatsTeam\(\)/);
  assert.ok(!/native\.stats\.fetch/.test(card), 'the card fetches nothing');
});
