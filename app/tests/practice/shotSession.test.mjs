// Shot log record fields: the pure helpers of the shot session (src/pages/shooter). Old stored shots load (generic words), the pack's vocabulary drives the result and
// the status column ("Scored but penalized" with the rule and foul from the Ultimate Goal fixture), pose (heading in
// degrees, frame), battery volts by role, robot size sources, the match link, pending launch rows, the `shot` mark, and
// the Markdown and CSV columns. A robot with no pose, battery, launch count, or season pack still gets a usable log.
//
// The page around them is React, so they are bundled with esbuild into an OS temp folder with stand-ins for the store, the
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
export const fillOutputs = (rows) => rows;
export const tapeRow = (rows) => ({ rows, index: -1 });
export const liveGoalDistance = (s, t, v = s.values[t]) => (typeof v === 'number' && v > 0 ? v : undefined);
export const rowsToJava = (rows) => rows.map((r) => '{' + r.d.toFixed(1) + ', ' + r.v.toFixed(1) + '}').join(',\\n');
export const useShotTable = () => ({});
export const computeStepStats = () => ({});
`;

let tmp;
let M;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-shotsession-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export * from './src/pages/shooter/shotLog.ts';`,
        `export * from './src/pages/shooter/shotStatus.ts';`,
        `export * from './src/pages/shooter/shotExport.ts';`,
        `export * from './src/pages/shooter/shotContext.ts';`,
        `export * from './src/pages/shooter/shotRating.ts';`,
        `export { clockText } from './src/tuning/runModel.ts';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'shotSession.entry.ts',
    },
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
  assert.deepEqual(c, { pose: null, batteryV: null, robot: null, alliance: null, piece: null, predictedMiss: null });
  const s = M.applyResult({ ...shot(), ...M.contextFields(c, null) }, 'score', null);
  assert.equal(s.legal, null);
  assert.equal(M.evaluateShot(s, null).status.text, 'Scored');
  assert.equal(M.poseText(s), '');
  assert.equal(M.matchText(s, null), '');
  const csv = M.toCsv([s]).split('\n');
  assert.equal(csv[1].split(',').length, M.CSV_HEADER.split(',').length);
  assert.match(csv[1], /,score,,,,,,,,Scored,,,,,,$/);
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
    'n,time,robot_range_in,taped_in,target_tps,actual_tps,dip_pct,result,note,x,y,heading,frame,battery_v,legal,status,match_id,match_s,period,piece,predicted_miss,speed_unit',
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
  assert.match(csv[2], /,miss,,,,,,,,Miss,,,,,,$/);

  const md = M.toMarkdown([a, b], 'SHOT_TABLE', ultimateGoal, zones);
  assert.match(md, /\| Battery \(V\) \| Legal \| Status \| Match \| Match time \| Period \| Piece \| Predicted \|/);
  assert.match(md, /\| High Goal \| left, "low" \| 70\.0 \| 40\.0 \| 90\.0 \| pedro \| 12\.40 \| No \| Scored but penalized \(GS12, MAJOR 30\) \| m-1 \| 1:12 \| Driver-Controlled \|  \|  \|/, 'the period label comes from the pack');
  assert.match(md, /Make rate: 1 of 2 \(50%\)\./);
  // The scoring rows for the shot table come from hits (taped distance when written down), penalized ones included.
  assert.match(md, /Scoring rows for SHOT_TABLE[^]*\{49\.0, 1500\.0\},\n```/);
  // Every Markdown row has as many cells as the header.
  const rows = md.split('\n').filter((l) => l.startsWith('| '));
  const n = rows[0].split(' | ').length;
  for (const r of rows) assert.equal(r.split(' | ').length, n);
  // Old shots with no new fields export with empty new cells.
  const old = M.normalizeShots([{ id: 1, time: 1, rangeIn: 40, targetTps: 1400, tapedIn: null, result: 'score', note: '' }]);
  assert.match(M.toCsv(old).split('\n')[1], /,score,,,,,,,,Scored,,,,,,$/);
  assert.match(M.toMarkdown(old, ''), /\| Score \|/);
});

test('exports: each shot keeps its own speed unit, also after the robot changed it', () => {
  const rpm = M.normalizeShot({ ...shot({ id: 1, targetTps: 2464, actualTps: 2450.4, tapedIn: 48, result: 'score' }), speedUnit: 'rpm' });
  const revs = M.normalizeShot({ ...shot({ id: 2, targetTps: 41.1, actualTps: 41, tapedIn: 50, result: 'score' }), speedUnit: 'rev/s' });
  assert.deepEqual([rpm.speedUnit, revs.speedUnit], ['rpm', 'rev/s']);
  const head = M.CSV_HEADER.split(',');
  const cells = M.toCsv([rpm, revs], null, undefined, 'rev/s').split('\n').slice(1).map((l) => l.split(','));
  const col = (name) => cells.map((c) => c[head.indexOf(name)]);
  assert.deepEqual([col('target_tps'), col('actual_tps'), col('speed_unit')], [['2464', '41.1'], ['2450', '41.0'], ['rpm', 'rev/s']]);
  const both = M.toMarkdown([rpm, revs], 'SHOT_TABLE', null, undefined, [], 'rev/s');
  assert.match(both, /\| Target \| Actual \|/);
  assert.match(both, /\| 2464 rpm \| 2450 rpm \|/);
  assert.match(both, /\| 41\.1 rev\/s \| 41\.0 rev\/s \|/);
  // The table's rows are in the unit in use, so a speed in another unit is never pasted into it.
  assert.doesNotMatch(both, /\{48\.0/);
  assert.match(both, /\{50\.0, 41\.1\}/);
  assert.match(both, /1 shot with a speed in another unit is left out\./);
  // One unit: in the heading, also when the robot sends another one by now.
  assert.match(M.toMarkdown([rpm], '', null, undefined, [], 'rev/s'), /\| Target \(rpm\) \| Actual \|[^]*\| 2464 \| 2450 \|/);
});

// ------------------------------------------------ pieces and predictions (Queen Bee G6 and G20)

test('pieces: each launch row takes the piece its launch count names; nectar:red and nectar:blue stay apart; 6 rows at most', () => {
  const base = { time: 1000, rangeIn: null, targetTps: null, tapedIn: null, result: '', note: '' };
  const rows = M.pieceLaunchRows(
    [
      { delta: 1, element: 'nectar:blue' },
      { delta: 2, element: 'pollen' },
      { delta: 1, element: 'nectar:red' },
    ],
    base,
    40,
  );
  assert.deepEqual(rows.map((r) => [r.id, r.piece, r.pending]), [[40, 'nectar:blue', true], [41, 'pollen', true], [42, 'pollen', true], [43, 'nectar:red', true]]);
  // A launch count with no element keeps the base's piece (the robot's predicted piece topic), or none.
  assert.deepEqual(M.pieceLaunchRows([{ delta: 1 }], { ...base, piece: 'pollen' }, 1).map((r) => r.piece), ['pollen']);
  assert.equal(M.pieceLaunchRows([{ delta: 2 }], base, 1)[0].piece, undefined);
  // The cap is for the whole batch, in the order of the launch topics.
  const many = M.pieceLaunchRows([{ delta: 4, element: 'pollen' }, { delta: 5, element: 'nectar:red' }], base, 1);
  assert.equal(many.length, M.MAX_ROWS_PER_LAUNCH);
  assert.deepEqual(many.map((r) => r.piece), ['pollen', 'pollen', 'pollen', 'pollen', 'nectar:red', 'nectar:red']);
  assert.deepEqual(new Set(many.map((r) => r.id)).size, many.length, 'ids stay unique');
  // The piece column names it as the pack does, and the colors stay apart.
  assert.equal(M.pieceText({ piece: 'nectar:red' }, biobuzz), 'red NECTAR');
  assert.equal(M.pieceText({ piece: 'nectar:blue' }, biobuzz), 'blue NECTAR');
  assert.equal(M.pieceText({ piece: 'pollen' }, biobuzz), 'POLLEN');
  assert.equal(M.pieceText({ piece: 'pollen' }, null), 'pollen', 'no pack: the stored text');
  assert.equal(M.pieceText({}, biobuzz), '');
});

test('predicted piece and miss: read by role at each shot mark, kept through storage and the mark, shown in words, exported', () => {
  const topics = {
    'Shooter/Piece': { name: 'Shooter/Piece', type: 'string', writable: false, meta: { role: M.PREDICTED_PIECE_ROLE } },
    'Shooter/Predicted': { name: 'Shooter/Predicted', type: 'string', writable: false, meta: { role: M.PREDICTED_MISS_ROLE } },
  };
  const c = M.shotContext(topics, { 'Shooter/Piece': ' nectar:blue ', 'Shooter/Predicted': 'short' });
  assert.deepEqual([c.piece, c.predictedMiss], ['nectar:blue', 'short']);
  const s = { ...shot({ id: 9 }), ...M.contextFields(c, null) };
  assert.deepEqual([s.piece, s.predictedMiss], ['nectar:blue', 'short']);
  // A true or false topic, a number, an empty text, and a long text.
  assert.equal(M.shotContext(topics, { 'Shooter/Predicted': true }).predictedMiss, 'true');
  assert.equal(M.shotContext(topics, { 'Shooter/Predicted': 2 }).predictedMiss, '2');
  assert.equal(M.shotContext(topics, { 'Shooter/Predicted': '  ' }).predictedMiss, null);
  assert.equal(M.shotContext(topics, { 'Shooter/Predicted': 'x'.repeat(80) }).predictedMiss.length, M.MAX_TOPIC_TEXT);
  assert.equal(M.shotContext({}, {}).piece, null, 'no topic: nothing read');
  // Storage round trip; junk is dropped.
  const back = M.normalizeShots(JSON.parse(JSON.stringify([s, { ...shot({ id: 10 }), piece: 7, predictedMiss: {} }])));
  assert.deepEqual([back[0].piece, back[0].predictedMiss], ['nectar:blue', 'short']);
  assert.deepEqual([back[1].piece, back[1].predictedMiss], ['7', undefined]);
  // The shot mark carries both.
  assert.deepEqual([M.shotMark(s, 1).data.piece, M.shotMark(s, 1).data.predictedMiss], ['nectar:blue', 'short']);
  // In words: a result id becomes its label, true and false read as Miss and No miss, other text as sent.
  const words = { ...ultimateGoal, results: [...ultimateGoal.results, { id: 'short', label: 'Short', symbol: '↓', tone: 'warn', hit: false }] };
  assert.equal(M.predictedText(s, words), 'Short');
  assert.equal(M.predictedText(s, null), 'Short', 'a generic miss');
  assert.equal(M.predictedText({ predictedMiss: 'true' }, null), 'Miss');
  assert.equal(M.predictedText({ predictedMiss: 'false' }, null), 'No miss');
  assert.equal(M.predictedText({ predictedMiss: 'miss' }, null), 'Miss', 'a generic word');
  assert.equal(M.predictedText({}, null), '');
  // Exports: the raw values at the end of the CSV, the words in the Markdown.
  const rated = M.applyResult(s, 'score', null);
  const row = M.toCsv([rated]).split('\n')[1];
  assert.match(row, /,score,.*,nectar:blue,short,$/);
  assert.match(M.toMarkdown([rated], ''), /\| nectar:blue \| Short \|\n/);
  assert.match(M.toMarkdown([rated], '', biobuzz), /\| blue NECTAR \| Short \|\n/);
});

test('Markdown: make rate by piece once the session has more than one piece; red and blue NECTAR are two lines', () => {
  const t = (id, piece, result) => ({ ...shot({ id, time: id }), piece, result });
  const shots = [t(1, 'nectar:red', 'intoCell'), t(2, 'nectar:red', 'missedHive'), t(3, 'nectar:blue', 'intoCell'), t(4, undefined, 'intoCell')];
  const md = M.toMarkdown(shots, '', biobuzz);
  assert.match(md, /Make rate by piece:\n\n- red NECTAR: 1 of 2 \(50%\)\n- blue NECTAR: 1 of 1 \(100%\)\n- No piece: 1 shot\n/);
  // One piece and nothing else: no per-piece lines (they would repeat the make rate).
  assert.doesNotMatch(M.toMarkdown(shots.slice(0, 2), '', biobuzz), /by piece/);
});

test('a pack that names short, long, left, and right misses: rating, status, and the rate need no code change', () => {
  const extra = ['short', 'long', 'left', 'right'].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), symbol: '✕', tone: 'warn', hit: false }));
  const pack = { ...ultimateGoal, results: [...ultimateGoal.results, ...extra] };
  const a = M.applyResult(shot({ id: 1 }), 'left', pack, zones);
  const b = M.applyResult(shot({ id: 2 }), 'high', pack, zones);
  assert.equal(M.evaluateShot(a, pack, zones).vocab.label, 'Left');
  assert.equal(M.statusText(M.evaluateShot(a, pack, zones)), 'Left');
  assert.deepEqual(M.sessionRate([a, b], pack, zones), { n: 2, hits: 1, rate: 0.5 });
  // Made and Missed keep their words: Missed is still the pack's error word, not one of the new ones.
  assert.equal(M.madeMissedWords(pack.results).missed.id, M.madeMissedWords(ultimateGoal.results).missed.id);
  assert.match(M.toCsv([a], pack, zones).split('\n')[1], /,left,/);
});

test('generic misses with a pack that does not name them: status, reload, and both exports', () => {
  const shots = ['intoCell', 'score', 'short', 'long', 'left', 'right'].map((r, i) => M.applyResult(shot({ id: i + 1, time: i + 1 }), r, biobuzz));
  assert.deepEqual(M.normalizeShots(JSON.parse(JSON.stringify(shots))).map((s) => s.result), shots.map((s) => s.result));
  assert.equal(M.statusText(M.evaluateShot(shots[2], biobuzz)), 'Short');
  assert.equal(M.madeMissedWords(biobuzz.results).missed.id, 'missedHive', 'Missed keeps its word');
  const col = M.CSV_HEADER.split(',').indexOf('result');
  assert.deepEqual(M.toCsv(shots, biobuzz).split('\n').slice(1).map((l) => l.split(',')[col]), ['intoCell', 'score', 'short', 'long', 'left', 'right']);
  const md = M.toMarkdown(shots, '', biobuzz);
  for (const w of ['Short', 'Long', 'Left', 'Right']) assert.ok(md.includes(`| ${w} |`), w);
  assert.match(md, /Make rate: 2 of 6 \(33%\)\./);
});
