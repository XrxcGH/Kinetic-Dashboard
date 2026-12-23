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
    `export { basicWidgets } from './src/widgets/basic/index.ts';`,
    `export { LivePanel } from './src/pages/testday/LivePanel.tsx';`,
    `export { OpModeRunner } from './src/components/OpModeRunner.tsx';`,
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
