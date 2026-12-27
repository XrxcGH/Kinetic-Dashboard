// The messages of robot web pages (alert, confirm) in the desktop app: main takes them from Electron, whose box would keep
// STOP and Esc from working (electron/lib/guestDialogs.ts), and the app page shows them over the robot page
// (src/pages/integrations/PageMessage.tsx).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { guestDialogs } from '../electron/lib/guestDialogs.ts';
import { setupDom } from './solo/dom.mjs';

function setup() {
  const shown = [];
  const gone = [];
  const box = [];
  const page = Object.assign(new EventEmitter(), { id: 7 });
  page.on('-run-dialog', () => box.push(1)); // Electron's own listener
  const s = { now: 1000 };
  const g = guestDialogs((d) => shown.push(d), (id) => gone.push(id), () => s.now);
  assert.equal(g.take(page), true);
  const answers = [];
  const say = (dialogType, messageText) => page.emit('-run-dialog', { dialogType, messageText }, (...a) => answers.push(a));
  return Object.assign(s, { g, page, shown, gone, box, answers, say });
}

test('a message goes to the app page and waits; the answer goes back once', () => {
  const s = setup();
  s.say('alert', 'Saved');
  assert.deepEqual(s.shown, [{ id: 1, guest: 7, asks: false, message: 'Saved', repeated: false }]);
  assert.deepEqual([s.answers, s.box], [[], []]);
  s.g.answer(1, true, false);
  s.g.answer(1, false, false);
  assert.deepEqual(s.answers, [[true, '']]);
  s.say('confirm', 'x'.repeat(9000));
  assert.deepEqual([s.shown[1].asks, s.shown[1].repeated, s.shown[1].message.length], [true, true, 4000]);
  s.g.answer(2, false, false);
  assert.deepEqual(s.answers[1], [false, '']);
});

test('a page that reloads itself after each message can be stopped, and stays stopped until the person reloads it or it shows another page', () => {
  const s = setup();
  const url = 'http://robot/a?t=';
  const reload = (u = url) => s.page.emit('did-navigate', {}, u + s.now);
  reload();
  for (let i = 1; i <= 2; i++) {
    s.say('alert', 'Lost');
    s.now += 100_000; // the person takes a while
    s.g.answer(i, true, i === 2);
    s.now += 4000;
    reload();
  }
  assert.deepEqual(s.shown.map((d) => d.repeated), [false, true]);
  s.say('confirm', 'Lost');
  assert.equal(s.shown.length, 2, 'its own reload does not end the stop');
  s.g.again(7);
  s.say('confirm', 'Lost');
  assert.equal(s.shown.length, 2, 'the old page is quiet until the new one is there');
  reload();
  s.say('alert', 'Lost');
  assert.deepEqual([s.shown.length, s.shown[2].repeated], [3, false]);
  s.g.answer(3, false, true);
  reload('http://robot/b?');
  s.say('confirm', 'Delete?');
  assert.equal(s.shown.length, 4, 'another page asks as usual');
});

test('one message now and then, each after a reload, never counts as repeated', () => {
  const s = setup();
  for (let i = 1; i <= 5; i++) {
    s.say('alert', 'Saved');
    s.g.answer(i, true, false);
    s.now += 60_000;
    s.page.emit('did-navigate', {}, 'http://robot/a');
  }
  assert.ok(s.shown.every((d) => !d.repeated));
});

test('stopped messages are canceled at once', () => {
  const s = setup();
  s.say('alert', 'a');
  s.g.answer(1, false, true);
  for (let i = 0; i < 50; i++) s.say('confirm', 'b');
  assert.equal(s.shown.length, 1);
  assert.equal(s.answers.length, 51);
  assert.ok(s.answers.every(([ok]) => ok === false));
});

test('stopping the messages also answers the other open ones of that page', () => {
  const s = setup();
  s.say('alert', 'a');
  s.say('confirm', 'b');
  s.g.answer(1, true, true);
  assert.deepEqual([s.answers, s.gone], [[[true, ''], [false, '']], [2]]);
});

test('a page that goes away takes its message with it, and Electron without these events keeps its own box', () => {
  for (const end of ['-cancel-dialogs', 'render-process-gone', 'destroyed']) {
    const s = setup();
    s.say('confirm', 'a');
    s.page.emit(end);
    assert.deepEqual(s.gone, [1]);
    s.g.answer(1, true, false);
    assert.deepEqual(s.answers, []);
  }
  assert.equal(guestDialogs(() => {}, () => {}).take(Object.assign(new EventEmitter(), { id: 1 })), false);
});

let D;
const invoked = [];
const events = {};
before(async () => {
  D = await setupDom('page-message', [`export { PageMessage } from './src/pages/integrations/PageMessage.tsx';`, `export { StopButton } from './src/robot/StopButton.tsx';`, `export { default as IntegrationsPage } from './src/pages/IntegrationsPage.tsx';`], {
    beforeLoad: (win) => {
      win.kineticNative = {
        invoke: (channel, ...args) => (invoked.push([channel, ...args]), channel.startsWith('window.') ? Promise.resolve() : new Promise(() => {})),
        on: (channel, cb) => ((events[channel] = cb), () => delete events[channel]),
      };
    },
  });
});
after(() => D?.cleanup());

test('the message: OK alone or with Cancel, the safe button has the focus, Esc cancels, and only a repeated one can be stopped', async () => {
  const { M } = D;
  const got = [];
  const el = (m) => M.createElement(M.PageMessage, { key: m.id, message: { id: 1, guest: 1, asks: false, repeated: false, message: 'Hi', ...m }, from: 'Test page', answer: (...a) => got.push(a) });
  const page = await D.mount(el({ id: 1 }));
  const labels = () => [...page.host.querySelectorAll('button')].map((b) => b.textContent);
  assert.deepEqual(labels(), ['OK']);
  assert.match(page.host.textContent, /^Message from Test page/);
  assert.equal(D.win.document.activeElement.textContent, 'OK');
  await page.render(el({ id: 2, asks: true, repeated: true }));
  assert.deepEqual(labels(), ['Stop messages from this page', 'Cancel', 'OK']);
  assert.equal(D.win.document.activeElement.textContent, 'Cancel');
  const press = (over) => M.act(async () => D.win.document.activeElement.dispatchEvent(new D.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...over })));
  await press({ repeat: true });
  await press({});
  for (const b of page.host.querySelectorAll('button')) await M.act(async () => b.click());
  assert.deepEqual(got.map((a) => a.map(Boolean)), [[false], [false, true], [false], [true]]);
  await page.unmount();
});

test('the message: a click on STOP leaves the focus in it, and Esc still closes it when the focus was on STOP', async () => {
  const { M } = D;
  const doc = D.win.document;
  const got = [];
  const message = { id: 9, guest: 1, asks: true, repeated: false, message: 'Go?' };
  const page = await D.mount(
    M.createElement('div', null, M.createElement(M.StopButton, { className: 'connbar-stop' }), M.createElement('input'), M.createElement(M.PageMessage, { message, from: 'Test page', answer: (...a) => got.push(a) })),
  );
  let sock;
  await M.act(async () => {
    sock = D.connect();
    sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 1000 });
  });
  const stop = page.host.querySelector('.connbar-stop');
  const down = new D.win.MouseEvent('mousedown', { bubbles: true, cancelable: true });
  await M.act(async () => (stop.dispatchEvent(down), stop.click()));
  assert.deepEqual([sock.of('opmode').at(-1).action, down.defaultPrevented, doc.activeElement.textContent, got], ['stop', true, 'Cancel', []]);
  const esc = () => M.act(async () => doc.activeElement.dispatchEvent(new D.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await M.act(async () => page.host.querySelector('input').focus());
  await esc();
  assert.equal(got.length, 0, 'another field keeps its Esc');
  await M.act(async () => stop.focus());
  await esc();
  assert.deepEqual(got, [[false]]);
  await M.act(async () => sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'STOPPED', ts: 2000 }));
  assert.equal(doc.activeElement === doc.body, true, 'the button that had the focus is gone');
  await esc();
  assert.deepEqual(got, [[false], [false]]);
  await page.unmount();
  await M.act(async () => M.useRobot.getState().disconnect());
});

test('Robot Web Apps: one set of listeners per page, the address signs a message, and a tab that is not attached hides none', async () => {
  const { M, win } = D;
  // What Electron's <webview> has.
  let added = 0;
  const guests = new Map();
  const make = win.document.createElement.bind(win.document);
  win.document.createElement = (tag, ...rest) => {
    const el = make(tag, ...rest);
    if (tag !== 'webview') return el;
    const listen = el.addEventListener.bind(el);
    el.addEventListener = (type, f) => (type === 'did-navigate' && added++, listen(type, f));
    return Object.assign(el, {
      canGoBack: () => false,
      canGoForward: () => false,
      isLoading: () => false,
      executeJavaScript: async () => 0,
      getWebContentsId: () => {
        if (!guests.has(el)) throw new Error('The WebView must be attached to the DOM');
        return guests.get(el);
      },
    });
  };
  const timers = globalThis.setInterval;
  let watches = 0;
  globalThis.setInterval = (f, ms, ...rest) => (ms === 5000 && watches++, timers(f, ms, ...rest));
  const page = await D.mount(M.createElement(M.IntegrationsPage));
  const button = (re) => [...page.host.querySelectorAll('button')].find((b) => re.test(b.getAttribute('aria-label') ?? b.textContent));
  const click = (re) => M.act(async () => button(re).click());
  await click(/^Open Robot Controller console here/);
  await click(/^Open another robot page/);
  await click(/^Open Robot Controller console here/);
  const views = [...page.host.querySelectorAll('webview')];
  assert.equal(views.length, 2);
  const [before, timersBefore] = [added, watches];
  const el = views[1];
  guests.set(el, 9); // the first one is not attached
  const fire = (type, more) => M.act(async () => el.dispatchEvent(Object.assign(new win.Event(type), more)));
  for (let i = 0; i < 5; i++) await fire('page-title-updated', { title: `Kinetic ${i}` });
  await fire('did-navigate', { url: 'http://192.168.43.1:8080/manage.html' });
  assert.deepEqual([added - before, watches - timersBefore], [0, 0], 'a redraw adds nothing');
  await M.act(async () => events['window.pageMessage']({ id: 5, guest: 9, asks: false, repeated: false, message: 'Restart now' }));
  assert.match(page.host.querySelector('.wa-message').textContent, /^Message from 192\.168\.43\.1:8080Restart now/);
  assert.ok(!invoked.some(([c]) => c === 'window.pageMessageAnswer'));
  await page.unmount();
  globalThis.setInterval = timers;
  win.document.createElement = make;
});
