// The OpMode state after the link is lost (robot/lastOpMode.ts): Kinetic cannot know whether the robot still runs its
// OpMode, so nothing may say that none runs; it says "Unknown" and names the last one seen.  The real store, cards, and
// panels in a DOM, with a fake robot socket.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HELLO, setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('lastop', [
    `export * from './src/robot/lastOpMode.ts';`,
    `export { useBatteryStatus } from './src/robot/selectors.ts';`,
    `export { basicWidgets } from './src/widgets/basic/index.ts';`,
    `export { LivePanel } from './src/pages/testday/LivePanel.tsx';`,
    `export { OpModeRunner } from './src/components/OpModeRunner.tsx';`,
    `export { default as DriverPage } from './src/pages/DriverPage.tsx';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
  M = D.M;
});
after(() => D?.cleanup());

const NONE = /No OpMode|None running|■ Stopped/;
const state = (name, st) => ({ t: 'opmodeState', name, state: st, ts: 2000 });
const connect = () => {
  const sock = D.connect();
  sock.deliver({ ...HELLO, robot: { name: 'Test Robot', sim: false } });
  return sock;
};
const lose = (sock) =>
  M.act(async () => {
    sock.readyState = 3;
    sock.onclose?.({});
  });
const card = (type, config) => {
  const def = M.basicWidgets.find((d) => d.type === type);
  return M.createElement(def.component, { id: 'w', config: { ...def.defaultConfig(), ...config }, setConfig() {}, width: 330, height: 260, editing: false });
};

test('the words: unknown alone, or with the OpMode seen last', () => {
  assert.equal(M.unknownOpModeText(null), 'Unknown');
  assert.equal(M.unknownOpModeText({ name: '$Stop$Robot$', state: 'STOPPED' }), 'Unknown');
  assert.equal(M.unknownOpModeText({ name: 'Drive', state: 'RUNNING' }), 'Unknown, last seen: Drive (running)');
  assert.equal(M.unknownOpModeText({ name: 'Drive', state: 'INIT' }), 'Unknown, last seen: Drive (in INIT)');
});

test('another robot or a replay forgets the last one', () => {
  const last = { name: 'Drive', state: 'RUNNING' };
  const live = { source: 'live', host: 'a', opModeState: null };
  assert.equal(M.nextLastOpMode(last, live, live), last);
  assert.equal(M.nextLastOpMode(last, { ...live, host: 'b' }, live), null);
  assert.equal(M.nextLastOpMode(last, { ...live, source: 'replay' }, live), null);
});

test('a link lost mid-run: every place says unknown, and none says that nothing runs', async () => {
  let sock;
  await M.act(async () => {
    sock = connect();
    sock.deliver(state('Drive', 'RUNNING'));
  });
  const places = {
    status: await D.mount(card('robot-status')),
    timer: await D.mount(card('match-timer', { mode: 'robot' })),
    live: await D.mount(M.createElement(M.LivePanel)),
    runner: await D.mount(M.createElement(M.OpModeRunner, { storageKey: 'test.runner' })),
  };
  assert.match(places.status.host.textContent, /Drive/);
  await lose(sock);
  for (const [name, p] of Object.entries(places)) {
    assert.doesNotMatch(p.host.textContent, NONE, name);
    assert.match(p.host.textContent, /unknown/i, name);
  }
  for (const name of ['status', 'live', 'runner']) assert.match(places[name].host.textContent, /last seen: Drive \(running\)/, name);

  // The robot answers again and reports its idle OpMode: now "none" is a fact.
  await M.act(async () => {
    sock = connect();
    sock.deliver(state('$Stop$Robot$', 'STOPPED'));
  });
  assert.match(places.status.host.textContent, /No OpMode running/);
  assert.doesNotMatch(places.status.host.textContent, /unknown/i);
  for (const p of Object.values(places)) await p.unmount();
});

test('Disconnect mid-run: the status card and the match timer stop and say unknown, and the battery is not rated', async () => {
  let sock;
  const battery = await D.mount(M.createElement(() => M.useBatteryStatus()?.status ?? 'none'));
  await M.act(async () => {
    sock = connect();
    sock.deliver({ t: 'topics', topics: [{ name: 'Robot/Battery', type: 'double', writable: false }] });
    sock.deliver({ t: 'values', ts: 2000, v: { 'Robot/Battery': 12.9 } });
  });
  await wait(150);
  assert.equal(battery.host.textContent, 'good');
  await M.act(async () => {
    sock.deliver(state('Drive', 'RUNNING'));
    sock.deliver({ t: 'values', ts: 3000, v: { 'Robot/Battery': 11.2 } });
  });
  await wait(150);
  assert.equal(battery.host.textContent, 'load');
  const status = await D.mount(card('robot-status'));
  const timer = await D.mount(card('match-timer', { mode: 'robot' }));
  await M.act(async () => M.useRobot.getState().disconnect());
  assert.match(status.host.textContent, /last seen: Drive \(running\)/);
  assert.match(timer.host.textContent, /unknown/i);
  const held = timer.host.textContent;
  assert.match(held, /2:00|1:5\d/, 'the time at the last contact (a slow computer takes seconds to get here)');
  await wait(1200);
  assert.equal(timer.host.textContent, held, 'it does not count on');
  assert.equal(battery.host.textContent, 'old', 'the last reading was under load, and it is not live');
  await battery.unmount();
  await status.unmount();
  await timer.unmount();
});

const wait = (ms) => M.act(async () => new Promise((r) => setTimeout(r, ms)));

test('Driver Station: telemetry from a clock ahead of the robot is not Live', async () => {
  let sock;
  await M.act(async () => {
    sock = connect();
    sock.deliver({ t: 'telemetry', ts: 1000, opMode: 'Drive', items: [] });
  });
  const page = await D.mount(M.createElement(M.DriverPage));
  const badge = () => page.host.querySelector('.ds-tel-op ~ .badge')?.textContent;
  assert.match(badge(), /Live/);
  await M.act(async () => sock.deliver({ t: 'telemetry', ts: 90_000, opMode: 'Drive', items: [] }));
  assert.equal(badge(), 'Old');
  await page.unmount();
});

test('Driver Station: the clock of a paused replay stands still', async () => {
  const r = () => M.useRobot.getState();
  await M.act(async () => {
    r().startReplay('Test', [
      { lt: 0, m: { t: 'values', ts: 10_000, v: { A: 1 } } },
      { lt: 0, m: { t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 5000 } },
      { lt: 60_000, m: { t: 'values', ts: 70_000, v: { A: 2 } } },
    ]);
    r().replayPause();
    r().replaySeek(2000);
  });
  const page = await D.mount(M.createElement(M.DriverPage));
  const clock = () => page.host.querySelector('.ds-clock').textContent;
  const at = clock();
  assert.match(at, /0:07/);
  await wait(700);
  assert.equal(clock(), at);
  await M.act(async () => r().replaySeek(20_000));
  await wait(150);
  assert.match(clock(), /0:25/);
  await page.unmount();
  await M.act(async () => r().exitReplay());
});
