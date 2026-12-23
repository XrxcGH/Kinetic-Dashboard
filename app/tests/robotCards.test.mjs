// Default cards that must fit any robot (audit K26): an arm-only robot, a tank robot, and a flywheel whose
// name is not English but whose type the robot code declares.
//   K26  the side panel starts closed while Fit to window is on, and a choice already made is kept
//   K43  the notes name the mechanism that was found, and the PID tuner reads the robot's only mechanism
//   K44  a group declared a flywheel is the shooter group under any name; the name only decides without a declared type
//   K48  the default Drive card draws a two-sided drive
// The modules are .tsx, so this bundles them with esbuild into a fresh OS temp folder; nothing is written inside the
// repository.
// Run: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { shooterGroup } from '../src/robot/roles.ts';
import { mechanismNoun, topicFeatures } from '../src/dashboard/robotFeatures.ts';
import { pidAutoGroup } from '../src/widgets/basic/graphPresets.ts';
import { shooterTopicFor } from '../src/tuning/shooterMatch.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
const require = createRequire(import.meta.url);
let M;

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
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(() => cb(performance.now()), 0);
  globalThis.devicePixelRatio ??= 1;
}

before(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-robot-cards-'));
  process.once('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  installBrowserStandIns();
  const out = path.join(tmp, 'cards.cjs');
  await build({
    stdin: {
      contents: [
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
        `export { makeDefaultLayout, detectRobotFeatures, featureNouns } from ${src('src/dashboard/defaultLayout.ts')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { sidePanelStartsOpen, FIT_TO_WINDOW_KEY, SIDE_PANEL_VISIBLE_KEY, ACTIVE_TAB_KEY } from ${src('src/dashboard/layoutSettings.ts')};`,
        `export { setAppSetting } from ${src('src/lib/appSettings.ts')};`,
        `export { MecanumView } from ${src('src/widgets/special/DriveWidgets.tsx')};`,
        `export { WheelVectorsView } from ${src('src/widgets/special/WheelVectorsWidget.tsx')};`,
        `export { ControlTuner, TunerSettings } from ${src('src/widgets/special/TunerWidgets.tsx')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'cards.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.woff2': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  M = require(out);
});

/** Runs `fn` with a window of w x h CSS px (the first-start estimate of the grid) and the robot store holding `state`. */
function at([w, h], state, fn) {
  const saved = { w: globalThis.innerWidth, h: globalThis.innerHeight };
  Object.assign(globalThis, { innerWidth: w, innerHeight: h });
  const init = M.useRobot.getInitialState();
  const before = { ...init };
  Object.assign(init, state);
  M.useRobot.setState(init, true);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(init)) if (!(k in before)) delete init[k];
    Object.assign(init, before);
    M.useRobot.setState(init, true);
    Object.assign(globalThis, { innerWidth: saved.w, innerHeight: saved.h });
  }
}

function topics(rows) {
  const out = {};
  for (const [name, type, meta] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

/** What Kinetic.mechanism(group) sends, with describe(type, ...) when `type` is given. */
const mechanism = (group, type) => [
  [`${group}/Setpoint`, 'double', { role: 'setpoint', group, ...(type ? { mech: { type, units: '', min: 0, max: 1 } } : {}) }],
  [`${group}/Measured`, 'double', { role: 'measured', group }],
  [`${group}/AtTarget`, 'boolean', { role: 'atTarget', group }],
];
const live = (tp, values = {}) => ({ status: 'connected', source: 'live', topicsListed: true, topics: tp, values, tunableById: {}, hello: null });

const ARM = topics(mechanism('Arm', 'arm'));
const LANZADOR = topics(mechanism('Lanzador', 'flywheel'));
const TANK = topics([
  ['Drive/left', 'double', { role: 'wheelPower', group: 'Drive', wheel: 'l' }],
  ['Drive/right', 'double', { role: 'wheelPower', group: 'Drive', wheel: 'r' }],
]);
const SIZE = [1366, 768];
const render = (state, type, props) => at(SIZE, state, () => M.renderToStaticMarkup(M.createElement(type, props)));

// ------------------------------------------------------------------------------------------------ K44

test('K44: a group declared a flywheel is the shooter group, whatever its name', () => {
  assert.equal(shooterGroup(LANZADOR), 'Lanzador');
  assert.ok(topicFeatures(LANZADOR).has('flywheel'));
  assert.deepEqual(shooterTopicFor(LANZADOR, '', 'Shooter/VelocityTps', 'actual'), { name: 'Lanzador/Measured', via: 'role' });
  assert.equal(shooterGroup(topics(mechanism('Lanzador', 'Flywheel'))), 'Lanzador', 'any case');
  const tuning = at(SIZE, live(LANZADOR), () => M.makeDefaultLayout(undefined, { name: 'k44' })).tabs.find((t) => t.name === 'Tuning');
  assert.equal(tuning.widgets[0].type, 'flywheelTuner');
});

test('K44: the declared type comes before the name, and the name still works without one', () => {
  assert.equal(shooterGroup(topics([...mechanism('ShooterHood', 'servo'), ...mechanism('Volante', 'flywheel')])), 'Volante');
  assert.equal(shooterGroup(topics(mechanism('LauncherArm', 'arm'))), undefined, 'declared an arm');
  assert.equal(shooterGroup(topics([...mechanism('Alimentador', 'flywheel'), ...mechanism('Shooter', 'flywheel')])), 'Shooter', 'the name decides between two flywheels');
  assert.equal(shooterGroup(topics(mechanism('Launcher'))), 'Launcher', 'no declared type');
  assert.equal(shooterGroup(topics(mechanism('Launcher', 'roller'))), 'Launcher', 'a roller turns at a speed too');
  assert.equal(shooterGroup(topics(mechanism('Lanzador'))), undefined, 'neither a type nor a known name');
});

// ------------------------------------------------------------------------------------------------ K43

test('K43: the notes name the mechanism that was found, each once', () => {
  const nouns = (tp) => at(SIZE, live(tp), () => M.featureNouns([...M.detectRobotFeatures()].filter((f) => f === 'atSpeed' || f === 'flywheel' || f.startsWith('mechanism:'))));
  assert.deepEqual(nouns(ARM), ['Arm']);
  assert.deepEqual(nouns(LANZADOR), ['Lanzador']);
  assert.deepEqual(nouns(topics([...mechanism('Arm', 'arm'), ...mechanism('Launcher')])), ['Launcher'], 'the at-target card is about the shooter');
  assert.deepEqual(nouns(topics([['Shooter/VelocityTps', 'double'], ['Shooter/AtSpeed', 'boolean']])), ['shooter'], 'the older names');
  assert.equal(mechanismNoun(topics([['ready', 'boolean', { role: 'atTarget' }]]), 'atSpeed'), 'mechanism');
  assert.equal(mechanismNoun({}, 'flywheel'), 'shooter', 'found by its gains');
});

test('K43: a PID tuner with nothing chosen reads the only mechanism, and never guesses between two', () => {
  const none = { group: '', setpointTopic: '', measTopic: '', outputTopic: '' };
  assert.equal(pidAutoGroup(ARM, none), 'Arm');
  assert.equal(pidAutoGroup(topics([...mechanism('Arm'), ...mechanism('Lift')]), none), '');
  assert.equal(pidAutoGroup({}, none), '');
  assert.equal(pidAutoGroup(ARM, { ...none, measTopic: 'Drive/speed' }), '', 'a chosen topic wins');
  assert.equal(pidAutoGroup(ARM, { ...none, group: 'Lift' }), '', 'a chosen mechanism wins');
  assert.equal(pidAutoGroup(ARM, { ...none, gainIds: ['Drive/kP'] }), '', 'gains picked by hand are never paired with it');

  const layout = at(SIZE, live(ARM), () => M.makeDefaultLayout(undefined, { name: 'k43' }));
  const tuner = layout.tabs.find((t) => t.name === 'Tuning').widgets[0];
  assert.equal(tuner.type, 'pidTuner');
  assert.equal(tuner.config.group, '', 'nothing about this robot is saved');
  const props = { mode: 'pid', config: tuner.config, setConfig() {} };
  assert.match(render(live(ARM), M.ControlTuner, props), /Found by role in group Arm/);
  assert.doesNotMatch(render(live(ARM), M.ControlTuner, props), /Choose the setpoint/);
  assert.match(render(live(topics([...mechanism('Arm'), ...mechanism('Lift')])), M.ControlTuner, props), /Choose the setpoint and measurement topics/);
  assert.match(render(live(ARM), M.TunerSettings, props), /Automatic \(Arm\)/);
  assert.match(render(live({}), M.TunerSettings, props), /None: choose the topics below/);
});

// ------------------------------------------------------------------------------------------------ K48

test('K48: the default Drive card draws a tank drive, and a small card says what to do', () => {
  const layout = at(SIZE, live(TANK), () => M.makeDefaultLayout(undefined, { name: 'k48' }));
  const card = layout.tabs.find((t) => t.mode === 'teleop').widgets.find((w) => w.title === 'Drive');
  const state = live(TANK, { 'Drive/left': 0.5, 'Drive/right': 0.5 });
  const html = render(state, M.MecanumView, { config: card.config, width: 420, height: 200 });
  assert.match(html, /aria-label="Tank drive wheel vectors/);
  assert.doesNotMatch(html, /mecanum|Replace it/i);
  const small = render(state, M.MecanumView, { config: card.config, width: 160, height: 140 });
  assert.match(small, /This robot has a two-sided drive/);
  assert.match(small, /Make this card larger/);
});

test('K48: a mecanum robot keeps the mecanum picture', () => {
  const wheels = ['fl', 'fr', 'bl', 'br'];
  const tp = topics(wheels.map((w) => [`Drive/${w}`, 'double', { role: 'wheelPower', group: 'Drive', wheel: w }]));
  const values = Object.fromEntries(wheels.map((w) => [`Drive/${w}`, 0.5]));
  assert.match(render(live(tp, values), M.MecanumView, { config: {}, width: 420, height: 200 }), /aria-label="Mecanum drive, forward/);
});

// ------------------------------------------------------------------------------------------------ the drive type

const FOUR = topics(['fl', 'fr', 'bl', 'br'].map((w) => [`Drive/${w}`, 'double', { role: 'wheelPower', group: 'Drive', wheel: w }]));
const fourAt = (fl, fr, bl, br) => live(FOUR, { 'Drive/fl': fl, 'Drive/fr': fr, 'Drive/bl': bl, 'Drive/br': br });
const drive = (state, config = {}) => render(state, M.MecanumView, { config, width: 420, height: 320 });

test('four wheels of an unknown drive type: the verdict says that it reads them as a mecanum drive', () => {
  assert.match(drive(fourAt(0.5, 0.5, 0.5, 0.5)), /As a mecanum drive: all four wheels agree \(forward\)\./);
  assert.match(drive(fourAt(0.5, 0.5, 0.5, 0.1)), /As a mecanum drive: back right is barely turning/);
  // one reversed wheel looks like a mix of motions, which cannot be judged
  const mixed = drive(fourAt(0.5, 0.5, 0.5, -0.5), { drive: 'mecanum' });
  assert.match(mixed, />The wheels add up to forward, strafing left, and turning clockwise\./);
  assert.doesNotMatch(mixed, /agree/);
});

test('the verdict names the whole motion, not only the largest part', () => {
  assert.match(drive(fourAt(0.6, 0.2, 0.6, 0.2), { drive: 'mecanum' }), />All four wheels agree \(forward and turning clockwise\)\./);
});

test('a tank or swerve drive shows its wheel powers without rollers, a direction, or a verdict', () => {
  const html = drive(fourAt(0.5, 0.5, 0.5, 0.5), { drive: 'other' });
  assert.match(html, /aria-label="Four-wheel drive\. Wheels: front left 0\.50/);
  assert.doesNotMatch(html, /sp-mec-roller|sp-mec-chassis-arrow|sp-mec-turn|>Strafe<|agree/);
  assert.match(html, /Each wheel&#x27;s power only/);
  const against = drive(fourAt(0.5, 0.5, 0.5, -0.5), { drive: 'other' });
  assert.doesNotMatch(against, /wrong way|role="alert"/);
});

/** The same four wheels, with the type the robot code declares. */
const typed = (driveType, ...v) => {
  const s = fourAt(...v);
  return { ...s, topics: Object.fromEntries(Object.entries(s.topics).map(([n, t]) => [n, { ...t, meta: { ...t.meta, driveType } }])) };
};
const vectors = (state, height = 420) => render(state, M.WheelVectorsView, { width: 420, height });

test('the Drive card on Automatic uses the declared drive type', () => {
  assert.match(drive(typed('mecanum', 0.5, 0.5, 0.5, 0.5)), />All four wheels agree \(forward\)\./);
  const x = drive(typed('xDrive', 0.5, -0.5, -0.5, 0.5));
  assert.match(x, /aria-label="X-drive, strafing right\./);
  assert.match(x, /rotate\(45 96 74\)/);
  assert.doesNotMatch(x, /sp-mec-roller|As a mecanum/);
  for (const [type, name] of [['tank', 'Tank drive'], ['swerve', 'Swerve drive']]) {
    const html = drive(typed(type, 0.6, 0.2, 0.6, 0.2));
    assert.match(html, new RegExp(`aria-label="${name}\\. Wheels: front left 0\\.60`));
    assert.match(html, new RegExp(`${name}: each wheel&#x27;s power only, without a check\\.`));
    assert.doesNotMatch(html, /sp-mec-roller|sp-mec-chassis-arrow|sp-mec-turn|>Strafe<|agree|mecanum/i);
  }
  assert.match(drive(typed('hover', 0.5, 0.5, 0.5, 0.5)), /As a mecanum drive: all/, 'a type this app does not know');
});

test('a drive type chosen in the Drive card wins over the declared one', () => {
  assert.match(drive(typed('swerve', 0.5, 0.5, 0.5, 0.5), { drive: 'mecanum' }), />All four wheels agree \(forward\)\./);
  assert.match(drive(typed('mecanum', 0.5, 0.5, 0.5, 0.5), { drive: 'other' }), /aria-label="Four-wheel drive\./);
  assert.match(drive(typed('tank', 0.5, 0.5, 0.5, 0.5), { drive: 'auto' }), /aria-label="Tank drive\./);
});

test('the Wheel vectors card draws the declared drive type', () => {
  assert.match(vectors(fourAt(0.5, 0.5, 0.5, 0.5)), /aria-label="Mecanum drive wheel vectors/);
  assert.match(vectors(typed('xDrive', 0.5, 0.5, 0.5, 0.5)), /aria-label="X-drive wheel vectors.*Chassis commanded forward 0\.50, left 0\.00/);
  const tank = vectors(typed('tank', 0.6, 0.2, 0.6, 0.2));
  assert.match(tank, /aria-label="Tank drive wheel vectors.*front left: commanded 0\.60.*Chassis commanded forward 0\.40, left 0\.00, turning left -0\.20/i);
  assert.doesNotMatch(tank, /sp-mec-roller/);
  for (const height of [420, 180]) {
    const swerve = vectors(typed('swerve', 0.5, 0.5, 0.5, 0.5), height);
    assert.match(swerve, /aria-label="Swerve drive wheel vectors/);
    assert.match(swerve, /<span>Each arrow is along its wheel: the robot does not send the module angles\.<\/span>/);
    assert.doesNotMatch(swerve, /sp-mec-roller|sp-mec-halo|<table|Chassis commanded/);
  }
});

const motors = (names, value = 0.5) => {
  const rows = names.map((n) => [`HW/${n}/power`, 'double']);
  return live(topics(rows), Object.fromEntries(rows.map(([n]) => [n, value])));
};

test('a tank robot with the FTC sample motor names gets its two sides', () => {
  for (const pair of [['left_drive', 'right_drive'], ['leftDrive', 'rightDrive'], ['left', 'right'], ['motorLeft', 'motorRight']])
    assert.match(drive(motors([...pair, 'left_arm'])), /aria-label="Tank drive wheel vectors/, pair.join());
});

test('other motors are not taken for a tank drive, and the card says what it can draw', () => {
  for (const names of [['leftIntake', 'rightIntake'], ['leftMotor', 'rightMotor', 'backMotor'], ['left_drive', 'arm']]) {
    const html = drive(motors(names));
    assert.doesNotMatch(html, /Tank drive/, names.join());
    assert.match(html, /This card draws two or four drive motors/);
    assert.doesNotMatch(html, /Pick the four drive motors/);
  }
});

// ------------------------------------------------------------------------------------------------ K26

test('K26: the side panel starts closed while Fit to window is on, and a choice is kept', () => {
  const start = (stored, { fit, width = 1920, usedBefore = false } = {}) => {
    localStorage.clear();
    if (stored != null) localStorage.setItem(M.SIDE_PANEL_VISIBLE_KEY, stored);
    if (usedBefore) localStorage.setItem(M.ACTIVE_TAB_KEY, 'tab-1');
    void M.setAppSetting(M.FIT_TO_WINDOW_KEY, fit);
    const saved = globalThis.innerWidth;
    globalThis.innerWidth = width;
    try {
      return [M.sidePanelStartsOpen(), localStorage.getItem(M.SIDE_PANEL_VISIBLE_KEY)];
    } finally {
      globalThis.innerWidth = saved;
    }
  };
  assert.deepEqual(start(null), [false, '0'], 'Fit to window is on by default');
  assert.deepEqual(start(null, { fit: true, usedBefore: true, width: 1366 }), [false, '0'], 'an OpMode ran before the first visit');
  assert.deepEqual(start('1', { fit: true }), [true, '1'], 'opened by the user');
  assert.deepEqual(start('0', { fit: false }), [false, '0'], 'closed by the user');
  assert.deepEqual(start(null, { fit: false }), [true, '1'], 'beside the grid in a wide window');
  assert.deepEqual(start(null, { fit: false, width: 1366 }), [false, '0']);
});
