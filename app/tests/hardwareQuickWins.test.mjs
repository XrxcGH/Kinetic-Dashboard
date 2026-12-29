// Hardware page quick wins (MECHANISM-TOOLS-SPEC §4.8 (a) to (c), item 7a A1; schedule-2 §5 amendment 7): the motor
// card's velocity control (a timed run, or hold-to-run) in ticks/s with an RPM view (counts per revolution from the catalog motor picked on
// the card, or typed for "Other"), Identify (a 0.3 s, 15% power nudge, or a ±0.02 servo wiggle and back), disabled with
// the reason when it cannot run, Copy device report, and the one-line link to the Mechanisms page.  Nothing is sent in
// competition mode.  The pure helpers are tested directly; the page is bundled with esbuild into a fresh OS temp
// folder and rendered with react-dom/server, with a fake WebSocket for the robot.  Generic device names only.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  IDENTIFY,
  OTHER_MOTOR,
  TYPICAL_MAX_TICKS_PER_SEC,
  VELOCITY_PRESETS,
  countsPerRev,
  maxTicksPerSec,
  parseCountsPerRev,
  rpmText,
  rpmToTicks,
  servoWiggle,
  snapVelocity,
  ticksToRpm,
  velocityPresets,
  velocityStep,
} from '../src/pages/hardware/velocity.ts';
import { signed } from '../src/lib/num.ts';
import { parseMotorCatalog } from '../shared/motorCatalog.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(APP, 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const CATALOG = parseMotorCatalog(JSON.parse(fs.readFileSync(path.join(APP, 'shared', 'motorCatalog.json'), 'utf8'))).motors;

// ------------------------------------------------------------------------------------------------ pure helpers

test('counts per revolution come from the picked catalog motor, or the typed value for Other', () => {
  const m = CATALOG.find((x) => x.id === 'gobilda-5203-312');
  assert.ok(m, 'the catalog has the 312 RPM motor');
  assert.equal(countsPerRev({ motor: m.id }, CATALOG), m.encoderCountsPerRev);
  assert.equal(countsPerRev({ motor: OTHER_MOTOR, cpr: 288 }, CATALOG), 288);
  assert.equal(countsPerRev({ motor: OTHER_MOTOR, cpr: null }, CATALOG), null);
  assert.equal(countsPerRev({ motor: '' }, CATALOG), null);
  assert.equal(countsPerRev({ motor: 'no-such-motor' }, CATALOG), null);
  assert.equal(parseCountsPerRev(' 537,7 '), 537.7);
  for (const bad of ['', '0', '-3', 'abc', '100001']) assert.equal(parseCountsPerRev(bad), null, bad);
});

test('the range is the catalog motor’s free speed in ticks/s, else the typical FTC motor', () => {
  const m = CATALOG.find((x) => x.id === 'gobilda-5203-312');
  assert.equal(maxTicksPerSec({ motor: m.id }, CATALOG), (m.freeRpm * m.encoderCountsPerRev) / 60);
  assert.equal(maxTicksPerSec({ motor: OTHER_MOTOR, cpr: 100 }, CATALOG), TYPICAL_MAX_TICKS_PER_SEC);
  assert.equal(maxTicksPerSec({ motor: '' }, CATALOG), TYPICAL_MAX_TICKS_PER_SEC);
  // every catalog motor lands near the typical value at free speed (an encoder on the motor shaft, any gearbox)
  for (const x of CATALOG) {
    const max = maxTicksPerSec({ motor: x.id }, CATALOG);
    assert.ok(max > 1500 && max < 3500, `${x.id}: ${max}`);
  }
});

test('ticks/s and RPM convert both ways; the RPM view needs the counts', () => {
  assert.equal(ticksToRpm(537.7, 537.7), 60);
  assert.equal(rpmToTicks(60, 537.7), 537.7);
  assert.equal(rpmText(840, 537.7), '+94 RPM');
  assert.equal(rpmText(-840, 537.7), '−94 RPM');
  assert.equal(rpmText(40, 537.7), '+4.5 RPM', 'one decimal under 10 RPM');
  assert.equal(rpmText(0, 537.7), '0.0 RPM');
  assert.equal(rpmText(840, null), null);
  assert.equal(signed(-0.2), '0', 'no minus zero');
  assert.equal(signed(1200), '+1200');
});

test('the slider snaps to about 1% steps inside ±max; the presets are fractions of the free speed', () => {
  assert.equal(velocityStep(2800), 30);
  assert.equal(velocityStep(500), 10);
  assert.equal(snapVelocity(5000, 2800), 2790);
  assert.equal(snapVelocity(-5000, 2800), -2790);
  assert.equal(snapVelocity(844, 2800), 840);
  assert.equal(snapVelocity(-1, 2800), 0);
  assert.deepEqual(velocityPresets(2800), VELOCITY_PRESETS.map((f) => snapVelocity(f * 2800, 2800)));
  assert.deepEqual([...VELOCITY_PRESETS], [-0.8, -0.5, -0.2, 0.2, 0.5, 0.8]);
});

test('Identify is a 0.3 s, 15% nudge; a servo wiggles ±0.02 around its position and comes back', () => {
  assert.equal(IDENTIFY.power, 0.15);
  assert.equal(IDENTIFY.ms, 300);
  assert.equal(IDENTIFY.servoStep, 0.02);
  assert.deepEqual(servoWiggle(0.5), [0.52, 0.48, 0.5]);
  assert.deepEqual(servoWiggle(0), [0.02, 0, 0]);
  assert.deepEqual(servoWiggle(0.99), [0.97, 1, 0.99], 'near the top it goes down first');
  for (const p of [0, 0.3, 1]) assert.equal(servoWiggle(p).at(-1), p, 'ends where it started');
});

// ------------------------------------------------------------------------------------------------ rendering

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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-hw-quickwins-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  const uplotStub = path.join(tmp, 'uplot-stub.js');
  fs.writeFileSync(uplotStub, ['export default function uPlot() {}', 'uPlot.paths = {};', ''].join('\n'));
  await build({
    stdin: {
      contents: [
        `export { DeviceTester } from ${src('src/pages/hardware/DeviceTester.tsx')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'hwQuickWins.entry.ts',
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

async function connect({ state = 'RUNNING', values = {} } = {}) {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({ t: 'hello', protocol: 1, ts: 1000, features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, diag: true } });
  sock.deliver({ t: 'opmodes', list: [{ name: TESTER, group: 'Kinetic', flavor: 'TELEOP' }] });
  sock.deliver({ t: 'opmodeState', name: state ? TESTER : null, state: state || 'STOPPED', ts: 1000 });
  sock.deliver({ t: 'devices', devices: DEVICES, configName: 'Test robot' });
  if (Object.keys(values).length) sock.deliver({ t: 'values', ts: 1100, v: values });
  await new Promise((r) => setTimeout(r, 20));
  return sock;
}

function render() {
  return withServerState([M.useRobot], () => M.renderToStaticMarkup(M.createElement(M.DeviceTester, { devices: DEVICES })));
}

const buttonsWith = (html, text) => [...html.matchAll(/<button[^>]*>(?:(?!<\/button>).)*<\/button>/gs)].map((m) => m[0]).filter((b) => b.includes(text));
/** The markup of the device card whose name is `name`. */
function card(html, name) {
  const at = html.indexOf(`title="${name}">${name}</span>`);
  assert.ok(at > 0, `a card for ${name}`);
  const start = html.lastIndexOf('<div class="sp-dev', at);
  const next = html.indexOf('<div class="sp-dev ', at);
  const nextActive = html.indexOf('<div class="sp-dev"', at);
  const ends = [next, nextActive].filter((i) => i > 0);
  return html.slice(start, ends.length ? Math.min(...ends) : undefined);
}

test('each motor, continuous servo, and servo card has Identify; only a motor card offers velocity', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': '' } });
  const html = render();
  assert.equal(buttonsWith(html, 'Identify</button>').length, 3);
  for (const b of buttonsWith(html, 'Identify</button>').slice(0, 2)) assert.doesNotMatch(b, /disabled/, 'a motor or CR servo can be identified');
  assert.match(card(html, 'lift'), /role="radiogroup" aria-label="lift control"/);
  assert.match(card(html, 'lift'), />Velocity<\/button>/);
  assert.doesNotMatch(card(html, 'spinner'), /radiogroup/, 'a continuous servo has no velocity control');
  assert.equal(buttonsWith(html, 'Run 3 s').length, 2, 'still one Run button per motor card');
});

test('a servo nobody moved yet cannot be identified (it would jump), and says why', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': '' } });
  const claw = buttonsWith(card(render(), 'claw'), 'Identify</button>');
  assert.equal(claw.length, 1);
  assert.match(claw[0], /disabled=""/);
  assert.match(claw[0], /title="Set a position first: Identify wiggles the servo around where it was told to go"/);
  // with the robot's reading of its position, it can
  await connect({ values: { 'Tester/Fault': '', 'HW/claw/position': 0.4 } });
  assert.doesNotMatch(buttonsWith(card(render(), 'claw'), 'Identify</button>')[0], /disabled/);
});

test('velocity mode: ticks/s with the RPM of the picked catalog motor, presets in percent of free speed', async () => {
  localStorage.clear();
  localStorage.setItem('kinetic.hw.driveMode.lift', JSON.stringify('velocity'));
  localStorage.setItem('kinetic.hw.motorModel.lift', JSON.stringify({ motor: 'gobilda-5203-312' }));
  await connect({ values: { 'Tester/Fault': '' } });
  const lift = card(render(), 'lift');
  assert.match(lift, /<button[^>]*class="active"[^>]*aria-checked="true"[^>]*>Velocity<\/button>/);
  assert.match(lift, /<option value="gobilda-5203-312" selected="">/);
  // 30% of 312 RPM × 537.7 counts / 60 = 2796 ticks/s, snapped to 30 ticks/s steps: 840 ticks/s = 94 RPM
  assert.match(lift, /\+840 <span class="sp-dev-unit">ticks\/s<\/span>/);
  assert.match(lift, /class="sp-dev-rpm"[^>]*>\+94 RPM</);
  assert.match(lift, /aria-label="lift velocity in ticks per second"/);
  assert.match(lift, /aria-valuetext="840 ticks per second, \+94 RPM"/);
  assert.match(lift, /aria-label="Run lift at 840 ticks per second \(\+94 RPM\) for 3 s"/);
  for (const p of ['−80%', '−50%', '−20%', '+20%', '+50%', '+80%']) assert.ok(lift.includes(`>${p}</button>`), p);
  assert.doesNotMatch(lift, />Power<\/span>/, 'the power slider is not shown in velocity mode');
});

test('velocity mode with Other: the typed counts give the RPM; without them the card asks for them', async () => {
  localStorage.clear();
  localStorage.setItem('kinetic.hw.driveMode.lift', JSON.stringify('velocity'));
  localStorage.setItem('kinetic.hw.motorModel.lift', JSON.stringify({ motor: OTHER_MOTOR, cpr: 28 }));
  await connect({ values: { 'Tester/Fault': '' } });
  let lift = card(render(), 'lift');
  assert.match(lift, /<label class="sp-dev-field"[^>]*><span class="label">Counts per revolution<\/span>/);
  assert.match(lift, /class="input small mono sp-dev-cpr"[^>]*value="28"/);
  assert.match(lift, /class="sp-dev-rpm"[^>]*>\+1800 RPM</, '840 ticks/s at 28 counts');
  localStorage.setItem('kinetic.hw.motorModel.lift', JSON.stringify({ motor: '' }));
  await connect({ values: { 'Tester/Fault': '' } });
  lift = card(render(), 'lift');
  assert.match(lift, /Pick the motor to see RPM/);
  assert.doesNotMatch(lift, /Counts per revolution/);
});

test('a latched fault blocks Identify on a motor with the reason; the servo still can (positions are never refused)', async () => {
  localStorage.clear();
  await connect({ values: { 'Tester/Fault': TRIP, 'HW/claw/position': 0.5 } });
  const html = render();
  const id = /<span class="sp-tester-fault-text" id="([^"]+)"/.exec(html)?.[1];
  assert.ok(id);
  const lift = buttonsWith(card(html, 'lift'), 'Identify</button>')[0];
  assert.match(lift, /disabled=""/);
  assert.ok(lift.includes(`aria-describedby="${id}"`), 'points at the fault message');
  assert.doesNotMatch(buttonsWith(card(html, 'claw'), 'Identify</button>')[0], /disabled/);
});

test('tester not running: Identify is disabled and points at the text that says to start the tester', async () => {
  localStorage.clear();
  await connect({ state: null, values: { 'HW/claw/position': 0.5 } });
  const html = render();
  const status = /<span class="hint" id="([^"]+)"[^>]*>Starts the &quot;Kinetic Device Tester&quot; OpMode on the robot\. Run, identify, and move devices once it runs\.<\/span>/.exec(html);
  assert.ok(status, 'the status text says what starting the tester allows');
  for (const b of buttonsWith(html, 'Identify</button>')) {
    assert.match(b, /disabled=""/);
    assert.match(b, /title="Start the Device Tester first"/);
    assert.ok(b.includes(`aria-describedby="${status[1]}"`));
  }
});

test('competition mode: Identify cannot run and nothing is sent', async () => {
  localStorage.clear();
  const sock = await connect({ values: { 'Tester/Fault': '', 'HW/claw/position': 0.5 } });
  M.useRobot.getState().setCompetitionLocal(true);
  const html = render();
  for (const b of buttonsWith(html, 'Identify</button>')) {
    assert.match(b, /disabled=""/);
    assert.match(b, /title="Competition mode is on: the tester sends nothing to the robot"/, 'says competition mode, not "connect"');
  }
  assert.equal(sock.sent.filter((m) => m.t === 'hwSet').length, 0);
  M.useRobot.getState().setCompetitionLocal(false);
});

test('the tester card links to the Mechanisms page in one line', async () => {
  await connect({ values: { 'Tester/Fault': '' } });
  const html = render();
  assert.match(html, /<p class="hint sp-mech-link"><span>Setting up a lift, arm, turret, flywheel, roller, or servo\? The Mechanisms page checks and tunes it step by step\.<\/span><button[^>]*>.*Open Mechanisms<\/button><\/p>/s);
  assert.match(read('pages/hardware/DeviceTester.tsx'), /onClick=\{\(\) => navigate\('mechanisms'\)\}/);
});

// ------------------------------------------------------------------------------------------------ source wiring

test('velocity runs use sendSet(name, velocity) with the 200 ms dead-man resend, and stop what they started', () => {
  const src = read('pages/hardware/TesterRun.tsx');
  assert.match(src, /timer\.current = window\.setInterval\(\(\) => sendSet\(name, p, valueRef\.current\), 200\);/);
  assert.match(src, /request\(\{ t: 'hwSet', name, prop: p, value: valueRef\.current \}, 2000\)/);
  assert.match(src, /const p = propRef\.current;\n\s+sendSet\(name, p, 0\);/, 'the release sends 0 with the prop the press used');
  assert.match(src, /resend\.current = window\.setInterval\(\(\) => sendSet\(name, p, valueRef\.current\), 200\);/, 'the timed run resends too');
  const card = read('pages/hardware/MotorCard.tsx');
  assert.match(card, /<MotorRun\s+name=\{d\.name\}\s+prop="velocity"\s+value=\{ticks\}/);
  assert.match(card, /countsPerRev\(choice, CATALOG\)/);
  assert.match(card, /parseMotorCatalog\(catalogJson\)/);
});

test('Identify: the motor stop is timed from the send; the servo wiggle starts with a checked request', () => {
  const src = read('pages/hardware/DeviceIdentify.tsx');
  const motor = src.slice(src.indexOf('async function identifyMotor'), src.indexOf('async function identifyServo'));
  assert.match(motor, /request\(\{ t: 'hwSet', name, prop: 'power', value: IDENTIFY\.power \}, 2000\)/);
  assert.ok(motor.indexOf('await sleep(IDENTIFY.ms)') < motor.indexOf('await answer'), 'stops after 0.3 s even when the answer is slow');
  assert.match(motor, /sendSet\(name, 'power', 0\);\n\s+window\.setTimeout\(\(\) => sendSet\(name, 'power', 0\), 120\);/);
  // while the nudge runs the button stays focusable (aria-disabled) and ignores a second press
  const button = src.slice(src.indexOf('function IdentifyButton'));
  assert.match(button, /disabled=\{!!reason\}\s+aria-disabled=\{busy \|\| undefined\}/);
  assert.match(button, /if \(busy\) return;/);
  const servo = src.slice(src.indexOf('async function identifyServo'), src.indexOf('function IdentifyButton'));
  assert.match(servo, /servoWiggle\(from\)/);
  assert.match(servo, /prop: 'position', value: steps\[0\]/);
});

test('Copy device report: the page copies deviceReportText to the clipboard with a toast; nothing is sent', () => {
  const src = read('pages/HardwarePage.tsx');
  const copy = src.slice(src.indexOf('const copyReport = () => {'), src.indexOf('return (', src.indexOf('const copyReport = () => {')));
  assert.match(copy, /deviceReportText\(/);
  assert.match(copy, /navigator\.clipboard\.writeText\(text\)/);
  assert.match(copy, /notify\(`Copied the device report/);
  assert.doesNotMatch(copy, /send\(|request\(|fetch\(/);
  assert.match(src, /label="Copy device report"/);
});

test('the quick wins are generic: no team numbers or names', () => {
  for (const rel of ['pages/HardwarePage.tsx', 'pages/hardware/MotorCard.tsx', 'pages/hardware/DeviceIdentify.tsx', 'pages/hardware/velocity.ts', 'pages/hardware/deviceReport.ts', 'pages/hardware/hardware.css']) {
    assert.ok(!/\b38063\b/.test(read(rel)), rel);
  }
});
