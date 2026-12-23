// Practice match store tests: a clock start begins a fresh sheet (a sheet filled in
// before any match is adopted instead), "Record this match" opens a recording named after the match and closes it at the
// end only with a live robot and competition mode off, a live tap needs a running clock, and the shot log's link feeds
// the tip assist and adds "+1" at the shot's match time.
//
// matchStore.ts is bundled with esbuild into an OS temp folder with stand-ins for the robot store, the recorder, the
// season store, and app settings (the clock store, the sheet, and the scoring engine are the real ones). Nothing is
// written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { seasonTiming, validateSeason } from '../../shared/season.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PACK = validateSeason(JSON.parse(fs.readFileSync(path.join(APP, 'shared/seasons/ftc-2026-biobuzz.season.json'), 'utf8'))).pack;

const STUBS = [
  [
    /robot[\\/]store$/,
    `
let state = { opModeState: null, opModes: [], source: 'live', status: 'connected', competitionLocal: false };
const listeners = new Set();
export const useRobot = Object.assign(() => null, {
  getState: () => state,
  setState: (patch) => { const prev = state; state = { ...state, ...patch }; for (const l of Array.from(listeners)) l(state, prev); },
  subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
});
export const robotNowMs = () => 0;
`,
  ],
  [
    /robot[\\/]recorder$/,
    `
let st = { recording: false, name: null };
export const useRecorder = Object.assign(() => null, { getState: () => st, setState: (p) => { st = { ...st, ...p }; } });
export const addMark = () => true;
export const startRecording = async (name) => { globalThis.__rec.push('start ' + name); st = { recording: true, name }; };
export const stopRecording = async () => { globalThis.__rec.push('stop ' + st.name); st = { recording: false, name: null }; };
`,
  ],
  [/lib[\\/]steadyInterval$/, `export const steadyInterval = (fn, ms) => { const id = setInterval(fn, ms); id.unref(); return () => clearInterval(id); };`],
  [/lib[\\/]season$/, `export const getSeasonTiming = () => globalThis.__timing;\nexport const activeSeason = () => ({ pack: globalThis.__pack });`],
  [
    /lib[\\/]appSettings$/,
    `
const values = {};
export const peekAppSetting = (k) => values[k];
export const setAppSetting = async (k, v) => { values[k] = v; };
export const useAppSetting = (k, f) => [values[k] ?? f, () => {}];
`,
  ],
];

let tmp;
let M;
let t = 0;

before(async () => {
  globalThis.__rec = [];
  globalThis.__pack = PACK;
  globalThis.__timing = seasonTiming(PACK);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-matchstore-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  const entry = path.join(tmp, 'entry.ts');
  fs.writeFileSync(
    entry,
    [
      `export * from ${JSON.stringify(path.join(APP, 'src/practice/matchStore.ts'))};`,
      `export { usePracticeClock, startPracticeMatch, abortPracticeMatch, resetPracticeClock, setPracticeClockNow, tickPracticeClock, notePracticeMatch } from ${JSON.stringify(path.join(APP, 'src/practice/clockStore.ts'))};`,
      `export { useRobot } from ${JSON.stringify(path.join(APP, 'src/robot/store.ts'))};`,
      `export { scoreSheet } from ${JSON.stringify(path.join(APP, 'src/practice/match.ts'))};`,
    ].join('\n'),
  );
  await build({
    entryPoints: [entry],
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
    nodePaths: [path.join(APP, 'node_modules')],
    plugins: [
      {
        name: 'stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => {
            const p = args.path.replace(/\.tsx?$/, '');
            const i = STUBS.findIndex(([re]) => re.test(p));
            return i >= 0 ? { path: `stand-in-${i}`, namespace: 'stub', pluginData: STUBS[i][1] } : undefined;
          });
          b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: args.pluginData, loader: 'js' }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(bundle);
  M.setPracticeClockNow(() => t);
});

after(() => {
  M?.resetPracticeClock();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const tip = { kind: 'counter', achievement: 'hiveTip', delta: 1 };
const total = () => {
  const s = M.usePracticeMatch.getState();
  return M.scoreSheet(PACK, s.doc.sheet, { alliance: 'red', mode: s.mode, eventTier: 'default', matchSetup: {}, final: false }).total;
};

test('the scorer is attached to the shot log as soon as the store loads', () => {
  assert.equal(M.usePracticeClock.getState().scorer, true);
});

test('a live tap needs a running clock; a switch can be set before the start, and the start adopts that sheet', () => {
  M.resetPracticeClock();
  M.clearMatchSheet();
  assert.equal(M.applyMatchChange(tip), false, 'no match time before the start');
  assert.equal(M.applyMatchChange({ kind: 'toggle', achievement: 'leave', period: 'auto', robot: 0, on: true }), true);
  t = 1000;
  globalThis.__rec = [];
  M.startPracticeMatch();
  const s = M.usePracticeMatch.getState();
  assert.match(s.matchId, /^practice-\d{8}-\d{6}$/);
  assert.equal(total(), 3, 'LEAVE set before the start still counts');
  t = 11_000;
  assert.equal(M.applyMatchChange(tip), true);
  assert.equal(total(), 23);
  assert.equal(M.usePracticeClock.getState().alliance, 'red', 'the start picks an alliance when none was chosen');
});

test('"Record this match" opens a recording named after the match and closes it at the end', async () => {
  const id = M.usePracticeMatch.getState().matchId;
  assert.deepEqual(globalThis.__rec, [`start ${id}`]);
  t = 20_000;
  M.abortPracticeMatch();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(globalThis.__rec, [`start ${id}`, `stop ${id}`]);
  assert.equal(M.usePracticeMatch.getState().recordingName, null);
});

test('a new match replaces the last match sheet; competition mode records nothing', () => {
  globalThis.__rec = [];
  M.useRobot.setState({ competitionLocal: true });
  t = 100_000;
  M.startPracticeMatch();
  assert.equal(total(), 0, 'a fresh sheet');
  assert.equal(M.usePracticeMatch.getState().doc.sheet.log.length, 0);
  assert.deepEqual(globalThis.__rec, [], 'no recording in competition mode');
  assert.equal(M.canRecordMatch(), false);
  M.useRobot.setState({ competitionLocal: false, status: 'disconnected' });
  assert.equal(M.canRecordMatch(), false, 'no robot, no recording');
  M.useRobot.setState({ status: 'connected' });
  assert.equal(M.canRecordMatch(), true);
});

test('the shot log feeds the tip assist and "+1" lands at the shot time', () => {
  const matchId = M.usePracticeClock.getState().clock.matchId;
  M.noteMatchShot({ id: 's1', result: 'intoCell', matchId, matchS: 5 });
  M.noteMatchShot({ id: 's2', result: 'intoCell', matchId, matchS: 6 });
  M.noteMatchShot({ id: 's3', result: 'intoCell', matchId: 'practice-other', matchS: 7 });
  assert.deepEqual(Object.keys(M.usePracticeMatch.getState().feeds), ['s1', 's2']);
  M.noteMatchShot({ id: 's2', result: 'bouncedOut', matchId, matchS: 6 });
  assert.deepEqual(Object.keys(M.usePracticeMatch.getState().feeds), ['s1'], 'a changed result no longer feeds');
  t = 100_000 + 60_000; // TELEOP now, but the shot was in AUTO
  assert.equal(M.creditMatchShot('hiveTip', { id: 's1', matchId, matchS: 5 }), true);
  const s = M.usePracticeMatch.getState();
  assert.equal(M.scoreSheet(PACK, s.doc.sheet, { alliance: 'red', mode: 'solo', eventTier: 'default', matchSetup: {}, final: false }).byAchievement.hiveTip.auto.count, 1);
  assert.equal(s.doc.sheet.log.at(-1).source, 'shot');
  assert.equal(M.undoMatchChange(), true);
  assert.equal(total(), 0);
});

test("the clock's own marks go to the event list with their period, apart from Undo; a new match or Clear empties them", () => {
  M.resetPracticeClock();
  M.clearMatchSheet();
  t = 1000;
  M.startPracticeMatch();
  // 31 s into the match (BIOBUZZ: the transition).
  M.notePracticeMatch('transitionMove', 'The robot moved 3.2 in during the transition (hands off)', { inches: 3.2 }, 32_000);
  M.notePracticeMatch('stopAuto', 'Kinetic sent STOP: Left auto was still running when AUTO ended', { opMode: 'Left auto' }, 31_100);
  const marks = M.usePracticeMatch.getState().clockMarks;
  assert.deepEqual(
    marks.map((m) => [m.matchS, m.period, m.change]),
    [
      [31, 'Transition', 'Mark'],
      [30.1, 'Transition', 'STOP sent'],
    ],
  );
  assert.equal(M.usePracticeMatch.getState().doc.history.length, 0, 'marks are not undoable changes');
  M.abortPracticeMatch();
  t = 200_000;
  M.startPracticeMatch();
  assert.deepEqual(M.usePracticeMatch.getState().clockMarks, [], 'a new match starts with none');
  M.notePracticeMatch('afterEnd', 'x', undefined, 201_000);
  assert.equal(M.usePracticeMatch.getState().clockMarks.length, 1);
  M.clearMatchSheet();
  assert.deepEqual(M.usePracticeMatch.getState().clockMarks, []);
  M.abortPracticeMatch();
  M.resetPracticeClock();
});
