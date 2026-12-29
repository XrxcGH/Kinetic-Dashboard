// Shared helper for the solo tests that need a real DOM (not a test file itself): a jsdom window installed as the global
// browser, the app modules bundled with esbuild into a fresh OS temp folder (React, the robot store, and the test
// session included), a fake WebSocket for the robot, and connect().  Nothing is written inside the repository.
//
// MEMORY RULE for every test that uses this: never pass a DOM node (or the window, or an event) to assert.equal,
// deepEqual, or notEqual.  When such an assert fails, node's assert inspects both values with getters on and a depth of
// 1000, and a jsdom node reaches the whole window graph: one failed assert.equal(el, null) grew a test past 60 GB.
// Compare booleans instead: assert.equal(el === null, true), assert.ok(el), assert.match(el.textContent, ...).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export class FakeSocket {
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
  of(t) {
    return this.sent.filter((m) => m.t === t);
  }
}

export const HELLO = {
  t: 'hello',
  protocol: 1,
  ts: 1000,
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, tuning: ['drive', 'mechanism'] },
};

/**
 * Installs jsdom and bundles `lines` (entry exports; paths relative to app/) plus React, react-dom/client, the robot
 * store, and the test session.  `dev` sets import.meta.env.DEV;
 * `beforeLoad(win)` runs before the modules load.  Returns { M, win, connect, flush, cleanup }.
 */
export async function setupDom(name, lines, { dev = false, beforeLoad } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const win = dom.window;
  globalThis.window = win;
  globalThis.document = win.document;
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });
  Object.defineProperty(globalThis, 'CustomEvent', { value: win.CustomEvent, configurable: true, writable: true });
  for (const k of ['HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'FocusEvent', 'MutationObserver', 'localStorage']) globalThis[k] = win[k];
  for (const k of ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) globalThis[k] = win[k].bind(win);
  win.matchMedia = globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.WebSocket = FakeSocket;
  win.WebSocket = FakeSocket;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `kinetic-solo-${name}-`));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        ...lines.map((l) => l.replace(/'\.\/(src|shared)\/([^']+)'/g, (_m, a, b) => src(`${a}/${b}`))),
        `export { testSession, useTestSession } from ${src('src/robot/testSession.ts')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { useNav } from ${src('src/lib/nav.ts')};`,
        `export { createElement, act } from 'react';`,
        `export { createRoot } from 'react-dom/client';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: `${name}.entry.ts`,
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'text', '.glb': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': dev ? 'true' : 'false', 'process.env.NODE_ENV': '"development"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  beforeLoad?.(win);
  const M = createRequire(import.meta.url)(out);

  function connect() {
    const st = M.useRobot.getState();
    st.setCompetitionLocal(false);
    st.connect('127.0.0.1', 8099);
    const sock = FakeSocket.all[FakeSocket.all.length - 1];
    // A robot that is there answers every ping; one that does not is not responding after 2.5 s (robot/silence.ts).
    const send = sock.send.bind(sock);
    sock.send = (text) => {
      send(text);
      const m = sock.sent.at(-1);
      if (m.t === 'ping') queueMicrotask(() => sock.readyState === 1 && sock.deliver({ t: 'pong', id: m.id, ts: HELLO.ts }));
    };
    sock.open();
    sock.deliver({ ...HELLO, protocol: st.hello?.protocol ?? HELLO.protocol });
    return sock;
  }
  /** Mounts an element in #root; returns { host, render(el), unmount() }. */
  async function mount(el) {
    const host = win.document.createElement('div');
    win.document.getElementById('root').appendChild(host);
    const root = M.createRoot(host);
    const render = (e) => M.act(async () => root.render(e));
    await render(el);
    return { host, render, unmount: () => M.act(async () => root.unmount()) };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const key = (k, init = {}) => win.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));
  const click = (target = win.document.body) => target.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true }));
  function cleanup() {
    try {
      M.useRobot.getState().disconnect();
    } catch {
      /* ignore */
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    win.close();
    // jsdom leaves message ports open after close(); end the process once the results are out (keeps process.exitCode).
    setTimeout(() => process.exit(), 1000).unref();
  }
  return { M, win, connect, mount, flush, key, click, cleanup };
}
