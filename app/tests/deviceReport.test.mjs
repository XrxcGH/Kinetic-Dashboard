// Copy device report (MECHANISM-TOOLS-SPEC §4.8 (c), item 7a A1): app/src/pages/hardware/deviceReport.ts turns the
// active configuration and the latest HW/<device>/<prop> readings into plain text.  Stable (same input, same text,
// whatever order the devices and readings arrived in, no clock time), every reading with its unit, and nothing about
// any one team: the fixtures use generic names and the text adds none of its own.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEVICE_TYPE_LABEL, DEVICE_TYPE_ORDER, deviceReportText } from '../src/pages/hardware/deviceReport.ts';

const DEVICES = [
  { name: 'lift', type: 'DcMotor', className: 'com.qualcomm.hardware.lynx.LynxDcMotorController', connection: 'Control Hub, port 0', hubName: 'Control Hub' },
  { name: 'claw', type: 'Servo', className: 'com.qualcomm.robotcore.hardware.ServoImpl', port: 2, hubName: 'Expansion Hub 2' },
  { name: 'arm', type: 'DcMotor', className: 'com.qualcomm.hardware.lynx.LynxDcMotorController', connection: 'Expansion Hub 2, port 1' },
  { name: 'spinner', type: 'CRServo', className: 'com.qualcomm.robotcore.hardware.CRServoImpl', port: 0 },
  { name: 'imu', type: 'IMU', className: 'com.qualcomm.hardware.rev.RevHubImu' },
  {
    name: 'Control Hub',
    type: 'LynxModule',
    className: 'com.qualcomm.hardware.lynx.LynxModule',
    hub: { address: 173, parent: true, firmware: '1.8.2', serial: null, embedded: true },
  },
];
const READINGS = {
  'HW/lift/power': 0.3,
  'HW/lift/position': 1234.4,
  'HW/lift/velocity': -840.2,
  'HW/lift/current': 1.234,
  'HW/claw/position': 0.5,
  'HW/spinner/power': -0.0001,
  'HW/Control Hub/inputV': 12.6,
  'HW/Control Hub/currentA': 2.5,
  'HW/Control Hub/tempC': 31.25,
  'HW/Control Hub/notResponding': false,
  'HW/Control Hub/bulkMode': 'AUTO',
  // not hardware readings: left out
  'Drive/x': 3,
  Telemetry: 'x',
};
const ROBOT = { configName: 'Test robot', library: 'kinetic-robot/1.4.0', sdk: '10.1', rcApp: '10.1', monitorOn: true };

const EXPECTED = `Kinetic device report
Configuration: Test robot
Robot library: kinetic-robot/1.4.0
FTC SDK: 10.1
Robot Controller app: 10.1
Devices: 6 (2 motors, 1 servo, 1 continuous servo, 1 IMU, and 1 hub)
Device readings: on (the latest values)

Motors (2)
- arm: LynxDcMotorController, Expansion Hub 2, port 1
- lift: LynxDcMotorController, Control Hub, port 0; power 0.30, position 1234 ticks, velocity -840 ticks/s, current 1.23 A

Servos (1)
- claw: ServoImpl, Expansion Hub 2, port 2; position 0.500 (commanded)

Continuous servos (1)
- spinner: CRServoImpl, port 0; power 0.00

IMU (1)
- imu: RevHubImu

Hubs (1)
- Control Hub: LynxModule, address 173, parent hub, firmware 1.8.2, built into the Control Hub; input 12.60 V, current 2.50 A, temperature 31.3 °C, not responding no, bulk caching AUTO
`;

test('the report is the exact text: header, summary with the Oxford comma, then each type in the page order', () => {
  assert.equal(deviceReportText(DEVICES, READINGS, ROBOT), EXPECTED);
});

test('stable: the same text whatever order the devices and readings arrive in, and on every call', () => {
  const shuffled = [...DEVICES].reverse();
  const readings = Object.fromEntries(Object.entries(READINGS).reverse());
  assert.equal(deviceReportText(shuffled, readings, ROBOT), EXPECTED);
  assert.equal(deviceReportText(DEVICES, READINGS, ROBOT), deviceReportText(DEVICES, READINGS, ROBOT));
  assert.doesNotMatch(EXPECTED, /\b\d{1,2}:\d{2}\b|\b20\d\d-\d\d-\d\d\b/, 'no clock time or date');
});

test('units: every numeric reading says its unit (power is a plain -1 to 1 number)', () => {
  const text = deviceReportText(DEVICES, READINGS, ROBOT);
  assert.match(text, /position 1234 ticks/);
  assert.match(text, /velocity -840 ticks\/s/);
  assert.match(text, /current 1\.23 A/);
  assert.match(text, /input 12\.60 V/);
  assert.match(text, /temperature 31\.3 °C/);
  assert.match(text, /position 0\.500 \(commanded\)/, 'a standard servo reports its command, not a measurement');
  assert.match(text, /power 0\.00/, 'a tiny negative rounds to 0.00, not -0.00');
  assert.doesNotMatch(text, /-0\.00/);
});

test('device readings off, and no devices: the report says so instead of printing nothing', () => {
  const off = deviceReportText(DEVICES, {}, { ...ROBOT, monitorOn: false });
  assert.match(off, /^Device readings: off \(turn on Device readings on the Hardware page for power, position, velocity, and current\)$/m);
  assert.match(off, /^- lift: LynxDcMotorController, Control Hub, port 0$/m);
  const hubsOnly = deviceReportText(DEVICES, { 'HW/Control Hub/inputV': 12 }, { monitorOn: false });
  assert.match(hubsOnly, /^Device readings: off \(hub readings only;/m);
  const waiting = deviceReportText(DEVICES, {}, { monitorOn: true });
  assert.match(waiting, /^Device readings: on \(none received yet\)$/m);
  const empty = deviceReportText([], {}, {});
  assert.equal(
    empty,
    'Kinetic device report\nDevices: 0\nDevice readings: off (turn on Device readings on the Hardware page for power, position, velocity, and current)\n\nNo devices: the robot has not listed its active configuration, or the configuration is empty.\n',
  );
});

test('each hub says how it is connected, as the Hubs card does: built in, through its parent on RS485, or its USB serial', () => {
  const hubs = [
    { name: 'Control Hub', type: 'LynxModule', hub: { address: 173, parent: true, firmware: '1.8.2', serial: null, embedded: true } },
    { name: 'Expansion Hub 2', type: 'LynxModule', hub: { address: 2, parent: false, firmware: '1.8.2', serial: null, via: 'Control Hub' } },
    { name: 'Expansion Hub 3', type: 'LynxModule', hub: { address: 3, parent: true, firmware: '1.8.2', serial: 'DQ1234AB' } },
  ];
  const text = deviceReportText(hubs, {}, {});
  assert.match(text, /^- Control Hub: address 173, parent hub, firmware 1\.8\.2, built into the Control Hub$/m);
  assert.match(text, /^- Expansion Hub 2: address 2, firmware 1\.8\.2, through Control Hub \(RS485\)$/m);
  assert.match(text, /^- Expansion Hub 3: address 3, parent hub, firmware 1\.8\.2, serial DQ1234AB$/m);
  assert.doesNotMatch(text, /serial unknown|serial null/);
  // An older library: the Control Hub's "(embedded)" serial, and a child that reports its parent's serial.
  const older = deviceReportText(
    [
      { name: 'Control Hub', type: 'LynxModule', hub: { address: 173, parent: true, firmware: '1.8.2', serial: '(embedded)' } },
      { name: 'Expansion Hub 2', type: 'LynxModule', hub: { address: 2, parent: false, firmware: '1.8.2', serial: '(embedded)' } },
    ],
    {},
    {},
  );
  assert.match(older, /^- Control Hub: .*built into the Control Hub$/m);
  assert.match(older, /^- Expansion Hub 2: .*through Control Hub \(RS485\)$/m);
  // Nothing known about the link: the report says so.
  const unknown = deviceReportText([{ name: 'Hub', type: 'LynxModule', hub: { address: 1, parent: true, firmware: null, serial: null } }], {}, {});
  assert.match(unknown, /^- Hub: address 1, parent hub, firmware unknown, serial unknown$/m);
});

test('a robot that sent less gets fewer header lines; the simulator says so', () => {
  const text = deviceReportText(DEVICES.slice(0, 1), {}, { sim: true, configName: '  ', library: null });
  assert.equal(text.split('\n').slice(0, 4).join('\n'), 'Kinetic device report\nRunning on: the Kinetic simulator\nDevices: 1 (1 motor)\nDevice readings: off (turn on Device readings on the Hardware page for power, position, velocity, and current)');
});

test('two kinds are joined with "and", one with nothing', () => {
  assert.match(deviceReportText(DEVICES.slice(0, 2), {}, {}), /^Devices: 2 \(1 motor and 1 servo\)$/m);
  assert.match(deviceReportText([DEVICES[0], DEVICES[2]], {}, {}), /^Devices: 2 \(2 motors\)$/m);
});

test('the Hardware page lists the types in the same order with the same titles', () => {
  assert.equal(DEVICE_TYPE_ORDER[0], 'DcMotor');
  assert.equal(DEVICE_TYPE_ORDER.at(-1), 'Other');
  for (const t of DEVICE_TYPE_ORDER) assert.ok(DEVICE_TYPE_LABEL[t], `${t} has a title`);
  const page = readFileSync(new URL('../src/pages/HardwarePage.tsx', import.meta.url), 'utf8');
  assert.match(page, /import \{ deviceReportText \} from '\.\/hardware\/deviceReport'/);
  const table = readFileSync(new URL('../src/pages/hardware/DevicesTable.tsx', import.meta.url), 'utf8');
  assert.match(table, /DEVICE_TYPE_LABEL as TYPE_LABEL, DEVICE_TYPE_ORDER as TYPE_ORDER \} from '\.\/deviceReport'/);
});

test('nothing about one team: no team numbers or names in the module or its text', () => {
  const src = readFileSync(new URL('../src/pages/hardware/deviceReport.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b\d{4,5}\b(?! ?(?:ticks|RPM))/, 'no team-number-like literals in the module');
  const text = deviceReportText(DEVICES, READINGS, ROBOT);
  const words = text.match(/[A-Za-z][A-Za-z0-9-]+/g) ?? [];
  const fixture = new Set(JSON.stringify({ DEVICES, READINGS, ROBOT }).match(/[A-Za-z][A-Za-z0-9-]+/g));
  const own = new Set([
    ...'Kinetic device report Configuration Robot library FTC SDK Controller app Devices motor motors servo servos continuous IMU hub hubs and Device readings on the latest values Motors Servos Continuous Hubs ticks commanded power position velocity current input temperature not responding no bulk caching address parent firmware built into port Running simulator'.split(' '),
  ]);
  const strange = words.filter((w) => !fixture.has(w) && !own.has(w) && !/^[A-Z]$/.test(w));
  assert.deepEqual(strange, [], 'every word is the fixture’s or the report’s own');
});
