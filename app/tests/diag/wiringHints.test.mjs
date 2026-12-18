// robot/wiringHints.ts (DIAGNOSTICS-SPEC T22; item 11 phase 3 S18): each wiring rule with synthetic devices (it fires,
// it stays silent without its input, no duplicate hints, its words and links), the grouping by hub, and the Wiring hints
// card (pages/hardware/WiringHints.tsx) bundled with esbuild into a fresh OS temp folder and rendered with
// react-dom/server: not connected, waiting for the configuration, the empty state, and a hint.  Nothing is written inside
// the repository.  Generic device names only; no team's names or robot.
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
  busOf,
  hintsByHub,
  HUB_TIPS_LINK,
  portOf,
  REV_BASICS_LINK,
  REV_I2C_LINK,
  revSensorOf,
  uncheckedText,
  WIRING_NOT_HUB_TESTED,
  wiringHints,
} from '../../src/robot/wiringHints.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = path.join(APP, 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

// ------------------------------------------------------------------------------------------------ fixtures

const LYNX = 'com.qualcomm.hardware.lynx.LynxModule';
const CH = 'Control Hub';
const EH = 'Expansion Hub 2';
const HUBS = [
  { name: EH, type: 'LynxModule', className: LYNX, connection: 'USB (embedded); module 2', hub: { address: 2, parent: false, firmware: '1.8.2', serial: null, via: CH } },
  { name: CH, type: 'LynxModule', className: LYNX, connection: 'USB (embedded); module 173', hub: { address: 173, parent: true, firmware: '1.8.2', serial: null, embedded: true } },
];
const motor = (name, port, hubName = CH) => ({ name, type: 'DcMotor', className: 'com.qualcomm.robotcore.hardware.DcMotorImplEx', port, hubName });
const servo = (name, port, hubName = CH, type = 'Servo') => ({ name, type, className: 'com.qualcomm.robotcore.hardware.ServoImplEx', port, hubName });
const imu = (name = 'imu', bus = 0, hubName = CH) => ({ name, type: 'IMU', className: 'com.qualcomm.hardware.rev.RevHubImuImpl', hubName, bus });
const colorV3 = (name, bus, hubName = CH) => ({ name, type: 'ColorSensor', className: 'com.qualcomm.hardware.rev.RevColorSensorV3', hubName, bus });
const dist2m = (name, bus, hubName = CH) => ({ name, type: 'DistanceSensor', className: 'com.qualcomm.hardware.rev.Rev2mDistanceSensor', hubName, bus });
const cfg = (...devices) => [...HUBS, ...devices];
const rules = (r) => r.hints.map((h) => h.rule);

// ------------------------------------------------------------------------------------------------ device facts

test('ports, buses, and REV sensor classes are read from the fields first, then from the SDK text', () => {
  assert.deepEqual(portOf(motor('m', 2)), { kind: 'motor', port: 2 });
  assert.deepEqual(portOf({ name: 'm', type: 'DcMotor', className: 'x', connection: 'USB (embedded); module 173; port 3' }), { kind: 'motor', port: 3 });
  assert.deepEqual(portOf(servo('s', 4, CH, 'CRServo')), { kind: 'servo', port: 4 });
  assert.deepEqual(portOf({ name: 't', type: 'TouchSensor', className: 'x', connection: 'Control Hub, digital port 1', port: 1 }), { kind: 'digital', port: 1 });
  assert.equal(portOf({ name: 't', type: 'TouchSensor', className: 'x', connection: 'USB (embedded); module 173' }), null);
  assert.equal(busOf(imu('imu', 0)), 0);
  assert.equal(busOf({ name: 'c', type: 'ColorSensor', className: 'x', connection: 'USB (embedded); module 173; bus 2; addr7=0x52' }), 2);
  assert.equal(busOf({ name: 'c', type: 'ColorSensor', className: 'x', connection: 'USB (embedded); module 173' }), null);
  assert.equal(busOf(motor('m', 0)), null, 'a motor is never on a bus');
  assert.equal(revSensorOf(colorV3('c', 1)), 'colorV3');
  assert.equal(revSensorOf(dist2m('d', 1)), 'distance2m');
  assert.equal(revSensorOf({ name: 'x', type: 'ColorSensor', className: 'com.qualcomm.hardware.rev.RevColorSensorV2' }), null);
});

// ------------------------------------------------------------------------------------------------ dead-wheel encoders

test('a dead-wheel encoder on motor port 1 or 2 gets a suggestion for port 0 or 3', () => {
  const devices = cfg(motor('wheelA', 0), motor('wheelB', 1), motor('wheelC', 2), motor('wheelD', 3), motor('arm', 1, EH));
  const r = wiringHints({ devices, deadWheels: ['wheelA', 'wheelB', 'arm'] });
  const enc = r.hints.filter((h) => h.rule === 'encoderPort');
  assert.deepEqual(enc.map((h) => [h.hub, h.devices]), [[CH, ['wheelB']], [EH, ['arm']]]);
  const h = enc[0];
  assert.equal(h.title, 'Dead-wheel encoder on motor port 1');
  assert.match(h.text, /"wheelB" on motor port 1/);
  assert.match(h.text, /Ports 0 and 3 count encoder pulses in hardware; ports 1 and 2 count them in software/);
  assert.match(h.text, /Consider moving the encoder cable to motor port 3,/, 'port 0 already reads "wheelA"');
  assert.match(h.text, /use the motor name configured on that port for this encoder in your code and in Drive Tuning's Setup\./);
  assert.match(enc[1].text, /Consider moving the encoder cable to motor port 0 or 3,/);
  assert.equal(h.link, HUB_TIPS_LINK);
  assert.deepEqual(r.unchecked, []);
});

test('a dead-wheel encoder is sent to another hub when ports 0 and 3 already read dead wheels, else stays silent', () => {
  const three = [motor('left', 0), motor('right', 3), motor('strafe', 1)];
  const onlyCh = [HUBS[1], ...three];
  assert.equal(wiringHints({ devices: onlyCh, deadWheels: ['left', 'right', 'strafe'] }).hints.length, 0, 'one hub: nothing better to suggest');
  const r = wiringHints({ devices: cfg(...three), deadWheels: ['left', 'right', 'strafe'] });
  assert.deepEqual(r.hints.map((h) => h.devices), [['strafe']]);
  assert.match(r.hints[0].text, /Consider moving the encoder cable to motor port 0 or 3 on another hub,/);
});

test('the encoder rule stays silent without dead-wheel names, and says so when the robot has motors', () => {
  const devices = cfg(motor('wheelB', 1));
  const none = wiringHints({ devices, deadWheels: null });
  assert.ok(!rules(none).includes('encoderPort'));
  assert.deepEqual(none.unchecked, ['encoderPort']);
  // another localizer: checked, nothing to say
  assert.deepEqual(wiringHints({ devices, deadWheels: [] }), { hints: [], unchecked: [] });
  // a Pinpoint robot does not need the line
  const pin = { name: 'odo', type: 'Pinpoint', className: 'com.qualcomm.hardware.gobilda.GoBildaPinpointDriver', hubName: CH, bus: 1 };
  assert.deepEqual(wiringHints({ devices: cfg(motor('wheelB', 1), pin), deadWheels: null }).unchecked, []);
  // a name that is not a configured motor, or a motor whose hub or port is unknown
  assert.equal(wiringHints({ devices, deadWheels: ['missing'] }).hints.length, 0);
  const noPort = { name: 'wheelB', type: 'DcMotor', className: 'x', hubName: CH };
  assert.equal(wiringHints({ devices: cfg(noPort), deadWheels: ['wheelB'] }).hints.length, 0);
  const noHub = { name: 'wheelB', type: 'DcMotor', className: 'x', port: 1 };
  assert.equal(wiringHints({ devices: [noHub], deadWheels: ['wheelB'] }).hints.length, 0);
});

test('a repeated dead-wheel name gives one hint', () => {
  const r = wiringHints({ devices: cfg(motor('wheelB', 2)), deadWheels: ['wheelB', ' wheelB ', 'wheelB'] });
  assert.equal(r.hints.length, 1);
});

// ------------------------------------------------------------------------------------------------ servo power pairs

test('two servos on one power pair get a suggestion when another pair on that hub is free', () => {
  const r = wiringHints({ devices: cfg(servo('clawL', 0), servo('clawR', 1, CH, 'CRServo'), servo('wrist', 2)), deadWheels: [] });
  assert.deepEqual(rules(r), ['servoPair']);
  const h = r.hints[0];
  assert.equal(h.hub, CH);
  assert.deepEqual(h.devices, ['clawL', 'clawR']);
  assert.equal(h.title, 'Servos sharing power on servo ports 0 and 1');
  assert.match(h.text, /"clawL" and "clawR" share one 2 A supply on servo ports 0 and 1/);
  assert.match(h.text, /consider moving one to servo port 4 or 5, which are free on this hub/);
  assert.equal(h.link, REV_BASICS_LINK);
});

test('the servo pair rule stays silent when every pair is used, across hubs, or without servo ports', () => {
  const full = cfg(servo('a', 0), servo('b', 1), servo('c', 2), servo('d', 3), servo('e', 4));
  assert.equal(wiringHints({ devices: full, deadWheels: [] }).hints.length, 0);
  const split = cfg(servo('a', 0), servo('b', 1, EH));
  assert.equal(wiringHints({ devices: split, deadWheels: [] }).hints.length, 0);
  const noPorts = cfg({ name: 'a', type: 'Servo', className: 'x', hubName: CH }, { name: 'b', type: 'Servo', className: 'x', hubName: CH });
  const r = wiringHints({ devices: noPorts, deadWheels: [] });
  assert.equal(r.hints.length, 0);
  assert.deepEqual(r.unchecked, ['servoPair']);
});

// ------------------------------------------------------------------------------------------------ I2C bus 0

test('I2C devices on bus 0 with the IMU get one suggestion per hub', () => {
  const devices = cfg(imu('imu', 0), colorV3('floorColor', 0), dist2m('frontRange', 0), dist2m('sideRange', 1), colorV3('binColor', 0, EH));
  const r = wiringHints({ devices, deadWheels: [] });
  const bus0 = r.hints.filter((h) => h.rule === 'i2cImuBus');
  assert.equal(bus0.length, 1, 'the Expansion Hub has no IMU on bus 0');
  const h = bus0[0];
  assert.equal(h.hub, CH);
  assert.deepEqual(h.devices, ['floorColor', 'frontRange', 'imu']);
  assert.equal(h.title, 'Sharing I2C bus 0 with the IMU');
  assert.match(h.text, /"floorColor" and "frontRange" are on I2C bus 0 with the IMU "imu"/);
  assert.match(h.text, /Consider moving them to I2C port 1, 2, or 3\./);
  assert.equal(h.link, REV_I2C_LINK);
  const one = wiringHints({ devices: cfg(imu(), dist2m('range', 0)), deadWheels: [] }).hints[0];
  assert.match(one.text, /"range" is on I2C bus 0/);
  assert.match(one.text, /moving it to/);
});

test('the bus 0 rule reads the SDK text of an older library and stays silent without a bus', () => {
  const textImu = { name: 'imu', type: 'IMU', className: 'x', connection: 'USB (embedded); module 173; bus 0; addr7=0x28' };
  const textSensor = { name: 'range', type: 'DistanceSensor', className: 'x', connection: 'USB (embedded); module 173; bus 0; addr7=0x29' };
  assert.deepEqual(rules(wiringHints({ devices: cfg(textImu, textSensor), deadWheels: [] })), ['i2cImuBus']);
  const oldImu = { name: 'imu', type: 'IMU', className: 'x', connection: 'USB (embedded); module 173' };
  const oldSensor = { name: 'range', type: 'DistanceSensor', className: 'x', connection: 'USB (embedded); module 173' };
  const r = wiringHints({ devices: cfg(oldImu, oldSensor), deadWheels: [] });
  assert.equal(r.hints.length, 0);
  assert.deepEqual(r.unchecked, ['i2cImuBus']);
  // no IMU configured: nothing to share the bus with
  assert.equal(wiringHints({ devices: cfg(dist2m('range', 0)), deadWheels: [] }).hints.length, 0);
});

// ------------------------------------------------------------------------------------------------ Color Sensor V3 and 2m Distance Sensor

test('a Color Sensor V3 and a 2m Distance Sensor on one bus get a suggestion', () => {
  const r = wiringHints({ devices: cfg(colorV3('floorColor', 2), dist2m('frontRange', 2), dist2m('sideRange', 3)), deadWheels: [] });
  assert.deepEqual(rules(r), ['colorDistanceBus']);
  const h = r.hints[0];
  assert.deepEqual(h.devices, ['floorColor', 'frontRange']);
  assert.equal(h.title, 'Color and distance sensors on I2C bus 2');
  assert.match(h.text, /"floorColor" \(REV Color Sensor V3\) and "frontRange" \(REV 2m Distance Sensor\) are on I2C bus 2/);
  assert.match(h.text, /share an address/);
  assert.equal(h.link, REV_I2C_LINK);
});

test('the color and distance rule stays silent on separate buses, separate hubs, or without a bus', () => {
  assert.equal(wiringHints({ devices: cfg(colorV3('c', 1), dist2m('d', 2)), deadWheels: [] }).hints.length, 0);
  assert.equal(wiringHints({ devices: cfg(colorV3('c', 1), dist2m('d', 1, EH)), deadWheels: [] }).hints.length, 0);
  const c = { name: 'c', type: 'ColorSensor', className: 'com.qualcomm.hardware.rev.RevColorSensorV3', connection: 'USB (embedded); module 173' };
  const d = { name: 'd', type: 'DistanceSensor', className: 'com.qualcomm.hardware.rev.Rev2mDistanceSensor', connection: 'USB (embedded); module 173' };
  const r = wiringHints({ devices: cfg(c, d), deadWheels: [] });
  assert.equal(r.hints.length, 0);
  assert.deepEqual(r.unchecked, ['colorDistanceBus']);
});

// ------------------------------------------------------------------------------------------------ duplicate ports

test('two devices on one port of one hub get a suggestion; different port kinds do not', () => {
  const r = wiringHints({ devices: cfg(motor('a', 2), motor('b', 2), motor('c', 2, EH)), deadWheels: [] });
  assert.deepEqual(rules(r), ['duplicatePort']);
  assert.equal(r.hints[0].title, '2 devices on motor port 2');
  assert.match(r.hints[0].text, /"a" and "b" are both configured on motor port 2/);
  assert.equal(r.hints[0].link, REV_BASICS_LINK);
  const touch = { name: 'stop', type: 'TouchSensor', className: 'x', connection: 'Control Hub, digital port 1', port: 1 };
  const mixed = cfg(motor('m', 1), servo('s', 1), touch);
  assert.equal(wiringHints({ devices: mixed, deadWheels: [] }).hints.length, 0);
});

// ------------------------------------------------------------------------------------------------ the whole list

test('a clean configuration has no hints, and hub entries and SDK portals are never named', () => {
  const portal = { name: 'Control Hub Portal', type: 'Other', className: 'com.qualcomm.hardware.lynx.LynxUsbDeviceImpl', port: 0, hubName: CH };
  const devices = cfg(motor('a', 0), motor('b', 3), servo('s', 0), servo('t', 2), imu(), dist2m('range', 1), portal);
  assert.deepEqual(wiringHints({ devices, deadWheels: [] }), { hints: [], unchecked: [] });
  assert.deepEqual(wiringHints({ devices: null }), { hints: [], unchecked: [] });
});

test('hints group by hub in the Hubs card order, and every hint is a worded suggestion with a page', () => {
  const devices = cfg(
    motor('wheelB', 2, EH),
    servo('a', 0, EH),
    servo('b', 1, EH),
    servo('c', 0),
    servo('d', 1),
    imu(),
    colorV3('floorColor', 0),
    dist2m('frontRange', 0),
    motor('x', 3),
    motor('y', 3),
  );
  const r = wiringHints({ devices, deadWheels: ['wheelB'] });
  assert.deepEqual(new Set(rules(r)), new Set(['encoderPort', 'servoPair', 'i2cImuBus', 'colorDistanceBus', 'duplicatePort']));
  assert.equal(new Set(r.hints.map((h) => h.id)).size, r.hints.length, 'no duplicate hints');
  const groups = hintsByHub(r.hints, devices);
  assert.deepEqual(groups.map((g) => g.hub), [CH, EH], 'the parent hub first');
  assert.equal(groups.flatMap((g) => g.hints).length, r.hints.length);
  for (const h of r.hints) {
    assert.ok(h.devices.length > 0);
    assert.match(h.text, /\bConsider\b|\bconsider\b/, `${h.rule} is a suggestion`);
    assert.doesNotMatch(h.text + h.title, /\b(error|must|colour|centre|behaviour)\b/i, `${h.rule} words`);
    assert.doesNotMatch(h.text, /\s{2}/);
    assert.match(h.link.url, /^https:\/\/(docs\.revrobotics\.com|ftc-docs\.firstinspires\.org)\//);
    assert.match(h.link.label, /^(REV|ftc-docs): /);
    assert.doesNotMatch(h.title, /\.$/);
  }
});

test('the not-checked line lists the rules with an Oxford comma', () => {
  assert.equal(uncheckedText([]), null);
  assert.equal(
    uncheckedText(['encoderPort', 'i2cImuBus', 'colorDistanceBus']),
    "Not checked: dead-wheel encoder ports (Drive Tuning's Setup names them), I2C bus 0 (the robot did not report the I2C buses), and color and distance sensors on one bus (the robot did not report the I2C buses).",
  );
  assert.match(WIRING_NOT_HUB_TESTED, /^Not yet hub-tested: /);
});

// ------------------------------------------------------------------------------------------------ the page

test('the Hardware page mounts the card after Expected names and before Configured devices, once', () => {
  const page = read('pages/HardwarePage.tsx');
  assert.equal((page.match(/import \{ WiringHints \} from '\.\/hardware\/WiringHints';/g) ?? []).length, 1);
  assert.equal((page.match(/<WiringHints \/>/g) ?? []).length, 1);
  const at = page.indexOf('<WiringHints />');
  assert.ok(page.indexOf('<ExpectedNames devices') < at);
  assert.ok(at < page.indexOf('title="Configured devices"'));
  assert.ok(at < page.indexOf('<DeviceTester devices'));
});

test('the rules and the card load in node and in the page bundle (no import.meta.glob, no window at load)', () => {
  const pure = read('robot/wiringHints.ts');
  const card = read('pages/hardware/WiringHints.tsx');
  for (const src of [pure, card]) {
    assert.doesNotMatch(src, /import\.meta\.glob/);
    assert.doesNotMatch(src, /^(?:const|let|var)?\s*[^/\n]*\b(window|document)\./m);
    assert.doesNotMatch(src, /\.(send|request)\(/, 'no robot request (competition mode, R704)');
  }
  assert.doesNotMatch(pure, /from 'react'|from 'zustand'/);
  for (const m of pure.matchAll(/^import (?!type).* from '(\.[^']+)';/gm)) assert.match(m[1], /\.ts$/, `${m[1]} keeps its .ts suffix`);
  assert.doesNotMatch(read('robot/hubs.ts'), /wiringHints/, 'robot/hubs.ts stays unchanged (C8)');
});

// ------------------------------------------------------------------------------------------------ the card, rendered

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

/** Renders with each store's server snapshot (zustand serves its initial-state object to server rendering) set to `patch`. */
function renderWith(patches, fn) {
  const saved = patches.map(([st, patch]) => {
    const init = st.getInitialState();
    const copy = { ...init };
    Object.assign(init, st.getState(), patch);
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-wiring-hints-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { WiringHints, deadWheelNames } from ${src('src/pages/hardware/WiringHints.tsx')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { useDrivePage } from ${src('src/pages/drivetuning/pageStore.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'wiringHints.entry.ts',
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
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const html = (robot, drive = { setup: null }) =>
  renderWith(
    [
      [M.useRobot, robot],
      [M.useDrivePage, drive],
    ],
    () => M.renderToStaticMarkup(M.createElement(M.WiringHints)),
  );
const devicesMsg = (devices) => ({ t: 'devices', devices, configName: 'Test robot' });

test('the card: not connected, waiting for the configuration, and always the hub-tested note', () => {
  const off = html({ status: 'disconnected', devices: null });
  assert.match(off, /Wiring hints/);
  assert.match(off, /Not yet hub-tested: these rules come from REV&#x27;s documentation and ftc-docs\./);
  assert.match(off, /Not connected|Competition mode is on/);
  const waiting = html({ status: 'connected', devices: null });
  assert.match(waiting, /The robot has not listed its active configuration yet\./);
});

test('the card: the empty state, a hint with its icon, word, devices, and page, and the not-checked line', () => {
  const clean = html({ status: 'connected', devices: devicesMsg(cfg(motor('a', 0), servo('s', 0), servo('t', 2))) });
  assert.match(clean, /No wiring suggestions for this configuration\./);
  assert.match(clean, /<span aria-hidden="true">✓<\/span> No suggestions/);
  assert.match(clean, /Not checked: dead-wheel encoder ports/);

  const setup = { localizer: 'deadWheels3', locNames: { par0: 'a', par1: 'b', perp: 'c' } };
  assert.deepEqual(M.deadWheelNames(setup), ['a', 'b', 'c']);
  assert.deepEqual(M.deadWheelNames({ localizer: 'pinpoint', locNames: { device: 'odo' } }), []);
  assert.equal(M.deadWheelNames(null), null);
  assert.equal(M.deadWheelNames({ localizer: 'deadWheels2', locNames: { par: ' ', perp: '' } }), null, 'dead wheels with no names yet: not checked');
  const hinted = html({ status: 'connected', devices: devicesMsg(cfg(motor('a', 0), motor('b', 1), motor('c', 3))) }, { setup });
  assert.match(hinted, /aria-label="Suggestions for Control Hub"/);
  assert.match(hinted, /<span aria-hidden="true">ⓘ<\/span> Suggestion/);
  assert.match(hinted, /Dead-wheel encoder on motor port 1/);
  assert.match(hinted, /Devices: <span class="mono">b<\/span>/);
  assert.match(hinted, /ftc-docs: Hub tips/);
  assert.match(hinted, /1 suggestion for the active configuration/);
  assert.doesNotMatch(hinted, /Not checked/);
});
