// One-person Device Tester and Robot check (solo Phase B; lane solo-hw): the Device Tester's
// timed run in a real DOM (jsdom: one click, a 3 s countdown that sends nothing, the 200 ms resend for the chosen 1 to
// 10 s, 0 sent twice at the end, any key including Space stops it, a refusal ends it as a fault, the first run waits for
// Practice stop), the Robot check's solo timing as pure rules (a hands-on test waits at least 30 s; the switch's 10 s
// window starts at its first change; a tick for each reading seen), and the source wiring of the Safety card (no
// dev-only audit checkbox, no second firmware line), the UI audit (the real Practice stop, the timed run), and the docs.
// Generic device names only; no team's names.  Never pass a DOM node to assert.equal (tests/solo/dom.mjs).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupDom, APP } from './dom.mjs';
import { limitMs } from '../helpers/limits.mjs';

const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const readRepo = (rel) => fs.readFileSync(path.join(APP, '..', rel), 'utf8');

let D;
let M;
before(async () => {
  D = await setupDom('hardware-solo', [
    `export { DeviceTester } from './src/pages/hardware/DeviceTester.tsx';`,
    `export { testerRunSeconds, testerDoneText, TESTER_COUNTDOWN_S, TESTER_RUN_S } from './src/pages/hardware/TesterRun.tsx';`,
    `export { soloLeftMs, soloTestEnds, soloSeen, soloResult, SOLO_WAIT_MS, HANDS_ON_TESTS } from './src/pages/hardware/RobotCheckCard.tsx';`,
    `export { useRunSession } from './src/tuning/runSettings.ts';`,
  ]);
  M = D.M;
  // jsdom has no window focus of its own: the start gate asks for a focused, visible window
  D.win.document.hasFocus = () => true;
});
after(() => D?.cleanup());

const TESTER = 'Kinetic Device Tester';
const DEVICES = [{ name: 'lift', type: 'DcMotor', className: 'com.qualcomm.hardware.lynx.LynxDcMotorController' }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const view = () => D.win.document.querySelector('[data-run-overlay]');
const runButton = (host) => [...host.querySelectorAll('button.sp-hold')][0];
const powerSets = (sock) => sock.of('hwSet').filter((m) => m.name === 'lift' && m.prop === 'power');

/** Connects with the tester running and one motor; returns the socket. */
function connectTester() {
  const sock = D.connect();
  sock.deliver({ t: 'opmodes', list: [{ name: TESTER, group: 'Kinetic', flavor: 'TELEOP' }] });
  sock.deliver({ t: 'opmodeState', name: TESTER, state: 'RUNNING', ts: 1000 });
  sock.deliver({ t: 'devices', devices: DEVICES, configName: 'Test robot' });
  return sock;
}

/** Mounts the tester with a 1 s run time and Practice stop passed. */
async function mountTester({ practiced = true } = {}) {
  D.win.localStorage.setItem('kinetic.hw.runSeconds.lift', '1');
  M.useRunSession.setState({ practicedThisSession: practiced });
  const sock = connectTester();
  const ui = await D.mount(M.createElement(M.DeviceTester, { devices: DEVICES }));
  return { sock, ui };
}

// ------------------------------------------------------------------------------------------------ pure rules

test('the run time: whole seconds from 1 to 10, 3 for anything that is not a number', () => {
  assert.equal(M.TESTER_COUNTDOWN_S, 3);
  assert.deepEqual({ ...M.TESTER_RUN_S }, { min: 1, max: 10, initial: 3 });
  assert.equal(M.testerRunSeconds(undefined), 3);
  assert.equal(M.testerRunSeconds('5'), 3);
  assert.equal(M.testerRunSeconds(0), 1);
  assert.equal(M.testerRunSeconds(11), 10);
  assert.equal(M.testerRunSeconds(2.6), 3);
  assert.equal(M.testerDoneText(4), 'Ran for 4 s.');
});

test('Robot check solo timing: hands-on tests wait at least 30 s; the drift test keeps its 10 s', () => {
  assert.equal(M.SOLO_WAIT_MS, 30000);
  for (const id of ['imuSign', 'switch', 'distance', 'color']) {
    assert.equal(M.HANDS_ON_TESTS.has(id), true, id);
    assert.equal(M.soloTestEnds(id, { status: 'waiting' }, 15000, null), false, `${id} still waits at 15 s`);
    assert.equal(M.soloTestEnds(id, { status: 'waiting' }, 30000, null), true, `${id} ends at 30 s`);
  }
  assert.equal(M.HANDS_ON_TESTS.has('imuDrift'), false);
  assert.equal(M.soloTestEnds('imuDrift', { status: 'waiting' }, 9999, null), false);
  assert.equal(M.soloTestEnds('imuDrift', { status: 'waiting' }, 10000, null), true);
  // a test that ends on a pass still ends at once
  assert.equal(M.soloTestEnds('distance', { status: 'pass' }, 500, null), true);
  assert.equal(M.soloTestEnds('switch', { status: 'pass' }, 500, 200), true);
  // a Done test does not end on a pass by itself
  assert.equal(M.soloTestEnds('imuSign', { status: 'pass' }, 5000, 4000), false);
  assert.equal(M.soloLeftMs('distance', 12000, null), 18000);
});

test('the switch window of 10 s starts at the first change, not at the click', () => {
  // the first change at 25 s: it may change back until 35 s
  assert.equal(M.soloTestEnds('switch', { status: 'waiting' }, 34999, 9999), false);
  assert.equal(M.soloTestEnds('switch', { status: 'waiting' }, 35000, 10000), true);
  assert.equal(M.soloLeftMs('switch', 30000, 5000), 5000);
  // a first change at 2 s that never changes back ends 10 s later
  assert.equal(M.soloTestEnds('switch', { status: 'waiting' }, 12000, 10000), true);
});

test('a tick for each reading seen: the switch changes, the IMU in range, the color changed', () => {
  assert.equal(M.soloSeen('switch', { status: 'waiting', values: { changes: 1 } }, {}), 1);
  assert.equal(M.soloSeen('switch', { status: 'waiting', values: {} }, {}), 0);
  assert.equal(M.soloSeen('imuSign', { status: 'pass', values: {} }, {}), 1);
  assert.equal(M.soloSeen('imuSign', { status: 'waiting', values: {} }, {}), 0);
  const col = (r, g, b) => ({ red: [{ t: 1, v: r[0] }, { t: 2, v: r[1] }], green: [{ t: 1, v: g[0] }, { t: 2, v: g[1] }], blue: [{ t: 1, v: b[0] }, { t: 2, v: b[1] }] });
  assert.equal(M.soloSeen('color', { status: 'waiting', values: {} }, col([0.5, 0.1], [0.2, 0.2], [0.1, 0.1])), 1);
  assert.equal(M.soloSeen('color', { status: 'waiting', values: {} }, col([0.5, 0.5], [0.2, 0.2], [0.1, 0.1])), 0);
  assert.equal(M.soloSeen('distance', { status: 'waiting', values: {} }, {}), 0, 'the distance test ends on its one reading');
});

test('a switch that never changed says it waited 30 s; other results are kept as they are', () => {
  const r = { test: 'switch', sensor: 'limitSwitch', status: 'fail', text: 'No change in 10 s (always off): check the wiring and the port', detail: 'off', values: {}, at: 1 };
  assert.equal(M.soloResult(r).text, 'No change in 30 s (always off): check the wiring and the port');
  const other = { ...r, text: 'Changed only one way (off, on): check the wiring and the port' };
  assert.equal(M.soloResult(other).text, other.text);
  const distance = { ...r, test: 'distance', text: 'No change in 10 s' };
  assert.equal(M.soloResult(distance).text, 'No change in 10 s');
});

// ------------------------------------------------------------------------------------------------ the timed run (jsdom)

test('the first run waits for Practice stop: the Run button is off with the reason, and the drill shows', async () => {
  const { ui } = await mountTester({ practiced: false });
  const b = runButton(ui.host);
  assert.ok(b);
  assert.equal(b.disabled, true);
  assert.equal(b.getAttribute('title'), 'Practice stopping once on the laptop first.');
  assert.ok(ui.host.querySelector('[data-practice-stop]'), 'the compact drill shows on the card');
  await M.act(async () => M.useRunSession.setState({ practicedThisSession: true }));
  assert.equal(runButton(ui.host).disabled, false);
  // passing must not unmount the drill (its run view says how it was stopped); the next visit hides it
  assert.equal(ui.host.querySelector('[data-practice-stop]') !== null, true, 'the drill stays for this visit once passed');
  assert.match(runButton(ui.host).textContent, /Run 1 s/);
  assert.equal(runButton(ui.host).getAttribute('aria-label'), 'Run lift at power 0.30 for 1 s');
  await ui.unmount();
  const again = await mountTester({ practiced: true });
  assert.equal(again.ui.host.querySelector('[data-practice-stop]') === null, true, 'the next visit hides the drill');
  await again.ui.unmount();
});

test('one click: nothing is sent while it counts, then the power is resent every 200 ms and 0 twice at the end', async () => {
  const { sock, ui } = await mountTester();
  const before = powerSets(sock).length;
  // when each message was sent, because a slow computer can sleep much longer than asked
  const sentAt = new Map();
  const send = sock.send.bind(sock);
  sock.send = (text) => {
    send(text);
    sentAt.set(sock.sent.at(-1), performance.now());
  };
  const clickedAt = performance.now();
  await M.act(async () => runButton(ui.host).click());
  assert.ok(view(), 'the run view opens at the click');
  assert.match(view().textContent, /Starting in 3/);
  assert.match(view().textContent, /Step back and watch the mechanism\./);
  const giveUp = performance.now() + limitMs(6000);
  while (powerSets(sock).length === before && performance.now() < giveUp) await M.act(async () => sleep(50));
  const start = powerSets(sock).slice(before);
  assert.ok(start.length >= 1, 'the run started');
  const waited = sentAt.get(start[0]) - clickedAt;
  assert.ok(waited >= M.TESTER_COUNTDOWN_S * 1000 - 50, `nothing is sent during the countdown (first command after ${Math.round(waited)} ms)`);
  assert.equal(start[0].value, 0.3);
  assert.equal(typeof start[0].req, 'number', 'the first command is a checked request');
  sock.deliver({ t: 'result', re: start[0].req, ok: true });
  await M.act(async () => sleep(1300));
  const all = powerSets(sock).slice(before);
  const running = all.filter((m) => m.value === 0.3);
  assert.ok(running.length >= 4, `resent while it ran (${running.length})`);
  assert.deepEqual(
    all.slice(-2).map((m) => m.value),
    [0, 0],
    '0 twice at the end',
  );
  assert.match(view().textContent, /Done/);
  assert.match(view().textContent, /Ran for 1 s\./);
  await ui.unmount();
});

test('Space during the run stops it at once and sends 0', async () => {
  D.win.localStorage.setItem('kinetic.hw.runSeconds.lift', '5');
  M.useRunSession.setState({ practicedThisSession: true });
  const sock = connectTester();
  const ui = await D.mount(M.createElement(M.DeviceTester, { devices: DEVICES }));
  const before = powerSets(sock).length;
  await M.act(async () => runButton(ui.host).click());
  await M.act(async () => sleep(3300));
  assert.ok(powerSets(sock).length > before, 'it runs');
  await M.act(async () => D.key(' '));
  assert.match(view().textContent, /Stopped/);
  assert.match(view().textContent, /Stopped with a key\./);
  const n = powerSets(sock).length;
  assert.equal(powerSets(sock).at(-1).value, 0, 'the stop sends 0');
  await M.act(async () => sleep(500));
  assert.ok(powerSets(sock).length - n <= 1, 'no resend after the stop (only the second 0)');
  assert.equal(powerSets(sock).at(-1).value, 0);
  await ui.unmount();
});

test('a key during the countdown cancels it and nothing is sent', async () => {
  const { sock, ui } = await mountTester();
  const before = powerSets(sock).length;
  await M.act(async () => runButton(ui.host).click());
  await M.act(async () => sleep(300));
  await M.act(async () => D.key('Enter'));
  assert.match(view().textContent, /Canceled/);
  await M.act(async () => sleep(3200));
  assert.equal(powerSets(sock).length, before, 'nothing reached the robot');
  await ui.unmount();
});

test('a refusal from the robot ends the run as a fault with its reason, and 0 is sent', async () => {
  const { sock, ui } = await mountTester();
  const before = powerSets(sock).length;
  await M.act(async () => runButton(ui.host).click());
  await M.act(async () => sleep(3300));
  const first = powerSets(sock).slice(before)[0];
  assert.ok(first);
  await M.act(async () => {
    sock.deliver({ t: 'result', re: first.req, ok: false, error: 'no such motor' });
    await sleep(50);
  });
  assert.match(view().textContent, /Fault/);
  assert.match(view().textContent, /lift: no such motor/);
  assert.equal(powerSets(sock).at(-1).value, 0);
  await ui.unmount();
});

// ------------------------------------------------------------------------------------------------ source wiring

test('the Device Tester: hold-to-run only with Require holding the button; the timed run keeps the robot dead-man', () => {
  const src = read('src/pages/hardware/TesterRun.tsx');
  assert.match(src, /if \(requireHold\) return <HoldButton /);
  assert.match(src, /resend\.current = window\.setInterval\(\(\) => sendSet\(name, p, valueRef\.current\), 200\);/);
  assert.match(src, /useCancelInputs\(phase === 'running', \(i\) => end\('stopped', testerStopReason\(i\)\)\);/);
  assert.match(src, /onInputAfterFire: \(i\) => end\('stopped', testerStopReason\(i\)\)/);
  assert.match(src, /seconds: TESTER_COUNTDOWN_S,/);
  assert.match(src, /!startFocusOk\(document\)\) return REFUSE_FOCUS;/);
  // unmount stops a run: the resend ends and 0 goes out twice
  const unmount = src.slice(src.indexOf('// unmount (leaving the page)'), src.indexOf('const view: RunViewState'));
  assert.match(unmount, /clearTimers\(\);\s+const p = propRef\.current;\s+sendSet\(name, p, 0\);\s+window\.setTimeout\(\(\) => sendSet\(name, p, 0\), 120\);/);
  assert.match(read('src/pages/hardware/MotorCard.tsx'), /kinetic\.hw\.runSeconds\.\$\{d\.name\}/);
});

test('the Robot check loop uses the solo rules, ticks for each reading seen, and chimes at the end', () => {
  const src = read('src/pages/hardware/RobotCheckCard.tsx');
  assert.match(src, /if \(soloTestEnds\(r\.id, verdict, now - r\.started, r\.firstChange == null \? null : now - r\.firstChange\)\) finish\(r, true\);/);
  assert.match(src, /if \(fresh\) playCue\('tick', getRunSettings\(\)\);/);
  assert.match(src, /playCue\(result\.status === 'pass' \|\| result\.status === 'info' \? 'done' : 'fault', getRunSettings\(\)\);/);
  assert.match(src, /prepareCues\(getRunSettings\(\)\);/);
  assert.doesNotMatch(src, /prop: '(?:power|position|velocity)'/, 'still drives nothing');
});

test('the Safety card: no dev-only audit checkbox path and no firmware row of its own', () => {
  const src = read('src/pages/drivetuning/SafetyCard.tsx');
  assert.doesNotMatch(src, /auditCheckbox/);
  assert.doesNotMatch(src, /FIRMWARE_TEXT|firmware\?\.worst|'Hub firmware (?:is current|unknown)/);
  assert.match(src, /\{requireHold \? checkbox : <PracticeStop onPass=\{\(\) => onCheck\(true\)\} \/>\}/);
});

test('the UI audit does the real Practice stop and a timed run, and checks each run view', () => {
  const tuning = read('scripts/ui-audit/visits/drive-tuning.mjs');
  const drive = tuning.slice(tuning.indexOf('async function visitDriveTuning('), tuning.indexOf('async function visitDriveBridge('));
  assert.match(drive, /practiceStopIn\(page, combo, p, '\[data-safety-card\]', 'Setup: Practice stop'\)/);
  const tester = read('scripts/ui-audit/visits/device-tester.mjs');
  assert.match(tester, /practiceStopIn\(page, combo, p, TESTER_CARD, 'Device Tester: Practice stop'\)/);
  assert.match(tester, /await page\.mouse\.click\(box\.x, box\.y\);/);
  assert.doesNotMatch(tester, /page\.mouse\.down\(\)/, 'no hold');
  for (const state of ['Device Tester: run view, counting', 'Device Tester: run view, fault']) assert.ok(tester.includes(`'${state}'`), state);
  const src = read('scripts/ui-audit/visits/run-view.mjs');
  assert.match(src, /\nexport async function practiceStopIn\(/);
  assert.match(src, /Emulation\.setFocusEmulationEnabled/);
});

test('the docs describe the one-person flow', () => {
  const hw = readRepo('docs/hardware.md');
  assert.ok(hw.includes('### Running a motor by yourself'));
  assert.ok(hw.includes('**Run 3 s**') && hw.includes('from 1 to 10 s'));
  assert.ok(hw.includes('Each waits at least 30 s for you'));
  assert.ok(hw.includes('**Last run**'));
  assert.ok(!hw.includes('hold the power slider'));
  const tr = readRepo('docs/troubleshooting.md');
  assert.ok(tr.includes('hardware.md#running-a-motor-by-yourself'));
  assert.ok(!tr.includes('Hold the motor again'));
  assert.ok(!tr.includes('the hold buttons read'));
});
