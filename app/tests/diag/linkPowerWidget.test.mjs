// The Link and power widget and card body (DIAGNOSTICS plan T8, src/widgets/special/LinkPowerWidget.tsx): the link
// record as chart marks (lost links as labeled spans, open while still lost; missed pongs as ticks; no robot time, no
// mark), the readout words, the always-visible caption in every state, the waiting state before anything was measured,
// the readouts once connected, and the widget definition (4 x 3, no topic fit, no robot request).  Bundled with esbuild
// into a fresh OS temp folder and rendered with react-dom/server; a fake WebSocket stands in for the robot.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CAPTION = "Laptop link (Kinetic's own connection), not the Driver Station link";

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
  const realInterval = setInterval;
  globalThis.setInterval = (...a) => {
    const t = realInterval(...a);
    t.unref?.();
    return t;
  };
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-linkpower-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export * from ${src('src/widgets/special/LinkPowerWidget.tsx')};`,
        `export { useRobot, linkStats } from ${src('src/robot/store.ts')};`,
        `export { createLinkStats } from ${src('src/robot/linkStats.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'linkpower.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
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

/** Server rendering with the store's current state as its snapshot. */
function render(el) {
  const init = M.useRobot.getInitialState();
  const copy = { ...init };
  Object.assign(init, M.useRobot.getState());
  try {
    return M.renderToStaticMarkup(el);
  } finally {
    for (const k of Object.keys(init)) if (!(k in copy)) delete init[k];
    Object.assign(init, copy);
  }
}

const at = (mono, robot) => ({ mono, wall: 1e12 + mono, robot });

test('linkXMarks: lost links are labeled spans (open while lost), missed pongs are ticks, no robot time is no mark', () => {
  const s = M.createLinkStats();
  s.connected(at(0, 10));
  s.ping(1, at(1000, 11));
  s.checkMissed(3500);
  s.ping(2, at(3600, NaN));
  s.checkMissed(6000);
  s.disconnected(at(6000, 16));
  s.connected(at(9000, 19));
  s.disconnected(at(12_000, -3)); // after a restart of the robot's clock, robot times can be negative
  const marks = M.linkXMarks(s);
  const spans = marks.filter((m) => m.to !== undefined);
  const ticks = marks.filter((m) => m.to === undefined);
  assert.deepEqual(spans.map((m) => [m.t, m.to, m.label]), [
    [16, 19, 'Link lost'],
    [-3, null, 'Link lost'],
  ]);
  assert.deepEqual(ticks.map((m) => m.t), [11], 'the ping without a robot time is left out');
  assert.ok(ticks.every((m) => !m.label), 'ticks carry no label (the Missed replies readout explains them)');
});

test('readout words', () => {
  assert.equal(M.latencyText(null), '—');
  assert.equal(M.latencyText(4.26), '4.3 ms');
  assert.equal(M.latencyText(12.6), '13 ms');
  assert.equal(
    M.summaryText({ samples: 3, medianMs: 4, worstMs: 31, missed: 1, disconnects: 2, valuesPerSec: 40, lostSince: null }, 2),
    'Last 2 minutes: round trip median 4.0 ms, worst 31 ms, 1 missed reply, 2 lost links.',
  );
  assert.equal(
    M.summaryText({ samples: 0, medianMs: null, worstMs: null, missed: 0, disconnects: 1, valuesPerSec: null, lostSince: null }, 10),
    'Last 10 minutes: no round trip measured, 0 missed replies, 1 lost link.',
  );
  assert.match(M.clockHMS(new Date(2026, 0, 1, 14, 2, 5).getTime()), /^14:02:05$/);
});

test('the guides: 5, 50, and 250 ms; the 9 V brownout line', () => {
  assert.deepEqual(M.LINK_GUIDES.map((g) => g.value), [5, 50, 250]);
  assert.ok(M.LINK_GUIDES.every((g) => /ms: /.test(g.label)));
  assert.equal(M.POWER_GUIDES[0].value, 9);
  assert.match(M.POWER_GUIDES[0].label, /^9 V/);
});

test('before anything is measured: the caption and a waiting state, in the widget and on the page', () => {
  M.linkStats.reset();
  const widget = render(M.createElement(M.LinkChart, { windowMin: 2, compact: true }));
  assert.ok(widget.includes(CAPTION.replace("'", '&#x27;')));
  assert.match(widget, /Waiting for the robot/);
  const page = render(M.createElement(M.LinkChart, { windowMin: 5, page: true }));
  assert.ok(page.includes(CAPTION.replace("'", '&#x27;')));
  assert.match(page, /Waiting for the robot/);
});

test('connected: the caption, both plot titles, and the readouts (page) or the one-line summary (widget)', () => {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all.at(-1);
  sock.open();
  sock.deliver({ t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 1000, robot: { name: 'Test robot', sim: true }, build: null, cameras: [], features: {} });
  const page = render(M.createElement(M.LinkChart, { windowMin: 5, page: true }));
  assert.ok(page.includes(CAPTION.replace("'", '&#x27;')));
  assert.match(page, /Round trip \(ms\)/);
  assert.match(page, /Battery and hub input \(V\)/);
  for (const k of ['Median', 'Worst', 'Missed replies', 'Lost links', 'Values each second']) assert.ok(page.includes(k), k);
  assert.match(page, /9 V line/);
  const widget = render(M.createElement(M.LinkChart, { windowMin: 2, compact: true }));
  assert.match(widget, /Last 2 minutes: /);
  assert.ok(!widget.includes('Missed replies<'), 'the widget has no tiles');
  st.disconnect();
});

test('a short widget shows one plot and the summary, never two squeezed plots (1.9.13, L13)', () => {
  assert.equal(M.LINK_SMALL_BELOW_PX, 220);
  assert.deepEqual(M.linkPlotsFor(150, false), ['link'], 'a 4 x 3 card: the round trip only');
  assert.deepEqual(M.linkPlotsFor(219, false), ['link']);
  assert.deepEqual(M.linkPlotsFor(150, true), ['power'], 'a replay: the recorded power (the link is live only)');
  assert.deepEqual(M.linkPlotsFor(220, false), ['link', 'power']);
  assert.deepEqual(M.linkPlotsFor(0, false), ['link', 'power'], 'not measured yet');
});

test('the widget definition: 4 x 3, a 2-minute default, no topic fit', () => {
  const d = M.linkPowerWidget;
  assert.equal(d.type, 'linkPower');
  assert.equal(d.name, 'Link and power');
  assert.deepEqual(d.defaultSize, { w: 4, h: 3 });
  assert.deepEqual(d.defaultConfig(), { windowMin: 2 });
  assert.equal(d.fit, undefined);
});
