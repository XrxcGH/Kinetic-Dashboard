// One person on the Mechanisms page and Test Day's mechanism checks (§9.2 soloMech):
// TestCard's start kind derived from the spec it would send (JOG Hold, a read-only CHECKS Read, any other CHECKS
// Stand-back even when a card claims Read, SWEEP and unpowered cards Hand, a Burst fed by hand Walk-up), the
// acknowledgments ("Allow full power: start" above the test power cap, "Free to move: start" for an unticked tick, the
// chord refused while either is pending), no user-facing "mentor" in pages/mechanisms, the plain Start labels of §6,
// Measure automatically as one run sequence, the Burst's two inputs in view and its "2 of 3" key number, Calibrate's
// "Mark in 5 s", and the page's gamepad remote and leave stop.  The .tsx files are bundled with esbuild into a fresh OS
// temp folder (tests/fix19/bundle.mjs) and rendered with react-dom/server; the last two tests mount a card and Measure
// automatically in jsdom (tests/solo/dom.mjs, a fake robot socket) to drive the chord refusal and the sequence.  Fixtures
// are generic.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APP, bundle, read } from '../fix19/bundle.mjs';
import { setupDom } from '../solo/dom.mjs';

let M;
let cleanup;
/** The jsdom bundle (the last tests only; MEMORY RULE in tests/solo/dom.mjs: never pass a DOM node to an assert). */
let D;

before(async () => {
  ({ mod: M, cleanup } = await bundle('solomech', [
    `export { mechStartKind, mechFullPower, mechPower, mechAck, mechBudgetS, mechLiveEdit, mechHoldLabel, useMechCards, cardKey } from './src/pages/mechanisms/TestCard.tsx';`,
    `export { readInputs } from './src/pages/mechanisms/TestCard.tsx';`,
    `export { FlywheelTools, burstKeyNumber } from './src/pages/mechanisms/FlywheelTools.tsx';`,
    `export { charRunLabels } from './src/pages/mechanisms/CharacterizePanel.tsx';`,
    `export { checksDuration } from './src/pages/mechanisms/CheckStep.tsx';`,
    `export { plainGainLabel, FEEDFORWARD_ACTION } from './src/pages/mechanisms/TuneStep.tsx';`,
    `export { markFullPower, useRunSession } from './src/tuning/runSettings.ts';`,
    `export { ackRefusal, startLabelFor } from './src/tuning/runModel.ts';`,
    `export { testParams, TEST_POWER_CAP } from './src/mechanisms/mechanismStore.ts';`,
    `export { createElement, default as ReactModule } from 'react';`,
    `export { renderToStaticMarkup } from 'react-dom/server';`,
  ]));
  // server rendering reads each store's current state (as the other mechanism render tests do)
  const use = M.ReactModule.useSyncExternalStore;
  M.ReactModule.useSyncExternalStore = (subscribe, get, server) => use(subscribe, get, server ?? get);
});
after(() => {
  cleanup?.();
  D?.cleanup();
});

const NAME = 'Launcher';
const noop = () => {};
const spec = (test, params = {}) => ({ test, params });

/** A generic flywheel as a project holds it. */
function wheel(extra = {}) {
  return {
    version: 2,
    type: 'flywheel',
    motors: [{ name: 'wheel', direction: 'FORWARD', encoder: true, follower: false }],
    limitSwitch: null,
    units: 'rev',
    ticksPerUnit: 28,
    calibration: null,
    limits: null,
    homing: null,
    gains: { kP: 1, kI: 0, kD: 0, kS: 0.3, kV: 0.12, kA: 0, kG: 0, gravity: 'NONE', source: 'fit' },
    profile: null,
    setpoints: [{ name: 'SHOT', value: 40 }],
    physics: { motor: null, motorCount: 1, gearing: 1 },
    output: null,
    feed: 'feeder',
    ...extra,
  };
}

/** Renders the flywheel tools with `open` open, with each store's current state as the server snapshot. */
function renderTools(open, { onBlocks = true, k = wheel() } = {}) {
  M.useMechCards.setState({ open, runs: {}, owner: null });
  const stores = [M.useMechCards, M.useRunSession];
  const keep = stores.map((s) => ({ ...s.getInitialState() }));
  stores.forEach((s) => Object.assign(s.getInitialState(), s.getState()));
  try {
    return M.renderToStaticMarkup(
      M.createElement(M.FlywheelTools, {
        name: NAME,
        kinetic: k,
        session: { directionsConfirmed: false, sweeps: [], setpointsRun: [], applied: {} },
        issues: [],
        onBlocks,
        dispatch: noop,
        onEndGesture: noop,
        footer: null,
      }),
    );
  } finally {
    stores.forEach((s, i) => Object.assign(s.getInitialState(), keep[i]));
  }
}

/** The text of the open card's Start button (the click-mode control). */
function startText(html) {
  const m = /<button type="button" class="btn go tc-start"[^>]*>([\s\S]*?)<\/button>/.exec(html);
  return m ? m[1].replace(/<[^>]+>/g, '').trim() : null;
}

// ------------------------------------------------------------------------------------------------ start kinds

test('the start kind comes from the spec: JOG Hold, a read-only CHECKS Read, SWEEP and unpowered Hand, a hand-fed Burst Walk-up', () => {
  assert.equal(M.mechStartKind(spec('JOG', { power: 0.2 }), true), 'hold');
  assert.equal(M.mechStartKind(spec('CHECKS', { checks: ['runMode'] }), true), 'read');
  assert.equal(M.mechStartKind(spec('CHECKS', { checks: ['countedVsFed'] }), true), 'read');
  assert.equal(M.mechStartKind(spec('CHECKS', { checks: ['runMode', 'countedVsFed'] }), true), 'read');
  assert.equal(M.mechStartKind(spec('SWEEP', { limits: { timeoutS: 120 } }), false), 'hand');
  assert.equal(M.mechStartKind(spec('CHECKS', { checks: ['servo'] }), false), 'hand', 'the servo check stays a plain click');
  assert.equal(M.mechStartKind(spec('BURST', { feeder: { kind: 'hand' } }), true), 'walk');
  assert.equal(M.mechStartKind(spec('BURST', { feeder: { kind: 'motor', name: 'feeder', power: 1, pulseS: 0.25 } }), true), 'stand');
  for (const t of ['NUDGE', 'HOLD_PROBE', 'RAMP', 'STEP', 'SETPOINT_RUN', 'MAX_SPEED', 'EXERCISE', 'COAST']) {
    assert.equal(M.mechStartKind(spec(t), true), 'stand', t);
  }
});

test('a CHECKS spec with any moving check is Stand-back, even when a card claims Read', () => {
  assert.equal(M.mechStartKind(spec('CHECKS', { checks: ['stall'] }), true, 'read'), 'stand');
  assert.equal(M.mechStartKind(spec('CHECKS', { checks: ['runMode', 'stall'] }), true, 'read'), 'stand');
  assert.equal(M.mechStartKind(spec('CHECKS', {}), true, 'read'), 'stand', 'the whole suite moves');
  assert.equal(M.mechStartKind(spec('CHECKS', { checks: [] }), true, 'read'), 'stand');
  // the Check step's real params
  const lift = { ...wheel({ type: 'lift', units: 'in', ticksPerUnit: null }), feed: null };
  assert.equal(M.mechStartKind({ test: 'CHECKS', params: M.testParams('Lift', lift, { checks: ['runMode'] }) }, true), 'read');
  assert.equal(M.mechStartKind({ test: 'CHECKS', params: M.testParams('Lift', lift) }, true), 'stand');
});

test('band view only for a sweep (setpoint runs get the full run view, so any key or click stops them as the hint says); the budget shown is only a time limit the spec sends itself', () => {
  assert.equal(M.mechLiveEdit('SWEEP'), true);
  assert.equal(M.mechLiveEdit('SETPOINT_RUN'), false);
  assert.equal(M.mechLiveEdit('RAMP'), false);
  assert.equal(M.mechBudgetS(spec('SWEEP', { limits: { timeoutS: 120 } })), 120);
  assert.equal(M.mechBudgetS(spec('RAMP', { limits: { powerCap: 0.4 } })), undefined, 'mechanism caps are never shortened or guessed');
});

// ------------------------------------------------------------------------------------------------ acknowledgments

test('full power: a run above the test power cap needs "Allow full power" once; at or below the cap it does not', () => {
  const k = wheel();
  const max = (pct) => ({ test: 'MAX_SPEED', params: M.testParams(NAME, k, { power: pct / 100, durationS: 3 }, pct / 100) });
  assert.equal(M.mechFullPower(max(100)), true, 'MAX SPEED at 100%');
  assert.equal(M.mechFullPower(max(40)), false, 'at the cap');
  assert.equal(M.mechFullPower(max(30)), false);
  const burst = (pct) => ({ test: 'BURST', params: M.testParams(NAME, k, { setpoint: 40, feeder: { kind: 'hand' } }, pct / 100) });
  assert.equal(M.mechFullPower(burst(40)), false);
  assert.equal(M.mechFullPower(burst(60)), true);
  assert.equal(M.TEST_POWER_CAP, 0.4);
  assert.equal(M.mechPower(spec('RAMP')), null);
});

test('one acknowledgment per click: free to move, or full power once ticked; none on the hold path or for a hand run', () => {
  const base = { kind: 'stand', holdPath: false, onBlocks: true, fullPower: false, fullAllowed: false };
  assert.equal(M.mechAck(base), null);
  assert.equal(M.mechAck({ ...base, onBlocks: false }), 'free');
  assert.equal(M.mechAck({ ...base, fullPower: true }), 'full');
  assert.equal(M.mechAck({ ...base, fullPower: true, onBlocks: false }), null, 'the card blocks until the tick: one click never records both');
  assert.equal(M.mechAck({ ...base, fullPower: true, fullAllowed: true }), null, 'once per app session');
  assert.equal(M.mechAck({ ...base, kind: 'read', onBlocks: false }), 'free', 'the robot marks CHECKS powered');
  assert.equal(M.mechAck({ ...base, holdPath: true, onBlocks: false, fullPower: true }), null, 'the hold path keeps the tick as a block');
  assert.equal(M.mechAck({ ...base, kind: 'hold', onBlocks: false }), null, 'JOG');
  assert.equal(M.mechAck({ ...base, kind: 'hand', onBlocks: false }), null);
  // the chord is refused while an acknowledgment is pending (TestControls refuses a gamepad start with an ack)
  assert.match(M.ackRefusal('full'), /Allow full power: start/);
  assert.match(M.ackRefusal('free'), /Free to move: start/);
  const card = read('src/pages/mechanisms/TestCard.tsx');
  assert.match(card, /ack=\{ack\}\s+onAck=\{onAck\}/);
  assert.match(card, /if \(ack === 'full'\) markFullPower\(\);\s+else if \(ack === 'free'\) freeToMove\?\.\(p\.mechanism\);/);
  assert.match(card, /useMechTestGate\(p\.powered, p\.onBlocks \|\| \(clickConfirm && !\(fullPower && !fullAllowed\)\)\)/);
});

test('MAX SPEED at 100% shows "Allow full power: start" until allowed; an unticked tick shows "Free to move: start"', () => {
  M.useRunSession.setState({ fullPowerThisSession: false });
  assert.equal(startText(renderTools(M.cardKey(NAME, 'ftMax'))), 'Allow full power: start');
  // unticked: no "Allow full power: start" that would also tick the box; the card names the tick instead
  const unticked = renderTools(M.cardKey(NAME, 'ftMax'), { onBlocks: false });
  assert.notEqual(startText(unticked), 'Allow full power: start');
  assert.notEqual(startText(unticked), 'Free to move: start');
  assert.equal(startText(unticked), 'Find max speed', 'blocked (the DOM test below reads the reason)');
  M.markFullPower();
  assert.equal(startText(renderTools(M.cardKey(NAME, 'ftMax'))), 'Find max speed');
  assert.equal(startText(renderTools(M.cardKey(NAME, 'ftMax'), { onBlocks: false })), 'Free to move: start', 'allowed: only the tick is left');
  assert.equal(startText(renderTools(M.cardKey(NAME, 'ftExercise'), { onBlocks: false })), 'Free to move: start');
  assert.equal(startText(renderTools(M.cardKey(NAME, 'ftExercise'))), 'Exercise');
  assert.equal(startText(renderTools(M.cardKey(NAME, 'ftCounted'))), 'Check the count');
  M.useRunSession.setState({ fullPowerThisSession: false });
  M.useMechCards.setState({ open: null, runs: {}, owner: null });
});

test('an unticked "free to move" is not a block in click mode; the spec already carries onBlocks, so the click does not change it', () => {
  const card = read('src/pages/mechanisms/TestCard.tsx');
  assert.match(card, /const clickConfirm = !settings\.requireHold && p\.test !== 'JOG';/);
  assert.match(card, /p\.params\(values, \{ onBlocks: confirmed \}\)/);
  const tools = read('src/pages/mechanisms/FlywheelTools.tsx');
  assert.match(tools, /\.\.\.blocksParam\(ctx\)/);
  assert.doesNotMatch(tools, /const blocks = onBlocks/);
  // the page owns the tick; a card's Start ticks it through the handler the page registers
  assert.match(read('src/pages/MechanismsPage.tsx'), /setFreeToMoveHandler\(\(name\) => useMechPage\.setState\(\(s\) => \(\{ onBlocks: \{ \.\.\.s\.onBlocks, \[name\]: true \} \}\)\)\);/);
});

// ------------------------------------------------------------------------------------------------ the Burst

test('the Burst: two inputs in view and the rest under More with plain names; Walk-up by hand with "2 of 3"', () => {
  const html = renderTools(M.cardKey(NAME, 'ftBurst'));
  const cut = html.indexOf('data-mech-more');
  assert.ok(cut > 0, 'a More disclosure');
  const shown = html.slice(0, cut);
  const more = html.slice(cut);
  assert.equal((shown.match(/<input [^>]*role="spinbutton"/g) ?? []).length, 2, 'Shot speed and Game pieces');
  assert.match(shown, /Shot speed/);
  assert.match(shown, /Game pieces/);
  for (const l of ['Time between feeds', 'At-speed band', 'Feeder push', 'Power limit \\(start low\\)']) assert.match(more, new RegExp(l), l);
  assert.equal(startText(html), 'Run the burst');
  assert.equal(M.burstKeyNumber({ counted: 2, fed: 2 }, { balls: 3 }), '2 of 3');
  assert.equal(M.burstKeyNumber({}, { balls: 3 }), null);
  const tools = read('src/pages/mechanisms/FlywheelTools.tsx');
  assert.match(tools, /pieceCue="counted"/, 'one blip per counted piece');
  assert.match(tools, /Feed from behind the hopper\. Keep fingers clear of the wheel\./);
  assert.match(tools, /<fieldset className="mx-inline-choice" disabled=\{runBusy\}>\s*<legend>Feeder<\/legend>/, 'the feeder choice is locked during a run');
  M.useMechCards.setState({ open: null, runs: {}, owner: null });
});

test('the Burst takes a negative shot speed, not 0, and starts from a negative named speed when there is no other', () => {
  const field = (k) => {
    const html = renderTools(M.cardKey(NAME, 'ftBurst'), { k });
    M.useMechCards.setState({ open: null, runs: {}, owner: null });
    return html.match(/<input [^>]*role="spinbutton"[^>]*>/)[0];
  };
  assert.match(field(wheel()), /min="-1000000"/);
  assert.match(field(wheel()), /value="40"/);
  assert.match(field(wheel({ setpoints: [{ name: 'SHOT', value: -40 }] })), /value="-40"/);
  assert.match(field(wheel({ setpoints: [{ name: 'IDLE', value: -10 }, { name: 'SHOT', value: 40 }] })), /value="40"/);
  const speed = [{ key: 'setpoint', label: 'Shot speed', default: 40, min: -1e6, max: 1e6, notZero: true }];
  assert.deepEqual(M.readInputs(speed, { setpoint: '-40' }), { values: { setpoint: -40 }, problem: null });
  assert.equal(M.readInputs(speed, { setpoint: '0' }).problem, 'Shot speed cannot be 0.');
});

// ------------------------------------------------------------------------------------------------ words

/** Source text without comments (a code comment may say "mentor"; the robot's own refusal is Phase C). */
function withoutComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

test('no user-facing "mentor" in pages/mechanisms', () => {
  const dir = path.join(APP, 'src', 'pages', 'mechanisms');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.tsx') || x.endsWith('.ts'))) {
    assert.doesNotMatch(withoutComments(fs.readFileSync(path.join(dir, f), 'utf8')), /mentor/i, f);
  }
});

test('the Start labels are plain verbs (§6); only JOG and the hold path say Hold', () => {
  const check = read('src/pages/mechanisms/CheckStep.tsx');
  for (const l of ['Read the modes', 'Nudge', 'Run the checks']) assert.match(check, new RegExp(`startLabel="${l}"`), l);
  // the card's hint under Start already says how to stop it
  assert.equal(M.checksDuration(false), 'About 20 to 40 seconds.');
  assert.equal(M.checksDuration(true), 'About 20 to 40 seconds. Keep holding; letting go stops it.');
  assert.deepEqual(M.charRunLabels('up', 'down'), ['Slow ramp', 'Quick step up', 'Quick step down']);
  assert.deepEqual(M.charRunLabels('forward', 'in reverse'), ['Slow ramp', 'Quick step forward', 'Quick step in reverse']);
  const tune = read('src/pages/mechanisms/TuneStep.tsx');
  assert.match(tune, /startLabel="Step"/);
  assert.match(tune, /startLabel=\{`Run \$\{chosen\.name \|\| 'it'\}`\}/);
  assert.match(read('src/pages/mechanisms/FlywheelIdCard.tsx'), /startLabel="Spin up and coast"/);
  for (const f of ['CheckStep', 'TuneStep', 'CharacterizePanel', 'FlywheelTools', 'FlywheelIdCard']) {
    assert.doesNotMatch(read(`src/pages/mechanisms/${f}.tsx`), /startLabel=\{?["'`]Hold to/, `${f}: no "Hold to" Start`);
  }
  assert.match(read('src/pages/mechanisms/CalibrateStep.tsx'), /startLabel=\{`Hold to jog \$\{jogWord\}`\}/, 'JOG stays a hold');
  const card = read('src/pages/mechanisms/TestCard.tsx');
  assert.match(card, /\(p\.startLabel \?\? \(kind === 'hold' \? 'Hold to run' : 'Start'\)\)/);
  // "Require holding the button" reads as before click mode
  assert.equal(M.mechHoldLabel('Nudge'), 'Hold to nudge');
  assert.equal(M.mechHoldLabel('Read the modes'), 'Hold to read the modes');
  assert.equal(M.mechHoldLabel('Run HIGH'), 'Hold to run HIGH');
  assert.equal(M.mechHoldLabel('Hold to jog up'), 'Hold to jog up');
  const charSrc = read('src/pages/mechanisms/CharacterizePanel.tsx');
  assert.match(charSrc, /holdStartLabel="Hold to ramp"/);
  assert.match(charSrc, /holdStartLabel=\{`Hold to step \$\{up\}`\}/);
  const days = read('src/pages/testday/MechanismChecks.tsx');
  assert.match(days, /startLabel=\{servo \? 'Run the check' : 'Run the checks'\}/);
  assert.match(days, /'About 20 to 40 seconds\.'/);
  assert.doesNotMatch(days, /About 20 to 40 seconds\. Any key/);
});

test('the Tune step puts the action first and the formula under "How it works"; gains have plain names', () => {
  assert.equal(M.FEEDFORWARD_ACTION, 'Find the feedforward: 3 short runs, about 30 s.');
  assert.equal(M.plainGainLabel('kG', 'lift'), 'Holds against gravity (kG)');
  assert.equal(M.plainGainLabel('kG', 'arm'), 'Holds against gravity (kG, kCos)');
  assert.equal(M.plainGainLabel('kS', 'turret'), 'Gets it moving (kS)');
  assert.equal(M.plainGainLabel('kV', 'flywheel'), 'Speed (kV)');
  assert.equal(M.plainGainLabel('kA', 'lift'), 'Acceleration (kA)');
  assert.equal(M.plainGainLabel('kP', 'lift'), 'kP');
  const tune = read('src/pages/mechanisms/TuneStep.tsx');
  assert.ok(tune.indexOf('{FEEDFORWARD_ACTION}') < tune.indexOf('<summary>How it works</summary>'));
  assert.ok(tune.indexOf('<summary>How it works</summary>') < tune.indexOf('{form.formula}'));
});

// ------------------------------------------------------------------------------------------------ wiring

test('Measure automatically is one run sequence over the three cards, each started through its own startRef', () => {
  const src = read('src/pages/mechanisms/CharacterizePanel.tsx');
  assert.match(src, /import \{ useRunSequence, type StartFn \} from '\.\.\/\.\.\/tuning\/runSequence';/);
  assert.match(src, /const seq = useRunSequence\(stepStarts\.map\(\(startRef, i\) => \(\{ startRef, label: runLabels\[i\], pause: pauses\[i\] \}\)\)\);/);
  for (const i of [0, 1, 2]) {
    assert.match(src, new RegExp(`startRef=\\{cardStarts\\[${i}\\]\\}\\s+onEnded=\\{\\(e, why\\) => seq\\.ended\\(${i}, e, why\\)\\}`), `card ${i + 1}`);
  }
  assert.match(src, /confirmFreeToMove\(name\);\s+\}\s+seq\.start\(\);/);
  assert.match(src, /\{p\.onBlocks \? 'Start all three' : 'Free to move: start all three'\}/, 'the click that ticks the box says so');
  assert.match(src, /if \(!freeOk\(\)\) return FREE_TO_MOVE_FIRST;/, 'a box unticked mid-sequence stops it');
  assert.match(src, /One Start runs all three, with a short countdown before each\. Each runs once; Reset runs them again\./);
  assert.doesNotMatch(src, /testSession\.start\(/, 'never a direct start');
  for (const f of ['TestCard', 'CheckStep', 'TuneStep', 'CalibrateStep', 'FlywheelTools', 'FlywheelIdCard']) {
    assert.doesNotMatch(read(`src/pages/mechanisms/${f}.tsx`), /testSession\.start\(/, f);
  }
});

test('the card passes an explicit kind and keeps the page-level Esc, the single fault card, and holdToRun for older callers', () => {
  const card = read('src/pages/mechanisms/TestCard.tsx');
  assert.match(card, /<TestControls\s+spec=\{spec\}\s+holdToRun=\{p\.powered\}\s+kind=\{kind\}/);
  assert.match(card, /escToStop=\{false\}/);
  assert.match(card, /showFault=\{false\}/);
  assert.doesNotMatch(card, /'Space'|"Space"/);
  // the open card is the gamepad remote's chord target, on the Mechanisms page only and never for a hold
  assert.match(card, /if \(!open \|\| holdPath \|\| useNav\.getState\(\)\.page !== 'mechanisms'\) return;/);
});

test('Calibrate: the sweep opens the band view, and each Mark has a "Mark in 5 s" countdown (no M key)', () => {
  const cal = read('src/pages/mechanisms/CalibrateStep.tsx');
  assert.match(cal, /test="SWEEP"\s+stopEnds\s+liveEdit/);
  assert.equal((cal.match(/<MarkLater /g) ?? []).length, 3, 'zero, the far end, and horizontal');
  assert.doesNotMatch(cal, /key === 'm'|key === 'M'/);
  // MarkLater lives in TestCard, so CalibrateStep imports no countdown hook of its own
  assert.doesNotMatch(cal, /useCountdown/);
  const card = read('src/pages/mechanisms/TestCard.tsx');
  assert.match(card, /export function MarkLater\(/);
  assert.match(card, /const cd = useCountdown\(\);/);
  assert.match(card, /seconds: 5,/);
});

test('the Mechanisms page holds the gamepad remote once and stops on leave; Test Day stops on leave with no remote', () => {
  const page = read('src/pages/MechanismsPage.tsx');
  assert.equal((page.match(/useGamepadRemote\(\);/g) ?? []).length, 1);
  assert.match(page, /useStopOnLeave\('mechanism'\);/);
  assert.match(page, /const TYPE_FIELDS = new Set\(\['name', 'type', 'units', 'gains\.gravity'\]\);/);
  const days = read('src/pages/testday/MechanismChecks.tsx');
  assert.match(days, /useStopOnLeave\('mechanism'\);/);
  assert.doesNotMatch(days, /useGamepadRemote/);
});

// ------------------------------------------------------------------------------------------------ in a real DOM

const TUNING = 'Kinetic Mechanism Tuning';

/** jsdom with the robot connected and the tuning OpMode in INIT (bundled once for the tests below). */
async function dom() {
  if (!D) {
    // uPlot dispatches a CustomEvent on the window as it loads: the window's own CustomEvent, not node's
    const nodeCustomEvent = globalThis.CustomEvent;
    Object.defineProperty(globalThis, 'CustomEvent', { configurable: true, writable: true, value: undefined });
    Object.defineProperty(globalThis, 'CustomEvent', { configurable: true, get: () => globalThis.window?.CustomEvent ?? nodeCustomEvent });
    D = await setupDom('solomech', [
      `export { TestCard, MarkLater, useMechCards, cardKey, setFreeToMoveHandler } from './src/pages/mechanisms/TestCard.tsx';`,
      `export { CharacterizePanel } from './src/pages/mechanisms/CharacterizePanel.tsx';`,
      `export { markFullPower, markPracticed, useRunSession } from './src/tuning/runSettings.ts';`,
      `export { ackRefusal } from './src/tuning/runModel.ts';`,
      `export { testParams } from './src/mechanisms/mechanismStore.ts';`,
      `export { useState, StrictMode } from 'react';`,
    ]);
    D.win.document.hasFocus = () => true;
    D.sock = D.connect();
    D.M.useRobot.setState({ opModeState: { t: 'opmodeState', name: TUNING, state: 'INIT', ts: 1 } });
    D.M.markPracticed();
  }
  return D;
}

test('the gamepad chord is refused while "Allow full power" is pending, and nothing is sent or allowed (§4.4.5)', async () => {
  const { M: X, mount, sock } = await dom();
  X.useRunSession.setState({ fullPowerThisSession: false });
  const key = X.cardKey(NAME, 'ftMax');
  X.useMechCards.setState({ open: key, runs: {}, owner: null });
  const k = wheel();
  const startRef = { current: null };
  const cardProps = {
    cardKey: key,
    id: 'ftMax',
    title: 'Max speed',
    summary: 'Full power until the speed is steady.',
    test: 'MAX_SPEED',
    mechanism: NAME,
    kinetic: k,
    powered: true,
    what: 'The wheel.',
    howFar: 'A few seconds.',
    cap: null,
    capText: 'The power you type below',
    onBlocks: true,
    startLabel: 'Find max speed',
    params: () => X.testParams(NAME, k, { power: 1, durationS: 3 }, 1),
    startRef,
  };
  const ui = await mount(X.createElement(X.TestCard, cardProps));
  try {
    assert.equal(typeof startRef.current, 'function', 'the card hands its start to the caller');
    let why = null;
    await X.act(async () => {
      why = startRef.current('gamepad');
    });
    assert.equal(why, X.ackRefusal('full'));
    assert.equal(sock.of('testStart').length, 0);
    assert.equal(X.useRunSession.getState().fullPowerThisSession, false, 'the chord never acknowledges');
    // the box unticked: the full-power card blocks with the tick's words instead of one click recording both
    await ui.render(X.createElement(X.TestCard, { ...cardProps, onBlocks: false }));
    assert.match(ui.host.querySelector('.tc-blocked')?.textContent ?? '', /Check "Robot on blocks \/ mechanism free to move" in the Safety card first\./);
    assert.match(ui.host.querySelector('.tc-start')?.textContent ?? '', /Find max speed/);
    assert.equal(ui.host.querySelector('.tc-start')?.disabled, true);
  } finally {
    await ui.unmount();
    X.useMechCards.setState({ open: null, runs: {}, owner: null });
  }
});

test('"Free to move: start all three" ticks the box at its click, opens run 1, and a key during its countdown cancels the rest', async () => {
  const { M: X, mount, sock, win, key: press, flush } = await dom();
  const lift = { ...wheel({ type: 'lift', units: 'in', ticksPerUnit: 100, limits: { min: 0, max: 30 } }), feed: null };
  X.useMechCards.setState({ open: null, runs: {}, owner: null });
  // the page's store stands in: the handler ticks the box, and the panel re-renders with it ticked
  const ticks = [];
  let tick = null;
  X.setFreeToMoveHandler((name) => {
    ticks.push(name);
    tick?.(true);
  });
  function Page() {
    const [onBlocks, setOnBlocks] = X.useState(false);
    tick = setOnBlocks;
    return X.createElement(X.CharacterizePanel, { name: NAME, kinetic: lift, onBlocks, dispatch: noop, blockedReason: null });
  }
  // StrictMode as the app runs in development: its double effect on the newly opened card once left run 1's countdown
  // frozen at "Starting in 3" with no stop input working
  const ui = await mount(X.createElement(X.StrictMode, null, X.createElement(Page)));
  try {
    const all = ui.host.querySelector('[data-mech-char-all]');
    assert.ok(all, 'the one Start');
    assert.match(all.textContent, /Free to move: start all three/);
    assert.equal(all.disabled, false);
    await X.act(async () => all.click());
    assert.deepEqual(ticks, [NAME], 'the click whose words say so ticks the box, once');
    assert.match(ui.host.querySelector('[data-mech-char-all]')?.textContent ?? '', /Start all three/);
    assert.equal(X.useMechCards.getState().open, X.cardKey(NAME, 'charQs'), 'run 1 opened');
    // the opened card starts one task later (never in the commit that mounted its controls)
    await X.act(async () => {
      await flush();
    });
    assert.equal(!!win.document.querySelector('[data-run-overlay] [data-run-stop]'), true, 'run 1 counts down in the run view');
    assert.equal(sock.of('testStart').length, 0, 'nothing is sent during the countdown');
    await X.act(async () => void press('a'));
    const why = ui.host.querySelector('[data-mech-char-all]')?.getAttribute('aria-describedby');
    const status = why ? win.document.getElementById(why)?.textContent ?? '' : '';
    assert.match(status, /Run 1 of 3 \(Slow ramp\) was canceled before it started, so the rest did not run\./);
    assert.equal(sock.of('testStart').length, 0);
    assert.equal(X.useMechCards.getState().open, X.cardKey(NAME, 'charQs'), 'run 2 never opened');
  } finally {
    X.setFreeToMoveHandler(null);
    await ui.unmount();
    X.useMechCards.setState({ open: null, runs: {}, owner: null });
  }
});
