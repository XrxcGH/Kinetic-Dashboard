// The match-wide alliance over a real connection: who wins between a pick in the app, a pick on the robot, an OpMode's
// default, and an alliance the app only remembers (the rules are in src/robot/allianceRule.ts).  The real store with a
// fake robot socket.
// Run: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

const T = 'Match/Alliance';
let D;
let M;
before(async () => {
  D = await setupDom('alliancesync', [
    `export { matchAlliance, setMatchAlliance, startMatchAlliance, useMatchAllianceStore } from './src/robot/alliance.ts';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { ChooserGroup } from './src/widgets/special/ChooserWidgets.tsx';`,
  ]);
  M = D.M;
  M.startMatchAlliance();
  toasts = await D.mount(M.createElement(M.ToastHost));
});
after(() => D?.cleanup());

let toasts;
let ts = 1000;
const wait = (ms) => M.act(() => new Promise((r) => setTimeout(r, ms)));
const text = () => toasts.host.textContent;
const shown = () => M.useMatchAllianceStore.getState();
/** The topic of a library from 1.9.29 (`pick` a text) or of an older one (undefined). */
const topic = (isDefault, pick, more = {}) => ({
  name: T,
  type: 'string',
  writable: true,
  meta: { role: 'matchAlliance', ...(isDefault ? { default: true } : {}), ...(pick === undefined ? {} : { pick }), ...more },
});
const values = (sock, v) => sock.deliver({ t: 'values', ts: ++ts, v: { [T]: v } });
const state = (sock, st, name = st === 'STOPPED' ? null : 'Blue Auto') => sock.deliver({ t: 'opmodeState', name, state: st, ts: ++ts });
const writes = (sock) => sock.of('set').filter((m) => m.name === T).map((m) => m.value);
let picks = 0;

/** A robot that takes every write as a pick.  `info`: its alliance topic (null: none), `v`: the value, `st`: the OpMode state. */
async function connect(info, v, st = 'STOPPED') {
  const sock = D.connect();
  const send = sock.send;
  sock.send = (t) => {
    send(t);
    const m = sock.sent.at(-1);
    if (m.t !== 'set') return;
    queueMicrotask(() => {
      sock.deliver({ t: 'result', re: m.req, ok: true });
      sock.deliver({ t: 'announce', topics: [topic(false, info?.meta.pick === undefined ? undefined : `s-${++picks}`)] });
      values(sock, String(m.value).toLowerCase());
    });
  };
  state(sock, st);
  sock.deliver({ t: 'topics', topics: info ? [info] : [] });
  if (info) values(sock, v);
  await wait(80);
  return sock;
}
async function drop(sock) {
  sock.readyState = 3;
  sock.onclose?.({});
  await wait(10);
}
beforeEach(async () => {
  M.useRobot.getState().disconnect();
  await wait(1600); // the pause after a write before it
  // no pick waits and nothing is shown from the test before: a robot with a pick of its own settles it
  await connect(topic(false, `reset-${++picks}`), 'red');
  await M.setMatchAlliance('red');
  await wait(0);
  M.useRobot.getState().disconnect();
  await wait(1600);
  for (const b of toasts.host.querySelectorAll('.toast button')) if (/close|dismiss/i.test(`${b.title}${b.getAttribute('aria-label')}`)) b.click();
  await wait(250);
});

test('an alliance the app only remembers is never sent, and shows as not set (STOP-0, STOP-4)', async () => {
  for (const pick of ['', undefined]) {
    const sock = await connect(topic(false, pick), '');
    assert.deepEqual(writes(sock), []);
    assert.equal(shown().set, false);
    M.useRobot.getState().disconnect();
  }
});

test('a click on the color already shown picks it (STOP-4)', async () => {
  const sock = await connect(topic(true, ''), '');
  assert.equal(M.matchAlliance(), 'red');
  await M.act(() => M.setMatchAlliance('red'));
  assert.deepEqual(writes(sock), ['Red'], 'with a capital: a pick, not a remembered alliance');
  assert.equal(shown().set, true);
});

test('disconnected, a click on the color already shown waits for the robot, and shows it (M-19)', async () => {
  assert.deepEqual([M.matchAlliance(), shown().waiting], ['red', false], 'only remembered');
  await M.act(() => M.setMatchAlliance('red'));
  assert.deepEqual([shown().set, shown().waiting], [false, true]);
  const sock = await connect(topic(false, ''), '');
  assert.deepEqual(writes(sock), ['Red']);
  assert.deepEqual([shown().set, shown().waiting], [true, false]);
});

test("an OpMode's default is followed, not written over, and shows as a default", async () => {
  const sock = await connect(topic(true, ''), '', 'INIT');
  values(sock, 'blue');
  await wait(80);
  assert.equal(M.matchAlliance(), 'blue');
  assert.equal(shown().set, false);
  assert.equal(shown().isDefault, true);
  assert.deepEqual(writes(sock), []);
});

test("a topic is not read before its value arrives on this connection", async () => {
  const sock = await connect(null);
  sock.deliver({ t: 'announce', topics: [topic(false, 'a-1')] });
  await wait(20);
  assert.equal(shown().set, false);
  values(sock, 'blue');
  await wait(80);
  assert.equal(M.matchAlliance(), 'blue');
  assert.equal(shown().set, true);
});

test('a pick made offline is sent when nobody changed the robot, with a message', async () => {
  const sock = await connect(topic(false, 'a-1'), 'blue');
  assert.equal(M.matchAlliance(), 'blue');
  await drop(sock);
  await M.act(() => M.setMatchAlliance('red'));
  assert.equal(M.matchAlliance(), 'red');
  assert.equal(shown().set, false);
  const again = await connect(topic(false, 'a-1'), 'blue');
  await wait(20);
  assert.deepEqual(writes(again), ['Red']);
  assert.equal(M.matchAlliance(), 'red');
  assert.equal(shown().set, true);
  assert.match(text(), /Kinetic sent your pick to the robot, so it uses red now/);
});

for (const [what, pick, v] of [
  ['somebody picked on the robot meanwhile, even the same color again', 'a-2', 'blue'],
  ['the robot app restarted and somebody picked there', 'b-1', 'blue'],
])
  test(`a pick made offline is not sent when ${what}: both show, and one click decides (STOP-0)`, async () => {
    const sock = await connect(topic(false, 'a-1'), 'blue');
    await drop(sock);
    await M.act(() => M.setMatchAlliance('red'));
    const again = await connect(topic(pick === '', pick), v);
    assert.deepEqual(writes(again), []);
    assert.equal(M.matchAlliance(), v || 'red');
    assert.equal(shown().ask, 'red');
    assert.match(text(), /Which alliance\?/);
    const use = [...toasts.host.querySelectorAll('button')].find((b) => b.textContent === 'Use red');
    await M.act(async () => use.click());
    await wait(300);
    assert.deepEqual(writes(again), ['Red']);
    assert.equal(shown().ask === null && shown().set, true);
    assert.doesNotMatch(text(), /Which alliance\?/);
  });

test('a pick made while the robot is off is sent when the robot starts with no pick (low 3)', async () => {
  const sock = await connect(topic(false, 'a-1'), 'blue');
  await drop(sock);
  await M.act(() => M.setMatchAlliance('red'));
  const again = await connect(topic(true, ''), '');
  await wait(20);
  assert.deepEqual(writes(again), ['Red']);
  assert.equal(shown().set, true);
  assert.match(text(), /Kinetic sent your pick to the robot, so it uses red now/);
});

test('a pick made offline is never sent in INIT or a run without a click', async () => {
  const sock = await connect(topic(false, 'a-1'), 'blue');
  await drop(sock);
  await M.act(() => M.setMatchAlliance('red'));
  const again = await connect(topic(false, 'a-1'), 'blue', 'INIT');
  assert.equal(shown().ask, 'red');
  assert.equal(M.matchAlliance(), 'blue');
  state(again, 'RUNNING');
  await wait(20);
  state(again, 'STOPPED');
  await wait(80);
  assert.deepEqual(writes(again), [], 'asked once, only a click settles it');
  await M.act(() => M.setMatchAlliance('blue')); // keeps the robot's
  assert.equal(shown().ask, null);
  assert.equal(M.matchAlliance(), 'blue');
});

test('a click always reaches the robot: a pick on the chooser may still be on its way (low 1)', async () => {
  const sock = await connect(topic(false, 'a-1'), 'red');
  await M.act(() => M.setMatchAlliance('red'));
  assert.deepEqual(writes(sock), ['Red']);
});

test('a click that reaches the robot after START never shows as set, and the app says so (low 2)', async () => {
  for (const startFirst of [true, false]) {
    const sock = D.connect();
    const send = sock.send;
    sock.send = (t) => {
      send(t);
      const m = sock.sent.at(-1);
      if (m.t !== 'set') return;
      queueMicrotask(() => {
        if (startFirst) state(sock, 'RUNNING');
        sock.deliver({ t: 'result', re: m.req, ok: true });
        if (!startFirst) setTimeout(() => state(sock, 'RUNNING'), 30);
        values(sock, 'red'); // refused: the topic goes back
      });
    };
    state(sock, 'INIT');
    sock.deliver({ t: 'topics', topics: [topic(false, 'a-1')] });
    values(sock, 'red');
    await wait(80);
    await M.act(() => M.setMatchAlliance('blue'));
    await wait(120);
    assert.deepEqual(writes(sock), ['Blue']);
    assert.equal(M.matchAlliance(), 'red', `START first: ${startFirst}`);
    assert.equal(shown().set, true);
    await wait(1700);
    assert.match(text(), /already runs with red, so your pick, blue, is not used/);
    M.useRobot.getState().disconnect();
    await wait(20);
  }
});

test('the Auto/Alliance chooser refuses a click while an OpMode runs and says why; other choosers do not (M-DRIVE-0)', async () => {
  const sock = await connect(topic(false, 'a-1'), 'red');
  const chooser = (name, options) => ({ name, type: 'string', kind: 'chooser', writable: true, meta: { options } });
  sock.deliver({ t: 'announce', topics: [chooser('Auto/Alliance', ['Red', 'Blue']), chooser('Auto/Side', ['Near', 'Far'])] });
  sock.deliver({ t: 'values', ts: ++ts, v: { 'Auto/Alliance': 'Red', 'Auto/Side': 'Near' } });
  const card = await D.mount(M.createElement(M.ChooserGroup, { topics: ['Auto/Alliance', 'Auto/Side'] }));
  const press = async (word) => {
    await M.act(async () => [...card.host.querySelectorAll('button')].find((b) => b.textContent === word).click());
    await wait(60);
  };
  const sets = () => sock.of('set').map((m) => `${m.name}=${m.value}`);
  assert.doesNotMatch(card.host.textContent, /Locked/);
  state(sock, 'RUNNING');
  await wait(120);
  assert.match(card.host.textContent, /Locked while the OpMode runs\./);
  await press('Blue');
  await press('Far');
  assert.deepEqual(sets(), ['Auto/Side=Far']);
  assert.match(text(), /The alliance is locked while the OpMode runs/);
  state(sock, 'STOPPED');
  await wait(120);
  assert.doesNotMatch(card.host.textContent, /Locked/);
  await press('Blue');
  assert.deepEqual(sets(), ['Auto/Side=Far', 'Auto/Alliance=Blue']);
  await card.unmount();
});

test('a pick on an older library without the topic waits, says so, and reaches the OpMode in INIT (STOP-2, STOP-7)', async () => {
  const sock = await connect(null);
  await M.act(() => M.setMatchAlliance('red'));
  assert.match(text(), /library is older/);
  assert.equal(shown().set, false);
  state(sock, 'INIT');
  sock.deliver({ t: 'announce', topics: [topic(true)] });
  values(sock, 'blue');
  await wait(80);
  assert.deepEqual(writes(sock), ['red']);
  assert.equal(M.matchAlliance(), 'red');
  assert.equal(shown().set, true);
});

test('an older library that first asks after START runs with its own alliance, and the app says so (STOP-2)', async () => {
  const sock = await connect(null);
  await M.act(() => M.setMatchAlliance('red'));
  state(sock, 'INIT');
  state(sock, 'RUNNING');
  sock.deliver({ t: 'announce', topics: [topic(true)] });
  values(sock, 'blue');
  await wait(80);
  assert.deepEqual(writes(sock), []);
  assert.equal(M.matchAlliance(), 'blue');
  assert.match(text(), /already runs with blue, so your pick, red, is not used/);
});

test('a fixed auto shows the alliance in use and says that the pick is not used; the pick comes back after it (STOP-5)', async () => {
  const sock = await connect(topic(false, 'a-1'), 'blue');
  state(sock, 'INIT');
  sock.deliver({ t: 'announce', topics: [topic(false, 'a-1', { inUse: 'red' })] });
  await wait(20);
  assert.equal(M.matchAlliance(), 'red');
  assert.equal(shown().unused, 'blue');
  assert.match(text(), /This OpMode uses red, not blue/);
  assert.doesNotMatch(text(), /Running/, 'it is only in INIT');
  assert.match(text(), /fixed to red\. Your pick, blue, stays for the next OpMode/);
  state(sock, 'STOPPED');
  sock.deliver({ t: 'announce', topics: [topic(false, 'a-1')] });
  await wait(20);
  assert.equal(M.matchAlliance(), 'blue');
  assert.equal(shown().unused, null);
  assert.deepEqual(writes(sock), []);
});

test('a new alliance takes away the note about the old one', async () => {
  const notes = () => [...toasts.host.querySelectorAll('.toast:not(.leaving) .toast-title')].map((e) => e.textContent).filter((t) => t.startsWith('Alliance: '));
  const sock = await connect(topic(false, 'n1'), 'red');
  for (const [pick, color] of [['n2', 'blue'], ['n3', 'red']]) {
    sock.deliver({ t: 'announce', topics: [topic(false, pick)] });
    values(sock, color);
    await wait(50);
    assert.deepEqual(notes(), [`Alliance: ${color === 'blue' ? 'Blue' : 'Red'}`]);
  }
});
