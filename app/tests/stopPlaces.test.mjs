// Where STOP was before the Dashboard changed its tab: only the part that no scrolling area had cut off counts, so a
// STOP that was scrolled under the tab strip takes no press there (audit 1.9.38 SG-1).  Run through the memory guard.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('stop-places', [`export { keepStopPlaces } from './src/robot/StopButton.tsx';`]);
  M = D.M;
});
after(() => D?.cleanup());

test('a press where the visible part of STOP was sends STOP; where it was scrolled out of view, nothing', async () => {
  const sock = D.connect();
  sock.deliver({ t: 'opmodeState', name: 'Tele Plain', state: 'RUNNING', ts: 1000 });
  const doc = D.win.document;
  doc.body.innerHTML = '<div class="page-wrap"><div style="overflow: auto"><button class="op-stop"></button></div></div>';
  const box = (top, bottom) => () => ({ left: 0, right: 100, top, bottom, width: 100, height: bottom - top });
  doc.querySelector('.page-wrap > div').getBoundingClientRect = box(100, 500);
  doc.querySelector('.op-stop').getBoundingClientRect = box(60, 120); // 40 px of it are above the scrolling area
  const press = (clientY) => {
    M.keepStopPlaces();
    doc.body.dispatchEvent(new D.win.MouseEvent('pointerdown', { clientX: 50, clientY, bubbles: true }));
    return sock.of('opmode').length;
  };
  assert.equal(press(80), 0);
  assert.equal(press(110), 1);
});