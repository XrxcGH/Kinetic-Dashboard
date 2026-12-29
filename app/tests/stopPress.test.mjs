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
  D = await setupDom('stop-press', [
    `export { ConnectionBar } from './src/shell/ConnectionBar.tsx';`,
    `export { OpModeRunner, OpModeQuick } from './src/components/OpModeRunner.tsx';`,
    `export { LivePanel, OpModeButtons } from './src/pages/testday/LivePanel.tsx';`,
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
const stop = () => [...page.host.querySelectorAll('button')].find((b) => /STOP$/.test(b.textContent.trim()));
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

test('a Test Day step for another OpMode keeps its STOP off while that INIT waits', async () => {
  await open(h('div', null, h('div', { id: 'a' }, h(M.OpModeButtons, { op: LIST[0] })), h('div', { id: 'b' }, h(M.OpModeButtons, { op: LIST[1] }))));
  const b = (id, word) => [...page.host.querySelectorAll(`#${id} button`)].find((x) => x.textContent.trim() === word);
  await M.act(async () => b('a', 'INIT').click());
  assert.deepEqual([b('a', 'STOP').disabled, b('b', 'STOP').disabled], [false, true]);
});
