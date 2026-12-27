// The match-wide alliance over a real connection: the robot announces Match/Alliance before its value arrives, and the
// app must not send the alliance it remembers in between (the robot would take it for a person's pick, and an OpMode's
// own default would lose).  The real store with a fake robot socket.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HELLO, setupDom } from './solo/dom.mjs';

const T = 'Match/Alliance';
let D;
let M;
before(async () => {
  D = await setupDom('alliancesync', [`export { matchAlliance, setMatchAlliance, startMatchAlliance } from './src/robot/alliance.ts';`]);
  M = D.M;
  M.startMatchAlliance();
});
after(() => D?.cleanup());

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const topic = (isDefault) => ({ name: T, type: 'string', writable: true, meta: { role: 'matchAlliance', ...(isDefault ? { default: true } : {}) } });
const values = (sock, v, ts) => sock.deliver({ t: 'values', ts, v: { [T]: v } });
const writes = (sock) => sock.of('set').filter((m) => m.name === T).length;
/** A robot that answers every write and takes the value. */
function connect() {
  const sock = D.connect();
  const send = sock.send;
  sock.send = (text) => {
    send(text);
    const m = sock.sent.at(-1);
    if (m.t !== 'set') return;
    queueMicrotask(() => {
      sock.deliver({ t: 'result', re: m.req, ok: true });
      sock.deliver({ t: 'announce', topics: [topic(false)] });
      values(sock, m.value, 5000);
    });
  };
  return sock;
}
const state = (sock, name, st) => sock.deliver({ t: 'opmodeState', name, state: st, ts: 1000 });

test("the app waits for the robot's own value: an OpMode's default is followed, not written over", async () => {
  const sock = connect();
  sock.deliver({ t: 'topics', topics: [] });
  state(sock, 'Blue Auto', 'INIT');
  assert.equal(M.matchAlliance(), 'red');
  sock.deliver({ t: 'announce', topics: [topic(true)] });
  await wait(20);
  assert.equal(writes(sock), 0, 'nothing is written before the value arrives');
  values(sock, 'blue', 1001);
  await wait(80);
  assert.equal(M.matchAlliance(), 'blue');
  assert.equal(writes(sock), 0);
});

test("a topic that turns into a default is not read with the empty value from before it", async () => {
  const sock = connect();
  sock.deliver({ t: 'topics', topics: [{ ...topic(false), writable: false }] });
  values(sock, '', 1000);
  await wait(80);
  sock.deliver({ t: 'announce', topics: [topic(true)] });
  await wait(20);
  assert.equal(writes(sock), 0);
  values(sock, 'red', 1001);
  await wait(80);
  assert.equal(M.matchAlliance(), 'red');
  assert.equal(writes(sock), 0);
});

test('a value from before a reconnect does not count: the robot may have another alliance now', async () => {
  const sock = connect();
  sock.deliver({ t: 'topics', topics: [{ ...topic(false), writable: false }] });
  values(sock, '', 1000);
  await wait(80);
  sock.deliver({ ...HELLO, ts: 2000 });
  sock.deliver({ t: 'topics', topics: [topic(false)] });
  await wait(20);
  assert.equal(writes(sock), 0);
  values(sock, 'blue', 2001);
  await wait(80);
  assert.equal(M.matchAlliance(), 'blue');
  assert.equal(writes(sock), 0);
});

test('a robot that says it knows no alliance still gets the one the app remembers, once, also after a reconnect', async () => {
  const sock = connect();
  sock.deliver({ t: 'topics', topics: [topic(false)] });
  values(sock, '', 1000);
  await wait(80);
  assert.equal(writes(sock), 1);
  const again = connect();
  again.deliver({ t: 'topics', topics: [topic(false)] });
  values(again, '', 2000);
  await wait(1700); // the pause after the write before it
  assert.equal(writes(again), 1);
});

test("a person's pick made before the robot's default is known is sent once the default arrives", async () => {
  await wait(1600);
  const sock = connect();
  sock.deliver({ t: 'topics', topics: [] });
  await M.setMatchAlliance('red');
  sock.deliver({ t: 'announce', topics: [topic(true)] });
  await wait(20);
  assert.equal(writes(sock), 0);
  values(sock, 'blue', 1001);
  await wait(80);
  assert.equal(writes(sock), 1);
  assert.equal(M.matchAlliance(), 'red');
});

test("a pick made while the link is down wins over the default from before it", async () => {
  await wait(1600);
  const sock = connect();
  sock.deliver({ t: 'topics', topics: [topic(false)] });
  values(sock, 'blue', 6000);
  await wait(80);
  assert.equal(M.matchAlliance(), 'blue');
  sock.readyState = 3;
  sock.onclose?.({});
  await M.setMatchAlliance('red');
  const again = connect();
  again.deliver({ t: 'topics', topics: [topic(true)] });
  await wait(20);
  assert.equal(M.matchAlliance(), 'red');
  assert.equal(writes(again), 0);
  values(again, 'blue', 7000);
  await wait(80);
  assert.equal(M.matchAlliance(), 'red');
  assert.equal(writes(again), 1);
});

test("a pick made while the link is down wins over the robot's older pick, and later the robot decides again", async () => {
  await wait(1600);
  const sock = connect();
  sock.deliver({ t: 'topics', topics: [topic(false)] });
  values(sock, 'blue', 8000);
  await wait(80);
  assert.equal(M.matchAlliance(), 'blue');
  sock.readyState = 3;
  sock.onclose?.({});
  await M.setMatchAlliance('red');
  const again = connect();
  again.deliver({ t: 'topics', topics: [topic(false)] });
  values(again, 'blue', 9000);
  await wait(80);
  assert.equal(M.matchAlliance(), 'red');
  assert.equal(writes(again), 1);
  await wait(1600);
  values(again, 'blue', 9900); // robot code picks: the app follows, and does not write
  await wait(80);
  assert.equal(M.matchAlliance(), 'blue');
  assert.equal(writes(again), 1);
});
