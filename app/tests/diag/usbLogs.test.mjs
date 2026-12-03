// The USB log pull rules (shared/ipc.ts): which device folders adb.listFiles may list, which files adb.pullLog may
// pull, which files the USB panel offers, and the laptop names of pulled copies.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  USB_LOG_DIRS,
  isDeviceLogDir,
  isDevicePullPath,
  usbCandidates,
  usbDeviceFolder,
  usbFileKind,
  usbLocalName,
} from '../../shared/ipc.ts';
import { parseLsLong } from '../../electron/lib/parse.ts';

test('the panel lists only allowed folders', () => {
  for (const d of USB_LOG_DIRS) assert.ok(isDeviceLogDir(d), d);
  assert.ok(isDeviceLogDir('/sdcard/FIRST/My Logs/'));
  for (const bad of [
    '/sdcard',
    '/data/local/tmp/',
    '/sdcard/../data/',
    '/sdcard/FIRST/..',
    "/sdcard/x'; rm -rf /sdcard; '",
    '/sdcard/$(reboot)/',
    '/sdcard/a;b/',
    '/sdcard/a`b`/',
    '/sdcard/a\nb/',
    'sdcard/FIRST/',
    42,
    null,
  ]) {
    assert.equal(isDeviceLogDir(bad), false, String(bad));
  }
});

test('pullLog takes files under /sdcard/ only, never a folder or a way out', () => {
  assert.ok(isDevicePullPath('/sdcard/robotControllerLog.txt'));
  assert.ok(isDevicePullPath('/sdcard/FIRST/matchlogs/Match Q12 (2).txt'));
  for (const bad of [
    '/sdcard/',
    '/sdcard/FIRST/',
    '/sdcard/../data/system/packages.xml',
    '/sdcard/FIRST/../../etc/hosts',
    '/data/anr/traces.txt',
    '-a /sdcard/x',
    '/sdcard/a\\b.txt',
    '/sdcard/a\u0000b.txt',
    '/sdcard/a\nb.txt',
    `/sdcard/${'x'.repeat(400)}`,
    undefined,
  ]) {
    assert.equal(isDevicePullPath(bad), false, String(bad));
  }
});

test('candidate kinds: logs at the top and in FIRST, every match log, configuration XML in FIRST', () => {
  assert.equal(usbFileKind('/sdcard/robotControllerLog.txt'), 'log');
  assert.equal(usbFileKind('/sdcard/driverStationLog.txt'), 'log');
  assert.equal(usbFileKind('/sdcard/robotControllerLog.txt.1'), 'log');
  assert.equal(usbFileKind('/sdcard/FIRST/robotControllerLog.txt'), 'log');
  assert.equal(usbFileKind('/sdcard/FIRST/matchlogs/Match-Q3.txt'), 'match');
  assert.equal(usbFileKind('/sdcard/FIRST/matchlogs/anything.bin'), 'match');
  assert.equal(usbFileKind('/sdcard/FIRST/robot.xml'), 'config');
  assert.equal(usbFileKind('/sdcard/robot.xml'), null, 'XML outside FIRST is not a configuration');
  assert.equal(usbFileKind('/sdcard/notes.txt'), null);
  assert.equal(usbFileKind('/sdcard/FIRST/notes.txt'), null);
  assert.equal(usbFileKind('/sdcard/Download/robotControllerLog.txt'), null);
  assert.equal(usbFileKind('/sdcard/FIRST/matchlogs/old/Match-Q1.txt'), null, 'one level only');
});

test('usbCandidates on parsed ls output: filtered, de-duplicated, and ordered', () => {
  const now = new Date(2026, 11, 2, 12, 0);
  const top = parseLsLong(
    [
      'total 9',
      'drwxrwx--x 4 root sdcard_rw     4096 2026-12-01 09:00 FIRST',
      '-rw-rw---- 1 root sdcard_rw  1048576 2026-12-02 10:30 robotControllerLog.txt',
      '-rw-rw---- 1 root sdcard_rw   812000 2026-12-01 10:30 robotControllerLog.txt.1',
      '-rw-rw---- 1 root sdcard_rw    40000 2026-12-02 11:00 driverStationLog.txt',
      '-rw-rw---- 1 root sdcard_rw       10 2026-12-02 11:00 notes.txt',
    ].join('\n'),
    { dir: '/sdcard/', now },
  );
  const first = parseLsLong(
    [
      '-rw-rw---- 1 root sdcard_rw     2345 2026-11-20 08:00 robot.xml',
      '-rw-rw---- 1 root sdcard_rw     1345 2026-11-21 08:00 Arm test.xml',
      'lrwxrwxrwx 1 root root            10 2026-11-21 08:00 link.xml -> robot.xml',
    ].join('\n'),
    { dir: '/sdcard/FIRST/', now },
  );
  const matches = parseLsLong(
    ['-rw-rw---- 1 root sdcard_rw 81234 2026-12-01 15:00 Match Q3.txt', '-rw-rw---- 1 root sdcard_rw 61234 2026-12-02 09:00 Match Q12.txt'].join('\n'),
    { dir: '/sdcard/FIRST/matchlogs/', now },
  );
  const got = usbCandidates([...top, ...first, ...matches, ...top]);
  assert.deepEqual(
    got.map((f) => [f.kind, f.path]),
    [
      ['log', '/sdcard/driverStationLog.txt'],
      ['log', '/sdcard/robotControllerLog.txt'],
      ['log', '/sdcard/robotControllerLog.txt.1'],
      ['match', '/sdcard/FIRST/matchlogs/Match Q12.txt'],
      ['match', '/sdcard/FIRST/matchlogs/Match Q3.txt'],
      ['config', '/sdcard/FIRST/Arm test.xml'],
      ['config', '/sdcard/FIRST/robot.xml'],
    ],
  );
  for (const f of got) assert.ok(isDevicePullPath(f.path), f.path);
});

test('laptop folder and file names are safe on every OS', () => {
  assert.equal(usbDeviceFolder('1234ABCD'), '1234ABCD');
  assert.equal(usbDeviceFolder('192.168.43.1:5555'), '192.168.43.1_5555');
  assert.equal(usbDeviceFolder('adb-123._adb-tls-connect._tcp'), 'adb-123._adb-tls-connect._tcp');
  assert.equal(usbDeviceFolder(''), 'device');
  assert.equal(usbDeviceFolder(undefined), 'device');
  assert.equal(usbDeviceFolder('..'), 'device');
  assert.equal(usbDeviceFolder('../../x'), '.._.._x');

  assert.equal(usbLocalName('/sdcard/robotControllerLog.txt'), 'robotControllerLog.txt');
  assert.equal(usbLocalName('/sdcard/FIRST/matchlogs/Match Q12 (2).txt'), 'Match Q12 (2).txt');
  assert.equal(usbLocalName('/sdcard/FIRST/matchlogs/Q1 12:30:05?.txt'), 'Q1 12_30_05_.txt');
  assert.equal(usbLocalName('/sdcard/FIRST/name. '), 'name');
  assert.equal(usbLocalName('/sdcard/FIRST/con.txt'), '_con.txt');
  assert.equal(usbLocalName('/sdcard/FIRST/NUL'), '_NUL');
  assert.equal(usbLocalName('/sdcard/FIRST/...'), 'file.txt');
  assert.ok(!usbLocalName('/sdcard/a/b/c.txt').includes('/'));
});
