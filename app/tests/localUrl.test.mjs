// electron/lib/localUrl.ts: local images and the PDF export load local-drive paths only, never a UNC path (which on
// Windows would connect to that host over SMB and send the user's NTLM credentials).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isAllowedPdfUrl, isAppPageUrl, isLocalDrivePath, isLocalFileUrl, resolveLocalPath } from '../electron/lib/localUrl.ts';

test('isLocalFileUrl: file URLs with no host on a local drive only', () => {
  assert.equal(isLocalFileUrl('file:///C:/Program%20Files/Kinetic/resources/app.asar/dist/index.html', 'win32'), true);
  assert.equal(isLocalFileUrl('file://attacker.example/share/x.png', 'win32'), false);
  assert.equal(isLocalFileUrl('file:////attacker.example/share/x.png', 'win32'), false);
  assert.equal(isLocalFileUrl('file:///%5C%5Chost%5Cs', 'win32'), false);
  assert.equal(isLocalFileUrl('https://example.com/', 'win32'), false);
  assert.equal(isLocalFileUrl('file:///home/team/a.png', 'linux'), true);
});

test('isAppPageUrl: the main window may only load its own page', () => {
  const page = 'file:///C:/Program%20Files/Kinetic/resources/app.asar/dist/index.html';
  assert.equal(isAppPageUrl(page, page, false), true);
  assert.equal(isAppPageUrl(page + '#/code', page, false), true);
  assert.equal(isAppPageUrl('file:///c:/program files/kinetic/resources/app.asar/dist/index.html?x=1', page, false), true);
  assert.equal(isAppPageUrl('https://attacker.example/', page, false), false);
  assert.equal(isAppPageUrl('file:///C:/Users/team/Downloads/evil.html', page, false), false);
  assert.equal(isAppPageUrl('file://host/share/index.html', page, false), false);
  assert.equal(isAppPageUrl('javascript:alert(1)', page, false), false);
  // An invalid escape fails closed instead of throwing (a throw in will-navigate would let the navigation through).
  assert.equal(isAppPageUrl('file:///C:/Users/team/x%E0.html', page, false), false);
  assert.equal(isAppPageUrl('file:///C:/Users/team/x%ED%A0%80.html', page, false), false);
  assert.equal(isAppPageUrl('http://localhost:5173/', 'http://localhost:5173', true), true);
  assert.equal(isAppPageUrl('http://localhost:5173/src/x', 'http://localhost:5173', true), true);
  assert.equal(isAppPageUrl('https://attacker.example/', 'http://localhost:5173', true), false);
});

test('resolveLocalPath: follows local links, refuses missing files and links to a share', async (t) => {
  // Resolved first: on macOS the temp folder is under /var, a link to /private/var, and resolveLocalPath follows it.
  // (fs.realpathSync resolves links the same way and, like resolveLocalPath, keeps Windows short names as they are.)
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-localurl-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const real = path.join(tmp, 'real');
  fs.mkdirSync(real);
  fs.writeFileSync(path.join(real, 'a.png'), 'x');
  assert.equal(await resolveLocalPath(path.join(real, 'a.png')), path.join(real, 'a.png'));
  assert.equal(await resolveLocalPath(path.join(real, 'missing.png')), null);
  assert.equal(await resolveLocalPath('\\\\attacker.example\\share\\x.png', 'win32'), null);
  // A junction (no special rights on Windows) or a directory symlink elsewhere, to a local folder: followed.
  const linkDir = path.join(tmp, 'docs');
  fs.symlinkSync(real, linkDir, 'junction');
  const viaLink = await resolveLocalPath(path.join(linkDir, 'a.png'));
  assert.equal(viaLink && path.normalize(viaLink).toLowerCase(), path.join(real, 'a.png').toLowerCase());
  // A link to a share: refused before anything opens it.  Creating one may need Developer Mode on Windows.
  const uncLink = path.join(tmp, 'logo.png');
  const target = process.platform === 'win32' ? '\\\\attacker.invalid\\share\\x.png' : '//attacker.invalid/share/x.png';
  try {
    fs.symlinkSync(target, uncLink, 'file');
  } catch {
    t.diagnostic('symbolic links to a share cannot be created here; that case is not run');
    return;
  }
  assert.equal(await resolveLocalPath(uncLink), null);
});

test('isLocalDrivePath: drive paths on Windows, / (not //) elsewhere', () => {
  assert.equal(isLocalDrivePath('C:\\team\\docs\\a.png', 'win32'), true);
  assert.equal(isLocalDrivePath('c:/team/a.png', 'win32'), true);
  assert.equal(isLocalDrivePath('\\\\attacker.example\\share\\x.png', 'win32'), false);
  assert.equal(isLocalDrivePath('//attacker.example/share/x.png', 'win32'), false);
  assert.equal(isLocalDrivePath('\\\\?\\C:\\x.png', 'win32'), false);
  assert.equal(isLocalDrivePath('/home/team/a.png', 'linux'), true);
  assert.equal(isLocalDrivePath('//host/share/a.png', 'linux'), false);
  assert.equal(isLocalDrivePath('relative/a.png', 'darwin'), false);
});

test('isAllowedPdfUrl: local file URLs, data:, and http(s) only', () => {
  assert.equal(isAllowedPdfUrl('file:///C:/Users/team/AppData/Local/Temp/kinetic-pdf-1.html', 'win32'), true);
  assert.equal(isAllowedPdfUrl('file:///C:/team/docs/img%20one.png', 'win32'), true);
  assert.equal(isAllowedPdfUrl('file:////attacker.example/share/x.png', 'win32'), false);
  assert.equal(isAllowedPdfUrl('file://attacker.example/share/x.png', 'win32'), false);
  assert.equal(isAllowedPdfUrl('file:///%5C%5Cattacker.example%5Cshare%5Cx.png', 'win32'), false);
  assert.equal(isAllowedPdfUrl('data:image/png;base64,AAAA', 'win32'), true);
  assert.equal(isAllowedPdfUrl('https://example.com/a.png', 'win32'), true);
  assert.equal(isAllowedPdfUrl('ftp://example.com/a.png', 'win32'), false);
  assert.equal(isAllowedPdfUrl('not a url', 'win32'), false);
  assert.equal(isAllowedPdfUrl('file:///tmp/kinetic-pdf-1.html', 'linux'), true);
  assert.equal(isAllowedPdfUrl('file:////host/share/x.png', 'linux'), false);
});
