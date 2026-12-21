// The app-wide STOP (1.9.13 plan, lane 1 B1 to B4; robot/autoStop.ts): the Autonomous auto-stop (flavor, the setting,
// a practice match, once per run, an unknown robot clock, competition mode, a replay, and a "Start in 5 s" run that
// claims it), the Esc rule (known idle, unknown state, the 2 s after INIT or START, a link lost after RUNNING versus
// after STOPPED, a replay), the setting's migration, and the static single-STOP check: App.tsx owns both, and Drive
// Station and the Autos & Field runner send no untimed STOP of their own.  Fixtures are generic; no team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from './fix19/bundle.mjs';

let A;
let S;
let P;
let SET;
let cleanup;

before(async () => {
  const b = await bundle('auto-stop', [
    `export * as auto from './src/robot/autoStop.ts';`,
    `export { useRobot } from './src/robot/store.ts';`,
    `export { usePracticeClock } from './src/practice/clockStore.ts';`,
    `export * as settings from './src/lib/appSettings.ts';`,
  ]);
  ({ auto: A, useRobot: S, usePracticeClock: P, settings: SET } = b.mod);
  cleanup = b.cleanup;
});

after(() => cleanup?.());

// ------------------------------------------------------------------------------------------------ autoStopDue

const due = (over = {}) =>
  A.autoStopDue({
    enabled: true,
    claimed: false,
    practiceBusy: false,
    linkLive: true,
    state: { name: 'Left auto', state: 'RUNNING', ts: 1000 },
    flavor: 'AUTONOMOUS',
    autoS: 30,
    robotNow: 31_000,
    seenForMs: null,
    doneTs: null,
    ...over,
  });

test('auto-stop: an Autonomous still RUNNING at the end of the AUTO period, by the robot clock', () => {
  assert.equal(due(), true);
  assert.equal(due({ robotNow: 30_999 }), false, 'not before the period ends');
  assert.equal(due({ autoS: 20, robotNow: 21_000 }), true, 'the season decides the length');
  assert.equal(due({ autoS: 0 }), false, 'no AUTO period, no STOP');
});

test('auto-stop: only an AUTONOMOUS OpMode that is RUNNING', () => {
  assert.equal(due({ flavor: 'TELEOP' }), false);
  assert.equal(due({ flavor: undefined }), false, 'an unknown flavor is not stopped');
  assert.equal(due({ state: { name: 'Left auto', state: 'INIT', ts: 1000 } }), false);
  assert.equal(due({ state: { name: 'Left auto', state: 'STOPPED', ts: 1000 } }), false);
  assert.equal(due({ state: { name: '$Stop$Robot$', state: 'RUNNING', ts: 1000 } }), false);
  assert.equal(due({ state: null }), false);
});

test('auto-stop: the setting, a practice match, a timed run, a replay, and competition mode hold it off', () => {
  assert.equal(due({ enabled: false }), false, 'the one setting turns it off');
  assert.equal(due({ practiceBusy: true }), false, 'a practice match sends its own STOPs');
  assert.equal(due({ claimed: true }), false, '"Start in 5 s" owns its STOP');
  assert.equal(due({ linkLive: false }), false, 'a replay or no connection (competition mode never connects)');
});

test('auto-stop: once per run, and a backup timer while the robot clock is not known', () => {
  assert.equal(due({ doneTs: 1000 }), false, 'already stopped this run');
  assert.equal(due({ doneTs: 1000, state: { name: 'Left auto', state: 'RUNNING', ts: 50_000 }, robotNow: 80_000 }), true, 'a new run');
  assert.equal(due({ robotNow: 0, seenForMs: null }), false);
  assert.equal(due({ robotNow: 0, seenForMs: 30_000 + A.AUTO_STOP_BACKUP_MS - 1 }), false);
  assert.equal(due({ robotNow: 0, seenForMs: 30_000 + A.AUTO_STOP_BACKUP_MS }), true);
  assert.equal(A.AUTO_STOP_BACKUP_MS, 2000);
});

// ------------------------------------------------------------------------------------------------ escStopAction

const esc = (over = {}) =>
  A.escStopAction({ source: 'live', connected: true, state: { name: 'Drive', state: 'RUNNING' }, sentAgoMs: null, lostWhileActive: false, ...over });

test('Esc: STOP while an OpMode is INIT or RUNNING, nothing when it is known to be idle', () => {
  assert.equal(esc(), 'stop');
  assert.equal(esc({ state: { name: 'Drive', state: 'INIT' } }), 'stop');
  assert.equal(esc({ state: { name: 'Drive', state: 'STOPPED' } }), 'none');
  assert.equal(esc({ state: { name: '$Stop$Robot$', state: 'RUNNING' } }), 'none', "the SDK's idle OpMode");
  assert.equal(esc({ state: { name: null, state: 'STOPPED' } }), 'none');
});

test('Esc: the fail-safe (an unknown state, and the 2 s after Kinetic sent INIT or START)', () => {
  assert.equal(esc({ state: null }), 'stop', 'connected, no OpMode state yet');
  const idle = { name: 'Drive', state: 'STOPPED' };
  assert.equal(esc({ state: idle, sentAgoMs: 0 }), 'stop');
  assert.equal(esc({ state: idle, sentAgoMs: A.ESC_FRESH_MS - 1 }), 'stop');
  assert.equal(esc({ state: idle, sentAgoMs: A.ESC_FRESH_MS }), 'none');
  assert.equal(A.ESC_FRESH_MS, 2000);
});

test('Esc: a lost link says so only when an OpMode may have been running; a replay never acts', () => {
  assert.equal(esc({ connected: false, state: null, lostWhileActive: true }), 'notice');
  assert.equal(esc({ connected: false, state: null, lostWhileActive: false }), 'none');
  assert.equal(esc({ source: 'replay' }), 'none');
  assert.equal(esc({ source: 'replay', connected: false, lostWhileActive: true }), 'none');
});

// ------------------------------------------------------------------------------------------------ the run time

const OPMODES = [
  { name: 'Left auto', group: '', flavor: 'AUTONOMOUS' },
  { name: 'Drive', group: '', flavor: 'TELEOP' },
];

/** Puts the store on a live connection with a spy for OpMode commands (STOP answers ok; INIT and START go through). */
function liveRobot(over = {}) {
  const calls = [];
  const wrapped = S.getState().opMode;
  S.setState({
    status: 'connected',
    source: 'live',
    competitionLocal: false,
    opModes: OPMODES,
    opModeState: null,
    ...over,
    opMode: (action, name) => {
      calls.push(action);
      return action === 'stop' ? Promise.resolve({ ok: true }) : wrapped(action, name);
    },
  });
  return { calls, restore: () => S.setState({ opMode: wrapped }) };
}

const running = (name, ts) => ({ t: 'opmodeState', name, state: 'RUNNING', ts });

test('run time: one STOP per Autonomous run (backup timer), none for a TeleOp, and none while claimed or off', async () => {
  const r = liveRobot();
  try {
    S.setState({ opModeState: running('Left auto', 1000) });
    const t0 = performance.now();
    A.tickAutoStop(t0 + 10_000);
    assert.deepEqual(r.calls, [], 'not before the period ends');
    A.tickAutoStop(t0 + 32_500);
    assert.deepEqual(r.calls, ['stop'], 'STOP at the end (the robot clock is unknown here, so the backup)');
    A.tickAutoStop(t0 + 40_000);
    assert.deepEqual(r.calls, ['stop'], 'once per run');

    // a TeleOp is never stopped
    S.setState({ opModeState: running('Drive', 2000) });
    A.tickAutoStop(performance.now() + 60_000);
    assert.deepEqual(r.calls, ['stop']);

    // a "Start in 5 s" run claims it; the release lets it act again
    S.setState({ opModeState: running('Left auto', 3000) });
    const release = A.claimAutoStop();
    A.tickAutoStop(performance.now() + 60_000);
    assert.deepEqual(r.calls, ['stop'], 'claimed: the timed run owns the STOP');
    release();
    release();
    A.tickAutoStop(performance.now() + 60_000);
    assert.deepEqual(r.calls, ['stop', 'stop'], 'released (once, even when called twice)');

    // the setting off
    await SET.setAppSetting(SET.AUTO_STOP_AUTO_KEY, false);
    S.setState({ opModeState: running('Left auto', 4000) });
    A.tickAutoStop(performance.now() + 60_000);
    assert.deepEqual(r.calls, ['stop', 'stop']);
    await SET.setAppSetting(SET.AUTO_STOP_AUTO_KEY, true);

    // a practice match
    const clock = P.getState().clock;
    P.setState({ clock: { ...clock, status: 'running' } });
    A.tickAutoStop(performance.now() + 60_000);
    assert.deepEqual(r.calls, ['stop', 'stop'], 'the practice match owns its STOPs');
    P.setState({ clock });

    // a replay and competition mode
    S.setState({ source: 'replay' });
    A.tickAutoStop(performance.now() + 60_000);
    S.setState({ source: 'live', competitionLocal: true });
    A.tickAutoStop(performance.now() + 60_000);
    assert.deepEqual(r.calls, ['stop', 'stop']);
    S.setState({ competitionLocal: false });
    A.tickAutoStop(performance.now() + 60_000);
    assert.deepEqual(r.calls, ['stop', 'stop', 'stop'], 'the same run, once allowed again');
  } finally {
    r.restore();
    S.setState({ status: 'disconnected', opModeState: null, opModes: [] });
  }
});

test('run time: Esc sends STOP only while an OpMode may run, never prevents the key, and says so on a lost link', async () => {
  const pings = [];
  const prevDispatch = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (e) => {
    pings.push(e.type);
    return true;
  };
  const key = (over = {}) => {
    const e = { key: 'Escape', repeat: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...over };
    A.onEscStop(e);
    return e;
  };
  const r = liveRobot({ opModeState: { t: 'opmodeState', name: 'Drive', state: 'STOPPED', ts: 1 } });
  try {
    key();
    assert.deepEqual(r.calls, [], 'known idle: nothing');
    key({ key: 'Enter' });
    S.setState({ opModeState: running('Drive', 5) });
    key({ repeat: true });
    assert.deepEqual(r.calls, [], 'not another key, not a repeat');
    const e = key();
    assert.deepEqual(r.calls, ['stop']);
    assert.equal(e.defaultPrevented, false, 'the page still gets Esc');
    assert.deepEqual(pings, [A.ESC_STOP_EVENT], 'Drive Station flashes its STOP button');

    // INIT just sent through the store, the state still says STOPPED: Esc stops (the fail-safe)
    S.setState({ opModeState: { t: 'opmodeState', name: 'Drive', state: 'STOPPED', ts: 9 } });
    await S.getState().opMode('init', 'Drive').catch(() => undefined);
    key();
    assert.deepEqual(r.calls, ['stop', 'init', 'stop']);

    // the link drops while an OpMode runs: Esc shows the notice (no command can go out)
    S.setState({ opModeState: running('Drive', 12) });
    S.setState({ status: 'reconnecting', opModeState: null });
    key();
    assert.deepEqual(r.calls, ['stop', 'init', 'stop'], 'nothing sent without a connection');
    assert.equal(pings.length, 3, 'the notice counts as an Esc STOP');
  } finally {
    r.restore();
    globalThis.dispatchEvent = prevDispatch;
    S.setState({ status: 'disconnected', opModeState: null, opModes: [] });
  }
});

test('run time: a link lost while the robot was idle keeps Esc silent', () => {
  const r = liveRobot({ opModeState: { t: 'opmodeState', name: null, state: 'STOPPED', ts: 1 } });
  const pings = [];
  const prevDispatch = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (e) => (pings.push(e.type), true);
  try {
    // let the 2 s after the last INIT (previous test) pass: lost while idle
    const real = performance.now;
    performance.now = () => real.call(performance) + 10_000;
    try {
      S.setState({ opModeState: { t: 'opmodeState', name: null, state: 'STOPPED', ts: 2 } });
      S.setState({ status: 'disconnected', opModeState: null });
      A.onEscStop({ key: 'Escape', repeat: false });
    } finally {
      performance.now = real;
    }
    assert.deepEqual(r.calls, []);
    assert.deepEqual(pings, []);
  } finally {
    r.restore();
    globalThis.dispatchEvent = prevDispatch;
  }
});

// ------------------------------------------------------------------------------------------------ the setting

test('setting: off in either old local copy means off, and nothing saved means the default (on)', () => {
  assert.equal(SET.migratedAutoStop(null, null), undefined);
  assert.equal(SET.migratedAutoStop('1', null), true);
  assert.equal(SET.migratedAutoStop('0', null), false);
  assert.equal(SET.migratedAutoStop(null, 'true'), true);
  assert.equal(SET.migratedAutoStop(null, 'false'), false);
  assert.equal(SET.migratedAutoStop('1', 'false'), false);
  assert.equal(SET.migratedAutoStop('0', 'true'), false);
  assert.deepEqual(SET.OLD_AUTO_STOP_KEYS, { driver: 'kinetic.driver.autoStop', autos: 'kinetic.autos.opmode.stopAtZero' });
  assert.equal(SET.AUTO_STOP_AUTO_KEY, 'autoStopAuto');
});

// ------------------------------------------------------------------------------------------------ one STOP path

test('static: App.tsx owns Esc and the auto-stop; no page keeps an untimed STOP of its own', () => {
  const app = read('src/App.tsx');
  assert.match(app, /import \{ onEscStop \} from '\.\/robot\/autoStop';/, 'App.tsx loads the auto-stop module');
  assert.match(app, /window\.addEventListener\('keydown', onEscStop, true\)/, 'one capture-phase Esc listener');
  assert.match(app, /window\.removeEventListener\('keydown', onEscStop, true\)/);

  const ds = read('src/pages/DriverPage.tsx');
  assert.doesNotMatch(ds, /addEventListener\('keydown'/, 'Drive Station has no Esc listener of its own');
  assert.doesNotMatch(ds, /kinetic\.driver\.autoStop/, 'no page-local auto-stop setting');
  assert.doesNotMatch(ds, /while this page is open/i);
  assert.equal(ds.match(/sendStop\(\)/g)?.length, 1, 'only the STOP button sends STOP');
  assert.match(ds, /window\.addEventListener\(ESC_STOP_EVENT, onPing\)/, 'the STOP button flash follows the app-wide Esc');
  assert.match(ds, /useAutoStopAuto\(\)/);

  const opm = read('src/components/OpModeRunner.tsx');
  assert.match(opm, /const stopNow = effectiveStopAtZero\(timedLive\);/, 'the runner stops at 0 only for a timed run');
  assert.doesNotMatch(opm, /\.stopAtZero/, 'no runner-local auto-stop setting');
  assert.match(opm, /useEffect\(\(\) => \(timedLive \? claimAutoStop\(\) : undefined\), \[timedLive\]\);/);
  assert.match(opm, /checked=\{timedLive \|\| autoStopOn\} disabled=\{timedLive\} onChange=\{\(e\) => setAutoStopOn\(e\.target\.checked\)\}/);

  const tday = read('src/pages/testday/AutoCountdown.tsx');
  assert.match(tday, /useEffect\(\(\) => \(timedLive \? claimAutoStop\(\) : undefined\), \[timedLive\]\);/);

  // the module itself: one STOP per run through the one STOP path, and Esc never prevents the key
  const mod = read('src/robot/autoStop.ts');
  assert.match(mod, /void sendStop\(\);/);
  assert.doesNotMatch(mod, /\.preventDefault\(|\.stopPropagation\(/);
  assert.match(mod, /if \(action !== 'stop'\) sentAt = performance\.now\(\);/, "Kinetic's INIT and START are noted for the fail-safe");
});
