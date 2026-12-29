// Warnings and faults in the shell (DIAGNOSTICS plan T7a): the health watcher (robot/diagWatch.ts) turns each new SDK
// hub warning (Robot/HubWarnings) into exactly one warn toast through the toast lane and one Kinetic log line per
// connection, and latches a testFault for a non-empty Tester/Fault; the status bar's fault chip opens the Hubs card and
// is the last part of the bar to shorten.  The store, the watcher, and the fault list are bundled with esbuild into a
// fresh OS temp folder (the toast store is replaced by a recorder) and run against a fake WebSocket; nothing is written
// inside the repository.  Generic fixtures, no team's names.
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
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

function installStandIns() {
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
  // the store's ping and the watcher's look run on intervals: none of them is needed here
  globalThis.setInterval = () => 0;
  globalThis.clearInterval = () => {};
  const realTimeout = setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => {
    const t = realTimeout(fn, ms, ...a);
    t.unref?.();
    return t;
  };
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
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-shellfaults-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `import ${src('src/robot/diagWatch.ts')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { useDiagFaults } from ${src('src/robot/diagFaults.ts')};`,
        `export { warningToast, warningLogText, testerFault } from ${src('src/robot/diagWatch.ts')};`,
        `export { toasts } from 'toast';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'shellfaults.entry.ts',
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
    plugins: [
      {
        // The toast store is React UI: a recorder stands in for it (one module, so the test reads the same list).
        name: 'toast-recorder',
        setup(b) {
          b.onResolve({ filter: /(^toast$)|(components[\\/]toast(\.tsx)?$)/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              'export const toasts = []; export function notify(text, kind, opts) { toasts.push({ text, kind, title: opts && opts.title }); return toasts.length; } export function notifyError() {}',
            loader: 'js',
          }));
        },
      },
    ],
  });
  installStandIns();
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

const HELLO = {
  t: 'hello',
  protocol: 1,
  server: 'kinetic-robot/test',
  ts: 500_000,
  robot: { name: 'Test robot', sim: true },
  build: null,
  cameras: [],
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, diag: true },
};

const tick = () => new Promise((r) => setTimeout(r, 5));

async function connect(host = '127.0.0.1') {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect(host, 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({ ...HELLO, protocol: M.useRobot.getState().hello?.protocol ?? HELLO.protocol });
  await tick();
  return sock;
}

async function send(sock, v) {
  sock.deliver({ t: 'values', ts: 500_100, v });
  await tick();
}

const BATTERY = 'Expansion Hub 2 saw low battery voltage';
const ODD = 'Something the table does not know';

const warnToasts = () => M.toasts.filter((t) => t.kind === 'warn' && [BATTERY, 'Hub warning'].includes(t.title));
const warnLogs = () => M.useRobot.getState().logs.filter((l) => l.src === 'kinetic' && l.msg.startsWith('Hub warning: '));

test('toast and log words: the fix first, then the SDK text; the SDK text alone when no keyword matches', () => {
  assert.deepEqual(M.warningToast(BATTERY), {
    title: BATTERY,
    text: 'Charge or swap the battery, then check the XT30 plugs on every hub.',
  });
  assert.deepEqual(M.warningToast(ODD), { title: 'Hub warning', text: `SDK: ${ODD}` });
  assert.equal(
    M.warningLogText(`${BATTERY}.`),
    `Hub warning: ${BATTERY}. Kinetic suggests: Charge or swap the battery, then check the XT30 plugs on every hub.`,
  );
  assert.equal(M.warningLogText(ODD), `Hub warning: ${ODD}`);
  assert.deepEqual(M.testerFault('Stopped intake: above 4.0 A. Check for binding or a stall, then press Clear.'), {
    kind: 'testFault',
    what: '',
    value: 0,
    message: 'Stopped intake: above 4.0 A. Check for binding or a stall, then press Clear.',
  });
});

test('each hub warning toasts once per connection, with one Kinetic log line; it toasts again after it clears and returns', async () => {
  const sock = await connect();
  const t0 = warnToasts().length;
  const l0 = warnLogs().length;

  await send(sock, { 'Robot/HubWarnings': [BATTERY] });
  assert.equal(warnToasts().length - t0, 1, 'one toast for the new warning');
  assert.equal(warnToasts().at(-1).kind, 'warn');
  assert.equal(warnToasts().at(-1).title, BATTERY, 'the SDK names the hub, so its words come first');
  assert.equal(warnLogs().length - l0, 1, 'one Kinetic log line');
  assert.equal(warnLogs().at(-1).level, 'warn');

  // the robot publishes the same list every second: nothing more
  for (let i = 0; i < 3; i++) await send(sock, { 'Robot/HubWarnings': [BATTERY], 'Robot/Battery': 12.1 + i / 10 });
  assert.equal(warnToasts().length - t0, 1, 'the same warning again is not a new toast');
  assert.equal(warnLogs().length - l0, 1);

  // a second warning joins: one more toast, for it only (duplicates and blanks in the list are ignored)
  await send(sock, { 'Robot/HubWarnings': [BATTERY, ODD, ODD, '  '] });
  assert.equal(warnToasts().length - t0, 2);
  assert.equal(warnToasts().at(-1).text, `SDK: ${ODD}`);

  // a value without the topic changes nothing
  await send(sock, { 'Robot/Battery': 12.4 });
  assert.equal(warnToasts().length - t0, 2);

  // both clear, then one comes back: it is new again
  await send(sock, { 'Robot/HubWarnings': [] });
  await send(sock, { 'Robot/HubWarnings': [BATTERY] });
  assert.equal(warnToasts().length - t0, 3);
  assert.equal(warnLogs().length - l0, 3);

  // a new connection to the same robot: the standing warning toasts once more (one per connection)
  sock.drop();
  const sock2 = await connect();
  await send(sock2, { 'Robot/HubWarnings': [BATTERY] });
  await send(sock2, { 'Robot/HubWarnings': [BATTERY] });
  assert.equal(warnToasts().length - t0, 4);
  M.useRobot.getState().disconnect();
});

test('a non-empty Tester/Fault latches one testFault; the same trip again or after a reconnect does not latch twice', async () => {
  M.useDiagFaults.getState().clearAll();
  const sock = await connect();
  const msg = 'Stopped intake: above 4.0 A for 0.5 s (peak 6.2 A). Check for binding or a stall, then press Clear.';
  await send(sock, { 'Tester/Fault': '' });
  assert.equal(M.useDiagFaults.getState().faults.length, 0, 'an empty Tester/Fault is no fault');

  await send(sock, { 'Tester/Fault': msg });
  let faults = M.useDiagFaults.getState().faults;
  assert.equal(faults.length, 1);
  assert.equal(faults[0].kind, 'testFault');
  assert.equal(faults[0].message, msg);

  // the student clears it in the app while the robot still reports the same trip: it does not come back
  M.useDiagFaults.getState().clearAll();
  await send(sock, { 'Tester/Fault': msg, 'Robot/Battery': 12.3 });
  await send(sock, { 'Tester/Fault': ` ${msg} ` });
  assert.equal(M.useDiagFaults.getState().faults.length, 0);
  sock.drop();
  const sock2 = await connect();
  await send(sock2, { 'Tester/Fault': msg });
  assert.equal(M.useDiagFaults.getState().faults.length, 0, 'a reconnect is not a new trip');

  // the trip clears on the robot, then a new one: latched again
  await send(sock2, { 'Tester/Fault': '' });
  await send(sock2, { 'Tester/Fault': msg });
  faults = M.useDiagFaults.getState().faults;
  assert.equal(faults.length, 1);
  M.useRobot.getState().disconnect();
});

test('a replay never toasts a hub warning or latches a trip (a recording is not this robot)', async () => {
  M.useDiagFaults.getState().clearAll();
  const t0 = warnToasts().length;
  M.useRobot.getState().startReplay('r', [
    { lt: 0, m: { ...HELLO } },
    { lt: 10, m: { t: 'values', ts: 1, v: { 'Robot/HubWarnings': ['Replayed hub warning'], 'Tester/Fault': 'Replayed trip, then press Clear.' } } },
  ]);
  M.useRobot.getState().replaySeek(20);
  await tick();
  assert.deepEqual(M.useRobot.getState().values['Robot/HubWarnings'], ['Replayed hub warning'], 'the replay reached the store');
  assert.equal(warnToasts().length, t0);
  assert.equal(M.useDiagFaults.getState().faults.length, 0);
  M.useRobot.getState().exitReplay();
});

// ------------------------------------------------------------------------------------------------ the status bar chip

test('the fault chip: a button that opens the Hubs card, shortened last, full text in title and label', () => {
  const src = read('src/shell/StatusBar.tsx');
  assert.match(src, /const LV_SHORT_FAULT = 4;/);
  assert.match(src, /useFitLevel\(barRef, LV_SHORT_FAULT, fitKey\)/);
  assert.match(src, /const fitKey = \[[^\]]*fault\?\.text[^\]]*\]/, 'the fit starts over when the chip text changes');
  assert.match(src, /<button type="button" className="statusbar-item statusbar-fault" onClick=\{\(\) => navigate\('hardware', \{ focus: 'hubs' \}\)\} title=\{fault\.tip\} aria-label=\{fault\.label\}>/);
  assert.match(src, /level >= LV_SHORT_FAULT \? 'Fault' : fault\.text/);
  assert.match(src, /<Icon name="alert" size=\{13\} \/>/, 'icon plus text');
  assert.match(src, /label: `Fault: \$\{text\}/, 'the accessible name starts with the visible words (WCAG 2.5.3)');
  assert.ok(!/\.(send|request)\(/.test(src), 'no robot request from the status bar (R704)');
  assert.match(src, /import '\.\/shell\.css';/);
  const css = read('src/shell/shell.css');
  assert.match(css, /\.statusbar-fault \{[^}]*color: var\(--stop\);/);
  assert.match(css, /\.statusbar-fault:focus-visible \{[^}]*box-shadow: var\(--focus-ring\);/);
  // the Hubs card reads the focus param the chip sets
  assert.match(read('src/pages/hardware/HealthSection.tsx'), /params\.focus !== 'hubs'/);
});

test('the watcher sends nothing to the robot and uses the toast lane', () => {
  const src = read('src/robot/diagWatch.ts');
  assert.ok(!/\.(send|request)\(/.test(src));
  assert.match(src, /notify\(t\.text, 'warn', \{ title: t\.title/);
  assert.match(src, /if \(s\.status !== 'connected' \|\| s\.source !== 'live'\) return;/);
});
