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
    `export { drawPoses } from './src/widgets/special/fieldRobots.ts';`,
    `export { newFrameState } from './src/widgets/special/fieldFrame.ts';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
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
  return sock;
}
const goSilent = () =>
  M.act(async () => {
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