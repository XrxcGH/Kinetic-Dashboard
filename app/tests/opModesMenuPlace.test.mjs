// The OpModes menu of Shooter & Vision opens inside the page area: it opened partly under the side bar, where INIT could
// not be seen and a click opened another page.  Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('opmodes-menu-place', [`export { OpModesMenu } from './src/pages/shooter/OpModesMenu.tsx';`]);
  M = D.M;
});
after(() => D?.cleanup());

const rect = (left, right, top = 0, bottom = 30) => ({ left, right, top, bottom, x: left, y: top, width: right - left, height: bottom - top });

/** Opens the menu (440 px wide) under a button at these places, and gives its left and right edge in the window. */
async function open(main, button) {
  const p = await D.mount(M.createElement('main', null, M.createElement(M.OpModesMenu, { names: ['Shooter tuner'], onChoose() {} })));
  const el = p.host.querySelector('main');
  const btn = p.host.querySelector('[data-shooter-opmodes]');
  el.getBoundingClientRect = () => rect(...main);
  Object.defineProperty(el, 'clientWidth', { value: main[1] - main[0] });
  btn.getBoundingClientRect = () => rect(...button);
  btn.parentElement.getBoundingClientRect = () => rect(...button);
  const proto = D.win.HTMLElement.prototype;
  const was = Object.getOwnPropertyDescriptor(proto, 'offsetWidth');
  Object.defineProperty(proto, 'offsetWidth', { configurable: true, get: () => 440 });
  try {
    await M.act(async () => btn.click());
    const menu = p.host.querySelector('[data-shooter-opmodes-menu]');
    const s = menu.style;
    const left = s.right === '0px' ? button[1] - 440 : button[0] + parseFloat(s.left);
    return [left, left + 440];
  } finally {
    Object.defineProperty(proto, 'offsetWidth', was);
    await p.unmount();
  }
}

test('the menu stays clear of the side bar and of the right edge', async () => {
  assert.deepEqual(await open([224, 1366], [403, 502]), [240, 680], 'the button near the side bar');
  assert.deepEqual(await open([224, 1366], [1200, 1300]), [860, 1300], 'the button at the right: its right edge');
  assert.deepEqual(await open([224, 700], [600, 698]), [244, 684], 'a narrow page area');
});