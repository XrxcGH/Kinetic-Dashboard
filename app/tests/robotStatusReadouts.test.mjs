// Unit tests for the Robot status card (widgets/basic/RobotStatusWidget.tsx, DEFAULT-TABS-SPEC §6.8) and the Readouts
// card (widgets/basic/ReadoutsWidget.tsx, §6.4).  The widgets are .tsx (no JSX in node --test), so this bundles them,
// React, and the robot store with esbuild (the app's own build tool) into one CommonJS file in a fresh OS temp folder,
// loads it, tests the pure rules, and renders the cards with react-dom/server against the real store.  Nothing is
// written inside the repository.  Fixtures are generic and simulator-shaped; no team's names.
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

/** Server rendering needs no real DOM; a permissive stand-in answers the browser calls some modules make at load. */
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
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-robot-status-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export * from ${src('src/widgets/basic/RobotStatusWidget.tsx')};`,
        `export * from ${src('src/widgets/basic/ReadoutsWidget.tsx')};`,
        `export { basicWidgets } from ${src('src/widgets/basic/index.ts')};`,
        `export { SETUP_TAB, AUTO_TAB, CARD_MIN } from ${src('src/dashboard/defaultTabDefs.ts')};`,
        `export { effectiveConfig } from ${src('src/dashboard/roleBind.ts')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'robotStatus.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A topic map from [name, type, kind?, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, kind, meta] of rows) out[name] = { name, type, writable: false, ...(kind ? { kind } : {}), ...(meta ? { meta } : {}) };
  return out;
}

const SIM = topics([
  ['Robot/Battery', 'double', undefined, { role: 'batteryVolts' }],
  ['Robot/Status', 'string', undefined, { role: 'status' }],
  ['Robot/StatusLevel', 'string', undefined, { role: 'statusLevel' }],
  ['Drive/HeadingDeg', 'double'],
  ['Field/Robot', 'double[]', 'pose'],
  ['Limelight/valid', 'boolean'],
]);

const FACTS = { status: 'disconnected', source: 'live', host: '192.168.43.1', port: 8099, noLibrary: false, competition: false };

// ------------------------------------------------------------------------------------------------ definitions

test('both cards are registered with the sizes of §6 and CARD_MIN', () => {
  const byType = new Map(M.basicWidgets.map((d) => [d.type, d]));
  const status = byType.get('robot-status');
  const ro = byType.get('readouts');
  assert.ok(status && ro);
  assert.deepEqual(status.defaultSize, { w: 4, h: 4 });
  assert.deepEqual(status.minSize, { w: 3, h: 3 });
  assert.deepEqual(ro.defaultSize, { w: 3, h: 4 });
  assert.deepEqual(ro.minSize, { w: 3, h: 2 });
  assert.deepEqual(status.minSize, M.CARD_MIN['robot-status']);
  assert.deepEqual(ro.minSize, M.CARD_MIN.readouts);
  for (const d of [status, ro]) {
    assert.ok(d.icon && d.description && d.name);
    assert.doesNotMatch(d.description, /colour|behaviour|centre/);
  }
});

test('gallery defaults match the Setup slots (same rows and binds), so a gallery card is role-bound too', () => {
  const slot = (id) => M.SETUP_TAB.columns.flatMap((c) => c.slots).find((s) => s.slot === id);
  const st = slot('setup.status');
  assert.deepEqual(M.robotStatusDefaults(), { items: st.config.items, roles: st.roles });
  const ro = slot('setup.readouts');
  assert.deepEqual(M.readoutsDefaults(), { items: ro.config.items, roles: ro.roles });
  // A dropped topic makes a one-row card in the format that suits it.
  const def = M.basicWidgets.find((d) => d.type === 'readouts');
  assert.deepEqual(def.defaultConfig(SIM['Limelight/valid']).items, [{ label: 'valid', topic: 'Limelight/valid', format: 'bool' }]);
  assert.equal(def.defaultConfig(SIM['Field/Robot']).items[0].format, 'pose');
  assert.equal(def.acceptTopic({ items: [{ label: 'A', topic: 'Robot/Status', format: 'text' }] }, SIM['Robot/Status']), null);
  assert.equal(def.acceptTopic({ items: [] }, SIM['Robot/Battery']).items[0].topic, 'Robot/Battery');
  assert.deepEqual(def.topicsOf({ items: [{ topic: '' }, { topic: 'A/b' }] }), ['A/b']);
});

// ------------------------------------------------------------------------------------------------ Robot status rules

test('connectionLine: competition, replay, connected (name or address), no library, connecting, not connected', () => {
  const L = M.connectionLine;
  assert.equal(L({ ...FACTS, competition: true, status: 'connected' }).text, 'Competition mode: Kinetic is off');
  assert.equal(L({ ...FACTS, source: 'replay', status: 'connected', replayName: 'match 3' }).text, 'Replaying match 3');
  assert.equal(L({ ...FACTS, status: 'connected', robotName: 'Kinetic Sim', sim: true }).text, 'Connected to Kinetic Sim (simulator)');
  assert.equal(L({ ...FACTS, status: 'connected' }).text, 'Connected to 192.168.43.1:8099');
  assert.equal(L({ ...FACTS, status: 'connected', port: 0 }).text.startsWith('Connected to 192.168.43.1'), true);
  assert.equal(L({ ...FACTS, noLibrary: true }).text, "Kinetic isn't in the robot's code");
  assert.match(L({ ...FACTS, status: 'connecting' }).text, /^Connecting to /);
  assert.equal(L(FACTS).text, 'Not connected');
});

test('opModeLine: the name and a state chip with its glyph and word; the idle OpMode is no OpMode', () => {
  assert.deepEqual(M.opModeLine(null), { name: null, chip: null });
  assert.deepEqual(M.opModeLine({ name: '$Stop$Robot$', state: 'STOPPED' }), { name: null, chip: null });
  const run = M.opModeLine({ name: 'Drive', state: 'RUNNING' });
  assert.equal(run.name, 'Drive');
  assert.equal(run.chip.word, 'Running');
  assert.ok(run.chip.icon);
  assert.equal(M.opModeLine({ name: 'Auto', state: 'INIT' }).chip.word, 'INIT');
  assert.equal(M.opModeLine({ name: 'Auto', state: 'STOPPED' }).chip.word, 'Stopped');
});

test('loopLine: ms with the rate, Robot/LoopHz first; Start an OpMode; Not sent by this library; a dash while waiting', () => {
  const f = { live: true, topic: 'Robot/LoopMs', listed: true, opModeActive: true };
  assert.equal(M.loopLine(18.4, undefined, f).text, '18.4 ms (54 Hz)');
  assert.equal(M.loopLine(18.4, 60, f).text, '18.4 ms (60 Hz)');
  assert.equal(M.loopLine('20', undefined, f).text, '20.0 ms (50 Hz)');
  assert.equal(M.loopLine(0, undefined, f).text, '0.0 ms');
  assert.equal(M.loopLine(undefined, undefined, { ...f, opModeActive: false }).text, 'Start an OpMode');
  assert.equal(M.loopLine(undefined, undefined, { live: true, topic: '', listed: true, opModeActive: true }).text, 'Not sent by this library');
  assert.equal(M.loopLine(undefined, undefined, { live: true, topic: '', listed: false, opModeActive: true }).text, '–');
  // No robot data: a dash, not "Start an OpMode" (the next step says to connect first), and an old value is not shown.
  assert.equal(M.loopLine(undefined, undefined, { ...f, live: false, opModeActive: false }).text, '–');
  assert.equal(M.loopLine(18.4, undefined, { ...f, live: false }).text, '–');
});

test('status levels map to a glyph and a tone; info is neutral text', () => {
  assert.equal(M.statusLevelOf('ok'), 'ok');
  assert.equal(M.statusLevelOf('Good'), 'ok');
  assert.equal(M.statusLevelOf('warning'), 'warn');
  assert.equal(M.statusLevelOf('error'), 'error');
  assert.equal(M.statusLevelOf('fail'), 'error');
  assert.equal(M.statusLevelOf('info'), 'info');
  assert.equal(M.statusLevelOf(''), null);
  assert.equal(M.statusLevelOf(3), null);
  assert.deepEqual(M.levelMark('ok'), { glyph: '✓', tone: 'ok' });
  assert.deepEqual(M.levelMark('warn'), { glyph: '!', tone: 'warn' });
  assert.deepEqual(M.levelMark('error'), { glyph: '✕', tone: 'err' });
  assert.deepEqual(M.levelMark('info'), { glyph: '', tone: 'info' });
});

test('nextStep: the first rule that applies, in the order of §6.8', () => {
  const none = M.coverageSummary([]);
  const base = { competition: false, live: true, noLibrary: false, opModeSeen: true, coverage: none };
  assert.equal(M.nextStep({ ...base, live: false }).text, "Join the robot's Wi-Fi, then press Connect at the top.");
  assert.equal(M.nextStep({ ...base, live: false, noLibrary: true }).kind, 'library');
  assert.match(M.nextStep({ ...base, live: false, noLibrary: true }).text, /Add Kinetic to your robot code from Code & Deploy/);
  assert.equal(M.nextStep({ ...base, competition: true, live: false }).kind, 'competition');
  assert.equal(M.nextStep({ ...base, opModeSeen: false }).text, 'Pick an OpMode on the Driver Station or the OpMode card, then press INIT.');
  const cov = M.coverageSummary([
    { tabName: 'Setup', cardTitle: 'Readouts', slot: 'setup.readouts', bind: 'gamePiece', found: false },
    { tabName: 'Setup', cardTitle: 'Readouts', slot: 'setup.readouts', bind: 'tagCount', found: false },
    { tabName: 'Setup', cardTitle: 'Loop time', slot: 'setup.loopTime', bind: 'loopTime', found: false },
    { tabName: 'Setup', cardTitle: 'Battery', slot: 'setup.battery', bind: 'battery', found: true },
  ]);
  assert.deepEqual([cov.total, cov.found, cov.missing.length, cov.missingCards], [4, 1, 3, 2]);
  assert.equal(M.nextStep({ ...base, coverage: cov }).text, '2 cards are waiting for data.');
  assert.equal(M.nextStep({ ...base, coverage: M.coverageSummary([cov.missing[2]]) }).text, '1 card is waiting for data.');
  assert.equal(M.nextStep(base).text, '✓ Ready');
  assert.equal(M.coverageSummary([{ tabName: 'A', cardTitle: 'B', slot: 's', bind: 'battery', found: 'checking' }]).checking, true);
});

test('statusTier: 4×4 shows every row, 4×3 three rows and a one-line step, 3×3 two rows and an icon step', () => {
  // Content sizes at 64 px cells with 10 px gaps, a 36 px title bar, and 12 px padding.
  const content = (w, h) => [w * 64 - 10 - 24, h * 64 - 10 - 36 - 24];
  assert.deepEqual(M.statusTier(...content(4, 4)), { rows: ['connection', 'opMode', 'loopTime', 'link', 'says', 'coverage'], footer: 'full' });
  assert.deepEqual(M.statusTier(...content(5, 3)), { rows: ['connection', 'opMode', 'loopTime'], footer: 'line' });
  assert.deepEqual(M.statusTier(...content(4, 3)), { rows: ['connection', 'opMode', 'loopTime'], footer: 'line' });
  assert.deepEqual(M.statusTier(...content(3, 3)), { rows: ['connection', 'opMode'], footer: 'icon' });
});

test('missingHelp: one help entry per kind of data, with where it is needed', () => {
  const items = M.missingHelp([
    { tabName: 'Autonomous', cardTitle: 'Game piece', slot: 'auto.gamePiece', bind: 'gamePiece', found: false },
    { tabName: 'TeleOp', cardTitle: 'Game piece', slot: 'teleop.gamePiece', bind: 'gamePiece', found: false },
    { tabName: 'Setup', cardTitle: 'Camera', slot: 'setup.camera', bind: 'camera', found: false },
    { tabName: 'Setup', cardTitle: 'Battery', slot: 'setup.battery', bind: 'battery', found: true },
    { tabName: 'Setup', cardTitle: 'Odd', slot: 'x', bind: 'not-a-help-id', found: false },
  ]);
  assert.deepEqual(items.map((i) => [i.help.id, i.where]), [
    ['gamePiece', 'Game piece on Autonomous'],
    ['camera', 'Camera on Setup'],
  ]);
});

// ------------------------------------------------------------------------------------------------ Readouts rules

test('readoutText: yes or no with a glyph and the custom words; position; numbers; text with the status glyph', () => {
  const T = M.readoutText;
  assert.deepEqual(T({ label: 'G', topic: 'x', format: 'bool', trueText: 'Loaded', falseText: 'Empty' }, true), { text: 'Loaded', glyph: '✓', tone: 'ok' });
  assert.deepEqual(T({ label: 'G', topic: 'x', format: 'bool' }, false), { text: 'No', glyph: '✕', tone: 'err' });
  assert.equal(T({ label: 'G', topic: 'x', format: 'bool' }, 'true').text, 'Yes');
  assert.deepEqual(T({ label: 'P', topic: 'x', format: 'pose' }, [12.34, 45.6, 1]), { text: 'x 12.3, y 45.6', units: 'in', tone: 'plain' });
  assert.equal(T({ label: 'P', topic: 'x', format: 'pose', units: 'cm', precision: 0 }, [1, 2, 0]).units, 'cm');
  assert.deepEqual(T({ label: 'N', topic: 'x', format: 'number', units: 'deg', precision: 1 }, 90), { text: '90.0', units: 'deg', tone: 'plain' });
  assert.deepEqual(T({ label: 'N', topic: 'x', format: 'number', precision: 0 }, 2), { text: '2', tone: 'plain' });
  // A heading from the main pose: the pose's third element, radians, shown in degrees.
  assert.deepEqual(T({ label: 'H', topic: 'Field/Robot', format: 'number', units: 'rad', precision: 1, fromPose: true }, [0, 0, Math.PI / 2]), { text: '90.0', units: 'deg', tone: 'plain' });
  // A heading topic in radians (role heading, meta.units rad): degrees too; any other row keeps its units.
  assert.equal(T({ label: 'H', topic: 'h', format: 'number', units: 'rad', precision: 0 }, Math.PI, { heading: true }).text, '180');
  assert.equal(T({ label: 'A', topic: 'a', format: 'number', units: 'rad', precision: 2 }, 1).text, '1.00');
  assert.equal(T({ label: 'A', topic: 'a', format: 'number' }, 5, { metaUnits: 'in' }).units, 'in');
  assert.deepEqual(T({ label: 'S', topic: 's', format: 'text' }, 'Ready', { level: 'ok' }), { text: 'Ready', glyph: '✓', tone: 'ok' });
  assert.deepEqual(T({ label: 'S', topic: 's', format: 'text' }, 'Ready', { level: 'info' }), { text: 'Ready', tone: 'plain' });
  assert.equal(T({ label: 'S', topic: 's', format: 'text' }, undefined), null);
});

test('rowState: value, waiting, missing (user topic), looking and unresolved (automatic), unchosen', () => {
  const S = M.rowState;
  const it = (topic) => ({ label: 'R', topic, format: 'number' });
  assert.equal(S(it('Robot/Battery'), false, SIM, true, true), 'value');
  assert.equal(S(it('Robot/Battery'), false, SIM, true, false), 'waiting');
  assert.equal(S(it('Nope/There'), false, SIM, true, false), 'missing');
  assert.equal(S(it('Nope/There'), false, SIM, false, false), 'waiting');
  assert.equal(S(it(''), true, SIM, false, false), 'looking');
  assert.equal(S(it(''), true, SIM, true, false), 'unresolved');
  assert.equal(S(it(''), false, SIM, true, false), 'unchosen');
});

test('remapRoles: binds follow their rows; binds of removed rows go; other keys stay', () => {
  const roles = [
    { key: 'items.0.topic', bind: 'status', role: 'status', optional: true },
    { key: 'items.1.topic', bind: 'heading', optional: true },
    { key: 'items.2.topic', bind: 'position', optional: true },
    { key: 'topic', bind: 'battery' },
  ];
  // Swap rows 0 and 1.
  assert.deepEqual(M.remapRoles(roles, [1, 0, 2]).map((b) => `${b.key}=${b.bind}`), ['items.1.topic=status', 'items.0.topic=heading', 'items.2.topic=position', 'topic=battery']);
  // Remove row 1.
  assert.deepEqual(M.remapRoles(roles, [0, 2]).map((b) => `${b.key}=${b.bind}`), ['items.0.topic=status', 'items.1.topic=position', 'topic=battery']);
  assert.equal(M.remapRoles([roles[0]], []), undefined);
  assert.equal(M.remapRoles(undefined, [0]), undefined);
});

test('readItems and bindsByRow tolerate older and hand-edited configs', () => {
  assert.deepEqual(M.readItems({ items: [null, { label: 3, topic: ' A/b ', format: 'odd' }] }), [
    { label: '', topic: '', format: 'number' },
    { label: '', topic: 'A/b', format: 'number' },
  ]);
  assert.deepEqual(M.readItems({}), []);
  const b = M.bindsByRow(M.readoutsDefaults());
  assert.deepEqual([...b.keys()], [0, 1, 2, 3, 4, 5]);
  assert.equal(b.get(4).bind, 'gamePiece');
});

test('the Setup readouts resolve on a simulator-shaped robot: heading by name, position from the main pose', () => {
  const eff = M.effectiveConfig(M.readoutsDefaults(), { topics: SIM });
  const items = eff.config.items;
  assert.equal(items[0].topic, 'Robot/Status');
  assert.equal(items[1].topic, 'Drive/HeadingDeg');
  assert.equal(items[2].topic, 'Field/Robot');
  assert.equal(items[3].topic, '');
  assert.equal(items[4].topic, '');
  assert.equal(items[5].topic, 'Limelight/valid');
  assert.equal(eff.state, 'resolved');
});

// ------------------------------------------------------------------------------------------------ render

/** Runs `fn` with the robot store showing `state` (server rendering reads the store's initial-state object). */
function withRobot(state, fn) {
  const init = M.useRobot.getInitialState();
  const saved = { ...init };
  Object.assign(init, state);
  M.useRobot.setState(init, true);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(init)) if (!(k in saved)) delete init[k];
    Object.assign(init, saved);
    M.useRobot.setState(init, true);
  }
}

function render(def, config, state, size) {
  const props = { id: 'w1', config, setConfig() {}, width: size.width, height: size.height, editing: false };
  return withRobot(state, () => M.renderToStaticMarkup(M.createElement(def.component, props)));
}

const STATUS = () => M.basicWidgets.find((d) => d.type === 'robot-status');
const READOUTS = () => M.basicWidgets.find((d) => d.type === 'readouts');
const SIZE_4x4 = { width: 222, height: 186 };
const SIZE_3x3 = { width: 158, height: 122 };

const connected = (extra = {}) => ({
  status: 'connected',
  source: 'live',
  topicsListed: true,
  topics: SIM,
  hello: { t: 'hello', protocol: 1, server: 'kinetic-robot/1', ts: 0, robot: { name: 'Kinetic Sim', sim: true }, build: null, cameras: [], features: {} },
  values: { 'Robot/Status': 'Ready to run', 'Robot/StatusLevel': 'ok', 'Robot/LoopMs': 20, 'Drive/HeadingDeg': 90, 'Field/Robot': [12.34, 45.6, 0], 'Limelight/valid': true },
  latencyMs: 12,
  opModeState: { t: 'opmode', name: 'Drive', state: 'RUNNING' },
  ...extra,
});

test('render Robot status: not connected, every row and the next step at 4×4', () => {
  const html = render(STATUS(), M.robotStatusDefaults(), { status: 'disconnected', source: 'live' }, SIZE_4x4);
  assert.match(html, /Not connected/);
  assert.match(html, /No OpMode running/);
  assert.match(html, /Join the robot&#x27;s Wi-Fi, then press Connect at the top\./);
  assert.match(html, /<dl class="rs-rows">/);
  // The rows' scroll region is reachable by keyboard and named.
  assert.match(html, /class="rs-scroll" tabindex="0" role="group" aria-label="Robot status"/);
  assert.match(html, /Loop time<\/span><\/dt><dd class="rs-value"><span class="rs-text tone-off"[^>]*>–</);
  // Narrower than five columns: icon labels, with the label read out.
  assert.match(html, /class="sr-only">Connection</);
  assert.match(html, /class="sr-only">Laptop link</);
});

test('render Robot status: connected to the simulator with an OpMode running', () => {
  const cfg = M.effectiveConfig(M.robotStatusDefaults(), { topics: { ...SIM, 'Robot/LoopMs': { name: 'Robot/LoopMs', type: 'double', writable: false, meta: { role: 'loopTime' } } } }).config;
  const html = render(STATUS(), cfg, connected({ topics: { ...SIM, 'Robot/LoopMs': { name: 'Robot/LoopMs', type: 'double', writable: false } } }), { width: 286, height: 250 });
  assert.match(html, /Connected to Kinetic Sim \(simulator\)/);
  assert.match(html, />Drive</);
  assert.match(html, /Running/);
  assert.match(html, /20\.0 ms \(50 Hz\)/);
  assert.match(html, /12 ms/);
  assert.match(html, /✓ Ready to run/);
  assert.match(html, /class="rs-label-text">Robot says</);
  assert.match(html, /✓ Ready/);
});

test('render Robot status at 3×3: two rows and the next step as an icon button that reads it', () => {
  const html = render(STATUS(), M.robotStatusDefaults(), { status: 'disconnected', source: 'live' }, SIZE_3x3);
  assert.doesNotMatch(html, /Loop time/);
  assert.match(html, /aria-label="Next step: Join the robot&#x27;s Wi-Fi, then press Connect at the top\."/);
});

test('render Readouts: values, the status glyph, and unresolved rows folded into the footer', () => {
  const cfg = M.effectiveConfig(M.readoutsDefaults(), { topics: SIM }).config;
  const html = render(READOUTS(), cfg, connected(), { width: 222, height: 186 });
  assert.match(html, /<dl class="ro-rows"/);
  assert.match(html, /Ready to run/);
  assert.match(html, /✓ <\/span>Ready to run/);
  assert.match(html, /90\.0<span class="ro-units"> deg<\/span>/);
  assert.match(html, /x 12\.3, y 45\.6<span class="ro-units"> in<\/span>/);
  assert.match(html, /Not sent: Tags seen, Game piece/);
  assert.match(html, /Show how/);
  assert.doesNotMatch(html, /<dt[^>]*>Tags seen</);
  // The rows scroll in a named region that takes the keyboard focus; at this height the footer stays below it.
  assert.match(html, /class="ro-scroll" tabindex="0" role="group" aria-label="Readouts"/);
  assert.match(html, /<\/dl><\/div><div class="ro-foot">/);
});

test('render Readouts at 3×2: the Not sent footer scrolls with the rows instead of taking a fixed line', () => {
  const cfg = M.effectiveConfig(M.readoutsDefaults(), { topics: SIM }).config;
  const html = render(READOUTS(), cfg, connected(), { width: 158, height: 58 });
  assert.match(html, /<\/dl><div class="ro-foot">.*Not sent: Tags seen, Game piece.*<\/div><\/div><\/div>$/s);
});

test('render Readouts: offline, looking, and the empty state when nothing resolves', () => {
  assert.match(render(READOUTS(), M.readoutsDefaults(), { status: 'disconnected', source: 'live' }, SIZE_4x4), /Waiting for the robot/);
  assert.match(render(READOUTS(), M.readoutsDefaults(), connected({ topicsListed: false, topics: {} }), SIZE_4x4), /Looking…/);
  const empty = render(READOUTS(), M.readoutsDefaults(), connected({ topics: {}, values: {} }), SIZE_4x4);
  assert.match(empty, /No readouts yet/);
  // The hint lists the rows with the Oxford comma.
  assert.match(empty, /these rows yet: Status, Heading, Position, Tags seen, Game piece, and Target in view\./);
  assert.match(empty, /ws-empty/);
  assert.match(render(READOUTS(), { items: [] }, connected(), SIZE_4x4), /No rows yet/);
  // A topic the user chose that the robot does not publish: a warning word with its glyph.
  assert.match(render(READOUTS(), { items: [{ label: 'Lift', topic: 'Lift/Pos', format: 'number' }] }, connected(), SIZE_4x4), /tone-warn[^>]*><span aria-hidden="true">! <\/span>Isn&#x27;t published/);
});
