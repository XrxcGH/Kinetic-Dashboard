// components/diag/diagSample.ts: the hub topics, the "new readings only" sample behind the fault watcher (with
// robot/hubs.ts detectFaults), the Loop card's numbers, the bulk read summary, the versions line, and the firmware
// notes.  Synthetic hubs and devices only.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BULK_SET_BY_OPMODE,
  bulkModeActive,
  bulkOffHubs,
  bulkSummary,
  firmwareNote,
  freshHealthSample,
  HUB_PROPS,
  hubTopicNames,
  hzText,
  loopReadings,
  monitorText,
  motorCurrentTopics,
  msText,
  valuesOf,
  versionParts,
} from '../../src/components/diag/diagSample.ts';
import { detectFaults, hubFirmwareStatus, hubRows } from '../../src/robot/hubs.ts';

const hub = (name, address, parent, firmware = '1.8.2', serial = null) => ({
  name,
  type: 'LynxModule',
  className: 'LynxModule',
  hub: { address, parent, firmware, serial },
});
const motor = (name, hubName, port) => ({ name, type: 'DcMotor', className: 'DcMotorImplEx', hubName, port });
const devices = [hub('Hub A', 173, true), hub('Hub B', 2, false), motor('arm', 'Hub B', 0), { name: 'claw', type: 'Servo', className: 'Servo' }];

test('hubTopicNames lists every reading of every hub, parents first; motorCurrentTopics only DC motors', () => {
  const names = hubTopicNames(devices);
  assert.equal(names.length, 2 * HUB_PROPS.length);
  assert.equal(names[0], 'HW/Hub A/inputV');
  assert.ok(names.includes('HW/Hub B/bulkMode'));
  assert.deepEqual(hubTopicNames(null), []);
  assert.deepEqual(motorCurrentTopics(devices), ['HW/arm/current']);
});

test('valuesOf pairs names with values and drops missing ones', () => {
  assert.deepEqual(valuesOf(['a', 'b', 'c'], [1, undefined, 'x']), { a: 1, c: 'x' });
});

test('freshHealthSample includes only hubs and motors with a new reading', () => {
  const values = { 'HW/Hub A/inputV': 12.4, 'HW/Hub B/inputV': 12.3, 'HW/arm/current': 3 };
  const ts = { 'HW/Hub A/inputV': 100, 'HW/Hub B/inputV': 100, 'HW/arm/current': 100 };
  const first = freshHealthSample(devices, values, ts, {}, 1000);
  assert.equal(first.sample.at, 1000);
  assert.deepEqual(first.sample.hubs.map((h) => h.name), ['Hub A', 'Hub B']);
  assert.deepEqual(first.sample.motors, [{ name: 'arm', amps: 3 }]);

  // nothing new: no sample
  const same = freshHealthSample(devices, values, ts, first.seen, 1100);
  assert.equal(same.sample, null);

  // only Hub B and the motor changed
  const ts2 = { ...ts, 'HW/Hub B/inputV': 200, 'HW/arm/current': 200 };
  const second = freshHealthSample(devices, values, ts2, same.seen, 1200);
  assert.deepEqual(second.sample.hubs.map((h) => h.name), ['Hub B']);
  assert.deepEqual(second.sample.motors.map((m) => m.name), ['arm']);

  // a robot that restarted its clock (time went backward) counts as new
  const ts3 = { ...ts2, 'HW/Hub A/inputV': 5 };
  const third = freshHealthSample(devices, values, ts3, second.seen, 1300);
  assert.deepEqual(third.sample.hubs.map((h) => h.name), ['Hub A']);
  assert.deepEqual(third.sample.motors, []);
});

test('freshHealthSample with detectFaults: a kept value never counts as a second reading', () => {
  const settings = { motorWarnAmps: 8 };
  let values = { 'HW/arm/current': 9.5 };
  let ts = { 'HW/arm/current': 1 };
  let seen = {};
  let scan = null;
  const step = (at) => {
    const f = freshHealthSample(devices, values, ts, seen, at);
    seen = f.seen;
    if (!f.sample) return [];
    const r = detectFaults(scan, f.sample, settings);
    scan = r.state;
    return r.faults;
  };
  assert.deepEqual(step(1), []); // first reading above 8 A
  assert.deepEqual(step(2), []); // the same reading again: not new, so no second reading
  ts = { 'HW/arm/current': 2 };
  values = { 'HW/arm/current': 9.7 };
  const faults = step(3); // the second new reading above 8 A
  assert.equal(faults.length, 1);
  assert.equal(faults[0].kind, 'overCurrent');
  assert.equal(faults[0].what, 'arm');
});

test('freshHealthSample with detectFaults: a minimum at or below 9 V latches one possible brownout', () => {
  const values = { 'HW/Hub B/minInputV': 8.7, 'HW/Hub B/inputV': 12.1 };
  const ts = { 'HW/Hub B/minInputV': 10, 'HW/Hub B/inputV': 10 };
  const f = freshHealthSample(devices, values, ts, {}, 50);
  const r = detectFaults(null, f.sample, { motorWarnAmps: 8 });
  assert.deepEqual(r.faults.map((x) => [x.kind, x.what]), [['brownout', 'Hub B']]);
  const again = detectFaults(r.state, freshHealthSample(devices, values, { ...ts, 'HW/Hub B/inputV': 11 }, f.seen, 60).sample, { motorWarnAmps: 8 });
  assert.deepEqual(again.faults, []);
});

test('freshHealthSample: a kept motor current counts once per monitor period (the robot sends only changes)', () => {
  const values = { 'HW/arm/current': 12 };
  const ts = { 'HW/arm/current': 7 };
  let seen = {};
  const at = (t, repeat) => {
    const f = freshHealthSample(devices, values, ts, seen, t, repeat);
    seen = f.seen;
    return f.sample ? f.sample.motors.map((m) => m.name) : [];
  };
  assert.deepEqual(at(1000, 500), ['arm']); // the first reading
  assert.deepEqual(at(1200, 500), []); // too soon
  assert.deepEqual(at(1500, 500), ['arm']); // one period later: the robot read the same current again
  assert.deepEqual(at(1600, null), []); // the monitor no longer reads motor current: no repeats
  assert.deepEqual(at(5000, null), []);
  // with detectFaults: a steady 12 A latches over-current after the second period
  seen = {};
  let scan = null;
  const kinds = [];
  for (const t of [0, 500]) {
    const f = freshHealthSample(devices, values, ts, seen, t, 500);
    seen = f.seen;
    const r = detectFaults(scan, f.sample, { motorWarnAmps: 8 });
    scan = r.state;
    kinds.push(...r.faults.map((x) => x.kind));
  }
  assert.deepEqual(kinds, ['overCurrent']);
});

test('loopReadings, msText, hzText, and monitorText', () => {
  const r = loopReadings({ 'Robot/LoopMs': 12.345, 'Robot/LoopMsP95': '18', 'Robot/LoopHz': 81, 'Kinetic/MonitorMs': 1.42 });
  assert.deepEqual(r, { loopMs: 12.345, p95Ms: 18, maxMs: null, hz: 81, monitorMs: 1.42 });
  assert.equal(msText(12.345), '12.3 ms');
  assert.equal(msText(250.4), '250 ms');
  assert.equal(msText(null), '—');
  assert.equal(msText(0.01), 'under 0.1 ms');
  assert.equal(monitorText(0, 1), "Kinetic's monitor: under 0.1 ms per tick at 1 Hz");
  assert.equal(hzText(81), '81.0 Hz');
  assert.equal(hzText(undefined), '—');
  assert.equal(monitorText(1.42, 1), "Kinetic's monitor: 1.4 ms per tick at 1 Hz");
  assert.equal(monitorText(1.42, null), "Kinetic's monitor: 1.4 ms per tick");
  assert.equal(monitorText(null, 5), null);
});

test('bulkSummary groups hubs by mode; bulkOffHubs lists the OFF ones while an OpMode is in INIT or running', () => {
  const rows = hubRows([...devices, hub('Hub C', 3, false)], {
    'HW/Hub A/bulkMode': 'AUTO',
    'HW/Hub B/bulkMode': 'off',
    'HW/Hub C/bulkMode': 'OFF',
  });
  assert.equal(bulkSummary(rows), 'AUTO on Hub A; OFF on Hub B and Hub C');
  assert.deepEqual(bulkOffHubs(rows, true), ['Hub B', 'Hub C']);
  // with no OpMode, OFF is the SDK's normal state (each OpMode sets its own mode): no warning
  assert.deepEqual(bulkOffHubs(rows, false), []);
  assert.equal(bulkModeActive(false), false);
  assert.equal(bulkModeActive(true), true);
  assert.equal(BULK_SET_BY_OPMODE, 'Set by the OpMode');
  assert.equal(bulkSummary(hubRows(devices, {})), null);
});

test('versionParts shows only what the robot reported', () => {
  assert.deepEqual(versionParts({ robot: { name: 'r', sdk: '10.1', rcApp: '10.1.1' } }, 'Robot1'), [
    'Configuration "Robot1"',
    'SDK 10.1',
    'RC app 10.1.1',
  ]);
  assert.deepEqual(versionParts({ robot: { name: 'r' } }, null), []);
  assert.deepEqual(versionParts(null, 'X'), ['Configuration "X"']);
});

test('firmwareNote: below 1.8.2, differs from another hub, or nothing', () => {
  const old = hubFirmwareStatus([hub('Hub A', 173, true, '1.8.2'), hub('Hub B', 2, false, '1.8.0')]);
  assert.equal(firmwareNote(old, 'Hub B').text, 'Older than 1.8.2');
  assert.equal(firmwareNote(old, 'Hub A'), null);
  const three = hubFirmwareStatus([hub('Hub A', 173, true, '1.8.4'), hub('Hub B', 2, false, '1.8.3'), hub('Hub C', 3, false, '1.8.4')]);
  assert.equal(firmwareNote(three, 'Hub B').text, 'Differs from Hub A and Hub C (1.8.4)');
  assert.equal(firmwareNote(three, 'Hub A'), null);
  const same = hubFirmwareStatus([hub('Hub A', 173, true, '1.8.2'), hub('Hub B', 2, false, 'Maj: 1, Min: 8, Eng: 2')]);
  assert.equal(firmwareNote(same, 'Hub A'), null);
  assert.equal(firmwareNote(same, 'Hub B'), null);
  const unknown = hubFirmwareStatus([hub('Hub A', 173, true, 'mystery')]);
  assert.equal(firmwareNote(unknown, 'Hub A'), null);
  assert.equal(firmwareNote(old, 'nope'), null);
});
