// What Kinetic says when the robot is gone: which Dashboard cards show an old value and since when
// (src/robot/contact.ts, src/dashboard/staleCard.ts, fed by src/robot/store.ts), when "Connecting…" becomes "Can't
// reach" (src/robot/reach.ts), and which messages go away by themselves (toastTimeout in src/components/toast.tsx).
// The store is bundled with esbuild into a fresh OS temp folder and run against a fake WebSocket and a mocked timer.
// Run: npm test
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { ANY_VALUES, LOGS, createContact } from '../src/robot/contact.ts';
import { formatAge } from '../src/lib/format.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'robot.test';
const HELLO = {
  t: 'hello',
  protocol: 1,
  server: 'kinetic-robot/test',
  ts: 1000,
  robot: { name: 'Test robot', sim: true },
  build: null,
  cameras: [],
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true },
};
const TOPICS = { t: 'topics', topics: [{ name: 'A', type: 'number' }, { name: 'B', type: 'number' }] };

let tmp;
let bundle;
const storage = new Map();
const sockets = [];

class FakeWebSocket {
  static OPEN = 1;
  constructor() {
    this.readyState = 0;
    sockets.push(this);
  }
  send() {}
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-contact-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `
        export { useRobot, contact } from ${src('src/robot/store.ts')};
        export { isUnreachable, cantReachText, reachChecks, REACH_LIMIT_MS } from ${src('src/robot/reach.ts')};
        export { cardOldSince } from ${src('src/dashboard/staleCard.ts')};
        export { toastTimeout } from ${src('src/components/toast.tsx')};
        export { NotConnected } from ${src('src/components/notConnected.tsx')};
        export { createElement } from 'react';
        export { createRoot } from 'react-dom/client';
        export { flushSync } from 'react-dom';`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'contact.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    jsx: 'automatic',
    logLevel: 'error',
    absWorkingDir: APP,
      });
  globalThis.window ??= globalThis;
  globalThis.document ??= new JSDOM('').window.document; // toast.tsx's imports set the theme on the page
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
  // Values are shown on the next frame; here, at once.
  globalThis.requestAnimationFrame = (cb) => (cb(0), 1);
  globalThis.cancelAnimationFrame = () => {};
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
});

after(() => {
  mock.timers.reset();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function fresh() {
  storage.clear();
  sockets.length = 0;
  const req = createRequire(import.meta.url);
  delete req.cache[req.resolve(bundle)];
  const M = req(bundle);
  const old = (type, ...topics) => M.cardOldSince(type, topics, M.useRobot.getState().values, M.contact);
  return { M, old, st: () => M.useRobot.getState() };
}
const last = () => sockets[sockets.length - 1];

test('contact: a value is as old as the last message of the connection it came from, and live again when it is sent', () => {
  const c = createContact();
  c.message('h', 100);
  c.stamp(['A', 'B', ANY_VALUES], c.at());
  c.message('h', 900); // B, and the robot, are still there; A did not change
  assert.equal(c.oldSince(['A']), null, 'live');
  c.lost();
  c.lost(); // the failed tries after it change nothing
  assert.equal(c.oldSince(['A']), 900);
  assert.equal(c.oldSince(['never sent']), null, 'no value, nothing old');
  c.message('h', 5000); // connected again: not a fresh A yet
  assert.equal(c.oldSince(['A', 'B']), 900);
  c.stamp(['B'], c.at());
  assert.equal(c.oldSince(['A']), 900);
  assert.equal(c.oldSince(['A', 'B']), null, 'the first fresh value of the card clears it');
  c.lost();
  assert.equal(c.oldSince(['A']), 900, 'A keeps its own age over a second loss');
  assert.equal(c.oldSince(['A', 'B']), 5000, 'the newest value counts');
  assert.equal(c.last('h'), 5000);
  assert.equal(c.last('other'), null);
  c.reset();
  assert.equal(c.oldSince(['A', LOGS]), null);
  assert.equal(c.last('h'), 5000, 'the last contact outlives a replay');
});

test('store: cards turn old when the link drops, whatever ends it, and clear with the first fresh value', () => {
  const { M, old, st } = fresh();
  st().connect(HOST, 5810);
  last().open();
  last().receive(HELLO);
  last().receive(TOPICS);
  last().receive({ t: 'values', ts: 1, v: { A: 1, B: 2 } });
  assert.equal(st().values.A, 1);
  assert.equal(old('number', 'A'), null);
  last().drop();
  assert.equal(typeof old('number', 'A'), 'number');
  assert.equal(typeof old('field'), 'number', 'a card that finds its own data goes by the values as a whole');
  assert.equal(old('number', 'C'), null, 'no value: its empty state says so');
  assert.equal(old('number-slider', 'A'), null, 'inputs wait for the robot by themselves');
  st().connect(HOST, 5810);
  last().open();
  last().receive(HELLO);
  assert.equal(st().status, 'connected');
  assert.equal(typeof old('number', 'A'), 'number', 'connected is not fresh');
  last().receive({ t: 'values', ts: 2, v: { A: 3 } });
  assert.equal(old('number', 'A'), null);
  assert.equal(typeof old('number', 'B'), 'number');
  st().disconnect();
  assert.equal(typeof old('number', 'A'), 'number', 'Disconnect too');
  assert.equal(typeof M.contact.last(HOST), 'number');
});

test('store: a replay has no old values, and leaves none behind', () => {
  const { old, st } = fresh();
  st().connect(HOST, 5810);
  last().open();
  last().receive(HELLO);
  last().receive({ t: 'values', ts: 1, v: { A: 1 } });
  st().startReplay('Test', [{ lt: 0, m: { t: 'values', ts: 1, v: { A: 5 } } }]);
  assert.equal(old('number', 'A'), null);
  st().exitReplay?.();
  assert.equal(old('number', 'A'), null);
});

test('reach: "can\'t reach" after 8 s of tries, not reset by the tries, gone at once on a connection or a new Connect', () => {
  const { M, st } = fresh();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    st().connect(HOST, 5810);
    for (let t = 0; t < M.REACH_LIMIT_MS - 500; t += 500) {
      if (last().readyState === 0) last().drop();
      mock.timers.tick(500);
    }
    assert.equal(M.isUnreachable(), false);
    const tries = sockets.length;
    assert.ok(tries > 2, 'it kept trying');
    mock.timers.tick(500);
    assert.equal(M.isUnreachable(), true);
    if (last().readyState === 0) last().drop();
    mock.timers.tick(1600);
    assert.ok(sockets.length > tries, 'it still tries');
    assert.equal(M.isUnreachable(), true);
    last().open();
    last().receive(HELLO);
    assert.equal(st().status, 'connected');
    assert.equal(M.isUnreachable(), false);
    st().disconnect();
    st().connect(HOST, 5810);
    mock.timers.tick(5000);
    st().connect('other.test', 5810);
    mock.timers.tick(5000);
    assert.equal(M.isUnreachable(), false, 'another address starts the time over');
    mock.timers.tick(3000);
    assert.equal(M.isUnreachable(), true);
    st().disconnect();
    assert.equal(M.isUnreachable(), false);
    mock.timers.tick(20000);
    assert.equal(M.isUnreachable(), false);
  } finally {
    mock.timers.reset();
  }
});

test('reach: the pages stop saying "Connecting" too, and say what to check', () => {
  const { M, st } = fresh();
  globalThis.HTMLIFrameElement ??= class {}; // React asks where the focus is
  const box = new JSDOM('<div></div>').window.document.querySelector('div');
  const root = M.createRoot(box);
  const words = () => {
    const el = box.cloneNode(true);
    for (const g of el.querySelectorAll('.nc-ghost')) g.remove();
    return el.textContent;
  };
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    st().connect(HOST, 5810);
    M.flushSync(() => root.render(M.createElement(M.NotConnected, { what: 'its OpModes', loader: false })));
    assert.match(words(), /Connecting to the robot/);
    M.flushSync(() => mock.timers.tick(M.REACH_LIMIT_MS));
    assert.match(words(), /Can't reach the robot/);
    assert.match(words(), /on the robot's Wi-Fi\. Kinetic keeps trying\./);
    assert.doesNotMatch(words(), /Connecting/);
    M.flushSync(() => st().disconnect());
    assert.match(words(), /Not connected/);
  } finally {
    M.flushSync(() => root.unmount());
    mock.timers.reset();
  }
});

test('reach: the words name the way Kinetic connects', () => {
  const { M } = fresh();
  assert.equal(M.cantReachText(HOST, null), `Can't reach ${HOST}`);
  assert.match(M.cantReachText(HOST, { kind: 'usb' }), /over USB/);
  assert.match(M.reachChecks(HOST, null), /Wi-Fi/);
  assert.match(M.reachChecks('localhost', null), /simulator/);
  assert.match(M.reachChecks(HOST, { kind: 'usb' }), /USB cable/);
});

test('reach: a browser page from another computer is told why the robot refuses it, not to check the simulator', () => {
  const { M } = fresh();
  const was = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const at = (url) => Object.defineProperty(globalThis, 'location', { value: new URL(url), configurable: true });
  try {
    for (const url of ['http://192.168.1.20:4173/', 'http://laptop.test/']) {
      at(url);
      assert.match(M.reachChecks('localhost', null), /accepts the browser version only at http:\/\/localhost/, url);
      assert.match(M.reachChecks(HOST, null), /or use the desktop app/, url);
    }
    for (const url of ['http://localhost:4173/', 'http://127.0.0.1/', 'http://[::1]:4173/', 'file:///C:/Kinetic/index.html']) {
      at(url);
      assert.match(M.reachChecks('localhost', null), /simulator/, url);
    }
  } finally {
    if (was) Object.defineProperty(globalThis, 'location', was);
    else delete globalThis.location;
  }
});

test('toasts: a button does not keep an information message; errors, warnings, Undo, and keep do', () => {
  const { M } = fresh();
  const action = { label: 'Show', onClick() {} };
  assert.equal(M.toastTimeout('info', { action, timeoutMs: 30000 }), 30000);
  assert.equal(M.toastTimeout('ok', { action }), 15000);
  assert.equal(M.toastTimeout('info', {}), 5000);
  assert.equal(M.toastTimeout('err', {}), 12000);
  assert.equal(M.toastTimeout('err', { action, timeoutMs: 4000 }), 0);
  assert.equal(M.toastTimeout('ok', { action: { ...action, label: 'Undo' }, timeoutMs: 4000 }), 0);
  assert.equal(M.toastTimeout('info', { action, keep: true, timeoutMs: 4000 }), 0);
  assert.equal(M.toastTimeout('warn', { action }), 0);
  assert.equal(M.toastTimeout('warn', { action, timeoutMs: 4500 }), 0);
});

test('formatAge', () => {
  assert.equal(formatAge(20400), '0:20');
  assert.equal(formatAge(3725000), '1:02:05');
  assert.equal(formatAge(-5), '0:00');
});
