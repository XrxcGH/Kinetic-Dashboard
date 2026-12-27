// Old values outside the Dashboard's card frame: while the robot is silent, and after the connection is lost, the pages say
// "Last values, 0:20 ago", and no old reading reads as good, live, or 0.  The real store and pages in a DOM, with a fake
// robot socket.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HELLO, setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  globalThis.devicePixelRatio ??= 1; // uPlot reads it at load
  D = await setupDom('oldvalues', [
    `export { contact } from './src/robot/store.ts';`,
    `export { cardOldSince } from './src/dashboard/staleCard.ts';`,
    `export { useBatteryStatus } from './src/robot/selectors.ts';`,
    `export { basicWidgets } from './src/widgets/basic/index.ts';`,
    `export { HubTable } from './src/widgets/special/HubHealthWidget.tsx';`,
    `export { TunerLive, FLYWHEEL_DEFAULTS } from './src/widgets/special/TunerWidgets.tsx';`,
    `export { default as HardwarePage } from './src/pages/HardwarePage.tsx';`,
    `export { default as AutosPage } from './src/pages/AutosPage.tsx';`,
    `export { default as ShooterPage } from './src/pages/ShooterPage.tsx';`,
    `export { default as DriverPage } from './src/pages/DriverPage.tsx';`,
    `export { default as VisionPage } from './src/pages/VisionPage.tsx';`,
    `export { default as MechanismsPage, mechDispatch } from './src/pages/MechanismsPage.tsx';`,
    `export { default as TunablesPage } from './src/pages/TunablesPage.tsx';`,
    `export { default as TestDayPage } from './src/pages/TestDayPage.tsx';`,
    `export { useAutoBuilder } from './src/autobuilder/store.ts';`,
    `export { TrajectoryView, TRAJECTORY_DEFAULTS } from './src/widgets/special/TrajectoryWidget.tsx';`,
    `export { drawPoses } from './src/widgets/special/fieldRobots.ts';`,
    `export { newFrameState } from './src/widgets/special/fieldFrame.ts';`,
    `export { readField } from './src/widgets/special/fieldReadout.ts';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
  globalThis.sessionStorage = D.win.sessionStorage;
  D.win.HTMLCanvasElement.prototype.getContext = () => null;
  D.win.HTMLElement.prototype.scrollIntoView = () => {};
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms) => M.act(async () => new Promise((r) => setTimeout(r, ms)));
const state = (name, st, ts = 1000) => ({ t: 'opmodeState', name, state: st, ts });
const topic = (name, type = 'double', meta) => ({ name, type, writable: false, ...(meta ? { meta } : {}) });
const HUB = { name: 'Hub A', type: 'LynxModule', className: 'LynxModule', connection: '' };
const VALUES = { 'Robot/Battery': 12.9, 'HW/Hub A/inputV': 12.9, 'Field/Robot': [10, 20, 0] };

/** The connection of the last start(). */
let robot;
async function start(op) {
  let sock;
  await M.act(async () => {
    sock = D.connect();
    sock.deliver({ ...HELLO, robot: { name: 'Test Robot', sim: true }, features: { ...HELLO.features, diag: true } });
    sock.deliver({ t: 'devices', configName: 'Test', devices: [HUB] });
    sock.deliver({ t: 'topics', topics: [topic('Robot/Battery'), topic('HW/Hub A/inputV'), topic('Field/Robot', 'double[]', { kind: 'pose' })] });
    sock.deliver({ t: 'opmodes', list: [{ name: 'Drive', flavor: 'TELEOP', group: '' }] });
    sock.deliver(op ?? state('$Stop$Robot$', 'STOPPED'));
    sock.deliver({ t: 'telemetry', ts: 1000, opMode: 'Drive', items: [{ k: 'Lift', v: 'READY' }] });
    sock.deliver({ t: 'values', ts: 1000, v: VALUES });
  });
  await wait(60);
  robot = sock;
  return sock;
}
const goSilent = () =>
  M.act(async () => {
    robot.send = () => {}; // an answer to a ping would make the robot respond again
    M.contact.silent();
    M.useRobot.setState({ notResponding: true });
  });
const lose = (sock) =>
  M.act(async () => {
    sock.readyState = 3;
    sock.onclose?.({});
  });
const card = (type, config) => {
  const def = M.basicWidgets.find((d) => d.type === type);
  return M.createElement(def.component, { id: 'w', config: { ...def.defaultConfig(), ...config }, setConfig() {}, width: 330, height: 260, editing: false });
};
const OLD = /Last values, \d:\d\d ago/;

for (const page of ['HardwarePage', 'AutosPage', 'ShooterPage', 'DriverPage']) {
  test(`${page}: one line says how old the values are, while the robot is silent and after a loss`, async () => {
    const sock = await start();
    const p = await D.mount(M.createElement(M[page]));
    const lines = () => p.host.textContent.match(new RegExp(OLD, 'g'))?.length ?? 0;
    assert.equal(lines(), 0, 'live');
    await goSilent();
    assert.equal(lines(), 1, 'silent');
    assert.doesNotMatch(p.host.textContent, /● Live/);
    await lose(sock);
    assert.equal(lines(), 1, 'lost');
    await p.unmount();
  });
}

test('OpMode Control: while the robot is silent nothing says Running, and the time stands still', async () => {
  const sock = await start(state('Drive', 'RUNNING'));
  const p = await D.mount(M.createElement(M.DriverPage));
  const q = (s) => p.host.querySelector(s);
  assert.equal(q('.ds-pill').textContent, 'Running');
  assert.ok(q('.ds-clock.live'));
  await goSilent();
  assert.equal(q('.ds-pill').textContent, 'Not responding');
  assert.ok(q('.ds-pill.off'));
  assert.doesNotMatch(p.host.querySelector('.ds-run').textContent, /Running/);
  assert.match(q('.ds-status-right').textContent, /Last known time/);
  assert.equal(q('.ds-clock.live'), null);
  assert.equal(p.host.querySelector('.ds-item .badge.ok'), null);
  const held = q('.ds-clock').textContent;
  await wait(400);
  assert.equal(q('.ds-clock').textContent, held);
  await M.act(async () => {
    M.useRobot.setState({ notResponding: false });
    sock.deliver(state('Drive', 'RUNNING'));
  });
  assert.equal(q('.ds-pill').textContent, 'Running');
  await p.unmount();
});

test('hubs: an old input voltage is not Good, and a low one keeps its warning', async () => {
  const sock = await start();
  const p = await D.mount(M.createElement(M.HubTable, { page: true }));
  assert.match(p.host.textContent, /Good/);
  await goSilent();
  assert.match(p.host.textContent, /12\.90 V/);
  assert.match(p.host.textContent, /Not live/);
  assert.doesNotMatch(p.host.textContent, /Good/);
  await M.act(async () => sock.deliver({ t: 'values', ts: 1100, v: { 'HW/Hub A/inputV': 11.5 } }));
  await wait(60);
  await goSilent();
  assert.match(p.host.textContent, /Low: charge it/);
  await p.unmount();
});

test('battery: an old reading is never Good or Under load, and is rated again once the robot sends it', async () => {
  let sock = await start();
  const parts = [
    await D.mount(M.createElement(() => M.useBatteryStatus()?.status ?? 'none')),
    await D.mount(card('battery')),
    await D.mount(card('voltage', { topic: 'Robot/Battery' })),
  ];
  const text = () => parts.map((p) => p.host.innerHTML).join('\n');
  await wait(150);
  assert.match(text(), /Good/);
  await goSilent();
  assert.doesNotMatch(text(), /good/i);
  await M.act(async () => sock.deliver(state('Drive', 'RUNNING')));
  await lose(sock);
  assert.doesNotMatch(text(), /good|load/i);
  assert.match(text(), /Not live/);
  assert.match(text(), /12\.90/);
  sock = await start();
  await wait(150);
  assert.match(text(), /Good/);
  for (const p of parts) await p.unmount();
});

test('match timer: it holds the time of the last contact, never jumps to a full period, and counts on after the reconnect', async () => {
  let sock = await start(state('Drive', 'RUNNING', 1000 - 40_000));
  const p = await D.mount(card('match-timer', { mode: 'robot', teleopSec: 120 }));
  const time = () => p.host.querySelector('.bw-timer-time').textContent;
  const old = () => M.cardOldSince('match-timer', [], {}, M.contact);
  assert.match(time(), /1:(19|20)/);
  assert.equal(old(), null);
  await goSilent();
  const held = time();
  assert.equal(typeof old(), 'number');
  await wait(1300);
  assert.equal(time(), held, 'silent');
  await lose(sock);
  assert.equal(time(), held, 'lost');
  assert.match(p.host.textContent, /unknown/i);
  sock = await start();
  assert.equal(old(), null, 'the robot says that none runs');
  await lose(sock);
  assert.equal(old(), null, 'no time was shown, so none is old');
  await p.unmount();
});

test('field: an old robot is a gray outline, not in its live color', async () => {
  await start();
  const strokes = () => {
    const seen = [];
    let fills = 0;
    const ctx = new Proxy({}, {
      get: (t, k) => (k in t ? t[k] : k === 'measureText' ? () => ({ width: 10 }) : k === 'stroke' ? () => seen.push(t.strokeStyle) : k === 'fill' ? () => fills++ : () => {}),
      set: (t, k, v) => ((t[k] = v), true),
    });
    const P = new Proxy({}, { get: (_t, k) => (k === 'muted' ? '#777777' : '#112233') });
    const f = {
      ctx, v: { scale: 2, ox: 0, oy: 0, S: 144, rot: 0, mirror: false, px: 288 }, S: 144, w: 300, h: 300, st: M.useRobot.getState(),
      config: { frame: 'auto', poseSource: 'off', showLabels: false, smooth: false, trailSeconds: 0 },
      topics: { poseTopics: ['Field/Robot'], posePair: null }, colors: { P, RC: { fix: '#00ff00', odo: '#ffaa00' }, read: () => '#112233', series: ['#3366ff'] },
      placer: new Proxy({}, { get: () => () => {} }), small: false, state: M.newFrameState(), dt: 0.02, tNow: performance.now(), now: 0, trailMs: 0,
      reduceMotion: true, info: [], poseLines: false, pair: null, mainPose: null, rs: { w: 16, l: 16 }, chipFont: '',
    };
    M.drawPoses(f);
    return [...new Set(seen)];
  };
  assert.deepEqual(strokes(), ['#3366ff']);
  await goSilent();
  assert.deepEqual(strokes(), ['#777777']);
});

test('flywheel tuner: an old "At speed" is not shown as live', async () => {
  const sock = await start();
  await M.act(async () => {
    sock.deliver({ t: 'topics', topics: [topic('Fly/At', 'boolean'), topic('Fly/Target'), topic('Fly/Speed')] });
    sock.deliver({ t: 'values', ts: 1200, v: { 'Fly/At': true, 'Fly/Target': 1500, 'Fly/Speed': 1500 } });
  });
  await wait(60);
  const p = await D.mount(M.createElement(M.TunerLive, { mode: 'flywheel', config: { ...M.FLYWHEEL_DEFAULTS, atSpeedTopic: 'Fly/At', setpointTopic: 'Fly/Target', measTopic: 'Fly/Speed' } }));
  assert.match(p.host.textContent, /✓ At speed/);
  await goSilent();
  assert.doesNotMatch(p.host.textContent, /At speed/);
  assert.match(p.host.textContent, /1500/);
  await p.unmount();
});
const linesIn = (p) => p.host.textContent.match(new RegExp(OLD, 'g'))?.length ?? 0;
/** Whether the element that `sel` finds is there and is muted with the old values. */
const muted = (p, sel) => !!p.host.querySelector(sel)?.closest('.is-old');

test('Vision: the cards are muted under one line while the robot is silent, and an old page says nothing', async () => {
  const sock = await start();
  await M.act(async () => {
    sock.deliver({ t: 'topics', topics: [topic('Cam/valid', 'boolean', { role: 'visionValid', group: 'Cam' }), topic('Cam/fps', 'double', { role: 'fps', group: 'Cam' })] });
    sock.deliver({ t: 'values', ts: 1100, v: { 'Cam/valid': true, 'Cam/fps': 31 } });
  });
  await wait(60);
  const p = await D.mount(M.createElement(M.VisionPage));
  assert.match(p.host.textContent, /31 fps/);
  assert.equal(linesIn(p), 0, 'live');
  assert.equal(muted(p, '[data-vp="health"]'), false);
  await goSilent();
  assert.equal(linesIn(p), 1, 'silent');
  assert.equal(muted(p, '[data-vp="health"]'), true);
  assert.equal(muted(p, '.vp-tools'), false, 'the tools are not readings');
  await lose(sock);
  assert.equal(linesIn(p), 1, 'lost');
  assert.match(p.host.textContent, /31 fps/);
  assert.equal(muted(p, '[data-vp="health"]'), true);
  assert.match(p.host.textContent, /reach the robot|Not connected/, 'and the page says why');
  await p.unmount();
});

test('Vision: no camera value says that it is current once the connection is lost', async () => {
  const sock = await start();
  await M.act(async () => {
    sock.deliver({
      t: 'topics',
      topics: [topic('Cam/valid', 'boolean', { role: 'visionValid', group: 'Cam' }), topic('Field/Cam', 'pose', { role: 'visionPose', group: 'Cam', frame: 'ftc' }), ...['id', 'x', 'y', 'z'].map((k) => topic(`Cam/det/${k}`, 'double[]'))],
    });
    sock.deliver({ t: 'values', ts: 1100, v: { 'Cam/valid': true, 'Field/Cam': [0, 3, 1], 'Cam/det/id': [20], 'Cam/det/x': [1], 'Cam/det/y': [30], 'Cam/det/z': [3] } });
  });
  await wait(60);
  const p = await D.mount(M.createElement(M.VisionPage));
  assert.match(p.host.querySelector('[data-vp="det-state"]').textContent, /^Current: 1 row/);
  await lose(sock);
  M.useRobot.getState().disconnect(); // no new try, so nothing in the store changes from here on
  await M.act(async () => wait(1800));
  assert.match(p.host.querySelector('[data-vp="det-state"]').textContent, /^Not current/);
  const pose = [...p.host.querySelectorAll('.mt-state')].map((x) => x.textContent);
  assert.ok(pose.length > 0, 'the camera pose stays');
  assert.ok(!pose.some((x) => /Fresh/.test(x)), pose.join());
  await p.unmount();
});

test('Mechanisms: only the live readings are muted, under one line, and only when the page shows them', async () => {
  const sock = await start();
  await M.act(async () => {
    sock.deliver({ t: 'topics', topics: [topic('HW/lift/position'), topic('HW/lift/velocity')] });
    sock.deliver({ t: 'values', ts: 1100, v: { 'HW/lift/position': 420, 'HW/lift/velocity': 0 } });
    M.useAutoBuilder.getState().editProject((pr) => ({ ...pr, robot: { ...pr.robot, mechanisms: [{ name: 'Lift', xIn: 0, yIn: 0, headingDeg: 0 }] } }));
  });
  const p = await D.mount(M.createElement(M.MechanismsPage));
  await wait(250); // the store passes values on in batches: they must be in before the robot goes silent
  await goSilent();
  assert.equal(linesIn(p), 0, 'no reading shows');
  await M.act(async () => {
    M.mechDispatch({ type: 'select', name: 'Lift' });
    M.mechDispatch({ type: 'setUp', name: 'Lift', mechType: 'lift', at: '2026-01-01T00:00:00Z' });
    M.mechDispatch({ type: 'edit', name: 'Lift', patch: { motors: [{ name: 'lift', direction: 'FORWARD' }] }, at: '2026-01-01T00:00:00Z' });
  });
  assert.match(p.host.textContent, /420 ticks/);
  assert.equal(linesIn(p), 1, 'silent');
  assert.equal(muted(p, '.mx-readout-list'), true);
  assert.equal(muted(p, '.mx-body'), false);
  await lose(sock);
  assert.equal(linesIn(p), 1, 'lost');
  await M.act(async () => (await start()).deliver({ t: 'values', ts: 1200, v: { 'HW/lift/position': 421 } }));
  await wait(60);
  assert.equal(linesIn(p), 0, 'live again');
  assert.equal(muted(p, '.mx-readout-list'), false);
  await p.unmount();
});

test('Calibrate: no mark takes an old reading, and a silent robot is not a mechanism held still', async () => {
  const sock = await start();
  await M.act(async () => sock.deliver({ ...HELLO, server: 'kinetic-robot/test' })); // the store times only Kinetic's messages
  const reading = (n) => M.act(async () => sock.deliver({ t: 'values', ts: 1100, v: { 'HW/lift2/position': n } }));
  await M.act(async () => {
    sock.deliver({ t: 'topics', topics: [topic('HW/lift2/position')] });
    M.useAutoBuilder.getState().editProject((pr) => ({ ...pr, robot: { ...pr.robot, mechanisms: [{ name: 'Lift 2', xIn: 0, yIn: 0, headingDeg: 0 }] } }));
  });
  await reading(420);
  const p = await D.mount(M.createElement(M.MechanismsPage));
  await M.act(async () => {
    M.mechDispatch({ type: 'select', name: 'Lift 2' });
    M.mechDispatch({ type: 'setUp', name: 'Lift 2', mechType: 'lift', at: '2026-01-01T00:00:00Z' });
    M.mechDispatch({ type: 'edit', name: 'Lift 2', patch: { motors: [{ name: 'lift2', direction: 'FORWARD' }] }, at: '2026-01-01T00:00:00Z' });
  });
  await M.act(async () => p.host.querySelector('[data-mech-step="calibrate"]').click());
  const offs = () => [...p.host.querySelectorAll('[data-mech-mark], [data-mech-mark-later]')].map((b) => b.disabled);
  assert.deepEqual(offs(), [false, false, false, false], 'live');
  await goSilent();
  assert.deepEqual(offs(), [true, true, true, true], 'silent');

  // the sweep by hand: moved 400 ticks, then nothing more arrives (Kinetic calls it silent only after 2.5 s)
  await M.act(async () => M.useRobot.setState({ notResponding: false }));
  await reading(420);
  const sweep = (ticks) =>
    M.act(async () => M.useTestSession.setState({ phase: 'running', test: 'SWEEP', target: { kind: 'mechanism', group: 'Lift 2' }, values: { positionTicks: ticks } }));
  const marked = () => p.host.querySelector('[data-mech-auto-mark]')?.dataset.mechAutoMark ?? null;
  await sweep(0);
  await wait(250);
  await sweep(400);
  const send = sock.send;
  sock.send = () => {}; // no ping is answered
  await wait(2000);
  sock.send = send;
  assert.equal(marked(), null, 'nothing heard: not held still');
  for (let i = 0; i < 40 && marked() == null; i++) { // about 1.6 s, longer on a slow computer
    await reading(421 + i);
    await wait(200);
  }
  assert.equal(marked(), 'zero', 'heard from all along, and held still');
  await M.act(async () => M.useTestSession.setState({ phase: 'idle', test: null, target: null, values: {} }));
  await p.unmount();
});

test('Tunables: the read-only and default values are muted, and what can be edited is not', async () => {
  const sock = await start();
  const field = (name, more) => ({ id: `Arm.${name}`, group: 'Arm', name, className: 'Arm', type: 'double', value: 2, defaultValue: 1, saved: true, modified: true, ...more });
  await M.act(async () => sock.deliver({ t: 'tunables', groups: [{ name: 'Arm', className: 'Arm', fields: [field('SPEED'), field('RATIO', { readOnly: true })] }] }));
  const p = await D.mount(M.createElement(M.TunablesPage));
  const old = () => !!p.host.querySelector('.tn-list.tn-old');
  assert.equal(linesIn(p), 0, 'live');
  assert.equal(old(), false);
  await goSilent();
  assert.equal(linesIn(p), 1, 'silent');
  assert.equal(old(), true);
  assert.equal(muted(p, '.tn-edit-cell input'), false, 'the editor');
  await lose(sock);
  assert.equal(linesIn(p), 1, 'lost');
  await p.unmount();
});

test('Test Day: telemetry and state are muted, STOP is not, and an old battery suggests nothing', async () => {
  sessionStorage.setItem('kinetic.testday.unsaved', '# Checks\n\n## One\n\n- [ ] **1.1** The battery is charged\n  <!-- kinetic-check: battery-rest -->\n');
  let sock = await start();
  const p = await D.mount(M.createElement(M.TestDayPage));
  await wait(60);
  assert.match(p.host.textContent, /Kinetic suggests: Pass/);
  assert.equal(linesIn(p), 0, 'live');
  assert.equal(muted(p, '.testday-telemetry'), false);
  await goSilent();
  assert.equal(linesIn(p), 1, 'silent');
  assert.equal(muted(p, '.testday-telemetry'), true);
  assert.doesNotMatch(p.host.textContent, /Kinetic suggests/);
  await M.act(async () => sock.deliver(state('Drive', 'RUNNING')));
  await goSilent();
  assert.equal(muted(p, '.td-side-op .badge'), true);
  assert.equal(p.host.querySelector('.btn.stop') !== null, true);
  assert.equal(muted(p, '.btn.stop'), false);
  await lose(sock);
  assert.equal(linesIn(p), 1, 'lost');
  // Connected again, but the robot has not sent its battery yet.
  await M.act(async () => {
    sock = D.connect();
    sock.deliver({ ...HELLO, robot: { name: 'Test Robot', sim: true } });
    sock.deliver(state('$Stop$Robot$', 'STOPPED'));
  });
  await wait(60);
  assert.doesNotMatch(p.host.textContent, /Kinetic suggests: Pass/);
  assert.match(p.host.textContent, /No battery reading/);
  await p.unmount();
  sessionStorage.removeItem('kinetic.testday.unsaved');
});

test('trajectory: results from an old distance are muted, and those from a typed distance are not', async () => {
  const sock = await start();
  await M.act(async () => {
    sock.deliver({ t: 'topics', topics: [topic('Goal/Range')] });
    sock.deliver({ t: 'values', ts: 1100, v: { 'Goal/Range': 48 } });
  });
  await wait(60);
  const view = (config) => D.mount(M.createElement(M.TrajectoryView, { config: { ...M.TRAJECTORY_DEFAULTS, speedSource: 'manual', distanceTopic: 'Goal/Range', ...config } }));
  const live = await view({});
  const typed = await view({ useLiveDistance: false });
  assert.match(live.host.textContent, /48/);
  assert.equal(muted(live, '.sp-stats'), false);
  await goSilent();
  assert.equal(muted(live, '.sp-stats'), true);
  assert.equal(muted(live, '.sp-details'), false, 'the typed model');
  assert.equal(muted(typed, '.sp-stats'), false);
  await live.unmount();
  await typed.unmount();
});

test('field: the spoken label gives no distance from Fused to a pose that is no longer live', async () => {
  const sock = await start();
  const topics = { poseTopics: ['Field/Robot'], posePair: null, truthTopic: '', compareTopic: '', errorTopics: [], routeTopics: [], pathTopics: [], fusedTopics: ['Field/Fused'] };
  const full = () => M.readField({ frame: 'auto', fieldSize: 144 }, topics, M.newFrameState()).full;
  await M.act(async () => {
    const list = ['Field/Robot', 'Field/Fused'].map((name) => ({ name, type: 'double[]', writable: false }));
    sock.deliver({ t: 'topics', topics: list });
    sock.deliver({ t: 'values', ts: 2000, v: { 'Field/Robot': [70, 36, 0], 'Field/Fused': [72, 36, 0] } });
  });
  await wait(60);
  assert.match(full(), /Fused: x .* 2\.0* in from /);
  await goSilent();
  assert.match(full(), /Fused: x /);
  assert.doesNotMatch(full(), / in from /);
});

test('trajectory: without a target the last distance is not used; the typed one is, and the card says so', async () => {
  const sock = await start(state('Drive', 'RUNNING'));
  const send = (v) => M.act(async () => sock.deliver({ t: 'values', ts: 1200, v }));
  await M.act(async () => sock.deliver({ t: 'topics', topics: [topic('Front/dist', 'double', { role: 'targetRange', group: 'Front' }), topic('Front/seen', 'boolean', { role: 'visionValid', group: 'Front' })] }));
  await send({ 'Front/dist': 84, 'Front/seen': true });
  const p = await D.mount(M.createElement(M.TrajectoryView, { config: { ...M.TRAJECTORY_DEFAULTS, speedSource: 'manual', distanceTopic: 'Front/dist' } }));
  const first = () => p.host.querySelector('[aria-label="Trajectory results"]').firstElementChild.textContent;
  await wait(250);
  assert.match(first(), /^Distance84.*in$/);
  await send({ 'Front/seen': false });
  await wait(250);
  assert.match(first(), /^Distance36.*typed$/);
  await send({ 'Front/seen': true, 'Front/dist': 0 });
  await wait(250);
  assert.match(first(), /^Distance36.*typed$/, '0 is no distance');
  await send({ 'Front/dist': 60 });
  await wait(250);
  assert.match(first(), /^Distance60.*in$/);
  await p.unmount();
});
