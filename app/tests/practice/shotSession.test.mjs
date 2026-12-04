// Shot log record fields (7b S9-UI, PRACTICE-MATCH-SPEC §4.10): the pure helpers exported by
// src/pages/shooter/ShotSession.tsx. Old stored shots load (generic words), the pack's vocabulary drives the result and
// the status column ("Scored but penalized" with the rule and foul from the Ultimate Goal fixture), pose (heading in
// degrees, frame), battery volts by role, robot size sources, the match link, pending launch rows, the `shot` mark, and
// the Markdown and CSV columns. A robot with no pose, battery, launch count, or season pack still gets a usable log.
//
// ShotSession.tsx is React, so it is bundled with esbuild into an OS temp folder with stand-ins for the store, the
// recorder, the toast, and the other UI modules (the pure modules it builds on are the real ones). Nothing is written
// inside the repository; fixtures are generic (no team's names).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { validateSeason } from '../../shared/season.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const readPack = (rel) => validateSeason(JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))).pack;
const biobuzz = readPack('../../shared/seasons/ftc-2026-biobuzz.season.json');
const ultimateGoal = readPack('../fixtures/seasons/ftc-2020-ultimategoal.season.json');

// The fixture names a `launch` area with no Kinetic preset; a synthetic Launch Zone stands in (test data).
const zones = {
  presetId: 'test-field',
  resolve: (presetId, zoneId) =>
    zoneId === 'launch' ? { id: 'launch', name: 'Launch Zone', alliance: null, shape: { type: 'rect', cx: 70, cy: 100, w: 140, h: 40, rotationDeg: 0 } } : null,
};
const ROBOT = { widthIn: 18, lengthIn: 18 };

// Stand-ins for the modules that need the browser, the robot store, or React UI.
const STUBBED = [
  /robot[\\/]store$/,
  /robot[\\/]history$/,
  /robot[\\/]recorder$/,
  /components[\\/]toast$/,
  /components[\\/]Modal$/,
  /components[\\/]pickers$/,
  /components[\\/]Switch$/,
  /components[\\/]panelKit$/,
  /lib[\\/]files$/,
  /lib[\\/]storage$/,
  /lib[\\/]appSettings$/,
  /tuning[\\/]shotTable$/,
  /tuning[\\/]stepResponse$/,
  /field[\\/]projectInfo$/,
];
const STUB = `
const none = () => null;
export const useRobot = Object.assign(none, { getState: () => ({ topics: {}, values: {} }) });
export const onRobotMessage = () => () => {};
export const getSeries = () => undefined;
export const addMark = () => true;
export const notify = () => 0;
export const askConfirm = async () => false;
export const NumberInput = none, Switch = none, Empty = none, Icon = none;
export const fileStamp = () => 'stamp';
export const saveTextFile = async () => null;
export const usePersistentState = (k, v) => [v, () => {}];
export const useFieldAppDefaults = () => [{}, () => {}];
export const useFieldProject = Object.assign(none, { getState: () => ({ project: null }) });
export const requestFieldProject = () => {};
export const sortRows = (rows) => [...rows].sort((a, b) => a.d - b.d);
export const useShotTable = () => ({});
export const computeStepStats = () => ({});
`;

let tmp;
let M;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-shotsession-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  await build({
    entryPoints: [path.join(APP, 'src/pages/shooter/ShotSession.tsx')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'ui-stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => (STUBBED.some((re) => re.test(args.path)) ? { path: args.path, namespace: 'stub' } : undefined));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js' }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(bundle);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A shot as the panel stores it before a result (optional fields as given). */
const shot = (extra = {}) => ({ id: 1, time: Date.UTC(2026, 11, 2, 15, 0, 0), rangeIn: 48, targetTps: 1500, tapedIn: null, result: '', note: '', ...extra });

test('old stored shots load: generic words, no new fields, junk dropped, ids kept unique', () => {
  const stored = [
    { id: 100, time: 100, rangeIn: 40.2, targetTps: 1420, actualTps: 1410, dipPct: 3.2, tapedIn: 41, result: 'score', note: 'first' },
    { id: 100, time: 101, rangeIn: 52, targetTps: 1600, tapedIn: null, result: 'high', note: '' },
    { id: 102, time: 102, rangeIn: 60, targetTps: 1700, tapedIn: null, result: '', note: '' },
    null,
    'text',
    { note: 'no time' },
  ];
  const shots = M.normalizeShots(stored);
  assert.equal(shots.length, 3);
  assert.deepEqual(shots[0], { id: 100, time: 100, rangeIn: 40.2, targetTps: 1420, actualTps: 1410, dipPct: 3.2, tapedIn: 41, result: 'score', note: 'first' });
  assert.equal(shots[1].id, 101, 'a duplicate id moves up');
  assert.deepEqual(M.normalizeShots('not a list'), []);
  assert.deepEqual(M.normalizeShots(undefined), []);
  // Normalizing twice changes nothing (the panel normalizes on every write).
  assert.deepEqual(M.normalizeShots(shots), shots);

  // With no pack: the generic words; with a pack: the same words still count (generic), never as unknown.
  const none = M.evaluateShot(shots[0], null);
  assert.equal(none.vocab.label, 'Score');
  assert.equal(none.generic, false);
  assert.equal(none.status.text, 'Scored');
  assert.equal(none.legality.legal, null);
  const withPack = M.evaluateShot(shots[0], biobuzz);
  assert.equal(withPack.vocab.id, 'score');
  assert.equal(withPack.generic, true);
  assert.equal(withPack.status.text, 'Scored');
  assert.equal(M.evaluateShot(shots[1], biobuzz).status.text, 'High');
  assert.equal(M.evaluateShot(shots[2], null).status.kind, 'none');
  assert.equal(M.sessionRate(shots, null).hits, 1);
  assert.equal(M.sessionRate(shots, null).n, 2);
  assert.equal(M.sessionRate(shots, biobuzz).n, 2, 'older words keep counting under a pack');
});

test('new fields survive a round trip through storage; bad values are dropped', () => {
  const full = shot({
    pose: [36.5, 72.25, 90],
    frame: 'ftc',
    poseTopic: 'Field/Robot',
    batteryV: 12.41,
    robot: { widthIn: 17, lengthIn: 18, bumperIn: 0.5, trackingOffset: { xIn: 1, yIn: -2 } },
    alliance: 'blue',
    legal: false,
    matchId: 'm-1',
    matchS: 72.5,
    period: 'teleop',
    pending: true,
    credited: true,
  });
  assert.deepEqual(M.normalizeShots(JSON.parse(JSON.stringify([full]))), [full]);
  const bad = M.normalizeShot({ ...shot(), pose: [1, 'x', 3], frame: 'robot', batteryV: 'high', robot: { widthIn: 0, lengthIn: 18 }, alliance: 'green', legal: 'yes', matchS: 3, period: 'auto', pending: 'yes' });
  assert.deepEqual(bad, shot(), 'match time and period need a match id; the rest is dropped');
});

test('the pack vocabulary: BIOBUZZ words, no launch-area rule, so a hit is Scored and legal stays null', () => {
  const into = M.applyResult(shot({ pose: [20, 20, 0], robot: ROBOT, alliance: 'red' }), 'intoCell', biobuzz);
  assert.equal(into.result, 'intoCell');
  assert.equal(into.legal, null, 'no launch-area rule');
  const ev = M.evaluateShot(into, biobuzz);
  assert.equal(ev.vocab.label, 'Into CELL');
  assert.equal(ev.status.text, 'Scored');
  assert.equal(ev.legality.text, 'No launch-area rule');
  const out = M.applyResult(into, 'bouncedOut', biobuzz);
  assert.equal(M.statusText(M.evaluateShot(out, biobuzz)), 'Bounced out');
  // Clearing the result clears the status.
  const cleared = M.applyResult(out, '', biobuzz);
  assert.equal(cleared.result, '');
  assert.equal(cleared.legal, null);
  assert.equal(M.evaluateShot(cleared, biobuzz).status.kind, 'none');
  // An id from another pack is unknown here: no word, no status (it is kept, not rewritten).
  assert.equal(M.evaluateShot(shot({ result: 'midGoal' }), biobuzz).vocab, null);
});

test('Ultimate Goal: a High Goal from outside the Launch Zone is "Scored but penalized" with the rule and foul', () => {
  const outside = M.applyResult(shot({ pose: [70, 40, 0], frame: 'pedro', robot: ROBOT, alliance: 'red' }), 'high', ultimateGoal, zones);
  assert.equal(outside.legal, false);
  const ev = M.evaluateShot(outside, ultimateGoal, zones);
  assert.deepEqual(ev.status, { kind: 'penalized', text: 'Scored but penalized', detail: 'GS12, MAJOR 30' });
  assert.equal(M.statusText(ev), 'Scored but penalized (GS12, MAJOR 30)');
  const inside = M.applyResult(shot({ pose: [70, 100, 0], robot: ROBOT }), 'high', ultimateGoal, zones);
  assert.equal(inside.legal, true);
  assert.equal(M.evaluateShot(inside, ultimateGoal, zones).status.text, 'Scored');
  const low = M.applyResult(shot({ pose: [70, 40, 0], robot: ROBOT }), 'low', ultimateGoal, zones);
  assert.equal(low.legal, true, 'the Low Goal is legal from anywhere');
  const miss = M.applyResult(shot({ pose: [70, 40, 0], robot: ROBOT }), 'miss', ultimateGoal, zones);
  assert.equal(M.statusText(M.evaluateShot(miss, ultimateGoal, zones)), 'Miss');
  // No pose or no robot size: not checked, so a hit is Scored (never penalized on a guess).
  const noPose = M.applyResult(shot({ robot: ROBOT }), 'high', ultimateGoal, zones);
  assert.equal(noPose.legal, null);
  assert.equal(M.evaluateShot(noPose, ultimateGoal, zones).status.text, 'Scored');
  // Penalized shots count as hits in the make rate (never as misses).
  const rate = M.sessionRate([outside, inside, miss], ultimateGoal, zones);
  assert.deepEqual([rate.hits, rate.n], [2, 3]);
});

const poseTopic = (name, meta = {}) => ({ name, type: 'double[]', writable: false, kind: 'pose', meta });
const numTopic = (name, meta) => ({ name, type: 'double', writable: false, ...(meta ? { meta } : {}) });

test('shotContext: the main pose (heading in degrees, frame), battery by role or fallback name, and the robot size', () => {
  const topics = {
    'Field/Robot': poseTopic('Field/Robot', { frame: 'ftc', robot: { w: 16, l: 17 } }),
    'Field/Vision': poseTopic('Field/Vision', { role: 'visionPose' }),
    'Power/Volts': numTopic('Power/Volts', { role: 'batteryVolts' }),
  };
  const values = { 'Field/Robot': [12.345, -30.5, Math.PI / 2, 2], 'Field/Vision': [0, 0, 0], 'Power/Volts': 12.678 };
  const c = M.shotContext(topics, values, { alliance: 'blue' });
  assert.deepEqual(c.pose, [12.35, -30.5, 90]);
  assert.equal(c.frame, 'ftc');
  assert.equal(c.poseTopic, 'Field/Robot');
  assert.equal(c.batteryV, 12.68);
  assert.deepEqual(c.robot, { widthIn: 16, lengthIn: 17 }, 'the robot code size wins');
  assert.equal(c.alliance, 'blue');
  assert.equal(M.poseText(c), '12.3, -30.5 · 90°');

  // No meta.frame: the app's Field frame setting ('auto' = Pedro); no robot size from the code: the project, then the app.
  const plain = { 'Field/Robot': poseTopic('Field/Robot'), 'Robot/Battery': numTopic('Robot/Battery') };
  const pv = { 'Field/Robot': [10, 20, -Math.PI / 4], 'Robot/Battery': 11.9 };
  const p = M.shotContext(plain, pv, { project: { w: 18, l: 18.5 }, app: { w: 15, l: 15 } });
  assert.equal(p.frame, 'pedro');
  assert.equal(p.pose[2], -45);
  assert.equal(p.batteryV, 11.9, 'Robot/Battery is the fallback name');
  assert.deepEqual(p.robot, { widthIn: 18, lengthIn: 18.5, bumperIn: 0, trackingOffset: { xIn: 0, yIn: 0 } });
  assert.equal(M.shotContext(plain, pv, { frameSetting: 'ftc' }).frame, 'ftc');
  assert.deepEqual(M.shotContext(plain, pv, { app: { w: 15, l: 16 } }).robot, { widthIn: 15, lengthIn: 16 });
  assert.equal(M.shotContext(plain, pv, { app: {} }).robot, null);
});

test('any team: a robot with no pose, battery, or size still gets a usable shot (empty fields, Scored, exports)', () => {
  const c = M.shotContext({ 'Shooter/Range': numTopic('Shooter/Range') }, { 'Shooter/Range': 40 });
  assert.deepEqual(c, { pose: null, batteryV: null, robot: null, alliance: null });
  const s = M.applyResult({ ...shot(), ...M.contextFields(c, null) }, 'score', null);
  assert.equal(s.legal, null);
  assert.equal(M.evaluateShot(s, null).status.text, 'Scored');
  assert.equal(M.poseText(s), '');
  assert.equal(M.matchText(s, null), '');
  const csv = M.toCsv([s]).split('\n');
  assert.equal(csv[1].split(',').length, M.CSV_HEADER.split(',').length);
  assert.match(csv[1], /,score,,,,,,,,Scored,,,$/);
  // A pose that is not a number list, and a zero battery reading, are left out.
  const odd = M.shotContext({ 'Field/Robot': poseTopic('Field/Robot'), 'Robot/Battery': numTopic('Robot/Battery') }, { 'Field/Robot': 'x', 'Robot/Battery': 0 });
  assert.deepEqual([odd.pose, odd.batteryV, odd.frame], [null, null, undefined]);
});

test('match link: matchId, matchS, and period from the running match; "AUTO 0:12"; nothing without a match', () => {
  const ctx = { pose: [1, 2, 3], frame: 'pedro', poseTopic: 'Field/Robot', batteryV: 12.5, robot: ROBOT, alliance: 'red' };
  const f = M.contextFields(ctx, { matchId: '2026-12-02T15:00:00Z', matchS: 12.34, period: 'auto' });
  assert.deepEqual(f, { pose: [1, 2, 3], batteryV: 12.5, robot: ROBOT, alliance: 'red', frame: 'pedro', poseTopic: 'Field/Robot', matchId: '2026-12-02T15:00:00Z', matchS: 12.3, period: 'auto' });
  const s = { ...shot(), ...f };
  assert.equal(M.matchText(s, biobuzz), 'AUTO 0:12');
  assert.equal(M.matchText({ ...s, period: 'teleop', matchS: 72 }, biobuzz), 'TELEOP 1:12');
  assert.equal(M.matchText({ ...s, period: 'endgame' }, null), 'ENDGAME 0:12', 'an unknown period shows its id');
  assert.equal(M.contextFields(ctx, null).matchId, undefined);
  assert.equal(M.clockText(0), '0:00');
  assert.equal(M.clockText(158.9), '2:38');
});

test('"+1 <achievement>": only for a scored shot of a match, once, never for a feeds-only word or one that did not count', () => {
  const inMatch = { pose: [70, 100, 0], robot: ROBOT, alliance: 'red', matchId: 'm', matchS: 40, period: 'teleop' };
  const high = M.applyResult(shot(inMatch), 'high', ultimateGoal, zones);
  assert.equal(M.achievementOffer(high, M.evaluateShot(high, ultimateGoal, zones)), 'high');
  assert.equal(M.achievementOffer({ ...high, credited: true }, M.evaluateShot(high, ultimateGoal, zones)), null, 'once');
  const noMatch = M.applyResult(shot({ ...inMatch, matchId: undefined }), 'high', ultimateGoal, zones);
  assert.equal(M.achievementOffer(noMatch, M.evaluateShot(noMatch, ultimateGoal, zones)), null, 'only during a match');
  // Penalized still scored: offered.
  const outside = M.applyResult(shot({ ...inMatch, pose: [70, 40, 0] }), 'high', ultimateGoal, zones);
  assert.equal(M.achievementOffer(outside, M.evaluateShot(outside, ultimateGoal, zones)), 'high');
  // A rule whose illegal launches do not score: "Not scored", so no offer.
  const strict = { ...ultimateGoal, launch: { ...ultimateGoal.launch, rules: ultimateGoal.launch.rules.map((r) => ({ ...r, illegal: { ...r.illegal, scores: false } })) } };
  const lost = M.evaluateShot(outside, strict, zones);
  assert.equal(lost.status.kind, 'notScored');
  assert.equal(M.achievementOffer(outside, lost), null);
  const miss = M.applyResult(shot(inMatch), 'miss', ultimateGoal, zones);
  assert.equal(M.achievementOffer(miss, M.evaluateShot(miss, ultimateGoal, zones)), null);
  // BIOBUZZ Into CELL only feeds the tip assist; an older generic word gets no offer under a pack.
  const into = M.applyResult(shot(inMatch), 'intoCell', biobuzz);
  assert.equal(M.achievementOffer(into, M.evaluateShot(into, biobuzz)), null);
  const old = M.applyResult(shot(inMatch), 'score', biobuzz);
  assert.equal(M.achievementOffer(old, M.evaluateShot(old, biobuzz)), null);
});

test('launch rows: one pending row per launch (capped), "Launch detected at 1:12", rated by choosing a result', () => {
  const base = { time: Date.UTC(2026, 11, 2, 15, 0, 0), rangeIn: null, targetTps: null, tapedIn: null, result: '', note: '', matchId: 'm', matchS: 72.4, period: 'teleop' };
  const rows = M.launchRows(3, base, 500);
  assert.deepEqual(rows.map((r) => [r.id, r.pending]), [[500, true], [501, true], [502, true]]);
  assert.equal(M.launchRows(50, base, 1).length, M.MAX_ROWS_PER_LAUNCH);
  assert.equal(M.launchRows(0, base, 1).length, 0);
  const ev = M.evaluateShot(rows[0], biobuzz);
  assert.equal(ev.pendingText, 'Launch detected at 1:12, choose a result');
  assert.equal(M.statusText(ev), 'Launch detected at 1:12, choose a result');
  assert.equal(rows[0].result, '', 'never auto-filled');
  // Without a match the time of day is shown.
  const noMatch = M.launchRows(1, { ...base, matchId: undefined, matchS: undefined, period: undefined }, 9)[0];
  assert.match(M.pendingLaunchText(noMatch), /^Launch detected at \S.*, choose a result$/);
  assert.doesNotMatch(M.pendingLaunchText(noMatch), /at 1:12,/);
  const rated = M.applyResult(rows[0], 'missedHive', biobuzz);
  assert.equal(rated.pending, undefined);
  assert.equal(M.evaluateShot(rated, biobuzz).pendingText, '');
  assert.equal(M.statusText(M.evaluateShot(rated, biobuzz)), 'Missed HIVE');
  // A pending row survives storage, and the null range and speed export as empty cells.
  assert.deepEqual(M.normalizeShots(JSON.parse(JSON.stringify(rows))), rows);
  assert.match(M.toCsv([rows[0]], biobuzz).split('\n')[1], /^1,[^,]+,,,,,,,,/);
  // Pending rows have no result, so they are left out of the make rate.
  assert.equal(M.sessionRate(rows, biobuzz).n, 0);
});

test('shot mark: kind shot, a short label, and the record fields as data', () => {
  const s = { ...shot({ id: 7, pose: [1, 2, 3], frame: 'pedro', batteryV: 12.2, matchId: 'm', matchS: 5, period: 'auto' }) };
  const m = M.shotMark(s, 3);
  assert.equal(m.kind, 'shot');
  assert.equal(m.label, 'Shot 3: 48.0 in');
  assert.deepEqual(m.data, { id: 7, rangeIn: 48, targetTps: 1500, pose: [1, 2, 3], frame: 'pedro', batteryV: 12.2, matchId: 'm', matchS: 5, period: 'auto' });
  assert.equal(M.shotMark({ ...shot(), pending: true, rangeIn: null }, 4).label, 'Launch 4 detected');
  assert.deepEqual(M.shotMark({ ...shot(), rangeIn: null, targetTps: null }, 1), { kind: 'shot', label: 'Shot 1', data: { id: 1 } });
});

test('exports: CSV keeps the old columns first and adds the §4.10 ones; Markdown shows status and make rate', () => {
  assert.equal(
    M.CSV_HEADER,
    'n,time,robot_range_in,taped_in,target_tps,actual_tps,dip_pct,result,note,x,y,heading,frame,battery_v,legal,status,match_id,match_s,period',
  );
  const a = M.applyResult(shot({ id: 1, tapedIn: 49, pose: [70, 40, 90], frame: 'pedro', robot: ROBOT, batteryV: 12.4, matchId: 'm-1', matchS: 72.4, period: 'teleop', note: 'left, "low"' }), 'high', ultimateGoal, zones);
  const b = M.applyResult(shot({ id: 2, rangeIn: 60, targetTps: 1700 }), 'miss', ultimateGoal, zones);
  const csv = M.toCsv([a, b], ultimateGoal, zones).split('\n');
  assert.equal(csv.length, 3);
  const cols = csv[1].match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, ''));
  const head = M.CSV_HEADER.split(',');
  const row = Object.fromEntries(head.map((h, i) => [h, cols[i]]));
  assert.equal(row.result, 'high');
  assert.equal(row.note, '"left, ""low"""');
  assert.deepEqual([row.x, row.y, row.heading, row.frame, row.battery_v], ['70.00', '40.00', '90.0', 'pedro', '12.40']);
  assert.deepEqual([row.legal, row.status], ['false', '"Scored but penalized (GS12, MAJOR 30)"']);
  assert.deepEqual([row.match_id, row.match_s, row.period], ['m-1', '72.4', 'teleop']);
  assert.match(csv[2], /,miss,,,,,,,,Miss,,,$/);

  const md = M.toMarkdown([a, b], 'SHOT_TABLE', ultimateGoal, zones);
  assert.match(md, /\| Battery \(V\) \| Legal \| Status \| Match \| Match time \| Period \|/);
  assert.match(md, /\| High Goal \| left, "low" \| 70\.0 \| 40\.0 \| 90\.0 \| pedro \| 12\.40 \| No \| Scored but penalized \(GS12, MAJOR 30\) \| m-1 \| 1:12 \| Driver-Controlled \|/, 'the period label comes from the pack');
  assert.match(md, /Make rate: 1 of 2 \(50%\)\./);
  // The scoring rows for the shot table come from hits (taped distance when written down), penalized ones included.
  assert.match(md, /Scoring rows for SHOT_TABLE[^]*\{49\.0, 1500\.0\},\n```/);
  // Every Markdown row has as many cells as the header.
  const rows = md.split('\n').filter((l) => l.startsWith('| '));
  const n = rows[0].split(' | ').length;
  for (const r of rows) assert.equal(r.split(' | ').length, n);
  // Old shots with no new fields export with empty new cells.
  const old = M.normalizeShots([{ id: 1, time: 1, rangeIn: 40, targetTps: 1400, tapedIn: null, result: 'score', note: '' }]);
  assert.match(M.toCsv(old).split('\n')[1], /,score,,,,,,,,Scored,,,$/);
  assert.match(M.toMarkdown(old, ''), /\| Score \|/);
});
