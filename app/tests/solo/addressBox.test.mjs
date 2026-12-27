// The address box of the connection bar in a real DOM with a fake robot socket: it keeps what a person types while
// Kinetic tries one port and then the other, takes a whole new address in one go, and refuses one that cannot be an
// address before anything connects.
// Run: npm test
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeSocket, setupDom } from './dom.mjs';

let D;
let M;
let bar;
let toasts;
before(async () => {
  D = await setupDom('address-box', [
    `export { ConnectionBar } from './src/shell/ConnectionBar.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
  M = D.M;
  process.on('unhandledRejection', () => undefined);
});
after(() => D?.cleanup());
beforeEach(async () => {
  await inAct(() => {
    M.useRobot.getState().setCompetitionLocal(false);
    M.useRobot.getState().connect('robot.invalid', null);
  });
  toasts = await D.mount(M.createElement(M.ToastHost));
  bar = await D.mount(M.createElement(M.ConnectionBar));
});
afterEach(async () => {
  await bar?.unmount();
  await toasts?.unmount();
  await inAct(() => M.useRobot.getState().disconnect());
});

const inAct = (fn) => M.act(async () => void (await fn()));
const box = () => bar.host.querySelector('input[aria-label="Robot address"]');
const robot = () => M.useRobot.getState();
/** What the browser does with a key or a paste: it changes the field's text and sends `input`. */
const type = (text) =>
  inAct(() => {
    const el = box();
    Object.getOwnPropertyDescriptor(D.win.HTMLInputElement.prototype, 'value').set.call(el, text);
    el.dispatchEvent(new D.win.Event('input', { bubbles: true }));
  });
const enter = () => inAct(() => box().dispatchEvent(new D.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
/** The other port of the pair, as each automatic try sets it. */
const flip = () => inAct(() => M.useRobot.setState({ port: robot().port === 5810 ? 5812 : 5810 }));

test('the draft stays while Kinetic keeps trying, and Enter connects to it', async () => {
  await inAct(() => box().focus());
  await type('local');
  await flip();
  assert.equal(box().value, 'local');
  await type('localhost:41700');
  await flip();
  assert.equal(box().value, 'localhost:41700');
  await enter();
  assert.deepEqual([robot().host, robot().port, robot().portAuto], ['localhost', 41700, false]);
  assert.equal(box().value, 'localhost:41700');
});

test('a draft waits for the Connect button, and gives way to an address chosen elsewhere', async () => {
  await inAct(() => robot().disconnect());
  await inAct(() => box().focus());
  await type('localhost');
  await inAct(() => box().blur());
  assert.equal(box().value, 'localhost');
  await inAct(() => [...bar.host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Connect').click());
  assert.equal(robot().host, 'localhost');
  await type('robot.loc');
  await inAct(() => box().blur());
  await inAct(() => robot().connect('192.168.49.1', null));
  assert.equal(box().value, '192.168.49.1');
});

test('the box selects its text when it gets the focus, so typing or pasting replaces it', async () => {
  await inAct(() => box().focus());
  assert.deepEqual([box().selectionStart, box().selectionEnd], [0, 'robot.invalid'.length]);
});

test('an address that cannot be one is refused with a message, and nothing connects', async () => {
  await inAct(() => box().focus());
  for (const bad of ['192.168.4localhost3.1', 'my robot', '192.168.43.l', 'localhost:99999']) {
    const sockets = FakeSocket.all.length;
    await type(bad);
    await enter();
    assert.equal(robot().host, 'robot.invalid', bad);
    assert.equal(FakeSocket.all.length, sockets, bad);
    assert.equal(box().value, bad, 'the text stays, to be corrected');
  }
  assert.match(toasts.host.textContent, /"192\.168\.43\.l" is not a robot address\. Type an IP address, such as 192\.168\.43\.1, or a host name, such as localhost\./);
  assert.match(toasts.host.textContent, /The port must be a number from 1 to 65535\./);
  await type('http://192.168.43.1/dash');
  await enter();
  assert.deepEqual([robot().host, robot().portAuto, box().value], ['192.168.43.1', true, '192.168.43.1']);
});

test('after Enter the box still has the focus, and a click selects the whole address again until something is typed', async () => {
  await inAct(() => box().focus());
  await type('192.168.43.l');
  await enter();
  const all = [0, '192.168.43.l'.length];
  assert.deepEqual([box().selectionStart, box().selectionEnd], all);
  const click = () => inAct(async () => {
    box().dispatchEvent(new D.win.MouseEvent('click', { bubbles: true }));
    box().setSelectionRange(9, 9); // what Chromium does with a click on selected text, after the click event
    await new Promise((r) => setTimeout(r, 20));
  });
  await click();
  assert.deepEqual([box().selectionStart, box().selectionEnd], all);
  await click();
  assert.deepEqual([box().selectionStart, box().selectionEnd], [9, 9], 'the next click places the cursor');
});
