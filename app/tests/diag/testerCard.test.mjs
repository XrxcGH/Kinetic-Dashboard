// The Device tester card (DIAGNOSTICS plan T13, spec §4.5): the current limit (default from Settings, the low-limit hint,
// Off only after a confirmation that names the risk), the fault banner bound to Tester/Fault with Clear (hwSet
// clearFault), the Run buttons blocked with the reason while a fault shows, each motor's last-run statistics, nothing
// sent in competition mode, and the Settings "Device tester current limit (A)" row.  The page is bundled with
// esbuild into a fresh OS temp folder and rendered with react-dom/server; a fake WebSocket stands in for the robot.
// Nothing is written inside the repository.  Fixtures are generic device names; no team's names.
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
const SRC = path.join(APP, 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-tester-card-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  const uplotStub = path.join(tmp, 'uplot-stub.js');
  fs.writeFileSync(uplotStub, ['export default function uPlot() {}', 'uPlot.paths = {};', ''].join('\n'));
  await build({
    stdin: {
      contents: [
        `export { DeviceTester } from ${src('src/pages/hardware/DeviceTester.tsx')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { DIAG_SETTING_DEFAULTS } from ${src('src/robot/powerLimits.ts')};`,
        `export { useRunSession } from ${src('src/tuning/runSettings.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'testerCard.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.json': 'json' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src'), uplot: uplotStub },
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

const TESTER = 'Kinetic Device Tester';
const DEVICES = [
  { name: 'lift', type: 'DcMotor', className: 'com.qualcomm.hardware.lynx.LynxDcMotorController' },
  { name: 'spinner', type: 'CRServo', className: 'com.qualcomm.robotcore.hardware.CRServoImpl' },
  { name: 'claw', type: 'Servo', className: 'com.qualcomm.robotcore.hardware.ServoImpl' },
];
const TRIP = 'Stopped lift: above 8.0 A for 0.3 s (peak 11.2 A). Check for binding or a stall, then press Clear.';

/** Connects the store to a fresh fake socket with the tester in `state` and the given topic values. */
async function connect({ state = 'RUNNING', values = {}, diag = true } = {}) {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({ t: 'hello', protocol: 1, ts: 1000, features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, ...(diag ? { diag: true } : {}) } });
  sock.deliver({ t: 'opmodes', list: [{ name: TESTER, group: 'Kinetic', flavor: 'TELEOP' }] });
  sock.deliver({ t: 'opmodeState', name: state ? TESTER : null, state: state || 'STOPPED', ts: 1000 });
  sock.deliver({ t: 'devices', devices: DEVICES, configName: 'Test robot' });
  if (Object.keys(values).length) sock.deliver({ t: 'values', ts: 1100, v: values });
  await new Promise((r) => setTimeout(r, 20)); // values flush on the next frame
  return sock;
}

function render() {
  return withServerState([M.useRobot, M.useRunSession], () => M.renderToStaticMarkup(M.createElement(M.DeviceTester, { devices: DEVICES })));
}

/** The <button> tags whose markup contains `text`. */
const buttonsWith = (html, text) => [...html.matchAll(/<button[^>]*>(?:(?!<\/button>).)*<\/button>/gs)].map((m) => m[0]).filter((b) => b.includes(text));

test('a latched fault shows its message and Clear; every Run button is blocked with the reason', async () => {
  await connect({ values: { 'Tester/Fault': TRIP, 'Tester/lift/peakA': 11.24, 'Tester/lift/meanA': 7.38 } });
  const html = render();
  assert.match(html, /class="sp-banner err sp-tester-fault" role="alert"/);
  assert.ok(html.includes(TRIP), 'the trip message is shown as the robot sent it');
  const clear = buttonsWith(html, 'Clear</button>');
  assert.equal(clear.length, 1);
  assert.doesNotMatch(clear[0], /disabled/);
  const id = /<span class="sp-tester-fault-text" id="([^"]+)"/.exec(html)?.[1];
  assert.ok(id, 'the message has an id');
  const blocked = buttonsWith(html, 'Clear the fault to run again');
  assert.equal(blocked.length, 2, 'the motor and the continuous servo; the servo card has no Run button');
  for (const b of blocked) {
    assert.match(b, /disabled=""/);
    assert.ok(b.includes(`aria-describedby="${id}"`), 'the blocked button points at the reason');
  }
  assert.equal(buttonsWith(html, 'Run 3 s').length, 0);
  assert.match(html, /Last run: peak 11\.2 A, average 7\.4 A/);
});

test('no fault: no banner, the Run buttons run once Practice stop passed, and the limit starts at the Settings value', async () => {
  await connect({ values: { 'Tester/Fault': '' } });
  M.useRunSession.setState({ practicedThisSession: false });
  const first = buttonsWith(render(), 'Run 3 s');
  assert.equal(first.length, 2, 'lift and spinner');
  for (const b of first) assert.match(b, /disabled=""[^>]*title="Practice stopping once on the laptop first\."/, 'the first run waits for Practice stop');
  M.useRunSession.setState({ practicedThisSession: true });
  const html = render();
  assert.doesNotMatch(html, /sp-tester-fault/);
  const run = buttonsWith(html, 'Run 3 s');
  assert.equal(run.length, 2, 'lift and spinner');
  for (const b of run) assert.doesNotMatch(b, /disabled/);
  const def = M.DIAG_SETTING_DEFAULTS.testerLimitAmps;
  assert.match(html, new RegExp(`<input[^>]*class="input mono sp-limit-input"[^>]*value="${def}"`));
  assert.match(html, /<label class="sp-limit-label" for="([^"]+)">Current limit<\/label>/);
  assert.match(html, /role="switch" checked=""/, 'Current checks start on');
  assert.doesNotMatch(html, /free-spinning motor/, 'no low-limit hint at the default');
});

test('a fault left from a stopped tester is not shown', async () => {
  await connect({ state: null, values: { 'Tester/Fault': TRIP } });
  const html = render();
  assert.doesNotMatch(html, /sp-tester-fault/);
  assert.match(html, /Start Device Tester/);
});

test('Current checks can be turned off only while the tester runs; the limit field stays editable', async () => {
  await connect({ state: null });
  const stopped = render();
  assert.match(stopped, /<input type="checkbox" role="switch"(?=[^>]*disabled="")(?=[^>]*checked="")/);
  assert.match(stopped, /<input[^>]*class="input mono sp-limit-input"(?![^>]*disabled)/);
  await connect({ values: { 'Tester/Fault': '' } });
  assert.doesNotMatch(render(), /role="switch"[^>]*disabled/);
});

test('Esc in the limit field restores it and still reaches the card-wide STOP ALL', () => {
  const src = read('pages/hardware/TesterGuard.tsx');
  const field = src.slice(src.indexOf('className="input mono sp-limit-input"'), src.indexOf('className="sp-limit-unit"'));
  assert.match(field, /else if \(e\.key === 'Escape'\) setText\(String\(amps\)\);/);
  assert.doesNotMatch(field, /stopPropagation|stopImmediatePropagation/);
});

test('a robot library without the guard gets a note, and the card still works', async () => {
  await connect({ diag: false, values: { 'Tester/Fault': '' } });
  const html = render();
  assert.match(html, /has no current limit or fault guard/);
  assert.equal(buttonsWith(html, 'Run 3 s').length, 2);
});

test('competition mode: the tester cannot start and nothing is sent', async () => {
  const sock = await connect({ state: null });
  M.useRobot.getState().setCompetitionLocal(true);
  const html = render();
  const start = buttonsWith(html, 'Start Device Tester');
  assert.equal(start.length, 1);
  assert.match(start[0], /disabled=""/);
  assert.equal(sock.sent.filter((m) => m.t === 'hwSet').length, 0);
  M.useRobot.getState().setCompetitionLocal(false);
});

// ------------------------------------------------------------------------------------------------ source wiring

test('the limit is sent as hwSet currentLimit (0 when Off) and Clear as hwSet clearFault, through a checked request', () => {
  const commands = read('pages/hardware/testerCommands.ts');
  assert.match(commands, /type TesterProp = 'power' \| 'position' \| 'velocity' \| 'stop' \| 'currentLimit' \| 'clearFault';/);
  assert.match(commands, /request\(\{ t: 'hwSet', name: '\*', prop, value \}, 2000\)/);
  const src = read('pages/hardware/TesterGuard.tsx');
  assert.match(src, /requestSet\('Current limit', 'currentLimit', value, left > 0\)/, 'quiet while a retry is left');
  assert.match(src, /attempt\(2\);/, 'a refusal right at INIT is tried again before it shows as an error');
  assert.match(src, /const value = off \? 0 : amps;/);
  assert.match(src, /if \(!active \|\| !canSend \|\| !supported\)/, 'sent only while the tester runs, live, outside competition mode, to a robot with the guard');
  assert.match(src, /requestSet\('Clear', 'clearFault'\)/);
  assert.match(read('pages/hardware/DeviceTester.tsx'), /const canSend = connected && live && !competitionOff;/);
});

test('Off needs a confirmation that names the risk; the limit range and the low-limit hint come from the spec', () => {
  const src = read('pages/hardware/TesterGuard.tsx');
  const confirm = src.indexOf('await askConfirm({');
  assert.ok(confirm > 0 && confirm < src.indexOf('if (ok) setOff(true);'));
  assert.match(src, /title: 'Turn off the current limit\?'/);
  assert.match(src, /stalled or jammed motor/);
  assert.match(src, /danger: true/);
  assert.match(src, /TESTER_LIMIT_AMPS_RANGE/);
  assert.match(src, /amps < 2 &&/);
  assert.match(src, /Only for checking the guard on a free-spinning motor\./);
  assert.match(src, /if \(!active\) setOff\(false\);/, 'Off lasts one tester session');
});

test('Settings > Network > Robot health has the Device tester current limit with the tester range', () => {
  const src = read('pages/settings/NetworkTab.tsx');
  assert.match(src, /label="Device Tester current limit \(A\)"/);
  assert.match(src, /range=\{TESTER_LIMIT_AMPS_RANGE\} onCommit=\{\(v\) => void setDiagSetting\('testerLimitAmps', v\)\}/);
  assert.match(src, /void setDiagSetting\('testerLimitAmps', DIAG_SETTING_DEFAULTS\.testerLimitAmps\);/);
  assert.match(src, /diag\.testerLimitAmps === DIAG_SETTING_DEFAULTS\.testerLimitAmps/);
});

test('the tester text is generic: no team numbers or names', () => {
  for (const rel of ['pages/hardware/DeviceTester.tsx', 'pages/hardware/TesterGuard.tsx', 'pages/settings/NetworkTab.tsx']) assert.ok(!/\b38063\b/.test(read(rel)), rel);
});
