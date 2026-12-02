// Unit tests for electron/lib/revClient.ts (tools.detect and tools.openRevHardwareClient): the REV Hardware Client
// finder on Windows, macOS, and Linux, with an injected file system (no real install needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  findRevHardwareClient,
  isRevClientName,
  parseDesktopEntry,
  revClientGeneration,
  windowsLegacyPaths,
} from '../electron/lib/revClient.ts';

/**
 * A fake RevProbeEnv.  `files` lists every file (absolute paths, in the platform's style); folders are implied by
 * their files.  `text` maps a file to its contents, `bins` maps a PATH name to its path.
 */
function fakeEnv(platform, { files = [], text = {}, bins = {}, env = {}, home } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const norm = (x) => (platform === 'win32' ? p.normalize(x).toLowerCase() : p.normalize(x));
  const fileSet = new Set(files.map(norm));
  const children = new Map(); // folder → Set of entry names (original case)
  for (const f of files) {
    let cur = f;
    for (;;) {
      const dir = p.dirname(cur);
      if (dir === cur) break;
      const key = norm(dir);
      if (!children.has(key)) children.set(key, new Set());
      children.get(key).add(p.basename(cur));
      cur = dir;
    }
  }
  return {
    platform,
    env,
    home: home ?? (platform === 'win32' ? 'C:\\Users\\team' : platform === 'darwin' ? '/Users/team' : '/home/team'),
    exists: (x) => fileSet.has(norm(x)) || children.has(norm(x)),
    listDir: (x) => [...(children.get(norm(x)) ?? [])],
    which: (name) => bins[name] ?? null,
    readText: (x) => text[x] ?? null,
  };
}

const WIN_ENV = {
  LOCALAPPDATA: 'C:\\Users\\team\\AppData\\Local',
  APPDATA: 'C:\\Users\\team\\AppData\\Roaming',
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  ProgramData: 'C:\\ProgramData',
};

test('names and generations', () => {
  assert.ok(isRevClientName('REV Hardware Client.exe'));
  assert.ok(isRevClientName('rev-hardware-client-2'));
  assert.ok(isRevClientName('REV_Hardware_Client'));
  assert.ok(!isRevClientName('REV Robotics'));
  assert.equal(revClientGeneration('REV Hardware Client.exe'), 1);
  assert.equal(revClientGeneration('REV Hardware Client 2.exe'), 2);
  assert.equal(revClientGeneration('REV Hardware Client 2.lnk'), 2);
  assert.equal(revClientGeneration('rev-hardware-client-2'), 2);
  assert.equal(revClientGeneration('REV-Hardware-Client-2.0.1.AppImage'), 2);
  assert.equal(revClientGeneration('REV-Hardware-Client-1.6.2.AppImage'), 1);
  assert.equal(revClientGeneration('REV Hardware Client v3'), 2);
  // An architecture tag is not a version.
  assert.equal(revClientGeneration('REV Hardware Client (x64).exe'), 1);
  assert.equal(revClientGeneration('REV_Hardware_Client_win32'), 1);
  assert.equal(revClientGeneration('REV Hardware Client 1.6.0 (x64)'), 1);
  assert.equal(revClientGeneration('Something else 2'), 1);
});

test('Windows: each of the five legacy RHC1 paths', () => {
  const paths = windowsLegacyPaths(fakeEnv('win32', { env: WIN_ENV }));
  assert.equal(paths.length, 5);
  for (const p of paths) {
    const found = findRevHardwareClient(fakeEnv('win32', { env: WIN_ENV, files: [p] }));
    assert.deepEqual(found, { path: p, generation: 1, launch: 'open' }, p);
  }
});

test('Windows: legacy paths use defaults when the environment variables are missing', () => {
  const p = 'C:\\Users\\team\\AppData\\Local\\Programs\\rev-hardware-client\\REV Hardware Client.exe';
  const found = findRevHardwareClient(fakeEnv('win32', { env: {}, files: [p] }));
  assert.equal(found?.path, p);
});

test('Windows: RHC2 by name in the Programs folder', () => {
  const p = 'C:\\Users\\team\\AppData\\Local\\Programs\\REV Hardware Client 2\\REV Hardware Client 2.exe';
  const found = findRevHardwareClient(
    fakeEnv('win32', { env: WIN_ENV, files: [p, 'C:\\Users\\team\\AppData\\Local\\Programs\\REV Hardware Client 2\\Uninstall REV Hardware Client 2.exe'] }),
  );
  assert.deepEqual(found, { path: p, generation: 2, launch: 'open' });
});

test('Windows: RHC2 folder with an exe of another name, under Program Files and a vendor folder', () => {
  const a = 'C:\\Program Files\\REV Hardware Client 2\\rhc2.exe';
  assert.deepEqual(findRevHardwareClient(fakeEnv('win32', { env: WIN_ENV, files: [a] })), { path: a, generation: 2, launch: 'open' });
  const b = 'C:\\Program Files (x86)\\REV Robotics\\REV Hardware Client 2\\REV Hardware Client.exe';
  assert.deepEqual(findRevHardwareClient(fakeEnv('win32', { env: WIN_ENV, files: [b] })), { path: b, generation: 2, launch: 'open' });
});

test('Windows: RHC2 by Start-menu shortcut (user and all-users menus, and one folder down)', () => {
  const user = 'C:\\Users\\team\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\REV Hardware Client 2.lnk';
  assert.deepEqual(findRevHardwareClient(fakeEnv('win32', { env: WIN_ENV, files: [user] })), { path: user, generation: 2, launch: 'open' });
  const all = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\REV Robotics\\REV Hardware Client 2.lnk';
  assert.deepEqual(findRevHardwareClient(fakeEnv('win32', { env: WIN_ENV, files: [all] })), { path: all, generation: 2, launch: 'open' });
});

test('Windows: an uninstaller shortcut is not the client', () => {
  const u = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Uninstall REV Hardware Client 2.lnk';
  assert.equal(findRevHardwareClient(fakeEnv('win32', { env: WIN_ENV, files: [u] })), null);
});

test('Windows: RHC2 is preferred over RHC1', () => {
  const rhc1 = 'C:\\Program Files\\REV Robotics\\REV Hardware Client\\REV Hardware Client.exe';
  const rhc2 = 'C:\\Users\\team\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\REV Hardware Client 2.lnk';
  const found = findRevHardwareClient(fakeEnv('win32', { env: WIN_ENV, files: [rhc1, rhc2] }));
  assert.equal(found?.path, rhc2);
  assert.equal(found?.generation, 2);
});

test('Windows: RHC1 alone stays generation 1 (found once, not twice)', () => {
  const rhc1 = 'C:\\Users\\team\\AppData\\Local\\Programs\\REV Hardware Client\\REV Hardware Client.exe';
  const found = findRevHardwareClient(fakeEnv('win32', { env: WIN_ENV, files: [rhc1] }));
  assert.deepEqual(found, { path: rhc1, generation: 1, launch: 'open' });
});

test('macOS: RHC2 and RHC1 apps in /Applications and ~/Applications', () => {
  const rhc1 = '/Applications/REV Hardware Client.app/Contents/Info.plist';
  const rhc2 = '/Users/team/Applications/REV Hardware Client 2.app/Contents/Info.plist';
  assert.deepEqual(findRevHardwareClient(fakeEnv('darwin', { files: [rhc1] })), {
    path: '/Applications/REV Hardware Client.app',
    generation: 1,
    launch: 'open',
  });
  assert.deepEqual(findRevHardwareClient(fakeEnv('darwin', { files: [rhc1, rhc2] })), {
    path: '/Users/team/Applications/REV Hardware Client 2.app',
    generation: 2,
    launch: 'open',
  });
  assert.equal(findRevHardwareClient(fakeEnv('darwin', { files: ['/Applications/Not REV Hardware Client.app/x'] })), null);
});

test('Linux: which', () => {
  assert.deepEqual(findRevHardwareClient(fakeEnv('linux', { bins: { 'rev-hardware-client-2': '/usr/bin/rev-hardware-client-2' } })), {
    path: '/usr/bin/rev-hardware-client-2',
    generation: 2,
    launch: 'exec',
  });
  assert.deepEqual(findRevHardwareClient(fakeEnv('linux', { bins: { 'rev-hardware-client': '/usr/local/bin/rev-hardware-client' } })), {
    path: '/usr/local/bin/rev-hardware-client',
    generation: 1,
    launch: 'exec',
  });
});

test('Linux: .desktop file Exec (first token, quoted or not)', () => {
  const f = '/home/team/.local/share/applications/rhc.desktop';
  const text = {
    [f]: '[Desktop Entry]\nType=Application\nName=REV Hardware Client 2\nName[de]=REV Hardware Client 2\nExec="/opt/REV Hardware Client 2/rev-hardware-client" %U\n[Desktop Action New]\nExec=/wrong\n',
  };
  const prog = '/opt/REV Hardware Client 2/rev-hardware-client';
  assert.deepEqual(findRevHardwareClient(fakeEnv('linux', { files: [f, prog], text })), { path: prog, generation: 2, launch: 'exec' });
  // A stale entry (the program was uninstalled) is skipped.
  assert.equal(findRevHardwareClient(fakeEnv('linux', { files: [f], text })), null);
  const g = '/usr/share/applications/other.desktop';
  const plain = { [g]: '[Desktop Entry]\nName=Some editor\nExec=/usr/bin/editor %F\n' };
  assert.equal(findRevHardwareClient(fakeEnv('linux', { files: [g], text: plain })), null);
});

test('Linux: .desktop file with a bare Exec name resolves it on PATH', () => {
  const f = '/usr/share/applications/rev.desktop';
  const text = { [f]: '[Desktop Entry]\nName=REV Hardware Client 2\nExec=rhc2 %U\n' };
  assert.deepEqual(findRevHardwareClient(fakeEnv('linux', { files: [f], text, bins: { rhc2: '/usr/bin/rhc2' } })), {
    path: '/usr/bin/rhc2',
    generation: 2,
    launch: 'exec',
  });
  assert.equal(findRevHardwareClient(fakeEnv('linux', { files: [f], text })), null);
});

test('Linux: AppImage in ~/Applications', () => {
  const a = '/home/team/Applications/REV-Hardware-Client-2.0.0.AppImage';
  assert.deepEqual(findRevHardwareClient(fakeEnv('linux', { files: [a] })), { path: a, generation: 2, launch: 'exec' });
});

test('Linux: RHC2 is preferred over RHC1', () => {
  const a = '/home/team/Applications/REV-Hardware-Client-2.0.0.AppImage';
  const found = findRevHardwareClient(fakeEnv('linux', { files: [a], bins: { 'rev-hardware-client': '/usr/bin/rev-hardware-client' } }));
  assert.equal(found?.path, a);
});

test('parseDesktopEntry', () => {
  assert.deepEqual(parseDesktopEntry('[Desktop Entry]\r\nName=REV Hardware Client\r\nExec=rev-hardware-client --no-sandbox %U\r\n'), {
    name: 'REV Hardware Client',
    exec: 'rev-hardware-client',
  });
  assert.deepEqual(parseDesktopEntry('Name=Outside a group\n'), { name: null, exec: null });
});

test('none installed, on every OS', () => {
  for (const os of ['win32', 'darwin', 'linux']) assert.equal(findRevHardwareClient(fakeEnv(os, { env: os === 'win32' ? WIN_ENV : {} })), null, os);
  assert.equal(findRevHardwareClient(fakeEnv('freebsd', { bins: { 'rev-hardware-client': '/usr/bin/x' } })), null);
});
