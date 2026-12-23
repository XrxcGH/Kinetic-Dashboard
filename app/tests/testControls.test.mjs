// Tests for the tuning-test wiring and components: the robot store routes live testProgress,
// testResult, and testSamples to robot/testSession.ts (and not replayed ones), the session sets driveTuningActive while a
// drive test runs and ends it when competition mode turns on or the connection drops, useRobotBusy is
// true while driveTuningActive is set, the recorder skips testSamples but keeps testProgress and testResult, TestControls
// renders STOP, hold-to-run, the blocked reason, and the fault card, and ScatterFit's pure helpers (3-sigma pre-marks,
// E and I keys, box exclude and include, residual view, summary) behave.  The .tsx files are bundled with esbuild (the
// app's build tool) into a fresh OS temp folder and rendered with react-dom/server; a fake WebSocket stands in for the
// robot.  Nothing is written inside the repository.  Fixtures are generic; no team's names.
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

/** Server rendering needs no real DOM; a permissive stand-in answers the browser calls some modules make at load. */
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

/** A WebSocket stand-in: records what the app sends; the test opens it and delivers robot messages. */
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
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  of(t) {
    return this.sent.filter((m) => m.t === t);
  }
}

/**
 * lib/canvas.ts useStyleVersion uses useSyncExternalStore without a server snapshot, which server rendering refuses:
 * ScatterFit gets the real module with only that hook replaced by a constant.
 */
function canvasForServer(dir) {
  const real = path.join(APP, 'src/lib/canvas.ts').replace(/\\/g, '/');
  const shim = path.join(dir, 'canvas-shim.ts');
  fs.writeFileSync(shim, [`export * from ${JSON.stringify(real)};`, 'export function useStyleVersion(): number { return 0; }', ''].join('\n'));
  return {
    name: 'canvas-for-server',
    setup(b) {
      b.onResolve({ filter: /lib\/canvas$/ }, (args) => (args.importer.endsWith('ScatterFit.tsx') ? { path: shim } : undefined));
    },
  };
}

/** Runs `fn` with each store's server snapshot (zustand serves its initial-state object to server rendering) showing its
 *  current state. */
function withServerState(stores, fn) {
  const saved = stores.map((st) => {
    const init = st.getInitialState();
    const copy = { ...init };
    Object.assign(init, st.getState());
    return [init, copy];
  });
  try {
    return fn();
  } finally {
    for (const [init, copy] of saved) {
      for (const k of Object.keys(init)) if (!(k in copy)) delete init[k];
      Object.assign(init, copy);
    }
  }
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-test-controls-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  // Server rendering never builds a plot (effects do not run), and uPlot reads the window at load: a stand-in.
  const uplotStub = path.join(tmp, 'uplot-stub.js');
  fs.writeFileSync(uplotStub, ['export default function uPlot() {}', 'uPlot.paths = {};', ''].join('\n'));
  await build({
    stdin: {
      contents: [
        `export * from ${src('src/tuning/TestControls.tsx')};`,
        `export * from ${src('src/tuning/ScatterFit.tsx')};`,
        `export { testSession, useTestSession, testGateReason } from ${src('src/robot/testSession.ts')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { startRecording, stopRecording, useRecorder } from ${src('src/robot/recorder.ts')};`,
        `export { useRobotBusy } from ${src('src/shell/update/updateStore.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'testControls.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src'), uplot: uplotStub },
    plugins: [canvasForServer(tmp)],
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

const DRIVE = { kind: 'drive', group: 'kinetic' };
const SPEC = { test: 'RAMP_FORWARD', target: DRIVE, params: {} };
const HELLO = {
  t: 'hello',
  protocol: 1,
  ts: 1000,
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, tuning: ['drive'] },
};

/** Connects the store to a fresh fake socket and returns it. */
function connect() {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({ ...HELLO, protocol: st.hello?.protocol ?? HELLO.protocol });
  return sock;
}

function render(el) {
  return withServerState([M.useRobot, M.useTestSession], () => M.renderToStaticMarkup(el));
}

/** A component that shows useRobotBusy() as text. */
function Busy() {
  return M.createElement('span', null, M.useRobotBusy() ? 'busy' : 'idle');
}

// ------------------------------------------------------------------------------------------------ wiring

test('the store routes live test messages to the session; driveTuningActive follows the drive test', async () => {
  const sock = connect();
  assert.equal(M.useRobot.getState().status, 'connected');
  assert.equal(M.testGateReason(M.useRobot.getState(), 'drive'), null);
  assert.equal(render(M.createElement(Busy)), '<span>idle</span>');
  const started = M.testSession.start(SPEC, { holdToRun: true });
  const start = sock.of('testStart')[0];
  assert.ok(start && typeof start.req === 'number', 'testStart goes out with a req id');
  assert.equal(sock.of('testHeartbeat')[0].held, true);
  sock.deliver({ t: 'result', re: start.req, ok: true });
  await started;
  assert.equal(M.useRobot.getState().driveTuningActive, true);
  assert.equal(render(M.createElement(Busy)), '<span>busy</span>', 'the updater waits while a drive test runs');
  sock.deliver({ t: 'testProgress', test: 'RAMP_FORWARD', target: DRIVE, state: 'running', elapsedS: 0.5 });
  assert.equal(M.useTestSession.getState().phase, 'running');
  sock.deliver({ t: 'testSamples', seq: 0, rows: [[0, 0.1]], columns: ['t', 'power'] });
  assert.deepEqual(sock.of('testAck'), [{ t: 'testAck', seq: 0 }]);
  sock.deliver({ t: 'testResult', test: 'RAMP_FORWARD', target: DRIVE, ok: true, message: 'Done.' });
  assert.equal(M.useTestSession.getState().phase, 'done');
  assert.equal(M.useRobot.getState().driveTuningActive, false);
  assert.equal(render(M.createElement(Busy)), '<span>idle</span>');
  M.testSession.reset();
});

test('competition mode turning on ends the test, clears driveTuningActive, and blocks every command', async () => {
  const sock = connect();
  const started = M.testSession.start(SPEC);
  sock.deliver({ t: 'result', re: sock.of('testStart')[0].req, ok: true });
  await started;
  assert.equal(M.useRobot.getState().driveTuningActive, true);
  M.useRobot.getState().setCompetitionLocal(true);
  const st = M.useTestSession.getState();
  assert.equal(st.phase, 'stopped');
  assert.match(st.stopReason, /Competition mode/);
  assert.equal(M.useRobot.getState().driveTuningActive, false);
  const n = sock.sent.length;
  M.testSession.stop();
  await assert.rejects(M.testSession.apply({ id: 'kV', path: 'a.B.kV', kind: 'staticField', applies: 'immediate' }, 1), /Competition mode/);
  await assert.rejects(M.testSession.start(SPEC), /Competition mode/);
  assert.equal(sock.sent.length, n, 'nothing more is sent');
  M.useRobot.getState().setCompetitionLocal(false);
  M.testSession.reset();
});

test('a dropped connection ends the test locally', async () => {
  const sock = connect();
  const started = M.testSession.start(SPEC);
  sock.deliver({ t: 'result', re: sock.of('testStart')[0].req, ok: true });
  await started;
  sock.drop();
  assert.equal(M.useTestSession.getState().phase, 'stopped');
  assert.match(M.useTestSession.getState().stopReason, /Connection lost/);
  assert.equal(M.useRobot.getState().driveTuningActive, false);
  M.testSession.reset();
});

test('replayed test messages do not reach the session', () => {
  const before = M.useTestSession.getState();
  M.useRobot.getState().startReplay('rec', [
    { lt: 0, m: { ...HELLO } },
    { lt: 1, m: { t: 'testProgress', test: 'RAMP_FORWARD', target: DRIVE, state: 'fault', elapsedS: 1, fault: { kind: 'stall', what: 'fl', value: 0, message: 'Stalled.' } } },
  ]);
  assert.equal(M.useTestSession.getState().fault, before.fault);
  M.useRobot.getState().exitReplay();
});

test('the recorder skips testSamples and keeps testProgress and testResult', async () => {
  const sock = connect();
  await M.startRecording('test-rec');
  sock.deliver({ t: 'testProgress', test: 'VMAX', target: DRIVE, state: 'running', elapsedS: 0 });
  sock.deliver({ t: 'testSamples', seq: 0, rows: [[0, 1]], columns: ['t', 'v'] });
  sock.deliver({ t: 'testResult', test: 'VMAX', target: DRIVE, ok: true });
  await M.stopRecording();
  const rec = M.useRecorder.getState().memory[0];
  const kinds = rec.text
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l).m.t);
  assert.ok(kinds.includes('testProgress'));
  assert.ok(kinds.includes('testResult'));
  assert.ok(!kinds.includes('testSamples'));
});

// ------------------------------------------------------------------------------------------------ TestControls

test('TestControls: STOP always present; hold-to-run label and hint; Esc named; never a Space shortcut', () => {
  connect();
  // The hold path is kind 'hold' (or "Require holding the button"); SOLO-TESTING-SPEC §3, §9.1.
  const html = render(M.createElement(M.TestControls, { spec: SPEC, holdToRun: true, kind: 'hold' }));
  assert.match(html, /class="btn stop tc-stop"[^>]*aria-keyshortcuts="Escape"/);
  assert.match(html, />STOP</);
  assert.match(html, /Hold to run/);
  assert.doesNotMatch(html, /aria-pressed/, 'the hold control changes its label instead of acting as a toggle');
  assert.match(html, /letting go stops the test/);
  assert.match(html, /role="status"/);
  assert.match(html, /No test running/);
  assert.doesNotMatch(html, /Ready/, 'idle is not a promise that a test can start');
  assert.match(html, /class="tc-status tc-st-idle"/, 'status modifiers never reuse the tc-stop or tc-fault classes');
  assert.doesNotMatch(html, /aria-keyshortcuts="[^"]*Space/);
  const stopTag = html.match(/<button[^>]*tc-stop[^>]*>/)[0];
  assert.doesNotMatch(stopTag, /disabled/, 'STOP is never disabled');
});

test('TestControls click mode (SOLO-TESTING-SPEC §2): opted into with a kind; holdToRun alone keeps the hold path', () => {
  connect();
  // a caller written before click mode (holdToRun, no kind) keeps today's hold-to-run control and label until its page adopts a kind
  const legacy = render(M.createElement(M.TestControls, { spec: SPEC, holdToRun: true, startLabel: 'Hold to ramp' }));
  assert.match(legacy.match(/<button[^>]*tc-start[^>]*>.*?<\/button>/)[0], /tc-hold/);
  assert.match(legacy, />Hold to ramp</);
  assert.doesNotMatch(legacy, /Run options/);
  // Stand-back: one click with a countdown
  const html = render(M.createElement(M.TestControls, { spec: SPEC, kind: 'stand', holdToRun: true }));
  const start = html.match(/<button[^>]*tc-start[^>]*>.*?<\/button>/)[0];
  assert.doesNotMatch(start, /tc-hold/, 'no hold-to-run control in click mode');
  assert.match(start, />Start</);
  assert.doesNotMatch(html, /Hold to run|letting go/);
  // no page holds the gamepad remote here, so the hint does not name gamepad X
  assert.match(html, /Starts after a short countdown\. Any key, a click, or STOP stops it\./);
  assert.match(html, /Run options/);
  assert.match(html, /class="btn stop tc-stop"[^>]*aria-keyshortcuts="Escape"/);
  assert.doesNotMatch(html, /aria-keyshortcuts="[^"]*Space/);
  // the generic hold label reads Start in click mode, "Hold to ramp" reads "Ramp", a card's own label is kept, and an
  // acknowledgment names itself
  assert.match(render(M.createElement(M.TestControls, { spec: SPEC, kind: 'stand', startLabel: 'Hold to run' })), /tc-start[^>]*>.*?Start<\/button>/);
  assert.match(render(M.createElement(M.TestControls, { spec: SPEC, kind: 'stand', startLabel: 'Hold to ramp' })), /tc-start[^>]*>.*?Ramp<\/button>/);
  assert.match(render(M.createElement(M.TestControls, { spec: SPEC, kind: 'stand', startLabel: 'Slow ramp' })), />Slow ramp</);
  assert.match(render(M.createElement(M.TestControls, { spec: SPEC, kind: 'stand', ack: 'space' })), />Space is clear: start</);
  // a hand test keeps "STOP or Esc"
  assert.match(render(M.createElement(M.TestControls, { spec: SPEC })), /STOP or Esc stops the test\./);
});

test('TestControls: the running time ticks outside the live status; a stopped line keeps the status layout', async () => {
  const sock = connect();
  const started = M.testSession.start(SPEC);
  sock.deliver({ t: 'result', re: sock.of('testStart')[0].req, ok: true });
  await started;
  sock.deliver({ t: 'testProgress', test: 'RAMP_FORWARD', target: DRIVE, state: 'running', elapsedS: 2.5, message: 'Ramping' });
  const html = render(M.createElement(M.TestControls, { spec: SPEC }));
  const live = html.match(/<p class="tc-status-text" role="status">.*?<\/p>/)[0];
  assert.match(live, /Running/);
  assert.match(live, /Ramping/);
  assert.doesNotMatch(live, /2\.5 s/, 'the elapsed time is not announced on every tick');
  assert.match(html, /<span class="tc-elapsed" role="timer">2\.5 s<\/span>/);
  M.testSession.stop();
  const html2 = render(M.createElement(M.TestControls, { spec: SPEC }));
  assert.match(html2, /class="tc-status tc-st-stop"/);
  assert.doesNotMatch(html2, /class="tc-status[^"]*\btc-(stop|fault)\b/, 'not styled as the STOP button or the fault card');
  sock.deliver({ t: 'testResult', test: 'RAMP_FORWARD', target: DRIVE, ok: false, message: 'Stopped.' });
  M.testSession.reset();
});

test('TestControls: without a spec only STOP, the status line, and the hint', () => {
  const html = render(M.createElement(M.TestControls, {}));
  assert.match(html, /STOP/);
  assert.doesNotMatch(html, /tc-start/);
});

test('TestControls: a blocked reason disables Start and is shown with an icon', () => {
  const html = render(M.createElement(M.TestControls, { spec: SPEC, blockedReason: 'Battery below 12.0 V.' }));
  assert.match(html, /<button[^>]*tc-start[^>]*disabled=""/);
  assert.match(html, /tc-blocked/);
  assert.match(html, /Battery below 12.0 V\./);
  M.useRobot.getState().setCompetitionLocal(true);
  const html2 = render(M.createElement(M.TestControls, { spec: SPEC }));
  assert.match(html2, /Competition mode is on/);
  M.useRobot.getState().setCompetitionLocal(false);
});

test('TestControls: a latched fault shows its title, message, and Clear', () => {
  const sock = connect();
  sock.deliver({
    t: 'testProgress',
    test: 'OTHER',
    target: DRIVE,
    state: 'fault',
    elapsedS: 0,
    fault: { kind: 'brownout', what: 'Control Hub', value: 6.9, message: 'The battery dropped to 6.9 V.' },
  });
  const html = render(M.createElement(M.TestControls, { spec: SPEC }));
  assert.match(html, /role="alert"/);
  assert.match(html, /brownout/i);
  assert.match(html, /The battery dropped to 6\.9 V\./);
  assert.match(html, />Clear</);
  assert.match(html, /Clear the fault first\./);
});

test('TestControls: showFault={false} hides the fault card so a second instance does not show or announce it twice', () => {
  const sock = connect();
  sock.deliver({
    t: 'testProgress',
    test: 'OTHER',
    target: DRIVE,
    state: 'fault',
    elapsedS: 0,
    fault: { kind: 'brownout', what: 'Control Hub', value: 6.9, message: 'The battery dropped to 6.9 V.' },
  });
  const both = render(
    M.createElement('div', null, M.createElement(M.TestControls, { spec: SPEC }), M.createElement(M.TestControls, { spec: SPEC, showFault: false })),
  );
  assert.equal((both.match(/role="alert"/g) ?? []).length, 1, 'one fault card, one announcement');
  assert.equal((both.match(/class="tc-fault"/g) ?? []).length, 1);
  assert.equal((both.match(/The battery dropped to 6\.9 V\./g) ?? []).length, 1);
  const hidden = render(M.createElement(M.TestControls, { spec: SPEC, showFault: false }));
  assert.doesNotMatch(hidden, /role="alert"|tc-fault"/);
  assert.match(hidden, /\btc-stop\b/, 'STOP stays');
  assert.match(hidden, /Clear the fault first\./, 'Start stays blocked with the reason');
  assert.match(render(M.createElement(M.TestControls, { spec: SPEC, showFault: true })), /role="alert"/, 'true is the default');
});

// ------------------------------------------------------------------------------------------------ ScatterFit

/** y = 0.05 + 0.012 x with small deterministic noise, and one far outlier at index 7. */
function ramp(n = 40) {
  const x = [];
  const y = [];
  for (let i = 0; i < n; i++) {
    x.push(i * 1.5);
    y.push(0.05 + 0.012 * i * 1.5 + ((i * 7) % 5 - 2) * 0.0004);
  }
  y[7] += 0.2;
  return { x, y };
}

test('ScatterFit: the 3-sigma point starts excluded and the fit recovers the line', () => {
  const { x, y } = ramp();
  const pre = M.premarkedExclusion(x, y, 'line');
  assert.equal(pre.filter(Boolean).length, 1);
  assert.equal(pre[7], true);
  const all = M.fitScatter(x, y, undefined, 'line');
  const fit = M.fitScatter(x, y, pre, 'line');
  assert.ok(Math.abs(fit.slope - 0.012) < 2e-4, `slope ${fit.slope}`);
  assert.ok(Math.abs(fit.intercept - 0.05) < 2e-3);
  assert.ok(fit.r2 > all.r2);
  assert.match(M.fitSummary(fit, x.length, { slope: 'kV', intercept: 'kS' }), /^kV 0\.012\d*, kS 0\.0\d+, R² (0\.99\d|1\.000): 39 of 40 points\.$/);
  const origin = M.fitScatter(x, y, pre, 'origin');
  assert.doesNotMatch(M.fitSummary(origin, x.length), /intercept/);
});

test('ScatterFit: E and I are the only keys it takes (Esc stays the page STOP)', () => {
  assert.equal(M.scatterKeyAction('e'), 'exclude');
  assert.equal(M.scatterKeyAction('E'), 'exclude');
  assert.equal(M.scatterKeyAction('i'), 'include');
  assert.equal(M.scatterKeyAction('I'), 'include');
  assert.equal(M.scatterKeyAction(' '), null);
  assert.equal(M.scatterKeyAction('Escape'), null);
});

test('ScatterFit: columns are sorted by x, split used/excluded, ring flags, and the residual view centers on zero', () => {
  const x = [3, 1, 2, NaN];
  const y = [3, 1, 2.5, 4];
  const ex = [false, false, true, false];
  const flags = [false, false, true, false];
  const fit = M.fitScatter(x, y, ex, 'origin');
  const c = M.scatterColumns(x, y, ex, flags, fit, 'data');
  assert.deepEqual(c.xs, [1, 2, 3], 'non-finite x dropped, sorted');
  assert.deepEqual(c.index, [1, 2, 0]);
  assert.deepEqual(c.used, [1, null, 3]);
  assert.deepEqual(c.excluded, [null, 2.5, null]);
  assert.deepEqual(c.flagged, [null, 2.5, null]);
  assert.ok(Math.abs(c.line[2] - 3) < 1e-9);
  const r = M.scatterColumns(x, y, ex, flags, fit, 'residuals');
  assert.deepEqual(r.line, [0, 0, 0]);
  assert.ok(Math.abs(r.used[0]) < 1e-9 && Math.abs(r.excluded[1] - 0.5) < 1e-9);
});

test('ScatterFit axes: the y axis fits its widest label with room before the title, and x ticks never crowd', () => {
  // y: label, tick, gap, and clear space before the title (the audit asks one em on a shared line)
  assert.equal(M.valueAxisSize(46.2, 6, 4), Math.ceil(46.2 + 6 + 4 + M.AXIS_TITLE_CLEAR));
  assert.ok(M.AXIS_TITLE_CLEAR > 11, 'more than one em between the widest label and the title');
  assert.equal(M.valueAxisSize(-5, 6, 4), 6 + 4 + M.AXIS_TITLE_CLEAR, 'no label: just the tick and the gaps');
  // the tick steps uPlot picks: 1, 2, 2.5, or 5 times a power of ten
  assert.equal(M.tickIncrement(12000, 600, 50), 1000);
  assert.equal(M.tickIncrement(3, 300, 50), 0.5);
  assert.equal(M.tickIncrement(0.9, 300, 50), 0.2);
  assert.equal(M.tickIncrement(0, 300, 50), 1, 'a flat range falls back to 1');
  assert.equal(M.stepDecimals(0.25), 2);
  assert.equal(M.stepDecimals(500), 0);
  assert.equal(M.stepDecimals(0.0001), 3, 'at most uPlot’s three decimals');
  // the widest end labels, rounded out to the step, in the locale's grouping
  assert.deepEqual(M.endTickLabels(-9876, 21900, 1000, 'en-US'), ['-10,000', '22,000']);
  assert.deepEqual(M.endTickLabels(0.1, 2.3, 0.25, 'en-US'), ['0.00', '2.50']);
  assert.deepEqual(M.endTickLabels(NaN, 1, 1), []);
  // x spacing: the widest label plus two em, never under uPlot's 50 px
  assert.equal(M.xTickSpace(46, 11), 68);
  assert.equal(M.xTickSpace(10, 11), 50);
  const space = M.xTickSpace(46, 11);
  assert.ok(space - 46 >= 11, 'neighbors at least one em apart');
});

test('ScatterFit sizes its axes from the measured labels, not fixed widths', () => {
  const src = fs.readFileSync(path.join(APP, 'src/tuning/ScatterFit.tsx'), 'utf8');
  assert.match(src, /size: ySize/);
  assert.match(src, /space: xSpace/);
  assert.doesNotMatch(src, /size: scale === 'x' \? 40 : 56/, 'no fixed y width');
});

test('ScatterFit renders the plot group, keys, buttons, summary, and the pre-mark note', () => {
  const { x, y } = ramp();
  const html = render(M.createElement(M.ScatterFit, { x, y, xLabel: 'Velocity (in/s)', yLabel: 'Power', slopeLabel: 'kV', interceptLabel: 'kS' }));
  assert.match(html, /role="group"[^>]*aria-label="Power against Velocity \(in\/s\)\. Drag a box/);
  assert.match(html, /tabindex="0"/);
  assert.match(html, /aria-keyshortcuts="E I"/);
  assert.match(html, /Exclude selected \(E\)/);
  assert.match(html, /Include selected \(I\)/);
  assert.match(html, /Include all/);
  assert.match(html, /Show residuals/);
  assert.doesNotMatch(html, /aria-pressed/, 'the view button changes its label instead of acting as a toggle');
  assert.match(html, /<button[^>]*disabled=""[^>]*>Exclude the 3-sigma points</, 'a keyboard path back to the pre-marks, off while already there');
  assert.match(html, /or use Include all\./);
  assert.match(html, /kV 0\.012/);
  assert.match(html, /1 point was beyond 3 sigma/);
  assert.doesNotMatch(html, /style="/, 'no inline styles');
});
