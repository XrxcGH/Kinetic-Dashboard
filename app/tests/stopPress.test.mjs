// STOP counts when another OpMode is initialized or started during the press (P-14), and works while an INIT waits (P-15).
// Never pass a DOM node to assert.equal (tests/solo/dom.mjs).
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
let sock;
let page;
let ts = 1000;
const LIST = ['Auto Blue', 'Auto Red'].map((name) => ({ name, flavor: 'AUTONOMOUS', group: '' })).concat({ name: 'Drive', flavor: 'TELEOP', group: '' });
before(async () => {
  globalThis.devicePixelRatio = 1; // uPlot
  D = await setupDom('stop-press', [
    `export { ConnectionBar } from './src/shell/ConnectionBar.tsx';`,
    `export { OpModeRunner, OpModeQuick } from './src/components/OpModeRunner.tsx';`,
    `export { LivePanel, OpModeButtons } from './src/pages/testday/LivePanel.tsx';`,
    `export { default as DriverPage } from './src/pages/DriverPage.tsx';`,
    `export { RunOverlay } from './src/tuning/RunOverlay.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { useStartPending } from './src/robot/autoStop.ts';`,
    `export { useLayout } from './src/dashboard/layoutStore.ts';`,
    `export { startRobotEvents } from './src/dashboard/robotEvents.ts';`,
  ], { beforeLoad: (win) => (globalThis.MutationObserver = win.MutationObserver) });
  M = D.M;
});
after(() => D?.cleanup());
afterEach(async () => {
  await page?.unmount();
  page = null;
  await M.act(async () => M.useRobot.getState().disconnect());
});
const h = (...a) => M.createElement(...a);
const wait = (ms) => M.act(() => new Promise((r) => setTimeout(r, ms)));
const say = (state, name) => M.act(async () => sock.deliver({ t: 'opmodeState', name: state === 'STOPPED' ? '$Stop$Robot$' : name, state, ts: ++ts }));
const stops = () => sock.of('opmode').filter((m) => m.action === 'stop').length;
const stop = () => [...page.host.querySelectorAll('button')].find((b) => /STOP$/.test(b.textContent.trim()) && !b.disabled);
const send = (el, type, init = {}) => {
  const e = new D.win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: 1, ...init });
  Object.defineProperty(e, 'pointerType', { value: init.pointerType ?? 'mouse' });
  el.dispatchEvent(e);
};
const fire = (...a) => M.act(async () => send(...a));
const down = async (el, init) => {
  await fire(el, 'pointerdown', init);
  await fire(el, 'mousedown', init);
};
const open = async (el) => {
  await M.act(async () => {
    sock = D.connect();
    sock.deliver({ t: 'opmodes', list: LIST });
    sock.deliver({ t: 'opmodeState', name: '$Stop$Robot$', state: 'STOPPED', ts: ++ts });
  });
  page = await D.mount(el);
  await wait(10);
};
const PLACES = { bar: () => h(M.ConnectionBar), panel: () => h(M.LivePanel) };

for (const place of Object.keys(PLACES)) {
  test(`${place}: STOP stays the same button while another OpMode is initialized during the press, and stops once`, async () => {
    await open(PLACES[place]());
    await say('INIT', 'Auto Blue');
    const el = stop();
    await down(el);
    await say('STOPPED');
    await say('INIT', 'Drive');
    assert.equal(stop() === el, true, 'the same element');
    // The browser sends the three in one go.
    await M.act(async () => ['pointerup', 'mouseup', 'click'].forEach((type) => send(el, type)));
    await wait(150);
    assert.equal(stops(), 1);
  });

  test(`${place}: a press that ends beside STOP, so that the browser sends it no click, stops all the same`, async () => {
    await open(PLACES[place]());
    await say('INIT', 'Auto Blue');
    await down(stop());
    await say('RUNNING', 'Auto Blue');
    await fire(page.host, 'pointerup');
    await fire(page.host, 'mouseup');
    await fire(page.host, 'click');
    await wait(20);
    assert.equal(stops(), 1);
  });
}

test('the bar has STOP before the OpMode, whose words change their width', async () => {
  await open(h(M.ConnectionBar));
  await say('INIT', 'Auto Blue');
  const all = [...page.host.querySelectorAll('.connbar-stop, .connbar-op')];
  assert.deepEqual(all.map((e) => e.classList.contains('connbar-stop')), [true, false]);
});

test('the bar has STOP first in every state, off while nothing runs', async () => {
  await open(h(M.ConnectionBar));
  const first = () => page.host.querySelector('.connbar').firstElementChild;
  assert.equal(first().textContent.trim(), '■ STOP');
  assert.equal(first().disabled, true);
  await say('RUNNING', 'Auto Blue');
  assert.equal(first().textContent.trim(), '■ STOP');
  assert.equal(first().disabled, false);
});

test('Live robot has START and STOP in every state, also with the link lost, and never another button in their place', async () => {
  await open(h(M.LivePanel));
  const words = () => [...page.host.querySelectorAll('.td-side-actions button')].map((b) => /START|STOP/.exec(b.textContent)?.[0]);
  assert.deepEqual(words(), ['START', 'STOP']);
  await say('RUNNING', 'Auto Blue');
  assert.deepEqual(words().slice(0, 2), ['START', 'STOP']);
  await M.act(async () => M.useRobot.setState({ status: 'reconnecting', opModeState: null }));
  assert.deepEqual(words(), ['START', 'STOP']);
  assert.match(page.host.textContent, /Not connected/);
});

test('an INIT that the robot does not answer gives its button back after 3 s, and says to press it again', async () => {
  let pending;
  const Probe = () => ((pending = M.useStartPending()), null);
  await open(h('div', null, h(M.OpModeButtons, { op: LIST[0] }), h(M.ToastHost), h(Probe)));
  const init = [...page.host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'INIT');
  await M.act(async () => init.click());
  assert.equal(init.classList.contains('busy'), true);
  assert.equal(pending, true);
  await wait(3100);
  assert.equal(init.classList.contains('busy'), false);
  assert.equal(pending, false, 'messages wait no longer');
  assert.match(page.host.querySelector('.toast').textContent, /Press INIT again\./);
  assert.equal(stop() != null, true, 'it may still have arrived: STOP stays on');
});

test('a press that is no press on STOP sends nothing: a scroll with the finger, another mouse button, or nothing running at its end', async () => {
  await open(h(M.ConnectionBar));
  await say('INIT', 'Auto Blue');
  await down(stop(), { pointerType: 'touch' });
  await fire(stop(), 'pointercancel', { pointerType: 'touch' });
  await fire(page.host, 'pointerup', { pointerType: 'touch' });
  await wait(150);
  await down(stop(), { button: 2 });
  await fire(page.host, 'pointerup', { button: 2 });
  await wait(20);
  await down(stop());
  await say('STOPPED');
  assert.equal(!!stop(), true, 'held');
  await wait(2100); // Esc counts an INIT or START of the last 2 s
  await fire(page.host, 'pointerup');
  await wait(20);
  assert.equal(!!stop(), false);
  assert.equal(stops(), 0);
});

test('touch: the click that comes a moment after the finger left counts once', async () => {
  await open(h(M.ConnectionBar));
  await say('INIT', 'Auto Blue');
  const el = stop();
  await down(el, { pointerType: 'touch' });
  await fire(el, 'pointerup', { pointerType: 'touch' });
  await wait(30);
  await fire(el, 'click');
  await wait(150);
  assert.equal(stops(), 1);
});

test('keyboard: Space held on STOP while another OpMode is initialized stops once, also when the release goes elsewhere', async () => {
  for (const lost of [false, true]) {
    await open(h(M.ConnectionBar));
    await say('INIT', 'Auto Blue');
    const el = stop();
    const press = (type, at) => at.dispatchEvent(new D.win.KeyboardEvent(type, { key: ' ', bubbles: true }));
    await M.act(async () => press('keydown', el));
    await say('STOPPED');
    await say('INIT', 'Drive');
    // The browser sends the two in one go.
    await M.act(async () => {
      press('keyup', lost ? D.win.document.body : el);
      if (!lost) send(el, 'click', { detail: 0 });
    });
    await wait(20);
    assert.equal(stops(), 1, String(lost));
    await page.unmount();
    page = null;
  }
});

const WAITS = {
  'a Test Day step': [() => h(M.OpModeButtons, { op: LIST[0] })],
  'the Live panel': [() => h('div', null, h('div', { id: 'step' }, h(M.OpModeButtons, { op: LIST[0] })), h('div', { id: 'live' }, h(M.LivePanel))), '#live'],
  'Autos & Field': [() => h(M.OpModeRunner, { flavor: 'AUTONOMOUS', countdownSec: 30, storageKey: 'kinetic.test.opmode' })],
  'a named OpMode': [() => h(M.OpModeQuick, { name: 'Auto Blue' })],
};
for (const [place, [el, at]] of Object.entries(WAITS)) {
  test(`${place}: STOP works while the robot has not reported the INIT yet`, async () => {
    D.win.localStorage.setItem('kinetic.test.opmode', JSON.stringify('Auto Blue'));
    await wait(2100); // Esc counts an INIT of the last 2 s, here of the test before
    await open(el());
    const find = (word) => [...page.host.querySelectorAll(`${word === 'STOP' ? (at ?? '') : ''} button`)].find((b) => b.textContent.trim() === word);
    assert.equal(find('STOP').disabled, true, 'nothing runs');
    await M.act(async () => find('INIT').click());
    const sentInit = sock.of('opmode').at(-1);
    await M.act(async () => sock.deliver({ t: 'result', re: sentInit.req, ok: true }));
    await wait(20);
    assert.equal(find('STOP').disabled, false);
    await M.act(async () => find('STOP').click());
    assert.equal(stops(), 1);
  });
}

for (const [place, [el, at]] of Object.entries({ ...WAITS, 'OpMode Control': [() => h(M.DriverPage)] })) {
  test(`${place}: STOP is on in the moment when another INIT replaces the OpMode, and off a while after a plain end`, async () => {
    await open(el());
    const find = () => [...page.host.querySelectorAll(`${at ?? ''} .btn.stop`)].find((b) => /STOP/.test(b.textContent));
    await say('RUNNING', 'Auto Blue');
    await say('STOPPED');
    assert.equal(find().disabled, false);
    await M.act(async () => find().click());
    assert.equal(stops(), 1);
    await M.act(async () => sock.deliver({ t: 'result', re: sock.of('opmode').at(-1).req, ok: true }));
    await say('INIT', 'Drive');
    assert.equal(find().disabled, false, 'another OpMode is in INIT');
    await say('STOPPED');
    if (place === 'OpMode Control') return; // its STOP is always on
    await wait(2100); // also after the INIT of the test before
    assert.equal(find().disabled, true);
  });
}

test('OpMode Control and a run view: letting go beside STOP stops once, and a click once, too', async () => {
  const ended = [];
  const run = () => h(M.RunOverlay, { mode: 'full', state: 'running', title: 'Ramp', legend: 'ends', portal: false, onStop: () => ended.push(1), onDismiss() {} });
  for (const [el, count] of [[() => h(M.DriverPage), stops], [run, () => ended.length]]) {
    await open(el());
    await say('RUNNING', 'Auto Blue');
    const big = () => page.host.querySelector('.ds-btn-stop, .ro-stop');
    await down(big());
    await fire(page.host, 'pointerup');
    await wait(20);
    assert.equal(count(), 1, 'beside it');
    await down(big());
    await M.act(async () => ['pointerup', 'mouseup', 'click'].forEach((type) => send(big(), type)));
    await wait(20);
    assert.equal(count(), 2, 'on it');
    await page.unmount();
    page = null;
  }
});

test('STOP of a card that goes away with its tab at START: a press at its place sends STOP and nothing else', async () => {
  M.startRobotEvents();
  const tabs = [['setup', 'disabled'], ['teleop', 'teleop']].map(([id, mode]) => ({ id, name: id, mode, widgets: [] }));
  let pressed = 0;
  const Tabs = () => (M.useLayout((s) => s.activeTabId) === 'setup' ? h('div', { className: 'page-wrap' }, h('button', { className: 'btn stop op-stop' }, 'STOP')) : h('button', { id: 'other', onClick: () => pressed++ }, 'Other'));
  const place = { left: 100, top: 100, right: 200, bottom: 150, width: 100, height: 50 };
  const click = async (x) => {
    const at = { clientX: x, clientY: 120 };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) await fire(page.host.querySelector('#other'), type, at);
  };
  for (const [wants, x, ms] of [[[1, 0], 150, 0], [[0, 1], 400, 0], [[0, 1], 150, 2100]]) {
    pressed = 0;
    M.useLayout.setState({ loaded: true, autoSwitch: true, autoSwitchPausedKey: null, activeTabId: 'setup', layout: { version: 1, tabs } });
    await open(h(Tabs));
    await say('INIT', 'Drive');
    page.host.querySelector('.op-stop').getBoundingClientRect = () => place;
    await say('RUNNING', 'Drive');
    assert.equal(!!page.host.querySelector('#other'), true, 'the tab changed');
    await wait(ms);
    await click(x);
    assert.deepEqual([stops(), pressed], wants, `${x} px, ${ms} ms`);
    await click(400);
    assert.equal(pressed, wants[1] + 1, 'the next press counts');
    await say('STOPPED');
    await page.unmount();
    page = null;
  }
});

test('STOP of every Test Day step is on while any OpMode is on or an INIT waits', async () => {
  await open(h('div', null, h('div', { id: 'a' }, h(M.OpModeButtons, { op: LIST[0] })), h('div', { id: 'b' }, h(M.OpModeButtons, { op: LIST[1] }))));
  const b = (id, word) => [...page.host.querySelectorAll(`#${id} button`)].find((x) => x.textContent.trim() === word);
  await M.act(async () => b('a', 'INIT').click());
  assert.deepEqual([b('a', 'STOP').disabled, b('b', 'STOP').disabled], [false, false]);
  await say('RUNNING', 'Drive');
  assert.deepEqual([b('a', 'STOP').disabled, b('b', 'STOP').disabled], [false, false]);
});
