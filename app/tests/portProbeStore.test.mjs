// The robot store's port probe (INTEROP-SPEC T2, src/robot/store.ts with src/robot/portProbe.ts), bundled with esbuild
// into a fresh OS temp folder and run against a fake WebSocket and a fake fetch: automatic mode tries 5810, then 5812,
// at once when a socket never opens; it remembers the port that answered; another program's server on a port is left
// for the next port; a typed port is the only one tried; old saved connections keep their meaning; competition mode
// opens no socket; and setServerConfig sends the serverConfig command.  Nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let tmp;
let bundle;
const storage = new Map();
const sockets = [];
const fetches = [];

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
    this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) });
  }
  fail() {
    this.readyState = 3;
    this.onerror?.();
    this.onclose?.();
  }
}

function installStandIns() {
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
  globalThis.fetch = async (url) => {
    fetches.push(String(url));
    throw new Error('offline');
  };
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-portprobe-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [`export { useRobot } from ${src('src/robot/store.ts')};`, `export { toasts } from ${src('src/components/toast')};`].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'portprobe.entry.ts',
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
        // The toast store is React UI: a recorder stands in for it.
        name: 'toast-recorder',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export const toasts = []; export function notify(text, kind) { toasts.push({ text, kind }); return toasts.length; } export function notifyError() {}',
            loader: 'js',
          }));
        },
      },
    ],
  });
  installStandIns();
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A fresh copy of the store (module state included), with localStorage set to `ls`. */
function fresh(ls = {}) {
  storage.clear();
  for (const [k, v] of Object.entries(ls)) storage.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  sockets.length = 0;
  fetches.length = 0;
  const req = createRequire(import.meta.url);
  delete req.cache[req.resolve(bundle)];
  return req(bundle);
}

const hello = (serverPort) => ({
  t: 'hello',
  protocol: 1,
  server: 'kinetic-robot/test',
  ts: 1000,
  robot: { name: 'Test robot', sim: true },
  build: null,
  cameras: [],
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true },
  ...(serverPort ? { serverPort } : {}),
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ports = () => sockets.map((s) => Number(/:(\d+)\/ws$/.exec(s.url)[1]));

test('automatic: 5810 never opens, so 5812 is tried at once; the port is remembered and tried first next time', () => {
  const M = fresh();
  const s = M.useRobot.getState();
  s.connect('localhost', null);
  assert.equal(M.useRobot.getState().portAuto, true);
  assert.deepEqual(ports(), [5810]);
  sockets[0].fail();
  assert.deepEqual(ports(), [5810, 5812], 'the fallback, with no reconnect delay');
  assert.equal(M.useRobot.getState().status, 'connecting');
  assert.equal(M.useRobot.getState().lastError, null, 'no failure text while a port is left');
  assert.equal(fetches.length, 0);
  sockets[1].open();
  assert.equal(M.useRobot.getState().status, 'connected', 'the last port connects on open');
  sockets[1].receive(hello({ port: 5812, reason: 'fallback-busy' }));
  const st = M.useRobot.getState();
  assert.equal(st.port, 5812, 'the effective port');
  assert.deepEqual(st.hello.serverPort, { port: 5812, reason: 'fallback-busy' });
  assert.deepEqual(JSON.parse(storage.get('kinetic.robotPorts')), { localhost: 5812 });
  assert.deepEqual(JSON.parse(storage.get('kinetic.connection')), { host: 'localhost', port: 5812, auto: true, over: 'auto', serial: null });

  // Next time (the same mode): 5812 first.
  st.disconnect();
  M.useRobot.getState().connect();
  assert.deepEqual(ports().slice(2), [5812]);
  assert.equal(M.useRobot.getState().portAuto, true);
  M.useRobot.getState().disconnect();
});

test('automatic: both ports fail; the text names both, and the reconnect starts the list again', async () => {
  const M = fresh();
  M.useRobot.getState().connect('localhost', null);
  sockets[0].fail();
  sockets[1].fail();
  const st = M.useRobot.getState();
  assert.equal(st.status, 'reconnecting', 'the reconnect loop holds one steady status between tries');
  assert.equal(st.lastError, 'Cannot reach localhost (ports 5810 and 5812). Is the simulator running on this laptop?');
  await wait(1700);
  assert.deepEqual(ports(), [5810, 5812, 5810], 'the reconnect tries 5810 first again');
  M.useRobot.getState().disconnect();
});

test("automatic: another program's server on 5810 is left for 5812 (first message, or no hello in 3 s)", async () => {
  let M = fresh();
  M.useRobot.getState().connect('localhost', null);
  sockets[0].open();
  assert.equal(M.useRobot.getState().status, 'connecting', 'not connected before the Kinetic hello');
  sockets[0].receive({ type: 'telemetry', lines: [] });
  assert.equal(sockets[0].closed, true);
  assert.deepEqual(ports(), [5810, 5812]);
  assert.equal(M.useRobot.getState().hello, null, "the other server's message is not handled");
  sockets[1].open();
  sockets[1].receive(hello({ port: 5812, reason: 'fallback-nextftc' }));
  assert.equal(M.useRobot.getState().status, 'connected');
  assert.equal(M.useRobot.getState().port, 5812);
  M.useRobot.getState().disconnect();

  // A server that says nothing: after HELLO_WAIT_MS.
  M = fresh();
  M.useRobot.getState().connect('localhost', null);
  sockets[0].open();
  await wait(3100);
  assert.equal(sockets[0].closed, true);
  assert.deepEqual(ports(), [5810, 5812]);
  M.useRobot.getState().disconnect();

  // Kinetic on 5810: connected on its hello, and 5812 is never tried.
  M = fresh();
  M.useRobot.getState().connect('localhost', null);
  sockets[0].open();
  sockets[0].receive(hello({ port: 5810, reason: 'configured' }));
  assert.equal(M.useRobot.getState().status, 'connected');
  assert.equal(M.useRobot.getState().hello.server, 'kinetic-robot/test');
  await wait(3100);
  assert.deepEqual(ports(), [5810], 'the hello stopped the wait');
  assert.equal(sockets[0].closed, false);
  // a ping goes out once connected
  await wait(1100);
  assert.ok(sockets[0].sent.some((m) => m.t === 'ping'));
  M.useRobot.getState().disconnect();
});

test('a typed port is the only one tried', () => {
  const M = fresh();
  M.useRobot.getState().connect('localhost', 5810);
  assert.equal(M.useRobot.getState().portAuto, false);
  sockets[0].fail();
  assert.deepEqual(ports(), [5810], 'no fallback');
  assert.equal(M.useRobot.getState().lastError, 'Cannot reach ws://localhost:5810/ws. Is the simulator running on this laptop?');
  assert.deepEqual(JSON.parse(storage.get('kinetic.connection')), { host: 'localhost', port: 5810, auto: false, over: 'auto', serial: null });
  // the reconnect keeps the typed port
  M.useRobot.getState().connect();
  assert.deepEqual(ports(), [5810, 5810]);
  M.useRobot.getState().disconnect();
});

test('saved connections: old records without `auto` are automatic only on 5810', () => {
  let M = fresh({ 'kinetic.connection': { host: '192.168.43.1', port: 5810 } });
  assert.equal(M.useRobot.getState().portAuto, true);
  M = fresh({ 'kinetic.connection': { host: '192.168.43.1', port: 5900 } });
  assert.equal(M.useRobot.getState().portAuto, false);
  assert.equal(M.useRobot.getState().port, 5900);
  M = fresh({ 'kinetic.connection': { host: 'localhost', port: 5812, auto: true } });
  assert.equal(M.useRobot.getState().portAuto, true);
  assert.equal(M.useRobot.getState().port, 5812);
  M = fresh({ 'kinetic.connection': 'not json' });
  assert.equal(M.useRobot.getState().portAuto, true);
  assert.equal(M.useRobot.getState().host, '192.168.43.1');
  M = fresh();
  assert.equal(M.useRobot.getState().portAuto, true);
  assert.equal(M.useRobot.getState().port, 5810);
});

test('competition mode: no socket on either port', async () => {
  const M = fresh({ 'kinetic.appSettings': { competitionMode: true } });
  M.useRobot.getState().connect('localhost', null);
  M.useRobot.getState().connect();
  await wait(1700);
  assert.equal(sockets.length, 0);
  assert.equal(fetches.length, 0);
  assert.equal(M.useRobot.getState().portAuto, true, 'the mode is kept');
});

test('setServerConfig sends serverConfig and resolves with the result', async () => {
  const M = fresh();
  M.useRobot.getState().connect('localhost', null);
  sockets[0].open();
  sockets[0].receive(hello({ port: 5810, reason: 'configured', config: { port: 5810, fallbackPort: 5812, nextFtc: 'yield' } }));
  const p = M.useRobot.getState().setServerConfig({ port: 5900, fallbackPort: 5812, nextFtc: 'keep' });
  const cmd = sockets[0].sent.find((m) => m.t === 'serverConfig');
  assert.deepEqual({ ...cmd, req: undefined }, { t: 'serverConfig', port: 5900, fallbackPort: 5812, nextFtc: 'keep', req: undefined });
  assert.equal(typeof cmd.req, 'number');
  sockets[0].receive({ t: 'result', re: cmd.req, ok: true, data: { restartNeeded: true, file: '/x/server.json' } });
  const r = await p;
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { restartNeeded: true, file: '/x/server.json' });
  M.useRobot.getState().disconnect();
});
