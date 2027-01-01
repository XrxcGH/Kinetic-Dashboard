// The robot stops responding while the app could move it (robot/silentGate.ts): the buttons that start motion are off and
// say why, a run that resends by itself (hold to run, the tester's timed run, a tuning test, the step test, the virtual
// gamepad) ends with its stop on the wire and does not go on when the robot is back, and STOP can be pressed while START
// still waits.  Generic device names only.  Never pass a DOM node to assert.equal (tests/solo/dom.mjs).
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setupDom } from './dom.mjs';

const TESTER = 'Kinetic Device Tester';
const DRIVE = 'Kinetic Drive Tuning';
const MECH = 'Kinetic Mechanism Tuning';
const WHY = 'The robot is not responding';
const DEVICES = [
  { name: 'lift', type: 'DcMotor', className: 'x.Motor' },
  { name: 'claw', type: 'Servo', className: 'x.Servo' },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let D;
let M;
before(async () => {
  globalThis.devicePixelRatio = 1; // the graphs read it when they load
  D = await setupDom('silent-commands', [
    `export { DeviceTester } from './src/pages/hardware/DeviceTester.tsx';`,
    `export { CalibrateStep } from './src/pages/mechanisms/CalibrateStep.tsx';`,
    `export { default as MechanismsPage, useMechPage } from './src/pages/MechanismsPage.tsx';`,
    `export { default as DriveTuningPage } from './src/pages/DriveTuningPage.tsx';`,
    `export { OpModesMenu } from './src/pages/shooter/OpModesMenu.tsx';`,
    `export { sendPause, gamepadFrame, neutralGamepad } from './src/pages/driver/gamepad/state.ts';`,
    `export { GamepadPanel } from './src/pages/driver/gamepad/GamepadPanel.tsx';`,
    `export { useDriving, setPadSlot } from './src/robot/drivingStore.ts';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { startRobotEvents } from './src/dashboard/robotEvents.ts';`,
    `export { ControlTuner, PID_DEFAULTS } from './src/widgets/special/TunerWidgets.tsx';`,
    `export { DialogHost } from './src/components/Modal.tsx';`,
    `export { newMechanism } from './src/mechanisms/types.ts';`,
    `export { useRunSession, setRunSettings } from './src/tuning/runSettings.ts';`,
  ]);
  M = D.M;
  D.win.document.hasFocus = () => true;
  globalThis.MutationObserver = D.win.MutationObserver;
  // A browser has one set of timers; here window.setInterval is jsdom's (a number) and clearInterval alone is node's.
  for (const k of ['clearInterval', 'clearTimeout']) {
    const own = globalThis[k];
    globalThis[k] = (h) => (typeof h === 'number' ? D.win[k](h) : own(h));
  }
});
after(() => D?.cleanup());

const pages = [];
afterEach(async () => {
  for (const p of pages.splice(0)) await p.unmount();
  await M.act(async () => M.useRobot.getState().disconnect());
});
async function mount(el) {
  const p = await D.mount(el);
  pages.push(p);
  return p;
}
const opmode = (name, state = 'RUNNING') => ({ t: 'opmodeState', name, state, ts: 1000 });
function connect(...msgs) {
  const sock = D.connect();
  sock.deliver({ t: 'opmodes', list: [TESTER, DRIVE, MECH, 'Shooter tuner'].map((name) => ({ name, group: 'Kinetic', flavor: 'TELEOP' })) });
  sock.deliver({ t: 'devices', devices: DEVICES, configName: 'Test robot' });
  for (const m of msgs) sock.deliver(m);
  return sock;
}
const quiet = (on) => M.act(async () => M.useRobot.setState({ notResponding: on }));
const button = (host, re) => [...host.querySelectorAll('button')].find((b) => re.test(b.textContent.trim()));
const isOff = (b, name) => {
  assert.ok(b, `${name}: there`);
  assert.equal(b.disabled, true, `${name}: off`);
  assert.equal(b.title, WHY, `${name}: says why`);
};
const click = (b) => M.act(async () => b.click());
const point = (b, type) => M.act(async () => b.dispatchEvent(new D.win.MouseEvent(type, { bubbles: true })));
/** What a button does while busy: .btn.busy takes no clicks (styles/theme.css). */
const takesClicks = (b) => !b.disabled && !b.classList.contains('busy');

function servoStep() {
  const kinetic = servo();
  const noop = () => {};
  return M.createElement(M.CalibrateStep, {
    name: 'Claw', kinetic, session: { directionsConfirmed: false, sweeps: [], setpointsRun: [], applied: {} }, issues: [], onBlocks: true, dispatch: noop, onEndGesture: noop, footer: null,
  });
}
const servo = () => ({ ...M.newMechanism('servo'), servo: 'claw' });
const menu = () => M.createElement(M.OpModesMenu, { names: ['Shooter tuner'], onChoose() {} });

// ------------------------------------------------------------------------------------------------ off, with the reason

test('the INIT buttons of Mechanisms, Drive Tuning, Hardware, Calibrate, and Shooter are off with the reason', async () => {
  const cases = {
    Mechanisms: [() => M.createElement(M.MechanismsPage), /^INIT Mechanism Tuning$/],
    'Drive Tuning': [() => M.createElement(M.DriveTuningPage), /^INIT Drive Tuning$/, { tuning: [] }],
    Hardware: [() => M.createElement(M.DeviceTester, { devices: DEVICES }), /^Start Device Tester$/],
    Calibrate: [servoStep, /^INIT the Device Tester$/],
    Shooter: [menu, /^INIT$/],
  };
  for (const [name, [el, re, features]] of Object.entries(cases)) {
    connect(opmode('', 'STOPPED'));
    if (features) await M.act(async () => M.useRobot.setState((s) => ({ hello: { ...s.hello, features: { ...s.hello.features, ...features } } })));
    const page = await mount(el());
    if (name === 'Shooter') await click(button(page.host, /OpModes/));
    if (name === 'Mechanisms') await M.act(async () => M.useMechPage.setState((s) => ({ mech: { ...s.mech, entries: [{ name: 'Claw', kinetic: servo(), warnings: [], dirty: false, session: { directionsConfirmed: false, sweeps: [], setpointsRun: [], applied: {} } }], selected: 'Claw' } })));
    const b = () => button(D.win.document.body, re);
    assert.equal(b()?.disabled, false, `${name}: on while the robot answers`);
    await quiet(true);
    isOff(b(), name);
    await quiet(false);
    assert.equal(b().disabled, false, `${name}: on again`);
    await pages.pop().unmount();
    await M.act(async () => M.useRobot.getState().disconnect());
  }
});

test('Shooter menu: START is off with the reason, STOP is on', async () => {
  const sock = connect(opmode('Shooter tuner', 'INIT'));
  const page = await mount(menu());
  await click(button(page.host, /^OpModes/));
  await quiet(true);
  isOff(button(page.host, /^START$/), 'START');
  const stop = button(page.host, /^STOP$/);
  assert.equal(takesClicks(stop), true);
  await click(stop);
  assert.deepEqual(sock.of('opmode').map((m) => m.action), ['stop']);
});

test('Device Tester: the run, Identify, and servo buttons are off with the reason; STOP ALL and Go limp still go out', async () => {
  M.useRunSession.setState({ practicedThisSession: true });
  const sock = connect(opmode(TESTER));
  const page = await mount(M.createElement(M.DeviceTester, { devices: DEVICES }));
  await quiet(true);
  isOff(page.host.querySelector('button.sp-hold'), 'Run');
  isOff(page.host.querySelector('[aria-label="Identify lift"]'), 'Identify');
  isOff(page.host.querySelector('[aria-label^="Jog claw"]'), 'jog');
  await click(page.host.querySelector('[aria-label="Stop all devices"]'));
  await click(page.host.querySelector('[data-srf-limp]'));
  assert.deepEqual(sock.of('hwSet').filter((m) => m.prop === 'stop' || m.prop === 'pwmEnable').map((m) => [m.prop, m.value ?? null]), [['stop', null], ['pwmEnable', 0]]);
});

test('Calibrate: the servo buttons are off and the card says why', async () => {
  connect(opmode(TESTER));
  const page = await mount(servoStep());
  await quiet(true);
  isOff(page.host.querySelector('[aria-label^="Jog claw"]'), 'jog');
  assert.match(page.host.textContent, /The robot is not responding, so the servo cannot be moved until it answers\./);
});

// ------------------------------------------------------------------------------------------------ STOP while START waits

test('STOP can be pressed while START waits: Shooter menu, Device Tester, and Calibrate', async () => {
  const cases = {
    Shooter: [menu, 'Shooter tuner', /^START$/, /^STOP$/],
    // these two have no button of their own that stays while the first command waits: INIT is unanswered, then the robot reports INIT
    'Device Tester': [() => M.createElement(M.DeviceTester, { devices: DEVICES }), TESTER, /^Start Device Tester$/, /^Stop the tester OpMode$/],
    Calibrate: [servoStep, TESTER, /^INIT the Device Tester$/, /^Stop the Device Tester$/],
  };
  for (const [name, [el, op, go, stopRe]] of Object.entries(cases)) {
    const sock = connect(name === 'Shooter' ? opmode(op, 'INIT') : opmode('', 'STOPPED'));
    const page = await mount(el());
    if (name === 'Shooter') await click(button(page.host, /^OpModes/));
    await click(button(page.host, go));
    assert.equal(sock.of('opmode').length, 1, `${name}: the first command waits`);
    if (name !== 'Shooter') await M.act(async () => sock.deliver(opmode(op, 'INIT')));
    const stop = button(page.host, stopRe);
    assert.ok(stop, name);
    assert.equal(takesClicks(stop), true, `${name}: STOP takes clicks`);
    await click(stop);
    assert.equal(sock.of('opmode').at(-1).action, 'stop', name);
    await pages.pop().unmount();
    await M.act(async () => M.useRobot.getState().disconnect());
  }
});

// ------------------------------------------------------------------------------------------------ runs that resend by themselves

const powers = (sock) => sock.of('hwSet').filter((m) => m.prop === 'power').map((m) => m.value);

test('hold to run: silence lets go, 0 goes out, and holding on does not start it again when the robot is back', async () => {
  M.useRunSession.setState({ practicedThisSession: true });
  await M.act(async () => M.setRunSettings({ requireHold: true }));
  try {
    const sock = connect(opmode(TESTER));
    const page = await mount(M.createElement(M.DeviceTester, { devices: DEVICES }));
    const hold = () => page.host.querySelector('button.sp-hold');
    await point(hold(), 'pointerdown');
    await M.act(async () => sleep(450));
    assert.ok(powers(sock).filter((v) => v !== 0).length >= 2, 'it resends while held');
    await quiet(true);
    const n = powers(sock).filter((v) => v !== 0).length;
    assert.equal(powers(sock).at(-1), 0);
    await M.act(async () => sleep(450));
    await quiet(false);
    await M.act(async () => sleep(450));
    assert.equal(powers(sock).filter((v) => v !== 0).length, n);
    assert.equal(powers(sock).at(-1), 0);
  } finally {
    await M.act(async () => M.setRunSettings({ requireHold: false }));
  }
});

test('the timed tester run: silence ends it with 0 on the wire, and it says why', async () => {
  M.useRunSession.setState({ practicedThisSession: true });
  D.win.localStorage.setItem('kinetic.hw.runSeconds.lift', '10');
  const sock = connect(opmode(TESTER));
  const page = await mount(M.createElement(M.DeviceTester, { devices: DEVICES }));
  await click(page.host.querySelector('button.sp-hold'));
  for (let i = 0; i < 50 && !powers(sock).length; i++) await M.act(async () => sleep(100));
  await M.act(async () => sleep(300));
  assert.ok(powers(sock).length >= 1);
  await quiet(true);
  const n = powers(sock).filter((v) => v !== 0).length;
  assert.equal(powers(sock).at(-1), 0);
  assert.match(D.win.document.body.textContent, /The robot is not responding, so Kinetic ended the run\./);
  await quiet(false);
  await M.act(async () => sleep(450));
  assert.equal(powers(sock).filter((v) => v !== 0).length, n);
});

test('a tuning test: silence sends STOP behind it, no held heartbeat goes out after, and no test starts while quiet', async () => {
  const sock = connect(opmode(DRIVE, 'INIT'));
  const spec = { test: 'DIRECTIONS', target: { kind: 'drive' }, params: {} };
  const started = M.testSession.start(spec, { holdToRun: true, latch: true });
  started.catch(() => undefined);
  assert.equal(sock.of('testStart').length, 1);
  await quiet(true);
  assert.equal(sock.of('testStop').length, 1);
  assert.equal(M.testSession.getState().stopReason, 'The robot is not responding, so Kinetic ended the test.');
  const held = sock.of('testHeartbeat').filter((m) => m.held).length;
  assert.equal(sock.of('testHeartbeat').at(-1).held, false);
  await M.act(async () => sleep(300));
  await quiet(false);
  await M.act(async () => sleep(2500));
  assert.equal(sock.of('testHeartbeat').filter((m) => m.held).length, held);
  await quiet(true);
  assert.equal(M.testSession.startBlockedReason('drive'), 'The robot is not responding.');
  await assert.rejects(M.testSession.start(spec), /not responding/);
  assert.equal(sock.of('testStart').length, 1);
});

test('the virtual gamepad: silence turns it off with "stop injecting" behind the old frames, and it stays off', async () => {
  const sock = connect(opmode('Drive'));
  const page = await mount(M.createElement(M.GamepadPanel));
  const box = () => page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]');
  await click(box());
  await M.act(async () => sleep(200));
  assert.ok(sock.of('gamepad').filter((m) => m.enabled).length >= 2);
  await quiet(true);
  const n = sock.of('gamepad').length;
  assert.equal(sock.of('gamepad').at(-1).enabled, false);
  assert.equal(box().disabled, true);
  assert.match(page.host.textContent, /The robot is not responding\./);
  await quiet(false);
  await M.act(async () => sleep(200));
  assert.equal(sock.of('gamepad').length, n);
});

test('the virtual gamepad: a page that stood still for longer than the robot waits turns it off, centers the sticks, and says why', async () => {
  const sock = connect(opmode('Drive'));
  const page = await mount(M.createElement(M.GamepadPanel));
  const box = () => page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]');
  const on = () => box().checked ?? box().getAttribute('aria-checked') === 'true';
  const held = () => [...page.host.querySelectorAll('button')].some((b) => /^Release all$/.test(b.textContent.trim()));
  const freeze = (ms) => M.act(async () => {
    const end = performance.now() + ms;
    while (performance.now() < end);
    await sleep(120);
  });
  const latch = () => M.act(async () => {
    const b = page.host.querySelector('.ds-pad-visual .vg-l3');
    for (const type of ['pointerdown', 'pointerup']) b.dispatchEvent(new D.win.MouseEvent(type, { bubbles: true, shiftKey: true }));
  });
  await latch();
  assert.ok(held(), 'a button stays down');
  await freeze(700);
  assert.ok(held(), 'off: nothing to turn off, so nothing changes');
  await click(box());
  await M.act(async () => sleep(150));
  assert.equal(on(), true, 'the pause was before it was turned on');
  assert.ok(!held(), 'turning it on starts at rest');
  await latch();
  await freeze(350);
  assert.equal(on(), true, 'a busy page goes on');
  assert.ok(held());
  const n = sock.of('gamepad').length;
  await freeze(700);
  assert.equal(on(), false);
  assert.ok(!held(), 'nothing is held any more');
  assert.deepEqual(sock.of('gamepad').slice(n).filter((m) => m.enabled), [], 'no frame after the pause');
  assert.equal(sock.of('gamepad').at(-1).enabled, false);
});

test('the virtual gamepad: turning it off or on lets go of latched buttons and sticks, so turning it on moves nothing', async () => {
  const sock = connect(opmode('Drive'));
  const page = await mount(M.createElement(M.GamepadPanel));
  const box = () => page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]');
  const on = () => box().checked ?? box().getAttribute('aria-checked') === 'true';
  const pad = (n) => [...page.host.querySelectorAll('[role=radio]')].find((b) => b.textContent.trim() === `gamepad${n}`);
  const latch = () => M.act(async () => {
    const b = page.host.querySelector('.ds-pad-visual .vg-l3');
    for (const type of ['pointerdown', 'pointerup']) b.dispatchEvent(new D.win.MouseEvent(type, { bubbles: true, shiftKey: true }));
  });
  const last = () => sock.of('gamepad').at(-1);
  for (const [how, off] of [['the switch', () => click(box())], ['another gamepad number', () => click(pad(2))]]) {
    await click(box());
    await latch();
    await M.act(async () => sleep(120));
    assert.deepEqual([on(), last().state.left_stick_button], [true, true], how);
    await off();
    assert.deepEqual([on(), last().enabled], [false, false], how);
    await click(box());
    const n = sock.of('gamepad').length;
    await M.act(async () => sleep(120));
    const sent = sock.of('gamepad').slice(n);
    assert.ok(sent.length > 0 && sent.every((m) => m.enabled && !m.state.left_stick_button), `${how}: on again`);
    await click(box());
  }
  // Latched while it is off: turning it on starts at rest, and only what is pressed after that goes out.
  await latch();
  const n = sock.of('gamepad').length;
  await click(box());
  await M.act(async () => sleep(120));
  const sent = sock.of('gamepad').slice(n);
  assert.ok(sent.length > 0 && sent.every((m) => m.enabled && !m.state.left_stick_button), 'latched while off');
  await latch();
  await M.act(async () => sleep(120));
  assert.equal(last().state.left_stick_button, true, 'pressed while on');
  await click(box());
  await click(pad(1)); // the choice is remembered
});

test('the virtual gamepad: what is latched in one OpMode is let go when the OpMode ends, inits, or starts, and it stays on', async () => {
  const sock = connect(opmode('Drive'));
  const page = await mount(M.createElement(M.GamepadPanel));
  await mount(M.createElement(M.ToastHost));
  const box = () => page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]');
  const latch = () => M.act(async () => {
    const b = page.host.querySelector('.ds-pad-visual .vg-l3');
    for (const type of ['pointerdown', 'pointerup']) b.dispatchEvent(new D.win.MouseEvent(type, { bubbles: true, shiftKey: true }));
  });
  const frames = async () => {
    const n = sock.of('gamepad').length;
    await M.act(async () => sleep(120));
    const sent = sock.of('gamepad').slice(n);
    assert.ok(sent.length > 0 && sent.every((m) => m.enabled), 'still on');
    assert.ok(sent.every((m) => m.stateTs === M.useRobot.getState().opModeState.ts), 'says which OpMode state it let go for');
    return sent.map((m) => m.state.left_stick_button);
  };
  await click(box());
  for (const [name, state] of [['Drive', 'STOPPED'], ['Drive', 'INIT'], ['Drive', 'RUNNING'], ['Other', 'INIT']]) {
    await latch();
    assert.ok((await frames()).every(Boolean), 'latched');
    await M.act(async () => sock.deliver({ ...opmode(name, state), ts: 2000 }));
    assert.ok((await frames()).every((v) => !v), `${name} ${state}`);
  }
  assert.match(D.win.document.body.textContent, /released because the OpMode changed/);
  // The same state again (a reconnect's first messages repeat it) keeps what the person holds.
  await latch();
  await M.act(async () => sock.deliver({ ...opmode('Other', 'INIT'), ts: 2000 }));
  assert.ok((await frames()).every(Boolean), 'the same state');
  // The same OpMode in INIT again, when the app never heard of the stop between, is a new run.
  await M.act(async () => sock.deliver({ ...opmode('Other', 'INIT'), ts: 3000 }));
  assert.ok((await frames()).every((v) => !v), 'the same OpMode again');
});

test('the virtual gamepad: only frames that can hold a locked input say which OpMode state they are for', () => {
  const op = opmode('Drive');
  const state = M.neutralGamepad();
  assert.equal(M.gamepadFrame(1, state, 'screen', op).stateTs, 1000);
  assert.equal(M.gamepadFrame(1, state, 'keyboard', op).stateTs, 1000);
  assert.deepEqual(M.gamepadFrame(2, state, 'physical', op), { t: 'gamepad', slot: 2, enabled: true, state });
  assert.deepEqual(M.gamepadFrame(2, state, 'screen', null), { t: 'gamepad', slot: 2, enabled: true, state });
});

test('the virtual gamepad: the badge says why the robot ignores it, in the words the robot sends', async () => {
  const sock = connect(opmode('Drive'));
  const page = await mount(M.createElement(M.GamepadPanel));
  const box = () => page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]');
  const badge = () => page.host.querySelector('.ds-pad-head [role=status]').textContent;
  const deliver = (...msgs) => M.act(async () => msgs.forEach((m) => sock.deliver(m)));
  const status = (injecting) => ({ t: 'gamepadStatus', slot1: { injecting }, slot2: { injecting: false } });
  const say = (msg) => ({ t: 'log', ts: 1000, level: 'warn', src: 'notify', msg });
  // The robot's own words, out of its source.
  const java = readFileSync(new URL('../../../robot/src/com/kinetic/core/GamepadInjector.java', import.meta.url), 'utf8').replace(/"\s*\+\s*"/g, '');
  const paused = (n) => `Virtual gamepad ${n} is paused after a gap`;
  const refused = (n) => `Another laptop or Kinetic window is driving gamepad ${n}.`;
  assert.ok(java.includes('"Virtual gamepad " + slot + " is paused after a gap'));
  assert.ok(java.includes('"Another laptop or Kinetic window is driving gamepad " + slot + ".'));
  await deliver(say(refused(1)));
  await click(box());
  await deliver(status(true));
  assert.match(badge(), /On as gamepad1/, 'an older message does not count');
  assert.equal(M.useDriving.getState().padSlot, 1);
  await deliver(status(false), say(paused(2)));
  assert.match(badge(), /not injecting yet/, 'the other gamepad');
  await deliver(say(paused(1)), say('Something else'));
  assert.match(badge(), /^Paused: let go of the sticks$/);
  await deliver(status(true));
  assert.match(badge(), /On as gamepad1/);
  await deliver(say(refused(1)));
  assert.match(badge(), /Refused/, 'though the robot reports injecting: true, for the other laptop');
  await deliver(status(false));
  assert.match(badge(), /Refused: turn it off and on/);
  await click(box());
  assert.equal(M.useDriving.getState().padSlot, null);
  await click(box());
  await deliver(status(true));
  assert.match(badge(), /On as gamepad1/);
});

test('the robot\'s "paused" message shows while the virtual gamepad is on, not after Kinetic turned it off by itself', async () => {
  const sock = connect(opmode('Drive'));
  M.startRobotEvents();
  const page = await mount(M.createElement(M.ToastHost));
  const seen = () => page.host.querySelector('.toast-stack').textContent.split('is paused after a gap').length - 1;
  const say = () => M.act(async () => sock.deliver({ t: 'log', ts: 1000, level: 'warn', src: 'notify', msg: 'Virtual gamepad 1 is paused after a gap in its messages. Let go.' }));
  await say();
  assert.equal(seen(), 0);
  M.setPadSlot(1);
  await say();
  M.setPadSlot(null);
  assert.equal(seen(), 1);
});

test('the pause of the send loop: by the steady clock, or a long one by the wall clock (a sleep the steady clock missed)', async () => {
  const { sendPause } = M;
  const t = (mono, wall) => ({ mono, wall });
  assert.equal(sendPause(null, t(9000, 9000)), null);
  assert.equal(sendPause(t(0, 0), t(500, 500)), null);
  assert.equal(sendPause(t(0, 0), t(501, 501)), 501);
  assert.equal(sendPause(t(0, 0), t(33, 600_000)), 600_000);
  assert.equal(sendPause(t(0, 0), t(33, 3000)), null, 'the clock was set');
  assert.equal(sendPause(t(0, 9000), t(33, 0)), null, 'and set back');
});

/** The PID tuner with its step test running. */
async function stepTest() {
  const sock = connect(
    opmode('Arm test'),
    { t: 'topics', topics: [{ id: 1, name: 'Arm/setpoint', type: 'double', writable: true }] },
  );
  const cfg = { ...M.PID_DEFAULTS, setpointTopic: 'Arm/setpoint', measTopic: 'Arm/pos', stepA: 0, stepB: 10, stepPeriod: 0.5 };
  await mount(M.createElement(M.DialogHost));
  const page = await mount(M.createElement(M.ControlTuner, { mode: 'pid', config: cfg, setConfig() {} }));
  await click(button(page.host, /^Start step test$/));
  await M.act(async () => sleep(50));
  await click([...D.win.document.querySelectorAll('button')].filter((b) => /^Start step test$/.test(b.textContent.trim())).at(-1));
  return { sock, page };
}

test('the step test: a value that the robot refuses ends it, and it says why', async () => {
  const { sock } = await stepTest();
  await mount(M.createElement(M.ToastHost));
  const first = sock.of('set');
  assert.ok(first.length >= 1);
  await M.act(async () => sock.deliver({ t: 'result', re: first.at(-1).req, ok: false, error: 'The value arrived 2.5 s late.' }));
  await M.act(async () => sleep(700));
  assert.equal(sock.of('set').length, first.length);
  assert.match(D.win.document.body.textContent, /Step test stopped: The value arrived 2\.5 s late\./);
});

test('the step test: silence ends it, and the setpoint does not move again when the robot is back', async () => {
  const { sock, page } = await stepTest();
  await M.act(async () => sleep(700));
  assert.ok(sock.of('set').length >= 2);
  await quiet(true);
  const n = sock.of('set').length;
  isOff(button(page.host, /^Start step test$/), 'Start step test');
  await quiet(false);
  await M.act(async () => sleep(700));
  assert.equal(sock.of('set').length, n);
});

test('the virtual gamepad: Command lets go of every drive key (a Mac sends no release of a key while it is held)', async () => {
  const sock = connect(opmode('Drive', 'RUNNING'));
  const page = await mount(M.createElement(M.GamepadPanel));
  const key = (type, init) => M.act(async () => D.win.dispatchEvent(new D.win.KeyboardEvent(type, { bubbles: true, cancelable: true, ...init })));
  const stick = async () => {
    await M.act(async () => sleep(120));
    return sock.of('gamepad').at(-1).state.left_stick_y;
  };
  await click([...page.host.querySelectorAll('button')].find((b) => /^Keyboard$/.test(b.textContent.trim())));
  await click(page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]'));
  await key('keydown', { code: 'KeyW', key: 'w' });
  assert.ok((await stick()) !== 0);
  await key('keydown', { code: 'MetaLeft', key: 'Meta', metaKey: true });
  assert.equal((await stick()) === 0, true);
  await key('keyup', { code: 'MetaLeft', key: 'Meta' });
  assert.equal((await stick()) === 0, true);
  await click(page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]'));
});
/** The gamepad with the Keyboard input: key(type, code, shift, repeat), and the frames of the next 120 ms. */
async function keyboardPad(sock) {
  const page = await mount(M.createElement(M.GamepadPanel));
  const toasts = await mount(M.createElement(M.ToastHost));
  await click([...page.host.querySelectorAll('button')].find((b) => /^Keyboard$/.test(b.textContent.trim())));
  const box = () => page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]');
  const key = (type, code, shiftKey = false, repeat = false) => M.act(async () => D.win.dispatchEvent(new D.win.KeyboardEvent(type, { bubbles: true, cancelable: true, code, key: code, shiftKey, repeat })));
  const y = async () => {
    const n = sock.of('gamepad').length;
    await M.act(async () => sleep(120));
    const sent = sock.of('gamepad').slice(n);
    assert.ok(sent.length > 0 && sent.every((m) => m.enabled), 'it stays on');
    return [...new Set(sent.map((m) => m.state.left_stick_y))];
  };
  const badge = () => page.host.querySelector('.ds-pad-head [role=status]').textContent;
  return { box, key, y, badge, said: () => /let go of every key, then press again/.test(toasts.host.textContent + D.win.document.body.textContent) };
}

test('the virtual gamepad: at INIT, START, and STOP held keys stop driving until all are let go, and a held Shift still means half speed', async () => {
  const sock = connect(opmode('Drive', 'STOPPED'));
  const { box, key, y, badge, said } = await keyboardPad(sock);
  await click(box());
  let ts = 2000;
  for (const state of ['INIT', 'RUNNING', 'STOPPED']) {
    await key('keydown', 'ShiftLeft', true);
    await key('keydown', 'KeyW', true);
    await key('keydown', 'KeyS', true);
    await key('keyup', 'KeyS', true);
    assert.deepEqual(await y(), [-0.5], `before ${state}`);
    await M.act(async () => sock.deliver({ ...opmode('Drive', state), ts: ts++ }));
    await key('keydown', 'KeyW', true, true); // the keyboard repeats only the last key pressed
    assert.deepEqual(await y(), [0], `${state}: held from before`);
    assert.match(badge(), /^Paused: let go of the keys$/);
    assert.equal(said(), true);
    await key('keydown', 'KeyD', true);
    await key('keyup', 'KeyW', true);
    assert.deepEqual([...(await y()), sock.of('gamepad').at(-1).state.left_stick_x], [0, 0], `${state}: one key is still down`);
    await key('keyup', 'KeyD', true);
    assert.doesNotMatch(badge(), /Paused/);
    await key('keydown', 'KeyW', true);
    assert.deepEqual(await y(), [-0.5], `${state}: pressed again, Shift was never let go`);
    await key('keyup', 'ShiftLeft');
    assert.deepEqual(await y(), [-1], `${state}: without Shift`);
    await key('keyup', 'KeyW');
  }
});

test('the virtual gamepad: turning it on, also after a blur, does not drive with keys held from before, and Shift is known', async () => {
  const sock = connect(opmode('Drive'));
  const { box, key, y, badge } = await keyboardPad(sock);
  await key('keydown', 'KeyW', true); // Shift went down in a text field: only the event knows
  await click(box());
  assert.deepEqual(await y(), [0]);
  await key('keyup', 'KeyW', true);
  await key('keydown', 'KeyW', true);
  assert.deepEqual(await y(), [-0.5]);
  await M.act(async () => D.win.dispatchEvent(new D.win.Event('blur')));
  await click(box());
  await key('keydown', 'KeyW', true, true);
  assert.deepEqual(await y(), [0], 'held all the time');
  assert.match(badge(), /^Paused: let go of the keys$/);
  await key('keyup', 'KeyW', true);
  await key('keydown', 'KeyW', true);
  assert.deepEqual(await y(), [-0.5]);
  await key('keyup', 'ShiftRight');
  assert.deepEqual(await y(), [-1]);
  await key('keyup', 'KeyW');
});

test('the virtual gamepad: a stick held with the mouse at START drives again only after the next press', async () => {
  const sock = connect(opmode('Drive', 'INIT'));
  const page = await mount(M.createElement(M.GamepadPanel));
  await click([...page.host.querySelectorAll('button')].find((b) => /^On-screen$/.test(b.textContent.trim())));
  await click(page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]'));
  const [stick, trigger] = ['.vg-stick', '.vg-trig'].map((q) => page.host.querySelector(`.ds-pad-visual ${q}`));
  const at = (el, type, clientY) => M.act(async () => el.dispatchEvent(Object.assign(new D.win.MouseEvent(type, { bubbles: true, clientY }), { pointerId: 1 })));
  const last = () => (({ left_stick_y, left_trigger }) => [left_stick_y, left_trigger > 0])(sock.of('gamepad').at(-1).state);
  const frames = () => M.act(async () => sleep(80));
  await at(stick, 'pointerdown', 1);
  await at(trigger, 'pointerdown', 1);
  await frames();
  assert.deepEqual(last(), [1, true]);
  await M.act(async () => sock.deliver({ ...opmode('Drive', 'RUNNING'), ts: 2000 }));
  await at(stick, 'pointermove', 2);
  await at(trigger, 'pointermove', 2);
  await frames();
  assert.deepEqual(last(), [0, false], 'a move of 1 px does not bring it back');
  await at(stick, 'pointerup', 2);
  await at(stick, 'pointerdown', 2);
  await frames();
  assert.deepEqual(last(), [1, false]);
  await at(stick, 'pointerup', 2);
});

test('the virtual gamepad: an INIT or START from Kinetic has a frame at rest in front of it', async () => {
  const sock = connect(opmode('Drive', 'INIT'));
  const page = await mount(M.createElement(M.GamepadPanel));
  await click(page.host.querySelector('.ds-pad-enable input, .ds-pad-enable [role=switch]'));
  await M.act(async () => {
    const b = page.host.querySelector('.ds-pad-visual .vg-l3');
    for (const type of ['pointerdown', 'pointerup']) b.dispatchEvent(new D.win.MouseEvent(type, { bubbles: true, shiftKey: true }));
    await sleep(80);
  });
  assert.equal(sock.of('gamepad').at(-1).state.left_stick_button, true);
  await M.act(async () => void M.useRobot.getState().opMode('start', 'Drive').catch(() => undefined));
  const start = sock.sent.findIndex((m) => m.t === 'opmode' && m.action === 'start');
  assert.equal(sock.sent.slice(0, start).filter((m) => m.t === 'gamepad').at(-1).state.left_stick_button, false);
});