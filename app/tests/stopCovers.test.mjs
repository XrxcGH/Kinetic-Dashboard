// STOP while something covers the connection bar (src/robot/StopButton.tsx): every dialog has a STOP inside it, a press
// where the bar's STOP shows through the backdrop also stops, a menu that lies over STOP gets its own, and none of them
// closes a dialog, loses typed text, or takes the focus.  jsdom has no layout, so the boxes are set here.
// Never pass a DOM node to assert.equal (tests/solo/dom.mjs).
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readCss } from './helpers/css.mjs';
import { readFileSync } from 'node:fs';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
let doc;
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
const boxes = [];
before(async () => {
  D = await setupDom('stop-covers', [
    `export { askText, DialogHost } from './src/components/Modal.tsx';`,
    `export { PopupMenu } from './src/components/Menu.tsx';`,
    `export { StopButton, STOP_PLACE_MS } from './src/robot/StopButton.tsx';`,
    `export { QuickOpen } from './src/pages/editor/QuickOpen.tsx';`,
    `export { RunOverlay } from './src/tuning/RunOverlay.tsx';`,
  ]);
  M = D.M;
  doc = D.win.document;
  D.win.Element.prototype.getClientRects = () => [{}];
  D.win.Element.prototype.scrollIntoView = () => {};
  D.win.Element.prototype.getBoundingClientRect = function () {
    return boxes.find(([sel]) => this.matches(sel))?.[1] ?? box(0, 0, 0, 0);
  };
});
after(() => D?.cleanup());

const pages = [];
afterEach(async () => {
  for (const p of pages.splice(0)) await p.unmount();
  await M.act(async () => M.useRobot.getState().disconnect());
  boxes.length = 0;
});
const mount = async (...els) => {
  const p = await D.mount(M.createElement('div', null, ...els));
  pages.push(p);
  return p;
};
const bar = () => M.createElement(M.StopButton, { className: 'connbar-stop', key: 'bar' });
const run = async (state = 'RUNNING') => {
  let sock;
  await M.act(async () => {
    sock = D.connect();
    sock.deliver({ t: 'opmodeState', name: 'Drive', state, ts: 1000 });
  });
  return { sock, stops: () => sock.of('opmode').filter((m) => m.action === 'stop').length, stopped: () => M.act(async () => sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'STOPPED', ts: 2000 })) };
};
/** A mouse press at a point, as the browser sends it; true when the focus may move. */
const press = async (el, clientX = 0, clientY = 0) => {
  let moves;
  await M.act(async () => {
    const at = { bubbles: true, cancelable: true, clientX, clientY };
    moves = el.dispatchEvent(new D.win.MouseEvent('mousedown', at));
    el.dispatchEvent(new D.win.MouseEvent('mouseup', at));
    el.click();
  });
  return moves;
};
const typed = async (text) => {
  const input = doc.querySelector('.modal input');
  await M.act(async () => {
    Object.getOwnPropertyDescriptor(D.win.HTMLInputElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new D.win.Event('input', { bubbles: true }));
  });
  return input;
};

test('a dialog has STOP in its title row while an OpMode runs: it stops, stays open, and keeps the text and the focus', async () => {
  await mount(M.createElement(M.DialogHost, { key: 'd' }));
  let answer = 'open';
  await M.act(async () => void M.askText({ title: 'Rename', initial: 'Tab 1' }).then((v) => (answer = v)));
  assert.equal(doc.querySelectorAll('.op-stop').length, 0, 'no robot runs');
  const r = await run();
  const input = await typed('Tab 7');
  const stop = doc.querySelector('[role=dialog][aria-modal=true] .modal-head .op-stop');
  assert.ok(stop, 'inside the dialog, so Tab and a screen reader get to it');
  assert.equal(await press(stop), false, 'the focus stays in the field');
  assert.deepEqual([r.stops(), answer, input.value, doc.activeElement === input], [1, 'open', 'Tab 7', true]);
  // By keyboard: the button goes away with the OpMode, and the focus stays in the dialog.
  await M.act(async () => stop.focus());
  await r.stopped();
  assert.equal(doc.querySelectorAll('.op-stop').length, 0);
  assert.equal(doc.activeElement?.getAttribute('role'), 'dialog');
  assert.equal(answer, 'open');
  await M.act(async () => doc.querySelector('.modal-x').click());
  assert.equal(answer, null);
});

test('a press where the STOP of the connection bar shows through the backdrop stops and leaves the dialog open', async () => {
  boxes.push(['.connbar-stop', box(500, 50, 80, 28)]);
  await mount(bar(), M.createElement(M.DialogHost, { key: 'd' }));
  let answer = 'open';
  await M.act(async () => void M.askText({ title: 'Rename', initial: 'Tab 1' }).then((v) => (answer = v)));
  const r = await run();
  const input = await typed('Tab 7');
  const backdrop = doc.querySelector('.modal-backdrop');
  assert.equal(await press(backdrop, 520, 60), false);
  assert.deepEqual([r.stops(), answer, input.value, doc.activeElement === input], [1, 'open', 'Tab 7', true]);
  await press(backdrop, 300, 60);
  assert.deepEqual([r.stops(), answer], [1, null], 'elsewhere the backdrop closes the dialog, as before');
});

test('with nothing running, the backdrop closes the dialog there too', async () => {
  boxes.push(['.connbar-stop', box(500, 50, 80, 28)]);
  await placeIsFree(); // of the test before
  await mount(bar(), M.createElement(M.DialogHost, { key: 'd' }));
  const r = await run('STOPPED');
  let answer = 'open';
  await M.act(async () => void M.askText({ title: 'Rename', initial: 'Tab 1' }).then((v) => (answer = v)));
  await press(doc.querySelector('.modal-backdrop'), 520, 60);
  assert.deepEqual([r.stops(), answer], [0, null]);
});

test('a menu over STOP has its own at its foot, which stops and leaves the menu open; a menu clear of STOP has none', async () => {
  boxes.push(['.connbar-stop', box(500, 50, 80, 28)], ['.menu', box(450, 40, 260, 400)]);
  let closed = 0;
  const items = [{ label: 'One', onSelect() {} }];
  const menu = () => M.createElement(M.PopupMenu, { key: 'm', x: 450, y: 40, items, onClose: () => closed++ });
  await mount(bar(), menu());
  assert.equal(doc.querySelectorAll('.menu .op-stop').length, 0, 'no robot runs');
  const r = await run();
  const own = doc.querySelector('.menu > .op-stop');
  assert.ok(own, 'also when the OpMode starts while the menu is open');
  assert.equal(own.getAttribute('role'), 'menuitem');
  await press(own);
  assert.deepEqual([r.stops(), closed], [1, 0]);
  await pages.pop().unmount();
  boxes[1] = ['.menu', box(100, 90, 260, 400)];
  await mount(bar(), menu());
  assert.equal(doc.querySelectorAll('.menu .op-stop').length, 0);
  await press(doc.querySelector('.connbar-stop'));
  assert.deepEqual([r.stops(), closed], [2, 1], 'the bar stops at the first press, which also closes the menu');
});

/** A mouse press with the pointer events and the click count of a browser. */
const realPress = (el, clientX, clientY, detail = 1) =>
  M.act(async () => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      if (el.isConnected) el.dispatchEvent(new D.win.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, detail }));
    }
  });
const placeIsFree = () => M.act(async () => new Promise((ok) => setTimeout(ok, M.STOP_PLACE_MS + 50)));

test('a double click on the STOP behind a dialog only stops, also when the robot stopped in between, and so does a near miss', async () => {
  boxes.push(['.connbar-stop', box(500, 50, 80, 28)]);
  await mount(bar(), M.createElement(M.DialogHost, { key: 'd' }));
  let answer = 'open';
  await M.act(async () => void M.askText({ title: 'Rename', initial: 'Tab 1' }).then((v) => (answer = v)));
  const r = await run();
  const input = await typed('Comet');
  const backdrop = doc.querySelector('.modal-backdrop');
  await realPress(backdrop, 494, 60);
  assert.deepEqual([r.stops(), answer], [1, 'open'], '6 px beside it');
  await realPress(backdrop, 520, 60, 2);
  assert.equal(r.stops(), 2, 'still running: every press stops');
  await r.stopped();
  await realPress(backdrop, 520, 60, 3);
  await realPress(backdrop, 494, 60, 4);
  assert.deepEqual([r.stops(), answer, input.value], [2, 'open', 'Comet']);
  await placeIsFree();
  await realPress(backdrop, 520, 60);
  assert.equal(answer, null, 'a second later the backdrop closes the dialog there again');
});

test('a double click on the STOP of a menu does not press the item that takes its place, and a new OpMode can be stopped there at once', async () => {
  boxes.push(['.connbar-stop', box(500, 50, 80, 28)], ['.menu-stop', box(456, 300, 240, 28)], ['.menu', box(450, 40, 260, 300)]);
  let picked = 0;
  const items = [{ label: 'One', onSelect: () => picked++ }];
  await mount(bar(), M.createElement(M.PopupMenu, { key: 'm', x: 450, y: 40, items, onClose() {} }));
  const r = await run();
  await realPress(doc.querySelector('.menu-stop'), 500, 310);
  assert.equal(r.stops(), 1);
  await r.stopped();
  const item = doc.querySelector('.menu-item');
  await realPress(item, 500, 310, 2);
  assert.equal(picked, 0);
  await M.act(async () => new Promise((ok) => setTimeout(ok, 350))); // the menu ignores clicks right after it opens
  await realPress(item, 500, 200);
  assert.equal(picked, 1, 'elsewhere the menu works');
  await M.act(async () => r.sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'INIT', ts: 3000 }));
  await realPress(doc.querySelector('.menu-stop'), 500, 310);
  assert.equal(r.stops(), 2);
  await placeIsFree();
});

test('Go to file has STOP too', async () => {
  let closed = 0;
  boxes.push(['.connbar-stop', box(500, 50, 80, 28)]);
  await mount(bar(), M.createElement(M.QuickOpen, { key: 'q', root: 'C:/none', onClose: () => closed++ }));
  const r = await run();
  await press(doc.querySelector('[role=dialog][aria-modal=true] .op-stop'));
  assert.deepEqual([r.stops(), closed, doc.activeElement?.className], [1, 0, 'input ed-quick-input']);
  await press(doc.querySelector('.ed-quick-backdrop'), 520, 60);
  assert.deepEqual([r.stops(), closed], [2, 0]);
  await press(doc.querySelector('.ed-quick-backdrop'), 300, 60);
  assert.deepEqual([r.stops(), closed], [2, 1]);
});

test('the run view that ended still covers the page: it has the STOP of the OpMode, and a press on it does not close the view', async () => {
  let closed = 0;
  const view = (state) => M.createElement(M.RunOverlay, { key: 'r', mode: 'full', state, title: 'Test', legend: 'all', onStop() {}, onDismiss: () => closed++ });
  const p = await mount(view('running'));
  const r = await run();
  assert.equal(doc.querySelectorAll('.op-stop').length, 0, 'the big STOP of the run is there');
  await p.render(M.createElement('div', null, view('done')));
  await M.act(async () => new Promise((ok) => setTimeout(ok, 350)));
  const own = doc.querySelector('.ro-actions .op-stop');
  await M.act(async () => own.dispatchEvent(new D.win.MouseEvent('pointerdown', { bubbles: true })));
  await press(own);
  assert.deepEqual([r.stops(), closed], [1, 0]);
  await M.act(async () => doc.body.dispatchEvent(new D.win.MouseEvent('pointerdown', { bubbles: true })));
  assert.equal(closed, 1);
});

test('STOP lies above the open side menu of a small window and the title bar of full screen', () => {
  const css = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const at = (text, sel) => text.search(new RegExp(`\\n${sel.replace(/[.]/g, '\\$&')}(,\\n[^{]*)? \\{`));
  const z = (text, sel) => Number(text.slice(at(text, sel)).match(/z-index: (\d+);/)[1]);
  const conn = css('styles/theme/connection-bar.css');
  assert.ok(z(conn, '.nav-overlay .connbar-stop') > z(css('styles/theme/nav.css'), '.nav-overlay .nav'));
  assert.ok(z(conn, '.nav-overlay .connbar-stop-off') > z(css('styles/theme/nav.css'), '.nav-overlay .nav'), 'the gray STOP too');
  assert.ok(z(conn, '.titlebar.fs-reveal ~ .app-body .connbar-stop') > z(css('shell/titlebar/titlebar.css'), '.titlebar.fs-reveal'));
});

test("a dialog's top edge, and with it STOP, does not depend on the dialog's height or on toasts", () => {
  const css = readCss('styles/theme.css');
  const rule = (sel) => [...css.matchAll(new RegExp(`(?:^|\\})\\s*(?:/\\*[^]*?\\*/\\s*)*${sel.replace(/[.:]/g, '\\$&')} \\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('');
  assert.match(rule('.modal-backdrop::before'), /flex: none;/, 'the space above has a fixed height');
  assert.doesNotMatch(rule('.modal-backdrop::before'), /toast-clear/);
  assert.match(rule('.modal-backdrop::after'), /flex: 1 1 0;/, 'the space below takes the rest');
  assert.match(rule('.modal .modal-head .modal-stop'), /align-self: flex-start;/, 'nor on the lines of its title');
});

test("in a short window too, a dialog's close button lies below the connection bar's STOP", () => {
  const css = readCss('styles/theme.css');
  const short = css.slice(css.lastIndexOf('@media (max-height: 700px)'));
  const above = Number(short.match(/\.modal-backdrop::before \{\s*height: (\d+)px;/)[1]);
  assert.match(short, /--modal-pad: var\(--space-2\);/); // 8 px
  // Under the title bar: 8 px of padding, the space above, the dialog's 1 px border, and 20 px over its title row; a 28 px
  // STOP in the middle of the 48 px bar, 1 px lower, ends at 39.
  assert.ok(8 + above + 1 + 20 > 39, `${above} px`);
  assert.match(short, new RegExp(`max-height: calc\\(100vh - var\\(--titlebar-offset, 0px\\) - ${above + 16}px\\)`));
});
