// Practice stop (app/src/tuning/PracticeStop.tsx) in a real DOM (jsdom): a dry countdown that
// sends nothing, passes only on a real stop input (a key, a click, STOP, or gamepad X) and says which one, fails when it
// reaches 0, and sets practicedThisSession; the click-mode start gate is practicedThisSession, never safetyChecked; and
// the old checkbox for the UI audit renders only in a dev build under globalThis.__kineticAudit.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';
import { read } from '../fix19/bundle.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('practice', [`export * from './src/tuning/PracticeStop.tsx';`, `export * from './src/tuning/runSettings.ts';`]);
  M = D.M;
});
after(() => D?.cleanup());

const startBtn = (host) => [...host.querySelectorAll('button')].find((b) => /Practice/.test(b.textContent));
const view = () => D.win.document.querySelector('[data-run-overlay]');

test('practiceHow: keys, a click, STOP, and gamepad X pass; another gamepad button or a blur does not', () => {
  assert.equal(M.practiceHow({ via: 'key', key: 'Escape' }), 'Esc');
  assert.equal(M.practiceHow({ via: 'key', key: ' ' }), 'Space');
  assert.equal(M.practiceHow({ via: 'key', key: 'q' }), 'a key');
  assert.equal(M.practiceHow({ via: 'click', onStop: false }), 'a click');
  assert.equal(M.practiceHow({ via: 'click', onStop: true }), 'STOP');
  assert.equal(M.practiceHow({ via: 'gamepad', x: true }), 'gamepad X');
  assert.equal(M.practiceHow({ via: 'gamepad', x: false }), null);
  assert.equal(M.practiceHow({ via: 'blur' }), null);
  assert.equal(M.practicePassText('Esc'), 'Stopped with Esc. You are ready.');
});

test('a dry countdown; a modifier alone does nothing; Esc passes, says so, and sets practicedThisSession', async () => {
  const sock = D.connect();
  M.useRunSession.setState({ practicedThisSession: false });
  const passed = [];
  const ui = await D.mount(M.createElement(M.PracticeStop, { onPass: (how) => passed.push(how) }));
  assert.match(ui.host.textContent, /Practice stopping once: a countdown starts and nothing moves\./);
  await M.act(async () => startBtn(ui.host).click());
  assert.match(view().textContent, /Starting in 5/);
  await M.act(async () => D.key('Shift'));
  assert.match(view().textContent, /Starting in/);
  await M.act(async () => D.key('Escape'));
  assert.deepEqual(passed, ['Esc']);
  assert.equal(M.useRunSession.getState().practicedThisSession, true);
  assert.match(ui.host.textContent, /Stopped with Esc\. You are ready\./);
  assert.equal(sock.sent.filter((m) => /^test/.test(m.t)).length, 0, 'nothing is sent to the robot');
  await ui.unmount();
});

test('a click on the run view STOP passes as STOP', async () => {
  M.useRunSession.setState({ practicedThisSession: false });
  const passed = [];
  const ui = await D.mount(M.createElement(M.PracticeStop, { onPass: (how) => passed.push(how) }));
  await M.act(async () => startBtn(ui.host).click());
  await M.act(async () => D.click(view().querySelector('[data-run-stop]')));
  assert.deepEqual(passed, ['STOP']);
  await ui.unmount();
});

test('while an OpMode runs, the big STOP of the drill stops it too, and the drill says so', async () => {
  const sock = D.connect();
  const stops = () => sock.of('opmode').filter((m) => m.action === 'stop').length;
  const state = (s) => M.act(async () => sock.deliver({ t: 'opmodeState', name: 'Drive', state: s, ts: 1000 }));
  const drill = async (how) => {
    const ui = await D.mount(M.createElement(M.PracticeStop, {}));
    await M.act(async () => startBtn(ui.host).click());
    const text = view().textContent;
    await M.act(async () => how(view().querySelector('[data-run-stop]')));
    const out = [text, ui.host.textContent, stops()];
    await ui.unmount();
    return out;
  };
  await state('RUNNING');
  let [before, after, n] = await drill((stop) => D.click(stop));
  assert.match(before, /STOP and Esc also stop the OpMode that runs\./);
  assert.doesNotMatch(before, /Nothing moves/);
  assert.match(after, /Stopped with STOP\. You are ready\. STOP went to Drive too: INIT it again to go on\./);
  assert.equal(n, 1);
  [, , n] = await drill(() => D.key(' '));
  assert.equal(n, 1, 'Space only ends the drill');
  [, , n] = await drill(() => D.click());
  assert.equal(n, 1, 'and so does a click elsewhere');
  await state('STOPPED');
  [before, after, n] = await drill((stop) => D.click(stop));
  assert.match(before, /Nothing moves\./);
  assert.match(after, /Stopped with STOP\. You are ready\.$/);
  assert.equal(n, 1, 'nothing runs, nothing is sent');
});

test('it fails when the countdown reaches 0', async () => {
  M.useRunSession.setState({ practicedThisSession: false });
  const ui = await D.mount(M.createElement(M.PracticeStop, {}));
  await M.act(async () => startBtn(ui.host).click());
  await M.act(async () => new Promise((r) => setTimeout(r, M.PRACTICE_SECONDS * 1000 + 300)));
  assert.match(ui.host.textContent, /The countdown finished before you stopped it\. Try again\./);
  assert.equal(M.useRunSession.getState().practicedThisSession, false);
  await ui.unmount();
});

test('a freeze during the countdown ends it, says why, and does not count as practiced', async () => {
  M.useRunSession.setState({ practicedThisSession: false });
  const ui = await D.mount(M.createElement(M.PracticeStop, {}));
  await M.act(async () => startBtn(ui.host).click());
  const until = performance.now() + 2700;
  while (performance.now() < until); // nothing runs, as in a freeze
  await M.act(async () => new Promise((r) => setTimeout(r, 50)));
  assert.match(ui.host.textContent, /stopped because the computer paused/);
  assert.equal(M.useRunSession.getState().practicedThisSession, false);
  await ui.unmount();
});

test('the start gate is practicedThisSession, never safetyChecked', () => {
  const src = read('src/tuning/TestControls.tsx');
  // every click-mode powered start (Read, Stand-back, Walk-up)
  assert.match(src, /isPoweredKind\(k\) && !practicedThisSession\(\)/);
  assert.doesNotMatch(src, /safetyChecked/);
});

test('the audit checkbox renders only in a dev build under __kineticAudit', async () => {
  assert.equal(M.showAuditCheckbox({ DEV: true }, { __kineticAudit: true }), true);
  assert.equal(M.showAuditCheckbox({ DEV: false }, { __kineticAudit: true }), false);
  assert.equal(M.showAuditCheckbox({ DEV: true }, {}), false);
  // this bundle is a production build: even with the audit flag the checkbox stays out
  globalThis.__kineticAudit = true;
  const box = M.createElement('input', { type: 'checkbox', 'data-safety-check': '' });
  const ui = await D.mount(M.createElement(M.PracticeStop, { auditCheckbox: box }));
  assert.equal(ui.host.querySelector('[data-safety-check]') === null, true);
  delete globalThis.__kineticAudit;
  await ui.unmount();
  assert.match(read('src/tuning/PracticeStop.tsx'), /\{ DEV: import\.meta\.env\.DEV \}/, 'Vite drops the path from release builds');
});
