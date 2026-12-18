// The steady "reconnecting" connection status (src/robot/connStatus.ts, src/robot/store.ts): the automatic reconnect
// loop holds one status from the first failed or lost connection until the robot connects or the loop stops, and never
// flips to "disconnected" between tries; Disconnect and turning reconnect off stop it; a Connect press during the wait
// replaces the scheduled try; and no robot command goes out before Kinetic's hello.  The store is bundled with esbuild
// into a fresh OS temp folder and run against a fake WebSocket and a fake fetch.  Nothing is written inside the
// repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { isConnecting } from '../src/robot/connStatus.ts';
import { robotPadStatus } from '../src/controllers/snapshot.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let tmp;
let bundle;
const storage = new Map();
const sockets = [];

class FakeWebSocket {
  static OPEN = 1;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
    sockets.push(this);
  }
  send(d) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.readyState = 3;
    this.closed = true;
  }
  // test side
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  /** Never opened: the address does not answer. */
  fail() {
    this.readyState = 3;
    this.onerror?.();
    this.onclose?.();
  }
  /** Was open, then the link went away (robot restart, out of Wi-Fi range). */
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-reconnecting-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `export { useRobot } from ${src('src/robot/store.ts')};`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'reconnecting.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        // The toast store is React UI: a stand-in that records nothing.
        name: 'toast-stub',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export function notify() { return 0; } export function notifyError() {}', loader: 'js' }));
        },
      },
    ],
  });
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
    key: (i) => [...storage.keys()][i] ?? null,
    get length() {
      return storage.size;
    },
  };
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A fresh copy of the store (module state included) and the list of status changes it makes from now on. */
function fresh() {
  storage.clear();
  sockets.length = 0;
  const req = createRequire(import.meta.url);
  delete req.cache[req.resolve(bundle)];
  const M = req(bundle);
  const seen = [];
  M.useRobot.subscribe((s, p) => {
    if (s.status !== p.status) seen.push(s.status);
  });
  return { M, seen, st: () => M.useRobot.getState() };
}

const hello = {
  t: 'hello',
  protocol: 1,
  server: 'kinetic-robot/test',
  ts: 1000,
  robot: { name: 'Test robot', sim: true },
  build: null,
  cameras: [],
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** A little more than the loop's 1.5 s between tries. */
const NEXT_TRY = 1700;

test('isConnecting: connecting and reconnecting, nothing else', () => {
  assert.equal(isConnecting('connecting'), true);
  assert.equal(isConnecting('reconnecting'), true);
  for (const s of ['connected', 'disconnected', '', null, undefined]) assert.equal(isConnecting(s), false, String(s));
});

test('a robot that does not answer: connecting, then reconnecting held steady across tries until it connects', async () => {
  const { seen, st } = fresh();
  st().connect('localhost', 5810);
  assert.equal(st().status, 'connecting');
  sockets[0].fail();
  assert.equal(st().status, 'reconnecting');
  await wait(NEXT_TRY);
  assert.equal(sockets.length, 2, 'the loop tried again');
  assert.equal(st().status, 'reconnecting', 'the try keeps the status');
  sockets[1].fail();
  assert.equal(st().status, 'reconnecting');
  await wait(NEXT_TRY);
  assert.equal(sockets.length, 3);
  sockets[2].open();
  assert.equal(st().status, 'connected');
  assert.deepEqual(seen, ['connecting', 'reconnecting', 'connected'], 'never disconnected, never back to connecting');
  st().disconnect();
  assert.equal(st().status, 'disconnected');
});

test('a lost connection goes straight to reconnecting and back to connected', async () => {
  const { seen, st } = fresh();
  st().connect('localhost', 5810);
  sockets[0].open();
  sockets[0].receive(hello);
  seen.length = 0;
  sockets[0].drop();
  assert.equal(st().status, 'reconnecting');
  await wait(NEXT_TRY);
  assert.equal(sockets.length, 2);
  sockets[1].open();
  assert.deepEqual(seen, ['reconnecting', 'connected']);
  st().disconnect();
});

test('Disconnect stops the loop: disconnected, and no more tries', async () => {
  const { st } = fresh();
  st().connect('localhost', 5810);
  sockets[0].fail();
  assert.equal(st().status, 'reconnecting');
  st().disconnect();
  assert.equal(st().status, 'disconnected');
  await wait(NEXT_TRY);
  assert.equal(sockets.length, 1, 'no try after Disconnect');
});

test('reconnect turned off: the scheduled try is dropped; a try under way finishes and is the last', async () => {
  let { st } = fresh();
  st().connect('localhost', 5810);
  sockets[0].fail();
  st().setAutoReconnect(false);
  assert.equal(st().status, 'disconnected');
  await wait(NEXT_TRY);
  assert.equal(sockets.length, 1);

  ({ st } = fresh());
  st().connect('localhost', 5810);
  sockets[0].fail();
  await wait(NEXT_TRY);
  assert.equal(sockets.length, 2, 'a try is under way');
  st().setAutoReconnect(false);
  assert.equal(st().status, 'connecting', 'a plain try now, with none after it');
  sockets[1].fail();
  assert.equal(st().status, 'disconnected');
  await wait(NEXT_TRY);
  assert.equal(sockets.length, 2);
});

test('Connect during the wait is a fresh try that replaces the scheduled one', async () => {
  const { st } = fresh();
  st().connect('localhost', 5810);
  sockets[0].fail();
  assert.equal(st().status, 'reconnecting');
  st().connect();
  assert.equal(st().status, 'connecting');
  assert.equal(sockets.length, 2);
  await wait(NEXT_TRY);
  assert.equal(sockets.length, 2, 'the scheduled try was dropped');
  sockets[1].open();
  assert.equal(st().status, 'connected');
  st().disconnect();
});

test('no robot command goes out before the hello, while connecting or reconnecting', async () => {
  const { st } = fresh();
  // Automatic ports: a socket that opened is not Kinetic until its hello.
  st().connect('localhost', null);
  sockets[0].open();
  assert.equal(st().status, 'connecting');
  assert.equal(st().send({ t: 'opmode', action: 'stop' }), false);
  await assert.rejects(st().request({ t: 'opmode', action: 'stop' }), /Not connected/);
  assert.equal(sockets[0].sent.length, 0);
  sockets[0].fail();
  sockets[1].fail();
  assert.equal(st().status, 'reconnecting');
  await wait(NEXT_TRY);
  const retry = sockets[2];
  retry.open();
  assert.equal(st().status, 'reconnecting');
  assert.equal(st().send({ t: 'opmode', action: 'stop' }), false);
  assert.equal(retry.sent.length, 0, 'nothing reached the socket');
  retry.receive(hello);
  assert.equal(st().status, 'connected');
  assert.equal(st().send({ t: 'opmode', action: 'stop' }), true);
  assert.equal(retry.sent.length, 1);
  st().disconnect();
});

test('the Controllers chip says connecting while a connection is tried, and Not connected otherwise', () => {
  const base = { live: false, replay: false, feature: undefined, decoded: { status: 'none' }, waitedMs: 0 };
  const trying = robotPadStatus({ ...base, connecting: true });
  assert.equal(trying.state, 'notConnected');
  assert.equal(trying.chip, 'Connecting to the robot');
  assert.equal(robotPadStatus({ ...base, connecting: false }).chip, 'Not connected to a robot');
  assert.equal(robotPadStatus(base).chip, 'Not connected to a robot');
});
