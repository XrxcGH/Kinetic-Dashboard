// Unit tests for the pure main-process helpers: zip reader, robot-code folder layout, git/adb parsers, JDK ranking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readZip, safeEntryPath } from '../electron/lib/zip.ts';
import { writeZip } from './helpers/zip.mjs';
import { projectPathForZipEntry, robotCodeFolderName } from '../electron/lib/robotCode.ts';
import { parseDevices, parseStatus, sortJdks } from '../electron/lib/parse.ts';

test('zip round trip (deflate) and directory entries', () => {
  const big = 'x'.repeat(10000) + 'end';
  const buf = writeZip([
    { name: 'TeamCode/src/main/java/A.java', data: 'class A {}\r\n' },
    { name: 'build.json', data: '{"commit":"abc"}' },
    { name: 'big.txt', data: big },
  ]);
  const entries = readZip(buf);
  assert.deepEqual(entries.map((e) => e.name), ['TeamCode/src/main/java/A.java', 'build.json', 'big.txt']);
  assert.equal(entries[0].read().toString(), 'class A {}\r\n');
  assert.equal(entries[2].read().toString(), big);
  assert.equal(entries[2].size, big.length);
  assert.throws(() => readZip(Buffer.from('not a zip at all, definitely not')), /Not a zip/);
});

test('zip-slip protection', () => {
  assert.equal(safeEntryPath('../evil.txt'), null);
  assert.equal(safeEntryPath('a/../../evil.txt'), null);
  assert.equal(safeEntryPath('/etc/passwd'), null);
  assert.equal(safeEntryPath('C:/Windows/x'), null);
  assert.equal(safeEntryPath('./a//b.txt'), 'a/b.txt');
});

test('robot code folder name', () => {
  const name = robotCodeFolderName({ branch: 'feature/limelight', commit: '0123456789abcdef', time: '2026-11-29T14:05:00', dirty: true });
  assert.equal(name, 'robot-code-feature-limelight-0123456-dirty-20261129-1405');
  assert.match(robotCodeFolderName(null, new Date(2026, 0, 2, 3, 4)), /^robot-code-unknown-unknown-20260102-0304$/);
});

test('zip entry layout is normalized to a project layout', () => {
  const tc = ['TeamCode/src/main/java/A.java', 'build.json'];
  assert.equal(projectPathForZipEntry('TeamCode/src/main/java/A.java', tc), 'TeamCode/src/main/java/A.java');
  assert.equal(projectPathForZipEntry('build.json', tc), 'build.json');
  const sm = ['src/main/java/A.java', 'src/main/AndroidManifest.xml', 'build.json'];
  assert.equal(projectPathForZipEntry('src/main/java/A.java', sm), 'TeamCode/src/main/java/A.java');
  const inner = ['java/org/A.java', 'AndroidManifest.xml', 'res/raw/x.txt', 'build.json'];
  assert.equal(projectPathForZipEntry('java/org/A.java', inner), 'TeamCode/src/main/java/org/A.java');
  assert.equal(projectPathForZipEntry('AndroidManifest.xml', inner), 'TeamCode/src/main/AndroidManifest.xml');
  assert.equal(projectPathForZipEntry('build.json', inner), 'build.json');
});

test('git status parser', () => {
  const z = '## kinetic-dashboard...origin/kinetic-dashboard [ahead 2, behind 1]\0 M TeamCode/A.java\0?? docs/new file.md\0R  new.java\0old.java\0';
  const s = parseStatus(z);
  assert.equal(s.branch, 'kinetic-dashboard');
  assert.equal(s.upstream, 'origin/kinetic-dashboard');
  assert.equal(s.ahead, 2);
  assert.equal(s.behind, 1);
  assert.deepEqual(s.files, ['TeamCode/A.java', 'docs/new file.md', 'new.java']);
  assert.equal(parseStatus('## main\0').branch, 'main');
  assert.equal(parseStatus('## No commits yet on main\0').branch, 'main');
  assert.equal(parseStatus('## HEAD (no branch)\0').branch, '(detached)');
});

test('adb devices parser', () => {
  const text = [
    'List of devices attached',
    '192.168.43.1:5555      device product:rev_ch model:REV_Control_Hub device:ch transport_id:3',
    'ABC123                 unauthorized usb:1-4 transport_id:2',
    '',
  ].join('\r\n');
  assert.deepEqual(parseDevices(text), [
    { serial: '192.168.43.1:5555', state: 'device', model: 'REV Control Hub', transport: 'wifi' },
    { serial: 'ABC123', state: 'unauthorized', model: undefined, transport: 'usb' },
  ]);
});

test('adb devices parser: the model version keeps its dot', () => {
  const text = 'XYZ789                 device usb:1-2 product:ch model:Control_Hub_v1_0 device:ch transport_id:4';
  assert.deepEqual(parseDevices(text), [{ serial: 'XYZ789', state: 'device', model: 'Control Hub v1.0', transport: 'usb' }]);
});

test('JDK ranking: 17 first, vendor JDKs before Android Studio, then 21', () => {
  const list = sortJdks([
    { path: 'as', version: '21.0.6', major: 21, source: 'Android Studio' },
    { path: 'as17', version: '17.0.10', major: 17, source: 'Android Studio' },
    { path: 'ad21', version: '21.0.11', major: 21, source: 'Adoptium' },
    { path: 'ad17', version: '17.0.19', major: 17, source: 'Adoptium' },
    { path: 'ad25', version: '25.0.3', major: 25, source: 'Adoptium' },
    { path: 'j11', version: '11.0.2', major: 11, source: 'Oracle' },
  ]);
  assert.deepEqual(list.map((j) => j.path), ['ad17', 'as17', 'ad21', 'as', 'ad25', 'j11']);
});
