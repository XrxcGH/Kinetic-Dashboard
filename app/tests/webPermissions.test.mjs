// Browser permissions (electron/lib/webPermissions.ts): refused everywhere, except what Kinetic's own page uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyGate, isRobotPageUrl, mayAttachWebview, newWindows, OWN_PAGE_PERMISSIONS, restrictPermissions, ROBOT_PAGES_PARTITION } from '../electron/lib/webPermissions.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const APP = 'file:///C:/Kinetic/index.html';
const ROBOT = 'http://192.168.43.1:8080/';
const REFUSED = ['media', 'geolocation', 'notifications', 'clipboard-read', 'fullscreen', 'pointerLock', 'keyboardLock', 'openExternal', 'display-capture', 'midi', 'usb', 'hid', 'serial', 'fileSystem', 'unknown', 'a-later-permission'];

/** Electron's session, as far as it is used, with Kinetic's window as the only owner of its page. */
function restricted(isOwnPage, mayCopy) {
  const h = {};
  const own = { name: 'Kinetic window' };
  restrictPermissions(
    {
      setPermissionRequestHandler: (f) => (h.request = f),
      setPermissionCheckHandler: (f) => (h.check = f),
      setDevicePermissionHandler: (f) => (h.device = f),
    },
    isOwnPage ?? ((contents, url) => contents === own && url === APP),
    mayCopy,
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

test('a robot web page may copy right after a click or a key in it, and do nothing else then', () => {
  let now = 1000;
  const gate = copyGate(() => now);
  const { ask } = restricted(undefined, gate.mayCopy);
  const page = { name: 'webview' };
  const COPY = 'clipboard-sanitized-write';
  assert.equal(ask(page, COPY, ROBOT), false, 'no click yet');
  gate.input(page, 'mouseMove');
  assert.equal(ask(page, COPY, ROBOT), false);
  gate.input(page, 'mouseDown');
  assert.equal(ask(page, COPY, ROBOT), true);
  assert.equal(ask({ name: 'other webview' }, COPY, ROBOT), false);
  for (const p of [...REFUSED, ...OWN_PAGE_PERMISSIONS]) if (p !== COPY) assert.equal(ask(page, p, ROBOT), false, p);
  now += 5000;
  assert.equal(ask(page, COPY, ROBOT), false, 'too late');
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

const PAGE = 'http://192.168.43.1:8080/dash';
test('a link that opens a new window goes to the system browser after a click: one window for each click', () => {
  let now = 5000;
  const w = newWindows(() => now);
  const click = () => ['mouseDown', 'mouseUp'].forEach(w.input);
  const ask = (url, more) => w.ask({ url, page: PAGE, ...more });
  click();
  assert.deepEqual(ask('https://example.com/a'), { open: 'https://example.com/a' });
  now += 300;
  click();
  assert.deepEqual(ask('https://example.com/b'), { open: 'https://example.com/b' }, 'two clicks soon after each other');
  assert.deepEqual(ask('https://example.com/c'), { tell: { why: 'another', url: 'https://example.com/c', page: PAGE } }, 'one click opens one window');
  assert.deepEqual(ask('https://example.com/c'), {}, 'said once for each click');
  click();
  assert.deepEqual(ask('https://example.com/b'), { open: 'https://example.com/b' });
  assert.equal(ask('https://example.com/c').tell?.why, 'another', 'said again after a new click');
  now += 60_000;
  w.input('mouseMove');
  assert.deepEqual(ask('https://example.com/d'), { tell: { why: 'noClick', url: 'https://example.com/d', page: PAGE } });
  w.input('rawKeyDown');
  now += 6000;
  assert.equal(ask('https://example.com/e').open, undefined, 'too long after the key');
});

test('a page that opens windows by itself is reported once, not each time', () => {
  let now = 5000;
  const w = newWindows(() => now);
  const told = [];
  for (let i = 0; i < 100; i++, now += 200) {
    const r = w.ask({ url: `https://example.com/${i}`, page: PAGE });
    assert.equal(r.open, undefined);
    if (r.tell) told.push(r.tell.url);
  }
  assert.deepEqual(told, ['https://example.com/0']);
});

test('a name and a password are taken out of the address', () => {
  const w = newWindows(() => 5000);
  assert.equal(w.ask({ url: 'http://user:secret@robot.test:8001/a', page: PAGE }).tell.url, 'http://robot.test:8001/a');
  w.input('mouseDown');
  assert.equal(w.ask({ url: 'http://user:secret@robot.test:8001/a', page: PAGE }).open, 'http://robot.test:8001/a');
});

test('a new window that Kinetic cannot open is reported: an empty one, a form with data, and another kind of address', () => {
  const w = newWindows(() => 5000);
  const click = (d) => (w.input('mouseDown'), w.ask({ page: PAGE, ...d }));
  for (const url of ['', 'about:blank']) assert.deepEqual(click({ url }), { tell: { why: 'blank', url: null, page: PAGE } });
  assert.deepEqual(click({ url: 'http://192.168.43.1:8080/save', hasData: true }), { tell: { why: 'form', url: null, page: PAGE } });
  for (const url of ['file:///C:/Windows/win.ini', 'mailto:a@b.c', 'ms-settings:', 'javascript:alert(1)']) assert.deepEqual(click({ url }), { tell: { why: 'blocked', url: null, page: PAGE } }, url);
});

test('main.ts asks newWindows, and gives a robot page the background its color scheme needs', () => {
  assert.match(read('src/pages/IntegrationsPage.tsx'), /<webview [^>]*\{\.\.\.ALLOW_POPUPS\}/, 'or the link never reaches main.ts');
  const main = read('electron/main.ts');
  assert.match(main, /setWindowOpenHandler\(\(\{ url, postBody \}\) => \{/);
  assert.match(main, /windows\.input\(input\.type\);/);
  assert.match(main, /webPreferences\.transparent = false;/);
});

test('main.ts restricts every session: the default one and each one made later', () => {
  const main = read('electron/main.ts');
  assert.match(main, /app\.on\('session-created', restrictSession\);/);
  assert.match(main, /restrictSession\(session\.defaultSession\);/);
});
