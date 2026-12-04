// Practice clock store tests (7b S5, PRACTICE-MATCH-SPEC §4.6 and §4.9): the runtime clock writes its phase and cue
// marks through addMark at their own times and into the `practice-clock` live mark source, Follow the robot starts a
// match from an AUTONOMOUS OpMode only while armed, on the live robot, and with competition mode off (manual start
// still works then), a late TELEOP OpMode becomes a mark, abort ends the match, and the shot log's match link gives the
// match id, match time, and period.
//
// clockStore.ts is bundled with esbuild into an OS temp folder with stand-ins for the robot store, the recorder, the
// season store, and app settings (the clock, the tones, and robot/events.ts are the real ones). Nothing is written
// inside the repository.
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
const biobuzz = seasonTiming(validateSeason(JSON.parse(fs.readFileSync(path.join(APP, 'shared/seasons/ftc-2026-biobuzz.season.json'), 'utf8'))).pack);

const STUBS = [
  [
    /robot[\\/]store$/,
    `
let state = { opModeState: null, opModes: [], source: 'live', competitionLocal: false };
const listeners = new Set();
export const useRobot = Object.assign(() => null, {
  getState: () => state,
  setState: (patch) => { const prev = state; state = { ...state, ...patch }; for (const l of Array.from(listeners)) l(state, prev); },
  subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
});
export const robotNowMs = () => globalThis.__robotNow ?? 0;
`,
  ],
  [/robot[\\/]recorder$/, `export const addMark = (mark, lt) => { globalThis.__marks.push({ ...mark, lt }); return true; };`],
  [/lib[\\/]season$/, `export const getSeasonTiming = () => globalThis.__timing;`],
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
let E;
let t = 0;

before(async () => {
  globalThis.__marks = [];
  globalThis.__timing = biobuzz;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-clockstore-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  const entry = path.join(tmp, 'entry.ts');
  // One bundle for the store and the mark sources, so both share the same robot/events.ts module.
  fs.writeFileSync(entry, `export * from ${JSON.stringify(path.join(APP, 'src/practice/clockStore.ts'))};\nexport { liveMarks } from ${JSON.stringify(path.join(APP, 'src/robot/events.ts'))};\nexport { useRobot } from ${JSON.stringify(path.join(APP, 'src/robot/store.ts'))};\n`);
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
            // One module per stand-in, however it is imported (relative or absolute path).
            return i >= 0 ? { path: `stand-in-${i}`, namespace: 'stub', pluginData: STUBS[i][1] } : undefined;
          });
          b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: args.pluginData, loader: 'js' }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(bundle);
  E = M;
  M.setPracticeClockNow(() => t);
});

after(() => {
  M?.resetPracticeClock();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const marks = () => globalThis.__marks.map((m) => `${m.kind}:${m.label}@${m.lt}`);
const robot = () => M.useRobot;
const run = (name, ts = 0) => robot().setState({ opModeState: { t: 'opmodeState', name, state: 'RUNNING', ts } });
const stop = () => robot().setState({ opModeState: { t: 'opmodeState', name: '$Stop$Robot$', state: 'STOPPED', ts: 0 } });

test('a manual start writes the start and phase marks at their own times, live and in the recording', () => {
  globalThis.__marks = [];
  t = 1000;
  assert.equal(M.startPracticeMatch(), true);
  assert.equal(M.usePracticeClock.getState().clock.status, 'running');
  assert.equal(M.startPracticeMatch(), false, 'a running match ignores Start');
  t = 1000 + 31_000;
  M.tickPracticeClock();
  assert.deepEqual(marks(), ['practice:Practice match started@1000', 'practice:AUTO@1000', 'practice:Transition@31000']);
  assert.deepEqual(
    E.liveMarks().map((m) => m.label),
    ['Practice match started', 'AUTO', 'Transition'],
    'the practice-clock mark source has the same marks',
  );
  const link = M.practiceShotMatch();
  assert.equal(link.period, 'transition');
  assert.equal(link.matchS, 31);
  assert.match(link.matchId, /^practice-\d{8}-\d{6}$/);

  t = 1000 + 99_000;
  M.tickPracticeClock();
  assert.equal(globalThis.__marks.at(-1).kind, 'cue');
  assert.equal(globalThis.__marks.at(-1).label, 'FLOWER ownership unlocked (1:00 left)');
  assert.equal(globalThis.__marks.at(-1).lt, 1000 + 98_000);

  t = 1000 + 120_000;
  M.abortPracticeMatch();
  assert.equal(M.usePracticeClock.getState().clock.status, 'ended');
  assert.equal(globalThis.__marks.at(-1).label, 'Match aborted');
  assert.equal(M.practiceShotMatch(), null, 'no match link once it ended');
  assert.equal(M.practiceClockView(biobuzz).statusText, 'Match aborted');
});

test('Follow the robot: only while armed, only on the live robot, never in competition mode', () => {
  M.resetPracticeClock();
  robot().setState({ opModes: [{ name: 'Left auto', group: '', flavor: 'AUTONOMOUS' }, { name: 'Drive', group: '', flavor: 'TELEOP' }] });
  t = 5000;
  run('Left auto');
  assert.equal(M.usePracticeClock.getState().clock.status, 'ready', 'not armed: nothing shows the clock');
  stop();

  const disarm = M.armPracticeClock();
  robot().setState({ source: 'replay' });
  run('Left auto');
  assert.equal(M.usePracticeClock.getState().clock.status, 'ready', 'a replayed OpMode start does not start a match');
  stop();
  robot().setState({ source: 'live', competitionLocal: true });
  assert.equal(M.followActive(), false);
  run('Left auto');
  assert.equal(M.usePracticeClock.getState().clock.status, 'ready', 'competition mode: Follow the robot is off');
  stop();
  robot().setState({ competitionLocal: false });
  M.setFollowRobot(false);
  run('Left auto');
  assert.equal(M.usePracticeClock.getState().clock.status, 'ready', 'Follow the robot turned off');
  stop();
  M.setFollowRobot(true);

  // A reconnect sends the current state: an AUTO OpMode that began 20 s ago (robot clock) is not a start.
  globalThis.__robotNow = 30_000;
  run('Left auto', 10_000);
  assert.equal(M.usePracticeClock.getState().clock.status, 'ready', 'an OpMode state that began long ago starts no match');
  stop();

  globalThis.__marks = [];
  // The OpMode began 300 ms before the message arrived (robot clock 10_000, robot now 10_300): the match starts then.
  globalThis.__robotNow = 10_300;
  t = 20_000;
  run('Left auto', 10_000);
  const clock = M.usePracticeClock.getState().clock;
  assert.equal(clock.status, 'running');
  assert.equal(clock.source, 'robot');
  assert.equal(clock.startLt, 19_700);
  assert.equal(globalThis.__marks[0].label, 'Practice match started by Left auto');
  assert.equal(E.liveMarks()[0].label, 'Practice match started by Left auto', 'the live marks start over with a new match');

  // TELEOP begins 38 s after the start (19_700 + 38_000 = 57_700); the OpMode starts at 59_200: 1.5 s late.
  stop();
  globalThis.__robotNow = 0;
  t = 59_200;
  run('Drive', 0);
  const labels = globalThis.__marks.map((m) => m.label);
  assert.deepEqual(labels.slice(-3), ['Transition', 'TELEOP', 'TELEOP OpMode started 1.5 s after TELEOP began']);
  assert.equal(M.usePracticeClock.getState().clock.startLt, 19_700, 'the clock never moves');

  disarm();
  disarm();
  M.abortPracticeMatch();
  M.resetPracticeClock();
  run('Left auto');
  assert.equal(M.usePracticeClock.getState().clock.status, 'ready', 'disarmed again');
  stop();
});

test('manual start works in competition mode', () => {
  robot().setState({ competitionLocal: true });
  M.resetPracticeClock();
  t = 100;
  assert.equal(M.startPracticeMatch(), true);
  M.abortPracticeMatch();
  robot().setState({ competitionLocal: false });
});

test('the scorer attaches and detaches; alliance and the audit jump', () => {
  assert.equal(M.usePracticeClock.getState().scorer, false);
  const detach = M.attachPracticeScorer({ addAchievement() {} });
  assert.equal(M.usePracticeClock.getState().scorer, true);
  detach();
  assert.equal(M.usePracticeClock.getState().scorer, false);
  M.setPracticeAlliance('blue');
  assert.equal(M.usePracticeClock.getState().alliance, 'blue');
  M.setPracticeAlliance(null);

  globalThis.__marks = [];
  M.resetPracticeClock();
  t = 0;
  assert.equal(M.jumpPracticeClock('teleop', 20), true);
  assert.equal(M.practiceClockView(biobuzz).clockText, '0:20');
  assert.deepEqual(globalThis.__marks, [], 'a jump writes no marks');
  assert.equal(M.jumpPracticeClock('nope', 3), false);
  M.resetPracticeClock();
  assert.equal(M.usePracticeClock.getState().clock.status, 'ready');
});
