// The STOP buttons follow the rule of Esc (robot/autoStop.ts): the connection bar and the OpMode card offer STOP whenever
// an OpMode may be running, not only when the robot said so, and after a lost link the bar names the OpMode that may still
// run.  A real DOM with a fake robot socket.  Generic names only.
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { HELLO, setupDom } from './dom.mjs';
import { read } from '../fix19/bundle.mjs';

let D;
let M;
let sock;
const mounted = [];
before(async () => {
  D = await setupDom('stop-buttons', [
    `export * as auto from './src/robot/autoStop.ts';`,
    `export { ConnectionBar } from './src/shell/ConnectionBar.tsx';`,
    `export { ToastHost, notify, dismissToast } from './src/components/toast.tsx';`,
    `export { basicWidgets } from './src/widgets/basic/index.ts';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
  M = D.M;
  process.on('unhandledRejection', () => undefined); // a command still waiting at the disconnect
});
after(() => D?.cleanup());
afterEach(async () => {
  for (const m of mounted.splice(0)) await m.unmount();
  await M.act(async () => M.useRobot.getState().disconnect());
});

const inAct = (fn) => M.act(async () => void (await fn()));
const state = (name, st, ts) => inAct(() => sock.deliver({ t: 'opmodeState', name, state: st, ts }));
const mount = async (el) => {
  const m = await D.mount(el);
  mounted.push(m);
  return m.host;
};
const open = (ts) =>
  inAct(() => {
    sock = D.connect();
    sock.deliver({ ...HELLO, ts, robot: { name: 'Test Robot', sim: false } });
    sock.deliver({ t: 'opmodes', list: [{ name: 'Drive', group: '', flavor: 'TELEOP' }] });
  });
const bar = () => mount(M.createElement(M.ConnectionBar));
const card = (width, height) => {
  const def = M.basicWidgets.find((d) => d.type === 'opmode-control');
  return mount(M.createElement(def.component, { id: 'w', config: def.defaultConfig(), setConfig() {}, width, height, editing: false }));
};
const stopOf = (host) => [...host.querySelectorAll('button')].find((b) => /STOP/.test(b.textContent) || b.getAttribute('aria-label') === 'STOP');
const canStop = (host) => {
  const b = stopOf(host);
  return !!b && !b.disabled;
};
const stops = () => sock.of('opmode').filter((m) => m.action === 'stop').length;

test('STOP works in the bar, the card, and the small card while the OpMode state is unknown, and rests once the robot is idle', async () => {
  await open(1000);
  const places = { bar: await bar(), card: await card(330, 200), small: await card(200, 30) };
  for (const [name, host] of Object.entries(places)) {
    assert.equal(canStop(host), true, name);
    const n = stops();
    await inAct(() => stopOf(host).click());
    assert.equal(stops(), n + 1, name);
    await inAct(() => sock.deliver({ t: 'result', re: sock.of('opmode').at(-1).req, ok: true }));
  }
  await state('$Stop$Robot$', 'STOPPED', 2000);
  for (const [name, host] of Object.entries(places)) assert.equal(canStop(host), false, `${name}: idle`);
  await state('Drive', 'RUNNING', 3000);
  for (const [name, host] of Object.entries(places)) assert.equal(canStop(host), true, `${name}: running`);
});

test('STOP is there as soon as INIT went out, before the robot reports it', async () => {
  await open(10_000);
  await state('$Stop$Robot$', 'STOPPED', 10_100);
  const host = await bar();
  assert.equal(canStop(host), false);
  await inAct(() => void M.useRobot.getState().opMode('init', 'Drive').catch(() => undefined));
  assert.equal(canStop(host), true);
});

test('after a lost link the bar names the OpMode that may still run, and offers no STOP it cannot send', async () => {
  await open(20_000);
  await state('Drive', 'RUNNING', 20_100);
  const host = await bar();
  await inAct(() => {
    sock.readyState = 3;
    sock.onclose?.({});
  });
  assert.match(host.textContent, /Unknown, last seen: Drive \(running\)/);
  assert.equal(!!stopOf(host), false);
  await open(21_000);
  await state('$Stop$Robot$', 'STOPPED', 21_100);
  assert.doesNotMatch(host.textContent, /last seen/);
  await inAct(() => {
    sock.readyState = 3;
    sock.onclose?.({});
  });
  assert.doesNotMatch(host.textContent, /last seen/, 'nothing ran');
});

test('the menu uses the same rule', () => {
  assert.match(read('src/shell/titlebar/TitleBar.tsx'), /const opActive = useEscStops\(\);/);
});

test('a message shown once is not stacked while it is up, and comes back after it was closed', async () => {
  const host = await mount(M.createElement(M.ToastHost));
  const count = () => (host.querySelector('.toast-stack').textContent.match(/Only one/g) ?? []).length;
  let id;
  await inAct(() => {
    id = M.notify('Only one', 'err', { once: true });
    assert.equal(M.notify('Only one', 'err', { once: true }), id);
  });
  assert.equal(count(), 1);
  await inAct(() => M.dismissToast(id));
  await inAct(() => assert.notEqual(M.notify('Only one', 'err', { once: true }), id));
});