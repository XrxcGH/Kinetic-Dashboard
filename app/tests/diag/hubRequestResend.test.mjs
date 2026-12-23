// Hub readings after the window was hidden (robot/hw.ts and components/diag/pageVisible.ts).  Two real paths left the
// Hubs card empty for a whole session: (1) the hub request was dropped while the window was hidden (the "off" command
// timed out, so the app could not know whether the robot applied it) and, when the window showed again, the same request
// looked already sent and was never sent; (2) a view that read "hidden" on its first render and subscribed to
// visibility changes a moment later missed the change in between.  Now a failed command makes the next one go out
// whatever the app thinks the robot has (and a quiet retry follows), and the visibility watcher reports the current
// state right after subscribing.  The store and hw.ts are bundled with esbuild into a fresh OS temp folder with a fake
// WebSocket; nothing is written inside the repository.
// Run: npm test
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { isPageVisible, watchPageVisible } from '../../src/components/diag/pageVisible.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
}

class FakeSocket {
  static OPEN = 1;
  static all = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeSocket.all.push(this);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  deliver(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-hub-resend-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [`export { useRobot } from ${src('src/robot/store.ts')};`, `export { useHwMonitor, REQUEST_LINGER_MS, SYNC_RETRY_MS } from ${src('src/robot/hw.ts')};`].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'hubResend.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.json': 'json' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  installBrowserStandIns();
  globalThis.WebSocket = FakeSocket;
  M = createRequire(import.meta.url)(out);
});

after(() => {
  try {
    M?.useRobot.getState().disconnect();
  } catch {
    /* ignore */
  }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const HELLO = { t: 'hello', protocol: 1, ts: 1000, features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, diag: true } };
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const monitorCmds = (sock) => sock.sent.filter((m) => m.t === 'hwMonitor');

async function connect() {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver(HELLO);
  await flush();
  return sock;
}

/** Answers the newest hwMonitor command. */
function answer(sock, ok = true) {
  const cmds = monitorCmds(sock);
  sock.deliver({ t: 'result', re: cmds[cmds.length - 1].req, ok });
}

test('a hub request dropped while the window was hidden is sent again when it shows', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sock = await connect();
    const hw = M.useHwMonitor.getState();
    // the Hubs card is on screen: hub readings at 1 Hz
    void hw.request('hubsCard-1', { scope: 'hubs', hz: 1 });
    await flush();
    assert.equal(monitorCmds(sock).length, 1);
    assert.equal(monitorCmds(sock)[0].enabled, true);
    answer(sock);
    await flush();
    assert.equal(M.useHwMonitor.getState().sent?.enabled, true);

    // the window is hidden: "off" goes out, and the robot applies it but its answer is lost (the request times out)
    void M.useHwMonitor.getState().request('hubsCard-1', null);
    mock.timers.tick(M.REQUEST_LINGER_MS); // a removed request lingers
    await flush();
    assert.equal(monitorCmds(sock).length, 2);
    assert.equal(monitorCmds(sock)[1].enabled, false);
    mock.timers.tick(5001);
    await flush();
    assert.equal(M.useHwMonitor.getState().sent?.enabled, true, 'the app still thinks the robot samples');

    // the window shows again: the same request as before goes out anyway
    void M.useHwMonitor.getState().request('hubsCard-1', { scope: 'hubs', hz: 1 });
    await flush();
    const cmds = monitorCmds(sock);
    assert.equal(cmds[cmds.length - 1].enabled, true, 'sent again, not skipped as unchanged');
    assert.equal(cmds[cmds.length - 1].scope, 'hubs');
    answer(sock);
    await flush();

    // and once the robot answered, an unchanged request is not sent twice
    const before = monitorCmds(sock).length;
    void M.useHwMonitor.getState().request('hubsCard-1', { scope: 'hubs', hz: 1 });
    await flush();
    assert.equal(monitorCmds(sock).length, before);
    void M.useHwMonitor.getState().request('hubsCard-1', null);
    mock.timers.tick(M.REQUEST_LINGER_MS); // a removed request lingers
    await flush();
    answer(sock);
    await flush();
  } finally {
    mock.timers.reset();
    M.useRobot.getState().disconnect();
  }
});

test('a hub request that failed is retried a few seconds later without another change', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sock = await connect();
    void M.useHwMonitor.getState().request('hubHealthWidget-2', { scope: 'hubs', hz: 1 });
    await flush();
    assert.equal(monitorCmds(sock).length, 1);
    mock.timers.tick(5001); // no answer
    await flush();
    assert.equal(M.useHwMonitor.getState().sent, null);
    mock.timers.tick(M.SYNC_RETRY_MS);
    await flush();
    assert.equal(monitorCmds(sock).length, 2, 'retried');
    answer(sock);
    await flush();
    assert.equal(M.useHwMonitor.getState().sent?.enabled, true);
    void M.useHwMonitor.getState().request('hubHealthWidget-2', null);
    mock.timers.tick(M.REQUEST_LINGER_MS); // a removed request lingers
    await flush();
    answer(sock);
    await flush();
  } finally {
    mock.timers.reset();
    M.useRobot.getState().disconnect();
  }
});

test('a removed request lingers 5 s: asking again in time sends nothing, else one "off" goes out', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sock = await connect();
    const request = (id, req) => void M.useHwMonitor.getState().request(id, req);
    const hubs = { scope: 'hubs', hz: 1 };
    request('hubsCard-9', hubs);
    await flush();
    answer(sock);
    await flush();
    assert.equal(monitorCmds(sock).length, 1);
    // leave the page and come back, then hand over to another page's card: the robot hears nothing
    request('hubsCard-9', null);
    mock.timers.tick(M.REQUEST_LINGER_MS - 1);
    request('hubsCard-9', hubs);
    mock.timers.tick(M.REQUEST_LINGER_MS);
    await flush();
    assert.equal(monitorCmds(sock).length, 1, 'the same consumer again cancels its removal');
    request('hubsCard-9', null);
    request('hubHealthWidget-9', hubs);
    mock.timers.tick(M.REQUEST_LINGER_MS);
    await flush();
    assert.equal(monitorCmds(sock).length, 1, 'another consumer took over');
    assert.deepEqual(Object.keys(M.useHwMonitor.getState().requests), ['hubHealthWidget-9']);
    // the last one leaves: off, once, after the linger
    request('hubHealthWidget-9', null);
    request('hubHealthWidget-9', null);
    mock.timers.tick(M.REQUEST_LINGER_MS - 1);
    await flush();
    assert.equal(monitorCmds(sock).length, 1);
    mock.timers.tick(1);
    await flush();
    assert.deepEqual(monitorCmds(sock).map((c) => c.enabled), [true, false]);
    answer(sock);
    await flush();
    // a lingering request does not outlive the connection
    request('hubsCard-9', hubs);
    await flush();
    answer(sock);
    await flush();
    request('hubsCard-9', null);
    M.useRobot.getState().disconnect();
    assert.deepEqual(Object.keys(M.useHwMonitor.getState().requests), []);
  } finally {
    mock.timers.reset();
    M.useRobot.getState().disconnect();
  }
});

test('the visibility watcher reports the state right after subscribing, then every change', () => {
  const listeners = new Set();
  const doc = {
    visibilityState: 'hidden',
    addEventListener: (_t, f) => listeners.add(f),
    removeEventListener: (_t, f) => listeners.delete(f),
  };
  // the view rendered while hidden ...
  assert.equal(isPageVisible(doc), false);
  // ... the window showed before its effect subscribed (no listener saw the event) ...
  doc.visibilityState = 'visible';
  const seen = [];
  const stop = watchPageVisible(doc, (v) => seen.push(v));
  // ... and the watcher still reports it
  assert.deepEqual(seen, [true]);
  doc.visibilityState = 'hidden';
  for (const f of listeners) f();
  doc.visibilityState = 'visible';
  for (const f of listeners) f();
  assert.deepEqual(seen, [true, false, true]);
  stop();
  assert.equal(listeners.size, 0);
  assert.equal(isPageVisible(null), true);
});
