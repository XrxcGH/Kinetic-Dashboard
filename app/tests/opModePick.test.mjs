// The OpMode a person picked stays theirs when another laptop or the Driver Station initializes another one, and START never
// runs one that the person did not expect (src/robot/initGuard.ts): Autos & Field, OpMode Control, the Dashboard card in
// every size, and Test Day.  The real store and pages in a DOM, with a fake robot socket.
// Run: npm test
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HELLO, setupDom } from './solo/dom.mjs';

let D;
let M;
let sock;
let page;
let ts = 1000;
const LIST = ['Auto Blue', 'Auto Red'].map((name) => ({ name, flavor: 'AUTONOMOUS', group: '' })).concat({ name: 'Drive', flavor: 'TELEOP', group: '' });
before(async () => {
  D = await setupDom('opmodepick', [
    `export { opModeControl } from './src/widgets/basic/robot.tsx';`,
    `export { OpModeRunner } from './src/components/OpModeRunner.tsx';`,
    `export { default as DriverPage } from './src/pages/DriverPage.tsx';`,
    `export { LivePanel, OpModeButtons } from './src/pages/testday/LivePanel.tsx';`,
  ], { beforeLoad: (win) => (globalThis.MutationObserver = win.MutationObserver) });
  M = D.M;
});
after(() => D?.cleanup());

/** Connects; the robot answers every OpMode request, as it does once its state has changed. */
const link = () => {
  const s = D.connect();
  const send = s.send.bind(s);
  s.send = (text) => {
    send(text);
    const m = s.sent.at(-1);
    if (m.t === 'opmode') queueMicrotask(() => s.deliver({ t: 'result', re: m.req, ok: true }));
  };
  s.deliver({ ...HELLO, robot: { name: 'Test Robot', sim: false } });
  s.deliver({ t: 'opmodes', list: LIST });
  return s;
};
const wait = (ms) => M.act(() => new Promise((r) => setTimeout(r, ms)));
const say = (st, name) => M.act(async () => sock.deliver({ t: 'opmodeState', name: st === 'STOPPED' ? '$Stop$Robot$' : name, state: st, ts: ++ts }));
const sent = () => sock.of('opmode').map((m) => `${m.action}:${m.name ?? ''}`);
const h = (...a) => M.createElement(...a);
const card = (width, height, id = 'c') => h(M.opModeControl.component, { config: {}, setConfig() {}, width, height, editing: false, id });
const PLACES = {
  runner: () => h(M.OpModeRunner, { flavor: 'AUTONOMOUS', countdownSec: 30, storageKey: 'kinetic.autos.opmode' }),
  driver: () => h(M.DriverPage),
  full: () => card(400, 200),
  compact: () => card(260, 80),
  micro: () => card(260, 40),
  live: () => h(M.LivePanel),
};
const buttons = () => [...page.host.querySelectorAll('button')];
const btn = (word) => buttons().find((b) => new RegExp(`^\\W*\\d?\\W*${word}(?! in)`).test(b.textContent.trim()) && !b.closest('.ds-choose'));
const use = (name) => buttons().find((b) => b.textContent.trim().startsWith(`Use ${name}`));
const click = (el) => M.act(async () => el.click());
const picker = () => page.host.querySelector('select');
const pick = (name) =>
  M.act(async () => {
    const s = picker();
    Object.getOwnPropertyDescriptor(D.win.HTMLSelectElement.prototype, 'value').set.call(s, name);
    s.dispatchEvent(new D.win.Event('change', { bubbles: true }));
  });
const open = async (place) => {
  page = await D.mount(PLACES[place]());
  await wait(20);
};

beforeEach(async () => {
  D.win.localStorage.setItem('kinetic.driver.selected', 'Auto Blue');
  await M.act(async () => {
    sock = link();
  });
  await say('STOPPED');
});
afterEach(async () => {
  await say('RUNNING', 'Drive'); // nothing of one test is expected in the next
  await say('STOPPED');
  await page?.unmount();
  page = null;
  D.win.localStorage.clear();
});

/** I pick Auto Blue on this page and initialize it (Test Day has no list: its INIT is a step's). */
async function initBlue(place) {
  if (place === 'live') await M.act(async () => void M.useRobot.getState().opMode('init', 'Auto Blue').catch(() => {}));
  else {
    if (place !== 'driver') await pick('Auto Blue');
    await click(btn('INIT'));
  }
  assert.deepEqual(sent(), ['init:Auto Blue'], place);
  await say('INIT', 'Auto Blue');
  sock.sent.length = 0;
}

for (const place of ['runner', 'driver', 'full', 'compact', 'micro']) {
  test(`${place}: an OpMode that somebody else initialized and stopped does not take the place of my pick`, async () => {
    await open(place);
    if (place !== 'driver') await pick('Auto Blue');
    await say('INIT', 'Auto Red');
    assert.match(page.host.textContent, /Auto Red/, 'it is named while it is there');
    if (place === 'runner' || place === 'driver') assert.match(page.host.textContent, /not picked here/);
    await say('STOPPED');
    if (place !== 'driver') assert.equal(picker().value, 'Auto Blue');
    await click(btn('INIT'));
    assert.deepEqual(sent(), ['init:Auto Blue']);
    const key = place === 'runner' ? 'kinetic.autos.opmode' : place === 'driver' ? 'kinetic.driver.selected' : 'kinetic.opmode.selected.c';
    assert.match(D.win.localStorage.getItem(key), /Auto Blue/);
  });
}

test('a Dashboard card keeps its own pick while another tab shows, also when an OpMode is initialized elsewhere meanwhile', async () => {
  await open('full');
  await pick('Auto Blue');
  await page.unmount();
  await say('INIT', 'Auto Red');
  await open('full');
  assert.equal(picker().selectedOptions[0].textContent, 'Auto Red', 'it is named while it is there');
  await say('STOPPED');
  assert.equal(picker().value, 'Auto Blue');
  await page.unmount();
  page = await D.mount(card(400, 200, 'other'));
  await wait(20);
  assert.equal(picker().value, '', 'another card has its own');
  await page.unmount();
  await open('micro');
  await click(btn('INIT'));
  assert.deepEqual(sent(), ['init:Auto Blue']);
});

for (const place of Object.keys(PLACES)) {
  test(`${place}: when another INIT replaces mine, START 150 ms later starts nothing, STOP works, and a confirmation turns START on`, async () => {
    await open(place);
    await initBlue(place);
    assert.equal(btn('START').disabled, false);
    await say('STOPPED');
    await say('INIT', 'Auto Red');
    await wait(150);
    await click(btn('START'));
    assert.deepEqual(sent(), []);
    assert.equal(btn('START').disabled, true);
    assert.match(page.host.innerHTML, /Auto Red[^<]* replaced Auto Blue/, 'it says what changed');
    const ok = use('Auto Red');
    assert.ok(ok);
    assert.equal(btn('START').contains(ok) || btn('STOP').contains(ok), false);
    const stop = btn('STOP') ?? buttons().find((b) => b.getAttribute('aria-label') === 'STOP');
    assert.equal(stop.disabled, false);
    await click(ok);
    assert.equal(!!use('Auto Red'), false);
    assert.equal(btn('START').disabled, false);
    await click(btn('START'));
    assert.deepEqual(sent(), ['start:Auto Red']);
    await say('RUNNING', 'Auto Red');
    await click(btn('STOP') ?? buttons().find((b) => b.getAttribute('aria-label') === 'STOP'));
    assert.equal(sent().at(-1), 'stop:');
  });

  test(`${place}: an OpMode initialized elsewhere can be started, and START names it`, async () => {
    await open(place);
    await say('INIT', 'Auto Red');
    assert.equal(!!use('Auto Red'), false, 'nothing to confirm: it replaced nothing');
    assert.equal(btn('START').disabled, false);
    if (place === 'runner' || place === 'driver') assert.match(btn('START').textContent, /Auto Red/);
    else if (picker()) assert.equal(picker().selectedOptions[0].textContent, 'Auto Red');
    else assert.match(page.host.textContent, /Auto Red/);
    await click(btn('START'));
    assert.deepEqual(sent(), ['start:Auto Red']);
  });
}

test('also after a stop of mine elsewhere, minutes before; not after my own STOP, and not for the same OpMode', async () => {
  await open('runner');
  await initBlue('runner');
  await say('STOPPED');
  await say('INIT', 'Auto Blue');
  assert.equal(btn('START').disabled, false);
  const now = performance.now.bind(performance);
  try {
    await say('STOPPED');
    performance.now = () => now() + 600000;
    await say('INIT', 'Auto Red');
    assert.equal(btn('START').disabled, true);
    await click(btn('STOP'));
    await say('STOPPED');
    await say('INIT', 'Auto Red');
    assert.equal(btn('START').disabled, false);
  } finally {
    performance.now = now;
  }
});

test("Test Day: a step's own START waits for the confirmation in the Live panel, too", async () => {
  page = await D.mount(h('div', null, h('div', { id: 'step' }, h(M.OpModeButtons, { op: LIST[1] })), h(M.LivePanel)));
  await wait(20);
  const step = (word) => [...page.host.querySelectorAll('#step button')].find((b) => b.textContent.trim().startsWith(word));
  await initBlue('live');
  await say('STOPPED');
  await say('INIT', 'Auto Red');
  for (const b of [step('START'), step('Start in')]) assert.equal(b.disabled, true);
  await click(step('START'));
  assert.deepEqual(sent(), []);
  assert.match(step('START').title, /Confirm Auto Red/);
  assert.equal(step('STOP').disabled, false);
  await click(use('Auto Red'));
  await click(step('START'));
  assert.deepEqual(sent(), ['start:Auto Red']);
});

test('my own INIT of another OpMode needs no confirmation', async () => {
  await open('runner');
  await initBlue('runner');
  await pick('Auto Red');
  await click(btn('INIT'));
  await say('STOPPED');
  await say('INIT', 'Auto Red');
  assert.equal(btn('START').disabled, false);
});

test('one INIT from elsewhere that replaces another one needs a confirmation; one a while after its stop does not', async () => {
  await open('runner');
  await say('INIT', 'Auto Blue');
  await say('STOPPED');
  await say('INIT', 'Auto Red');
  assert.equal(btn('START').disabled, true);
  await say('RUNNING', 'Auto Red');
  await say('STOPPED');
  await say('INIT', 'Auto Blue');
  await say('STOPPED');
  await wait(1100);
  await say('INIT', 'Auto Red');
  assert.equal(btn('START').disabled, false);
});

test('a replacement while the connection was lost needs a confirmation, too', async () => {
  await open('runner');
  await initBlue('runner');
  await M.act(async () => {
    sock.readyState = 3;
    sock.onclose?.({});
  });
  await M.act(async () => {
    sock = link();
  });
  await say('INIT', 'Auto Red');
  assert.equal(btn('START').disabled, true);
  assert.ok(use('Auto Red'));
});

test('"Start in 5 s" is off until the confirmation', async () => {
  D.win.localStorage.setItem('kinetic.autos.opmode.more', 'true');
  await open('runner');
  await initBlue('runner');
  await say('INIT', 'Auto Red');
  assert.equal(buttons().find((b) => /Start in 5 s/.test(b.textContent)).disabled, true);
});

for (const place of ['runner', 'full']) {
  test(`${place}: a pick that is not on the robot is kept and says so`, async () => {
    await open(place);
    await pick('Auto Blue');
    await M.act(async () => sock.deliver({ t: 'opmodes', list: LIST.slice(1) }));
    assert.equal(picker().value, 'Auto Blue');
    assert.equal(picker().selectedOptions[0].textContent, 'Auto Blue (not on the robot)');
    assert.equal(btn('INIT').disabled, true);
    assert.equal(btn('INIT').title, 'Auto Blue is not on the robot');
    await M.act(async () => sock.deliver({ t: 'opmodes', list: LIST }));
    assert.equal(btn('INIT').disabled, false);
  });
}

// ------------------------------------------------------------------------------------------------ the buttons stay in place

test('START, STOP, and INIT stay in place on the Dashboard card and OpMode Control from INIT on', async () => {
  await open('full');
  const height = () => page.host.querySelector('.bw-opmode-steps').style.height;
  await initBlue('full');
  const h0 = height();
  await say('INIT', 'Auto Red');
  assert.equal(height(), h0, 'the warning takes a line that was free');
  await say('RUNNING', 'Auto Red');
  assert.equal(height(), h0);
  await say('STOPPED');
  await page.unmount();

  await open('driver');
  const rows = () => [...page.host.querySelector('.ds-status').children].map((e) => e.className);
  const r0 = rows();
  assert.ok(r0.includes('ds-auto-bar'), 'the bar of the AUTO time has its place before INIT');
  await say('INIT', 'Auto Blue');
  assert.deepEqual(rows(), r0);
  await say('RUNNING', 'Auto Blue');
  assert.deepEqual(rows(), r0);
  await say('STOPPED');
  assert.deepEqual(rows(), r0);
});

test('Autos & Field: no card stands over the one with START and STOP in its column', () => {
  const read = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const side = read('pages/AutosPage.tsx').split('<div className="sp-autos-side">')[1];
  assert.match(side, /^\s*<PanelCard icon="play" title="Autonomous">/);
  for (const [, areas] of read('components/styles/pages.css').matchAll(/\.sp-autos[^{]*\{[^}]*grid-template-areas:([^;]*);/g)) {
    const grid = [...areas.matchAll(/'([^']*)'/g)].map((m) => m[1].split(' '));
    const col = grid[0].indexOf('side');
    assert.ok(col >= 0 || grid.every((r) => r.length === 1 && ['field', 'side'].includes(r[0])), areas);
  }
});

test('Test Day: every button stays in its place, so a second click on INIT is never a START, nor one on START a STOP', async () => {
  page = await D.mount(h('div', null, h('div', { id: 'step' }, h(M.OpModeButtons, { op: LIST[0] })), h(M.LivePanel)));
  await wait(20);
  await initBlue('live');
  for (const at of ['#step', '.td-side-actions']) {
    const row = () => [...page.host.querySelectorAll(`${at} button`)].filter((b) => b.textContent.trim() !== 'INIT');
    const words = () => row().map((b) => b.textContent.trim());
    await say('INIT', 'Auto Blue');
    const before = words();
    assert.deepEqual([before[0], before.at(-1)], ['START', 'STOP'], at);
    await say('RUNNING', 'Auto Blue');
    assert.deepEqual(words(), before, at);
    assert.equal(row().slice(0, -1).every((b) => b.disabled), true, at);
    assert.equal(row()[0].title, 'Auto Blue is running');
    assert.equal(row().at(-1).disabled, false);
    sock.sent.length = 0;
    await click(row()[0]);
    assert.deepEqual(sent(), [], at);
    await say('STOPPED');
    await initBlue('live');
  }
});

test('Test Day: a step shows the same buttons in every state, and a second click on INIT does nothing, however late the answer is', async () => {
  page = await D.mount(h('div', { id: 'step' }, h(M.OpModeButtons, { op: LIST[0] })));
  await wait(20);
  const row = () => [...page.host.querySelectorAll('button')];
  const words = () => row().map((b) => b.textContent.trim());
  const on = () => row().filter((b) => !b.disabled).map((b) => b.textContent.trim());
  const idle = words();
  const init = row()[0];
  assert.deepEqual([idle[0], idle[1], idle.at(-1)], ['INIT', 'START', 'STOP']);
  assert.deepEqual(on(), ['INIT']);
  await click(init);
  assert.deepEqual(words(), idle);
  await say('INIT', 'Auto Blue');
  assert.deepEqual(words(), idle);
  assert.equal(row()[0], init, 'the same button in the same place');
  await wait(300);
  await click(init);
  assert.deepEqual(sent(), ['init:Auto Blue']);
  assert.ok(on().includes('START') && on().includes('STOP') && !on().includes('INIT'));
  await say('RUNNING', 'Auto Blue');
  assert.deepEqual([words(), on()], [idle, ['STOP']]);
  await say('STOPPED');
  assert.deepEqual([words(), on()], [idle, ['INIT']]);
});
