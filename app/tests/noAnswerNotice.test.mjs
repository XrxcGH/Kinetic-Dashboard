// The "did not answer START" message stays true: it goes away when the answer or the OpMode arrives, and it asks for
// INIT where START cannot help (audit 1.9.38 SG-2).  Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
let sock;
before(async () => {
  D = await setupDom('no-answer', [
    `export { pressOpMode, notifyOpModeFailed } from './src/robot/stopOpMode.ts';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { showPausedStart, stopListeners } from './src/robot/stopNotice.ts';`,
  ]);
  M = D.M;
  sock = D.connect();
  await D.mount(M.createElement(M.ToastHost));
});
after(() => {
  mock.timers.reset(); // also after a failure: cleanup needs real timers to end the process
  D?.cleanup();
});

const texts = () => [...D.win.document.querySelectorAll('.toast:not(.leaving) .toast-text')].map((e) => e.textContent);
const state = (s, ts) => M.act(async () => sock.deliver({ t: 'opmodeState', name: 'Tele Plain', state: s, ts }));
const pass = (ms) => M.act(async () => mock.timers.tick(ms));

/** Presses and lets ANSWER_MS pass without an answer; returns the request. */
async function unanswered(action) {
  await M.act(async () => void M.pressOpMode(action, 'Tele Plain').catch((e) => M.notifyOpModeFailed(action, e)));
  const msg = sock.of('opmode').at(-1);
  await pass(3000);
  return msg;
}

test('the message follows the answer, the robot state, and STOP', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  D.win.setTimeout = globalThis.setTimeout;
  D.win.clearTimeout = globalThis.clearTimeout;

  await state('INIT', 1000);
  await unanswered('start');
  assert.deepEqual(texts(), ['The robot did not answer START. Press START again.']);
  await state('RUNNING', 2000);
  await pass(1000);
  assert.deepEqual(texts(), []);

  await state('STOPPED', 3000);
  const init = await unanswered('init');
  assert.deepEqual(texts(), ['The robot did not answer INIT. Press INIT again.']);
  await M.act(async () => sock.deliver({ t: 'result', re: init.req, ok: true }));
  await pass(1000);
  assert.deepEqual(texts(), []);

  // A STOP ends INIT: only INIT helps now.
  await state('INIT', 4000);
  await unanswered('start');
  await M.act(async () => void M.useRobot.getState().opMode('stop'));
  await state('STOPPED', 5000);
  await pass(1000);
  assert.deepEqual(texts().filter((t) => /did not answer START/.test(t)), ['The robot did not answer START. Press INIT again.']);
});
const unansweredTexts = () => texts().filter((t) => /did not answer/.test(t));
const clear = async () => {
  await state('RUNNING', 9000);
  await state('STOPPED', 9001);
  await pass(20_000);
};

test('only the last press is followed, and it names no other OpMode', async () => {
  await clear();
  await state('INIT', 10_000);
  await unanswered('start');
  await unanswered('start');
  assert.deepEqual(unansweredTexts(), ['The robot did not answer START. Press START again.']);
  await M.act(async () => [...D.win.document.querySelectorAll('.toast:not(.leaving)')].find((t) => /did not answer/.test(t.textContent)).querySelector('.toast-close').click());
  await state('STOPPED', 11_000);
  await pass(1000);
  assert.deepEqual(unansweredTexts(), [], 'the closed message does not come back');

  // The Driver Station initialized another OpMode: START would start that one.
  await state('INIT', 12_000);
  await unanswered('start');
  await M.act(async () => sock.deliver({ t: 'opmodeState', name: 'Other Auto', state: 'INIT', ts: 13_000 }));
  await pass(1000);
  assert.deepEqual(unansweredTexts(), []);
});

test('a paused connection, a late refusal, and an answer in time end the follow', async () => {
  await clear();
  await state('INIT', 20_000);
  await unanswered('start');
  await M.act(async () => M.showPausedStart('start'));
  await pass(1000);
  assert.deepEqual(unansweredTexts(), [], 'its own message says what to press');

  const start = await unanswered('start');
  await M.act(async () => sock.deliver({ t: 'result', re: start.req, ok: false, error: 'busy' }));
  await pass(1000);
  assert.deepEqual(unansweredTexts(), []);
  assert.equal(texts().includes('START failed: busy'), true);

  await M.act(async () => void M.pressOpMode('start', 'Tele Plain'));
  await M.act(async () => sock.deliver({ t: 'result', re: sock.of('opmode').at(-1).req, ok: true }));
  await pass(5000);
  assert.equal(M.stopListeners.size, 0, 'nothing follows it any more');
});
