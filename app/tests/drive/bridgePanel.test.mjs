// Tests for the Pedro Pathing 3 AutoTune bridge panel (item 10 S41; DRIVE-TUNING-SPEC §5.3;
// app/src/pages/drivetuning/BridgePanel.tsx).  The panel with its model (bridgeModel.ts) and its store (bridgeStore.ts) is
// bundled with esbuild (the panel is .tsx, which node --test cannot load; the desktop-only modules are stand-ins) and
// driven by the S40 client (electron/ipc/pedroAutoTune.ts createPedroClient) against a local fake of Pedro's tuning
// server, the same way the desktop app forwards the pedroAutoTune events: the card order, the red acknowledgment before
// a canStop false step, the STOP plan on the wire, the inputs with their types and bounds, the results mapped into the
// same Apply rows as Kinetic's own tests (pageStore accept, then applyModel targetsForKey), unknown keys and binding,
// resultCode read-only, competition mode and the plain browser, and the page wiring (pedro3 only).  Generic names only.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { WebSocketServer } from 'ws';
import { createPedroClient, defaultSocketFactory } from '../../electron/ipc/pedroAutoTune.ts';
import { pedro3Targets } from '../../src/tuning/drive/profiles/pedro3.ts';
import { resolveTargets, targetsFor } from '../../src/tuning/drive/targetMap.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

// ------------------------------------------------------------------------------------------------ the bundle

let tmp = null;
/** The bundled panel model: bridgeModel.ts, bridgeStore.ts, and the panel, plus the page store and applyModel the Apply step uses. */
let M = null;

/** Stand-ins for the desktop-only modules (the IPC bridge, the robot store, toasts, and the project readers). */
const STUBS = [
  [/[\\/]lib[\\/]ipc(\.ts)?$/, "export const isElectron = false; export const native = {}; export function onNative() { return () => {}; } export function ipcErrorText(e) { return String(e && e.message || e); }"],
  [/[\\/]robot[\\/]store(\.ts)?$/, 'export function useRobot() { return undefined; } export function robotRequestsBlocked() { return false; }'],
  [/[\\/]robot[\\/]robotUrls(\.ts)?$/, 'export function robotEndpointAt(host, port) { return { host: host.trim(), port }; }'],
  [/[\\/]components[\\/]toast(\.tsx)?$/, 'export const toasts = []; export function notify(text, kind) { toasts.push({ text, kind }); return toasts.length; }'],
  [/^\.[\\/]driveData$/, 'export function useTargets() { return []; }'],
];

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-bridge-'));
  const outfile = path.join(tmp, 'bridge.cjs');
  const src = (rel) => JSON.stringify(path.join(APP, rel).replace(/\\/g, '/'));
  await build({
    stdin: {
      contents: [
        `export * from ${src('src/pages/drivetuning/BridgePanel.tsx')};`,
        `export * from ${src('src/pages/drivetuning/bridgeModel.ts')};`,
        `export * from ${src('src/pages/drivetuning/bridgeStore.ts')};`,
        `export { drivePage, useDrivePage } from ${src('src/pages/drivetuning/pageStore.ts')};`,
        `export { targetKey, targetsForKey } from ${src('src/pages/drivetuning/applyModel.ts')};`,
        `export { PEDRO_FINGERPRINTS, pedroFingerprint } from ${src('src/tuning/drive/pedroAutoTune.ts')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'bridge.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'desktop-stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => {
            const hit = STUBS.findIndex(([re]) => re.test(args.path));
            return hit >= 0 ? { path: String(hit), namespace: 'stub' } : undefined;
          });
          b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[Number(args.path)][1], loader: 'js' }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(outfile);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A fresh panel and page store. */
function fresh() {
  M.bridge.preview(null);
  M.drivePage.reset();
}

// ------------------------------------------------------------------------------------------------ the fake server

const TUNERS = [
  { id: 'r7Kp2a', name: 'Pinpoint Tuner', description: 'Finds the Pinpoint pod offsets and directions.' },
  { id: 'Qz81kP', name: 'Foresight Tuner', description: 'Tunes the Foresight follower.' },
];

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closeServer = (server) => new Promise((resolve) => server.close(() => resolve()));
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

/** A fake Pedro tuning server (tuning 1.0.x wire format); script(send, msg, ctx) answers each client message. */
async function fakePedro(script) {
  const received = [];
  const http1 = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url.toLowerCase() === '/api/tuners') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(TUNERS));
    } else {
      res.writeHead(404);
      res.end('Not found.');
    }
  });
  const httpPort = await listen(http1);
  const http2 = http.createServer();
  const wss = new WebSocketServer({ server: http2 });
  const wsPort = await listen(http2);
  const ctx = { requestId: 0 };
  wss.on('connection', (s) => {
    const send = (o) => s.send(JSON.stringify(o));
    s.on('message', (data) => {
      const m = JSON.parse(data.toString());
      received.push(m);
      if (m.type === 'abort') s.close(1000, 'Procedure ended.');
      else script(send, m, ctx);
    });
  });
  return {
    httpPort,
    wsPort,
    received,
    types: () => received.map((m) => m.type),
    async stop() {
      for (const c of wss.clients) c.terminate();
      wss.close();
      await closeServer(http1);
      await closeServer(http2);
    },
  };
}

/** The S40 client, with its events forwarded into the panel's store as the desktop app forwards them. */
function clientFor(fake) {
  return createPedroClient({
    emit: (channel, payload) => M.bridge.event(channel === 'pedroAutoTune.message' ? { kind: 'message', message: payload } : { kind: 'state', state: payload }),
    socket: defaultSocketFactory('ws'),
    tunersPort: fake.httpPort,
    socketPort: fake.wsPort,
  });
}

async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await tick();
  }
}

const session = () => M.useBridge.getState().session;

/** The pinpoint-resolved Pedro 3 targets for a mecanum drive (the anchors a project read gives). */
function pedroTargets() {
  const anchor = (field) => ({ file: 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/pedroPathing/Constants.java', classChain: ['Constants'], runtime: `org.firstinspires.ftc.teamcode.pedroPathing.Constants.${field}` });
  const list = targetsFor(pedro3Targets, { drive: 'mecanum', localizer: 'pinpoint' });
  return resolveTargets(list, { ForesightConfig: anchor('foresight'), MecanumConfig: anchor('drive'), PinpointConfig: anchor('localizer') }).targets;
}

// ------------------------------------------------------------------------------------------------ card order and the red card

test('card order, the red card before a canStop false step, and STOP sends abort only', async () => {
  fresh();
  const fake = await fakePedro((send, m, ctx) => {
    if (m.type === 'init') {
      send({ type: 'init', name: 'Foresight Tuner' });
      send({ type: 'confirm', requestId: ++ctx.requestId, title: 'Setup', message: 'Put the robot on the field.', display: null });
    } else if (m.type === 'confirm' && m.requestId === 1) {
      send({ type: 'confirm', requestId: ++ctx.requestId, title: 'Max Forward Velocity', message: 'The robot drives forward at full power.' });
    } else if (m.type === 'confirm' && m.requestId === 2) {
      send({ type: 'opModeRunning', requestId: ++ctx.requestId, canStop: false, name: 'Max Forward Velocity' });
    }
  });
  const c = clientFor(fake);
  try {
    const st = await c.start('127.0.0.1', 'Foresight Tuner');
    assert.equal(st.phase, 'running');
    await until(() => session().card?.kind === 'confirm');
    let card = session().card;
    assert.equal(card.title, 'Setup');
    assert.equal(card.cannotStop, false);
    assert.equal(M.bridgeNeedsAck(card), false);
    assert.equal(M.bridgeContinueBlocked(card, null), null);

    await c.confirm(card.requestId);
    await until(() => session().card?.requestId === 2);
    card = session().card;
    assert.equal(card.kind, 'confirm');
    assert.equal(card.cannotStop, true, 'Max Forward Velocity cannot be stopped from Kinetic');
    assert.equal(M.bridgeNeedsAck(card), true);
    assert.equal(M.bridgeContinueBlocked(card, null), M.BRIDGE_ACK_FIRST);
    assert.equal(M.bridgeContinueBlocked(card, 1), M.BRIDGE_ACK_FIRST, 'an acknowledgment of an earlier card does not count');
    assert.equal(M.bridgeContinueBlocked(card, 2), null);
    assert.equal(M.BRIDGE_NO_STOP_TEXT, 'Kinetic cannot stop this Pedro step. Keep a hand on the Driver Station STOP.');
    assert.deepEqual([...M.BRIDGE_KINETIC_INSTEAD], ['VMAX', 'DECEL']);

    await c.confirm(2);
    await until(() => session().card?.kind === 'running');
    card = session().card;
    assert.equal(card.canStop, false);
    assert.equal(card.warnNow, false, 'the red card was shown before this step started');
    assert.deepEqual(session().steps, ['Setup', 'Max Forward Velocity']);
    assert.equal(M.bridgeContinueBlocked(card, 3), 'No step is waiting.');

    const sent = await M.bridgeStop(session(), c);
    assert.deepEqual(sent, ['abort']);
    await until(() => fake.types().includes('abort'));
    assert.deepEqual(fake.types(), ['init', 'confirm', 'confirm', 'abort']);
    await until(() => session().state.phase === 'closed');
  } finally {
    await c.abort();
    await fake.stop();
  }
});

test('a canStop false step Kinetic did not know warns while it runs', async () => {
  fresh();
  const fake = await fakePedro((send, m, ctx) => {
    if (m.type === 'init') {
      send({ type: 'init', name: 'Foresight Tuner' });
      send({ type: 'confirm', requestId: ++ctx.requestId, title: 'Team Step', message: 'A step the team added.' });
    } else if (m.type === 'confirm') {
      send({ type: 'opModeRunning', requestId: ++ctx.requestId, canStop: false, name: 'Team Step' });
    }
  });
  const c = clientFor(fake);
  try {
    await c.start('127.0.0.1', 'Foresight Tuner');
    await until(() => session().card?.kind === 'confirm');
    assert.equal(session().card.cannotStop, false);
    await c.confirm(1);
    await until(() => session().card?.kind === 'running');
    assert.equal(session().card.warnNow, true);
    assert.deepEqual(session().noStopSteps, ['Team Step'], 'learned for the rest of the session');
  } finally {
    await c.abort();
    await fake.stop();
  }
});

// ------------------------------------------------------------------------------------------------ inputs and STOP with stopOpMode

test('inputs with types and bounds, then STOP sends stopOpMode and abort, in that order', async () => {
  fresh();
  const fields = [
    { id: 'HardwareMap Name', name: 'HardwareMap Name', type: 'STRING', defaultValue: 'pinpoint' },
    { id: 'Distance', name: 'Distance', type: 'DOUBLE', defaultValue: 48, min: 12, max: 120 },
    { id: 'Trials', name: 'Trials', type: 'INT', defaultValue: 3, min: 1 },
    { id: 'Reverse', name: 'Reverse', type: 'BOOLEAN' },
    { id: 'Pod Type', name: 'Pod Type', type: 'ENUM', defaultValue: 'FOUR_BAR', options: [{ name: 'SWING_ARM' }, { name: 'FOUR_BAR' }] },
  ];
  const fake = await fakePedro((send, m, ctx) => {
    if (m.type === 'init') {
      send({ type: 'init', name: 'Pinpoint Tuner' });
      send({ type: 'confirm', requestId: ++ctx.requestId, title: 'Setup', message: 'Place the robot.' });
    } else if (m.type === 'confirm') {
      send({ type: 'inputs', requestId: ++ctx.requestId, inputs: { name: 'Setup', fields } });
    } else if (m.type === 'inputs') {
      send({ type: 'opModeRunning', requestId: ++ctx.requestId, canStop: true, name: 'Forward Push' });
    }
  });
  const c = clientFor(fake);
  try {
    await c.start('127.0.0.1', 'Pinpoint Tuner');
    await until(() => session().card?.kind === 'confirm');
    await c.confirm(1);
    await until(() => session().card?.kind === 'inputs');
    const card = session().card;
    assert.deepEqual(card.fields.map((f) => f.type), ['STRING', 'DOUBLE', 'INT', 'BOOLEAN', 'ENUM']);
    assert.deepEqual(card.fields.map(M.bridgeFieldHint), ['Text', 'Number from 12 to 120', 'Whole number, at least 1', 'Yes or no', 'One of 2 options']);

    const text = M.bridgeInputText(card.fields);
    assert.deepEqual(text, { 'HardwareMap Name': 'pinpoint', Distance: '48', Trials: '3', Reverse: false, 'Pod Type': 'FOUR_BAR' });
    const errorsFor = (t) => {
      const values = M.bridgeInputValues(card.fields, t);
      return { values, errors: errorsOf(card.fields, values) };
    };
    assert.deepEqual(errorsFor(text).errors, {});
    assert.deepEqual(errorsFor({ ...text, Distance: '200' }).errors, { Distance: 'Use a value from 12 to 120.' });
    assert.deepEqual(errorsFor({ ...text, Distance: '' }).errors, { Distance: 'Enter a number.' });
    assert.deepEqual(errorsFor({ ...text, Trials: '2.5' }).errors, { Trials: 'Enter a whole number.' });

    const { values } = errorsFor({ ...text, Distance: '60', Reverse: true });
    await c.inputs(card.requestId, values);
    await until(() => session().card?.kind === 'running');
    assert.equal(fake.received.find((m) => m.type === 'inputs').values.Distance, 60);
    assert.equal(fake.received.find((m) => m.type === 'inputs').values.Reverse, true);
    assert.equal(session().card.canStop, true);

    const sent = await M.bridgeStop(session(), c);
    assert.deepEqual(sent, ['stopOpMode', 'abort']);
    await until(() => fake.types().includes('abort'));
    assert.deepEqual(fake.types(), ['init', 'confirm', 'inputs', 'stopOpMode', 'abort']);
    assert.equal(fake.received.find((m) => m.type === 'stopOpMode').requestId, 3);
  } finally {
    await c.abort();
    await fake.stop();
  }
});

/** pedroInputErrors through the panel's values (imported from the S40 page model). */
let errorsOf;
before(async () => {
  ({ pedroInputErrors: errorsOf } = await import('../../src/tuning/drive/pedroAutoTune.ts'));
});

test('STOP still sends abort when stopOpMode fails, and reports the failure', async () => {
  const calls = [];
  const api = {
    stopOpMode: async () => {
      calls.push('stopOpMode');
      throw new Error('The socket closed.');
    },
    abort: async () => void calls.push('abort'),
  };
  const running = { state: { phase: 'running' }, card: { kind: 'running', requestId: 7, name: 'Forward Push', canStop: true, warnNow: false }, steps: [], noStopSteps: [] };
  await assert.rejects(M.bridgeStop(running, api), /socket closed/);
  assert.deepEqual(calls, ['stopOpMode', 'abort']);
  calls.length = 0;
  assert.deepEqual(await M.bridgeStop({ ...running, card: null }, api), ['abort']);
  assert.deepEqual(calls, ['abort']);
});

// ------------------------------------------------------------------------------------------------ results into Apply

test('complete: results map into the same Apply rows as Kinetic’s own tests, unknown keys bind, resultCode stays text', async () => {
  fresh();
  const fake = await fakePedro((send, m) => {
    if (m.type === 'init') {
      send({ type: 'init', name: 'Foresight Tuner' });
      send({
        type: 'complete',
        results: {
          maxAchievableForwardVelocity: '61.2',
          maxAchievableStrafeVelocity: '48.7',
          naturalForwardDeceleration: '55.4',
          'heading kP': '2.15',
          'coast kV': 'NaN',
          teamTrimOffset: '0.25',
        },
        resultCode: { JAVA: 'public static ForesightConfig foresight = ...;', KOTLIN: 'val foresight = 1' },
      });
    }
  });
  const c = clientFor(fake);
  try {
    await c.start('127.0.0.1', 'Foresight Tuner');
    await until(() => session().results && session().state.phase === 'complete');
  } finally {
    await c.abort();
    await fake.stop();
  }
  const s = session();
  assert.equal(s.resultCode, 'public static ForesightConfig foresight = ...;');
  const { mapPedroResults } = await import('../../src/tuning/drive/pedroAutoTune.ts');
  const targets = pedroTargets();
  const map = mapPedroResults(s.procedure, s.results);
  let rows = M.bridgeResultRows(map, targets);
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(byKey.maxAchievableForwardVelocity.kind, 'apply');
  assert.equal(byKey.maxAchievableForwardVelocity.value, 61.2);
  assert.deepEqual(byKey.maxAchievableForwardVelocity.applyTargets.map((t) => t.id), ['ForesightConfig.maxAchievableForwardVelocity']);
  assert.equal(byKey['heading kP'].kind, 'apply');
  assert.deepEqual(byKey['heading kP'].applyTargets.map((t) => t.id), ['ForesightConfig.headingFeedback.kP']);
  assert.equal(byKey['coast kV'].kind, 'invalid');
  assert.match(byKey['coast kV'].reason, /never written/);
  assert.equal(byKey.teamTrimOffset.kind, 'unknown', 'unknown keys appear raw with "Bind to a field"');
  assert.equal(byKey.teamTrimOffset.raw, '0.25');

  // Bind the unknown key to a field: a negative deceleration is refused, a positive gain is taken.
  const bindable = M.bridgeBindable(targets);
  assert.ok(bindable.every((t) => !t.readOnly && t.measuredBy?.length));
  rows = M.bridgeResultRows(map, targets, { teamTrimOffset: 'ForesightConfig.brake.kV' });
  const bound = rows.find((r) => r.key === 'teamTrimOffset');
  assert.equal(bound.kind, 'bound');
  assert.equal(bound.value, 0.25);
  assert.deepEqual(bound.applyTargets.map((t) => t.id), ['ForesightConfig.brake.kV']);
  const refused = M.bridgeResultRows(mapPedroResults('Foresight Tuner', { other: '-3' }), targets, { other: 'ForesightConfig.brake.kV' })[0];
  assert.equal(refused.kind, 'invalid');

  // Accept: the analyses go through pageStore accept, then Apply's targetsForKey finds every value's rows.
  const analyses = M.bridgeAnalyses(rows, 'Foresight Tuner', { drive: 'mecanum', localizer: 'pinpoint' });
  assert.deepEqual(analyses.map((a) => a.test).sort(), ['DECEL', 'HEADING_ID', 'TRANSLATIONAL_ID', 'VMAX']);
  const vmax = analyses.find((a) => a.test === 'VMAX');
  assert.deepEqual(vmax.produces, ['vmax']);
  assert.deepEqual(vmax.values.map((v) => [v.key, v.value]), [
    ['maxAchievableForwardVelocity', 61.2],
    ['maxAchievableStrafeVelocity', 48.7],
  ]);
  assert.match(vmax.values[0].estimator, /^Pedro AutoTune, Foresight Tuner$/);
  M.drivePage.chooseProfile('pedro3', false);
  for (const a of analyses) M.drivePage.accept(a, 'default', [], false);
  const page = M.useDrivePage.getState();
  const applyRows = Object.values(page.acceptedValues).flatMap((v) => M.targetsForKey(targets, v.key).map((t) => [t.id, v.value]));
  assert.deepEqual(applyRows.sort(), [
    ['ForesightConfig.brake.kV', 0.25],
    ['ForesightConfig.headingFeedback.kP', 2.15],
    ['ForesightConfig.maxAchievableForwardVelocity', 61.2],
    ['ForesightConfig.maxAchievableStrafeVelocity', 48.7],
    ['ForesightConfig.naturalForwardDeceleration', 55.4],
  ]);
  assert.ok(page.resultKeys.includes('vmax'));
  assert.ok(!Object.values(page.acceptedValues).some((v) => String(v.value).includes('ForesightConfig')), 'resultCode is never a value');
});

test('error {message} and already connected reach the panel as their own states', async () => {
  fresh();
  const fake = await fakePedro((send, m) => {
    if (m.type === 'init') {
      send({ type: 'init', name: 'Foresight Tuner' });
      send({ type: 'error', message: 'The robot drifted, so Pedro stopped the procedure.' });
    }
  });
  const c = clientFor(fake);
  try {
    await c.start('127.0.0.1', 'Foresight Tuner');
    await until(() => session().state.phase === 'error');
    assert.equal(session().error, 'The robot drifted, so Pedro stopped the procedure.');
    assert.equal(session().card, null);
  } finally {
    await c.abort();
    await fake.stop();
  }
  fresh();
  M.bridge.event({ kind: 'state', state: { phase: 'connecting', host: '127.0.0.1', procedure: 'Foresight Tuner' } });
  M.bridge.event({ kind: 'state', state: { phase: 'alreadyConnected', host: '127.0.0.1', procedure: 'Foresight Tuner' } });
  assert.equal(session().state.phase, 'alreadyConnected');
  assert.match(M.BRIDGE_ALREADY_FIX, /Close the other tab/);
});

// ------------------------------------------------------------------------------------------------ safety and the store

test('competition mode comes first and sends nothing; a plain browser shows the desktop-app line', () => {
  assert.equal(M.bridgeSendBlocked({ desktop: true, competition: true }), M.BRIDGE_COMPETITION);
  assert.equal(M.bridgeSendBlocked({ desktop: false, competition: true }), M.BRIDGE_COMPETITION);
  assert.equal(M.bridgeSendBlocked({ desktop: false, competition: false }), M.BRIDGE_DESKTOP_ONLY);
  assert.equal(M.bridgeSendBlocked({ desktop: true, competition: false }), null);
  assert.match(M.BRIDGE_DESKTOP_ONLY, /available in the Kinetic desktop app/);
  // The panel's send wrapper checks the block (and the preview) before every native call.
  const panel = read('src/pages/drivetuning/BridgePanel.tsx');
  assert.match(panel, /if \(blocked \|\| useBridge\.getState\(\)\.preview\) return undefined;/);
  assert.match(panel, /if \(blocked \|\| s\.preview\) return;/);
});

test('a preview (the audit seed) ignores real events, and a new connection clears the last session’s choices', () => {
  fresh();
  M.bridge.preview({ session: { state: { phase: 'complete' }, card: null, steps: ['Setup'], noStopSteps: [], results: { a: '1' } } });
  M.bridge.event({ kind: 'state', state: { phase: 'connecting' } });
  assert.equal(session().state.phase, 'complete');
  fresh();
  M.useBridge.setState({ bindings: { a: 'x' }, accepted: true, ackedFor: 3 });
  M.bridge.event({ kind: 'state', state: { phase: 'connecting', host: '127.0.0.1', procedure: 'Foresight Tuner' } });
  const st = M.useBridge.getState();
  assert.deepEqual([st.bindings, st.accepted, st.ackedFor], [{}, false, null]);
});

test('the drift check warns only for a known procedure file that matches an older version', async () => {
  assert.deepEqual(await M.bridgeDriftWarnings([{ path: 'TeamCode/src/ForesightTuner.java', text: 'class ForesightTuner { /* team edit */ int x; }' }]), []);
  assert.deepEqual(await M.bridgeDriftWarnings([{ path: 'TeamCode/src/Unrelated.java', text: 'class Unrelated {}' }]), []);
  // A team copy that matches an older upstream version warns, naming the file and the fixes it lacks.  The fingerprint
  // of a made-up file is added to the bundle's table for this check only (the real table holds no code to hash).
  const text = 'package org.example;\nimport a.b;\nclass ForesightTuner { int made_up_for_the_test; }';
  const versions = M.PEDRO_FINGERPRINTS.procedures.ForesightTuner.versions;
  const extra = { sha256: await M.pedroFingerprint(text), status: 'older', upstream: 'test', basis: 'test', missing: ['nanGuards', 'driftAbort'] };
  versions.push(extra);
  try {
    const warnings = await M.bridgeDriftWarnings([{ path: 'C:\\Robot\\TeamCode\\src\\ForesightTuner.java', text }]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^ForesightTuner\.java matches an older Pedro Quickstart procedure, which lacks its NaN guards and its drift abort/);
  } finally {
    versions.splice(versions.indexOf(extra), 1);
  }
});

test('steps so far: the last step is current while a card waits, stopped when the session ended without results', () => {
  const base = { state: { phase: 'running' }, steps: ['Setup', 'Max Forward Velocity'], noStopSteps: [] };
  const card = { kind: 'confirm', requestId: 2, title: 'Max Forward Velocity', message: '', cannotStop: true };
  assert.deepEqual([0, 1].map((i) => M.bridgeStepStatus({ ...base, card }, i)), ['done', 'current']);
  assert.deepEqual([0, 1].map((i) => M.bridgeStepStatus({ ...base, state: { phase: 'closed' }, card: null }, i)), ['done', 'stopped']);
  assert.deepEqual([0, 1].map((i) => M.bridgeStepStatus({ ...base, state: { phase: 'error' }, card: null }, i)), ['done', 'stopped']);
  assert.equal(M.bridgeStepStatus({ ...base, state: { phase: 'closed' }, card: null, results: { a: '1' } }, 1), 'done');
  assert.equal(M.bridgeStepStatus({ ...base, state: { phase: 'complete' }, card: null, results: {} }, 1), 'done');
});

// ------------------------------------------------------------------------------------------------ wiring

test('wiring: RunStep offers the bridge for pedro3 only, the page shows it in place of Run tests, and the seed is dev-only', () => {
  const run = read('src/pages/drivetuning/RunStep.tsx');
  assert.match(run, /const offerBridge = useDrivePage\(\(s\) => s\.profile\) === BRIDGE_PROFILE;/);
  assert.match(run, /\{offerBridge && <BridgeOffer testActive=\{testActive\} \/>\}/);
  assert.equal(M.BRIDGE_PROFILE, 'pedro3');
  const page = read('src/pages/DriveTuningPage.tsx');
  assert.match(page, /const bridgeOpen = useBridge\(\(s\) => s\.open\) && page\.profile === BRIDGE_PROFILE;/);
  assert.match(page, /current\.id === 'run' && !bridgeOpen && <RunStep/);
  assert.match(page, /current\.id === 'run' && bridgeOpen && <BridgePanel/);
  assert.match(page, /if \(import\.meta\.env\.DEV\) void import\('\.\/drivetuning\/bridgeAuditSeed\.dev'\);/);
  const seed = read('src/pages/drivetuning/bridgeAuditSeed.dev.ts');
  assert.match(seed, /if \(G\.__kineticAudit\) G\.__kineticDriveBridgeSeed = seed;/);
  // Pedro's generated code is rendered as text only; no writer, clipboard, or file call takes it.
  const panel = ['BridgePanel.tsx', 'bridgeModel.ts', 'bridgeStore.ts', 'BridgeOffer.tsx', 'BridgePicker.tsx', 'BridgeConfirmCard.tsx', 'bridgeCountdown.ts', 'BridgeStepCards.tsx', 'BridgeResults.tsx']
    .map((f) => read(`src/pages/drivetuning/${f}`))
    .join('\n');
  assert.match(panel, /<pre className="mono" tabIndex=\{0\} aria-label="Pedro’s generated code, read only">\s*\{session\.resultCode\}\s*<\/pre>/);
  assert.ok(!/clipboard|writeTargets|writeText/.test(panel));
  // Every native call goes through native.pedroAutoTune or the project readers; no socket or fetch of its own.
  assert.ok(!/new WebSocket|fetch\(/.test(panel));
});
