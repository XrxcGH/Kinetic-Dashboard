// Hardware page checks (MECHANISM-TOOLS-SPEC §4.8 (d) to (g), item 7a A5): the motor card's sign check (button, then the
// result as a mark and a word with what to do), the 10 s strip chart on each card (position and velocity, current only
// while the monitor sends it), the paired-motor nudge (two motors, the divergence result), and the servo range finder on
// the servo card ("commanded", fine jog, Mark min and max with the clamp, named positions, Go limp, the PWM range behind
// a warning, feedback when an analog input is configured).  The same gates as the rest of the tester: nothing runs before
// the tester does, a latched fault blocks the checks with the reason, and competition mode sends nothing.  The
// page is bundled with esbuild into a fresh OS temp folder and rendered with react-dom/server, with a fake WebSocket for
// the robot.  Generic device names only.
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
const SRC = path.join(APP, 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-hw-checks-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  const uplotStub = path.join(tmp, 'uplot-stub.js');
  fs.writeFileSync(uplotStub, ['export default function uPlot() {}', 'uPlot.paths = {};', ''].join('\n'));
  await build({
    stdin: {
      contents: [
        `export { DeviceTester } from ${src('src/pages/hardware/DeviceTester.tsx')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { useHwMonitor } from ${src('src/robot/hw.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'hwChecks.entry.ts',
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
const MOTOR = (name) => ({ name, type: 'DcMotor', className: 'com.qualcomm.hardware.lynx.LynxDcMotorController' });
const DEVICES = [
  MOTOR('liftA'),
  MOTOR('liftB'),
  { name: 'spinner', type: 'CRServo', className: 'com.qualcomm.robotcore.hardware.CRServoImpl' },
  { name: 'claw', type: 'Servo', className: 'com.qualcomm.robotcore.hardware.ServoImplEx' },
];
const TRIP = 'Stopped liftA: above 8.0 A for 0.3 s (peak 11.2 A). Check for binding or a stall, then press Clear.';

async function connect({ state = 'RUNNING', values = {}, devices = DEVICES } = {}) {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({ t: 'hello', protocol: 1, ts: 1000, features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, diag: true } });
  sock.deliver({ t: 'opmodes', list: [{ name: TESTER, group: 'Kinetic', flavor: 'TELEOP' }] });
  sock.deliver({ t: 'opmodeState', name: state ? TESTER : null, state: state || 'STOPPED', ts: 1000 });
  sock.deliver({ t: 'devices', devices, configName: 'Test robot' });
  // each test starts from its own readings (the store keeps values across connections)
  M.useRobot.setState({ values: {} });
  if (Object.keys(values).length) sock.deliver({ t: 'values', ts: 1100, v: values });
  await new Promise((r) => setTimeout(r, 20));
  return sock;
}

function render(devices = DEVICES) {
  return withServerState([M.useRobot, M.useHwMonitor], () => M.renderToStaticMarkup(M.createElement(M.DeviceTester, { devices })));
}

const buttonsWith = (html, text) => [...html.matchAll(/<button[^>]*>(?:(?!<\/button>).)*<\/button>/gs)].map((m) => m[0]).filter((b) => b.includes(text));
/** The markup of the device card whose name is `name` (up to the next card). */
function card(html, name) {
  const at = html.indexOf(`title="${name}">${name}</span>`);
  assert.ok(at > 0, `a card for ${name}`);
  const start = html.lastIndexOf('<div class="sp-dev', at);
  const ends = [html.indexOf('<div class="sp-dev ', at), html.indexOf('<div class="sp-dev"', at), html.indexOf('data-pair-nudge', at)].filter((i) => i > 0);
  return html.slice(start, ends.length ? Math.min(...ends) : undefined);
}

// ------------------------------------------------------------------------------------------------ sign check

test('sign check: on each motor card, not on a continuous servo; not run yet says so', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': '' } });
  const html = render();
  const checks = buttonsWith(html, 'Sign check</button>');
  assert.equal(checks.length, 2, 'liftA and liftB');
  for (const b of checks) {
    assert.doesNotMatch(b, /disabled/);
    assert.match(b, /aria-label="Sign check lift[AB]: power \+0\.20 for 0\.3 s"/);
  }
  assert.equal(buttonsWith(card(html, 'spinner'), 'Sign check').length, 0, 'a continuous servo has no encoder');
  assert.match(card(html, 'liftA'), /<p class="sp-check-result" aria-live="polite"><span class="sp-check-text">Not checked yet\.<\/span><\/p>/);
  // the tester's own buttons are unchanged
  assert.equal(buttonsWith(html, 'Run 3 s').length, 3);
  assert.equal(buttonsWith(html, 'Identify</button>').length, 4);
});

test('sign check results: a mark and a word (never color alone) and what to do', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': '', 'Tester/liftA/SignCheck': 'reversed', 'Tester/liftB/SignCheck': 'ok' } });
  const html = render();
  assert.match(card(html, 'liftA'), /<span class="badge warn"><span aria-hidden="true">⇄<\/span> Reversed<\/span><span class="sp-check-text">Positive power made the encoder count down\./);
  assert.match(card(html, 'liftB'), /<span class="badge ok"><span aria-hidden="true">✓<\/span> OK<\/span>/);
  await connect({ values: { 'Tester/Fault': '', 'Tester/liftA/SignCheck': 'no encoder change', 'Tester/liftB/SignCheck': 'current with no motion' } });
  const again = render();
  assert.match(card(again, 'liftA'), /badge err"><span aria-hidden="true">✕<\/span> No encoder change<\/span>.*encoder cable/s);
  assert.match(card(again, 'liftB'), /Current, no motion<\/span><span class="sp-check-text">It pulled current but did not move/);
});

test('a latched fault blocks the sign check with the reason; a stopped tester asks to start it', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': TRIP } });
  let html = render();
  const id = /<span class="sp-tester-fault-text" id="([^"]+)"/.exec(html)?.[1];
  assert.ok(id);
  for (const b of buttonsWith(html, 'Sign check</button>')) {
    assert.match(b, /disabled=""/);
    assert.ok(b.includes(`aria-describedby="${id}"`));
    assert.match(b, /title="The guard stopped the tester: press Clear in the fault message first"/);
  }
  await connect({ state: null });
  html = render();
  for (const b of buttonsWith(html, 'Sign check</button>')) assert.match(b, /title="Start the Device Tester first"/);
});

// ------------------------------------------------------------------------------------------------ strip chart

test('strip chart: position and velocity (dashed, right axis) from the monitor; current only while it is sent', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': '', 'HW/liftA/position': 120, 'HW/liftA/velocity': 40, 'HW/spinner/power': 0.2, 'HW/claw/position': 0.4 } });
  let html = render();
  const lift = card(html, 'liftA');
  assert.match(lift, /<div class="sp-dev-strip" role="group" aria-label="liftA, last 10 seconds">/);
  assert.match(lift, /Position \(ticks\)<\/li>/);
  assert.match(lift, /<span class="sp-dev-swatch dashed"[^>]*><\/span>Velocity \(ticks\/s, own scale\)<\/li>/);
  assert.doesNotMatch(lift, /Current \(A\)/, 'no current strip without HW/liftA/current');
  assert.match(card(html, 'spinner'), /Power<\/li>/);
  assert.match(card(html, 'claw'), /Commanded position<\/li>/);
  assert.doesNotMatch(card(html, 'liftB'), /sp-dev-strip/, 'nothing to chart: no chart');
  await connect({ values: { 'Tester/Fault': '', 'HW/liftA/position': 120, 'HW/liftA/velocity': 40, 'HW/liftA/current': 1.2 } });
  html = render();
  assert.match(card(html, 'liftA'), /Current \(A\)<\/li>/);
  // with the monitor off, one note says how to get the charts
  assert.match(html, /Turn on device readings to see the last 10 s of each device in a chart on its card\.<\/span><button[^>]*>Turn on</);
});

test('the strip chart is the shared TimeChart: 10 s window, velocity on its own scale, current on its own strip, every line held', () => {
  const src = read('pages/hardware/DeviceReadings.tsx');
  assert.match(src, /const STRIP_SECONDS = 10;/);
  assert.match(src, /<TimeChart series=\{series\} width=\{size\.width\} height=\{size\.height\} windowSec=\{STRIP_SECONDS\}/);
  assert.match(src, /topic: topic\('velocity'\), label: 'Velocity', color: 'var\(--series-2\)', dashed: true, stepped: true, axis: right \? 'right' : 'left'/);
  // the robot sends a reading only when it changes: each line holds its last value to now (a device at rest is a line, not a dot)
  const strip = src.slice(src.indexOf('function StripChart('), src.indexOf('function Strip('));
  for (const t of ['position', 'velocity', 'power', 'current']) assert.match(strip, new RegExp(String.raw`topic: topic\('${t}'\)[^}]*stepped: true`), `${t} is stepped`);
  assert.match(src, /const current = kind === 'motor' && has\('current'\);/);
});

// ------------------------------------------------------------------------------------------------ paired nudge

test('paired motors: two motors to pick, power chips, Nudge both waits for two', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': '' } });
  const html = render();
  const at = html.indexOf('data-pair-nudge');
  assert.ok(at > 0, 'the pair nudge shows with two or more motors');
  const pair = html.slice(at, html.indexOf('<h3 class="sp-section-title">Servos</h3>'));
  assert.match(html, /<h3 class="sp-section-title">Paired motors<\/h3>/);
  for (const n of ['liftA', 'liftB']) assert.match(pair, new RegExp(`<input type="checkbox"/><span class="mono sp-ellipsis">${n}</span>`));
  assert.doesNotMatch(pair, /spinner|claw/, 'motors only');
  const go = buttonsWith(pair, 'Nudge both');
  assert.equal(go.length, 1);
  assert.match(go[0], /disabled=""/);
  assert.match(go[0], /title="Pick two motors first"/);
  for (const p of ['−0.3', '−0.2', '−0.1', '+0.1', '+0.2', '+0.3']) assert.ok(pair.includes(`>${p}</button>`), p);
});

test('pair nudge result: the status as a badge with the robot’s sentence', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': '', 'Tester/Pair/Result': 'diverged: liftA moved 80 and liftB 12 ticks; stopped after 0.12 s' } });
  const pair = render().slice(render().indexOf('data-pair-nudge'));
  assert.match(pair, /<span class="badge err"><span aria-hidden="true">✕<\/span> Diverged<\/span><span class="sp-check-text">liftA moved 80 and liftB 12 ticks; stopped after 0\.12 s<\/span>/);
  await connect({ values: { 'Tester/Fault': '', 'Tester/Pair/Result': 'ok' } });
  const ok = render();
  assert.match(ok.slice(ok.indexOf('data-pair-nudge')), /<span class="badge ok"><span aria-hidden="true">✓<\/span> Together<\/span><span class="sp-check-text"><\/span>/);
});

test('one motor: no pair nudge', async () => {
  localStorage.clear();
  const devices = [MOTOR('arm'), DEVICES[3]];
  await connect({ values: { 'Tester/Fault': '' }, devices });
  assert.doesNotMatch(render(devices), /data-pair-nudge|Paired motors/);
});

test('the checks go through checked requests with the protocol helpers', () => {
  const src = read('pages/hardware/TesterChecks.tsx');
  assert.match(src, /requestHw\(name, 'signCheck', SIGN_POWER, `Sign check \$\{name\}`\)/);
  assert.match(src, /requestHw\(pairNudgeName\(chosen\[0\], chosen\[1\]\), 'pairNudge', power,/);
  assert.match(src, /useTopicValue\(testerTopic\(name, 'SignCheck'\)\)/);
  assert.match(src, /useTopicValue\(TESTER_PAIR_RESULT_TOPIC\)/);
  assert.match(src, /pairNudgeStatus\(text\)/);
  assert.match(src, /DEVICE_TESTER_CHECKS\.signMinPower \+ DEVICE_TESTER_CHECKS\.signMaxPower/);
  // no result in time (refused or stopped on the robot): the card says so instead of going back to the old result
  assert.match(src, /const CHECK_WAIT_MS = 2500;/);
  assert.match(src, /setPhase\('idle'\);\n\s+setTimedOut\(true\);\n\s+\}, CHECK_WAIT_MS\);/);
  assert.match(src, /<span aria-hidden>▲<\/span> No result/);
  assert.equal((src.match(/<CheckResult busy=\{run\.busy\} timedOut=\{run\.timedOut\} result=\{result\} \/>/g) || []).length, 2);
  const finder = read('components/ServoRangeFinder.tsx');
  assert.match(finder, /request\(\{ t: 'hwSet', name, prop, value \}, 2000\)/);
});

// ------------------------------------------------------------------------------------------------ servo range finder

test('servo card: the range finder with "commanded", fine jog, Mark min and max, Go limp, and the PWM range', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': '' } });
  const claw = card(render(), 'claw');
  assert.match(claw, /data-servo-range="claw"/);
  assert.match(claw, />Commanded<\/span>/);
  assert.match(claw, /getPosition\(\) is the last command, not a measurement/);
  assert.match(claw, /aria-label="claw commanded position"/);
  assert.match(claw, /step="0\.005"/);
  for (const j of ['−0.01', '−0.005', '+0.005', '+0.01']) {
    const b = buttonsWith(claw, `>${j}</button>`);
    assert.equal(b.length, 1, j);
    assert.match(b[0], /disabled=""/, 'no jog before the servo has a position');
  }
  assert.equal(buttonsWith(claw, 'Mark min').length, 1);
  assert.equal(buttonsWith(claw, 'Mark max').length, 1);
  assert.equal(buttonsWith(claw, 'Go limp (PWM off)').length, 1);
  assert.doesNotMatch(buttonsWith(claw, 'Go limp (PWM off)')[0], /disabled/);
  assert.match(claw, /<summary>Positions, feedback, and PWM<\/summary>/);
  assert.match(claw, /<summary>PWM range \(advanced\)<\/summary>/);
  assert.match(claw, /A range the servo cannot take drives it into its own stops/);
  assert.match(claw, /value="600"/);
  assert.match(claw, /value="2400"/);
  assert.doesNotMatch(claw, /Feedback wire/, 'no analog input configured: no feedback picker');
});

test('with a position, the jog runs; saved marks clamp and named positions are listed', async () => {
  localStorage.clear();
  localStorage.setItem('kinetic.hw.servoRange.claw', JSON.stringify({ min: 0.2, max: 0.8, presets: [{ name: 'OPEN', value: 0.3 }, { name: 'FAR', value: 0.95 }], feedback: null }));
  await connect({ values: { 'Tester/Fault': '', 'HW/claw/position': 0.4 } });
  const claw = card(render(), 'claw');
  assert.doesNotMatch(buttonsWith(claw, '>+0.005</button>')[0], /disabled/);
  assert.match(claw, /Clamped: every command stays from 0\.200 to 0\.800\. Clear the marks to move outside them\./);
  assert.match(claw, /aria-valuetext="0\.400, marked range 0\.200 to 0\.800"/);
  assert.match(claw, /<span class="srf-preset-name" title="OPEN">OPEN<\/span><span class="srf-preset-value">0\.300<\/span>/);
  assert.match(claw, /FAR \(0\.950\) is outside the marked range \(0\.200 to 0\.800\)\./);
  assert.match(claw, /aria-label="Move claw to 0 \(clamped to 0\.200\)"/);
  assert.equal(buttonsWith(claw, 'Copy as Java').length, 1);
});

test('feedback: an analog input in the configuration offers the feedback wire', async () => {
  localStorage.clear();
  const devices = [...DEVICES, { name: 'clawSense', type: 'AnalogInput', className: 'com.qualcomm.robotcore.hardware.AnalogInput' }];
  localStorage.setItem('kinetic.hw.servoRange.claw', JSON.stringify({ min: null, max: null, presets: [], feedback: 'clawSense' }));
  await connect({ values: { 'Tester/Fault': '', 'HW/clawSense/voltage': 1.65 }, devices });
  const claw = card(render(devices), 'claw');
  assert.match(claw, /<option value="clawSense" selected="">clawSense<\/option>/);
  assert.match(claw, /Measured: 0\.500 \(1\.65 V on clawSense, 0 to 3\.3 V\)\./);
});

test('competition mode: the range finder and the checks cannot send, and nothing is sent', async () => {
  localStorage.clear();
  const sock = await connect({ values: { 'Tester/Fault': '', 'HW/claw/position': 0.5 } });
  M.useRobot.getState().setCompetitionLocal(true);
  const html = render();
  const claw = card(html, 'claw');
  for (const text of ['>+0.01</button>', 'Go limp (PWM off)', '>0.5</button>']) {
    const b = buttonsWith(claw, text)[0];
    assert.ok(b, text);
    assert.match(b, /disabled=""/, text);
  }
  assert.match(claw, /<input type="range" class="srf-range"[^>]*disabled=""/);
  for (const b of buttonsWith(html, 'Sign check</button>')) assert.match(b, /title="Competition mode is on: the tester sends nothing to the robot"/);
  assert.match(buttonsWith(html, 'Nudge both')[0], /title="Competition mode is on: the tester sends nothing to the robot"/);
  assert.equal(sock.sent.filter((m) => m.t === 'hwSet').length, 0);
  M.useRobot.getState().setCompetitionLocal(false);
});

test('the range finder clamps on the robot too (servoMin, servoMax), resent after a tester restart', () => {
  const src = read('components/ServoRangeFinder.tsx');
  assert.match(src, /for \(const \[prop, v\] of clampCommands\(range\)\)/);
  assert.match(src, /if \(!ready\) \{\n\s+sent\.current = null;/);
  // with no marks the clamp is taken off once (quietly), and a sync cut short is sent again
  assert.match(src, /requestHw\(name, prop, v, `\$\{name\} range`, left > 0 \|\| !key\)/);
  assert.match(src, /if \(!done && sent\.current === key\) sent\.current = null;/);
  assert.match(src, /requestHw\(name, 'pwmEnable', on \? 1 : 0,/);
  assert.match(src, /if \(pwmWiderThanDefault\(to\)\) \{\n\s+const ok = await askConfirm\(\{/);
  assert.match(src, /danger: true/);
  assert.match(src, /for \(const \[prop, v\] of pwmCommands\(applied, to\)\)/);
  assert.match(src, /navigator\.clipboard\.writeText\(presetsJava\(name, range, presets\)\)/);
});

test('the wizard’s Servo positions step uses the range finder and asks to INIT the Device Tester', () => {
  const src = read('pages/mechanisms/CalibrateStep.tsx');
  const servo = src.slice(src.indexOf('function ServoRange('));
  assert.match(servo, /<ServoRangeFinder\b/);
  assert.match(servo, /act\('init', DEVICE_TESTER_OPMODE\)/);
  assert.match(servo, /INIT the Device Tester/);
  assert.match(servo, /patch: \{ setpoints: toSetpoints\(p\) \}/, 'named positions are the setpoints');
  assert.match(servo, /\.\.\.k\.setpoints\.find\(\(sp\) => sp\.name === q\.name\), name: q\.name, value: q\.value/, 'a kept setpoint keeps its other keys');
  assert.match(servo, /patch: \{ servoRange: \{ min: done\.range\.min, max: done\.range\.max \} \}/);
  assert.match(servo, /if \(competition\) return \{ reason: 'Competition mode is on/);
  assert.doesNotMatch(src, /comes in a later version of Kinetic/);
});

test('the new code is generic: no team numbers or names', () => {
  const files = [
    'pages/HardwarePage.tsx',
    'pages/hardware/DeviceIdentify.tsx',
    'pages/hardware/DeviceReadings.tsx',
    'pages/hardware/DevicesTable.tsx',
    'pages/hardware/DeviceTester.tsx',
    'pages/hardware/ExpectedNames.tsx',
    'pages/hardware/MotorCard.tsx',
    'pages/hardware/ServoCard.tsx',
    'pages/hardware/TesterChecks.tsx',
    'pages/hardware/testerCommands.ts',
    'pages/hardware/TesterGuard.tsx',
    'pages/hardware/TesterRun.tsx',
    'pages/hardware/hardware.css',
    'pages/mechanisms/CalibrateStep.tsx',
    'components/ServoRangeFinder.tsx',
    'components/servoRange.css',
  ];
  for (const rel of files) {
    assert.ok(!/\b38063\b/.test(read(rel)), rel);
  }
});
