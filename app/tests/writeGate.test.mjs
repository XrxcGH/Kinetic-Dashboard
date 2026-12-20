// The one robot-write gate (plan item 12 prerequisite P18; src/robot/writeGate.ts, FRC-SPEC FR23): every Kinetic
// command is classed as a write, a stop, or a read; a policy refuses writes only (stops and reads always pass); in 1.x
// nothing is refused; the store's send() and request() and the Limelight client's POST ask the gate; and an inventory
// lists every place in the app that sends a robot-changing command, so a new one fails here until it is added (with its
// gate test, in step order).  The store is bundled with esbuild into an OS temp folder with a fake transport; nothing is
// written inside the repository.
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
  ALLOW_ALL,
  WriteRefusedError,
  cameraPostRefusal,
  canWriteToRobot,
  classifyAction,
  classifyMessage,
  setWriteGatePolicy,
} from '../src/robot/writeGate.ts';
import { createLimelightClient } from '../src/pages/vision/limelightApi.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REFUSE = () => ({ ok: false, reason: 'Event mode: robot writes are off.' });

/** One sample of every Kinetic command, with its class. */
const SAMPLES = [
  [{ t: 'set', name: 'Arm/Target', value: 1 }, 'write'],
  [{ t: 'tune', id: 'Arm.kP', value: 0.1 }, 'write'],
  [{ t: 'tuneSave' }, 'write'],
  [{ t: 'tuneRevert' }, 'write'],
  [{ t: 'opmode', action: 'init', name: 'Auto' }, 'write'],
  [{ t: 'opmode', action: 'start' }, 'write'],
  [{ t: 'opmode', action: 'stop' }, 'stop'],
  [{ t: 'gamepad', slot: 1, enabled: true, state: {} }, 'write'],
  [{ t: 'gamepad', slot: 1, enabled: false }, 'stop'],
  [{ t: 'hwMonitor', enabled: true }, 'read'],
  [{ t: 'hwSet', name: 'arm', prop: 'power', value: 0.3 }, 'write'],
  [{ t: 'hwSet', name: 'arm', prop: 'power', value: 0 }, 'stop'],
  [{ t: 'hwSet', name: 'arm', prop: 'velocity', value: 0 }, 'stop'],
  [{ t: 'hwSet', name: 'arm', prop: 'velocity', value: 500 }, 'write'],
  [{ t: 'hwSet', name: 'arm', prop: 'position', value: 0 }, 'write'],
  [{ t: 'hwSet', name: '*', prop: 'stop' }, 'stop'],
  [{ t: 'hwSet', name: 'claw', prop: 'pwmEnable', value: 0 }, 'stop'],
  [{ t: 'hwSet', name: 'claw', prop: 'pwmEnable', value: 1 }, 'write'],
  [{ t: 'ping', id: 1 }, 'read'],
  [{ t: 'sync' }, 'read'],
  [{ t: 'layoutPut', layout: {} }, 'write'],
  [{ t: 'competition', enabled: true }, 'stop'],
  [{ t: 'gamepadMonitor', enabled: true }, 'read'],
  [{ t: 'testStart', test: 'x', target: {}, params: {} }, 'write'],
  [{ t: 'testStop' }, 'stop'],
  [{ t: 'testHeartbeat', held: true }, 'read'],
  [{ t: 'testApply', target: {}, value: 1 }, 'write'],
  [{ t: 'testRead', target: {} }, 'read'],
  [{ t: 'testRebuild', factory: 'f' }, 'write'],
  [{ t: 'testAck', seq: 1 }, 'read'],
  [{ t: 'testResend', seqs: [1] }, 'read'],
  [{ t: 'testClearFault' }, 'write'],
  [{ t: 'simFault', flag: 'f', on: true }, 'write'],
  [{ t: 'simDrag', group: 'Arm', value: 1 }, 'write'],
  [{ t: 'serverConfig', port: 5810, fallbackPort: 5812, nextFtc: 'yield' }, 'write'],
];

test('every Kinetic command has a sample and a class', () => {
  const src = fs.readFileSync(path.join(APP, 'shared/protocol.ts'), 'utf8');
  const union = src.slice(src.indexOf('export type ClientMsg ='), src.indexOf(';', src.indexOf('export type ClientMsg =')));
  const names = [...union.matchAll(/\b(\w+Cmd)\b/g)].map((m) => m[1]);
  const types = names.map((n) => {
    const m = new RegExp(`export interface ${n}\\s*\\{\\s*t: '(\\w+)'`).exec(src);
    assert.ok(m, `${n} has a t field`);
    return m[1];
  });
  assert.deepEqual([...new Set(SAMPLES.map(([m]) => m.t))].sort(), [...new Set(types)].sort());
  for (const [msg, cls] of SAMPLES) assert.equal(classifyMessage(msg), cls, JSON.stringify(msg));
  assert.equal(classifyAction({ kind: 'file', op: 'putAuto', path: 'a' }), 'write');
  assert.equal(classifyAction({ kind: 'camera', op: 'post', path: 'pipeline-switch' }), 'write');
});

test('1.x allows everything; a policy refuses writes only, and stops and reads always pass', () => {
  for (const [msg] of SAMPLES) assert.deepEqual(canWriteToRobot({ kind: 'message', msg }), { ok: true });
  const restore = setWriteGatePolicy(REFUSE);
  try {
    for (const [msg, cls] of SAMPLES) {
      assert.deepEqual(canWriteToRobot({ kind: 'message', msg }), cls === 'write' ? REFUSE() : { ok: true }, JSON.stringify(msg));
    }
    assert.equal(cameraPostRefusal('pipeline-switch'), 'Event mode: robot writes are off.');
  } finally {
    restore();
  }
  assert.equal(cameraPostRefusal('pipeline-switch'), null);
  assert.equal(setWriteGatePolicy(null)(), undefined);
  assert.equal(canWriteToRobot({ kind: 'file', op: 'deleteAuto', path: 'a' }).ok, true);
  assert.ok(new WriteRefusedError('x') instanceof Error);
  assert.equal(typeof ALLOW_ALL, 'function');
});

test('the Limelight client sends no POST the gate refuses, and still reads', async () => {
  const seen = [];
  const f = async (url, init) => {
    seen.push(`${init.method} ${url}`);
    return { ok: true, status: 200, text: async () => '{}' };
  };
  let refuse = 'Event mode: robot writes are off.';
  const c = createLimelightClient({ url: (p) => `http://robot${p}`, fetch: f, writeGate: () => refuse });
  const post = await c.post('pipeline-switch', { index: 1 });
  assert.equal(post.ok, false);
  assert.equal(post.message, refuse);
  assert.equal((await c.get('status')).ok, true);
  refuse = null;
  assert.equal((await c.post('pipeline-switch', { index: 1 })).ok, true);
  assert.equal(seen.length, 2);
  assert.ok(seen[0].startsWith('GET ') && seen[1].startsWith('POST '));
});

// ------------------------------------------------------------------------------------------------ the store's doors

let tmp;
let M;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-write-gate-'));
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.localStorage ??= { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
  const out = path.join(tmp, 'bundle.cjs');
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  await build({
    stdin: {
      contents: [
        `export { useRobot, setRobotTransport } from ${src('src/robot/store.ts')};`,
        `export { KineticTransport } from ${src('src/robot/transport/kinetic.ts')};`,
        `export { setWriteGatePolicy } from ${src('src/robot/writeGate.ts')};`,
        `export { toasts } from ${src('src/components/toast')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'write-gate.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'toast-recorder',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export const toasts = []; export function notify(text, kind) { toasts.push({ text, kind }); return toasts.length; } export function notifyError() {}',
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

function connectedStore() {
  const sent = [];
  const t = {
    kind: 'kinetic',
    open: false,
    connect(target, events) {
      this.events = events;
      this.target = target;
    },
    close() {
      this.open = false;
    },
    isOpen() {
      return this.open;
    },
    send(m) {
      sent.push(m);
      return true;
    },
  };
  M.setRobotTransport(t);
  M.useRobot.getState().connect('10.0.0.2', 5810);
  t.open = true;
  t.events.open('10.0.0.2');
  t.events.message({ t: 'hello', protocol: 1, ts: 0, server: 'fake', robot: { name: 'Fake' }, build: null, cameras: [], features: {} }, 0);
  return { t, sent };
}

test('the store sends every command in 1.x (FTC unchanged)', () => {
  const { sent } = connectedStore();
  const st = M.useRobot.getState();
  for (const [msg] of SAMPLES) assert.equal(st.send(msg), true, msg.t);
  // (the store's own 1 Hz ping may add pings: left out of both sides)
  assert.deepEqual(sent.filter((m) => m.t !== 'ping'), SAMPLES.map(([m]) => m).filter((m) => m.t !== 'ping'));
  st.disconnect();
});

test("with a refusing policy the store sends stops and reads, refuses writes, and request() rejects with the reason", async () => {
  const { sent } = connectedStore();
  const st = M.useRobot.getState();
  const restore = M.setWriteGatePolicy(REFUSE);
  try {
    for (const [msg, cls] of SAMPLES) assert.equal(st.send(msg), cls !== 'write', JSON.stringify(msg));
    assert.deepEqual(
      sent.filter((m) => m.t !== 'ping'),
      SAMPLES.filter(([m, c]) => c !== 'write' && m.t !== 'ping').map(([m]) => m),
    );
    assert.ok(M.toasts.some((x) => x.text === 'Event mode: robot writes are off.' && x.kind === 'warn'));
    await assert.rejects(st.setTopic('Arm/Target', 1), /Event mode: robot writes are off\./);
    await assert.rejects(st.opMode('start'), /Event mode: robot writes are off\./);
    const before = sent.length;
    const stop = st.opMode('stop');
    assert.equal(sent.length, before + 1, 'STOP is sent');
    assert.equal(sent.at(-1).t, 'opmode');
    stop.catch(() => {});
  } finally {
    restore();
    st.disconnect();
    M.setRobotTransport(new M.KineticTransport());
  }
});

// ------------------------------------------------------------------------------------------------ inventory

/**
 * Every place that sends a robot-changing Kinetic command (store helper or send/request with a literal message), by
 * file, with the command types.  A new one fails the test below: add it here with a gate test for its action.  Reads
 * (ping, sync, monitors, acks, the test heartbeat) are listed too where they are literal, since the scan cannot tell.
 */
const INVENTORY = {
  'src/components/OpModeRunner.tsx': ['opmode'],
  'src/components/ServoRangeFinder.tsx': ['hwSet'],
  'src/components/tunables/TunableEditor.tsx': ['set', 'tune'],
  'src/components/tunables/revertAll.ts': ['tuneRevert'],
  'src/controllers/robotInput.ts': ['gamepadMonitor'],
  'src/pages/DriverPage.tsx': ['opmode'],
  'src/pages/HardwarePage.tsx': ['hwSet'],
  'src/pages/TunablesPage.tsx': ['tuneSave'],
  'src/pages/driver/gamepad/GamepadPanel.tsx': ['gamepad'],
  'src/pages/hardware/RobotCheckCard.tsx': ['hwSet'],
  'src/pages/settings/ServerPortCard.tsx': ['serverConfig'],
  'src/pages/testday/AutoCountdown.tsx': ['opmode'],
  'src/pages/testday/LivePanel.tsx': ['opmode'],
  'src/pages/vision/ColorTuner.tsx': ['tune'],
  'src/robot/alliance.ts': ['set'],
  'src/robot/competition.ts': ['competition'],
  'src/robot/files/kinetic.ts': ['layoutPut'],
  'src/robot/stopOpMode.ts': ['opmode'],
  'src/robot/store.ts': ['opmode', 'ping', 'serverConfig', 'set', 'tune', 'tuneRevert', 'tuneSave'],
  'src/robot/testSessionCore.ts': ['testAck', 'testClearFault', 'testHeartbeat', 'testRebuild', 'testResend', 'testStart', 'testStop'],
  'src/tuning/GainEditor.tsx': ['set', 'tune'],
  'src/tuning/shotTable.ts': ['set', 'tune', 'tuneSave'],
  'src/tuning/useGamepadRemote.ts': ['gamepad', 'gamepadMonitor'],
  'src/widgets/basic/binding.tsx': ['set', 'tune'],
  'src/widgets/basic/inputs.tsx': ['set'],
  'src/widgets/basic/robot.tsx': ['opmode'],
  'src/widgets/special/ChooserWidgets.tsx': ['set'],
  'src/widgets/special/DriveModeWidget.tsx': ['set'],
  'src/widgets/special/MechanismViewWidget.tsx': ['simDrag'],
  'src/widgets/special/TunerWidgets.tsx': ['set', 'tuneSave'],
};

/** The store helper each command type is sent with. */
const HELPER_TYPE = { setTopic: 'set', tune: 'tune', tuneSave: 'tuneSave', tuneRevert: 'tuneRevert', opMode: 'opmode', setServerConfig: 'serverConfig' };

test('every robot-changing send goes through the store (and so through the gate), and the inventory is complete', () => {
  const found = {};
  const receivers = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) {
        const rel = path.relative(APP, p).replace(/\\/g, '/');
        const text = fs.readFileSync(p, 'utf8');
        const add = (type, recv) => {
          (found[rel] ??= new Set()).add(type);
          receivers.push([rel, recv, text]);
        };
        for (const m of text.matchAll(/([\w.()]+)\.(send|request)\(\s*\{\s*t:\s*'(\w+)'/g)) add(m[3], m[1]);
        for (const m of text.matchAll(/([\w.()]+?)\s*\.(setTopic|tune|tuneSave|tuneRevert|opMode|setServerConfig)\(/g)) add(HELPER_TYPE[m[2]], m[1]);
      }
    }
  };
  walk(path.join(APP, 'src'));
  const got = Object.fromEntries(Object.entries(found).map(([f, s]) => [f, [...s].sort()]).sort(([a], [b]) => a.localeCompare(b)));
  assert.deepEqual(got, INVENTORY, 'a robot-changing send was added or removed: update INVENTORY and add its gate test');
  // Each receiver is the store, or something the file (or testSession.ts) takes from the store.
  for (const [rel, recv, text] of receivers) {
    if (/^(useRobot)?\.getState\(\)$/.test(recv) || recv === 'useRobot.getState()') continue;
    if (rel === 'src/robot/store.ts') {
      assert.equal(recv, 'get()', `${rel}: ${recv}`);
      continue;
    }
    if (rel === 'src/robot/testSessionCore.ts') {
      assert.equal(recv, 'transport');
      const session = fs.readFileSync(path.join(APP, 'src/robot/testSession.ts'), 'utf8');
      assert.match(session, /send: \(msg\) => \(robotRequestsBlocked\(\) \? false : useRobot\.getState\(\)\.send\(msg\)\)/);
      assert.match(session, /useRobot\.getState\(\)\.request\(msg, timeoutMs\)/);
      continue;
    }
    assert.match(text, new RegExp(`\\b${recv}\\s*=\\s*useRobot\\.getState\\(\\)`), `${rel}: ${recv} is not the store`);
  }
  // The only door to the socket is the store's send(), which asks the gate; request() asks it too.
  const store = fs.readFileSync(path.join(APP, 'src/robot/store.ts'), 'utf8');
  const send = store.slice(store.indexOf('    send(msg) {'), store.indexOf('    request(msg, timeoutMs = 5000) {'));
  assert.ok(send.indexOf("canWriteToRobot({ kind: 'message', msg })") < send.indexOf('transport.send(msg)'));
  const request = store.slice(store.indexOf('    request(msg, timeoutMs = 5000) {'), store.indexOf('    setTopic(name, value) {'));
  assert.ok(request.indexOf("canWriteToRobot({ kind: 'message', msg })") < request.indexOf('get().send(withReq)'));
  assert.equal((store.match(/transport\.send\(/g) ?? []).length, 1);
});
