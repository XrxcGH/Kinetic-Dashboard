// The app-wide STOP (1.9.13 plan, lane 1 B1 to B4; robot/autoStop.ts): the Autonomous auto-stop (flavor, the setting,
// a practice match, once per run, an unknown robot clock, competition mode, a replay, and a "Start in 5 s" run that
// claims it), the Esc rule (known idle, unknown state, the 2 s after INIT or START, a link lost after RUNNING versus
// after STOPPED, a replay), the setting's migration, and the static single-STOP check: App.tsx owns both, and OpMode
// Control and the Autos & Field runner send no untimed STOP of their own.  Fixtures are generic; no team's names.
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
  A.escStopAction({ source: 'live', connected: true, state: { name: 'Drive', state: 'RUNNING' }, sentAgoMs: null, startPending: false, lostWhileActive: false, ...over });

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
  assert.equal(esc({ state: idle, sentAgoMs: 9000, startPending: true }), 'stop', 'an INIT or START the robot has not reported yet');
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
    S.setState({ competitionLocal: false, opModeState: running('Left auto', 4000) });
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
    assert.deepEqual(pings, [A.ESC_STOP_EVENT], 'OpMode Control flashes its STOP button');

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

test('run time: a link that Kinetic closed while the robot was idle keeps Esc silent', () => {
  const r = liveRobot({ opModeState: { t: 'opmodeState', name: null, state: 'STOPPED', ts: 1 } });
  const pings = [];
  const prevDispatch = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (e) => (pings.push(e.type), true);
  try {
    // let the 2 s after the last INIT (previous test) pass: closed while idle, not lost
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

/** Runs `fn` with performance.now() moved ahead by `ms`. */
async function later(ms, fn) {
  const real = performance.now;
  performance.now = () => real.call(performance) + ms;
  try {
    return await fn();
  } finally {
    performance.now = real;
  }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const esc1 = () => A.onEscStop({ key: 'Escape', repeat: false });
const stopped = (ts) => ({ t: 'opmodeState', name: null, state: 'STOPPED', ts });

test('run time: a STOP that did not end the run is sent again, and so is one lost with the link', async () => {
  const r = liveRobot();
  try {
    S.setState({ opModeState: running('Left auto', 10_000) });
    const t0 = performance.now();
    A.tickAutoStop(t0 + 40_000);
    assert.deepEqual(r.calls, ['stop']);
    await settle();
    A.tickAutoStop(performance.now() + A.AUTO_STOP_RESEND_MS - 100);
    assert.deepEqual(r.calls, ['stop'], 'the robot gets a moment to report the end');
    for (let i = 1; i <= A.AUTO_STOP_RESENDS + 3; i++) {
      A.tickAutoStop(t0 + 50_000 + i * 10_000);
      await settle();
    }
    assert.equal(r.calls.length, 1 + A.AUTO_STOP_RESENDS, 'still RUNNING: sent again, a limited number of times');

    // the link drops and comes back while the same run still runs: STOP goes out again
    S.setState({ status: 'reconnecting', opModeState: null });
    S.setState({ status: 'connected' });
    const before = r.calls.length;
    S.setState({ opModeState: running('Left auto', 10_000) });
    A.tickAutoStop(t0 + 200_000);
    assert.equal(r.calls.length, before + 1);
  } finally {
    r.restore();
    S.setState({ status: 'disconnected', opModeState: null, opModes: [] });
  }
});

test('run time: a state kept from before a reconnect is unknown (no auto-stop on it, and Esc sends STOP)', async () => {
  await later(20_000, async () => {
    const r = liveRobot({ opModeState: running('Left auto', 20_000) });
    try {
      // Disconnect keeps the last state in the store; the robot moved on meanwhile
      S.setState({ status: 'disconnected' });
      S.setState({ status: 'connected' });
      assert.equal(A.isCurrentOpModeState(S.getState().opModeState), false);
      A.tickAutoStop(performance.now() + 90_000);
      assert.deepEqual(r.calls, [], 'the old Autonomous may be long over: nothing is stopped');
      S.setState({ opModeState: running('Drive', 90_000) });
      A.tickAutoStop(performance.now() + 90_000);
      assert.deepEqual(r.calls, [], 'a TeleOp runs now');

      S.setState({ opModeState: stopped(91_000) });
      S.setState({ status: 'disconnected' });
      S.setState({ status: 'connected' });
      esc1();
      assert.deepEqual(r.calls, ['stop'], 'an old STOPPED is not "known idle"');
      S.setState({ opModeState: stopped(91_000) });
      esc1();
      assert.deepEqual(r.calls, ['stop'], 'the robot said STOPPED: nothing');
    } finally {
      r.restore();
      S.setState({ status: 'disconnected', opModeState: null, opModes: [] });
    }
  });
});

test('run time: an INIT a busy robot accepted but has not reported yet counts as running, a refused one does not', async () => {
  const base = S.getState().request;
  const inits = [];
  let stops = 0;
  const request = (m) => (m.action === 'stop' ? ((stops += 1), Promise.resolve({ ok: true })) : Promise.resolve({ ok: inits.shift() }));
  const answer = async (ok) => {
    inits.push(ok);
    await S.getState().opMode('init', 'Drive');
  };
  S.setState({ status: 'connected', source: 'live', competitionLocal: false, opModes: OPMODES, opModeState: stopped(1), request });
  try {
    await later(60_000, async () => {
      await answer(true);
      S.setState({ opModeState: stopped(2) }); // the OpMode before it ends
    });
    await later(70_000, async () => {
      esc1();
      assert.equal(stops, 1, 'accepted 10 s ago, no INIT reported yet');
      S.setState({ opModeState: { t: 'opmodeState', name: 'Drive', state: 'INIT', ts: 3 } });
      S.setState({ opModeState: stopped(4) });
      await answer(false);
    });
    await later(72_000, () => {
      esc1();
      assert.equal(stops, 1, 'reported, then stopped: known idle');
      S.setState({ opModeState: { t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 5 } });
      S.setState({ opModeState: stopped(6) });
      esc1();
      assert.equal(stops, 2, 'just ended with no STOP from here: another INIT can be on its way');
      stops = 1;
    });
    await later(80_000, () => esc1());
    assert.equal(stops, 1, 'refused: nothing started');
  } finally {
    S.setState({ status: 'disconnected', opModeState: null, opModes: [], request: base });
  }
});

test('run time: Esc after a link lost right after INIT, with the last state still STOPPED, is not silent', async () => {
  await later(40_000, async () => {
    const r = liveRobot({ opModeState: stopped(1) });
    const pings = [];
    const prevDispatch = globalThis.dispatchEvent;
    globalThis.dispatchEvent = (e) => (pings.push(e.type), true);
    try {
      void S.getState().opMode('init', 'Drive').catch(() => undefined);
      S.setState({ status: 'reconnecting', opModeState: null });
      esc1();
      assert.equal(pings.length, 1, 'the "Not connected" notice shows');
    } finally {
      r.restore();
      globalThis.dispatchEvent = prevDispatch;
      S.setState({ status: 'disconnected', opModeState: null, opModes: [] });
    }
  });
});

test('run time: Esc during a "Start in 5 s" run sends one STOP, by the run or, when it did not, by Esc itself', async () => {
  // STOP goes through the module's own wrapper here (it counts the STOPs), so the robot link refuses it: count requests.
  const base = S.getState();
  let sends = 0;
  S.setState({ status: 'connected', source: 'live', competitionLocal: false, opModes: OPMODES, opModeState: running('Left auto', 70_000), send: (m) => (m.t === 'opmode' && m.action === 'stop' && (sends += 1), false) });
  const release = A.claimAutoStop();
  try {
    esc1();
    void S.getState().opMode('stop').catch(() => undefined); // the run's own stop input, right after
    await settle();
    assert.equal(sends, 1, 'the run sent it');
    esc1();
    await settle();
    assert.equal(sends, 2, 'the run did not: Esc sends it');
  } finally {
    release();
    S.setState({ status: 'disconnected', opModeState: null, opModes: [], send: base.send });
  }
});

test('run time: when a timed run or a practice match lets go, the auto-stop gives their STOP a moment', () => {
  const r = liveRobot({ opModeState: running('Left auto', 80_000) });
  try {
    A.tickAutoStop();
    const release = A.claimAutoStop();
    release();
    A.tickAutoStop(performance.now() + A.HANDOVER_MS - 200);
    assert.deepEqual(r.calls, []);
    const clock = P.getState().clock;
    P.setState({ clock: { ...clock, status: 'running' } });
    P.setState({ clock });
    A.tickAutoStop(performance.now() + A.HANDOVER_MS - 200);
    assert.deepEqual(r.calls, []);
    A.tickAutoStop(performance.now() + 60_000);
    assert.deepEqual(r.calls, ['stop']);
  } finally {
    r.restore();
    S.setState({ status: 'disconnected', opModeState: null, opModes: [] });
  }
});

/** Answers every INIT, START, and STOP ok through the module's own wrapper; `stops()` counts the STOPs. */
function okRobot(state) {
  const base = S.getState().request;
  let stops = 0;
  S.setState({
    status: 'connected', source: 'live', competitionLocal: false, opModes: OPMODES, opModeState: state,
    request: (m) => ((stops += m.action === 'stop' ? 1 : 0), Promise.resolve({ ok: true })),
  });
  return { stops: () => stops, restore: () => S.setState({ status: 'disconnected', opModeState: null, opModes: [], request: base }) };
}

test('run time: STOP right after INIT, so the INIT is never reported: the robot is known idle again', async () => {
  const r = okRobot(stopped(1));
  try {
    await later(100_000, async () => {
      await S.getState().opMode('init', 'Drive');
      await S.getState().opMode('stop');
      await settle();
    });
    await later(103_000, () => esc1());
    assert.equal(r.stops(), 1, 'only the first STOP');
    // an INIT sent after a STOP still counts
    await later(104_000, async () => {
      await S.getState().opMode('stop');
      await S.getState().opMode('init', 'Drive');
      await settle();
    });
    await later(110_000, () => esc1());
    assert.equal(r.stops(), 3);
  } finally {
    r.restore();
  }
});

test('run time: the old OpMode state sent again (a new hello) does not count as the INIT just sent', async () => {
  const r = okRobot(running('Drive', 5));
  try {
    await later(120_000, async () => {
      await S.getState().opMode('init', 'Left auto');
      S.setState({ opModeState: running('Drive', 5) });
      S.setState({ opModeState: stopped(6) });
    });
    await later(125_000, () => esc1());
    assert.equal(r.stops(), 1, 'the INIT is still on its way');
  } finally {
    r.restore();
  }
});

test('Esc: pressed while an input method composes text (the key reads "Process") counts, another key does not', () => {
  const r = liveRobot({ opModeState: running('Drive', 5) });
  try {
    A.onEscStop({ key: 'Process', code: 'KeyA', isComposing: true, repeat: false });
    A.onEscStop({ key: 'CapsLock', code: 'Escape', repeat: false });
    assert.deepEqual(r.calls, [], 'the Esc key remapped to another key is not Esc');
    A.onEscStop({ key: 'Process', code: 'Escape', isComposing: true, repeat: false });
    assert.deepEqual(r.calls, ['stop']);
  } finally {
    r.restore();
    S.setState({ status: 'disconnected', opModeState: null, opModes: [] });
  }
});

test('Esc: an open list keeps the key press, so its release on that list counts, once', () => {
  const r = liveRobot({ opModeState: running('Drive', 5) });
  const up = (tagName, key = 'Escape') => A.onEscKeyUp({ key, code: key, target: { tagName } });
  try {
    A.onEscStop({ key: 'Escape', repeat: false });
    up('SELECT');
    assert.deepEqual(r.calls, ['stop'], 'a press the page saw is not counted again');
    r.calls.length = 0;
    A.onEscStop({ key: 'Escape', repeat: true });
    up('SELECT');
    assert.deepEqual(r.calls, ['stop'], 'held: the list took the press, the page saw only its repeats');
    r.calls.length = 0;
    up('BODY');
    up('SELECT', 'Enter');
    assert.deepEqual(r.calls, [], 'a release with no list (Esc pressed in another window), or of another key');
    A.onEscStop({ key: 'Escape', repeat: false });
    r.calls.length = 0;
    A.resetEscKey();
    up('INPUT');
    assert.deepEqual(r.calls, ['stop'], 'the last release was missed while the window was in the background');
  } finally {
    r.restore();
    S.setState({ status: 'disconnected', opModeState: null, opModes: [] });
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
  assert.match(app, /import \{ onEscKeyUp, onEscStop, resetEscKey, useStartPending \} from '\.\/robot\/autoStop';/, 'App.tsx loads the auto-stop module');
  assert.match(app, /window\.addEventListener\('keydown', onEscStop, true\)/, 'one capture-phase Esc listener');
  assert.match(app, /useLayoutEffect\(\(\) => \{\s+window\.addEventListener\('keydown', onEscStop, true\)/, 'before any page adds its own');
  assert.match(app, /window\.removeEventListener\('keydown', onEscStop, true\)/);
  assert.match(app, /window\.addEventListener\('keyup', onEscKeyUp, true\)/);
  assert.match(app, /window\.addEventListener\('focus', resetEscKey\)/);

  const ds = read('src/pages/DriverPage.tsx');
  assert.doesNotMatch(ds, /addEventListener\('keydown'/, 'OpMode Control has no Esc listener of its own');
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
  assert.match(mod, /void sendEscStop\(\);/);
  assert.match(mod, /onRobotMessage\(\(\) => \{/, 'a minimized window still checks (its timers slow down)');
  assert.doesNotMatch(mod, /\.preventDefault\(|\.stopPropagation\(/);
  assert.match(mod, /sentAt = performance\.now\(\);\s+const id = \+\+starts;/, "Kinetic's INIT and START are noted for the fail-safe");
});
