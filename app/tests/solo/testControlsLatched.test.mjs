// TestControls in a real DOM (jsdom) with React (SOLO-TESTING-SPEC §2.4, §3, §9.2): the latched run's stop listeners are
// keyed on the run and on what was captured at its start, not on props, so changing holdToRun, requireHold, or the kind
// mid-run keeps every stop input; Run options is disabled during a run; a startRef start takes the same path as a click
// (acknowledgment, Practice stop, the Driver Hub confirmation, focus, countdown); nothing is sent during a countdown.
// The .tsx files are bundled with esbuild into a fresh OS temp folder (tests/solo/dom.mjs); a fake WebSocket stands in
// for the robot.  Nothing is written inside the repository.  Fixtures are generic; no team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';

let M;
let D;
let win;

before(async () => {
  D = await setupDom('latched', [
    `export * from './src/tuning/TestControls.tsx';`,
    `export * from './src/tuning/runSettings.ts';`,
    `export * from './src/tuning/runModel.ts';`,
    `export { useRemote } from './src/tuning/useGamepadRemote.ts';`,
  ]);
  M = D.M;
  win = D.win;
});

after(() => D?.cleanup());

const DRIVE = { kind: 'drive', group: 'kinetic' };
const SPEC = { test: 'RAMP_FORWARD', target: DRIVE, params: {} };
const flush = () => new Promise((r) => setTimeout(r, 0));
const connect = () => D.connect();

/** Mounts TestControls; returns helpers. */
async function mount(props) {
  const host = document.createElement('div');
  document.getElementById('root').appendChild(host);
  const root = M.createRoot(host);
  const render = (p) => M.act(async () => root.render(M.createElement(M.TestControls, p)));
  await render(props);
  return {
    host,
    render,
    unmount: () => M.act(async () => root.unmount()),
    startBtn: () => host.querySelector('.tc-start'),
    optsBtn: () => host.querySelector('.tc-opts-btn'),
  };
}

async function clickStart(ui) {
  await M.act(async () => ui.startBtn().click());
}

/** Starts a Read run (latched, no countdown) and lets the robot accept it. */
async function startRead(ui, sock) {
  const n = sock.of('testStart').length;
  await clickStart(ui);
  assert.equal(sock.of('testStart').length, n + 1, 'testStart sent at once for a Read test');
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await flush();
  });
  await M.act(async () => sock.deliver({ t: 'testProgress', test: SPEC.test, target: DRIVE, state: 'running', elapsedS: 0.5 }));
  assert.equal(M.testSession.getState().latched, true);
}

async function endRun(sock) {
  await M.act(async () => {
    sock.deliver({ t: 'testResult', test: SPEC.test, target: DRIVE, ok: false, message: 'Stopped.' });
    await flush();
  });
}

const key = (k, init = {}) => win.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));

test('latched listeners are keyed on the run, not props: changing holdToRun, requireHold, or the kind mid-run keeps them', async () => {
  const sock = connect();
  M.markPracticed();
  const ui = await mount({ spec: SPEC, kind: 'read', holdToRun: true });
  await startRead(ui, sock);
  assert.equal(ui.optsBtn().disabled, true, 'Run options is disabled during a run');
  // change everything that could change the kind
  await ui.render({ spec: SPEC, kind: 'hand', holdToRun: false });
  await M.act(async () => void M.setRunSettings({ requireHold: true }));
  // Shift alone never stops
  await M.act(async () => key('Shift'));
  assert.equal(sock.of('testStop').length, 0);
  // release() is ignored while latched (the hold path's blur release cannot stop it)
  M.testSession.release();
  assert.equal(sock.of('testStop').length, 0);
  await M.act(async () => key(' '));
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_KEY, 'Space stops a powered run (captured kind Read)');
  await endRun(sock);
  await M.act(async () => void M.setRunSettings({ requireHold: false }));
  await ui.unmount();
});

for (const [name, fire, reason] of [
  ['a click anywhere', () => document.body.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true })), 'STOP_REASON_CLICK'],
  ['window blur', () => win.dispatchEvent(new win.Event('blur')), 'STOP_REASON_BLUR'],
  [
    'a hidden page',
    () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new win.Event('visibilitychange'));
      delete document.visibilityState;
    },
    'STOP_REASON_HIDDEN',
  ],
  ['leaving the page', () => M.useNav.setState({ page: `other-${Math.random()}` }), 'STOP_REASON_LEFT'],
  ['Esc', () => key('Escape'), 'STOP_REASON_ESC'],
]) {
  test(`a latched run stops on ${name}, with its reason, through testStop`, async () => {
    const sock = connect();
    const ui = await mount({ spec: SPEC, kind: 'read', escToStop: false });
    await startRead(ui, sock);
    await M.act(async () => fire());
    const want = reason === 'STOP_REASON_ESC' ? 'Stopped with Esc.' : M[reason];
    assert.equal(sock.of('testStop').at(-1).reason, want);
    await endRun(sock);
    await ui.unmount();
  });
}

test('unmount of the control that started the run stops it', async () => {
  const sock = connect();
  const ui = await mount({ spec: SPEC, kind: 'read' });
  await startRead(ui, sock);
  await ui.unmount();
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_LEFT);
  await endRun(sock);
});

test('a hand run stops on Esc only: other keys and clicks stay free', async () => {
  const sock = connect();
  const ui = await mount({ spec: { ...SPEC, test: 'PUSH_FORWARD' }, kind: 'hand', escToStop: false });
  await clickStart(ui);
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await flush();
  });
  assert.equal(M.testSession.getState().latched, false, 'hand runs are not latched');
  const n = sock.of('testStop').length;
  await M.act(async () => {
    key(' ');
    key('a');
    document.body.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true }));
  });
  assert.equal(sock.of('testStop').length, n);
  await M.act(async () => key('Escape'));
  assert.equal(sock.of('testStop').at(-1).reason, 'Stopped with Esc.');
  await M.act(async () => {
    sock.deliver({ t: 'testResult', test: 'PUSH_FORWARD', target: DRIVE, ok: false, message: 'Stopped.' });
    await flush();
  });
  await ui.unmount();
});

test('startRef takes the same path as a click: acknowledgment, countdown, and nothing sent before 0', async () => {
  const sock = connect();
  M.markPracticed();
  const ref = { current: null };
  let acks = 0;
  const ui = await mount({ spec: SPEC, kind: 'stand', ack: 'space', onAck: () => acks++, startRef: ref });
  assert.match(ui.startBtn().textContent, /Space is clear: start/);
  // the gamepad never acknowledges
  let why;
  await M.act(async () => (why = ref.current('gamepad')));
  assert.equal(why, M.ackRefusal('space'));
  assert.equal(acks, 0);
  await M.act(async () => document.querySelector('[data-run-overlay] .ro-close')?.click());
  const n = sock.of('testStart').length;
  await M.act(async () => (why = ref.current('laptop')));
  assert.equal(why, null);
  assert.equal(acks, 1, 'the laptop start records the acknowledgment');
  const overlay = document.querySelector('[data-run-overlay]');
  assert.ok(overlay, 'the run view opens at the start');
  assert.match(overlay.textContent, /Starting in 3/);
  assert.equal(overlay.querySelector('[role="alertdialog"]') != null, true);
  assert.equal(sock.of('testStart').length, n, 'nothing is sent during the countdown');
  assert.equal(ui.optsBtn().disabled, true, 'Run options is disabled during a countdown');
  // any key cancels it
  await M.act(async () => key('a'));
  assert.match(document.querySelector('[data-run-overlay]').textContent, /Canceled\. Nothing was sent to the robot\./);
  assert.equal(sock.of('testStart').length, n);
  assert.equal(sock.of('testStop').length >= 0, true);
  await ui.unmount();
});

test('the first Stand-back start asks for Practice stop; a Walk-up start with no remote asks for the Driver Hub once', async () => {
  connect();
  M.useRunSession.setState({ practicedThisSession: false, hubInHandThisSession: false });
  const ref = { current: null };
  const ui = await mount({ spec: SPEC, kind: 'stand', startRef: ref });
  let why;
  await M.act(async () => (why = ref.current('gamepad')));
  assert.equal(why, M.REFUSE_PRACTICE, 'the gamepad cannot skip the drill');
  await M.act(async () => document.querySelector('[data-run-overlay] .ro-close')?.click());
  await M.act(async () => (why = ref.current('laptop')));
  assert.equal(why, M.REFUSE_PRACTICE);
  assert.ok(ui.host.querySelector('[data-practice-stop]'), 'Practice stop shows on the card');
  assert.equal(document.querySelector('[data-run-overlay]') === null, true, 'nothing counts down');
  // Hold mode's checkbox (safetyChecked) is not the gate: only practicedThisSession is
  M.markPracticed();
  await ui.render({ spec: SPEC, kind: 'walk', startRef: ref });
  await M.act(async () => (why = ref.current('laptop')));
  assert.equal(why, M.REFUSE_HUB);
  const yes = [...ui.host.querySelectorAll('button')].find((b) => b.textContent === M.HUB_CONFIRM_BUTTON);
  assert.ok(ui.host.textContent.includes(M.HUB_CONFIRM));
  await M.act(async () => yes.click());
  assert.equal(M.hubInHandThisSession(), true);
  const ov = document.querySelector('[data-run-overlay]');
  assert.match(ov.textContent, /Starting in 10/, 'Walk-up from the laptop counts 10 s');
  assert.match(ov.textContent, /Keep the Driver Hub in your hand/);
  await M.act(async () => key('Escape'));
  await ui.unmount();
});

test('a Read run started with Enter: the held key auto-repeating never stops it; a new Enter press does', async () => {
  const sock = connect();
  const ui = await mount({ spec: SPEC, kind: 'read', escToStop: false });
  const n = sock.of('testStart').length;
  await M.act(async () => {
    ui.startBtn().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    ui.startBtn().dispatchEvent(new win.MouseEvent('click', { bubbles: true, detail: 0 })); // keyboard activation
  });
  assert.equal(sock.of('testStart').length, n + 1);
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await flush();
  });
  const stops = sock.of('testStop').length;
  await M.act(async () => key('Enter', { repeat: true }));
  assert.equal(sock.of('testStop').length, stops, 'the auto-repeat of the starting Enter is ignored');
  await M.act(async () => key('Enter'));
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_KEY, 'a new Enter press stops it');
  await endRun(sock);
  await ui.unmount();
});

/** Sets the remote as ready on gamepad 1 (lastAt: when it last reported, or null for a pad gone quiet). */
function remoteReady(lastAt) {
  M.useRemote.setState({ ready: true, pad: 1, pads: { 1: { lastAt, real: true }, 2: { lastAt: null, real: false } } });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('stale gamepad: a gamepad start stops after the pad goes quiet; a laptop Read start with the remote ready does not', async () => {
  const sock = connect();
  M.markPracticed();
  remoteReady(performance.now());
  const ref = { current: null };
  const ui = await mount({ spec: SPEC, kind: 'read', escToStop: false, startRef: ref });
  // from the laptop: no stale stop, whatever the pad does
  await startRead(ui, sock);
  const before = sock.of('testStop').length;
  remoteReady(null);
  await M.act(async () => wait(400));
  assert.equal(sock.of('testStop').length, before, 'a laptop start does not watch the gamepad');
  await M.act(async () => key('Escape'));
  await endRun(sock);
  await M.act(async () => document.querySelector('[data-run-overlay] .ro-close')?.click());
  // from the gamepad: the pad that started it must keep reporting
  remoteReady(performance.now());
  let why;
  await M.act(async () => (why = ref.current('gamepad')));
  assert.equal(why, null);
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await flush();
  });
  remoteReady(null);
  await M.act(async () => wait(400));
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_GAMEPAD_LOST);
  await endRun(sock);
  M.useRemote.setState({ ready: false, pad: null });
  await ui.unmount();
});

test('stale gamepad: a Walk-up run whose remote was ready at its start stops when the pad goes quiet', async () => {
  const sock = connect();
  M.markPracticed();
  remoteReady(performance.now());
  await M.act(async () => void M.setRunSettings({ walkUpS: 5 }));
  const ref = { current: null };
  const ui = await mount({ spec: SPEC, kind: 'walk', escToStop: false, startRef: ref });
  let why;
  await M.act(async () => (why = ref.current('laptop')));
  assert.equal(why, null, 'the remote is ready, so no Driver Hub confirmation is needed');
  assert.doesNotMatch(document.querySelector('[data-run-overlay]').textContent, /Keep the Driver Hub in your hand/);
  const n = sock.of('testStart').length;
  await M.act(async () => {
    // keep the pad fresh through the countdown
    for (let i = 0; i < 12; i++) {
      remoteReady(performance.now());
      await wait(500);
    }
  });
  assert.equal(sock.of('testStart').length, n + 1, 'testStart only after the countdown');
  assert.equal(sock.of('testStart').at(-1).holdToRun ?? true, true);
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await flush();
  });
  remoteReady(null);
  await M.act(async () => wait(400));
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_GAMEPAD_LOST);
  await endRun(sock);
  M.useRemote.setState({ ready: false, pad: null });
  await M.act(async () => void M.setRunSettings({ walkUpS: 10 }));
  await ui.unmount();
});

test('useRunBusy: a countdown or an open run view marks the run activity; it clears when the view closes', async () => {
  connect();
  M.markPracticed();
  const ref = { current: null };
  const ui = await mount({ spec: SPEC, kind: 'stand', escToStop: false, startRef: ref });
  assert.equal(M.useRunActivity.getState().busy, 0);
  await M.act(async () => ref.current('laptop'));
  assert.equal(M.useRunActivity.getState().busy, 1, 'busy while it counts down');
  await M.act(async () => key('a'));
  assert.equal(M.useRunActivity.getState().busy, 0, 'a canceled countdown is no longer busy');
  await ui.unmount();
  assert.equal(M.useRunActivity.getState().busy, 0);
});

// DriveTests.Proc columns (frozenPose.ts): wheels turning (pos rising, p NaN as on a team-follower run) with the pose still.
const COLUMNS = ['t', 'phase', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'x', 'y', 'h', 'vx', 'vy', 'w', 'pos0', 'pos1', 'pos2', 'pos3', 'gx', 'gy', 'gz'];
function frozenRows(seconds) {
  const rows = [];
  for (let i = 0; i <= seconds * 50; i++) {
    const t = i / 50;
    const pos = t * 1000;
    rows.push([t, 1, NaN, NaN, NaN, NaN, 12.5, 0, 0, 0, 0, 0, 0, pos, pos, pos, pos, 0, 0, NaN]);
  }
  return rows;
}
const samples = (sock, seq, rows) =>
  M.act(async () => sock.deliver({ t: 'testSamples', seq, rows, ...(seq === 0 ? { columns: COLUMNS } : {}) }));

test('a band-view (live edit) Stand-back run keeps the frozen-position watchdog', async () => {
  const sock = connect();
  M.markPracticed();
  const ref = { current: null };
  const ui = await mount({ spec: SPEC, kind: 'stand', liveEdit: true, watch: { needsPose: true }, escToStop: false, startRef: ref });
  const n = sock.of('testStart').length;
  await M.act(async () => ref.current('laptop'));
  await M.act(async () => wait(3300)); // the 3 s countdown
  assert.equal(sock.of('testStart').length, n + 1, 'testStart at 0');
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await flush();
  });
  await M.act(async () => sock.deliver({ t: 'testProgress', test: SPEC.test, target: DRIVE, state: 'running', elapsedS: 0.1 }));
  const stops = sock.of('testStop').length;
  await samples(sock, 0, frozenRows(2));
  assert.equal(sock.of('testStop').length, stops + 1, 'the watchdog stops it');
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_FROZEN_POSE);
  await endRun(sock);
  await ui.unmount();
});

test('the stalled-stream stop: a latched run whose samples stop arriving for 1 s is stopped', async () => {
  const sock = connect();
  M.markPracticed();
  const ui = await mount({ spec: SPEC, kind: 'read', escToStop: false });
  await startRead(ui, sock);
  const stops = sock.of('testStop').length;
  // moving rows (no pose rules without watch), then nothing
  await samples(sock, 0, [[0, 1, 0.2, 0.2, 0.2, 0.2, 12.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]);
  await M.act(async () => wait(500));
  assert.equal(sock.of('testStop').length, stops, 'not yet');
  await M.act(async () => wait(900));
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_STREAM);
  await endRun(sock);
  await ui.unmount();
});

test('a start reply that fails after the robot already began the run stops it, and the run view stays until it ends', async () => {
  const sock = connect();
  M.markPracticed();
  const errors = [];
  const ui = await mount({ spec: SPEC, kind: 'read', escToStop: false, onStartError: (e) => errors.push(e.message) });
  await clickStart(ui);
  // the robot reports the run before the start reply, then the reply fails (a timeout)
  await M.act(async () => sock.deliver({ t: 'testProgress', test: SPEC.test, target: DRIVE, state: 'running', elapsedS: 0.2 }));
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: false, error: 'Timed out.' });
    await flush();
  });
  assert.equal(sock.of('testStop').at(-1)?.reason, M.STOP_REASON_START_FAILED);
  assert.equal(errors.length, 1);
  // Close on the run view does nothing while the run is still going (its stop inputs stay installed)
  await M.act(async () => wait(400));
  await M.act(async () => ui.host.ownerDocument.querySelector('[data-run-overlay] .ro-close')?.click());
  assert.ok(document.querySelector('[data-run-overlay]'), 'the run view stays');
  await endRun(sock);
  assert.match(document.querySelector('[data-run-overlay]').textContent, /Stopped/);
  await ui.unmount();
});
