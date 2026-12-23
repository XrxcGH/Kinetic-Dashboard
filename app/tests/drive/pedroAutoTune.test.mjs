// Unit tests for electron/ipc/pedroAutoTune.ts (item 10 S40; DRIVE-TUNING-SPEC §5.3): the Pedro Pathing 3 AutoTune
// client against a local fake of Pedro's tuning server (GET /api/tuners on an HTTP port, the one-client JSON WebSocket
// on another, both on 127.0.0.1 with free ports).  The fake follows the tuning 1.0.x wire format: inputs carry
// {inputs: {fields: [{id, name, type, defaultValue, ...}]}}, complete.resultCode is a {language: code} map, and a second
// client is accepted and then closed with code 1008.  Both WebSocket paths run: the ws package (a runtime
// with no global WebSocket, C17) and the global one (Node 22+, Electron's main process).  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocketServer, WebSocket as WsClient } from 'ws';
import {
  createPedroClient,
  defaultSocketFactory,
  normalizePedroMessage,
  pedroAutoTuneHandlers,
  pedroHost,
  webSocketKind,
} from '../../electron/ipc/pedroAutoTune.ts';
import { PENDING_HANDLERS } from '../../electron/ipc/pending.ts';

const TUNERS = [
  { id: 'aB3xY9', name: 'Mecanum Tuner', description: 'A procedure to find the directions of mecanum wheels.' },
  { id: 'Qz81kP', name: 'Foresight Tuner', description: 'A procedure for tuning the Foresight Algorithm.' },
];

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closeServer = (server) => new Promise((resolve) => server.close(() => resolve()));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

/**
 * A fake Pedro tuning server.  script(socket, msg, ctx) answers each client message; the default runs one procedure:
 * init → init reply and a confirm card; confirm → inputs; inputs → opModeRunning; stopOpMode → complete.
 */
async function fakePedro({ tuners = TUNERS, tunersStatus = 200, canStop = true, script } = {}) {
  const received = [];
  const closes = [];
  let active = null;
  const http1 = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url.toLowerCase() === '/api/tuners') {
      res.writeHead(tunersStatus, { 'Content-Type': 'application/json' });
      res.end(tunersStatus === 200 ? JSON.stringify(tuners) : 'Internal error.');
    } else {
      res.writeHead(404);
      res.end('Not found.');
    }
  });
  const httpPort = await listen(http1);
  const http2 = http.createServer();
  const wss = new WebSocketServer({ server: http2 });
  const wsPort = await listen(http2);
  const send = (s, o) => s.send(JSON.stringify(o));
  const ctx = { requestId: 0 };
  const defaultScript = (s, m) => {
    if (m.type === 'init') {
      const t = tuners.find((x) => x.id === m.id);
      if (!t) return send(s, { type: 'error', message: 'The requested procedure does not exist, or another procedure is still running.' });
      send(s, { type: 'init', name: t.name });
      send(s, { type: 'confirm', requestId: ++ctx.requestId, title: 'Setup', message: 'Put the robot on the field.', display: null });
    } else if (m.type === 'confirm') {
      send(s, {
        type: 'inputs',
        requestId: ++ctx.requestId,
        inputs: {
          name: 'Setup',
          description: 'Motor names',
          fields: [
            { id: 'HardwareMap Name', name: 'HardwareMap Name', type: 'STRING', defaultValue: 'pinpoint', allowEmpty: false },
            { id: 'Distance', name: 'Distance', type: 'DOUBLE', defaultValue: 48, min: 12, max: 120 },
            { id: 'Pod Type', name: 'Pod Type', type: 'ENUM', defaultValue: 'FOUR_BAR', options: [{ name: 'SWING_ARM', displayName: 'Swing arm' }, { name: 'FOUR_BAR', displayName: 'Four bar' }] },
          ],
        },
        display: { type: 'image', image: 'img1' },
      });
    } else if (m.type === 'inputs') {
      send(s, { type: 'opModeRunning', requestId: ++ctx.requestId, canStop, name: 'Forward Direction Identification', display: null });
    } else if (m.type === 'stopOpMode') {
      send(s, {
        type: 'complete',
        results: { frontLeftDirection: 'REVERSE', 'heading kP': '3.5' },
        resultCode: { JAVA: 'public static MecanumConfig drivetrainConfig = ...;', KOTLIN: 'val x = 1' },
      });
    } else if (m.type === 'abort') {
      s.close(1000, 'Procedure ended.');
    }
  };
  wss.on('connection', (s) => {
    if (active) {
      s.close(1008, 'A tuning client is already connected.');
      return;
    }
    active = s;
    s.on('message', (data) => {
      const m = JSON.parse(data.toString());
      received.push(m);
      (script ?? defaultScript)(s, m, ctx);
    });
    s.on('close', (code) => {
      closes.push(code);
      if (active === s) active = null;
    });
  });
  return {
    httpPort,
    wsPort,
    received,
    closes,
    get active() {
      return active;
    },
    async stop() {
      for (const c of wss.clients) c.terminate();
      wss.close();
      await closeServer(http1);
      await closeServer(http2);
    },
  };
}

function client(fake, kind, extra = {}) {
  const events = [];
  const c = createPedroClient({
    emit: (channel, payload) => events.push({ channel, payload }),
    socket: defaultSocketFactory(kind),
    tunersPort: fake.httpPort,
    socketPort: fake.wsPort,
    ...extra,
  });
  return { c, events, messages: () => events.filter((e) => e.channel === 'pedroAutoTune.message').map((e) => e.payload), phases: () => events.filter((e) => e.channel === 'pedroAutoTune.state').map((e) => e.payload.phase) };
}

async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await tick(10);
  }
}

// ------------------------------------------------------------------------------------------------ contract and wire

test('the handlers cover exactly the pedroAutoTune channels of the contract (S41 removed their stubs from pending.ts)', () => {
  assert.deepEqual(Object.keys(PENDING_HANDLERS).filter((k) => k.startsWith('pedroAutoTune.')), []);
  assert.deepEqual(
    Object.keys(pedroAutoTuneHandlers).sort(),
    ['abort', 'confirm', 'inputs', 'start', 'state', 'stopOpMode', 'tuners'].map((m) => `pedroAutoTune.${m}`),
  );
});

test('normalizePedroMessage flattens the tuning 1.0.x inputs and picks the Java result code', () => {
  const inputs = normalizePedroMessage(
    JSON.stringify({
      type: 'inputs',
      requestId: 7,
      inputs: { name: 'Setup', fields: [
        { id: 'n', name: 'Name', type: 'STRING', defaultValue: 'otos', allowEmpty: true },
        { id: 'i', name: 'Trials', type: 'INT', defaultValue: 3, min: 1 },
        { id: 'b', name: 'Reversed', type: 'BOOLEAN' },
        { id: 'e', name: 'Pods', type: 'ENUM', defaultValue: 'A', options: [{ name: 'A', displayName: 'Pod A' }, { name: 'B', displayName: 'Pod B' }] },
        { id: 'x', name: 'Bad', type: 'COLOR' },
      ] },
      display: { type: 'fourWheelBot' },
    }),
  );
  assert.deepEqual(inputs, {
    type: 'inputs',
    requestId: 7,
    fields: [
      { key: 'n', label: 'Name', type: 'STRING', default: 'otos' },
      { key: 'i', label: 'Trials', type: 'INT', default: 3, min: 1 },
      { key: 'b', label: 'Reversed', type: 'BOOLEAN' },
      { key: 'e', label: 'Pods', type: 'ENUM', default: 'A', options: ['A', 'B'] },
    ],
    display: { type: 'fourWheelBot' },
  });
  // The spec's flat shape is read too.
  assert.deepEqual(normalizePedroMessage('{"type":"inputs","requestId":"r1","fields":[{"key":"k","type":"DOUBLE","default":1.5,"max":2}]}'), {
    type: 'inputs',
    requestId: 'r1',
    fields: [{ key: 'k', type: 'DOUBLE', default: 1.5, max: 2 }],
  });
  assert.deepEqual(normalizePedroMessage('{"type":"complete","results":{"coast kV":"0.017","n":3},"resultCode":{"KOTLIN":"k","JAVA":"j"}}'), {
    type: 'complete',
    results: { 'coast kV': '0.017', n: '3' },
    resultCode: 'j',
  });
  assert.deepEqual(normalizePedroMessage('{"type":"complete","results":{},"resultCode":"code"}'), { type: 'complete', results: {}, resultCode: 'code' });
  assert.deepEqual(normalizePedroMessage('{"type":"complete","results":{}}'), { type: 'complete', results: {} });
  assert.deepEqual(normalizePedroMessage('{"type":"opModeRunning","requestId":4,"canStop":false,"name":"Max Forward Velocity","display":null}'), {
    type: 'opModeRunning',
    requestId: 4,
    canStop: false,
    name: 'Max Forward Velocity',
  });
  assert.deepEqual(normalizePedroMessage('{"type":"confirm","requestId":1,"title":"T","message":"M"}'), { type: 'confirm', requestId: 1, title: 'T', message: 'M' });
  assert.deepEqual(normalizePedroMessage('{"type":"error","message":"Boom."}'), { type: 'error', message: 'Boom.' });
  assert.equal(normalizePedroMessage('{"type":"telemetry"}'), null);
  assert.equal(normalizePedroMessage('not json'), null);
  assert.equal(normalizePedroMessage('[1,2]'), null);
});

test('pedroHost accepts a host name or address and refuses a URL', () => {
  assert.equal(pedroHost(' 192.168.43.1 '), '192.168.43.1');
  assert.equal(pedroHost('robot.local'), 'robot.local');
  assert.throws(() => pedroHost('http://192.168.43.1'), /Invalid robot address/);
  assert.throws(() => pedroHost(5), /host must be a string/);
});

test('C17: the global WebSocket is used when the runtime has one, else the ws package', () => {
  const saved = globalThis.WebSocket;
  try {
    globalThis.WebSocket = undefined;
    assert.equal(webSocketKind(), 'ws');
    globalThis.WebSocket = saved ?? function FakeWebSocket() {};
    assert.equal(webSocketKind(), 'global');
  } finally {
    globalThis.WebSocket = saved;
  }
});

// ------------------------------------------------------------------------------------------------ /api/tuners

test('tuners() lists the procedures and explains an unreachable or failing server', async () => {
  const fake = await fakePedro({ tuners: [...TUNERS, { id: 3 }, { name: 'no id' }] });
  try {
    const { c } = client(fake, 'ws');
    assert.deepEqual(await c.tuners('127.0.0.1'), TUNERS);
  } finally {
    await fake.stop();
  }
  const failing = await fakePedro({ tunersStatus: 500 });
  try {
    await assert.rejects(client(failing, 'ws').c.tuners('127.0.0.1'), /answered .*api\/tuners with HTTP 500/);
  } finally {
    await failing.stop();
  }
  // Nothing listens on the port any more.
  const gone = createPedroClient({ tunersPort: failing.httpPort, socketPort: failing.wsPort });
  await assert.rejects(gone.tuners('127.0.0.1'), /Cannot reach Pedro's tuning server at http:\/\/127\.0\.0\.1:\d+\/api\/tuners .*robot Wi-Fi/);
});

// ------------------------------------------------------------------------------------------------ a whole procedure

for (const kind of ['ws', 'global']) {
  test(`a procedure from init to complete (${kind} WebSocket)`, { skip: kind === 'global' && typeof globalThis.WebSocket !== 'function' }, async () => {
    const fake = await fakePedro();
    try {
      const { c, messages, phases } = client(fake, kind);
      assert.deepEqual(await c.state(), { phase: 'idle' });
      const started = await c.start('127.0.0.1', 'foresight tuner'); // resolved by name, ignoring case and spaces
      assert.deepEqual(started, { phase: 'running', host: '127.0.0.1', procedure: 'Foresight Tuner' });
      assert.deepEqual(fake.received[0], { type: 'init', id: 'Qz81kP' });
      await until(() => messages().some((m) => m.type === 'confirm'));
      assert.deepEqual(messages().slice(0, 2), [
        { type: 'init', name: 'Foresight Tuner' },
        { type: 'confirm', requestId: 1, title: 'Setup', message: 'Put the robot on the field.' },
      ]);

      await c.confirm(1);
      await until(() => messages().some((m) => m.type === 'inputs'));
      const inputs = messages().find((m) => m.type === 'inputs');
      assert.equal(inputs.requestId, 2);
      assert.deepEqual(inputs.fields.map((f) => [f.key, f.type, f.default]), [
        ['HardwareMap Name', 'STRING', 'pinpoint'],
        ['Distance', 'DOUBLE', 48],
        ['Pod Type', 'ENUM', 'FOUR_BAR'],
      ]);
      assert.deepEqual(inputs.fields[2].options, ['SWING_ARM', 'FOUR_BAR']);
      assert.deepEqual(inputs.display, { type: 'image', image: 'img1' });

      await c.inputs(2, { 'HardwareMap Name': 'pinpoint', Distance: 60, 'Pod Type': 'SWING_ARM' });
      await until(() => fake.received.at(-1).type === 'inputs');
      assert.deepEqual(fake.received.at(-1), { type: 'inputs', requestId: 2, values: { 'HardwareMap Name': 'pinpoint', Distance: 60, 'Pod Type': 'SWING_ARM' } });
      await until(() => messages().some((m) => m.type === 'opModeRunning'));

      await c.stopOpMode(3);
      await until(() => fake.received.at(-1).type === 'stopOpMode');
      assert.deepEqual(fake.received.at(-1), { type: 'stopOpMode', requestId: 3 });
      await until(() => phases().includes('complete'));
      const done = messages().find((m) => m.type === 'complete');
      assert.deepEqual(done, {
        type: 'complete',
        results: { frontLeftDirection: 'REVERSE', 'heading kP': '3.5' },
        resultCode: 'public static MecanumConfig drivetrainConfig = ...;',
      });
      assert.deepEqual(await c.state(), { phase: 'complete', host: '127.0.0.1', procedure: 'Foresight Tuner' });
      // The client lets go of the one connection after complete, so Pedro's own page can connect again.
      await until(() => fake.closes.length === 1 && fake.active === null);
      assert.deepEqual(phases(), ['connecting', 'connecting', 'running', 'complete']);
      await assert.rejects(c.confirm(9), /No Pedro procedure is running/);
    } finally {
      await fake.stop();
    }
  });
}

// ------------------------------------------------------------------------------------------------ refusals and failures

test('another client holding the one connection gives the alreadyConnected phase', async () => {
  const fake = await fakePedro();
  const browser = new WsClient(`ws://127.0.0.1:${fake.wsPort}`); // Pedro's page open in a browser
  try {
    await new Promise((r) => browser.on('open', r));
    await until(() => fake.active !== null);
    const { c, phases } = client(fake, 'ws');
    const state = await c.start('127.0.0.1', 'Mecanum Tuner');
    assert.deepEqual(state, { phase: 'alreadyConnected', host: '127.0.0.1', procedure: 'Mecanum Tuner' });
    assert.equal(phases().at(-1), 'alreadyConnected');
    assert.equal(fake.received.length, 0, 'nothing reached the server from the refused client');
  } finally {
    browser.terminate();
    await fake.stop();
  }
});

test('a procedure name the robot does not list is an error that names the listed ones', async () => {
  const fake = await fakePedro();
  try {
    const { c } = client(fake, 'ws');
    const state = await c.start('127.0.0.1', 'OTOS Tuner');
    assert.equal(state.phase, 'error');
    assert.equal(state.error, 'The robot lists no Pedro procedure named "OTOS Tuner" (it lists "Mecanum Tuner" and "Foresight Tuner").');
    assert.equal(fake.received.length, 0);
  } finally {
    await fake.stop();
  }
});

test("the server's error message ends the session and frees the connection", async () => {
  // The id went stale between the list and init (Pedro rescanned): the server answers with an error.
  const fake = await fakePedro({ script: (s) => s.send(JSON.stringify({ type: 'error', message: 'The requested procedure does not exist, or another procedure is still running.' })) });
  try {
    const { c, messages } = client(fake, 'ws');
    const state = await c.start('127.0.0.1', 'Mecanum Tuner');
    assert.deepEqual(state, { phase: 'error', host: '127.0.0.1', procedure: 'Mecanum Tuner', error: 'The requested procedure does not exist, or another procedure is still running.' });
    assert.deepEqual(messages(), [{ type: 'error', message: 'The requested procedure does not exist, or another procedure is still running.' }]);
    await until(() => fake.active === null);
  } finally {
    await fake.stop();
  }
});

test('abort sends abort, closes the socket, and reports closed', async () => {
  const fake = await fakePedro();
  try {
    const { c, phases } = client(fake, 'ws');
    assert.equal((await c.start('127.0.0.1', 'Mecanum Tuner')).phase, 'running');
    await c.abort();
    assert.equal((await c.state()).phase, 'closed');
    await until(() => fake.received.some((m) => m.type === 'abort') && fake.active === null);
    await tick(50);
    assert.equal(phases().at(-1), 'closed', 'the close that follows our own abort is not a lost connection');
    await c.abort(); // nothing open: still fine
    // A new start works after an abort.
    assert.equal((await c.start('127.0.0.1', 'Mecanum Tuner')).phase, 'running');
    await c.abort();
  } finally {
    await fake.stop();
  }
});

test('abort while the socket is still opening closes that socket (it never holds the one connection)', async () => {
  const fake = await fakePedro();
  try {
    const real = defaultSocketFactory('ws');
    let release;
    const gate = new Promise((r) => (release = r));
    const { c, phases } = client(fake, 'ws', {
      // The socket opens only after abort() has run (a slow require, a slow network).
      socket: async (url, on) => {
        await gate;
        return real(url, on);
      },
    });
    const pending = c.start('127.0.0.1', 'Mecanum Tuner');
    await until(() => phases().length === 2); // the procedure was resolved; the socket is opening
    await c.abort();
    release();
    assert.equal((await pending).phase, 'closed');
    await tick(100);
    assert.equal(fake.active, null, 'the late socket was closed');
    assert.equal(fake.received.length, 0, 'no init was sent on it');
    // A new start is not blocked by it.
    assert.equal((await c.start('127.0.0.1', 'Mecanum Tuner')).phase, 'running');
    await c.abort();
  } finally {
    await fake.stop();
  }
});

test('stopOpMode is refused for a step that cannot stop; start is refused while one runs', async () => {
  const fake = await fakePedro({ canStop: false });
  try {
    const { c, messages } = client(fake, 'ws');
    await c.start('127.0.0.1', 'Foresight Tuner');
    await assert.rejects(c.start('127.0.0.1', 'Foresight Tuner'), /already running/);
    await c.confirm(1);
    await until(() => messages().some((m) => m.type === 'inputs'));
    await c.inputs(2, { Distance: 48 });
    await until(() => messages().some((m) => m.type === 'opModeRunning'));
    await assert.rejects(c.stopOpMode(3), /Kinetic cannot stop this Pedro step\. Use the Driver Station STOP\./);
    assert.ok(!fake.received.some((m) => m.type === 'stopOpMode'));
    await assert.rejects(c.inputs(2, { Distance: Number.NaN }), /values\.Distance must be/);
    await assert.rejects(c.confirm(undefined), /requestId must be/);
    await c.abort();
  } finally {
    await fake.stop();
  }
});

test('a dropped connection during a procedure is reported as lost', async () => {
  const fake = await fakePedro();
  try {
    const { c } = client(fake, 'ws');
    await c.start('127.0.0.1', 'Mecanum Tuner');
    await until(() => fake.active !== null);
    fake.active.terminate(); // robot off or out of Wi-Fi range
    let s = await c.state();
    for (const end = Date.now() + 2000; s.phase !== 'error' && Date.now() < end; s = await c.state()) await tick(10);
    assert.equal(s.phase, 'error');
    assert.match(s.error, /connection to Pedro's tuning server was lost/);
  } finally {
    await fake.stop();
  }
});

test('a server that never answers init times out', async () => {
  const fake = await fakePedro({ script: () => {} });
  try {
    const { c } = client(fake, 'ws', { startTimeoutMs: 150 });
    const state = await c.start('127.0.0.1', 'Mecanum Tuner');
    assert.equal(state.phase, 'error');
    assert.match(state.error, /did not answer/);
    await until(() => fake.active === null);
  } finally {
    await fake.stop();
  }
});

test('no WebSocket server on the port is a connection error', async () => {
  const fake = await fakePedro();
  const { c } = client(fake, 'ws', { socketPort: fake.httpPort }); // HTTP only: the upgrade fails
  try {
    const state = await c.start('127.0.0.1', 'Mecanum Tuner');
    assert.equal(state.phase, 'error');
    assert.match(state.error, /Cannot connect to Pedro's tuning server at ws:\/\/127\.0\.0\.1:\d+/);
  } finally {
    await fake.stop();
  }
});
