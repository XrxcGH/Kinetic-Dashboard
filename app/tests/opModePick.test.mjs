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
    `export * from './src/pages/testday/LivePanel.tsx';`,
    `export * from './src/robot/initGuard.ts';`,
    `export { useRunSession } from './src/tuning/runSettings.ts';`,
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
/** Use takes no click right after it appears. */
const takeUse = async (name) => {
  await wait(750);
  await click(use(name));
};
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
  M.pickOpMode?.('');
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
    if (place === 'runner' || place === 'driver') assert.match(page.host.textContent, /not picked here|initialized elsewhere/);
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
  assert.match(use('Auto Red').textContent, /Use Auto Red\? You chose Auto Blue/, 'it is named while it is there');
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
    await wait(750);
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

test('also after a stop elsewhere, minutes before, and after my own STOP while the list shows my pick; not for the same OpMode', async () => {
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
    assert.equal(picker().value, 'Auto Blue');
    assert.equal(btn('START').disabled, true);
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
  await takeUse('Auto Red');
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

for (const place of ['runner', 'driver', 'full', 'compact', 'micro']) {
  test(`${place}: a pick here that was not initialized holds START of another OpMode from elsewhere, once`, async () => {
    await open(place);
    if (place === 'driver') await click([...page.host.querySelectorAll('.ds-choose [role="option"], .ds-choose button')].find((b) => /Auto Blue/.test(b.textContent)));
    else await pick('Auto Blue');
    await say('INIT', 'Auto Red');
    await click(btn('START'));
    assert.deepEqual(sent(), []);
    assert.match(page.host.innerHTML, /Auto Red was initialized elsewhere, but you chose Auto Blue\. START stays off until you click Use Auto Red\./);
    assert.doesNotMatch(page.host.innerHTML, /replaced/);
    await takeUse('Auto Red');
    await click(btn('START'));
    assert.deepEqual(sent(), ['start:Auto Red']);
    await say('RUNNING', 'Auto Red');
    await say('STOPPED');
    await wait(1100);
    await say('INIT', 'Drive');
    assert.equal(!!use('Drive'), false, 'a TeleOp is no other choice than an Autonomous');
  });
}

for (const place of ['runner', 'driver', 'full', 'compact', 'micro']) {
  test(`${place}: after a run of my pick, START of another one of its kind waits for Use, and one of the other kind does not`, async () => {
    await open(place);
    await initBlue(place); // OpMode Control has the pick from before: its INIT makes it one of now
    await click(btn('START'));
    await say('RUNNING', 'Auto Blue');
    await M.act(async () => void M.useRobot.getState().opMode('stop').catch(() => {}));
    await say('STOPPED');
    await wait(1100);
    sock.sent.length = 0;
    await say('INIT', 'Drive');
    assert.equal(!!use('Drive'), false);
    await say('RUNNING', 'Drive');
    await say('STOPPED');
    await say('INIT', 'Auto Red');
    assert.equal(btn('START').disabled, true);
    await click(btn('START'));
    assert.deepEqual(sent(), []);
    assert.ok(use('Auto Red'));
  });
}

test('an auto picked here does not hold a TeleOp, also when the list of OpModes comes after its INIT', async () => {
  await open('live');
  await M.act(async () => M.pickOpMode('Auto Blue'));
  await say('INIT', 'Drive');
  assert.equal(btn('START').disabled, false);
  await say('RUNNING', 'Drive');
  await say('STOPPED');
  await M.act(async () => sock.deliver({ t: 'opmodes', list: [] }));
  await say('INIT', 'Drive');
  assert.equal(btn('START').disabled, true, 'an unknown kind can be the same one');
  await M.act(async () => sock.deliver({ t: 'opmodes', list: LIST }));
  assert.equal(btn('START').disabled, false);
});

test("the INIT of a step or a tool counts until it ran, and the list's pick after that", async () => {
  await open('live');
  await M.act(async () => void M.useRobot.getState().opMode('init', 'Auto Red').catch(() => {}));
  await say('INIT', 'Auto Red');
  await say('RUNNING', 'Auto Red');
  await say('STOPPED');
  await wait(1100);
  await say('INIT', 'Auto Blue');
  assert.equal(btn('START').disabled, false, 'no list shows another one');
  await say('RUNNING', 'Auto Blue');
  await say('STOPPED');
  await M.act(async () => M.pickOpMode('Auto Blue'));
  await M.act(async () => void M.useRobot.getState().opMode('init', 'Auto Red').catch(() => {}));
  await say('INIT', 'Auto Red');
  await say('STOPPED');
  await say('INIT', 'Auto Red');
  assert.equal(btn('START').disabled, false, 'initialized here after the pick');
  await say('RUNNING', 'Auto Red');
  await say('STOPPED');
  await say('INIT', 'Auto Red');
  assert.equal(btn('START').disabled, true);
});

for (const place of [...Object.keys(PLACES), 'bar']) {
  test(`${place}: a click on Use right after it appears, or takes another name, does nothing`, async () => {
    if (place === 'bar') page = await D.mount(h('div', null, h('div', { id: 'only' }, h(M.SwapBar)), h(M.LivePanel)));
    else await open(place);
    const names = place === 'runner' ? ['Auto Red'] : ['Auto Red', 'Drive']; // Autos & Field has no TeleOp
    await initBlue(place === 'bar' ? 'live' : place);
    for (const name of names) {
      await say('INIT', name);
      await wait(200);
      await click(use(name));
      assert.ok(use(name), name);
      assert.equal(btn('START').disabled, true, name);
      await wait(600);
    }
    await click(use(names.at(-1)));
    assert.equal(btn('START').disabled, false);
  });
}

test('Autos & Field: Use is in the line above the buttons, and the reason is under them', async () => {
  await open('runner');
  await initBlue('runner');
  await say('INIT', 'Auto Red');
  assert.equal(use('Auto Red').closest('.sp-runner-step').contains(btn('START')), true);
  assert.equal(buttons().filter((b) => b.textContent.trim() === 'Use Auto Red').length, 1);
  assert.match(page.host.querySelector('[role=status].sp-callout, .sp-callout')?.textContent ?? page.host.textContent, /START stays off until you click Use Auto Red\./);
});

test('INIT on the Driver Station and START here needs no confirmation, also with a pick that the page remembers from before', async () => {
  D.win.localStorage.setItem('kinetic.autos.opmode', JSON.stringify('Auto Blue'));
  await open('runner');
  await say('INIT', 'Auto Red');
  assert.equal(btn('START').disabled, false);
  assert.match(btn('START').textContent, /Auto Red/);
});

test('a pick made while an OpMode from elsewhere is in INIT holds START, and picking that OpMode turns it on', async () => {
  await open('runner');
  await say('INIT', 'Auto Red');
  await pick('Auto Blue');
  assert.equal(btn('START').disabled, true);
  await say('INIT', 'Auto Red');
  assert.equal(btn('START').disabled, true, 'reported again');
  await pick('Auto Red');
  assert.equal(btn('START').disabled, false);
  // The next pick does not hold what was initialized here.
  await click(btn('INIT'));
  await say('INIT', 'Auto Red');
  await pick('Auto Blue');
  assert.equal(btn('START').disabled, false);
});

for (const restart of [false, true]) {
  test(`after my INIT was stopped elsewhere${restart ? ' and the robot restarted' : ''}, a later INIT there replaced nothing`, async () => {
    await open('runner');
    await initBlue('runner');
    if (restart) {
      await M.act(async () => {
        sock.readyState = 3;
        sock.onclose?.({});
      });
      await M.act(async () => {
        sock = link();
      });
    } else {
      await say('STOPPED');
      await wait(1100);
    }
    await say('INIT', 'Auto Red');
    assert.equal(btn('START').disabled, true, 'the question stays');
    assert.match(page.host.textContent, /Auto Red was initialized elsewhere, but you chose Auto Blue\./);
    assert.doesNotMatch(page.host.innerHTML, /replaced/);
  });
}

test('START names the OpMode that it starts on the Dashboard card when it is not the picked one, and in the Live robot panel', async () => {
  await open('full');
  await say('INIT', 'Auto Red');
  assert.match(btn('START').textContent, /START Auto Red/);
  await say('STOPPED');
  await initBlue('full');
  assert.doesNotMatch(btn('START').textContent, /Auto/);
  await page.unmount();
  await open('live');
  assert.match(btn('START').textContent, /START Auto Blue/);
});

for (const place of Object.keys(PLACES)) {
  test(`${place}: after Use, the focus is on the group with START, and not on START`, async () => {
    await open(place);
    await initBlue(place);
    await say('INIT', 'Auto Red');
    use('Auto Red').focus();
    await takeUse('Auto Red');
    const at = D.win.document.activeElement;
    assert.equal(at.getAttribute('role'), 'group');
    assert.equal(at.contains(btn('START')), true);
  });
}

const LONG = 'Auto Left Basket Cycle Three';
test('a long OpMode name takes one line on the buttons of OpMode Control, and its full name is in the title, the button, and the line below', async () => {
  await open('driver');
  await say('INIT', LONG);
  const sub = btn('START').querySelector('.ds-btn-sub');
  assert.match(sub.className, /truncate/);
  assert.equal(sub.title, LONG);
  assert.match(btn('START').textContent, new RegExp(LONG));
  assert.match(btn('INIT').querySelector('.ds-btn-sub').className, /truncate/);
  const css = fs.readFileSync(new URL('../src/pages/driver/styles/buttons.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /the button grows/);
  assert.match(page.host.querySelector('.ds-why').textContent, new RegExp(LONG));
});

test('the buttons of the Dashboard card keep one height, idle and in INIT, for a short and a long name, also with Use', async () => {
  for (const width of [220, 412]) {
    const el = (editing) => h(M.opModeControl.component, { config: {}, setConfig() {}, width, height: 130, editing, id: 'c' });
    for (const editing of [true, false]) {
      page = await D.mount(el(editing));
      await wait(20);
      const height = () => page.host.querySelector('.bw-opmode-steps').style.height;
      await pick('Auto Blue');
      const seen = [height()];
      for (const name of ['Auto Blue', LONG]) {
        await say('INIT', name);
        seen.push(height());
        await say('STOPPED');
      }
      assert.deepEqual([...new Set(seen)].length, 1, `${width} ${editing}: ${seen}`);
      await page.unmount();
      M.pickOpMode('');
    }
  }
  page = null;
});

test('Test Day in a narrow window: the bar at the lower edge has the reason and Use, stays under a second click, then gives the focus on', async () => {
  page = await D.mount(h('div', null, h(M.LivePanel), h('div', { id: 'bar' }, h(M.SwapBar))));
  await wait(20);
  await initBlue('live');
  await say('INIT', 'Auto Red');
  const bar = () => page.host.querySelector('#bar .td-swap-bar');
  assert.match(bar().textContent, /^START is off: Auto Red replaced Auto Blue\./, 'what matters comes first');
  // The bar has two lines at most, so that it never covers START and STOP; the rest of a long name is in the title.
  assert.match(bar().querySelector('span').title, /START stays off until you click Use Auto Red\./);
  assert.equal(bar().querySelector('button').title, 'Use Auto Red');
  await wait(750);
  bar().querySelector('button').focus();
  await click(bar().querySelector('button'));
  assert.equal(btn('START').disabled, false);
  assert.match(bar().textContent, /START now starts Auto Red\./);
  assert.equal(!!bar().querySelector('button'), false);
  await wait(800);
  assert.equal(!!bar(), false);
  assert.equal(D.win.document.activeElement.className, 'td-side-actions');
});

test('Test Day in a narrow window: Enter on Use gives the focus to the group with START at once', async () => {
  page = await D.mount(h('div', null, h(M.LivePanel), h('div', { id: 'bar' }, h(M.SwapBar))));
  await wait(20);
  await initBlue('live');
  await say('INIT', 'Auto Red');
  await wait(750);
  const b = page.host.querySelector('#bar button');
  b.focus();
  await M.act(async () => b.dispatchEvent(new D.win.MouseEvent('click', { bubbles: true, detail: 0 })));
  assert.equal(D.win.document.activeElement.className, 'td-side-actions');
  assert.match(page.host.querySelector('#bar .td-swap-bar').textContent, /START now starts Auto Red\./);
  const css = fs.readFileSync(new URL('../src/pages/testday/styles/responsive.css', import.meta.url), 'utf8');
  assert.match(css, /main\.page:has\(\.td-swap-bar\) \{\s*scroll-padding-bottom:/, 'the bar covers nothing that has the focus');
  assert.doesNotMatch(css, /\.td-side-swap/, 'the panel has the full reason in a narrow window, too');
});

test('Test Day: a double click on INIT in a step presses INIT once and START never, whenever the robot answers', async () => {
  for (const answer of ['before', 'between', 'after']) {
    page = await D.mount(h('div', { id: 'step' }, h(M.OpModeButtons, { op: LIST[0] })));
    await wait(20);
    sock.sent.length = 0;
    // The second press lands on whatever stands in INIT's place, the first button of the step.
    const press = () => click(page.host.querySelector('button'));
    await press();
    if (answer === 'before') await say('INIT', 'Auto Blue');
    await wait(150);
    if (answer === 'between') await say('INIT', 'Auto Blue');
    await press();
    if (answer === 'after') await say('INIT', 'Auto Blue');
    await wait(20);
    assert.equal(sent().some((m) => m.startsWith('start')), false, answer);
    assert.equal(page.host.querySelector('button').textContent.trim(), 'INIT');
    await say('STOPPED');
    await page.unmount();
  }
  page = null;
});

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

test('what comes and goes with an OpMode is under INIT, START, and STOP on Autos & Field, and after STOP in the Live robot panel', async () => {
  await open('runner');
  const above = () => page.host.querySelector('.sp-runner-now .label').textContent;
  const idle = above();
  await say('INIT', 'Auto Red');
  assert.equal(above(), idle);
  const note = [...page.host.querySelectorAll('.hint')].find((e) => /Auto Red was not picked here\. START runs it\./.test(e.textContent));
  assert.equal(!!(note && btn('STOP').compareDocumentPosition(note) & 4), true);
  await say('STOPPED');
  await page.unmount();
  await open('live');
  await M.act(async () => M.useRunSession.setState({ practicedThisSession: true }));
  const places = () => [...page.host.querySelectorAll('.td-side-actions button')].map((b) => b.textContent.trim()).indexOf('STOP');
  const seen = [places()];
  for (const [st, name] of [['INIT', 'Auto Red'], ['RUNNING', 'Auto Red'], ['INIT', 'Drive']]) {
    await say(st, name);
    seen.push(places());
    if (st === 'INIT' && name === 'Auto Red') assert.equal(page.host.querySelector('.td-side-actions [data-testday-start-in]').disabled, false, 'Start in 5 s is on after the drill');
  }
  assert.deepEqual(seen, [1, 1, 1, 1]);
  M.useRunSession.setState({ practicedThisSession: false });
});

test('nothing above INIT, START, and STOP changes its height with the battery, the OpMode, or the link', async () => {
  const css = (f) => fs.readFileSync(new URL(`../src/pages/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const head = /\n\.td-side-head\.live \{([^}]*)\}/.exec(css('testday/styles/live-robot.css'))?.[1] ?? '';
  assert.match(head, /[^-]height: /, 'the head of the Live robot panel has one height');
  for (const f of ['AutosPage.tsx', 'TestDayPage.tsx']) assert.match(css(f), /<LastValues since=\{oldAt\} className="sp-note lv-gap" \/>/, `${f}: "Last values" takes no row`);
  assert.match(css('../components/styles/states.css'), /\.lv-gap \{\n\s+position: absolute;/);
  await open('live');
  assert.ok(page.host.querySelector('.td-side-head.live'), 'while the panel has the buttons');
  await page.unmount();
  await open('driver');
  await say('RUNNING', 'Auto Blue');
  await M.act(async () => sock.onclose());
  const name = page.host.querySelector('.ds-active-name');
  assert.match(name.textContent, /^Unknown, last seen: Auto Blue \(running\)$/);
  assert.ok(name.classList.contains('truncate'), 'one line');
  assert.match(page.host.querySelector('.ds-why').textContent, /last seen: Auto Blue \(running\)/, 'the whole text is under the buttons');
});
test('the browser never scrolls a page with STOP by itself: a text that grows under the buttons moved them', async () => {
  const css = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const off = (f, sel) => new RegExp(`\\n(?:[^{}]*,\\n)?\\s*${sel} \\{[^}]*overflow-anchor: none;`).test(css(f));
  const rule = /\n(\.page:has\([^{]*\)) \{\n\s+overflow-anchor: none;/.exec(css('styles/theme/page.css'))?.[1];
  assert.ok(rule, 'the page itself');
  for (const place of ['runner', 'driver', 'live', 'full']) {
    await open(place);
    page.host.classList.add('page');
    assert.ok(page.host.matches(rule), place);
    await page.unmount();
  }
  await open('driver'); // afterEach takes one away
  assert.ok(off('pages/testday/styles/page.css', '\\.testday-main'));
  assert.ok(off('pages/testday/styles/responsive.css', '\\.td-side-body'));
  assert.ok(off('components/styles/pages.css', '\\.sp-autos-side'));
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
    const stop = at === '#step' ? before.length - 1 : 1; // in the panel, "Start in 5 s" comes and goes after STOP
    assert.deepEqual([before[0].split(' ')[0], before[stop]], ['START', 'STOP'], at);
    await say('RUNNING', 'Auto Blue');
    assert.deepEqual(words(), before, at);
    assert.equal(row().every((b, i) => b.disabled === (i !== stop)), true, at);
    assert.equal(row()[0].title, 'Auto Blue is running');
    sock.sent.length = 0;
    await click(row()[0]);
    assert.deepEqual(sent(), [], at);
    await say('STOPPED');
    await initBlue('live');
  }
});

test('Test Day: a step shows the same buttons in every state, and a second click on INIT does nothing, however late the answer is', async () => {
  page = await D.mount(h('div', { id: 'step' }, h(M.OpModeButtons, { op: LIST[0] })));
  await wait(2100); // STOP stays on for 2 s after the INIT of the test before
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
  await wait(2100);
  assert.deepEqual([words(), on()], [idle, ['INIT']]);
});
