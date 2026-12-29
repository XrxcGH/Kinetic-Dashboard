// The message lane (src/components/toast.tsx): which messages stay, how many show at once, and what a repeat does.  The
// real <ToastHost/> runs in jsdom with a mocked clock.  Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { bundle } from './fix19/bundle.mjs';

let M;
let cleanup;
let root;
let ids = [];
/** The width of the one line, CSS px. */
let lineWidth = 800;
const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true });

before(async () => {
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.MutationObserver = dom.window.MutationObserver;
  dom.window.ResizeObserver = globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', { get: () => lineWidth });
  const b = await bundle('toast-lane', [
    "export { notify, dismissToast, doFirst, lineToasts, ToastHost } from './src/components/toast.tsx';",
    "export { sendStop } from './src/robot/stopOpMode.ts';",
    "export { clearLostNotice } from './src/robot/stopNotice.ts';",
    "export { useRobot } from './src/robot/store.ts';",
    "export { useOpModeOn } from './src/robot/selectors.ts';",
    "export { createElement } from 'react';",
    "export { createRoot } from 'react-dom/client';",
    "export { flushSync } from 'react-dom';",
  ]);
  M = b.mod;
  cleanup = b.cleanup;
});
after(() => {
  cleanup?.();
  dom.window.close();
});

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  dom.window.setTimeout = globalThis.setTimeout;
  dom.window.clearTimeout = globalThis.clearTimeout;
  dom.window.innerHeight = 640;
  lineWidth = 800;
  root = M.createRoot(document.getElementById('root'));
  M.flushSync(() => root.render(M.createElement(M.ToastHost)));
});
afterEach(() => {
  for (const id of ids) say(() => M.dismissToast(id));
  ids = [];
  pass(1000);
  M.flushSync(() => root.unmount());
  mock.timers.reset();
});

const say = (fn) => M.flushSync(fn);
const notify = (...a) => say(() => ids.push(M.notify(...a)));
const pass = (ms) => say(() => mock.timers.tick(ms));
const texts = () => [...document.querySelectorAll('.toast:not(.leaving) .toast-text')].map((e) => e.textContent);
const press = (sel) => say(() => document.querySelector(sel).click());
const action = { label: 'Fix it', onClick() {} };

test('an error or a warning with a button stays, whatever time its caller names; the others go away', () => {
  notify('Error', 'err', { action, timeoutMs: 4000 });
  notify('Warning', 'warn', { action, timeoutMs: 15000 });
  pass(3_600_000);
  assert.deepEqual(texts(), ['Error', 'Warning']);
  press('.toast .toast-close');
  pass(300);
  press('.toast .toast-action button');
  pass(300);
  assert.deepEqual(texts(), []);
  notify('Saved', 'ok', { action });
  notify('Note', 'info');
  pass(16_000);
  assert.deepEqual(texts(), []);
});

test('a short window shows two; a new message always shows, and a warning it hides comes back', () => {
  notify('STOP failed', 'err', { timeoutMs: 0 });
  notify('Old library', 'warn', { action });
  notify('Saved', 'ok');
  assert.deepEqual(texts(), ['STOP failed', 'Saved'], 'the error keeps its place');
  notify('Copied', 'ok');
  assert.deepEqual(texts(), ['STOP failed', 'Copied']);
  pass(6000);
  assert.deepEqual(texts(), ['STOP failed', 'Old library']);
});

test('a tall window shows four, and older Undo messages do not come back', () => {
  dom.window.innerHeight = 1000;
  for (let i = 1; i <= 6; i++) notify(`Deleted ${i}`, 'info', { action: { label: 'Undo', onClick() {} } });
  assert.deepEqual(texts(), ['Deleted 3', 'Deleted 4', 'Deleted 5', 'Deleted 6']);
  press('.toast .toast-close');
  pass(300);
  assert.deepEqual(texts(), ['Deleted 4', 'Deleted 5', 'Deleted 6']);
});

const oneLine = (on) => say(() => root.render(M.createElement(M.ToastHost, { oneLine: on })));
const more = () => document.querySelector('.toast-more');

test('while an OpMode is on, one message shows on one line, and a note that waits comes back while its time lasts', () => {
  oneLine(true);
  notify('Cards added', 'ok', { timeoutMs: 8000 });
  assert.ok(document.querySelector('.toast-lane.open.one-line'));
  assert.equal(more(), null, 'nothing more to show');
  notify('Autonomous started', 'info');
  assert.deepEqual(texts(), ['Autonomous started']);
  assert.equal(more().textContent, 'Show all (2)');
  pass(5300);
  assert.deepEqual(texts(), ['Cards added'], 'it comes back');
  pass(3000);
  assert.deepEqual(texts(), []);
});

test('on one line, an error goes before a newer message', () => {
  oneLine(true);
  notify('INIT was refused', 'err');
  notify('Shooter at speed', 'info');
  assert.deepEqual(texts(), ['INIT was refused']);
});

const spoken = (role) => [...document.querySelectorAll(`.toast-lane > [role=${role}] > *`)].map((e) => e.textContent);
const stop = (text = 'The robot refused.') => notify(`${text} Press STOP on the Driver Station now.`, 'err', { title: 'STOP failed', timeoutMs: 0, stop: true });
const title = () => document.querySelector('.toast .toast-title')?.textContent;

/** Every 100 ms for `ms`: how long each title or text was on the line. */
function watch(ms, each = () => {}) {
  const on = {};
  for (let at = 0; at < ms; at += 100) {
    each(at);
    for (const el of document.querySelectorAll('.toast:not(.leaving)')) {
      const name = (el.querySelector('.toast-title') ?? el.querySelector('.toast-text')).textContent;
      on[name] = (on[name] ?? 0) + 100;
    }
    pass(100);
  }
  return on;
}

test('the table: who is on the one line', () => {
  const m = (id, what, seen) => ({ id, first: id, kind: { stop: 'err', err: 'err', warn: 'warn', note: 'info' }[what], stop: what === 'stop', seen });
  const row = (rule, list, want, { focus = null, two = true } = {}) => assert.deepEqual(M.lineToasts(list, focus, two).map((t) => t.id), want, rule);
  row('nothing', [], []);
  row('1: a failed STOP has its own place, whatever is newer', [m(1, 'stop'), m(2, 'err'), m(3, 'note')], [1, 2]);
  row('1: the newest one, when there are two', [m(1, 'stop', true), m(2, 'stop', true)], [2, 1]);
  row('1: with room for one message, it is the failed STOP', [m(1, 'stop'), m(2, 'err')], [1], { two: false });
  row('1: also when another message has the focus', [m(1, 'stop'), m(2, 'err')], [1], { two: false, focus: 2 });
  row('2: the focus holds its message', [m(1, 'err'), m(2, 'note')], [2], { focus: 2 });
  row('3: an error that had no turn, before a warning', [m(1, 'warn'), m(2, 'err')], [2]);
  row('3: the oldest first', [m(1, 'err'), m(2, 'err')], [1]);
  row('4: a warning that had no turn, the oldest first, before an error that had one', [m(1, 'err', true), m(2, 'warn'), m(3, 'warn')], [2]);
  row('5: all had their turn: error, warning, note, the newest first', [m(1, 'err', true), m(2, 'err', true), m(3, 'warn', true), m(4, 'note')], [2]);
  row('5: a warning before a newer note', [m(1, 'warn', true), m(2, 'note')], [1]);
  row('5: the newest note', [m(1, 'note'), m(2, 'note')], [2]);
  row('one that leaves does not count', [{ ...m(1, 'stop'), leaving: true }, m(2, 'note')], [2]);
});

for (const [n, every] of [[1, 3000], [1, 5000], [3, 2000]])
  test(`a failed STOP stays on the line while ${n} warning(s) repeat every ${every / 1000} s, and another new warning has its turn`, () => {
    oneLine(true);
    stop();
    const on = watch(40_000, (at) => {
      if (at % every === 0) notify(`Hub ${(at / every) % n} is not responding`, 'warn', { timeoutMs: 10_000 });
      if (at === 4000) notify('The auto is not running', 'warn');
    });
    assert.equal(on['STOP failed'], 40_000);
    assert.ok(on['The auto is not running'] >= 4900, JSON.stringify(on));
    for (let k = 0; k < n; k++) assert.ok(on[`Hub ${k} is not responding`] >= 5000, JSON.stringify(on));
  });

test('with room for one message, a failed STOP stays, and the warning has its turn after it, with its age', (t) => {
  lineWidth = 296;
  const real = performance.now;
  t.after(() => (performance.now = real));
  oneLine(true);
  stop();
  notify('The auto is not running', 'warn');
  pass(60_000);
  assert.equal(title(), 'STOP failed');
  assert.equal(document.querySelectorAll('.toast').length, 1);
  assert.deepEqual([more().textContent, more().getAttribute('aria-label')], ['+1', '+1 more, show all messages']);
  performance.now = () => real.call(performance) + 60_000;
  press('.toast .toast-close');
  pass(300);
  assert.deepEqual(texts(), ['The auto is not running']);
  assert.match(document.querySelector('.toast-age').textContent, /^\(1:0\d ago\)$/);
});

test('a message that had its turn does not wait for another one, and a note never waits longer than its time', () => {
  oneLine(true);
  notify('INIT was refused', 'err');
  pass(5600);
  notify('START was refused', 'err', { action });
  notify('The robot reports blue', 'info');
  pass(6000);
  assert.equal(more()?.textContent, 'Show all (2)', 'the note is gone');
  pass(1000);
  assert.equal(more(), null, 'and so is the first error');
});

test('Not connected closes when the link is back', async () => {
  oneLine(true);
  let sent;
  say(() => (sent = M.sendStop()));
  assert.equal(await sent, false);
  assert.match(document.querySelector('.toast').textContent, /Not connected to the robot/);
  M.clearLostNotice();
  await new Promise((r) => setImmediate(r));
  pass(300);
  assert.equal(document.querySelector('.toast'), null);
});
test('on one line, a warning goes before a note, and no number of notes takes a message away', () => {
  oneLine(true);
  notify('The alliance is misspelled', 'warn');
  for (const n of [1, 2, 3]) notify(`Note ${n}`, 'info');
  assert.deepEqual(texts(), ['The alliance is misspelled']);
  assert.equal(more().textContent, 'Show all (4)');
  say(() => more().click());
  assert.deepEqual(texts(), ['The alliance is misspelled', 'Note 1', 'Note 2', 'Note 3'], 'Show all shows all, also in a short window');
});

test('a short window never drops a warning for a note: it comes back with the time that it had left', () => {
  notify('STOP failed', 'err', { timeoutMs: 0 });
  notify('The auto is not running', 'warn');
  notify('Saved', 'ok');
  notify('Copied', 'ok');
  assert.deepEqual(texts(), ['STOP failed', 'Copied']);
  pass(5300);
  assert.deepEqual(texts(), ['STOP failed', 'The auto is not running']);
  pass(5300);
  assert.deepEqual(texts(), ['STOP failed']);
});

test('every message is announced once, an error at once, also when it is not on the line', () => {
  oneLine(true);
  assert.deepEqual([spoken('status').length, spoken('alert').length], [0, 0], 'the regions are there before the first message');
  assert.equal(document.querySelectorAll('.toast-lane [role=status], .toast-lane [role=alert]').length, 2);
  stop();
  notify('The robot has blue.', 'warn', { title: 'Which alliance?', action: { label: 'Use red', onClick() {} } });
  notify('Autonomous started', 'info');
  assert.deepEqual(spoken('alert'), ['Error: STOP failed. The robot refused. Press STOP on the Driver Station now.']);
  assert.deepEqual(spoken('status'), ['Warning: Which alliance? The robot has blue. Button: Use red', 'Note: Autonomous started']);
  const first = document.querySelector('.toast-lane > [role=status] > *');
  pass(5600);
  assert.equal(document.querySelector('.toast-lane > [role=status] > *'), first, 'not again');
  pass(5000);
  assert.deepEqual([spoken('status'), spoken('alert')], [[], []], 'read out, so it is not in the page twice');
  oneLine(false);
  assert.deepEqual([spoken('status'), spoken('alert')], [[], []], 'nor at the end of the OpMode');
  assert.equal(document.querySelector('.toast-stack').closest('[aria-live], [role=status], [role=alert]'), null);
});

test('on one line, what to do comes first', () => {
  oneLine(true);
  notify('The picked auto “Far 5” is not on the robot. Pick an auto, then press INIT again.', 'warn', { title: 'The auto is not running' });
  assert.deepEqual([...document.querySelectorAll('.toast-words > *')].map((e) => e.textContent), ['The auto is not running', 'Pick an auto, then press INIT again.', 'The picked auto “Far 5” is not on the robot.']);
  oneLine(false);
  assert.deepEqual(texts(), ['The picked auto “Far 5” is not on the robot. Pick an auto, then press INIT again.']);
  assert.deepEqual(M.doFirst('Lost the robot while Auto was running. It may still be running. Use the Driver Station to stop it.'), ['Use the Driver Station to stop it.', 'Lost the robot while Auto was running. It may still be running.']);
  assert.deepEqual(M.doFirst('INIT failed: the robot refused'), ['', 'INIT failed: the robot refused']);
  assert.deepEqual(M.doFirst('Stop the OpMode first.'), ['Stop the OpMode first.', '']);
});

test('Show all opens every message until Show less, and the end of the OpMode goes back to the usual lane', () => {
  oneLine(true);
  notify('Cards added', 'ok');
  notify('Autonomous started', 'info');
  assert.equal(more().getAttribute('aria-expanded'), 'false');
  say(() => more().click());
  assert.deepEqual(texts(), ['Cards added', 'Autonomous started']);
  assert.equal(document.querySelector('.toast-lane').classList.contains('one-line'), false);
  assert.equal(more().getAttribute('aria-expanded'), 'true');
  pass(60_000);
  assert.equal(texts().length, 2, 'open messages stay to be read');
  say(() => more().click());
  assert.deepEqual(texts(), ['Autonomous started']);
  oneLine(false);
  pass(1000);
  assert.equal(more(), null);
  assert.deepEqual(texts(), ['Cards added', 'Autonomous started']);
  pass(6000);
  assert.deepEqual(texts(), []);
});

test('on a page with INIT, START, or STOP, messages are always on the one line: they never move those buttons', () => {
  const page = document.body.appendChild(document.createElement('div'));
  page.className = 'page-wrap';
  page.innerHTML = '<button class="btn op-keep">INIT</button>';
  const line = () => document.querySelector('.toast-lane').classList.contains('one-line');
  try {
    notify('Low battery', 'warn', { timeoutMs: 0 });
    assert.equal(line(), true, 'no OpMode is on');
    notify('Saved', 'info');
    oneLine(true);
    oneLine(false);
    pass(1100);
    assert.equal(line(), true, 'nor does the end of an OpMode open the lane');
    assert.equal(document.querySelector('.toast-lane').style.minHeight, '');
    stop();
    assert.equal(title(), 'STOP failed');
  } finally {
    page.remove();
  }
});

test('under 290 px, the line leaves out the name of a message that says what to do', () => {
  oneLine(true);
  stop();
  assert.equal(title(), 'STOP failed');
  press('.toast .toast-close');
  pass(300);
  lineWidth = 240;
  stop();
  notify('Low battery', 'warn');
  assert.equal(title(), undefined);
  assert.equal(document.querySelector('.toast-words > *').textContent, 'Press STOP on the Driver Station now.');
});

test('a warning that comes and goes is read out again only after 30 s', (t) => {
  const real = performance.now;
  t.after(() => (performance.now = real));
  let later = 0;
  performance.now = () => real.call(performance) + later;
  const say1 = () => notify('Hub 2 is not responding again', 'warn');
  say1();
  assert.equal(spoken('status').length, 1);
  pass(10_100);
  assert.equal(spoken('status').length, 0);
  later = 5000;
  say1();
  assert.equal(spoken('status').length, 0, 'the same warning, 5 s later');
  later = 31_000;
  say1();
  assert.equal(spoken('status').length, 1, 'it still goes on');
});
test('an OpMode counts as on through a lost link, until the robot reports it again or the user disconnects', () => {
  const seen = [];
  const Probe = () => (seen.push(M.useOpModeOn()), null);
  const set = (patch) => say(() => M.useRobot.setState(patch));
  const state = (s) => ({ t: 'opmodeState', ts: 1, name: 'Auto', state: s });
  say(() => root.render(M.createElement(Probe)));
  assert.equal(seen.at(-1), false);
  set({ opModeState: state('INIT') });
  assert.equal(seen.at(-1), true);
  set({ opModeState: null, status: 'reconnecting' });
  assert.equal(seen.at(-1), true, 'it may still run');
  set({ opModeState: state('STOPPED'), status: 'connected' });
  assert.equal(seen.at(-1), false);
  set({ opModeState: state('RUNNING') });
  set({ opModeState: null, status: 'disconnected', autoReconnect: false });
  assert.equal(seen.at(-1), false, 'after Disconnect');
  set({ opModeState: state('RUNNING'), source: 'replay' });
  assert.equal(seen.at(-1), false, 'a recording');
  set({ opModeState: null, source: 'live', autoReconnect: true });
});

test('a repeated warning that stays is one message, and its button does the newest thing', () => {
  const done = [];
  for (const n of [1, 2, 3]) notify('Could not send', 'warn', { action: { label: 'Try again', onClick: () => done.push(n) } });
  assert.deepEqual(texts(), ['Could not send']);
  press('.toast .toast-action button');
  pass(300);
  assert.deepEqual([done, texts()], [[3], []]);
});

test('a repeated message shows once, as a new one with its full time', () => {
  dom.window.innerHeight = 1000;
  notify('The target speed is 0', 'warn');
  pass(4000);
  const before = document.querySelector('.toast');
  notify('The target speed is 0', 'warn');
  assert.deepEqual(texts(), ['The target speed is 0']);
  assert.ok(document.querySelector('.toast') !== before, 'it slides in again: this happened again');
  notify('INIT was refused', 'err');
  notify('The target speed is 0', 'info');
  assert.equal(texts().length, 3, 'another text or kind is another message');
  pass(4000);
  assert.equal(texts().length, 3);
  pass(1500);
  assert.deepEqual(texts(), ['INIT was refused']);
});

test('two Undo messages with the same words both stay: each brings back something else', () => {
  dom.window.innerHeight = 1000;
  for (let i = 0; i < 2; i++) notify('Card deleted', 'info', { action: { label: 'Undo', onClick() {} } });
  assert.equal(texts().length, 2);
});

test('the locked layout says so in a note that goes away, once', () => {
  const src = readFileSync(new URL('../src/dashboard/layoutLock.ts', import.meta.url), 'utf8');
  assert.ok(/The layout is locked\. Unlock it to \$\{what\}\.`, 'info', \{\s+timeoutMs: 4500,\s+once: true,/.test(src));
});
