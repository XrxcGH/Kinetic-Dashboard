// Connecting to the shipped simulator and going back to the team's robot (src/robot/simulator.ts with the real
// robot/store.ts), bundled with esbuild and run against a fake WebSocket and a fake main process.  Nothing is written
// inside the repository.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const APP = path.join(import.meta.dirname, '..');
const RETURN_KEY = 'kinetic.simulatorReturn';
const OFF = { state: 'off', port: null, error: null };
const RUNNING = { state: 'running', port: 5812, error: null };

let tmp;
let bundle;
const storage = new Map();
let main; // the fake main process: { status, startResult, listeners }
let toasts;

class FakeWebSocket {
  static OPEN = 1;
  readyState = 0;
  send() {}
  close() {
    this.readyState = 3;
  }
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-simlink-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: { contents: `export { useRobot } from ${src('src/robot/store.ts')}; export * from ${src('src/robot/simulator.ts')};`, resolveDir: APP, loader: 'ts' },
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
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export function notify(...a) { globalThis.__toast(...a); return 0; } export function notifyError() {}', loader: 'js' }));
        },
      },
    ],
  });
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.localStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  globalThis.__toast = (text, kind, opts) => toasts.push({ text, kind, opts });
  globalThis.kineticNative = {
    invoke(channel) {
      if (channel === 'simulator.status') return Promise.resolve(main.status);
      if (channel === 'simulator.start') {
        main.emit(main.startResult);
        return Promise.resolve(main.startResult);
      }
      if (channel === 'simulator.stop') {
        main.emit(OFF);
        return Promise.resolve(OFF);
      }
      if (channel === 'usbLink.status') return Promise.resolve({ adb: null, adbHelp: '', devices: [] });
      if (channel === 'usbLink.open') return Promise.reject(new Error('no device'));
      return Promise.resolve(channel === 'usbLink.adapters' ? [] : undefined);
    },
    on(channel, cb) {
      if (channel === 'simulator.status') main.listeners.push(cb);
      return () => {};
    },
  };
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  storage.clear();
  toasts = [];
  main = {
    status: OFF,
    startResult: RUNNING,
    listeners: [],
    emit(s) {
      this.status = s;
      for (const l of this.listeners) l(s);
    },
  };
});

/** A fresh copy of the app's modules, as after a start of Kinetic, with this saved connection. */
function boot(saved) {
  if (saved) storage.set('kinetic.connection', JSON.stringify(saved));
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve(bundle)];
  return require(bundle);
}
const savedConnection = () => JSON.parse(storage.get('kinetic.connection'));
const MINE = { host: '10.0.0.7', port: 6000, auto: false, over: 'usb', serial: 'ABC' };

test('start connects to the simulator, and stop brings back the address, the port, and the USB choice', async () => {
  const m = boot(MINE);
  assert.equal(await m.resumeSimulator(), false);
  await m.startSimulator();
  let s = m.useRobot.getState();
  assert.deepEqual([s.host, s.port, s.connectOver], ['localhost', 5812, 'wifi']);
  await m.stopSimulator();
  s = m.useRobot.getState();
  assert.deepEqual([s.host, s.port, s.portAuto, s.connectOver, s.usbSerial], ['10.0.0.7', 6000, false, 'usb', 'ABC']);
  assert.equal(savedConnection().host, '10.0.0.7');
  assert.equal(storage.has(RETURN_KEY), false);
  s.disconnect();
});

test('Kinetic quit while the simulator ran: the next start puts the address back', async () => {
  let m = boot({ host: '192.168.43.1', port: 5810, auto: true });
  await m.resumeSimulator();
  await m.startSimulator();
  m.useRobot.getState().disconnect();
  assert.equal(savedConnection().host, 'localhost');
  main.status = OFF;
  main.listeners = [];
  m = boot();
  assert.equal(m.useRobot.getState().host, 'localhost');
  assert.equal(await m.resumeSimulator(), true);
  const s = m.useRobot.getState();
  assert.deepEqual([s.host, s.portAuto], ['192.168.43.1', true]);
  s.disconnect();
});

test('a page reload while it runs keeps the simulator', async () => {
  let m = boot({ host: '192.168.43.1', port: 5810, auto: true });
  await m.resumeSimulator();
  await m.startSimulator();
  m.useRobot.getState().disconnect();
  m = boot();
  assert.equal(await m.resumeSimulator(), false);
  assert.equal(m.useRobot.getState().host, 'localhost');
  assert.equal(m.useSimulator.getState().state, 'running');
  assert.ok(storage.has(RETURN_KEY));
});

test('an address chosen while the simulator runs is kept', async () => {
  const m = boot({ host: '192.168.43.1', port: 5810, auto: true });
  await m.resumeSimulator();
  await m.startSimulator();
  m.useRobot.getState().connect('192.168.49.1', null);
  await m.stopSimulator();
  assert.equal(m.useRobot.getState().host, '192.168.49.1');
  m.useRobot.getState().disconnect();
});

test('a crash says so and brings the address back; after Disconnect it does not connect again', async () => {
  const m = boot({ host: '192.168.43.1', port: 5810, auto: true });
  await m.resumeSimulator();
  await m.startSimulator();
  m.useRobot.getState().disconnect();
  main.emit({ ...OFF, error: { kind: 'stopped', text: 'It stopped.' } });
  assert.equal(toasts.at(-1).text, 'It stopped.');
  const s = m.useRobot.getState();
  assert.deepEqual([s.host, s.status], ['192.168.43.1', 'disconnected']);
});

test('no Java: the message offers the download, and the address stays', async () => {
  const m = boot({ host: '192.168.43.1', port: 5810, auto: true });
  await m.resumeSimulator();
  main.startResult = { ...OFF, error: { kind: 'noJava', text: 'Needs Java.' } };
  await m.startSimulator();
  assert.equal(toasts.at(-1).opts.action.label, 'Get Java 17');
  assert.equal(m.useRobot.getState().host, '192.168.43.1');
  assert.equal(storage.has(RETURN_KEY), false);
});
