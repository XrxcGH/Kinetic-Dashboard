// Controller tests (CONTROLLERS-SPEC section 5.4): the checklist (progression, not applicable, reset on a family
// change, milestones), the drift verdict and suggested deadzone, and the range check.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAMILIES } from '../../src/controllers/families.ts';
import {
  DEADZONE_LAPTOP, DEADZONE_ROBOT, DRIFT_COUNTDOWN_MS, DRIFT_IDLE, DRIFT_SAMPLE_MS, checklistProgress, checklistStep,
  driftCountdown, driftStep, driftVerdict, markNotApplicable, newChecklist, newRange, pressedControls, rangeStep,
  sameInput, sectorOf, startDrift, stickDirection, stickProgressText, stickRange, stickStats, suggestedDeadzone,
} from '../../src/controllers/checks.ts';

const idle = () => ({ axes: { lx: 0, ly: 0, rx: 0, ry: 0 }, triggers: { lt: 0, rt: 0 }, buttons: {} });
const press = (...ids) => ({ ...idle(), buttons: Object.fromEntries(ids.map((i) => [i, true])) });
const stickAt = (lx, ly, rx = 0, ry = 0) => ({ ...idle(), axes: { lx, ly, rx, ry } });

test('the checklist lists every control of the family', () => {
  assert.equal(newChecklist(FAMILIES.xbox).items.length, 19);
  assert.equal(newChecklist(FAMILIES.ds4).items.length, 20);
  assert.ok(newChecklist(FAMILIES.ds4).items.some((i) => i.id === 'touchpad'));
  assert.equal(checklistProgress(newChecklist(FAMILIES.xbox)).text, '0 of 19 controls seen');
});

test('checklist progression, triggers at 0.5, sticks in 4 directions, and milestone announcements', () => {
  let s = newChecklist(FAMILIES.xbox);
  const all = [];
  const step = (input) => {
    const r = checklistStep(s, input);
    s = r.state;
    all.push(...r.events);
    return r.events;
  };
  assert.deepEqual(step(idle()), []);
  assert.deepEqual(step(press('a')), ['Checklist started']);
  assert.equal(checklistProgress(s).seen, 1);
  // repeated presses change nothing
  assert.equal(checklistStep(s, press('a')).state, s);
  step({ ...idle(), triggers: { lt: 0.49, rt: 0.5 } });
  assert.equal(s.seen.left_trigger, undefined);
  assert.equal(s.seen.right_trigger, true);
  // a stick needs all four directions at magnitude 0.9 or more
  step(stickAt(0, -0.95));
  step(stickAt(0, 0.95));
  step(stickAt(-0.95, 0));
  assert.equal(s.seen.left_stick, undefined);
  assert.match(stickProgressText(s, 'left_stick'), /^Reached up, down, and left$/);
  step(stickAt(0.85, 0)); // not far enough
  assert.equal(s.seen.left_stick, undefined);
  step(stickAt(0.95, 0));
  assert.equal(s.seen.left_stick, true);
  for (const id of ['b', 'x', 'y', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right', 'left_bumper', 'right_bumper', 'back', 'start', 'guide', 'left_stick_button', 'right_stick_button']) {
    step(press(id));
  }
  step({ ...idle(), triggers: { lt: 1, rt: 0 } });
  for (const [x, y] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) step(stickAt(0, 0, x, y));
  const p = checklistProgress(s);
  assert.equal(p.done, true);
  assert.equal(p.text, 'All controls work');
  assert.deepEqual(all, ['Checklist started', '5 of 19 controls seen', '10 of 19 controls seen', '15 of 19 controls seen', 'All controls work']);
});

test('not applicable leaves the total; a family change resets', () => {
  let s = newChecklist(FAMILIES.xbox);
  s = markNotApplicable(s, 'guide', true).state;
  assert.equal(checklistProgress(s).total, 18);
  s = markNotApplicable(s, 'guide', false).state;
  assert.equal(checklistProgress(s).total, 19);
  // finishing by marking the last one not applicable announces "All controls work"
  let t = newChecklist(FAMILIES.xbox);
  for (const item of t.items) if (item.id !== 'guide') t = { ...t, seen: { ...t.seen, [item.id]: true } };
  const r = markNotApplicable(t, 'guide', true);
  assert.deepEqual(r.events, ['All controls work']);
  // a new family starts a new list
  assert.equal(checklistProgress(newChecklist(FAMILIES.ds4)).seen, 0);
});

test('stickDirection and pressedControls', () => {
  assert.equal(stickDirection(0, -0.95), 'up');
  assert.equal(stickDirection(0.95, 0.2), 'right');
  assert.equal(stickDirection(0.5, 0.5), null);
  assert.deepEqual(pressedControls({ ...press('a', 'left_bumper'), triggers: { lt: 0, rt: 0.73 } }, FAMILIES.xbox), ['right_trigger', 'left_bumper', 'a']);
});

test('sameInput detects any change', () => {
  assert.equal(sameInput(idle(), idle()), true);
  assert.equal(sameInput(idle(), press('a')), false);
  assert.equal(sameInput(press('a'), { ...idle(), buttons: { a: true, b: false } }), true);
  assert.equal(sameInput(idle(), stickAt(0.001, 0)), false);
  assert.equal(sameInput(idle(), { ...idle(), touch: { f1: [0, 0] } }), false);
  assert.equal(sameInput(null, null), true);
  assert.equal(sameInput(null, idle()), false);
});

test('drift: stats, verdict, and the suggested deadzone', () => {
  const st = stickStats([[0.05, -0.08], [0.03, 0.09], [-0.01, 0]]);
  assert.ok(Math.abs(st.maxMag - Math.hypot(0.03, 0.09)) < 1e-12);
  assert.ok(Math.abs(st.maxAbsY - 0.09) < 1e-12);
  assert.equal(suggestedDeadzone(0.09), 0.11);
  assert.equal(suggestedDeadzone(0.093), 0.12);
  assert.equal(suggestedDeadzone(0), 0.02);
  assert.deepEqual(driftVerdict({ meanAbsX: 0, meanAbsY: 0, maxAbsX: 0.02, maxAbsY: 0.02, maxMag: 0.03 }, DEADZONE_LAPTOP), { ok: true, text: 'Centered', suggested: null });
  const bad = driftVerdict({ meanAbsX: 0.05, meanAbsY: 0.05, maxAbsX: 0.09, maxAbsY: 0, maxMag: 0.09 }, 0.06);
  assert.equal(bad.ok, false);
  assert.equal(bad.text, 'Drift: 0.09 at rest, more than the 0.06 deadzone. Use a deadzone of at least 0.11 or replace the controller.');
  assert.equal(DEADZONE_LAPTOP, 0.06);
  assert.equal(DEADZONE_ROBOT, 0.05);
});

test('drift check: let go, count down 1 s, sample 1.5 s, done', () => {
  let s = startDrift(1000);
  assert.equal(s.phase, 'letGo');
  assert.equal(driftCountdown(s, 1000), 1);
  s = driftStep(s, 1500, stickAt(0.5, 0.5)); // still counting down: ignored
  assert.equal(s.left.length, 0);
  s = driftStep(s, 1000 + DRIFT_COUNTDOWN_MS + 10, stickAt(0.02, 0, 0.1, 0));
  assert.equal(s.phase, 'sampling');
  s = driftStep(s, 1000 + DRIFT_COUNTDOWN_MS + 500, stickAt(0.03, 0, 0.12, 0));
  s = driftStep(s, 1000 + DRIFT_COUNTDOWN_MS + DRIFT_SAMPLE_MS + 1, idle());
  assert.equal(s.phase, 'done');
  assert.ok(Math.abs(s.result.left.maxMag - 0.03) < 1e-12);
  assert.ok(Math.abs(s.result.right.maxMag - 0.12) < 1e-12);
  assert.equal(driftStep(s, 99999, idle()), s);
  assert.equal(driftStep(DRIFT_IDLE, 0, idle()), DRIFT_IDLE);
});

test('drift check: a resting robot stick that sent no sample during the window is judged by the value it rests at', () => {
  // the robot publishes only on change: the last snapshot (drifting at 0.09) is all the page has
  const s = driftStep(startDrift(0), DRIFT_COUNTDOWN_MS + DRIFT_SAMPLE_MS + 5, stickAt(0.09, 0));
  assert.equal(s.phase, 'done');
  assert.ok(Math.abs(s.result.left.maxMag - 0.09) < 1e-12);
  assert.equal(driftVerdict(s.result.left, DEADZONE_ROBOT).ok, false);
  assert.equal(driftVerdict(s.result.right, DEADZONE_ROBOT).ok, true);
});

test('range: 8 sectors at 0.95, and a full trigger squeeze and release', () => {
  assert.equal(sectorOf(1, 0), 0);
  assert.equal(sectorOf(0, -1), 2); // up
  assert.equal(sectorOf(-1, 0), 4);
  assert.equal(sectorOf(0, 1), 6); // down
  let s = newRange();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    s = rangeStep(s, stickAt(Math.cos(a) * 0.97, -Math.sin(a) * 0.97));
  }
  assert.deepEqual(stickRange(s.left), { reached: 8, pass: true, text: '8 of 8 directions reach the edge' });
  assert.equal(stickRange(s.right).pass, false);
  s = rangeStep(s, { ...idle(), triggers: { lt: 0.99, rt: 0.9 } });
  assert.equal(s.lt, 'full');
  assert.equal(s.rt, 'start');
  s = rangeStep(s, { ...idle(), triggers: { lt: 0.01, rt: 0 } });
  assert.equal(s.lt, 'done');
  assert.equal(rangeStep(s, idle()), s);
});
