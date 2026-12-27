// Unit tests for the countdown before a powered run (app/src/tuning/countdown.ts and useCountdown.ts; SOLO-TESTING-SPEC
// §2.3): every cancel path, nothing sent before 0, the gate asked again at 0 (focus and visibility included), the key that
// started it (a held Enter) does not cancel by auto-repeat while a new Enter does, the starting pointer-up never cancels
// (only pointerdown is a cancel input), and releasing the LB+RB chord that started it is not a press.  A fake clock runs
// the timers.  Fixtures are generic; no team's names.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN_LATE_MS, createCountdown, isCountdownCancelKey, watchPause } from '../../src/tuning/countdown.ts';
import { COUNTDOWN_PAUSED, REFUSE_FOCUS, startFocusOk } from '../../src/tuning/runModel.ts';
import { bundle, read } from '../fix19/bundle.mjs';

/** `wakeEvery`: the timers wake only at whole multiples of this (Chromium in a hidden window: 1000). */
function fakeClock(wakeEvery = 1) {
  let now = 0;
  let asleep = 0;
  let id = 1;
  const timers = new Map();
  return {
    now: () => now,
    wall: () => now + asleep,
    setTimeout(fn, ms) {
      timers.set(id, { at: Math.ceil((now + ms) / wakeEvery) * wakeEvery, fn });
      return id++;
    },
    clearTimeout(h) {
      timers.delete(h);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [k, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [k, t];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
    /** Everything stands still this long; the timers that came due meanwhile wake now, late. */
    stall(ms) {
      now += ms;
      for (const [k, t] of [...timers]) if (t.at <= now && timers.delete(k)) t.fn();
    },
    /** A sleep in which now() stands still too, as performance.now() can: only the time of day goes on. */
    sleep: (ms) => void (asleep += ms),
    pending: () => timers.size,
  };
}

/** A countdown with a fake robot link: `sent` records what onFire would send. */
function setup(gate = () => null, clock = fakeClock()) {
  const cd = createCountdown(clock);
  const sent = [];
  const ticks = [];
  const cancels = [];
  const opts = (seconds = 3) => ({
    seconds,
    gate: () => gate(),
    onFire: () => sent.push('testStart'),
    onTick: (left, last) => ticks.push([left, last]),
    onCancel: (r) => cancels.push(r),
  });
  return { clock, cd, sent, ticks, cancels, opts };
}

test('counts 3, 2, 1 (the last one marked), sends nothing before 0, then fires once', () => {
  const { clock, cd, sent, ticks, opts } = setup();
  assert.equal(cd.start(opts(3)), true);
  assert.equal(cd.get().state, 'counting');
  assert.equal(cd.get().secondsLeft, 3);
  clock.advance(2999);
  assert.deepEqual(sent, [], 'nothing reaches the robot while it counts');
  assert.deepEqual(ticks, [[3, false], [2, false], [1, true]]);
  clock.advance(1);
  assert.deepEqual(sent, ['testStart']);
  assert.equal(cd.get().state, 'fired');
  clock.advance(5000);
  assert.deepEqual(sent, ['testStart'], 'fires once');
  assert.equal(clock.pending(), 0);
});

test('cancel: nothing is sent and the reason is kept', () => {
  const { clock, cd, sent, cancels, opts } = setup();
  cd.start(opts(5));
  clock.advance(2000);
  assert.equal(cd.cancel('Canceled. Nothing was sent to the robot.'), true);
  clock.advance(10000);
  assert.deepEqual(sent, []);
  assert.equal(cd.get().state, 'cancelled');
  assert.deepEqual(cancels, ['Canceled. Nothing was sent to the robot.']);
  assert.equal(cd.cancel('again'), false, 'a second cancel does nothing');
});

test('the gate is asked every second and again at 0: focus and visibility included', () => {
  const doc = { focused: true, visibilityState: 'visible', hasFocus() { return this.focused; } };
  const { clock, cd, sent, cancels, opts } = setup(() => (startFocusOk(doc) ? null : REFUSE_FOCUS));
  cd.start(opts(3));
  clock.advance(2500);
  doc.focused = false; // another app took focus just before 0
  clock.advance(500);
  assert.deepEqual(sent, []);
  assert.equal(cd.get().state, 'cancelled');
  assert.deepEqual(cancels, [REFUSE_FOCUS]);

  // a hidden window
  doc.focused = true;
  doc.visibilityState = 'hidden';
  const b = setup(() => (startFocusOk(doc) ? null : REFUSE_FOCUS));
  assert.equal(b.cd.start(b.opts(3)), false, 'refused at once');
  assert.deepEqual(b.sent, []);
  // the start gate turning blocked mid-count cancels it
  let blocked = null;
  const c = setup(() => blocked);
  c.cd.start(c.opts(3));
  c.clock.advance(1000);
  blocked = 'Not connected to the robot.';
  c.clock.advance(1000);
  assert.equal(c.cd.get().state, 'cancelled');
  assert.equal(c.cd.get().reason, 'Not connected to the robot.');
  assert.deepEqual(c.sent, []);
});

test('zero seconds (read and hand tests) asks the gate and fires at once', () => {
  const { cd, sent } = setup();
  cd.start({ seconds: 0, gate: () => null, onFire: () => sent.push('testStart') });
  assert.deepEqual(sent, ['testStart']);
  const b = setup(() => 'Battery below 12.0 V.');
  b.cd.start(b.opts(0));
  assert.deepEqual(b.sent, []);
  assert.equal(b.cd.get().reason, 'Battery below 12.0 V.');
});

test('a stall longer than the countdown cancels it: nothing is sent on waking, and it says why', () => {
  const { clock, cd, sent, cancels, opts } = setup();
  cd.start(opts(5));
  clock.advance(1200);
  clock.stall(20_000);
  assert.deepEqual(cancels, [COUNTDOWN_PAUSED]);
  assert.equal(cd.get().state, 'cancelled');
  assert.match(cd.get().reason, /stopped because the computer paused/);
  clock.advance(20_000);
  assert.deepEqual(sent, []);
  assert.equal(clock.pending(), 0);
  // the next one is not affected
  cd.start(opts(3));
  clock.advance(3000);
  assert.deepEqual(sent, ['testStart']);
});

test('a stall in the middle: up to the limit it still ends on time, and a longer one cancels it', () => {
  const a = setup();
  a.cd.start(a.opts(5));
  a.clock.advance(1500);
  a.clock.stall(1900); // the step due at 2.0 s wakes at 3.4 s
  assert.equal(a.cd.get().state, 'counting');
  assert.equal(a.cd.get().secondsLeft, 2);
  a.clock.advance(1599);
  assert.deepEqual(a.sent, [], 'not before 5 s');
  a.clock.advance(1);
  assert.deepEqual(a.sent, ['testStart'], 'at 5 s, not later');

  const b = setup();
  b.cd.start(b.opts(5));
  b.clock.advance(1500);
  b.clock.stall(2100); // the step due at 2.0 s wakes at 3.6 s
  assert.deepEqual(b.cancels, [COUNTDOWN_PAUSED]);
  b.clock.advance(5000);
  assert.deepEqual(b.sent, []);
});

test('a stall over the last second cancels it too', () => {
  const { clock, cd, sent, cancels, opts } = setup();
  cd.start(opts(3));
  clock.advance(2900);
  clock.stall(1700);
  assert.deepEqual(sent, []);
  assert.deepEqual(cancels, [COUNTDOWN_PAUSED]);
});

test('a sleep in which the forward-only clock stood still cancels it', () => {
  const { clock, cd, sent, cancels, opts } = setup();
  cd.start(opts(5));
  clock.advance(1500);
  clock.sleep(60_000);
  clock.advance(10_000);
  assert.deepEqual(sent, []);
  assert.deepEqual(cancels, [COUNTDOWN_PAUSED]);
});

test('a hidden window, whose timers wake once a second, does not cancel a healthy countdown', () => {
  for (let phase = 0; phase < 1000; phase += 50) {
    const { clock, cd, sent, cancels, opts } = setup(() => null, fakeClock(1000));
    clock.advance(phase);
    cd.start(opts(5));
    clock.advance(7000);
    assert.deepEqual({ sent, cancels }, { sent: ['testStart'], cancels: [] }, `started ${phase} ms after a wake`);
  }
  // measured in the minimized app: at most 1081 ms late
  assert.ok(COUNTDOWN_LATE_MS >= 1081 * 1.25);
});

test('watchPause: a stall or a sleep counts, also before its own timer woke; a hidden window does not', () => {
  const clock = fakeClock();
  const w = watchPause(clock);
  clock.advance(5000);
  clock.stall(1000);
  assert.equal(w.paused(), false);
  clock.stall(2000);
  clock.advance(5000);
  assert.equal(w.paused(), true, 'it stays so');
  w.stop();
  assert.equal(clock.pending(), 0);

  const b = fakeClock();
  const slept = watchPause(b);
  b.sleep(60_000);
  assert.equal(slept.paused(), true);

  const h = fakeClock(1000);
  const hidden = watchPause(h);
  h.advance(20_000);
  assert.equal(hidden.paused(), false);
});

test('every countdown in the app runs on the shared clock, which only goes forward', () => {
  for (const f of ['src/tuning/useCountdown.ts', 'src/tuning/PracticeStop.tsx', 'src/pages/drivetuning/bridgeCountdown.ts']) {
    const made = read(f).match(/createCountdown\([^)]*\)/g);
    assert.deepEqual(made, ['createCountdown(browserClock)'], f);
  }
  assert.match(read('src/tuning/countdown.ts'), /now: \(\) => performance\.now\(\)/);
});

test('cancel keys: any key but a modifier alone; a held Enter that started it repeats harmlessly; a new Enter cancels', () => {
  for (const key of ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Insert']) assert.equal(isCountdownCancelKey({ key }), false, key);
  for (const key of ['Escape', ' ', 'a', 'Tab', 'ArrowUp', 'F5']) assert.equal(isCountdownCancelKey({ key }), true, key);
  assert.equal(isCountdownCancelKey({ key: 'Enter', repeat: true }, 'Enter'), false, 'the auto-repeat of the start key');
  assert.equal(isCountdownCancelKey({ key: 'Enter', repeat: false }, 'Enter'), true, 'a new Enter press');
  assert.equal(isCountdownCancelKey({ key: 'Enter', repeat: true }, null), true, 'a held Enter that did not start it');
  assert.equal(isCountdownCancelKey({ key: 'a', repeat: true }, 'Enter'), true);
});

test('the hook listens for pointerdown only (the starting pointer-up and click never cancel) and every §2.3 input', () => {
  const src = read('src/tuning/useCountdown.ts');
  assert.match(src, /addEventListener\('pointerdown'/);
  assert.doesNotMatch(src, /addEventListener\('(pointerup|click|mouseup)'/);
  for (const re of [/addEventListener\('keydown'/, /addEventListener\('blur'/, /'visibilitychange'/, /useNav\.subscribe/, /useRobot\.subscribe/, /onPadEvent\(/]) {
    assert.match(src, re);
  }
  // unmount cancels
  assert.match(src, /\(\) => \(\) => \{\n\s+cd\.cancel\(CANCELLED_TEXT\);/);
  // the run view never swallows Space
  assert.doesNotMatch(src, /preventDefault/);
});

let cleanup;
after(() => cleanup?.());

test('releasing the LB+RB chord that started a countdown is not a press', async () => {
  const b = await bundle('solo-countdown', [`export { createPadReader } from './src/tuning/useGamepadRemote.ts';`]);
  cleanup = b.cleanup;
  const snap = (bits) => ({ status: 'ok', bits, input: { axes: { lx: 0, ly: 0, rx: 0, ry: 0 } }, flags: { injected: false, synthetic: false, assigned: true, noOpMode: false } });
  const r = b.mod.createPadReader(1);
  r.read(snap([]), 0);
  const press = r.read(snap(['left_bumper', 'right_bumper']), 10).map((e) => e.type);
  assert.ok(press.includes('chord'));
  assert.deepEqual(r.read(snap(['right_bumper']), 400), [], 'letting go of LB');
  assert.deepEqual(r.read(snap([]), 450), [], 'letting go of RB');
});
