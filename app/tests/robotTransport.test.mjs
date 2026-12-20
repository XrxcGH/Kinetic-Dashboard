// The robot transport and robot files seams (plan item 12 prerequisite P1; src/robot/transport/*, src/robot/files/*):
// a fake transport drives the store (connect, hello, topics, values, a request answered, a command sent, the link lost,
// disconnect), and a fake robot files service drives the Logs (robot log tail and whole log, the file list, one file),
// Autos (list, read, send, delete), and layout code (download from and upload to the robot).  The Kinetic files service
// asks the robot's own endpoints over the route, and no page names HTTP_ENDPOINTS.  Everything is bundled with esbuild
// into an OS temp folder with browser stand-ins; nothing is written inside the repository.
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
const slash = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
let tmp;
let M;
const fetches = [];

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
  globalThis.sessionStorage ??= globalThis.localStorage;
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(() => cb(performance.now()), 0);
  globalThis.devicePixelRatio ??= 1;
  globalThis.fetch = async (url, init) => {
    fetches.push({ url: String(url), method: init?.method ?? 'GET' });
    return new Response('{}', { status: 200 });
  };
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-transport-'));
  installBrowserStandIns();
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { useRobot, setRobotTransport, robotTransport, onRobotMessage } from ${slash('src/robot/store.ts')};`,
        `export { KineticTransport } from ${slash('src/robot/transport/kinetic.ts')};`,
        `export { robotFiles, setRobotFiles } from ${slash('src/robot/files/index.ts')};`,
        `export { kineticRobotFiles } from ${slash('src/robot/files/kinetic.ts')};`,
        `export { setWriteGatePolicy, WriteRefusedError } from ${slash('src/robot/writeGate.ts')};`,
        `export { fetchRobotLog, fetchRobotLogList, fetchRobotFile } from ${slash('src/pages/logs/robotLogSource.ts')};`,
        `export { robotList, robotRead, robotWrite, robotDelete } from ${slash('src/autobuilder/io.ts')};`,
        `export { fetchRobotLayout, saveLayoutToRobot } from ${slash('src/dashboard/layoutFiles.ts')};`,
        `export { useLayout } from ${slash('src/dashboard/layoutStore.ts')};`,
        `export { toasts } from ${slash('src/components/toast')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'transport.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.md': 'text' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    nodePaths: [path.join(APP, 'node_modules')],
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        // The toast store is React UI: a recorder stands in for it.
        name: 'toast-recorder',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export const toasts = []; export function notify(text, kind) { toasts.push({ text, kind }); return toasts.length; } export function notifyError(text, e) { toasts.push({ text, kind: "error", e: String(e) }); }',
            loader: 'js',
          }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(out);
});

after(() => {
  M?.useRobot.getState().disconnect();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A transport the test drives: it records connects, closes, and sends; up() plays a Kinetic server answering. */
class FakeTransport {
  kind = 'kinetic';
  sent = [];
  connects = [];
  closes = 0;
  open = false;
  events = null;
  connect(target, events) {
    this.target = target;
    this.events = events;
    this.connects.push({ host: target.host, ports: [...target.ports], url: target.url(target.ports[0]) });
  }
  close() {
    this.closes++;
    this.open = false;
    this.events = null;
  }
  isOpen() {
    return this.open;
  }
  send(m) {
    if (!this.open) return false;
    this.sent.push(m);
    return true;
  }
  up() {
    const { host, ports } = this.target;
    this.open = true;
    this.events.port(ports[0]);
    this.events.answered(host, ports[0]);
    this.events.open(host);
    this.events.message({ t: 'hello', protocol: 1, ts: 1000, server: 'fake', robot: { name: 'Fake' }, build: null, cameras: [], features: {} }, performance.now());
  }
}

const tick = () => new Promise((r) => setTimeout(r, 5));

test('a fake transport drives the store: connect, hello, topics, values, a request, a command, lost, disconnect', async () => {
  const t = new FakeTransport();
  M.setRobotTransport(t);
  assert.equal(M.robotTransport(), t);
  const heard = [];
  const off = M.onRobotMessage((m) => heard.push(m.t));
  const st = () => M.useRobot.getState();
  st().connect('10.0.0.2', 5810);
  assert.equal(st().status, 'connecting');
  assert.deepEqual(t.connects.at(-1), { host: '10.0.0.2', ports: [5810], url: 'ws://10.0.0.2:5810/ws' });
  // nothing goes out before the transport is up
  assert.equal(st().send({ t: 'sync' }), false);
  t.up();
  assert.equal(st().status, 'connected');
  assert.equal(st().hello.server, 'fake');
  t.events.message({ t: 'topics', topics: [{ name: 'Arm/Angle', type: 'double', writable: false }] }, performance.now());
  t.events.message({ t: 'values', ts: 1100, v: { 'Arm/Angle': 42 } }, performance.now());
  await tick();
  assert.ok(st().topics['Arm/Angle']);
  assert.equal(st().values['Arm/Angle'], 42);
  assert.deepEqual(heard, ['hello', 'topics', 'values']);
  // a request goes through the transport and resolves with the robot's answer
  const req = st().setTopic('Arm/Target', 1.5);
  const sent = t.sent.at(-1);
  assert.equal(sent.t, 'set');
  t.events.message({ t: 'result', re: sent.req, ok: true }, performance.now());
  assert.equal((await req).ok, true);
  assert.equal(st().send({ t: 'opmode', action: 'stop' }), true);
  assert.deepEqual(t.sent.at(-1), { t: 'opmode', action: 'stop' });
  // the link lost: the reconnect loop's status, and the pending request rejected
  const pending = st().request({ t: 'tune', id: 'x', value: 1 });
  t.open = false;
  t.events.closed();
  await assert.rejects(pending, /Disconnected from the robot/);
  assert.equal(st().status, 'reconnecting');
  st().disconnect();
  assert.equal(st().status, 'disconnected');
  assert.ok(t.closes >= 2);
  off();
  M.setRobotTransport(new M.KineticTransport());
});

test('a transport that cannot start shows its message', () => {
  const t = new FakeTransport();
  M.setRobotTransport(t);
  M.useRobot.getState().connect('10.0.0.3', 5810);
  M.useRobot.getState().setAutoReconnect(false);
  t.events.failed('SyntaxError: bad URL');
  assert.equal(M.useRobot.getState().lastError, 'SyntaxError: bad URL');
  assert.equal(M.useRobot.getState().status, 'disconnected');
  M.useRobot.getState().disconnect();
  M.setRobotTransport(new M.KineticTransport());
});

/** A fake robot files service: answers from `answers` by method name and records every call. */
function fakeFiles(answers) {
  const calls = [];
  const call = (name) => async (...args) => {
    calls.push([name, ...args.filter((a) => typeof a === 'string' || typeof a === 'boolean')]);
    const a = answers[name];
    return typeof a === 'function' ? a(...args) : a;
  };
  const files = { kind: 'kinetic', cameraProxy: (p) => `proxy:${p}`, downloadEndpoint: () => ({ host: 'fake', port: 1, rcPort: 0 }) };
  for (const n of ['info', 'robotLog', 'listLogs', 'logFile', 'sourceZip', 'listAutos', 'getAuto', 'putAuto', 'deleteAuto', 'getLayout', 'putLayout']) files[n] = call(n);
  return { files, calls };
}

test('a fake robot files service drives the Logs code', async () => {
  const { files, calls } = fakeFiles({
    robotLog: (full) => (full ? new Response('', { status: 404 }) : new Response('tail text')),
    listLogs: new Response(JSON.stringify([{ name: 'robotControllerLog.txt', size: 10, modified: 1 }])),
    logFile: new Response('file text', { headers: { 'X-Kinetic-Truncated': '1' } }),
  });
  const restore = M.setRobotFiles(files);
  try {
    // the whole log falls back to the tail on a robot that cannot send it
    assert.deepEqual(await M.fetchRobotLog('full'), { text: 'tail text', source: 'tail', truncated: false });
    assert.deepEqual(await M.fetchRobotLogList(), [{ name: 'robotControllerLog.txt', size: 10, modified: 1 }]);
    assert.deepEqual(await M.fetchRobotFile('match-1.log'), { text: 'file text', truncated: true });
    assert.deepEqual(calls, [['robotLog', true], ['robotLog', false], ['listLogs'], ['logFile', 'match-1.log']]);
  } finally {
    restore();
  }
});

test('a fake robot files service drives the Autos code', async () => {
  const list = { root: '/x', apkTime: null, version: 3, files: [{ path: 'paths/A.kpath', size: 2, mtime: 1, hash: 'h', source: 'sdcard', sdcard: true, apk: false }] };
  const { files, calls } = fakeFiles({
    listAutos: new Response(JSON.stringify(list)),
    getAuto: new Response('{"name":"A"}'),
    putAuto: new Response(JSON.stringify({ ok: true, path: 'paths/A.kpath', size: 2, mtime: 2, hash: 'h2' })),
    deleteAuto: new Response(JSON.stringify({ ok: true, path: 'paths/A.kpath', deleted: true, apkCopy: false })),
  });
  const restore = M.setRobotFiles(files);
  try {
    assert.deepEqual(await M.robotList(), list);
    assert.equal(await M.robotRead('paths/A.kpath'), '{"name":"A"}');
    assert.equal((await M.robotWrite('paths/A.kpath', '{}')).hash, 'h2');
    assert.equal((await M.robotDelete('paths/A.kpath')).deleted, true);
    assert.deepEqual(calls, [['listAutos'], ['getAuto', 'paths/A.kpath'], ['putAuto', 'paths/A.kpath', '{}'], ['deleteAuto', 'paths/A.kpath']]);
  } finally {
    restore();
  }
});

test('a fake robot files service drives the layout code', async () => {
  const layout = { version: 1, tabs: [{ id: 't1', name: 'Main', widgets: [] }] };
  const { files, calls } = fakeFiles({
    getLayout: new Response(JSON.stringify(layout)),
    putLayout: { t: 'result', re: 1, ok: true },
  });
  const restore = M.setRobotFiles(files);
  try {
    assert.deepEqual(await M.fetchRobotLayout(), layout);
    await M.saveLayoutToRobot();
    assert.deepEqual(calls.map((c) => c[0]), ['getLayout', 'putLayout']);
    assert.ok(M.toasts.some((t) => /Layout uploaded to the robot/.test(t.text)));
  } finally {
    restore();
  }
  const missing = M.setRobotFiles(fakeFiles({ getLayout: new Response('', { status: 404 }) }).files);
  try {
    await assert.rejects(M.fetchRobotLayout(), /No layout is stored on the robot yet/);
  } finally {
    missing();
  }
});

test("the Kinetic files service asks the robot's own endpoints over the route", async () => {
  M.useRobot.setState({ host: '192.168.43.1', port: 5810, link: { kind: 'wifi' } });
  const k = M.kineticRobotFiles;
  assert.equal(M.robotFiles(), k);
  fetches.length = 0;
  await k.info();
  await k.robotLog(false);
  await k.robotLog(true);
  await k.listLogs();
  await k.logFile('a b.txt');
  await k.sourceZip();
  await k.listAutos();
  await k.getAuto('paths/A 1.kpath');
  await k.putAuto('paths/A 1.kpath', '{}');
  await k.deleteAuto('paths/A 1.kpath');
  await k.activeConfig();
  await k.getLayout();
  const base = 'http://192.168.43.1:5810';
  assert.deepEqual(fetches, [
    { url: `${base}/api/info`, method: 'GET' },
    { url: `${base}/api/logs/robot`, method: 'GET' },
    { url: `${base}/api/logs/robot/full`, method: 'GET' },
    { url: `${base}/api/logs/list`, method: 'GET' },
    { url: `${base}/api/logs/file/a%20b.txt`, method: 'GET' },
    { url: `${base}/api/source.zip`, method: 'GET' },
    { url: `${base}/api/autos`, method: 'GET' },
    { url: `${base}/api/autos/file?path=paths%2FA%201.kpath`, method: 'GET' },
    { url: `${base}/api/autos/file?path=paths%2FA%201.kpath`, method: 'PUT' },
    { url: `${base}/api/autos/file?path=paths%2FA%201.kpath`, method: 'DELETE' },
    { url: `${base}/api/config/active`, method: 'GET' },
    { url: `${base}/api/layout`, method: 'GET' },
  ]);
  assert.equal(k.cameraProxy('/camera/limelight'), `${base}/camera/limelight`);
  // the main process's downloads (robot code, the robot log, one log file) on Wi-Fi
  assert.deepEqual(k.downloadEndpoint(), { host: '192.168.43.1', port: 5810, rcPort: 8080 });
  // over a USB cable, the adb forward of the server's port
  M.useRobot.setState({ link: { kind: 'usb', serial: 'S1', model: 'Hub', ports: { 5810: 55810 } } });
  fetches.length = 0;
  await k.info();
  assert.deepEqual(fetches, [{ url: 'http://127.0.0.1:55810/api/info', method: 'GET' }]);
  // the 1.8.2 USB adb forwards: no forward of the RC console port yet, so no console check (0)
  assert.deepEqual(k.downloadEndpoint(), { host: '127.0.0.1', port: 55810, rcPort: 0 });
  M.useRobot.setState({ link: null });
});

test('the robot-write gate guards the Kinetic files writes (FTC allows them)', async () => {
  const restore = M.setWriteGatePolicy(() => ({ ok: false, reason: 'Event mode: robot writes are off.' }));
  fetches.length = 0;
  try {
    await assert.rejects(M.kineticRobotFiles.putAuto('paths/A.kpath', '{}'), (e) => e instanceof M.WriteRefusedError && /Event mode/.test(e.message));
    await assert.rejects(M.kineticRobotFiles.deleteAuto('paths/A.kpath'), M.WriteRefusedError);
    // Auto Builder shows the gate's reason, not "could not reach"
    await assert.rejects(M.robotWrite('paths/A.kpath', '{}'), /Event mode: robot writes are off\./);
    await M.kineticRobotFiles.listAutos(); // reads still go
    assert.deepEqual(fetches.map((f) => f.method), ['GET']);
  } finally {
    restore();
  }
});

test('no page names HTTP_ENDPOINTS or fetches a robot URL itself', () => {
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) {
        const text = fs.readFileSync(p, 'utf8');
        if (/HTTP_ENDPOINTS/.test(text)) hits.push(`${path.relative(APP, p)}: HTTP_ENDPOINTS`);
        if (/fetch\(\s*robotHttpUrl\(/.test(text)) hits.push(`${path.relative(APP, p)}: fetch(robotHttpUrl(...))`);
        if (/robotHttpUrl\(|robotServerEndpoint\(/.test(text)) hits.push(`${path.relative(APP, p)}: robotHttpUrl or robotServerEndpoint (use robotFiles())`);
      }
    }
  };
  walk(path.join(APP, 'src/pages'));
  assert.deepEqual(hits, []);
  // the store keeps no socket of its own; the Kinetic transport is the only WebSocket client in the renderer
  const store = fs.readFileSync(path.join(APP, 'src/robot/store.ts'), 'utf8');
  assert.doesNotMatch(store, /new WebSocket\(/);
  assert.match(fs.readFileSync(path.join(APP, 'src/robot/transport/kinetic.ts'), 'utf8'), /new WebSocket\(target\.url\(p\)\)/);
});
