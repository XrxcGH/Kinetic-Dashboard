// Test Day auto-checks (DIAGNOSTICS-SPEC §4.8; item 11 S14): every check id's evaluator at its edges (12.0 V and 12.6 V
// for the battery, 0.5 V between hubs, firmware 1.8.2, the Robot Controller name forms with the team identity setting,
// and the season pack's minVersions), plus robot/nameCheck.ts (the expected names check moved out of the Hardware page)
// with its code scan.  Synthetic hubs, devices, and names only; no team's data.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const { AUTO_CHECK_IDS, CHECK_LABEL, evaluateCheck, isAutoCheckId, compareVersionText, versionNumbers } = await import('../../src/pages/testday/autoChecks.ts');
const { hubRows } = await import('../../src/robot/hubs.ts');
const { checkExpectedNames, deviceNamesInSources, pickExpectedNames, scanCodeDeviceNames, EXPECTED_NAMES_KEY } = await import('../../src/robot/nameCheck.ts');
const { normalizeTeamIdentity } = await import('../../src/lib/teamIdentity.ts');

// ------------------------------------------------------------------------------------------------ fixtures

const hub = (name, { address = 2, parent = false, firmware = '1.8.2' } = {}) => ({
  name,
  type: 'LynxModule',
  className: 'LynxModule',
  hub: { address, parent, firmware, serial: `SN-${name}` },
});
const motor = (name) => ({ name, type: 'DcMotor', className: 'DcMotorEx' });

const CONTROL = hub('Control Hub', { address: 173, parent: true });
const EXPANSION = hub('Expansion Hub 2');

/** Topic values for hubRows: HW/<hub>/<prop>. */
const values = (byHub) => {
  const out = {};
  for (const [name, props] of Object.entries(byHub)) for (const [k, v] of Object.entries(props)) out[`HW/${name}/${k}`] = v;
  return out;
};

/** A connected robot at rest with everything known and good; each test changes one thing. */
function input(over = {}) {
  const devices = over.devices ?? [CONTROL, EXPANSION, motor('frontLeft'), motor('frontRight')];
  const hubs = over.hubs ?? hubRows(devices, values({ 'Control Hub': { inputV: 12.8, bulkMode: 'AUTO' }, 'Expansion Hub 2': { inputV: 12.7, bulkMode: 'AUTO' } }));
  return {
    connected: true,
    opModeRunning: false,
    batteryV: 12.71,
    robot: { name: '12345-RC', sdk: '10.1', rcApp: '10.1' },
    team: { number: '12345', name: '' },
    minVersions: null,
    minVersionsSource: null,
    devices,
    configName: 'Robot1',
    expectedNames: ['frontLeft', 'frontRight'],
    hubWarnings: [],
    faults: [],
    ...over,
    hubs,
  };
}
const ev = (id, over) => evaluateCheck(id, input(over));

// ------------------------------------------------------------------------------------------------ the registry

test('the check ids are the §4.8 table, in order, each with a label', () => {
  assert.deepEqual(
    [...AUTO_CHECK_IDS],
    ['battery-rest', 'versions', 'rc-name', 'config-name', 'device-names', 'hubs-responding', 'hub-firmware', 'hub-voltage-match', 'hub-warnings', 'bulk-caching', 'no-faults', 'robot-check'],
  );
  for (const id of AUTO_CHECK_IDS) {
    assert.ok(isAutoCheckId(id));
    assert.equal(typeof CHECK_LABEL[id], 'string');
    assert.ok(CHECK_LABEL[id].length > 0);
  }
  assert.ok(!isAutoCheckId('battery'));
});

test('every check returns a verdict, a text, and an evidence string; the happy robot passes every pass row', () => {
  for (const id of AUTO_CHECK_IDS) {
    const r = ev(id);
    assert.ok(['pass', 'warn', 'fail', 'unknown', 'info'].includes(r.verdict), id);
    assert.equal(typeof r.text, 'string');
    assert.ok(r.text.length > 0, `${id} has a text`);
    assert.equal(typeof r.evidence, 'string');
    const want = id === 'bulk-caching' ? 'info' : id === 'robot-check' ? 'unknown' : 'pass';
    assert.equal(r.verdict, want, `${id}: ${r.text}`);
    if (r.verdict === 'unknown') assert.equal(r.evidence, '', 'nothing to save for an unknown one');
    else assert.ok(r.evidence.length > 0, `${id} has evidence`);
  }
});

test('an id Kinetic does not know is unknown and named, so the page can flag it', () => {
  const r = evaluateCheck('batery-rest', input());
  assert.equal(r.verdict, 'unknown');
  assert.match(r.text, /"batery-rest" is not a Kinetic check/);
});

test('not connected: every check is unknown except no-faults, which keeps the session faults', () => {
  for (const id of AUTO_CHECK_IDS) {
    const r = ev(id, { connected: false });
    if (id === 'no-faults') assert.equal(r.verdict, 'pass');
    else assert.deepEqual(r, { verdict: 'unknown', text: 'Not connected to a robot', evidence: '' }, id);
  }
  const fault = { id: 'f', kind: 'brownout', at: 1, what: 'Control Hub', value: 8.6, message: 'm' };
  assert.equal(ev('no-faults', { connected: false, faults: [fault] }).verdict, 'warn');
});

// ------------------------------------------------------------------------------------------------ battery-rest

test('battery-rest: 12.6 V passes, 12.0 V up to 12.6 V warns, below 12.0 V fails, with two decimals', () => {
  assert.deepEqual(ev('battery-rest', { batteryV: 12.71 }), { verdict: 'pass', text: '12.71 V', evidence: 'Battery at rest: 12.71 V' });
  assert.equal(ev('battery-rest', { batteryV: 12.6 }).verdict, 'pass', '12.6 V is the pass edge');
  assert.equal(ev('battery-rest', { batteryV: 12.59 }).verdict, 'warn');
  const at12 = ev('battery-rest', { batteryV: 12.0 });
  assert.equal(at12.verdict, 'warn', '12.0 V is the warn edge');
  assert.equal(at12.text, '12.00 V, getting low');
  assert.match(at12.evidence, /below 12\.6 V/);
  const low = ev('battery-rest', { batteryV: 11.99 });
  assert.equal(low.verdict, 'fail');
  assert.equal(low.text, '11.99 V, low: charge it', 'the words of the app battery table (BATTERY_TEXT)');
  assert.match(low.evidence, /below 12\.0 V/);
});

test('battery-rest: no reading, a running OpMode, and USB power only', () => {
  assert.deepEqual(ev('battery-rest', { batteryV: null }), { verdict: 'unknown', text: 'No battery reading', evidence: '' });
  assert.equal(ev('battery-rest', { batteryV: undefined }).verdict, 'unknown');
  assert.equal(ev('battery-rest', { batteryV: Number.NaN }).verdict, 'unknown');
  const running = ev('battery-rest', { opModeRunning: true, batteryV: 11.2 });
  assert.equal(running.verdict, 'unknown', 'the battery sags under load: never judged while an OpMode runs');
  assert.match(running.text, /at rest/);
  assert.deepEqual(ev('battery-rest', { batteryV: 0.4 }).verdict, 'fail');
  assert.equal(ev('battery-rest', { batteryV: 0.4 }).text, 'No 12 V battery reading');
  assert.equal(ev('battery-rest', { batteryV: 0.5 }).text, 'No 12 V battery reading', '0.5 V is still USB power only');
  assert.match(ev('battery-rest', { batteryV: 0.5 }).evidence, /USB power only/);
  assert.deepEqual(ev('battery-rest', { batteryV: 0.51 }), { verdict: 'fail', text: '0.51 V, low: charge it', evidence: 'Battery at rest: 0.51 V (below 12.0 V)' });
});

// ------------------------------------------------------------------------------------------------ versions

test('versions: known versions pass with them as evidence; a missing one is unknown', () => {
  assert.deepEqual(ev('versions'), { verdict: 'pass', text: 'SDK 10.1, RC app 10.1', evidence: 'SDK 10.1, RC app 10.1' });
  assert.equal(ev('versions', { robot: { name: 'x', sdk: '10.1' } }).verdict, 'unknown');
  assert.equal(ev('versions', { robot: null }).verdict, 'unknown');
  assert.match(ev('versions', { robot: null }).text, /did not report/);
});

test('versions: the season pack minVersions warn below, and pass at or above with the source', () => {
  const pack = { minVersions: { sdk: '10.1', rcApp: '10.0', rule: 'R0' }, minVersionsSource: 'Rules from a test manual' };
  const ok = ev('versions', pack);
  assert.equal(ok.verdict, 'pass');
  assert.equal(ok.evidence, "SDK 10.1, RC app 10.1; at or above the season pack's minimum. Rules from a test manual");
  const old = ev('versions', { ...pack, robot: { name: 'x', sdk: '10.0.3', rcApp: '9.2' } });
  assert.equal(old.verdict, 'warn');
  assert.equal(old.text, "Below the season pack's minimum: SDK 10.0.3 (needs 10.1) and RC app 9.2 (needs 10.0)");
  assert.equal(old.evidence, `${old.text}. Rules from a test manual`);
  assert.equal(ev('versions', { minVersions: pack.minVersions }).evidence, "SDK 10.1, RC app 10.1; at or above the season pack's minimum", 'no source, no trailing sentence');
  // A below-minimum SDK warns even when the RC app version is missing.
  assert.equal(ev('versions', { ...pack, robot: { name: 'x', sdk: '9.0' } }).verdict, 'warn');
});

test('versions: the pack hub firmware minimum names each hub below it', () => {
  const devices = [CONTROL, hub('Expansion Hub 2', { firmware: '1.8.2' })];
  const r = ev('versions', { devices, minVersions: { hubFirmware: '1.8.4' } });
  assert.equal(r.verdict, 'warn');
  assert.match(r.text, /Control Hub firmware 1\.8\.2 \(needs 1\.8\.4\) and Expansion Hub 2 firmware 1\.8\.2 \(needs 1\.8\.4\)/);
  // unreadable hub firmware: no claim that it is at or above the minimum
  const unread = ev('versions', { devices: [hub('Control Hub', { address: 173, parent: true, firmware: 'unknown' })], minVersions: { hubFirmware: '1.8.2' } });
  assert.equal(unread.verdict, 'pass');
  assert.doesNotMatch(unread.evidence, /at or above/);
});

test('version text compare: two or three parts, missing parts are 0, no version is null', () => {
  assert.deepEqual(versionNumbers('v10.1 (build 3)'), [10, 1]);
  assert.equal(versionNumbers('none'), null);
  assert.equal(compareVersionText('10.1', '10.1.0'), 0);
  assert.ok(compareVersionText('10.0.9', '10.1') < 0);
  assert.ok(compareVersionText('11', '10.9.9') > 0);
  assert.equal(compareVersionText('x', '10.1'), null);
});

// ------------------------------------------------------------------------------------------------ rc-name

test('rc-name: <team>-RC with the team identity number passes', () => {
  assert.deepEqual(ev('rc-name'), { verdict: 'pass', text: '"12345-RC"', evidence: 'Robot Controller name "12345-RC" matches team 12345' });
  // the setting's own normalization: "#12 345" is 12345, and a leading zero is dropped
  assert.equal(ev('rc-name', { team: normalizeTeamIdentity({ number: '#12 345' }) }).verdict, 'pass');
  assert.equal(ev('rc-name', { team: { number: '0412', name: '' }, robot: { name: '412-RC' } }).verdict, 'pass');
  assert.equal(ev('rc-name', { robot: { name: '  12345-RC ' } }).verdict, 'pass', 'surrounding spaces are trimmed');
});

test('rc-name: the team number in another form warns to check the format on Self-Inspect', () => {
  for (const name of ['12345-A-RC', '12345-rc', '12345RC', 'RC-12345', 'Team 12345', '012345-RC']) {
    const r = ev('rc-name', { robot: { name } });
    assert.equal(r.verdict, 'warn', name);
    assert.match(r.text, /check the name format on Self-Inspect/);
    assert.match(r.evidence, /has team 12345, but not in the form "12345-RC"/);
  }
});

test('rc-name: another number or no number fails; no team number or no name is unknown', () => {
  for (const name of ['54321-RC', '123456-RC', '1234-RC', 'DIRECT-ab-RC', 'Robot']) {
    const r = ev('rc-name', { robot: { name } });
    assert.equal(r.verdict, 'fail', name);
    assert.match(r.text, /team number does not match/);
  }
  // a longer number is not cut down to the team's 6 digits
  for (const name of ['1234567-RC', '0001234567-RC']) {
    const r = ev('rc-name', { team: { number: '123456', name: '' }, robot: { name } });
    assert.equal(r.verdict, 'fail', name);
    assert.match(r.text, /team number does not match/);
  }
  const noTeam = ev('rc-name', { team: { number: '', name: 'Robo Rangers' } });
  assert.equal(noTeam.verdict, 'unknown');
  assert.match(noTeam.text, /Settings > Network/);
  assert.equal(ev('rc-name', { team: null }).verdict, 'unknown');
  assert.equal(ev('rc-name', { robot: { sdk: '10.1' } }).verdict, 'unknown');
});

// ------------------------------------------------------------------------------------------------ config-name, device-names

test('config-name: the active configuration name is shown; none is unknown', () => {
  assert.deepEqual(ev('config-name'), { verdict: 'pass', text: '"Robot1"', evidence: 'Active configuration "Robot1"' });
  assert.equal(ev('config-name', { configName: null }).verdict, 'unknown');
  assert.equal(ev('config-name', { configName: '  ' }).verdict, 'unknown');
});

test('device-names: none missing passes; missing names fail with the closest configured name; no list is unknown', () => {
  assert.equal(ev('device-names').text, 'All 2 present');
  const r = ev('device-names', { expectedNames: ['frontLeft', 'FrontRight', 'arm'] });
  assert.equal(r.verdict, 'fail');
  assert.equal(r.text, '2 missing: FrontRight and arm');
  assert.match(r.evidence, /FrontRight \(closest "frontRight", capital letters differ\)/);
  assert.equal(ev('device-names', { expectedNames: [] }).verdict, 'unknown');
  assert.equal(ev('device-names', { expectedNames: null }).verdict, 'unknown');
  assert.equal(ev('device-names', { devices: null, hubs: [] }).verdict, 'unknown');
});

// ------------------------------------------------------------------------------------------------ hubs

test('hubs-responding: every hub reports; a not-responding or silent hub fails by name; sampling off is unknown', () => {
  assert.equal(ev('hubs-responding').text, 'All 2 hubs responding');
  const devices = [CONTROL, EXPANSION];
  const down = ev('hubs-responding', { devices, hubs: hubRows(devices, values({ 'Control Hub': { inputV: 12.8 }, 'Expansion Hub 2': { notResponding: true } })) });
  assert.equal(down.verdict, 'fail');
  assert.equal(down.text, 'Expansion Hub 2 not responding');
  const silent = ev('hubs-responding', { devices, hubs: hubRows(devices, values({ 'Control Hub': { inputV: 12.8 } })) });
  assert.equal(silent.verdict, 'fail');
  assert.equal(silent.text, 'Expansion Hub 2 not reporting');
  const off = ev('hubs-responding', { devices, hubs: hubRows(devices, {}) });
  assert.equal(off.verdict, 'unknown');
  assert.match(off.text, /Read now/);
  assert.equal(ev('hubs-responding', { hubs: [] }).verdict, 'unknown');
});

test('hub-firmware: 1.8.2 or newer on every hub passes; older or different warns; unparsed is unknown', () => {
  assert.deepEqual(ev('hub-firmware'), { verdict: 'pass', text: 'All on 1.8.2', evidence: 'Hub firmware: Control Hub 1.8.2 and Expansion Hub 2 1.8.2' });
  const old = ev('hub-firmware', { devices: [CONTROL, hub('Expansion Hub 2', { firmware: '1.8.1' })] });
  assert.equal(old.verdict, 'warn');
  assert.match(old.text, /^Expansion Hub 2 older than 1\.8\.2/);
  const mixed = ev('hub-firmware', { devices: [CONTROL, hub('Expansion Hub 2', { firmware: 'Maj: 1, Min: 8, Eng: 3' })] });
  assert.equal(mixed.verdict, 'warn');
  assert.match(mixed.text, /different firmware/);
  const unparsed = ev('hub-firmware', { devices: [CONTROL, hub('Expansion Hub 2', { firmware: 'HW: 20, FW: ?' })] });
  assert.equal(unparsed.verdict, 'unknown');
  assert.equal(unparsed.text, 'Hub firmware text not recognized');
  assert.equal(ev('hub-firmware', { devices: [CONTROL, hub('Expansion Hub 2', { firmware: null })] }).text, 'Hub firmware not reported');
  assert.equal(ev('hub-firmware', { devices: [] }).verdict, 'unknown');
  assert.equal(ev('hub-firmware', { devices: [hub('Control Hub', { address: 173, parent: true, firmware: '1.8.2' })] }).text, '1.8.2');
});

test('hub-voltage-match: 0.5 V apart passes, more warns, one hub or a running OpMode is unknown', () => {
  const devices = [CONTROL, EXPANSION];
  const at = (a, b) => ev('hub-voltage-match', { devices, hubs: hubRows(devices, values({ 'Control Hub': { inputV: a }, 'Expansion Hub 2': { inputV: b } })) });
  assert.deepEqual(at(12.7, 12.2), {
    verdict: 'pass',
    text: '0.50 V apart',
    evidence: 'Hub inputs 0.50 V apart (Expansion Hub 2 lowest, Control Hub highest)',
  });
  const over = at(12.7, 12.19);
  assert.equal(over.verdict, 'warn');
  assert.equal(over.text, '0.51 V apart: check the XT30 plug and cable on Expansion Hub 2');
  assert.equal(at(12.7, null).verdict, 'unknown');
  assert.equal(ev('hub-voltage-match', { opModeRunning: true }).verdict, 'unknown');
});

test('hub-warnings: empty passes, warnings warn and are listed, a missing topic is unknown', () => {
  assert.equal(ev('hub-warnings').verdict, 'pass');
  const r = ev('hub-warnings', { hubWarnings: ['Expansion Hub 2 is not responding', ' ', 'Low battery'] });
  assert.equal(r.verdict, 'warn');
  assert.equal(r.text, '2 warnings');
  assert.equal(r.evidence, 'Hub warnings: Expansion Hub 2 is not responding; Low battery');
  assert.equal(ev('hub-warnings', { hubWarnings: undefined }).verdict, 'unknown');
});

test('bulk-caching is information only: it lists the modes per hub', () => {
  assert.deepEqual(ev('bulk-caching'), { verdict: 'info', text: 'AUTO on Control Hub and Expansion Hub 2', evidence: 'Bulk reads: AUTO on Control Hub and Expansion Hub 2' });
  const devices = [CONTROL, EXPANSION];
  const mixed = ev('bulk-caching', { devices, hubs: hubRows(devices, values({ 'Control Hub': { bulkMode: 'manual' }, 'Expansion Hub 2': { bulkMode: 'OFF' } })) });
  assert.equal(mixed.text, 'MANUAL on Control Hub; OFF on Expansion Hub 2');
  assert.equal(ev('bulk-caching', { devices, hubs: hubRows(devices, {}) }).verdict, 'unknown');
});

test('no-faults: none passes; latched faults warn and are listed by their one name', () => {
  assert.deepEqual(ev('no-faults'), { verdict: 'pass', text: 'None this session', evidence: 'No faults this session' });
  const faults = [
    { id: 'a', kind: 'brownout', at: 1, what: 'Control Hub', value: 8.4, message: 'm' },
    { id: 'b', kind: 'testFault', at: 2, what: '', value: 0, message: 'm' },
  ];
  const r = ev('no-faults', { faults });
  assert.equal(r.verdict, 'warn');
  assert.equal(r.text, '2 faults');
  assert.equal(r.evidence, 'Faults this session: Possible brownout: Control Hub; Test stopped');
});

test('robot-check is unknown until the Robot Check lands (item 11 S20)', () => {
  assert.deepEqual(ev('robot-check'), { verdict: 'unknown', text: 'Not run this session', evidence: '' });
});

// ------------------------------------------------------------------------------------------------ robot/nameCheck.ts

test('nameCheck: precedence is your own list, then the tunables, then the code', () => {
  assert.deepEqual(pickExpectedNames(null, ['a'], ['b']), { expected: ['a'], auto: ['a'], autoSource: 'tunables', source: 'tunables' });
  assert.deepEqual(pickExpectedNames(null, [], ['b']), { expected: ['b'], auto: ['b'], autoSource: 'code', source: 'code' });
  assert.deepEqual(pickExpectedNames(null, [], null), { expected: [], auto: [], autoSource: null, source: null });
  assert.deepEqual(pickExpectedNames(['c'], ['a'], ['b']).expected, ['c']);
  assert.equal(pickExpectedNames([], ['a'], null).source, 'custom', 'an empty list of your own still wins');
  assert.equal(EXPECTED_NAMES_KEY, 'kinetic.hw.expected', 'the Hardware page keeps the same saved list');
});

test('nameCheck: present, missing with the closest name, and configured extras', () => {
  const r = checkExpectedNames(['frontLeft', 'backleft', 'arm'], ['frontLeft', 'backLeft', 'imu']);
  assert.deepEqual(r.missing, ['backleft', 'arm']);
  assert.deepEqual(r.extra, ['backLeft', 'imu']);
  assert.equal(r.results[0].present, true);
  assert.equal(r.results[0].close, null);
  assert.equal(r.results[1].close.name, 'backLeft');
  assert.equal(r.results[1].close.hint, 'capital letters differ');
  assert.deepEqual(checkExpectedNames([], []), { results: [], missing: [], extra: [] });
});

test('nameCheck: hardwareMap names in Java and Kotlin, constants with one value, comments skipped', () => {
  const java = [
    'class Drive {',
    '  static final String LIFT = "lift";',
    '  void init() {',
    '    a = hardwareMap.get(DcMotorEx.class, "frontLeft");',
    '    b = hardwareMap.dcMotor.get("arm");',
    '    c = hardwareMap.tryGet(Servo.class, "claw");',
    '    d = hardwareMap.get(DcMotor.class, Names.LIFT);',
    '    // e = hardwareMap.get(DcMotor.class, "old");',
    '    /* f = hardwareMap.get(DcMotor.class, "older"); */',
    '  }',
    '}',
  ].join('\n');
  const kotlin = 'val g = hardwareMap.get(DcMotorEx::class.java, "wrist")\nconst val SAME = "x"';
  const other = 'class A { String SAME = "y"; void f() { hardwareMap.get(Servo.class, SAME); } }';
  assert.deepEqual(deviceNamesInSources([java, kotlin, other, '']), ['arm', 'claw', 'frontLeft', 'lift', 'wrist']);
});

test('nameCheck: the code scan reads TeamCode through the file access it is given and skips build and library folders', async () => {
  const files = {
    '/p/TeamCode/src/A.java': 'x = hardwareMap.get(DcMotor.class, "frontLeft");',
    '/p/TeamCode/build/B.java': 'x = hardwareMap.get(DcMotor.class, "generated");',
    '/p/TeamCode/src/com/kinetic/C.java': 'x = hardwareMap.get(DcMotor.class, "library");',
    '/p/TeamCode/src/D.kt': 'val y = hardwareMap.get(Servo::class.java, "claw")',
  };
  const fsStub = {
    exists: async (p) => p === '/p/TeamCode',
    findFiles: async (dir, pattern) => Object.keys(files).filter((f) => f.startsWith(dir) && f.endsWith(pattern.slice(1))),
    readText: async (p) => files[p],
  };
  assert.deepEqual(await scanCodeDeviceNames('/p', fsStub), { names: ['claw', 'frontLeft'], files: 2 });
});

test('the Hardware page imports the name check instead of keeping its own copy', () => {
  const src = read('src/pages/HardwarePage.tsx');
  assert.match(src, /import \{ checkExpectedNames, EXPECTED_NAMES_KEY, pickExpectedNames, scanCodeDeviceNames \} from '\.\.\/robot\/nameCheck';/);
  assert.doesNotMatch(src, /const HW_CALL/);
  assert.doesNotMatch(src, /closestName\(/);
  assert.match(src, /scanCodeDeviceNames\(projectDir, native\.fs\)/);
});
