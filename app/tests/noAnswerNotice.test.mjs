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