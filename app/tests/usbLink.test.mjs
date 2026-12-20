// The USB robot link and the two-networks help (Settings > Network > Connect over): the URL mapping helper
// (robot/link.ts routeRobot, robotUrlVia), the choice of route (Automatic with 0, 1, and 2 devices), the device pick
// (shared/ipc.ts), the forward bookkeeping (electron/lib/usbForwards.ts: parse adb forward --list, keep, create, and
// remove only Kinetic's own), and the adapter finder with fake interfaces.  No adb runs here: every adb answer is text.
// Plus source checks that the main process sends only host-side adb commands and that every robot URL builder goes
// through the helper.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  autoNeedsStatus,
  chooseLink,
  findRobotAdapter,
  linkWord,
  NOT_ON_ROBOT_NETWORK,
  robotNetworkText,
  robotUrlVia,
  routeRobot,
  ROBOT_WEB_PORTS,
  USB_BROWSER_TEXT,
  usbForwardPorts,
  usbLinkTip,
  wifiFailureHint,
} from '../src/robot/link.ts';
import { isControlHub, pickUsbDevice, usbDeviceLabel, usbPickErrorText } from '../shared/ipc.ts';
import {
  adbModelName,
  ipv4Adapters,
  ownForwardsToRemove,
  parseForwardList,
  parseForwardPort,
  parseUsbDevices,
  planForwards,
  readSavedForwards,
} from '../electron/lib/usbForwards.ts';
import { adbHelpText } from '../electron/lib/toolPaths.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const hub = (serial, state = 'device') => ({ serial, state, model: 'REV Control Hub', transport: 'usb', controlHub: true });
const phone = (serial, state = 'device') => ({ serial, state, model: 'Moto G', transport: 'usb', controlHub: false });
const status = (devices, adb = 'C:/sdk/platform-tools/adb.exe') => ({ adb, adbHelp: 'help', devices });
const USB = { kind: 'usb', serial: 'CH1', model: 'REV Control Hub', ports: { 5810: 53001, 5812: 53002, 8080: 53003 } };

// ---------------------------------------------------------------------------------------- the URL mapping helper

test('routeRobot: Wi-Fi keeps the address; USB maps a forwarded port to 127.0.0.1', () => {
  assert.deepEqual(routeRobot(null, '192.168.43.1', 5810), { host: '192.168.43.1', port: 5810, usb: false });
  assert.deepEqual(routeRobot({ kind: 'wifi' }, '192.168.43.1', 8080), { host: '192.168.43.1', port: 8080, usb: false });
  assert.deepEqual(routeRobot(USB, '192.168.43.1', 5810), { host: '127.0.0.1', port: 53001, usb: true });
  assert.deepEqual(routeRobot(USB, '192.168.43.1', 8080), { host: '127.0.0.1', port: 53003, usb: true });
  // a port with no forward yet: the robot address until the forward exists
  assert.deepEqual(routeRobot(USB, '192.168.43.1', 5801), { host: '192.168.43.1', port: 5801, usb: false });
});

test('robotUrlVia: scheme, path, and IPv6 brackets', () => {
  assert.equal(robotUrlVia(USB, '192.168.43.1', 5810, '/ws', 'ws'), 'ws://127.0.0.1:53001/ws');
  assert.equal(robotUrlVia({ kind: 'wifi' }, '192.168.43.1', 5810, '/ws', 'ws'), 'ws://192.168.43.1:5810/ws');
  assert.equal(robotUrlVia(USB, '192.168.43.1', 8080), 'http://127.0.0.1:53003/');
  assert.equal(robotUrlVia(null, 'robot.local', 8080, 'dash'), 'http://robot.local:8080/dash');
  assert.equal(robotUrlVia(null, 'fe80::1', 5810, '/api/x'), 'http://[fe80::1]:5810/api/x');
  assert.equal(robotUrlVia(null, '[fe80::1]', 5810, '/'), 'http://[fe80::1]:5810/');
});

test('usbForwardPorts: the server ports first, then every robot web app port, each once', () => {
  assert.deepEqual(usbForwardPorts([5810, 5812]), [5810, 5812, 8080, 5800, 5801, 8001, 10158, 12649]);
  assert.deepEqual(usbForwardPorts([8080]), [8080, 5800, 5801, 8001, 10158, 12649]);
  for (const p of [8080, 5800, 5801]) assert.ok(ROBOT_WEB_PORTS.includes(p), `${p} is forwarded`);
});

test('labels: USB word and tooltip name the device', () => {
  assert.equal(linkWord(USB), 'USB');
  assert.equal(linkWord({ kind: 'wifi' }), null);
  assert.equal(linkWord(null), null);
  assert.equal(usbLinkTip(USB), 'over USB (REV Control Hub, serial CH1)');
  assert.equal(usbLinkTip({ kind: 'usb', serial: 'X9', ports: {} }), 'over USB (serial X9)');
  assert.equal(usbDeviceLabel({ serial: 'X9' }), 'Serial X9');
  assert.equal(usbDeviceLabel({ serial: 'X9', model: 'REV Control Hub' }), 'REV Control Hub (serial X9)');
});

// ---------------------------------------------------------------------------------------- the mode choice

test('chooseLink Automatic: 0 devices -> Wi-Fi, 1 Control Hub -> USB, 2 Control Hubs -> Wi-Fi', () => {
  const host = '192.168.43.1';
  assert.deepEqual(chooseLink('auto', { desktop: true, host, status: status([]) }), { kind: 'wifi' });
  assert.deepEqual(chooseLink('auto', { desktop: true, host, status: status([hub('CH1')]) }), { kind: 'usb', serial: 'CH1', hubOnly: true });
  assert.deepEqual(chooseLink('auto', { desktop: true, host, status: status([hub('CH1'), hub('CH2')]) }), { kind: 'wifi' });
});

test('chooseLink Automatic: only a ready Control Hub counts; no adb, the simulator, and the browser use Wi-Fi', () => {
  const host = '192.168.43.1';
  // a phone alone, or a hub still starting, is not picked automatically
  assert.deepEqual(chooseLink('auto', { desktop: true, host, status: status([phone('P1')]) }), { kind: 'wifi' });
  assert.deepEqual(chooseLink('auto', { desktop: true, host, status: status([hub('CH1', 'offline')]) }), { kind: 'wifi' });
  // one hub plus a phone: the hub
  assert.deepEqual(chooseLink('auto', { desktop: true, host, status: status([phone('P1'), hub('CH1')]) }), { kind: 'usb', serial: 'CH1', hubOnly: true });
  assert.deepEqual(chooseLink('auto', { desktop: true, host, status: status([hub('CH1')], null) }), { kind: 'wifi' });
  assert.deepEqual(chooseLink('auto', { desktop: true, host, status: null }), { kind: 'wifi' });
  assert.deepEqual(chooseLink('auto', { desktop: true, host: 'localhost', status: status([hub('CH1')]) }), { kind: 'wifi' });
  assert.deepEqual(chooseLink('auto', { desktop: false, host, status: status([hub('CH1')]) }), { kind: 'wifi' });
  assert.equal(autoNeedsStatus('auto', true, host), true);
  assert.equal(autoNeedsStatus('auto', true, '127.0.0.1'), false);
  assert.equal(autoNeedsStatus('auto', false, host), false);
  assert.equal(autoNeedsStatus('usb', true, host), false);
});

test('chooseLink Wi-Fi and USB cable; USB in the browser build says why', () => {
  assert.deepEqual(chooseLink('wifi', { desktop: true, host: '192.168.43.1', status: status([hub('CH1')]) }), { kind: 'wifi' });
  assert.deepEqual(chooseLink('usb', { desktop: true, host: '192.168.43.1' }), { kind: 'usb', serial: null, hubOnly: false });
  assert.deepEqual(chooseLink('usb', { desktop: true, host: '192.168.43.1', serial: 'P1' }), { kind: 'usb', serial: 'P1', hubOnly: false });
  assert.deepEqual(chooseLink('usb', { desktop: false, host: '192.168.43.1' }), { kind: 'error', message: USB_BROWSER_TEXT });
  assert.match(USB_BROWSER_TEXT, /desktop app/);
});

test('pickUsbDevice: by serial, the one hub, the only device, and every reason for none', () => {
  assert.equal(pickUsbDevice([hub('CH1')], null, true).device.serial, 'CH1');
  assert.equal(pickUsbDevice([hub('CH1'), hub('CH2')], null, true).error, 'several');
  assert.equal(pickUsbDevice([hub('CH1'), hub('CH2')], 'CH2', false).device.serial, 'CH2');
  assert.equal(pickUsbDevice([phone('P1')], null, true).error, 'none');
  assert.equal(pickUsbDevice([phone('P1')], null, false).device.serial, 'P1');
  assert.equal(pickUsbDevice([phone('P1'), phone('P2')], null, false).error, 'several');
  assert.equal(pickUsbDevice([], null, false).error, 'none');
  assert.equal(pickUsbDevice([hub('CH1')], 'CH9', false).error, 'missing');
  assert.equal(pickUsbDevice([phone('P1', 'unauthorized')], 'P1', false).error, 'unauthorized');
  assert.equal(pickUsbDevice([phone('P1', 'unauthorized')], null, false).error, 'unauthorized');
  assert.equal(pickUsbDevice([hub('CH1', 'offline')], null, false).error, 'offline');
  // a Wi-Fi adb device is never a USB link
  assert.equal(pickUsbDevice([{ ...hub('192.168.43.1:5555'), transport: 'wifi' }], null, false).error, 'none');
  for (const e of ['none', 'several', 'missing', 'unauthorized', 'offline']) {
    const t = usbPickErrorText(e, 'CH9');
    assert.match(t, /^[A-Z].*\.$/, `${e}: one or more sentences`);
    assert.doesNotMatch(t, /\s{2}/);
  }
  assert.match(usbPickErrorText('missing', 'CH9'), /CH9 is not plugged in/);
  assert.match(usbPickErrorText('missing'), /^The USB device is not plugged in/);
});

test('isControlHub: by model or product', () => {
  assert.equal(isControlHub({ model: 'REV Control Hub' }), true);
  assert.equal(isControlHub({ model: 'Control Hub v1.0' }), true);
  assert.equal(isControlHub({ product: 'rev_ch' }), true);
  assert.equal(isControlHub({ model: 'Moto G', product: 'rhode' }), false);
  assert.equal(isControlHub({}), false);
});

// What every REV Control Hub v1.0 reports (generic to the hub model, not any team's robot); the serial is made up.
const REAL_HUB_LINE = 'A1B2C3D4E5              device usb:1-4 product:ch_v1_box model:Control_Hub_v1_0 device:rk3328_box transport_id:7';

test('isControlHub: the REV Control Hub v1.0 line (product ch_v1_box, model Control_Hub_v1_0)', () => {
  assert.equal(isControlHub({ model: 'Control_Hub_v1_0', product: 'ch_v1_box' }), true);
  assert.equal(isControlHub({ model: 'Control Hub v1.0' }), true, 'the model alone');
  assert.equal(isControlHub({ product: 'ch_v1_box' }), true, 'the product alone');
  assert.equal(isControlHub({ product: 'ch_v2_box' }), true, 'a later hub version');
  assert.equal(isControlHub({ product: 'rk3328_box' }), false, 'the chip name is not a Control Hub');
  assert.equal(isControlHub({ model: 'Pixel 7', product: 'panther' }), false);
  assert.equal(isControlHub({ product: 'chiron' }), false, 'a product that only starts with ch');
});

test('parseUsbDevices: the real Control Hub v1.0 line is a ready Control Hub, and Automatic picks it', () => {
  const text = ['List of devices attached', REAL_HUB_LINE, ''].join('\r\n');
  const devices = parseUsbDevices(text);
  assert.deepEqual(devices, [{ serial: 'A1B2C3D4E5', state: 'device', model: 'Control Hub v1.0', transport: 'usb', controlHub: true }]);
  assert.deepEqual(chooseLink('auto', { desktop: true, host: '192.168.43.1', status: status(devices) }), { kind: 'usb', serial: 'A1B2C3D4E5', hubOnly: true });
  assert.equal(pickUsbDevice(devices, null, true).device?.serial, 'A1B2C3D4E5');
  assert.equal(usbDeviceLabel(devices[0]), 'Control Hub v1.0 (serial A1B2C3D4E5)');
  // with a tab after the serial, as some adb versions print it
  assert.equal(parseUsbDevices(REAL_HUB_LINE.replace(/ {2,}/, '\t'))[0].controlHub, true);
});

test('adbModelName: underscores become spaces, and a trailing _v1_0 becomes v1.0', () => {
  assert.equal(adbModelName('Control_Hub_v1_0'), 'Control Hub v1.0');
  assert.equal(adbModelName('REV_Control_Hub'), 'REV Control Hub');
  assert.equal(adbModelName('Pixel_7'), 'Pixel 7');
});

// ---------------------------------------------------------------------------------------- forward bookkeeping

test('parseUsbDevices: USB devices only, with model, product, and the Control Hub flag', () => {
  const text = [
    'List of devices attached',
    '* daemon started successfully',
    'ABC123                 device usb:1-1 product:rev_ch model:REV_Control_Hub device:ch transport_id:2',
    'PHONE9                 unauthorized usb:1-2 transport_id:4',
    '192.168.43.1:5555      device product:rev_ch model:REV_Control_Hub device:ch transport_id:3',
    'adb-XYZ._adb-tls-connect._tcp device product:p model:Pixel transport_id:5',
    '',
  ].join('\r\n');
  assert.deepEqual(parseUsbDevices(text), [
    { serial: 'ABC123', state: 'device', model: 'REV Control Hub', transport: 'usb', controlHub: true },
    { serial: 'PHONE9', state: 'unauthorized', model: undefined, transport: 'usb', controlHub: false },
  ]);
});

test('parseForwardList: tcp forwards only', () => {
  const text = ['ABC123 tcp:53001 tcp:5810', 'ABC123 tcp:53003 tcp:8080', 'OTHER tcp:6000 localabstract:chrome_devtools_remote', 'emulator-5554 tcp:8700 jdwp:1234', 'junk', ''].join('\n');
  assert.deepEqual(parseForwardList(text), [
    { serial: 'ABC123', local: 53001, remote: 5810 },
    { serial: 'ABC123', local: 53003, remote: 8080 },
  ]);
  assert.deepEqual(parseForwardList(''), []);
});

test('parseForwardPort: the port adb forward tcp:0 printed', () => {
  assert.equal(parseForwardPort('53121\n'), 53121);
  assert.equal(parseForwardPort('53121\r\n'), 53121);
  assert.equal(parseForwardPort(''), null);
  assert.equal(parseForwardPort('error: device offline'), null);
  assert.equal(parseForwardPort('99999'), null);
});

test('planForwards: keeps live own forwards, creates the missing ports, removes only own forwards to another device', () => {
  const ours = [
    { serial: 'CH1', local: 53001, remote: 5810 },
    { serial: 'CH1', local: 53002, remote: 5812 },
    { serial: 'OLD', local: 53009, remote: 5810 },
  ];
  // 5812's forward is gone (adb dropped it); another program forwards 5810 of CH1 too
  const listed = [
    { serial: 'CH1', local: 53001, remote: 5810 },
    { serial: 'OLD', local: 53009, remote: 5810 },
    { serial: 'CH1', local: 40000, remote: 5810 },
  ];
  const plan = planForwards(ours, listed, 'CH1', [5810, 5812, 8080, 5810]);
  assert.deepEqual(plan.keep, [{ serial: 'CH1', local: 53001, remote: 5810 }]);
  assert.deepEqual(plan.create, [5812, 8080]);
  assert.deepEqual(plan.remove, [{ serial: 'OLD', local: 53009, remote: 5810 }], "never the other program's tcp:40000");
});

test('planForwards: after an unplug nothing is listed, so every port is created again and nothing is removed', () => {
  const ours = [{ serial: 'CH1', local: 53001, remote: 5810 }];
  const plan = planForwards(ours, [], 'CH1', [5810, 8080]);
  assert.deepEqual(plan, { keep: [], create: [5810, 8080], remove: [] });
  // bad ports are dropped
  assert.deepEqual(planForwards([], [], 'CH1', [0, 70000, 5810.5, 5810]).create, [5810]);
});

test('planForwards: a second own forward of the same port (a crashed run) is removed', () => {
  const ours = [
    { serial: 'CH1', local: 53001, remote: 5810 },
    { serial: 'CH1', local: 53100, remote: 5810 },
  ];
  const plan = planForwards(ours, ours, 'CH1', [5810]);
  assert.deepEqual(plan.keep, [ours[0]]);
  assert.deepEqual(plan.create, []);
  assert.deepEqual(plan.remove, [ours[1]]);
});

test('ownForwardsToRemove: only own forwards that adb still lists', () => {
  const ours = [
    { serial: 'CH1', local: 53001, remote: 5810 },
    { serial: 'CH1', local: 53002, remote: 5812 },
  ];
  const listed = parseForwardList('CH1 tcp:53001 tcp:5810\nCH1 tcp:8888 tcp:8080\n');
  assert.deepEqual(ownForwardsToRemove(ours, listed), [ours[0]]);
  assert.deepEqual(ownForwardsToRemove([], listed), []);
});

test('readSavedForwards: keeps only well-formed records', () => {
  assert.deepEqual(readSavedForwards([{ serial: 'CH1', local: 1, remote: 2 }, { serial: '-rf', local: 1, remote: 2 }, { serial: 'x' }, null, 5]), [
    { serial: 'CH1', local: 1, remote: 2 },
  ]);
  assert.deepEqual(readSavedForwards({}), []);
});

// ---------------------------------------------------------------------------------------- the adapter finder

const IFACES = {
  'Wi-Fi': [
    { address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false },
    { address: '10.0.0.23', netmask: '255.255.255.0', family: 'IPv4', internal: false },
  ],
  'Wi-Fi 2': [{ address: '192.168.43.5', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
  'Loopback Pseudo-Interface 1': [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
  Old: [{ address: '192.168.49.20', netmask: '255.255.255.0', family: 4, internal: false }],
  Empty: undefined,
};

test('ipv4Adapters: IPv4 addresses with their adapter names (Node 18 numeric family too)', () => {
  assert.deepEqual(ipv4Adapters(IFACES), [
    { name: 'Wi-Fi', address: '10.0.0.23', netmask: '255.255.255.0', internal: false },
    { name: 'Wi-Fi 2', address: '192.168.43.5', netmask: '255.255.255.0', internal: false },
    { name: 'Loopback Pseudo-Interface 1', address: '127.0.0.1', netmask: '255.0.0.0', internal: true },
    { name: 'Old', address: '192.168.49.20', netmask: '255.255.255.0', internal: false },
  ]);
});

test('findRobotAdapter: the adapter on the robot subnet, none, or unknown for a name or this laptop', () => {
  const list = ipv4Adapters(IFACES);
  assert.equal(findRobotAdapter(list, '192.168.43.1').name, 'Wi-Fi 2');
  assert.equal(findRobotAdapter(list, '192.168.49.1').name, 'Old');
  assert.equal(findRobotAdapter(list.filter((a) => a.name !== 'Wi-Fi 2'), '192.168.43.1'), null);
  assert.equal(findRobotAdapter(list, 'robot.local'), 'unknown');
  assert.equal(findRobotAdapter(list, 'localhost'), 'unknown');
  assert.equal(findRobotAdapter(list, '127.0.0.1'), 'unknown');
  assert.equal(findRobotAdapter(list, '300.1.1.1'), 'unknown');
  // a /16 home network that also covers the robot address counts (Windows routes it there too)
  assert.equal(findRobotAdapter([{ name: 'Home', address: '192.168.1.4', netmask: '255.255.0.0', internal: false }], '192.168.43.1').name, 'Home');
  // the loopback adapter never counts
  assert.equal(findRobotAdapter([{ name: 'lo', address: '127.0.0.1', netmask: '255.0.0.0', internal: true }], '127.0.0.5'), 'unknown');
});

test('robotNetworkText and wifiFailureHint: the Settings line and the failure sentence', () => {
  const list = ipv4Adapters(IFACES);
  assert.equal(robotNetworkText(list, '192.168.43.1'), 'Robot network: Wi-Fi 2 (192.168.43.5)');
  assert.equal(robotNetworkText([], '192.168.43.1'), NOT_ON_ROBOT_NETWORK);
  assert.equal(NOT_ON_ROBOT_NETWORK, 'This laptop is not on the robot network: connect over USB, or add a second Wi-Fi adapter.');
  assert.match(robotNetworkText(list, 'localhost'), /this laptop/);
  assert.match(robotNetworkText(list, 'robot.local'), /IP address/);
  assert.equal(wifiFailureHint([], '192.168.43.1'), 'This laptop is not on the robot network: connect over USB, or add a second Wi-Fi adapter (Settings > Network > Connect over).');
  assert.match(wifiFailureHint(list, '192.168.43.1'), /^This laptop is on the robot network \(Wi-Fi 2, 192\.168\.43\.5\)/);
  assert.equal(wifiFailureHint(list, 'robot.local'), null);
});

test('adbHelpText: where Kinetic looks, per platform', () => {
  assert.match(adbHelpText('win32'), /%LOCALAPPDATA%\\Android\\Sdk/);
  assert.match(adbHelpText('darwin'), /brew install --cask android-platform-tools/);
  assert.match(adbHelpText('linux'), /~\/Android\/Sdk/);
  for (const p of ['win32', 'darwin', 'linux']) assert.match(adbHelpText(p), /then on PATH/);
});

// ---------------------------------------------------------------------------------------- source checks

test('the USB link sends only host-side adb commands (nothing changes on the robot)', () => {
  const src = read('../electron/ipc/usbLink.ts');
  const calls = [...src.matchAll(/\[(?:'-s', [a-zA-Z.]+, )?'([a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(calls.length >= 4, 'adb calls found');
  for (const c of calls) assert.ok(['devices', 'forward'].includes(c), `adb ${c} is not allowed in usbLink.ts`);
  assert.doesNotMatch(src, /'(install|shell|reboot|push|uninstall|root|remount|tcpip)'/);
  // reverse forwards and forward --remove-all would touch other programs' forwards
  assert.doesNotMatch(src, /remove-all|'reverse'/);
});

test('every robot URL builder goes through the route helper', () => {
  const store = read('../src/robot/store.ts');
  // The store builds the socket URL on the route; the transport (robot/transport/kinetic.ts, plan item 12 P1) opens it.
  assert.match(store, /url: \(p\) => robotUrlVia\(get\(\)\.link, h, p, '\/ws', 'ws'\)/);
  assert.match(read('../src/robot/transport/kinetic.ts'), /new WebSocket\(target\.url\(p\)\)/);
  assert.match(store, /fetch\(robotUrlVia\(link, h, RC_CONSOLE_PORT, '\/'\)/);
  for (const f of ['../src/pages/IntegrationsPage.tsx', '../src/pages/vision/LimelightCard.tsx', '../src/widgets/special/CameraWidget.tsx']) {
    assert.doesNotMatch(read(f), /`https?:\/\/\$\{h(ost)?\}:/, `${f} builds a robot URL by hand`);
  }
});

test('competition mode: connect() returns before any route or adb call, and turning it on removes the forwards', () => {
  const store = read('../src/robot/store.ts');
  const connect = store.slice(store.indexOf('    connect(host, port) {'), store.indexOf('    setServerConfig(cfg) {'));
  assert.ok(connect.indexOf('if (get().competitionLocal) {') < connect.indexOf('startLink(h, ports)'));
  const comp = store.slice(store.indexOf('    setCompetitionLocal(on) {'), store.indexOf('// ----', store.indexOf('    setCompetitionLocal(on) {')));
  assert.match(comp, /usbBridge\.close\(\)/);
  assert.match(store, /const stale = \(\) => gen !== linkGen \|\| replayActive \|\| get\(\)\.competitionLocal;/);
});
