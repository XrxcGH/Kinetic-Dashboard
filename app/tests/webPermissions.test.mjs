// Browser permissions (electron/lib/webPermissions.ts): refused everywhere, except what Kinetic's own page uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isRobotPageUrl, mayAttachWebview, OWN_PAGE_PERMISSIONS, restrictPermissions, ROBOT_PAGES_PARTITION } from '../electron/lib/webPermissions.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const APP = 'file:///C:/Kinetic/index.html';
const ROBOT = 'http://192.168.43.1:8080/';
const REFUSED = ['media', 'geolocation', 'notifications', 'clipboard-read', 'fullscreen', 'pointerLock', 'keyboardLock', 'openExternal', 'display-capture', 'midi', 'usb', 'hid', 'serial', 'fileSystem', 'unknown', 'a-later-permission'];

/** Electron's session, as far as it is used, with Kinetic's window as the only owner of its page. */
function restricted(isOwnPage) {
  const h = {};
  const own = { name: 'Kinetic window' };
  restrictPermissions(
    {
      setPermissionRequestHandler: (f) => (h.request = f),
      setPermissionCheckHandler: (f) => (h.check = f),
      setDevicePermissionHandler: (f) => (h.device = f),
    },
    isOwnPage ?? ((contents, url) => contents === own && url === APP),
  );
  const ask = (contents, permission, requestingUrl) => {
    let granted;
    h.request(contents, permission, (g) => (granted = g), { requestingUrl });
    assert.equal(h.check(contents, permission, '', { requestingUrl }), granted, `${permission}: the check and the request agree`);
    return granted;
  };
  return { own, ask, h };
}

test('a robot web page gets no permission', () => {
  const { ask } = restricted();
  for (const p of [...REFUSED, ...OWN_PAGE_PERMISSIONS]) assert.equal(ask({ name: 'webview' }, p, ROBOT), false, p);
});

test("Kinetic's own page gets the permissions it uses, and no other", () => {
  const { own, ask } = restricted();
  for (const p of OWN_PAGE_PERMISSIONS) assert.equal(ask(own, p, APP), true, p);
  for (const p of REFUSED) assert.equal(ask(own, p, APP), false, p);
});

test("another page in Kinetic's window, or Kinetic's address elsewhere, gets nothing", () => {
  const { own, ask } = restricted();
  for (const p of OWN_PAGE_PERMISSIONS) {
    assert.equal(ask(own, p, 'https://example.com/'), false);
    assert.equal(ask(own, p, undefined), false);
    assert.equal(ask({ name: 'webview' }, p, APP), false);
  }
});

test('a check without a page (a service worker) and a check that throws are refused', () => {
  assert.equal(restricted().h.check(null, 'clipboard-sanitized-write', APP, {}), false);
  const { own, ask } = restricted(() => {
    throw new Error('no window');
  });
  assert.equal(ask(own, 'clipboard-sanitized-write', APP), false);
});

test('USB, HID, and serial devices are refused', () => {
  assert.equal(restricted().h.device({ deviceType: 'usb' }), false);
});

test('robot web pages load web addresses only, in their own session', () => {
  assert.ok(isRobotPageUrl(ROBOT) && isRobotPageUrl('https://example.com/'));
  for (const u of ['file:///C:/x.html', 'file://host/share/x', 'ms-settings:display', 'javascript:alert(1)', 'kinetic-file://local/C:/a.png', '', 'x']) assert.equal(isRobotPageUrl(u), false, u);
  assert.equal(mayAttachWebview({ src: ROBOT, partition: ROBOT_PAGES_PARTITION }), true);
  assert.equal(mayAttachWebview({ src: ROBOT, partition: '' }), false);
  assert.equal(mayAttachWebview({ src: 'file:///C:/x.html', partition: ROBOT_PAGES_PARTITION }), false);
  assert.equal(mayAttachWebview({ partition: ROBOT_PAGES_PARTITION }), false);
  assert.ok(read('src/pages/IntegrationsPage.tsx').includes(`partition="${ROBOT_PAGES_PARTITION}"`));
});

test('main.ts restricts every session: the default one and each one made later', () => {
  const main = read('electron/main.ts');
  assert.match(main, /app\.on\('session-created', restrictSession\);/);
  assert.match(main, /restrictSession\(session\.defaultSession\);/);
});
