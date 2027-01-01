// What the audit of 1.9.33 found on the Test Day page: a mark never lands on another step, no result is lost with a full
// storage or a missing file, and a result is put on a step only on purpose.  Desktop app (made-up bridge).  Run: npm test
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from '../solo/dom.mjs';

const FILE = 'C:/robot/docs/TEST_DAY.md';
const KEY = 'kinetic.testday.session.' + FILE;
const files = new Map();
const settings = {};
const told = [];
let D;
let M;
let p;
before(async () => {
  D = await setupDom('testdaymarks', [
    `export { default as TestDayPage } from './src/pages/TestDayPage.tsx';`,
    `export { DialogHost, askConfirm } from './src/components/Modal.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { setAppSetting } from './src/lib/appSettings.ts';`,
    `export { OpModeButtons } from './src/pages/testday/LivePanel.tsx';`,
    `export * as S from './src/pages/testday/session.ts';`,
    `export { confirmUnsavedBeforeQuit, keepUnsavedGuard } from './src/pages/editor/unsavedGuard.ts';`,
    `export { parseChecklist } from './src/pages/testday/parse.ts';`,
  ], {
    beforeLoad: (win) => {
      globalThis.devicePixelRatio = 1; // uPlot
      globalThis.sessionStorage = win.sessionStorage;
      globalThis.MutationObserver = win.MutationObserver;
      win.Element.prototype.scrollIntoView = () => {};
      win.kineticNative = {
        on: () => () => {},
        invoke: async (channel, ...a) => {
          if (channel === 'window.setUnsavedResults') return void told.push(a[0]);
          if (channel === 'fs.exists') return files.has(a[0].replace(/\\/g, '/'));
          if (channel === 'fs.readText') {
            const t = files.get(a[0].replace(/\\/g, '/'));
            if (t === undefined) throw new Error(`Error invoking remote method 'fs.readText': Error: ENOENT: no such file or directory, open '${a[0]}'`);
            return t;
          }
          if (channel === 'fs.writeText') return void files.set(a[0].replace(/\\/g, '/'), a[1]);
          if (channel === 'fs.findFiles') return [];
          if (channel === 'settings.getAll') return { ...settings };
          return null;
        },
      };
    },
  });
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms = 60) => M.act(() => new Promise((ok) => setTimeout(ok, ms)));
const LIST = '# Checks\n\n## One\n\n- [ ] **1.1** Charge\n- [ ] **1.2** Wheels\n- [ ] **1.3** Arm\n- [ ] **1.4** Claw\n';
const at = '2026-12-27T10:00:00.000Z';
const r = (step, status, notes = '', more = {}) => ({ step, section: 'One', lines: '', status, notes, blanks: [], captures: [], ...(status === 'todo' ? {} : { doneAt: at }), ...more });
const store = (results, more = {}) => localStorage.setItem(KEY, JSON.stringify({ file: FILE, title: 'Checks', startedAt: at, format: 2, results, ...more }));
const page = async () => {
  p = await D.mount(M.createElement('div', null, M.createElement(M.TestDayPage), M.createElement(M.DialogHost), M.createElement(M.ToastHost)));
  await wait();
};
const close = async () => {
  await p?.unmount();
  p = null;
};
const card = (n) => document.getElementById(`td-i-${n}`);
const button = (root, name) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(name));
const status = (n) => /status-(\w+)/.exec(card(n)?.className ?? '')?.[1] ?? 'not shown';
const all = () => ['1.1', '1.2', '1.3', '1.4'].map(status);
const selected = () => p.host.querySelector('.testday-item.selected')?.id;
const press = async (key, init = {}) => {
  await M.act(async () => void (document.activeElement ?? document.body).dispatchEvent(new D.win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })));
  await wait();
};
/** A mouse click at a place, as the browser sends it. */
const mouse = async (el, x, y, detail = 1) => {
  const e = (type) => el.dispatchEvent(new D.win.MouseEvent(type, { bubbles: true, cancelable: true, detail, clientX: x, clientY: y }));
  await M.act(async () => {
    if (e('mousedown')) el.focus();
    e('click');
  });
};
const click = async (el) => {
  await M.act(async () => void el.click());
  await wait();
};
const saved = () => JSON.parse(localStorage.getItem(KEY));
const toasts = () => [...document.querySelectorAll('.toast')].map((t) => t.textContent);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  files.clear();
  files.set(FILE, LIST);
  localStorage.setItem('kinetic.testday.file', FILE);
});
afterEach(async () => {
  await close();
});

// ---------------------------------------------------------------- P-0
for (const [name, filter, before] of [['Not done', 'Not done', 'todo'], ['Failed', 'Failed', 'fail'], ['All', 'All', 'todo']]) {
  test(`P-0: a double click on Pass marks one step, with the filter ${name}`, async () => {
    store(Object.fromEntries(['Charge', 'Wheels', 'Arm', 'Claw'].map((s, i) => [`i-1.${i + 1}`, r(s, before, `n${i + 1}`)])));
    await page();
    await click(button(p.host.querySelector('.testday-filters'), filter));
    await mouse(button(card('1.2'), 'Pass'), 500, 300);
    await wait(120);
    assert.equal(status('1.2'), 'pass', 'the step stays in the list');
    // Whatever is under the pointer now takes the second click.
    await mouse(button(card('1.2'), 'Pass'), 500, 300, 2);
    await wait(50);
    await mouse(button(card('1.3'), 'Pass'), 501, 300, 2);
    await wait();
    assert.deepEqual(all(), [before, 'pass', before, before]);
    assert.deepEqual(Object.values(saved().results).map((x) => x.notes), ['n1', 'n2', 'n3', 'n4']);
    // A click somewhere else counts at once.
    await mouse(button(card('1.3'), 'Pass'), 500, 380);
    await wait();
    assert.equal(status('1.3'), 'pass');
    // Choosing the filter again takes the steps away that are done.
    await click(button(p.host.querySelector('.testday-filters'), filter));
    assert.deepEqual(all(), filter === 'All' ? ['todo', 'pass', 'pass', 'todo'] : [before, 'not shown', 'not shown', before]);
  });
}

test('one step after the other can be passed fast, with the pointer in one place, once its button no longer looks off', async () => {
  store({});
  await page();
  const wait1 = () => ['1.1', '1.2'].map((n) => card(n).querySelector('.testday-status').classList.contains('wait'));
  const pass = button(card('1.1'), 'Pass');
  const from = performance.now();
  await mouse(pass, 500, 300);
  assert.deepEqual(wait1(), [true, true]);
  assert.equal(pass.disabled, false, 'it keeps the focus');
  await mouse(button(card('1.2'), 'Pass'), 500, 300, 2);
  assert.equal(status('1.2'), 'todo', 'a double click');
  await wait(540);
  const next = wait1();
  // After 0.5 s the next step is ready, after 0.7 s both are: a slow computer can wake up too late to see the first.
  if (performance.now() - from < 700) assert.deepEqual(next, [true, false], 'the next step is ready first');
  await wait(220);
  assert.deepEqual(wait1(), [false, false]);
  await mouse(pass, 500, 300);
  assert.deepEqual(wait1(), [true, true]);
  await M.act(async () => D.win.dispatchEvent(new D.win.MouseEvent('mousemove', { clientX: 504, clientY: 300 })));
  assert.deepEqual(wait1(), [true, true], 'a hand shakes');
  await M.act(async () => D.win.dispatchEvent(new D.win.MouseEvent('mousemove', { clientX: 500, clientY: 340 })));
  assert.deepEqual(wait1(), [false, false], 'the pointer went elsewhere');
  for (const n of ['1.1', '1.2', '1.3']) {
    await mouse(button(card(n), 'Pass'), 500, 300, 2);
    await wait(560);
  }
  assert.deepEqual(all(), ['pass', 'pass', 'pass', 'todo']);
});

test('P-0: keys mark only a step that shows, and a key that is held down marks one', async () => {
  store({ 'i-1.1': r('Charge', 'fail', 'a'), 'i-1.2': r('Wheels', 'todo'), 'i-1.3': r('Arm', 'fail', 'c'), 'i-1.4': r('Claw', 'todo') });
  await page();
  await click(button(p.host.querySelector('.testday-filters'), 'Failed'));
  await press('j');
  assert.equal(selected(), 'td-i-1.1');
  await press('p');
  await press('p', { repeat: true });
  await press('p');
  assert.deepEqual(Object.values(saved().results).map((x) => x.status), ['pass', 'todo', 'fail', 'todo'], 'no hidden step, and no other failed one');
  await press('j');
  assert.equal(selected(), 'td-i-1.3', 'J goes to the next one that shows');
  await click(button(p.host.querySelector('.testday-filters'), 'Not done'));
  await press('p');
  assert.equal(saved().results['i-1.3'].status, 'fail', 'the selected step does not show');
});

// ---------------------------------------------------------------- P-19 and P-3
test('P-19: back from another window, the selection stays, and a key marks the selected step', async () => {
  for (const by of ['keys', 'mouse']) {
    localStorage.removeItem(KEY);
    await page();
    if (by === 'keys') {
      await M.act(async () => card('1.1').focus());
      await press('p');
      await press('p');
    } else {
      await mouse(button(card('1.1'), 'Pass'), 500, 200);
      await wait();
      await mouse(button(card('1.2'), 'Pass'), 500, 280);
      await wait();
    }
    assert.equal(selected(), 'td-i-1.3', by);
    assert.equal(card('1.3').contains(document.activeElement), true, 'the focus is on the selected step');
    // A step can still have the focus without being selected: the window that comes back must not select it.
    await M.act(async () => {
      button(card('1.2'), 'Pass').dispatchEvent(new D.win.MouseEvent('mousedown', { bubbles: true, detail: 1, clientX: 1, clientY: 1 }));
      button(card('1.2'), 'Pass').focus();
    });
    await wait();
    const el = document.activeElement;
    await M.act(async () => {
      D.win.dispatchEvent(new D.win.Event('blur'));
      D.win.dispatchEvent(new D.win.Event('focus'));
      el.dispatchEvent(new D.win.FocusEvent('focusin', { bubbles: true }));
    });
    await wait();
    assert.equal(selected(), 'td-i-1.3', by);
    await press('f');
    assert.deepEqual(all(), ['pass', 'pass', 'fail', 'todo'], by);
    await close();
  }
});

test('P-3: no key marks a step behind a dialog', async () => {
  await page();
  await press('j');
  let answer;
  await M.act(async () => void (answer = M.askConfirm({ title: 'Sure?', message: 'x', okLabel: 'Yes' })));
  await wait();
  assert.ok(document.querySelector('[aria-modal="true"]'));
  for (const k of ['p', 'f', 's', 'u', 'j']) await press(k);
  assert.deepEqual(all(), ['todo', 'todo', 'todo', 'todo']);
  assert.equal(selected(), 'td-i-1.1');
  await click(button(document.querySelector('[aria-modal="true"]'), 'Cancel'));
  await answer;
});

// ---------------------------------------------------------------- P-1 and P-6
test('P-1: a step is chosen before only when its words fit, and putting a result on a step can be undone', async () => {
  files.set(FILE, '# Checks\n\n## One\n\n- [ ] **1.1** Battery strap\n- [ ] **1.2** Bolts tight\n\n## Two\n\n- [ ] **2.1** Drive\n');
  store({}, {
    gone: [
      { id: 'i-1.1', status: 'pass', notes: '', blanks: [], captures: [], doneAt: at },
      { id: 'i-1.2', ...r('Bolts tight', 'fail', 'one is loose') },
      { id: 'i-1.9', ...r('Drive', 'fail', 'slow') },
    ],
  });
  await page();
  const gone = () => [...p.host.querySelectorAll('.td-gone')];
  assert.deepEqual(gone().map((g) => g.querySelector('select').value), ['', 'i-1.2', ''], 'the number and the words under another heading do not count');
  assert.equal(button(gone()[0], 'Put on this step').disabled, true);
  assert.match(gone()[0].textContent, /It had the number 1\.1, and the checklist may have changed since/);
  const before = saved();
  await click(button(gone()[1], 'Put on this step'));
  assert.equal(status('1.2'), 'fail');
  assert.equal(gone().length, 2);
  await click(button(card('1.2'), 'Undo'));
  assert.equal(status('1.2'), 'todo');
  assert.deepEqual([saved().gone, saved().results], [before.gone, before.results]);
  // After a change of the step, an Undo could take that change away: it is not offered.
  await click(button(gone()[1], 'Put on this step'));
  await click(button(card('1.2'), 'Skip'));
  assert.equal(button(card('1.2'), 'Undo'), undefined);
});

test('P-6: a result that is put on a step to do again leaves its earlier result in sight', () => {
  const item = M.parseChecklist('# Checks\n\n## One\n\n- [ ] Claw opens fully').items[0];
  const now = { ...r('Claw opens fully', 'todo', 'JAMS'), again: true, before: [{ step: 'Claw opens', section: 'One', status: 'fail', doneAt: at }] };
  const note = { id: 'i-9', ...r('Old', 'todo', 'only a note'), before: [{ step: 'Older', section: 'One', status: 'pass', doneAt: at }] };
  const a = M.S.putOnStep(now, note, item);
  assert.match(M.S.changeText(a), /words of this step changed after its last result \(Failed.*It was: "Claw opens"/);
  assert.equal(a.notes, 'JAMS\nonly a note');
  const b = M.S.putOnStep(now, { id: 'i-9', ...r('Old', 'pass', 'fine') }, item);
  assert.deepEqual([b.status, b.again], ['pass', undefined]);
  assert.match(b.notes, /JAMS\nfine\nEarlier result: Failed/);
});

// ---------------------------------------------------------------- P-2
test('P-2: with a full storage, results stay after a visit to another page, and the page says so all the time', async () => {
  await page();
  const set = D.win.Storage.prototype.setItem;
  try {
    D.win.Storage.prototype.setItem = function (k, v) {
      if (k.startsWith('kinetic.testday.session')) throw new Error('full');
      set.call(this, k, v);
    };
    await click(button(card('1.2'), 'Fail'));
    assert.match(p.host.querySelector('.testday-progress').textContent, /storage is full.*only while Kinetic is open.*Export the report/);
    assert.doesNotMatch(p.host.textContent + toasts().join(), /browser/);
    await close();
    await page();
    assert.equal(status('1.2'), 'fail');
    assert.ok(p.host.querySelector('.td-unstored'));
    // Another page saves a capture on this step: what is only in memory is not lost by it.
    assert.equal(M.S.appendCapture(FILE, 'i-1.1', 'match', at), false);
  } finally {
    D.win.Storage.prototype.setItem = set;
  }
  await close();
  assert.equal(M.S.appendCapture(FILE, 'i-1.1', 'match', at), true);
  assert.equal(saved().results['i-1.2'].status, 'fail', 'stored as soon as there is room');
  await page();
  assert.equal(p.host.querySelector('.td-unstored') === null, true);
  assert.deepEqual([status('1.2'), saved().results['i-1.1'].captures.length], ['fail', 1]);
});

test('with a full storage, closing the desktop app and Restart now ask first, once', async () => {
  const blocked = () => !D.win.dispatchEvent(new D.win.Event('beforeunload', { cancelable: true }));
  const set = D.win.Storage.prototype.setItem;
  const answer = async (label) => {
    let done;
    await M.act(async () => void (done = M.confirmUnsavedBeforeQuit('restarting to update')));
    assert.match(D.win.document.querySelector('[role=alertdialog], [role=dialog]').textContent, /Export report/);
    assert.equal(D.win.document.activeElement.textContent.trim(), 'Cancel');
    await click([...D.win.document.querySelectorAll('button')].find((b) => b.textContent.trim() === label));
    return done;
  };
  await page();
  assert.equal(blocked(), false);
  assert.equal(await M.confirmUnsavedBeforeQuit('restarting'), true, 'nothing to ask');
  told.length = 0;
  try {
    D.win.Storage.prototype.setItem = () => { throw new Error('full'); };
    await click(button(card('1.2'), 'Fail'));
    await click(button(card('1.3'), 'Pass'));
    assert.deepEqual([told, blocked()], [[true], true]);
    assert.equal(await answer('Cancel'), false);
    assert.equal(blocked(), true);
    assert.equal(await answer('Lose the results'), true);
    assert.equal(blocked(), false, 'not asked twice');
    M.keepUnsavedGuard();
    assert.equal(blocked(), true, 'the restart did not happen');
  } finally {
    D.win.Storage.prototype.setItem = set;
  }
  await click(button(card('1.4'), 'Pass'));
  assert.deepEqual([told, blocked()], [[true, false], false], 'there is room again');
});

// ---------------------------------------------------------------- P-7, P-8, and P-10
test('P-7: Reload says when the file is gone or cannot be read, and keeps the list and the results', async () => {
  await page();
  await click(button(card('1.1'), 'Pass'));
  files.delete(FILE);
  await click(button(p.host, 'Reload'));
  assert.match(toasts().join(), /TEST_DAY\.md.*not there.*results are kept/);
  assert.equal(status('1.1'), 'pass');
  await close();
  await page();
  assert.match(p.host.querySelector('[role="alert"]')?.textContent ?? '', /TEST_DAY\.md.*not there.*results are kept/);
  await close();
  files.set(FILE, '\uFEFF' + LIST);
  await page();
  assert.equal(p.host.querySelector('h1').textContent, 'Checks');
  assert.equal(status('1.1'), 'pass');
  files.set(FILE, 'ÿþ' + [...LIST].join('\0'));
  await click(button(p.host, 'Reload'));
  assert.match(toasts().join(), /Save it as UTF-8/);
  assert.equal(status('1.1'), 'pass');
});

test('P-8: no copy of older results is made, and a new session clears one that is there', async () => {
  const old = 'kinetic.testday.before1933.' + FILE;
  localStorage.setItem(KEY, JSON.stringify({ file: FILE, title: 'Checks', startedAt: at, results: { 'i-1.1': r('Charge', 'pass', 'x') } }));
  await page();
  assert.equal(localStorage.getItem(old), null);
  localStorage.setItem(old, 'PRIVATE');
  M.S.clearSession(FILE);
  assert.equal(localStorage.getItem(old), null);
});

test('P-10: an unsaved list that got its file leaves no results for the next list with its title', async () => {
  files.clear();
  localStorage.removeItem('kinetic.testday.file');
  sessionStorage.setItem('kinetic.testday.unsaved', LIST);
  await page();
  await click(button(card('1.1'), 'Pass'));
  assert.ok(localStorage.getItem('kinetic.testday.session.Checks'));
  await M.act(async () => void (await M.setAppSetting('projectDir', 'C:/robot')));
  await wait(150);
  assert.ok(files.has(FILE));
  assert.equal(saved().results['i-1.1'].status, 'pass');
  assert.equal(localStorage.getItem('kinetic.testday.session.Checks'), null);
  await close();
  await M.act(async () => void (await M.setAppSetting('projectDir', '')));
});

// ---------------------------------------------------------------- P-17
test('P-17: INIT says which OpMode it ends', async () => {
  const sock = D.connect();
  const op = (name) => ({ name, group: '', flavor: 'TELEOP' });
  await M.act(async () => {
    sock.deliver({ t: 'opmodes', list: [op('Drive'), op('Lift')] });
    sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 2000 });
  });
  const u = await D.mount(M.createElement(M.OpModeButtons, { op: op('Lift') }));
  const init = button(u.host, 'INIT');
  assert.equal(init.disabled, false);
  assert.match(init.title, /ends Drive/);
  // a longer badge made the step taller, and STOP moved away from under the pointer
  assert.match(u.host.querySelector('.badge').textContent, /Stopped/);
  assert.match(u.host.querySelector('.badge').title, /INIT ends Drive/);
  await M.act(async () => sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'STOPPED', ts: 3000 }));
  assert.match(u.host.querySelector('.badge').textContent, /Stopped/);
  await u.unmount();
  await M.act(async () => M.useRobot.getState().disconnect());
});

test('a key shows a selected step that was scrolled out of view, and only the next press marks it', async () => {
  await page();
  await click(card('1.2'));
  const main = p.host.querySelector('.testday-main');
  main.style.overflowY = 'auto';
  main.getBoundingClientRect = () => ({ top: 100, bottom: 500, left: 0, right: 800 });
  const at = (top) => (card('1.2').querySelector('.testday-item-head').getBoundingClientRect = () => ({ top, bottom: top + 40, left: 0, right: 800 }));
  let scrolls = 0;
  card('1.2').scrollIntoView = () => {
    scrolls++;
    at(150);
  };
  for (const [top, key, then] of [[-300, 'p', 'pass'], [900, 'u', 'todo'], [490, 'f', 'fail']]) {
    await click(card('1.2'));
    const before = status('1.2');
    scrolls = 0;
    at(top);
    await press(key);
    assert.deepEqual([status('1.2'), scrolls, selected()], [before, 1, 'td-i-1.2'], `${key}: only shown`);
    await press(key);
    assert.equal(status('1.2'), then, `${key}: marked`);
  }
  // A narrow window: the list has no box of its own, and the page scrolls.
  main.style.display = 'contents';
  main.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
  await press('u');
  assert.equal(status('1.2'), 'todo', 'one press in a narrow window');
});

test('taking a mark back keeps the time of it, and only then', async () => {
  store({ 'i-1.1': r('Charge', 'pass'), 'i-1.2': r('Wheels', 'todo') });
  await page();
  await click(button(card('1.1'), 'Pass'));
  await click(card('1.2'));
  await press('u');
  assert.equal(saved().results['i-1.1'].status, 'todo');
  assert.equal(!!saved().results['i-1.1'].clearedAt, true);
  assert.equal('clearedAt' in saved().results['i-1.2'], false, 'a step that was never marked');
  await wait(600);
  await click(button(card('1.1'), 'Fail'));
  assert.equal('clearedAt' in saved().results['i-1.1'], false);
});
