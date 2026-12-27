// The robot store over a USB cable (Settings > Network > Connect over; src/robot/store.ts with src/robot/link.ts),
// bundled with esbuild into a fresh OS temp folder and run against a fake WebSocket and a fake main-process bridge
// (window.kineticNative): no adb runs.  Automatic with one Control Hub connects to ws://127.0.0.1:<forwarded port>/ws,
// with none it uses the robot address; USB cable without a device says why and finds the device after a replug;
// leaving USB removes Kinetic's forwards; competition mode makes no bridge call; the browser build says USB is not
// available; and robotUrl, robotEndpoint, and routeRobotUrl map robot ports to the forwards.  Nothing is written inside
// the repository.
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

let tmp;
let bundle;
const storage = new Map();
const sockets = [];
/** Every bridge call: [channel, ...args]. */
const calls = [];
/** What the fake main process answers: devices for status(), and open()'s result or error. */
let fake;

class FakeWebSocket {
  static OPEN = 1;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    sockets.push(this);
  }
  send(d) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  fail() {
    this.readyState = 3;
    this.onerror?.();
    this.onclose?.();
  }
}

const bridge = {
  invoke(channel, ...args) {
    calls.push([channel, ...args]);
    switch (channel) {
      case 'usbLink.status':
        return Promise.resolve({ adb: 'adb', adbHelp: 'help', devices: fake.devices });
      case 'usbLink.open': {
        if (fake.openError) return Promise.reject(new Error(`Error invoking remote method 'usbLink.open': Error: ${fake.openError}`));
        const [serial, ports] = args;
        const s = serial ?? fake.devices[0]?.serial;
        return Promise.resolve({ serial: s, model: 'REV Control Hub', ports: Object.fromEntries(ports.map((p) => [p, 50000 + (p % 10000)])) });
      }
      case 'usbLink.close':
        return Promise.resolve();
      case 'usbLink.adapters':
        return Promise.resolve(fake.adapters ?? []);
      default:
        return Promise.reject(new Error(`unexpected ${channel}`));
    }
  },
};

function installStandIns() {
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
    key: (i) => [...storage.keys()][i] ?? null,
    get length() {
      return storage.size;
    },
  };
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-usblink-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `export { useRobot } from ${src('src/robot/store.ts')}; export { robotUrl, robotEndpoint, robotEndpointAt, robotServerEndpoint, routeRobotUrl, robotHttpUrl } from ${src('src/robot/robotUrls.ts')};`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'usblink.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'toast-stub',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export function notify() { return 0; } export function notifyError() {}', loader: 'js' }));
        },
      },
    ],
  });
  installStandIns();
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  delete globalThis.kineticNative;
});

/** A fresh store with localStorage `ls`; `desktop` puts the fake bridge in place. */
function fresh(ls = {}, desktop = true) {
  storage.clear();
  for (const [k, v] of Object.entries(ls)) storage.set(k, JSON.stringify(v));
  sockets.length = 0;
  calls.length = 0;
  fake = { devices: [], openError: null };
  if (desktop) globalThis.kineticNative = bridge;
  else delete globalThis.kineticNative;
  const req = createRequire(import.meta.url);
  delete req.cache[req.resolve(bundle)];
  return req(bundle);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms = 4000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(10);
  }
};
const hub = (serial) => ({ serial, state: 'device', model: 'REV Control Hub', transport: 'usb', controlHub: true });
const hello = { t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 1000, robot: { name: 'Test robot' }, build: null, cameras: [], features: {} };

test('Automatic with one Control Hub: forwards the robot ports and connects to 127.0.0.1', async () => {
  const M = fresh();
  fake.devices = [hub('CH1')];
  M.useRobot.getState().connect('192.168.43.1', null);
  await until(() => sockets.length === 1);
  assert.equal(sockets[0].url, 'ws://127.0.0.1:55810/ws');
  const open = calls.find((c) => c[0] === 'usbLink.open');
  assert.deepEqual(open, ['usbLink.open', 'CH1', [5810, 5812, 8080, 5800, 5801, 8001, 10158, 12649], true]);
  sockets[0].open();
  sockets[0].receive(hello);
  const s = M.useRobot.getState();
  assert.equal(s.status, 'connected');
  assert.equal(s.link.kind, 'usb');
  assert.equal(s.host, '192.168.43.1', 'the Wi-Fi address is kept');
  // every robot URL goes through the forwards
  assert.equal(M.robotUrl(8080), 'http://127.0.0.1:58080/');
  assert.equal(M.robotUrl(5801, '/pipeline'), 'http://127.0.0.1:55801/pipeline');
  assert.deepEqual(M.robotEndpoint(10158), { host: '127.0.0.1', port: 50158 });
  assert.equal(M.robotHttpUrl('/api/source.zip'), 'http://127.0.0.1:55810/api/source.zip');
  assert.equal(M.routeRobotUrl('http://192.168.43.1:5800/stream.mjpg?x=1'), 'http://127.0.0.1:55800/stream.mjpg?x=1');
  assert.equal(M.routeRobotUrl('http://example.com:5800/'), 'http://example.com:5800/', 'other hosts stay');
  // main-process downloads and Drive Tuning's tools: the forwards, and the RC console on the same host
  assert.deepEqual(M.robotServerEndpoint(), { host: '127.0.0.1', port: 55810, rcPort: 58080 });
  assert.deepEqual(M.robotEndpointAt(' 192.168.43.1 ', 8080), { host: '127.0.0.1', port: 58080 });
  assert.deepEqual(M.robotEndpointAt('192.168.43.1', 12649), { host: '127.0.0.1', port: 52649 });
  assert.deepEqual(M.robotEndpointAt('10.0.0.9', 8080), { host: '10.0.0.9', port: 8080 }, 'another typed address is used as typed');
  // a port with no forward yet gets one, and the URL follows once it exists
  assert.equal(M.robotUrl(8081), 'http://192.168.43.1:8081/');
  await until(() => calls.some((c) => c[0] === 'usbLink.open' && c[2].length === 1 && c[2][0] === 8081));
  await until(() => M.useRobot.getState().link.ports[8081] != null);
  assert.equal(M.robotUrl(8081), 'http://127.0.0.1:58081/');
  M.useRobot.getState().disconnect();
});

test('Automatic with no device, or two Control Hubs: the robot address over Wi-Fi', async () => {
  for (const devices of [[], [hub('CH1'), hub('CH2')]]) {
    const M = fresh();
    fake.devices = devices;
    M.useRobot.getState().connect('192.168.43.1', null);
    await until(() => sockets.length === 1);
    assert.equal(sockets[0].url, 'ws://192.168.43.1:5810/ws');
    assert.equal(calls.filter((c) => c[0] === 'usbLink.open').length, 0);
    assert.deepEqual(M.useRobot.getState().link, { kind: 'wifi' });
    assert.equal(M.robotUrl(8080), 'http://192.168.43.1:8080/');
    assert.deepEqual(M.robotServerEndpoint(), { host: '192.168.43.1', port: 5810, rcPort: 8080 });
    assert.deepEqual(M.robotEndpointAt('192.168.43.1', 10158), { host: '192.168.43.1', port: 10158 });
    M.useRobot.getState().disconnect();
  }
});

test('robotServerEndpoint over USB skips the RC console check when 8080 has no forward yet', () => {
  const M = fresh();
  const s = { host: '192.168.43.1', port: 5810, link: { kind: 'usb', serial: 'CH1', ports: { 5810: 55810 } } };
  assert.deepEqual(M.robotServerEndpoint(s), { host: '127.0.0.1', port: 55810, rcPort: 0 });
});

test('Automatic with the simulator address never asks adb', () => {
  const M = fresh();
  fake.devices = [hub('CH1')];
  M.useRobot.getState().connect('localhost', null);
  assert.equal(sockets.length, 1, 'opened at once');
  assert.equal(sockets[0].url, 'ws://localhost:5810/ws');
  assert.equal(calls.length, 0);
  M.useRobot.getState().disconnect();
});

test('USB cable with no device: says why, then connects after the cable is plugged in again', async () => {
  const M = fresh({ 'kinetic.connection': { host: '192.168.43.1', port: 5810, auto: true, over: 'usb', serial: null } });
  assert.equal(M.useRobot.getState().connectOver, 'usb');
  fake.openError = 'No robot is plugged into this laptop by USB.';
  M.useRobot.getState().connect();
  await until(() => M.useRobot.getState().status === 'reconnecting');
  assert.equal(M.useRobot.getState().lastError, 'No robot is plugged into this laptop by USB.', "Electron's prefix is gone");
  assert.equal(sockets.length, 0);
  // the cable goes back in: the reconnect loop finds it
  fake.openError = null;
  fake.devices = [hub('CH1')];
  await until(() => sockets.length === 1, 4000);
  assert.equal(sockets[0].url, 'ws://127.0.0.1:55810/ws');
  // unplugged while connected: the socket drops and the next attempt sets the forwards up again
  sockets[0].open();
  sockets[0].receive(hello);
  sockets[0].fail();
  await until(() => sockets.length === 2, 4000);
  assert.equal(calls.filter((c) => c[0] === 'usbLink.open').length >= 3, true);
  M.useRobot.getState().disconnect();
});

test('Connect over is saved; leaving USB removes the forwards and reconnects over Wi-Fi', async () => {
  const M = fresh();
  M.useRobot.getState().setConnectOver('usb', 'CH1');
  let saved = JSON.parse(storage.get('kinetic.connection'));
  assert.equal(saved.over, 'usb');
  assert.equal(saved.serial, 'CH1');
  fake.devices = [hub('CH1')];
  M.useRobot.getState().connect('192.168.43.1', null);
  await until(() => sockets.length === 1);
  assert.deepEqual(calls.find((c) => c[0] === 'usbLink.open').slice(1, 2), ['CH1']);
  sockets[0].open();
  sockets[0].receive(hello);
  M.useRobot.getState().setConnectOver('wifi');
  assert.ok(calls.some((c) => c[0] === 'usbLink.close'));
  await until(() => sockets.length === 2);
  assert.equal(sockets[1].url, 'ws://192.168.43.1:5810/ws');
  saved = JSON.parse(storage.get('kinetic.connection'));
  assert.equal(saved.over, 'wifi');
  M.useRobot.getState().disconnect();
});

test('competition mode: no bridge call and no socket, and turning it on removes the forwards', async () => {
  let M = fresh({ 'kinetic.appSettings': { competitionMode: true } });
  fake.devices = [hub('CH1')];
  M.useRobot.getState().connect('192.168.43.1', null);
  M.useRobot.getState().setConnectOver('usb');
  await wait(300);
  assert.equal(calls.length, 0);
  assert.equal(sockets.length, 0);

  M = fresh();
  fake.devices = [hub('CH1')];
  M.useRobot.getState().connect('192.168.43.1', null);
  await until(() => sockets.length === 1);
  sockets[0].open();
  sockets[0].receive(hello);
  calls.length = 0;
  M.useRobot.getState().setCompetitionLocal(true);
  assert.deepEqual(calls.map((c) => c[0]), ['usbLink.close']);
  assert.equal(M.useRobot.getState().link, null);
  await wait(2000);
  assert.equal(sockets.length, 1, 'no reconnect');
});

test('the browser build: USB cable says it needs the desktop app; Automatic uses Wi-Fi', () => {
  let M = fresh({ 'kinetic.connection': { host: '192.168.43.1', port: 5810, auto: true, over: 'usb' } }, false);
  M.useRobot.getState().connect();
  assert.equal(sockets.length, 0);
  assert.match(M.useRobot.getState().lastError, /needs the Kinetic desktop app/);
  M.useRobot.getState().disconnect();
  M = fresh({}, false);
  M.useRobot.getState().connect('192.168.43.1', null);
  assert.equal(sockets[0].url, 'ws://192.168.43.1:5810/ws');
  M.useRobot.getState().disconnect();
});

test('Wi-Fi failure: the message says the laptop is not on the robot network', async () => {
  const M = fresh({ 'kinetic.connection': { host: '192.168.43.1', port: 5810, auto: false, over: 'wifi' } });
  fake.adapters = [{ name: 'Wi-Fi', address: '10.0.0.23', netmask: '255.255.255.0', internal: false }];
  M.useRobot.getState().connect();
  assert.equal(sockets.length, 1);
  sockets[0].fail();
  await until(() => /not on the robot network/.test(M.useRobot.getState().lastError ?? ''));
  assert.match(M.useRobot.getState().lastError, /^Cannot reach ws:\/\/192\.168\.43\.1:5810\/ws\. This laptop is not on the robot network: connect over USB/);
  M.useRobot.getState().disconnect();
});
