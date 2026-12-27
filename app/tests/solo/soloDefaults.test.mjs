// The solo testing defaults decided on 2026-12-14 (OPEN-QUESTIONS items 7, 9, and 10; gate items G1 to G4):
//   7   a test card's own STOP is hidden while idle (hideIdleStop) and shows for its countdown and run
//   9   Drive Tuning's ready banner is one line with no box
//   10  the gamepad remote chip is on the status rail only, never on a card
//   G1  "Require holding the button": Drive Tuning hand tests acknowledge the space with the Space card's button
//   G2  "Require holding the button": no automatic accept (the manual Accept stays)
//   G3  an arm's "Measure automatically" pauses before run 3 ("Raise the arm, then press Continue."), unless its gravity is NONE
//   G4  a refused start reads "Not started" with the reason; a canceled countdown still reads "Canceled"
// TestControls runs in jsdom (tests/solo/dom.mjs, bundled into an OS temp folder; nothing is written in the repository);
// the rest are pure checks and source checks.  Fixtures are generic; no team's names.
// MEMORY RULE: never pass a DOM node, the window, or an event to assert.equal, deepEqual, or notEqual.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupDom, APP } from './dom.mjs';
import { autoAccepts } from '../../src/pages/drivetuning/soloPlan.ts';
import { readCss } from '../helpers/css.mjs';

const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');

let D;
let M;
let win;

before(async () => {
  D = await setupDom('defaults', [
    `export * from './src/tuning/TestControls.tsx';`,
    `export * from './src/tuning/runSettings.ts';`,
    `export * from './src/tuning/runModel.ts';`,
    `export { createRunSequence, useRunSequence } from './src/tuning/runSequence.ts';`,
    `export { useRemote } from './src/tuning/useGamepadRemote.ts';`,
  ]);
  M = D.M;
  win = D.win;
  win.document.hasFocus = () => true;
});

after(() => D?.cleanup());

const DRIVE = { kind: 'drive', group: 'kinetic' };
const SPEC = { test: 'RAMP_FORWARD', target: DRIVE, params: {} };

async function mount(props) {
  const host = document.createElement('div');
  document.getElementById('root').appendChild(host);
  const root = M.createRoot(host);
  const render = (p) => M.act(async () => root.render(M.createElement(M.TestControls, p)));
  await render(props);
  return {
    host,
    render,
    unmount: () => M.act(async () => root.unmount()),
    startBtn: () => host.querySelector('.tc-start'),
    hasStop: () => host.querySelector('.tc-stop') !== null,
  };
}

const overlayWord = () => document.querySelector('[data-run-overlay] .ro-word')?.textContent ?? '';
const overlayText = () => document.querySelector('[data-run-overlay]')?.textContent ?? '';
const closeOverlay = () => M.act(async () => document.querySelector('[data-run-overlay] .ro-close')?.click());

// ------------------------------------------------------------------------------------------------ item 7: one STOP

test('hideIdleStop: no card STOP while idle; it shows for the countdown, and hides again once the countdown is canceled', async () => {
  D.connect();
  M.markPracticed();
  const ui = await mount({ spec: SPEC, kind: 'stand', hideIdleStop: true, escToStop: false });
  assert.equal(ui.hasStop(), false, 'idle: the title bar and the status rail have STOP');
  assert.ok(ui.startBtn(), 'Start stays');
  await M.act(async () => ui.startBtn().click());
  assert.match(overlayWord(), /Starting in/);
  assert.equal(ui.hasStop(), true, 'the card STOP shows while it counts down');
  await M.act(async () => void D.key('a'));
  assert.equal(overlayWord(), 'Canceled', 'a countdown the person cancels still reads Canceled');
  assert.equal(ui.hasStop(), false, 'idle again');
  await ui.unmount();
});

test('without hideIdleStop the STOP is always there (the status rail and other callers)', async () => {
  const ui = await mount({ spec: SPEC, kind: 'stand' });
  assert.equal(ui.hasStop(), true);
  await ui.unmount();
  const bare = await mount({});
  assert.equal(bare.hasStop(), true);
  await bare.unmount();
});

test('hideIdleStop: the card STOP shows while a run goes', async () => {
  const sock = D.connect();
  M.markPracticed();
  const ui = await mount({ spec: SPEC, kind: 'read', hideIdleStop: true, escToStop: false });
  assert.equal(ui.hasStop(), false);
  await M.act(async () => ui.startBtn().click());
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await D.flush();
  });
  await M.act(async () => sock.deliver({ t: 'testProgress', test: SPEC.test, target: DRIVE, state: 'running', elapsedS: 0.5 }));
  assert.equal(ui.hasStop(), true, 'running: the card STOP shows');
  await M.act(async () => {
    sock.deliver({ t: 'testResult', test: SPEC.test, target: DRIVE, ok: true, message: 'Done.' });
    await D.flush();
  });
  assert.equal(ui.hasStop(), false, 'ended: hidden again');
  await ui.unmount();
});

test('hideIdleStop: a card STOP that had focus hands it to Start when the run ends (band view; never to the page)', async () => {
  const sock = D.connect();
  M.markPracticed();
  const ui = await mount({ spec: SPEC, kind: 'read', liveEdit: true, hideIdleStop: true, escToStop: false });
  await M.act(async () => ui.startBtn().click());
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await D.flush();
  });
  await M.act(async () => sock.deliver({ t: 'testProgress', test: SPEC.test, target: DRIVE, state: 'running', elapsedS: 0.5 }));
  ui.host.querySelector('.tc-stop').focus();
  assert.equal(document.activeElement === ui.host.querySelector('.tc-stop'), true, 'the keyboard is on the card STOP');
  await M.act(async () => {
    sock.deliver({ t: 'testResult', test: SPEC.test, target: DRIVE, ok: true, message: 'Done.' });
    await D.flush();
  });
  assert.equal(ui.hasStop(), false);
  assert.equal(document.activeElement === ui.startBtn(), true, 'focus went to Start, not the page');
  await ui.unmount();
});

// ------------------------------------------------------------------------------------------------ G4: Not started

test('a start the robot refuses after testStart reads "Not started" with the reason', async () => {
  const sock = D.connect();
  M.markPracticed();
  const ends = [];
  const ui = await mount({ spec: SPEC, kind: 'read', hideIdleStop: true, escToStop: false, onEnded: (e, why) => ends.push([e, why]) });
  await M.act(async () => ui.startBtn().click());
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: false, error: 'The arm is already at its lower soft limit.' });
    await D.flush();
  });
  assert.equal(overlayWord(), 'Not started');
  assert.match(overlayText(), /The arm is already at its lower soft limit\./);
  assert.doesNotMatch(overlayText(), /Canceled/);
  assert.deepEqual(ends, [['refused', 'The arm is already at its lower soft limit.']], 'onEnded still says refused');
  assert.equal(ui.hasStop(), false);
  await closeOverlay();
  await ui.unmount();
});

test('a start refused before anything is sent reads "Not started" with the reason', async () => {
  const sock = D.connect();
  M.markPracticed();
  const ref = { current: null };
  const ui = await mount({ spec: SPEC, kind: 'stand', ack: 'space', onAck() {}, startRef: ref, hideIdleStop: true });
  const n = sock.of('testStart').length;
  let why;
  await M.act(async () => (why = ref.current('gamepad')));
  assert.equal(why, M.ackRefusal('space'));
  assert.equal(overlayWord(), 'Not started');
  assert.match(overlayText(), /on the laptop first\./);
  assert.equal(sock.of('testStart').length, n, 'nothing was sent');
  await closeOverlay();
  await ui.unmount();
});

test('run view words: refused is "Not started", announced as such, and ends the run view like the other ends', () => {
  assert.equal(M.runStateWord('refused'), 'Not started');
  assert.equal(M.runStateWord('cancelled'), 'Canceled');
  assert.equal(M.runStateAnnounce('refused'), 'Not started');
  assert.equal(M.runInstruction('refused', { state: 'running', text: 'Ramping forward' }, 'Stand back.'), undefined);
});

// ------------------------------------------------------------------------------------------------ item 10: the chip

test('the gamepad remote chip never shows on a card (the status rail has it)', async () => {
  M.useRemote.setState({ holders: 1, enabled: true, feature: true, ready: true, pad: 1 });
  try {
    const ui = await mount({ spec: SPEC, kind: 'stand', hideIdleStop: true });
    assert.doesNotMatch(ui.host.textContent, /Gamepad remote/);
    assert.equal(ui.host.querySelector('.tc-chip') === null, true);
    await ui.unmount();
  } finally {
    M.useRemote.setState({ holders: 0, ready: false, pad: null, feature: undefined });
  }
  assert.doesNotMatch(read('src/tuning/TestControls.tsx'), /remote\.chip/);
  assert.doesNotMatch(read('src/tuning/testControls.css'), /\.tc-chip/);
  // both pages that hold the remote show its chip on their status column
  assert.match(read('src/pages/DriveTuningPage.tsx'), /\{remote\.chip && \(\s*<li className=\{`dt-check dt-check-\$\{remote\.ready \? 'ok' : 'unknown'\}`\} data-remote-chip>/);
  const mech = read('src/pages/MechanismsPage.tsx');
  assert.match(mech, /const remote = useRemoteStatus\(\);/);
  assert.match(mech, /\{remote\.chip && <SafetyCheck level=\{remote\.ready \? 'ok' : 'unknown'\}>\{remote\.chip\}<\/SafetyCheck>\}/);
});

test('item 7: Drive Tuning and Mechanisms cards pass hideIdleStop; the rails keep a bare TestControls', () => {
  for (const f of ['src/pages/drivetuning/RunTestCard.tsx', 'src/pages/drivetuning/ConfirmStep.tsx', 'src/pages/mechanisms/TestCard.tsx']) {
    assert.match(read(f), /showFault=\{false\}\s+hideIdleStop\s/, f);
  }
  assert.match(read('src/pages/DriveTuningPage.tsx'), /<TestControls \/>/);
  assert.match(read('src/pages/MechanismsPage.tsx'), /<TestControls \/>/);
});

// ------------------------------------------------------------------------------------------------ item 9: the banner

test('item 9: the ready banner is one line with no box; other states keep the banner', () => {
  const page = read('src/pages/DriveTuningPage.tsx');
  assert.match(page, /className=\{`dt-gate dt-tone-\$\{gate\.tone\}\$\{gate\.ready \? ' dt-gate-line' : ''\}`\}/);
  const css = readCss('pages/drivetuning/drivetuning.css');
  const rule = css.slice(css.indexOf('.dt-gate.dt-gate-line {'), css.indexOf('}', css.indexOf('.dt-gate.dt-gate-line {')));
  assert.match(rule, /padding: 0;/);
  assert.match(rule, /background: none;/);
  assert.match(rule, /border-color: transparent;/);
  assert.match(css, /\.dt-gate-line \.dt-gate-body \{[^}]*flex-direction: row;/);
  assert.doesNotMatch(rule, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'theme tokens only');
});

// ------------------------------------------------------------------------------------------------ G1 and G2: hold mode

test('G1: in hold mode a hand test acknowledges the space with the Space card button, not "Space is clear: start"', () => {
  const src = read('src/pages/drivetuning/RunTestCard.tsx');
  assert.match(src, /const ackOnStart = !holdPath && !runSettings\.requireHold;/);
  assert.match(src, /ack=\{ackOnStart && !spaceOk \? 'space' : null\}/);
  assert.match(src, /spaceAcknowledged: ackOnStart \|\| spaceOk,/, 'the Space card tick blocks Start until it is pressed');
  assert.match(src, /ackOnStart=\{ackOnStart\}/, 'the Space card shows its own button when ackOnStart is false');
});

test('G2: hold mode keeps the manual Accept; click mode keeps the automatic accept', () => {
  const good = { liveEdit: false, ok: true, flagged: false, finished: true };
  assert.equal(autoAccepts({ kind: 'stand', ...good }), true);
  assert.equal(autoAccepts({ kind: 'stand', ...good, holdMode: false }), true);
  assert.equal(autoAccepts({ kind: 'stand', ...good, holdMode: true }), false);
  assert.equal(autoAccepts({ kind: 'walk', ...good, holdMode: true }), false);
  assert.equal(autoAccepts({ kind: 'hand', ...good, holdMode: false }), false);
  const src = read('src/pages/drivetuning/ResultCard.tsx');
  assert.match(src, /const holdMode = useRunSettings\(\)\.requireHold;/);
});

// ------------------------------------------------------------------------------------------------ G3: the arm's pause

const LABELS = ['Slow ramp', 'Quick step up', 'Quick step down'];
const RAISE = 'Raise the arm, then press Continue.';

function armSequence(refuse = {}) {
  const calls = [];
  const seq = M.createRunSequence(
    LABELS,
    (i, minCountdownS) => {
      calls.push([i, minCountdownS]);
      return refuse[i] ?? null;
    },
    3,
    (i) => (i === 2 ? RAISE : null),
  );
  return { seq, calls };
}

test('G3: an arm pauses before run 3 with the raise line; Continue starts run 3 with its countdown', () => {
  const { seq, calls } = armSequence();
  seq.start();
  seq.ended(0, 'done');
  assert.deepEqual(calls, [[0, 0], [1, 3]], 'no pause before run 2');
  seq.ended(1, 'done');
  assert.deepEqual(calls, [[0, 0], [1, 3]], 'run 3 waits');
  assert.equal(seq.get().state, 'running', 'still running: Start all three and Reset stay disabled');
  assert.equal(seq.get().paused, true);
  assert.equal(seq.get().index, 2);
  assert.equal(seq.get().message, RAISE);
  assert.equal(seq.resume(), true);
  assert.deepEqual(calls, [[0, 0], [1, 3], [2, 3]], 'Continue starts run 3 with at least the 3 s countdown');
  assert.equal(seq.get().paused, false);
  assert.equal(seq.resume(), false, 'only once');
  seq.ended(2, 'done');
  assert.equal(seq.get().state, 'finished');
  assert.equal(seq.get().message, 'All 3 runs finished.');
});

test('G3: STOP or Esc during the pause ends the sequence; run 3 never starts', () => {
  const { seq, calls } = armSequence();
  seq.start();
  seq.ended(0, 'done');
  seq.ended(1, 'done');
  seq.cancel();
  assert.equal(seq.get().state, 'cancelled');
  assert.equal(seq.get().paused, false);
  assert.equal(seq.get().message, 'Canceled. The rest did not run.');
  assert.equal(seq.resume(), false);
  assert.equal(calls.length, 2);
});

test('G3: a refused run 3 after Continue ends the sequence with the reason; lifts and turrets never pause', () => {
  const { seq } = armSequence({ 2: 'Clear the fault first.' });
  seq.start();
  seq.ended(0, 'done');
  seq.ended(1, 'done');
  assert.equal(seq.resume(), false);
  assert.equal(seq.get().state, 'cancelled');
  assert.match(seq.get().message, /^Run 3 of 3 \(Quick step down\) could not start\. Clear the fault first\.$/);
  const plain = M.createRunSequence(LABELS, () => null);
  plain.start();
  plain.ended(0, 'done');
  plain.ended(1, 'done');
  assert.equal(plain.get().paused, false);
  assert.equal(plain.get().message, 'Run 3 of 3 (Quick step down).');
});

test('G3: the panel pauses only an arm with gravity, before run 3, and shows Continue while paused', () => {
  const src = read('src/pages/mechanisms/CharacterizePanel.tsx');
  assert.match(src, /export const ARM_RAISE_LINE = 'Raise the arm, then press Continue\.';/);
  assert.match(src, /return \[null, null, type === 'arm' && gravity !== 'NONE' \? ARM_RAISE_LINE : null\];/);
  assert.match(src, /const pauses = charPauses\(k\.type, k\.gains\.gravity\);/);
  assert.match(src, /const seq = useRunSequence\(stepStarts\.map\(\(startRef, i\) => \(\{ startRef, label: runLabels\[i\], pause: pauses\[i\] \}\)\)\);/);
  assert.match(src, /\{paused && !runBusy && \(\s*<button\s+ref=\{continueBtn\}\s+type="button"\s+className="btn go small fade-in"\s+disabled=\{!!p\.blockedReason \|\| !!gateAll\}\s+aria-describedby=\{`\$\{id\}-run-why`\}\s+onClick=\{\(\) => seq\.resume\(\)\}\s+data-mech-char-continue\s*>/);
  assert.match(src, /\{paused && \(p\.blockedReason \|\| gateAll\)\s*\? p\.blockedReason \|\| gateAll/, 'a blocked pause says why Continue is off');
});

/** Mounts a component holding a three-step useRunSequence whose run 3 pauses; returns the hook's latest value. */
async function pausedSequence() {
  const holder = { api: null };
  const steps = LABELS.map((label, i) => ({ startRef: { current: () => null }, label, pause: i === 2 ? RAISE : null }));
  function Probe() {
    holder.api = M.useRunSequence(steps);
    return null;
  }
  const ui = await D.mount(M.createElement(Probe));
  await M.act(async () => void holder.api.start());
  await M.act(async () => void holder.api.ended(0, 'done'));
  await M.act(async () => void holder.api.ended(1, 'done'));
  assert.equal(holder.api.paused, true);
  assert.equal(holder.api.message, RAISE);
  return { holder, ui };
}

test('G3: Esc during the pause ends the sequence, but not while the last run view is still open', async () => {
  const { holder, ui } = await pausedSequence();
  const view = document.createElement('div');
  view.setAttribute('data-run-overlay', '');
  document.body.appendChild(view);
  await M.act(async () => void D.key('Escape'));
  assert.equal(holder.api.state, 'running', 'Esc closed the run view instead');
  view.remove();
  await M.act(async () => void D.key('a'));
  assert.equal(holder.api.state, 'running', 'other keys do nothing during the pause');
  await M.act(async () => void D.key('Escape'));
  assert.equal(holder.api.state, 'cancelled');
  assert.equal(holder.api.message, 'Canceled. The rest did not run.');
  await ui.unmount();
});

test('G3: any STOP button during the pause ends the sequence; Continue does not', async () => {
  const { holder, ui } = await pausedSequence();
  const go = document.createElement('button');
  go.className = 'btn go small';
  document.body.appendChild(go);
  await M.act(async () => void D.click(go));
  assert.equal(holder.api.state, 'running');
  const stop = document.createElement('button');
  stop.className = 'btn stop small';
  document.body.appendChild(stop);
  await M.act(async () => void D.click(stop));
  assert.equal(holder.api.state, 'cancelled');
  go.remove();
  stop.remove();
  await ui.unmount();
});

test('G3: a STOP pressed from the keyboard (a click with no pointerdown) ends the pause too', async () => {
  const { holder, ui } = await pausedSequence();
  const stop = document.createElement('button');
  stop.className = 'btn stop tc-stop';
  document.body.appendChild(stop);
  await M.act(async () => void stop.dispatchEvent(new win.MouseEvent('click', { bubbles: true, detail: 0 })));
  assert.equal(holder.api.state, 'cancelled');
  assert.equal(holder.api.message, 'Canceled. The rest did not run.');
  stop.remove();
  await ui.unmount();
});
