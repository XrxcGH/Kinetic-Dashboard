// The robot tools that run in the main process (or open the system browser) reach the robot over the current route
// (Settings > Network > Connect over), so they work over a USB cable as well as Wi-Fi:
//   - robot code and log file downloads (electron/ipc/robot.ts) take the host and port from robotServerEndpoint (through
//     the robot files service's downloadEndpoint), and
//     the "library is missing" check after a failed download probes the RC console port the renderer passes (the USB
//     forward of 8080), or skips the check when it gets 0;
//   - Road Runner's tuning import (electron/ipc/rrTuning.ts) takes the forwarded port of 8080;
//   - the Pedro AutoTune bridge (electron/ipc/pedroAutoTune.ts) takes the forwarded tuners and socket ports;
//   - the pages pass robotEndpoint/robotEndpointAt/robotServerEndpoint/robotUrl results, never a hand-built URL.
// Local HTTP servers on 127.0.0.1 stand in for the robot; no adb runs.  Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createRrTuningClient, FETCH_FALLBACK, rrTuningPort } from '../electron/ipc/rrTuning.ts';
import { createPedroClient, pedroPorts, PEDRO_SOCKET_PORT, PEDRO_TUNERS_PORT } from '../electron/ipc/pedroAutoTune.ts';
import { PEDRO_DEFAULT_PORTS } from '../shared/ipc.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closeServer = (server) =>
  new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
/** A port nothing listens on (bound, then closed). */
async function deadPort() {
  const s = http.createServer();
  const p = await listen(s);
  await closeServer(s);
  return p;
}

let tmp;
let robot;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-usbroutes-'));
  const out = path.join(tmp, 'robot.cjs');
  await build({
    stdin: {
      contents: `export { rcPortArg, downloadRobotFile, downloadRobotLog } from ${JSON.stringify(path.join(APP, 'electron/ipc/robot.ts').replace(/\\/g, '/'))};`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'usbroutes.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              `export const app = { getPath: () => ${JSON.stringify(tmp)}, getVersion: () => '0.0.0', isPackaged: false, getAppPath: () => ${JSON.stringify(tmp)} };` +
              ' export const BrowserWindow = { getAllWindows: () => [] }; export const shell = {}; export const dialog = {}; export const ipcMain = { handle() {} };' +
              ' export const utilityProcess = {}; export const safeStorage = {}; export const nativeTheme = {}; export const screen = {}; export default {};',
            loader: 'js',
          }));
        },
      },
    ],
  });
  robot = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------- downloads (robot.ts)

test('rcPortArg: left out means 8080, a port is used, 0 or anything else skips the check', () => {
  assert.equal(robot.rcPortArg(undefined), 8080);
  assert.equal(robot.rcPortArg(null), 8080);
  assert.equal(robot.rcPortArg(53123), 53123);
  assert.equal(robot.rcPortArg(0), null);
  assert.equal(robot.rcPortArg(70000), null);
  assert.equal(robot.rcPortArg('8080'), null);
});

test('downloadRobotFile: downloads from the forwarded port it is given', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('log text');
  });
  const port = await listen(server);
  try {
    const dest = path.join(tmp, 'saved', 'match.log');
    const written = await robot.downloadRobotFile('127.0.0.1', port, 'match.log', dest, 0);
    assert.equal(written, dest);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'log text');
    assert.equal(seen.length, 1);
    assert.match(seen[0], /match\.log$/);
  } finally {
    await closeServer(server);
  }
});

test('a failed download checks the RC console on the port the renderer passed (the USB forward of 8080)', async () => {
  let rcHits = 0;
  const rc = http.createServer((_req, res) => {
    rcHits++;
    res.writeHead(404);
    res.end();
  });
  const rcPort = await listen(rc);
  const kinetic = await deadPort();
  try {
    await assert.rejects(robot.downloadRobotLog('127.0.0.1', kinetic, path.join(tmp, 'a.txt'), false, rcPort), /robot library is not in its code/);
    assert.equal(rcHits, 1, 'the RC console port the renderer passed was probed');
    // 0: the console has no route on this host, so no check and the plain "cannot reach" sentence
    await assert.rejects(robot.downloadRobotLog('127.0.0.1', kinetic, path.join(tmp, 'b.txt'), false, 0), /^Error: Cannot reach .*robot Wi-Fi or USB cable/);
    assert.equal(rcHits, 1, 'no probe with rcPort 0');
  } finally {
    await closeServer(rc);
  }
});

// ---------------------------------------------------------------------------------------- Road Runner import

test('rrTuning: the port argument replaces 8080; a bad port fails soft with no request', async () => {
  const urls = [];
  const spy = async (url) => {
    urls.push(url);
    return new Response('{}', { status: 200 });
  };
  const client = createRrTuningClient({ fetch: spy });
  const ok = await client.fetch('127.0.0.1', 'forward-ramp', 53080);
  assert.equal(ok.ok, true);
  assert.equal(urls[0], 'http://127.0.0.1:53080/tuning/forward-ramp/latest.json');
  await client.fetch('192.168.43.1', 'lateral-ramp');
  assert.equal(urls[1], 'http://192.168.43.1:8080/tuning/lateral-ramp/latest.json', 'no port: 8080');
  for (const bad of [0, 70000, 1.5, '8080']) {
    const r = await client.fetch('127.0.0.1', 'forward-ramp', bad);
    assert.deepEqual(r, { ok: false, kind: 'forward-ramp', error: FETCH_FALLBACK });
  }
  assert.equal(urls.length, 2, 'refused ports make no request');
  assert.equal(rrTuningPort(53080), 53080);
  assert.equal(rrTuningPort(-1), null);
});

// ---------------------------------------------------------------------------------------- Pedro AutoTune bridge

test('pedroPorts: defaults, overrides, and refusals', () => {
  const d = { tuners: PEDRO_TUNERS_PORT, socket: PEDRO_SOCKET_PORT };
  assert.deepEqual(PEDRO_DEFAULT_PORTS, d, 'the renderer and the main process agree on Pedro ports');
  assert.deepEqual(pedroPorts(undefined, d), d);
  assert.deepEqual(pedroPorts({ tuners: 50158 }, d), { tuners: 50158, socket: PEDRO_SOCKET_PORT });
  assert.deepEqual(pedroPorts({ tuners: 50158, socket: 52649 }, d), { tuners: 50158, socket: 52649 });
  assert.throws(() => pedroPorts({ socket: 0 }, d), /ports\.socket must be a TCP port/);
  assert.throws(() => pedroPorts('10158', d), /ports must be an object/);
});

test('Pedro tuners and start use the forwarded ports', async () => {
  const urls = [];
  const sockets = [];
  const client = createPedroClient({
    fetch: async (url) => {
      urls.push(url);
      return new Response(JSON.stringify([{ id: 'a1', name: 'Forward Velocity' }]), { status: 200 });
    },
    socket: async (url) => {
      sockets.push(url);
      throw new Error('refused');
    },
  });
  const list = await client.tuners('127.0.0.1', { tuners: 50158, socket: 52649 });
  assert.deepEqual(list, [{ id: 'a1', name: 'Forward Velocity' }]);
  assert.equal(urls[0], 'http://127.0.0.1:50158/api/tuners');
  const st = await client.start('127.0.0.1', 'Forward Velocity', { tuners: 50158, socket: 52649 });
  assert.equal(urls[1], 'http://127.0.0.1:50158/api/tuners');
  assert.deepEqual(sockets, ['ws://127.0.0.1:52649']);
  assert.equal(st.phase, 'error');
  assert.match(st.error, /ws:\/\/127\.0\.0\.1:52649/);
  await client.tuners('192.168.43.1');
  assert.equal(urls[2], 'http://192.168.43.1:10158/api/tuners', 'no ports: Pedro’s own');
});

// ---------------------------------------------------------------------------------------- the pages

test('the pages pass routed endpoints, never a hand-built robot URL or the store host and port', () => {
  const source = read('src/pages/code/SourceTabs.tsx');
  // robotServerEndpoint, through the robot files service (robot/files downloadEndpoint, plan item 12 P1)
  assert.match(source, /const ep = robotFiles\(\)\.downloadEndpoint\(\);/);
  assert.match(read('src/robot/files/kinetic.ts'), /downloadEndpoint: \(\) => robotServerEndpoint\(\),/);
  assert.match(source, /downloadSourceAsProject\(ep\.host, ep\.port, dest, ctx\.dir, ep\.rcPort\)/);
  assert.match(source, /downloadSource\(ep\.host, ep\.port, dest, ep\.rcPort\)/);
  assert.match(source, /useRobotUrl\(port, '\/api\/source\.zip'\)/);
  assert.match(source, /`Downloads \$\{sourceUrl\}`/);

  assert.match(read('src/pages/logs/RobotLog.tsx'), /downloadRobotLog\(ep\.host, ep\.port, dest, held === 'full', ep\.rcPort\)/);
  assert.match(read('src/pages/logs/UsbLogs.tsx'), /downloadRobotFile\(ep\.host, ep\.port, f\.name, dest, ep\.rcPort\)/);
  assert.match(read('src/pages/hardware/HealthSection.tsx'), /openExternal\(robotUrl\(RC_CONSOLE_PORT\)/);
  assert.match(read('src/pages/drivetuning/ImportPanel.tsx'), /robotEndpointAt\(host, RC_CONSOLE_PORT\)[\s\S]*rrTuning\.fetch\(ep\.host, asked, ep\.port\)/);
  const bridge = read('src/pages/drivetuning/BridgePanel.tsx');
  assert.match(bridge, /pedroAutoTune\.tuners\(at\.host, at\.ports\)/);
  assert.match(bridge, /api\.start\(at\.host, s\.picked as string, at\.ports\)/);

  for (const f of [
    'src/pages/code/SourceTabs.tsx',
    'src/pages/logs/RobotLog.tsx',
    'src/pages/logs/UsbLogs.tsx',
    'src/pages/hardware/HealthSection.tsx',
    'src/pages/drivetuning/ImportPanel.tsx',
    'src/pages/drivetuning/BridgePanel.tsx',
  ]) {
    const src = read(f);
    assert.doesNotMatch(src, /`(https?|wss?):\/\/\$\{host\}/, `${f} builds a robot URL by hand`);
    assert.doesNotMatch(src, /native\.robot\.\w+\(host, port/, `${f} passes the store host and port`);
  }
});
