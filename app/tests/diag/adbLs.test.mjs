// parseLsLong: `ls -l` output from Android devices (toybox on Control Hubs and Driver Hubs, older toolbox, busybox-style
// dates) on synthetic lines.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLsLong } from '../../electron/lib/parse.ts';

const local = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();
const NOW = new Date(2026, 11, 2, 12, 0); // Dec 2, 2026, noon

test('toybox lines: sizes, dates, and the folder joined into the path', () => {
  const text = [
    'total 2104',
    '-rw-rw---- 1 root sdcard_rw  1048576 2024-01-15 10:30 robotControllerLog.txt',
    '-rw-rw---- 1 root sdcard_rw      812 2024-01-15 09:05 robotControllerLog.txt.1',
    '-rw-rw---- 1 root sdcard_rw        0 2023-12-31 23:59 empty.xml',
  ].join('\n');
  assert.deepEqual(parseLsLong(text, { dir: '/sdcard/', now: NOW }), [
    { path: '/sdcard/robotControllerLog.txt', name: 'robotControllerLog.txt', size: 1048576, modified: local(2024, 1, 15, 10, 30) },
    { path: '/sdcard/robotControllerLog.txt.1', name: 'robotControllerLog.txt.1', size: 812, modified: local(2024, 1, 15, 9, 5) },
    { path: '/sdcard/empty.xml', name: 'empty.xml', size: 0, modified: local(2023, 12, 31, 23, 59) },
  ]);
});

test('names with spaces, leading dashes, and dates inside the name', () => {
  const text = [
    '-rw-rw---- 1 u0_a123 sdcard_rw 4096 2025-03-02 14:07 Match Log 2025-03-02 10:00 Q12.txt',
    '-rw-rw---- 1 u0_a123 sdcard_rw   77 2025-03-02 14:08 -odd name-  ',
  ].join('\n');
  const out = parseLsLong(text, { dir: '/sdcard/FIRST/matchlogs', now: NOW });
  assert.equal(out.length, 2);
  assert.equal(out[0].name, 'Match Log 2025-03-02 10:00 Q12.txt');
  assert.equal(out[0].path, '/sdcard/FIRST/matchlogs/Match Log 2025-03-02 10:00 Q12.txt');
  assert.equal(out[0].size, 4096);
  assert.equal(out[0].modified, local(2025, 3, 2, 14, 7));
  assert.equal(out[1].name, '-odd name-  ');
  assert.equal(out[1].size, 77);
});

test('directories, symlinks, devices, totals, and errors are skipped', () => {
  const text = [
    'total 48',
    'drwxrwx--x 4 root sdcard_rw 3488 2024-02-01 08:00 FIRST',
    'drwxrwx--x 2 root sdcard_rw 3488 2024-02-01 08:00 Name With Spaces',
    'lrwxrwxrwx 1 root root        21 2024-02-01 08:00 sdcard -> /storage/self/primary',
    'crw-rw-rw- 1 root root    1,   3 2024-02-01 08:00 null',
    'prw-r--r-- 1 root root         0 2024-02-01 08:00 fifo',
    "ls: /sdcard/FIRST/matchlogs: No such file or directory",
    'ls: /data: Permission denied',
    '-rw-rw---- 1 root sdcard_rw 10 2024-02-01 08:00 keep.txt',
  ].join('\n');
  assert.deepEqual(
    parseLsLong(text, { dir: '/sdcard', now: NOW }).map((e) => e.path),
    ['/sdcard/keep.txt'],
  );
});

test('dates without a year resolve against now; dates with a year and no time are midnight', () => {
  const text = [
    '-rw-r--r-- 1 root root 100 Nov 30 18:45 recent.txt', // this year
    '-rw-r--r-- 1 root root 200 Dec 25 09:00 last-year.txt', // would be 23 days ahead, so last year
    '-rw-r--r-- 1 root root 300 Dec  3 08:00 tomorrow.txt', // within a day of now (clock skew): this year
    '-rw-r--r-- 1 root root 400 Jan 15  2023 old.txt',
    '-rw-r--r-- 1 root root 500 Feb 29 07:00 leap.txt', // 2026 has no Feb 29: the latest leap year, 2024
  ].join('\n');
  const out = parseLsLong(text, { now: NOW });
  assert.deepEqual(out.map((e) => [e.name, e.size, e.modified]), [
    ['recent.txt', 100, local(2026, 11, 30, 18, 45)],
    ['last-year.txt', 200, local(2025, 12, 25, 9, 0)],
    ['tomorrow.txt', 300, local(2026, 12, 3, 8, 0)],
    ['old.txt', 400, local(2023, 1, 15)],
    ['leap.txt', 500, local(2024, 2, 29, 7, 0)],
  ]);
  // Without a folder the path is the bare name.
  assert.equal(out[0].path, 'recent.txt');
});

test('now may be a number, and a new year rolls December back', () => {
  const jan2 = new Date(2027, 0, 2, 9, 0).getTime();
  const [e] = parseLsLong('-rw-r--r-- 1 root root 1 Dec 31 23:00 nye.txt', { now: jan2 });
  assert.equal(e.modified, local(2026, 12, 31, 23, 0));
});

test('older toolbox (no link count), numeric owners, CRLF, seconds, and full-time offsets', () => {
  const text = [
    '-rw-rw---- root     sdcard_rw    12345 2015-01-15 10:30 toolbox.txt',
    '-rw-rw---- 1 0 1015 54321 2024-06-01 07:08 numeric.txt',
    '-rw-rw---- 1 root sdcard_rw 9 2024-06-01 07:08:09 seconds.txt',
    '-rw-rw---- 1 root sdcard_rw 8 2024-06-01 07:08:09.123456789 +0000 utc.txt',
    '-rw-rw---- 1 root sdcard_rw 7 2024-06-01 07:08:09.000000000 -0500 cdt.txt',
  ].join('\r\n') + '\r\n';
  const out = parseLsLong(text, { dir: '/sdcard', now: NOW });
  assert.deepEqual(out.map((e) => e.name), ['toolbox.txt', 'numeric.txt', 'seconds.txt', 'utc.txt', 'cdt.txt']);
  assert.equal(out[0].size, 12345);
  assert.equal(out[0].modified, local(2015, 1, 15, 10, 30));
  assert.equal(out[1].size, 54321);
  assert.equal(out[2].modified, local(2024, 6, 1, 7, 8, 9));
  assert.equal(out[3].modified, Date.UTC(2024, 5, 1, 7, 8, 9));
  assert.equal(out[4].modified, Date.UTC(2024, 5, 1, 12, 8, 9));
});

test('folder headers set the path; absolute names stand alone; bad dates are skipped', () => {
  const text = [
    '/sdcard/FIRST:',
    'total 8',
    '-rw-rw---- 1 root sdcard_rw 3 2024-02-01 08:00 a.xml',
    '',
    '/sdcard/FIRST/matchlogs:',
    '-rw-rw---- 1 root sdcard_rw 4 2024-02-01 08:00 b.txt',
    '-rw-rw---- 1 root sdcard_rw 5 2024-02-30 08:00 bad-day.txt',
    '-rw-rw---- 1 root sdcard_rw 6 2024-13-01 08:00 bad-month.txt',
    '-rw-rw---- 1 root sdcard_rw 7 Foo 12 08:00 bad-name.txt',
    '-rw-rw---- 1 root sdcard_rw 8 2024-02-01 08:00 /sdcard/robotControllerLog.txt',
  ].join('\n');
  assert.deepEqual(parseLsLong(text, { dir: '/ignored', now: NOW }).map((e) => e.path), [
    '/sdcard/FIRST/a.xml',
    '/sdcard/FIRST/matchlogs/b.txt',
    '/sdcard/robotControllerLog.txt',
  ]);
});

test('empty and junk input give no files', () => {
  assert.deepEqual(parseLsLong(''), []);
  assert.deepEqual(parseLsLong('\n\r\n  \n'), []);
  assert.deepEqual(parseLsLong('error: no devices/emulators found'), []);
  assert.deepEqual(parseLsLong('-rw-rw---- 1 root sdcard_rw 12 2024-02-01 08:00 '), []);
});
