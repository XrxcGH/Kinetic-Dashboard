// Tests for the robot's solo rules through the real session and stores (lane solo-c3):
// testStart is byte for byte as before for a robot without hello.features.soloRun and carries params.run for one with
// it; VALIDATE's path moves to params.path at 1.9.3 or later; gamepad B stops only a run that carries the robot's rules;
// the robot's requireHold makes the effective run setting hold without changing the stored one; and the simulator's
// answer buttons press the simulated gamepad only on Kinetic's simulator.  The app modules are bundled with esbuild into
// a temp folder; a fake WebSocket stands in for the robot.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from '../fix19/bundle.mjs';

class FakeSocket {
  static OPEN = 1;
  static all = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.raw = [];
    FakeSocket.all.push(this);
  }
  send(text) {
    this.raw.push(text);
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  deliver(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  of(t) {
    return this.sent.filter((m) => m.t === t);
  }
}

let M;
let cleanup;
before(async () => {
  const b = await bundle('solo-c3', [
    `export * from './src/tuning/useGamepadRemote.ts';`,
    `export { testSession } from './src/robot/testSession.ts';`,
    `export { useRobot } from './src/robot/store.ts';`,
    `export { getRunSettings, getStoredRunSettings, robotHoldRequired } from './src/tuning/runSettings.ts';`,
    `export { STOP_REASON_GAMEPAD } from './src/tuning/runModel.ts';`,
  ]);
  M = b.mod;
  cleanup = b.cleanup;
});
after(() => {
  try {
    M?.useRobot.getState().disconnect();
  } catch {
    /* ignore */
  }
  cleanup?.();
});

const BASE = { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, tuning: ['drive', 'mechanism'], gamepadMonitor: true };

function connect({ server = 'kinetic-robot/1.9.6', soloRun, sim = false } = {}) {
  globalThis.WebSocket = FakeSocket;
  const st = M.useRobot.getState();
  st.disconnect();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({
    t: 'hello',
    protocol: st.hello?.protocol ?? 1,
    server,
    ts: 1000,
    robot: { name: 'robot', sim },
    build: null,
    cameras: [],
    features: soloRun ? { ...BASE, soloRun } : BASE,
  });
  return sock;
}

const DRIVE = { kind: 'drive', group: 'kinetic' };
const RUN = { attend: 'stand', countdownS: 3 };

async function startAndAck(sock, spec, opts) {
  const started = M.testSession.start(spec, opts);
  sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
  await started;
}

function end(sock, test) {
  sock.deliver({ t: 'testResult', test, target: DRIVE, ok: false, message: 'Stopped.' });
  M.testSession.reset();
}

test('a robot without soloRun gets the testStart it always got, byte for byte; B is not a stop there', async () => {
  const sock = connect();
  const params = { limits: { powerCap: 0.4, timeoutS: 10 } };
  await startAndAck(sock, { test: 'VMAX', target: DRIVE, params }, { holdToRun: true, latch: true, run: RUN });
  const raw = sock.raw.find((r) => r.includes('"testStart"'));
  const { req, sentTs } = JSON.parse(raw);
  assert.equal(typeof sentTs, 'number'); // the send time is added to every testStart; older robots ignore it
  assert.equal(raw, JSON.stringify({ t: 'testStart', test: 'VMAX', target: DRIVE, params, req, sentTs }));
  assert.equal(M.testSession.getState().soloLevel, 'none');
  const stops = sock.of('testStop').length;
  M.handlePadEvents([{ type: 'press', slot: 1, button: 'b', virtual: false }]);
  assert.equal(sock.of('testStop').length, stops, 'B resumes FF_CHECK on older libraries: not a stop');
  M.handlePadEvents([{ type: 'x', slot: 1, virtual: false }]);
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_GAMEPAD);
  end(sock, 'VMAX');
});

test('a 1.9.3 or later robot gets params.run, and B stops the run', async () => {
  const sock = connect({ soloRun: { version: 1, requireHold: false } });
  await startAndAck(sock, { test: 'VMAX', target: DRIVE, params: { limits: { powerCap: 0.4 } } }, { holdToRun: true, latch: true, run: RUN });
  assert.deepEqual(sock.of('testStart').at(-1).params, { limits: { powerCap: 0.4 }, run: RUN });
  assert.equal(M.testSession.getState().soloLevel, 'drive');
  assert.equal(M.testSession.getState().soloAttend, 'stand');
  M.handlePadEvents([{ type: 'press', slot: 2, button: 'b', virtual: false }]);
  assert.equal(sock.of('testStop').at(-1).reason, M.STOP_REASON_GAMEPAD);
  end(sock, 'VMAX');
});

test('VALIDATE: params.path and params.run at 1.9.3 or later; the path stays in params.run before that', async () => {
  let sock = connect({ soloRun: { version: 1, requireHold: false } });
  await startAndAck(sock, { test: 'VALIDATE', target: DRIVE, params: { run: 'Line' } }, { holdToRun: true, latch: true, run: { ...RUN, loopS: 60 } });
  assert.deepEqual(sock.of('testStart').at(-1).params, { run: { ...RUN, loopS: 60 }, path: 'Line' });
  end(sock, 'VALIDATE');
  sock = connect({ server: 'kinetic-robot/1.9.1', soloRun: { version: 1, requireHold: false } });
  await startAndAck(sock, { test: 'VALIDATE', target: DRIVE, params: { run: 'Line' } }, { holdToRun: true, latch: true, run: RUN });
  assert.deepEqual(sock.of('testStart').at(-1).params, { run: 'Line' }, 'guard: no run descriptor');
  assert.equal(M.testSession.getState().soloLevel, 'none');
  end(sock, 'VALIDATE');
  sock = connect({ server: 'kinetic-robot/1.9.1', soloRun: { version: 1, requireHold: false } });
  await startAndAck(sock, { test: 'VMAX', target: DRIVE, params: {} }, { holdToRun: true, latch: true, run: RUN });
  assert.deepEqual(sock.of('testStart').at(-1).params, { run: RUN }, 'guard: other tests carry the descriptor');
  assert.equal(M.testSession.getState().soloLevel, 'guard');
  const stops = sock.of('testStop').length;
  M.handlePadEvents([{ type: 'press', slot: 1, button: 'b', virtual: false }]);
  assert.equal(sock.of('testStop').length, stops, 'guard: B is not one of the robot stops yet');
  end(sock, 'VMAX');
});

test('requireHold from the robot code: the effective setting holds; the stored one is unchanged', () => {
  connect({ soloRun: { version: 1, requireHold: true } });
  assert.equal(M.robotHoldRequired(M.useRobot.getState()), true);
  assert.equal(M.getRunSettings().requireHold, true);
  assert.equal(M.getStoredRunSettings().requireHold, false);
  connect({ soloRun: { version: 1, requireHold: false } });
  assert.equal(M.getRunSettings().requireHold, false);
  M.useRobot.getState().disconnect();
  assert.equal(M.robotHoldRequired({ status: 'disconnected', hello: { features: { soloRun: { version: 1, requireHold: true } } } }), false);
});

test('the answer buttons press the simulated gamepad 2, only on Kinetic simulator', async () => {
  let sock = connect({ soloRun: { version: 1, requireHold: false } });
  M.pressSimButton('a');
  assert.equal(sock.of('gamepad').length, 0, 'not a simulator: nothing is sent');
  sock = connect({ soloRun: { version: 1, requireHold: false }, sim: true });
  M.pressSimButton('b');
  const first = sock.of('gamepad').at(-1);
  assert.equal(first.slot, M.SIM_ANSWER_SLOT);
  assert.equal(first.enabled, true);
  assert.equal(first.state.b, true);
  assert.equal(first.state.a, false);
  await new Promise((r) => setTimeout(r, M.SIM_PRESS_MS + 200));
  const last = sock.of('gamepad').at(-1);
  assert.equal(last.enabled, false, 'the pad is handed back');
  assert.equal(sock.of('gamepad').some((m) => m.enabled && m.state && m.state.b === false), true, 'released before it is handed back');
  M.useRobot.getState().disconnect();
});
