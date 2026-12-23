// Competition mode in the app (API-DESIGN 8.6; plan item5-roles C1).  Part 1: the pure words and remembered-host list
// (src/robot/competitionStatus.ts) for each state: local on, robot message, remembered host, connected, and replay.
// Part 2: the robot store's behavior (src/robot/store.ts and src/robot/competition.ts), bundled with esbuild into a
// fresh OS temp folder and run against a fake WebSocket and a fake fetch: while the setting is on the store opens no
// socket and makes no HTTP request, the robot's announcement pauses the reconnect loop and is remembered, and a
// remembered robot's failure says "competition mode" instead of probing for the Kinetic library.  Nothing is written
// inside the repository; fixtures are generic (no team's names).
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
  COMPETITION_LOCAL_ERROR,
  COMPETITION_NOT_TOLD,
  COMPETITION_OFF_TEXT,
  competitionBannerText,
  competitionOffHint,
  competitionStatusText,
  forgetHost,
  isRememberedHost,
  isRobotUrl,
  rememberHost,
} from '../src/robot/competitionStatus.ts';
import { COMPETITION_FLAG_FILE, COMPETITION_OPMODE, MATCH_RULES } from '../shared/protocol.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MSG = { t: 'competition', enabled: true, sources: ['app'], closingInMs: 250, flagFile: COMPETITION_FLAG_FILE, message: 'Kinetic is off for competition mode.' };
const base = { local: false, robot: null, remembered: false, status: 'disconnected', source: 'live', host: '192.168.43.1' };

// ------------------------------------------------------------------------------------------------ part 1: pure

test('status text: the app setting on wins over everything but a replay', () => {
  const t = competitionStatusText({ ...base, local: true, robot: MSG, remembered: true });
  assert.equal(t.kind, 'local');
  assert.equal(t.full, COMPETITION_OFF_TEXT);
  assert.equal(t.full, 'Off: competition mode');
  assert.equal(t.short, 'Off');
  assert.equal(t.tone, 'muted');
  assert.match(t.long, /^Competition mode is on in Settings, so Kinetic does not connect to the robot\./);
});

test('status text: the robot message names the two ways back', () => {
  const t = competitionStatusText({ ...base, robot: MSG });
  assert.equal(t.kind, 'robot');
  assert.equal(t.full, 'Off: competition mode');
  assert.ok(t.long.startsWith(MSG.message));
  assert.ok(t.long.includes(`"${COMPETITION_OPMODE}"`), 'the Driver Station OpMode');
  assert.ok(t.long.includes(`adb shell rm ${COMPETITION_FLAG_FILE}`), 'the flag file');
  // An empty message falls back to the default sentence.
  assert.match(competitionStatusText({ ...base, robot: { ...MSG, message: '' } }).long, /^The robot turned Kinetic off for competition mode\./);
  // The simulator restarts instead.
  assert.match(competitionStatusText({ ...base, robot: MSG, host: 'localhost' }).long, /Restart the simulator/);
});

test('status text: a remembered host says competition mode, not "no library"', () => {
  const t = competitionStatusText({ ...base, remembered: true });
  assert.equal(t.kind, 'remembered');
  assert.equal(t.tone, 'warn');
  assert.equal(t.long, competitionOffHint('192.168.43.1'));
  assert.match(t.long, /^Kinetic is off on this robot: competition mode\. Turn it off with the Driver Station OpMode "Kinetic Competition Mode", or adb shell rm \/sdcard\/FIRST\/kinetic\.competition\.$/);
  assert.doesNotMatch(t.long, /library/i);
});

test('status text: connected and replay', () => {
  const c = competitionStatusText({ ...base, status: 'connected', remembered: true });
  assert.equal(c.kind, 'connected');
  assert.equal(c.tone, 'ok');
  const r = competitionStatusText({ ...base, local: true, status: 'connected', source: 'replay' });
  assert.equal(r.kind, 'replay', 'a replay reads a file: competition mode does not stop it');
  assert.equal(r.tone, 'info');
  assert.match(r.long, /Competition mode is on/);
  assert.equal(competitionStatusText(base).kind, 'none');
});

test('remembered hosts: case and spaces ignored, newest first, at most 8, junk ignored', () => {
  assert.equal(isRememberedHost(['192.168.43.1'], ' 192.168.43.1 '), true);
  assert.equal(isRememberedHost(['LocalHost'], 'localhost'), true);
  assert.equal(isRememberedHost(['192.168.43.1'], '192.168.49.1'), false);
  assert.equal(isRememberedHost('192.168.43.1', '192.168.43.1'), false, 'not a list');
  assert.equal(isRememberedHost(null, 'x'), false);
  assert.equal(isRememberedHost(['x'], ''), false);
  assert.deepEqual(rememberHost(['a', 'b'], 'B'), ['b', 'a']);
  assert.deepEqual(rememberHost({}, 'a'), ['a']);
  assert.deepEqual(rememberHost([1, null, 'a'], 'c'), ['c', 'a']);
  assert.equal(rememberHost(['1', '2', '3', '4', '5', '6', '7', '8'], '9').length, 8);
  assert.deepEqual(forgetHost(['a', 'B', 'c'], 'b'), ['a', 'c']);
  assert.deepEqual(forgetHost(undefined, 'b'), []);
});

test('robot URLs: the robot address and the Control Hub and phone addresses', () => {
  assert.equal(isRobotUrl('http://192.168.43.1:5800/', 'localhost'), true);
  assert.equal(isRobotUrl('http://192.168.49.1:8080/stream', 'localhost'), true);
  assert.equal(isRobotUrl('http://10.0.0.5:5800/', '10.0.0.5'), true);
  assert.equal(isRobotUrl('http://localhost:8081/cam', '192.168.43.1'), false, 'a webcam server on this laptop');
  assert.equal(isRobotUrl('not a url', '192.168.43.1'), true, 'unparsable counts as the robot (it is not loaded)');
});

test('banner and toasts: the rule numbers come from MATCH_RULES; the not-told text is the spec sentence', () => {
  const b = competitionBannerText();
  assert.ok(b.includes(MATCH_RULES.telemetry) && b.includes(MATCH_RULES.wireless));
  assert.match(b, /^Competition mode: Kinetic will not connect to the robot\. FTC rules R\d+ and R\d+ allow only the Driver Station on the robot's network during matches\.$/);
  assert.equal(
    COMPETITION_NOT_TOLD,
    'The robot was not told. Turn it on there with the Driver Station OpMode "Kinetic Competition Mode", the flag file, or Kinetic.competitionMode(true).',
  );
});

// ------------------------------------------------------------------------------------------------ part 2: the store

let tmp;
let bundle;
const storage = new Map();
const sockets = [];
const fetches = [];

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
  // test side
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
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
}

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
  globalThis.fetch = async (url) => {
    fetches.push(String(url));
    throw new Error('offline');
  };
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-competition-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { useRobot, robotRequestsBlocked } from ${src('src/robot/store.ts')};`,
        `export * from ${src('src/robot/competition.ts')};`,
        `export { toasts } from ${src('src/components/toast')};`,
        `export { asked, answer } from ${src('src/components/Modal')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'competition.entry.ts',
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
        // The toast store is React UI: a recorder stands in for it.
        name: 'toast-recorder',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export const toasts = []; export function notify(text, kind) { toasts.push({ text, kind }); return toasts.length; } export function notifyError() {}',
            loader: 'js',
          }));
          // The confirm dialog is React UI too: it answers what the test set.
          b.onResolve({ filter: /components[\\/]Modal(\.tsx)?$/ }, () => ({ path: 'modal', namespace: 'stub-modal' }));
          b.onLoad({ filter: /.*/, namespace: 'stub-modal' }, () => ({
            contents: 'export const asked = []; export const answer = { ok: true }; export async function askConfirm(q) { asked.push(q); return answer.ok; }',
            loader: 'js',
          }));
        },
      },
    ],
  });
  installStandIns();
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A fresh copy of the store (module state included), with localStorage set to `ls`. */
function fresh(ls = {}) {
  storage.clear();
  for (const [k, v] of Object.entries(ls)) storage.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  sockets.length = 0;
  fetches.length = 0;
  const req = createRequire(import.meta.url);
  delete req.cache[req.resolve(bundle)];
  const M = req(bundle);
  M.toasts.length = 0;
  return M;
}

const hello = (competitionMode) => ({
  t: 'hello',
  protocol: 1,
  server: 'kinetic-robot/test',
  ts: 1000,
  robot: { name: 'Test robot' },
  build: null,
  cameras: [],
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, competitionMode },
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('store: with the setting saved on, start-up makes no robot connection and no HTTP request', async () => {
  const M = fresh({ 'kinetic.appSettings': { competitionMode: true } });
  const s = M.useRobot.getState();
  assert.equal(s.competitionLocal, true, 'starts blocked from the localStorage copy');
  assert.equal(M.robotRequestsBlocked(), true);
  assert.equal(await M.loadCompetitionSetting(), true);
  s.connect();
  s.connect('192.168.43.1', 5810);
  s.setAutoReconnect(true);
  assert.equal(sockets.length, 0, 'no WebSocket');
  const now = M.useRobot.getState();
  assert.equal(now.status, 'disconnected');
  assert.equal(now.lastError, COMPETITION_LOCAL_ERROR);
  assert.equal(now.host, '192.168.43.1', 'the address is kept');
  assert.equal(await M.askRobotForCompetition(), 'notConnected');
  await wait(1700);
  assert.equal(sockets.length, 0, 'no reconnect loop');
  assert.equal(fetches.length, 0, 'no HTTP request');
});

test('store: turning the setting on while connected drops the connection; off clears the error', async () => {
  const M = fresh();
  const s = M.useRobot.getState();
  assert.equal(s.competitionLocal, false);
  s.connect('192.168.43.1', 5810);
  assert.equal(sockets.length, 1);
  sockets[0].open();
  sockets[0].receive(hello(true));
  assert.equal(M.useRobot.getState().status, 'connected');
  await M.setCompetitionSetting(true);
  assert.equal(M.useRobot.getState().status, 'disconnected');
  assert.equal(M.useRobot.getState().lastError, COMPETITION_LOCAL_ERROR);
  assert.equal(JSON.parse(storage.get('kinetic.appSettings')).competitionMode, true, 'saved');
  M.useRobot.getState().connect();
  assert.equal(sockets.length, 1, 'connect() refuses');
  await M.setCompetitionSetting(false);
  assert.equal(M.useRobot.getState().lastError, null);
  assert.equal(sockets.length, 1, 'turning it off does not connect by itself');
});

test('store: the robot command is sent once; an old library is "unsupported"', async () => {
  const M = fresh();
  M.useRobot.getState().connect('192.168.43.1', 5810);
  sockets[0].open();
  sockets[0].receive(hello(false));
  assert.equal(await M.askRobotForCompetition(), 'unsupported');
  assert.equal(sockets[0].sent.filter((m) => m.t === 'competition').length, 0);
  sockets[0].receive(hello(true));
  const asked = M.askRobotForCompetition();
  const cmd = sockets[0].sent.find((m) => m.t === 'competition');
  assert.deepEqual({ t: cmd.t, enabled: cmd.enabled }, { t: 'competition', enabled: true });
  sockets[0].receive({ t: 'result', re: cmd.req, ok: true });
  assert.equal(await asked, 'sent');
  assert.deepEqual(JSON.parse(storage.get('kinetic.competitionHosts')), ['192.168.43.1'], 'remembered before the announcement');
  M.useRobot.getState().disconnect();
});

test("store: the robot's announcement pauses reconnecting, is remembered, and toasts once", async () => {
  const M = fresh();
  M.useRobot.getState().connect('192.168.43.1', 5810);
  sockets[0].open();
  sockets[0].receive(hello(true));
  sockets[0].receive(MSG);
  sockets[0].receive(MSG);
  let s = M.useRobot.getState();
  assert.deepEqual(s.competitionRobot, MSG);
  assert.equal(s.autoReconnect, false);
  assert.deepEqual(JSON.parse(storage.get('kinetic.competitionHosts')), ['192.168.43.1']);
  assert.deepEqual(M.toasts, [{ text: MSG.message, kind: 'info' }]);
  sockets[0].drop();
  assert.equal(M.useRobot.getState().status, 'disconnected');
  await wait(1700);
  assert.equal(sockets.length, 1, 'no reconnect until the user presses Connect');

  // The user presses Connect: the message is cleared; the robot still does not answer, which says competition mode
  // (not "no library") and never probes the Robot Controller console.
  M.useRobot.getState().connect();
  s = M.useRobot.getState();
  assert.equal(s.competitionRobot, null);
  assert.equal(sockets.length, 2);
  sockets[1].fail();
  s = M.useRobot.getState();
  assert.equal(s.lastError, competitionOffHint('192.168.43.1'));
  assert.equal(s.noLibrary, false);
  assert.equal(fetches.length, 0, 'no RC console probe');
  M.useRobot.getState().disconnect();

  // Kinetic answers again: the host is forgotten.
  M.useRobot.getState().connect();
  sockets[2].open();
  assert.deepEqual(JSON.parse(storage.get('kinetic.competitionHosts')), []);
  M.useRobot.getState().disconnect();
});

test('store: a replay works with the setting on and ignores a recorded announcement', async () => {
  const M = fresh({ 'kinetic.appSettings': { competitionMode: true } });
  M.useRobot.getState().startReplay('rec', [
    { lt: 0, m: hello(true) },
    { lt: 5, m: MSG },
    { lt: 10, m: { t: 'values', ts: 1010, v: { 'Robot/Battery': 12.5 } } },
  ]);
  const s = M.useRobot.getState();
  assert.equal(s.source, 'replay');
  assert.equal(s.status, 'connected');
  assert.equal(s.competitionRobot, null);
  assert.equal(M.toasts.length, 0);
  M.useRobot.getState().exitReplay();
  assert.equal(sockets.length, 0, 'leaving the replay does not connect');
  assert.equal(M.useRobot.getState().status, 'disconnected');
});

test('turnOnCompetitionMode: not connected, it turns the setting on without a question and says the robot was not told', async () => {
  const M = fresh();
  await M.turnOnCompetitionMode();
  assert.equal(M.asked.length, 0);
  assert.equal(M.useRobot.getState().competitionLocal, true);
  assert.deepEqual(M.toasts, [{ text: COMPETITION_NOT_TOLD, kind: 'info' }]);
});

test('turnOnCompetitionMode: connected, it asks first; Cancel changes nothing, and a robot that refuses is said', async () => {
  const M = fresh();
  M.useRobot.getState().connect();
  sockets[0].open();
  sockets[0].receive(hello(true));
  M.toasts.length = 0;
  const told = [];
  M.useRobot.setState({
    request: async (m) => {
      told.push(m);
      return { ok: false };
    },
  });
  M.answer.ok = false;
  await M.turnOnCompetitionMode();
  assert.equal(M.asked.length, 1);
  assert.equal(M.useRobot.getState().competitionLocal, false, 'Cancel');
  assert.equal(told.length, 0);
  M.answer.ok = true;
  await M.turnOnCompetitionMode();
  assert.deepEqual(told, [{ t: 'competition', enabled: true }]);
  assert.equal(M.useRobot.getState().competitionLocal, true, 'on in the app even when the robot refused');
  assert.equal(M.toasts.at(-1).kind, 'warn');
  assert.match(M.toasts.at(-1).text, /^The robot did not confirm\./);
});

// ------------------------------------------------------------------------------------------------ part 3: the gate sites

const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

test('every robot HTTP site checks the one gate (F21); start-up loads the setting before connecting', () => {
  for (const rel of [
    'src/autobuilder/io.ts',
    'src/dashboard/dialogs.tsx',
    'src/pages/LogsPage.tsx',
    'src/widgets/special/CameraWidget.tsx',
    'src/pages/IntegrationsPage.tsx',
  ]) {
    assert.match(read(rel), /robotRequestsBlocked/, `${rel} checks robotRequestsBlocked()`);
  }
  // Robot web pages opened earlier never render (their web views would load from the robot), and they are closed.
  const integrations = read('src/pages/IntegrationsPage.tsx');
  assert.match(integrations, /const showViewer = [^;\n]*&& !blocked;/);
  assert.match(integrations, /if \(blocked\) useTabs\.setState\(\{ tabs: \[\]/);
  assert.match(read('src/App.tsx'), /loadCompetitionSetting\(\)\s*\.then\(resumeSimulator\)\s*\.then\(\(connecting\) => \{\s*if \(!connecting\) useRobot\.getState\(\)\.connect\(\);/);
  const banner = read('src/shell/CompetitionBanner.tsx');
  assert.match(banner, /role="region" aria-label="Competition mode"/);
  assert.doesNotMatch(banner, /<header[ >]/, 'the title bar is the one banner landmark');
  assert.match(read('src/pages/settings/NetworkTab.tsx'), /<CompetitionCard \/>/);
  assert.match(read('src/pages/settings/CompetitionCard.tsx'), /id="competition"/);
});
