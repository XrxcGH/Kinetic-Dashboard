// robot/hubs.ts and robot/powerLimits.ts: hub rows, every §4.3 input-voltage verdict at its boundary, firmware parse
// and compare, hubFirmwareStatus, the voltage gap, the LED blink text, motor current bars, and the detectFaults
// two-reading rule.  Synthetic hubs and devices only.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blinkText,
  clockHM,
  compareFirmware,
  detectFaults,
  deviceHub,
  gapVerdict,
  hasHubReadings,
  hubFirmwareStatus,
  hubRows,
  hubVerdict,
  motorAmps,
  motorCurrentBars,
  parseFirmware,
  voltageGap,
} from '../../src/robot/hubs.ts';
import {
  BATTERY_LOW,
  BATTERY_WARN,
  batteryLevel,
  DIAG_SETTING_DEFAULTS,
  normalizeDiagSettings,
} from '../../src/robot/powerLimits.ts';

const hub = (name, address, parent, firmware = '1.8.2', serial = null) => ({
  name,
  type: 'LynxModule',
  className: 'LynxModule',
  hub: { address, parent, firmware, serial },
});
const motor = (name, hubName, port, extra = {}) => ({ name, type: 'DcMotor', className: 'DcMotorImplEx', hubName, port, ...extra });

const row = (patch = {}) => ({
  name: 'Hub A',
  address: 2,
  parent: false,
  firmware: '1.8.2',
  serial: null,
  inputV: 13,
  minInputV: 12.5,
  currentA: null,
  auxV: null,
  gpioA: null,
  i2cA: null,
  tempC: null,
  notResponding: false,
  bulkMode: null,
  ...patch,
});

// ------------------------------------------------------------------------------------------------ power limits

test('battery levels keep their thresholds after the move to powerLimits.ts (status bar tones unchanged)', () => {
  assert.equal(BATTERY_LOW, 12);
  assert.equal(BATTERY_WARN, 12.6);
  assert.equal(batteryLevel(11.99), 'low');
  assert.equal(batteryLevel(12), 'warn');
  assert.equal(batteryLevel(12.59), 'warn');
  assert.equal(batteryLevel(12.6), 'good');
});

test('hub input and its minimum print two decimals, like the status bar (12.58 V, never 12.6 V beside Getting low)', async () => {
  const { formatVolts } = await import('../../src/robot/format.ts');
  assert.equal(formatVolts(12.58), '12.58 V');
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../../src/widgets/special/HubHealthWidget.tsx', import.meta.url), 'utf8');
  assert.equal((src.match(/prop="inputV" value=\{r\.inputV\} format=\{formatVolts\}/g) ?? []).length, 2, 'the table and the compact list');
  assert.match(src, /Min \{formatVolts\(r\.minInputV\)\} since INIT/);
  assert.match(src, /The FTC community guide \(gm0\) recommends AUTO\./, 'gm0 is named (audit L23)');
});

test('hub verdict words are the app battery words (BATTERY_TEXT)', async () => {
  const { BATTERY_TEXT } = await import('../../src/robot/powerLimits.ts');
  assert.equal(hubVerdict(row({ inputV: 12.8 }), false).text, BATTERY_TEXT.good.word);
  assert.equal(hubVerdict(row({ inputV: 12.3 }), false).text, BATTERY_TEXT.warn.word);
  assert.equal(hubVerdict(row({ inputV: 11.3 }), false).text, BATTERY_TEXT.low.word);
  assert.equal(hubVerdict(row({ inputV: 11.3 }), true).text, BATTERY_TEXT.load.word);
  assert.equal(hubVerdict(row({ inputV: 12.58 }), false).id, 'gettingLow', 'hub verdicts stay raw (no hysteresis)');
});

test('Robot health settings: defaults, clamping, and junk', () => {
  assert.deepEqual(normalizeDiagSettings(undefined), DIAG_SETTING_DEFAULTS);
  assert.deepEqual(DIAG_SETTING_DEFAULTS, { motorWarnAmps: 8, testerLimitAmps: 8, autoHubSampling: true });
  assert.deepEqual(normalizeDiagSettings({ motorWarnAmps: 40, testerLimitAmps: 0, autoHubSampling: false }), {
    motorWarnAmps: 15,
    testerLimitAmps: 0.1,
    autoHubSampling: false,
  });
  assert.deepEqual(normalizeDiagSettings({ motorWarnAmps: 'x', testerLimitAmps: '6.25', autoHubSampling: 'yes' }), {
    motorWarnAmps: 8,
    testerLimitAmps: 6.3,
    autoHubSampling: true,
  });
});

// ------------------------------------------------------------------------------------------------ rows

test('hubRows: LynxModule entries, parent first, with their HW/<hub>/* readings', () => {
  const devices = [motor('m', 'Expansion Hub 2', 0), hub('Expansion Hub 2', 2, false, '1.8.2', 'DQ1'), hub('Control Hub', 173, true)];
  const values = {
    'HW/Control Hub/inputV': 12.8,
    'HW/Control Hub/notResponding': false,
    'HW/Expansion Hub 2/inputV': '12.4',
    'HW/Expansion Hub 2/bulkMode': 'auto',
    'HW/Expansion Hub 2/notResponding': 'true',
  };
  const rows = hubRows(devices, values);
  assert.deepEqual(rows.map((r) => r.name), ['Control Hub', 'Expansion Hub 2']);
  assert.equal(rows[0].inputV, 12.8);
  assert.equal(rows[0].parent, true);
  assert.equal(rows[1].inputV, 12.4);
  assert.equal(rows[1].bulkMode, 'AUTO');
  assert.equal(rows[1].notResponding, true);
  assert.equal(rows[1].serial, 'DQ1');
  assert.equal(rows[1].tempC, null);
  assert.equal(hasHubReadings(rows), true);
  assert.equal(hasHubReadings(hubRows(devices, {})), false);
});

test('hubRows: an older library without hub identity still lists the hub', () => {
  const rows = hubRows([{ name: 'Old Hub', type: 'LynxModule', className: 'LynxModule' }], {});
  assert.equal(rows[0].address, null);
  assert.equal(rows[0].parent, null);
  assert.equal(rows[0].firmware, null);
  assert.deepEqual(hubRows(null, {}), []);
});

// ------------------------------------------------------------------------------------------------ §4.3 verdicts

test('verdicts at rest: good at 12.6 V, getting low below it, low below 12.0 V', () => {
  assert.equal(hubVerdict(row({ inputV: 12.6 }), false).id, 'good');
  assert.equal(hubVerdict(row({ inputV: 12.6 }), false).text, 'Good');
  assert.equal(hubVerdict(row({ inputV: 12.59 }), false).id, 'gettingLow');
  assert.equal(hubVerdict(row({ inputV: 12.59 }), false).tone, 'warn');
  assert.equal(hubVerdict(row({ inputV: 12 }), false).id, 'gettingLow');
  const low = hubVerdict(row({ inputV: 11.99 }), false);
  assert.equal(low.id, 'low');
  assert.equal(low.text, 'Low: charge it');
  assert.equal(low.tone, 'err');
});

test('verdicts: possible brownout when the minimum since INIT is at or below 9.0 V', () => {
  assert.equal(hubVerdict(row({ inputV: 12.4, minInputV: 9 }), true).id, 'brownout');
  assert.equal(hubVerdict(row({ inputV: 12.4, minInputV: 9.01 }), true).id, 'underLoad');
  const at = new Date(2026, 11, 2, 14, 2, 30).getTime();
  assert.equal(hubVerdict(row({ minInputV: 8.7 }), false, at).text, 'Possible brownout at 14:02');
  assert.equal(hubVerdict(row({ minInputV: 8.7 }), false).text, 'Possible brownout');
  // a zero minimum is USB power only, not a brownout
  assert.equal(hubVerdict(row({ inputV: 12.8, minInputV: 0 }), false).id, 'good');
});

test('verdicts: below the hub minimum (8 V) and the orange LED (7 V) win over the brownout', () => {
  const below = hubVerdict(row({ inputV: 7.99, minInputV: 7.5 }), true);
  assert.equal(below.id, 'belowMin');
  assert.equal(below.text, "Below the hub's minimum input (8 V)");
  assert.equal(hubVerdict(row({ inputV: 8, minInputV: 8 }), true).id, 'brownout');
  const orange = hubVerdict(row({ inputV: 6.99 }), false);
  assert.equal(orange.id, 'ledOrange');
  assert.equal(orange.text, 'The hub LED blinks orange below 7 V');
  assert.equal(hubVerdict(row({ inputV: 7 }), false).id, 'belowMin');
});

test('verdicts: not responding first; no reading; under load while an OpMode runs', () => {
  const nr = hubVerdict(row({ notResponding: true, inputV: 5 }), false);
  assert.equal(nr.id, 'notResponding');
  assert.equal(nr.text, 'Not responding');
  assert.equal(hubVerdict(row({ inputV: null, minInputV: null }), false).id, 'noReading');
  assert.equal(hubVerdict(row({ inputV: 11.5 }), true).id, 'underLoad');
  for (const v of [hubVerdict(row(), false), nr]) assert.ok(v.icon && v.text, 'icon plus text, never color alone');
});

test('verdicts: a reading at or below 0.5 V is no battery (USB power only), not the orange LED', () => {
  const none = hubVerdict(row({ inputV: 0, minInputV: 0 }), false);
  assert.equal(none.id, 'noBattery');
  assert.equal(none.text, 'No 12 V battery reading');
  assert.equal(none.tone, 'err');
  assert.equal(hubVerdict(row({ inputV: 0.5 }), true).id, 'noBattery');
  assert.equal(hubVerdict(row({ inputV: 0.51 }), true).id, 'ledOrange');
});

test('voltage gap: more than 0.5 V between hubs at rest names the lower hub', () => {
  const rows = [row({ name: 'Control Hub', inputV: 12.6 }), row({ name: 'Expansion Hub 2', inputV: 12.1 })];
  assert.deepEqual(voltageGap(rows), { gapV: 0.5, lowHub: 'Expansion Hub 2', highHub: 'Control Hub', over: false });
  assert.equal(gapVerdict(rows, false), null);
  const wide = [row({ name: 'Control Hub', inputV: 12.6 }), row({ name: 'Expansion Hub 2', inputV: 12.09 })];
  assert.equal(voltageGap(wide).over, true);
  assert.equal(gapVerdict(wide, false).text, 'Check the XT30 plug and cable on Expansion Hub 2');
  assert.equal(gapVerdict(wide, true), null, 'not while an OpMode runs');
  assert.equal(voltageGap([row()]), null, 'one hub');
  assert.equal(voltageGap([row(), row({ name: 'B', inputV: null })]), null, 'one reading');
  assert.equal(voltageGap([row(), row({ name: 'B', inputV: 10, notResponding: true })]), null, 'not responding is left out');
});

test('blink text: Expansion Hub address, never the Control Hub built-in hub', () => {
  assert.equal(blinkText(2, false), 'LED: 2 blue blinks');
  assert.equal(blinkText(1, false), 'LED: 1 blue blink');
  assert.equal(blinkText(3, true), 'LED: 3 blue blinks', 'an Expansion Hub as the parent (phone Robot Controller)');
  assert.equal(blinkText(173, true), null);
  assert.equal(blinkText(173, null), null, 'an older library without the parent flag');
  assert.equal(blinkText(null, false), null);
  assert.equal(blinkText(0, false), null);
  assert.equal(blinkText(2.5, false), null);
});

test('clockHM pads hours and minutes', () => {
  assert.equal(clockHM(new Date(2026, 0, 1, 9, 5).getTime()), '09:05');
});

// ------------------------------------------------------------------------------------------------ firmware

test('parseFirmware: dotted and Maj/Min/Eng forms; unknown text is null', () => {
  assert.equal(parseFirmware('1.8.2').text, '1.8.2');
  assert.equal(parseFirmware('v1.8.2 (synthetic)').text, '1.8.2');
  assert.equal(parseFirmware('HW: 20, Maj: 1, Min: 8, Eng: 2').text, '1.8.2');
  assert.equal(parseFirmware('Eng=0 Min=7 Maj=1').text, '1.7.0');
  assert.equal(parseFirmware('1.8'), null);
  assert.equal(parseFirmware('1.8.2.4'), null);
  assert.equal(parseFirmware('unknown'), null);
  assert.equal(parseFirmware(''), null);
  assert.equal(parseFirmware(null), null);
});

test('compareFirmware orders by major, minor, then eng', () => {
  const v = (s) => parseFirmware(s);
  assert.ok(compareFirmware(v('1.8.0'), v('1.8.2')) < 0);
  assert.ok(compareFirmware(v('1.10.0'), v('1.8.2')) > 0);
  assert.ok(compareFirmware(v('2.0.0'), v('1.99.99')) > 0);
  assert.equal(compareFirmware(v('1.8.2'), v('Maj: 1, Min: 8, Eng: 2')), 0);
});

test('hubFirmwareStatus: ok, old, mismatch, and unknown', () => {
  const ok = hubFirmwareStatus([hub('A', 173, true, '1.8.2'), hub('B', 2, false, 'Maj: 1, Min: 8, Eng: 2')]);
  assert.equal(ok.worst, 'ok');
  assert.equal(ok.mismatch, false);
  assert.deepEqual(ok.hubs.map((h) => h.version.text), ['1.8.2', '1.8.2']);

  const old = hubFirmwareStatus([hub('A', 173, true, '1.8.2'), hub('B', 2, false, '1.8.0')]);
  assert.equal(old.worst, 'old');
  assert.equal(old.mismatch, true);
  assert.deepEqual(old.hubs.map((h) => h.belowFloor), [false, true]);

  const mismatch = hubFirmwareStatus([hub('A', 173, true, '1.8.2'), hub('B', 2, false, '1.8.3')]);
  assert.equal(mismatch.worst, 'mismatch');

  assert.equal(hubFirmwareStatus([hub('A', 173, true, 'weird text')]).worst, 'unknown');
  assert.equal(hubFirmwareStatus([hub('A', 173, true, null)]).worst, 'unknown');
  assert.equal(hubFirmwareStatus([]).worst, 'unknown');
  assert.equal(hubFirmwareStatus(null).worst, 'unknown');
  const partial = hubFirmwareStatus([hub('A', 173, true, '1.8.2'), hub('B', 2, false, null)]);
  assert.equal(partial.worst, 'unknown');
  assert.equal(partial.hubs[1].raw, null);
});

// ------------------------------------------------------------------------------------------------ motor current bars

test('motorCurrentBars: grouped by hub in hub order and sorted by port, scaled 0 to 10 A', () => {
  const devices = [
    hub('Control Hub', 173, true),
    hub('Expansion Hub 2', 2, false),
    motor('lift', 'Expansion Hub 2', 1),
    motor('intake', 'Expansion Hub 2', 0),
    motor('leftFront', 'Control Hub', 0),
    motor('mystery', undefined, 3),
    motor('byText', undefined, 2, { connection: 'Control Hub, port 2' }),
    { name: 'claw', type: 'Servo', className: 'ServoImplEx', hubName: 'Control Hub', port: 0 },
  ];
  const values = { 'HW/lift/current': 12, 'HW/intake/current': 9, 'HW/leftFront/current': 2.5 };
  const groups = motorCurrentBars(devices, values, 8);
  assert.deepEqual(groups.map((g) => g.hub), ['Control Hub', 'Expansion Hub 2', null]);
  assert.deepEqual(groups[0].bars.map((b) => b.name), ['leftFront', 'byText']);
  assert.deepEqual(groups[1].bars.map((b) => [b.name, b.port, b.frac, b.above]), [
    ['intake', 0, 0.9, true],
    ['lift', 1, 1, true],
  ]);
  assert.equal(groups[0].bars[0].frac, 0.25);
  assert.equal(groups[0].bars[1].amps, null);
  assert.equal(groups[0].bars[1].frac, 0);
  assert.deepEqual(groups[2].bars.map((b) => b.name), ['mystery']);
});

test('deviceHub: hubName, then the hub name in the text, then the SDK module address when it is unique', () => {
  const hubs = [hub('Control Hub', 173, true), hub('Expansion Hub 2', 2, false)];
  const m = (connection, hubName) => ({ name: 'x', type: 'DcMotor', className: 'c', connection, hubName });
  assert.equal(deviceHub(m('USB DQ1; module 2; port 0', 'Control Hub'), hubs), 'Control Hub');
  assert.equal(deviceHub(m('Expansion Hub 2, port 3'), hubs), 'Expansion Hub 2');
  assert.equal(deviceHub(m('Control Hub, servo port 1'), hubs), 'Control Hub');
  assert.equal(deviceHub(m('USB DQ1; module 2; port 0'), hubs), 'Expansion Hub 2');
  assert.equal(deviceHub(m('Embedded; module 173; port 1'), hubs), 'Control Hub');
  assert.equal(deviceHub(m('USB DQ1; module 4; port 0'), hubs), null, 'no hub at that address');
  assert.equal(deviceHub(m('USB DQ1; module 2; port 0'), [...hubs, hub('Other', 2, false)]), null, 'two hubs share it');
  assert.equal(deviceHub(m('Unknown Hub, port 0'), hubs), null);
  assert.equal(deviceHub(m(undefined), hubs), null);
});

// ------------------------------------------------------------------------------------------------ detectFaults

const sample = (at, hubs, motors = []) => ({ at, hubs, motors });
const S = { motorWarnAmps: 8 };

test('detectFaults: over-current needs two readings in a row, once per episode', () => {
  let r = detectFaults(null, sample(1, [], [{ name: 'lift', amps: 9 }]), S);
  assert.equal(r.faults.length, 0, 'one reading is not enough');
  r = detectFaults(r.state, sample(2, [], [{ name: 'lift', amps: 9.24 }]), S);
  assert.equal(r.faults.length, 1);
  assert.equal(r.faults[0].kind, 'overCurrent');
  assert.equal(r.faults[0].what, 'lift');
  assert.equal(r.faults[0].value, 9.24);
  assert.match(r.faults[0].message, /^lift drew 9\.2 A, above the 8\.0 A warning/);
  assert.match(r.faults[0].message, /then press Clear\.$/);
  r = detectFaults(r.state, sample(3, [], [{ name: 'lift', amps: 10 }]), S);
  assert.equal(r.faults.length, 0, 'still the same episode');
  r = detectFaults(r.state, sample(4, [], [{ name: 'lift', amps: null }]), S);
  assert.equal(r.faults.length, 0, 'a missing reading neither trips nor resets');
  r = detectFaults(r.state, sample(5, [], [{ name: 'lift', amps: 2 }]), S);
  r = detectFaults(r.state, sample(6, [], [{ name: 'lift', amps: 9 }]), S);
  assert.equal(r.faults.length, 0);
  r = detectFaults(r.state, sample(7, [], [{ name: 'lift', amps: 9 }]), S);
  assert.equal(r.faults.length, 1, 'a new episode after the current fell');
});

test('detectFaults: exactly the warning setting is not over it; a dip between breaks the run', () => {
  let r = detectFaults(null, sample(1, [], [{ name: 'm', amps: 8 }]), S);
  r = detectFaults(r.state, sample(2, [], [{ name: 'm', amps: 8 }]), S);
  assert.equal(r.faults.length, 0);
  r = detectFaults(r.state, sample(3, [], [{ name: 'm', amps: 9 }]), S);
  r = detectFaults(r.state, sample(4, [], [{ name: 'm', amps: 1 }]), S);
  r = detectFaults(r.state, sample(5, [], [{ name: 'm', amps: 9 }]), S);
  assert.equal(r.faults.length, 0);
});

test('detectFaults: a possible brownout when the minimum reaches 9 V, once until it resets', () => {
  let r = detectFaults(null, sample(1, [row({ name: 'EH2', minInputV: 9.2 })]), S);
  assert.equal(r.faults.length, 0);
  r = detectFaults(r.state, sample(2, [row({ name: 'EH2', minInputV: 9 })]), S);
  assert.equal(r.faults.length, 1);
  const f = r.faults[0];
  assert.equal(f.kind, 'brownout');
  assert.equal(f.what, 'EH2');
  assert.equal(f.at, 2);
  assert.equal(
    f.message,
    'Possible brownout: EH2 input fell to 9.0 V (9 V or lower is a brownout sign). Check the battery charge and the XT30 plugs, then press Clear.',
  );
  r = detectFaults(r.state, sample(3, [row({ name: 'EH2', minInputV: 8.5 })]), S);
  assert.equal(r.faults.length, 0, 'the same minimum episode');
  r = detectFaults(r.state, sample(4, [row({ name: 'EH2', minInputV: null })]), S);
  r = detectFaults(r.state, sample(5, [row({ name: 'EH2', minInputV: 8.4 })]), S);
  assert.equal(r.faults.length, 0, 'a missing minimum does not end the episode');
  r = detectFaults(r.state, sample(6, [row({ name: 'EH2', minInputV: 12.5 })]), S);
  r = detectFaults(r.state, sample(7, [row({ name: 'EH2', minInputV: 8.9 })]), S);
  assert.equal(r.faults.length, 1, 'after a new INIT reset the minimum');
  r = detectFaults(null, sample(8, [row({ name: 'USB', minInputV: 0 })]), S);
  assert.equal(r.faults.length, 0, 'no battery is not a brownout');
});

test('detectFaults: a hub that stops responding, once until it answers again', () => {
  let r = detectFaults(null, sample(1, [row({ notResponding: true })]), S);
  assert.equal(r.faults.length, 1);
  assert.equal(r.faults[0].kind, 'hubUnresponsive');
  assert.match(r.faults[0].message, /^Hub A stopped responding\..*then press Clear\.$/);
  r = detectFaults(r.state, sample(2, [row({ notResponding: true })]), S);
  assert.equal(r.faults.length, 0);
  r = detectFaults(r.state, sample(3, [row({ notResponding: false })]), S);
  r = detectFaults(r.state, sample(4, [row({ notResponding: true })]), S);
  assert.equal(r.faults.length, 1);
});

test('detectFaults: no side effects on the previous state; motorAmps reads HW/<motor>/current', () => {
  const prev = { brownout: {}, unresponsive: {}, overCount: { lift: 1 } };
  const frozen = JSON.stringify(prev);
  detectFaults(prev, sample(1, [], [{ name: 'lift', amps: 9 }]), S);
  assert.equal(JSON.stringify(prev), frozen);
  assert.deepEqual(motorAmps([motor('lift', 'A', 0), hub('A', 2, false)], { 'HW/lift/current': '3.5' }), [{ name: 'lift', amps: 3.5 }]);
});
