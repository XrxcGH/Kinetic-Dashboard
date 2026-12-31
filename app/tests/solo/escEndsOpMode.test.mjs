// Esc always stops the OpMode (robot/autoStop.ts), so a test, a countdown, or Practice stop that ends with Esc says that
// the OpMode ended too and what to press to go on, and a gain change it cuts off is kept (jsdom, tests/solo/dom.mjs).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';

let M;
let D;

before(async () => {
  D = await setupDom('escends', [
    `export * from './src/tuning/TestControls.tsx';`,
    `export * from './src/tuning/PracticeStop.tsx';`,
    `export * from './src/tuning/runSettings.ts';`,
    `export { GainEditor, mechanismGainTarget } from './src/tuning/GainEditor.tsx';`,
  ]);
  M = D.M;
});

after(() => D?.cleanup());

const DRIVE = { kind: 'drive', group: 'kinetic' };
const SPEC = { test: 'RAMP_FORWARD', target: DRIVE, params: {} };
const opMode = (sock, name, state) => M.act(async () => sock.deliver({ t: 'opmodeState', name, state, ts: 1 }));
const viewText = () => document.querySelector('[data-run-overlay]')?.textContent ?? '';

async function readRun(sock, key) {
  const ui = await D.mount(M.createElement(M.TestControls, { spec: SPEC, kind: 'read' }));
  await M.act(async () => ui.host.querySelector('.tc-start').click());
  await M.act(async () => {
    sock.deliver({ t: 'result', re: sock.of('testStart').at(-1).req, ok: true });
    await D.flush();
  });
  await M.act(async () => sock.deliver({ t: 'testProgress', test: SPEC.test, target: DRIVE, state: 'running', elapsedS: 0.5 }));
  await M.act(async () => D.key(key));
  await opMode(sock, 'Kinetic Drive Tuning', key === 'Escape' ? 'STOPPED' : 'INIT');
  await M.act(async () => {
    sock.deliver({ t: 'testResult', test: SPEC.test, target: DRIVE, ok: false, message: 'Stopped.' });
    await D.flush();
  });
  const text = viewText();
  await ui.unmount();
  return text;
}

test('a run stopped with Esc says that the OpMode ended and how to start it again; another key does not', async () => {
  M.markPracticed();
  const sock = D.connect();
  await opMode(sock, 'Kinetic Drive Tuning', 'INIT');
  const esc = await readRun(sock, 'Escape');
  assert.match(esc, /Stopped with Esc\. STOP went to Kinetic Drive Tuning too: press INIT Drive Tuning to go on\./);
  assert.equal(sock.of('testStop').at(-1).reason, 'Stopped with Esc.', 'the kept stop reason is unchanged');
  await opMode(sock, 'Kinetic Drive Tuning', 'INIT');
  const space = await readRun(sock, ' ');
  assert.match(space, /Stopped with a key\./);
  assert.equal(/STOP went to/.test(space), false);
});

test('a countdown canceled with Esc does not claim that nothing was sent', async () => {
  const sock = D.connect();
  for (const [key, want] of [['Escape', /Canceled with Esc\. STOP went to Kinetic Mechanism Tuning too: press INIT Mechanism Tuning to go on\./], [' ', /Canceled\. Nothing was sent to the robot\./]]) {
    await opMode(sock, 'Kinetic Mechanism Tuning', 'INIT');
    const ui = await D.mount(M.createElement(M.TestControls, { spec: SPEC, kind: 'stand' }));
    await M.act(async () => ui.host.querySelector('.tc-start').click());
    assert.match(viewText(), /Starting in 3/);
    await M.act(async () => D.key(key));
    assert.match(viewText(), want);
    assert.equal(/Nothing was sent/.test(viewText()), key !== 'Escape');
    await ui.unmount();
  }
});

test('Practice stop with Esc says what to press while an OpMode ran, and only then', async () => {
  const sock = D.connect();
  const ui = await D.mount(M.createElement(M.PracticeStop, { compact: true }));
  const drill = async (key) => {
    await M.act(async () => ui.host.querySelector('.ps-start').click());
    await M.act(async () => D.key(key));
    return ui.host.querySelector('.ps-result').textContent;
  };
  await opMode(sock, 'Kinetic Device Tester', 'RUNNING');
  assert.equal(await drill('Escape'), 'Stopped with Esc. You are ready. STOP went to Kinetic Device Tester too: press Start Device Tester to go on.');
  await M.act(async () => document.querySelector('.ro-close')?.click());
  assert.equal(await drill(' '), 'Stopped with Space. You are ready.');
  await M.act(async () => document.querySelector('.ro-close')?.click());
  await opMode(sock, 'Kinetic Device Tester', 'STOPPED');
  assert.equal(await drill('Escape'), 'Stopped with Esc. You are ready.');
  await ui.unmount();
});

test('a gain change that the end of the OpMode cuts off is kept', async () => {
  const sock = D.connect();
  await opMode(sock, 'Kinetic Mechanism Tuning', 'INIT');
  const target = M.mechanismGainTarget('Lift', 'kP', { min: 0 });
  const kept = [];
  const source = { kind: 'test', target, gain: 'kP', keep: true };
  const ui = await D.mount(M.createElement(M.GainEditor, { source, initial: 1, onSent: (_k, v) => kept.push(v) }));
  const answer = async (type, r) =>
    M.act(async () => {
      sock.deliver({ t: 'result', re: sock.of(type).at(-1).req, ...r });
      await D.flush();
    });
  const plus = async () => {
    await M.act(async () => ui.host.querySelector('.sp-stepper button:last-of-type').click());
    await answer('testApply', { ok: false, error: 'No tests are available.' });
  };
  // refused while the OpMode still runs: not kept
  await plus();
  await M.act(async () => new Promise((r) => setTimeout(r, 700)));
  assert.equal(kept.length, 0);
  // refused because the OpMode ended (its state arrives just after)
  await plus();
  await M.act(async () => {
    sock.deliver({ t: 'hello', protocol: 1, ts: 1000, features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, tuning: [] } });
    await new Promise((r) => setTimeout(r, 200));
  });
  assert.equal(kept.length, 1);
  await ui.unmount();
});
