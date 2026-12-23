// A camera stream ends when its picture leaves the page, changes its source, or stops for a hidden window: the <img>
// must lose its source, because Chromium keeps an MJPEG request open for a removed image (six per host).  A real DOM
// (jsdom) with the real Camera card.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APP, setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('stream', [`export { CameraView } from './src/widgets/special/CameraWidget.tsx';`]);
  globalThis.MutationObserver = D.win.MutationObserver;
  M = D.M;
});
after(() => D?.cleanup());

const view = (url) => M.createElement(M.CameraView, { config: { source: 'custom', url } });
const picture = (host) => host.querySelector('.sp-cam-frame img');
const loading = (img) => img.hasAttribute('src');

test('leaving the page ends the stream', async () => {
  const m = await D.mount(view('http://192.0.2.1:5800/a'));
  const img = picture(m.host);
  assert.match(img.src, /192\.0\.2\.1:5800\/a/);
  await m.unmount();
  assert.equal(loading(img), false);
});

test('a source change ends the old stream and starts the new one', async () => {
  const m = await D.mount(view('http://192.0.2.1:5800/a'));
  const old = picture(m.host);
  await m.render(view('http://192.0.2.1:5800/b'));
  const now = picture(m.host);
  assert.match(now.src, /:5800\/b/);
  assert.equal(old === now || !loading(old), true);
  await m.unmount();
  assert.equal(loading(now), false);
});

test('a hidden window ends the stream, and showing it again starts a fresh one', async () => {
  const m = await D.mount(view('http://192.0.2.1:5800/a'));
  const img = picture(m.host);
  const setHidden = (v) =>
    M.act(async () => {
      Object.defineProperty(D.win.document, 'hidden', { value: v, configurable: true });
      D.win.document.dispatchEvent(new D.win.Event('visibilitychange'));
    });
  await setHidden(true);
  assert.equal(loading(img), false);
  assert.equal(picture(m.host) === null, true);
  await setHidden(false);
  assert.match(picture(m.host).src, /:5800\/a/);
  await m.unmount();
});

test('the 3D Field camera check uses the same stream image', () => {
  const src = fs.readFileSync(path.join(APP, 'src/pages/field3d/VirtualCameraView.tsx'), 'utf8');
  assert.equal(src.includes('<StreamImage'), true);
  assert.equal(src.includes('<img'), false);
});
