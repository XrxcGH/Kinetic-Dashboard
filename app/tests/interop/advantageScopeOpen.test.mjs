// "Open in AdvantageScope": the decision with fakes (open when AdvantageScope is
// found and the OS opens the file; otherwise show the file in its folder), the WPILOG it writes (every topic and mark,
// poses in meters), the temporary file name, fs.writeTemp's name rules and folder, and the AdvantageScope finder on
// Windows, macOS, and Linux with an injected file system.  Nothing here launches, downloads, or installs anything.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  advantageScopeFileName,
  advantageScopeMessage,
  advantageScopeWpilog,
  openInAdvantageScope,
  WRITE_TEMP_MAX_BYTES,
} from '../../src/pages/logs/advantageScope.ts';
import { readWpilog } from '../../src/lib/wpilog.ts';
import { METERS_PER_INCH, WPILOG_MARKS_ENTRY } from '../../src/lib/wpilogMap.ts';
import { parseRecording } from '../../src/pages/logs/recording.ts';
import { findAdvantageScope, isAdvantageScopeName } from '../../electron/lib/advantageScope.ts';
import { removeTempRoot, TEMP_FOLDER, TEMP_NAME_MAX, tempFileName, tempFilePath, tempRoot } from '../../electron/lib/tempFiles.ts';

// ---------------------------------------------------------------- the decision, with fakes

/** Fake native calls that record what was called, in order. */
function fakeIo({ program = 'C:\\Programs\\AdvantageScope\\AdvantageScope.exe', openError = '', findThrows = false, openThrows = null, writeThrows = null } = {}) {
  const calls = [];
  return {
    calls,
    io: {
      writeTemp: async (name, bytes) => {
        calls.push(['writeTemp', name, bytes.byteLength]);
        if (writeThrows) throw new Error(writeThrows);
        return `C:\\Temp\\kinetic\\${name}`;
      },
      findAdvantageScope: async () => {
        calls.push(['findAdvantageScope']);
        if (findThrows) throw new Error('search failed');
        return program;
      },
      openPath: async (p) => {
        calls.push(['openPath', p]);
        if (openThrows) throw new Error(openThrows);
        return openError;
      },
      showItemInFolder: async (p) => {
        calls.push(['showItemInFolder', p]);
      },
    },
  };
}

const BYTES = new Uint8Array([1, 2, 3]);

test('found and opened: writes the temporary file, opens it, and never reveals it', async () => {
  const { io, calls } = fakeIo();
  const out = await openInAdvantageScope('C:\\Users\\team\\Kinetic\\recordings\\Match 3.jsonl', BYTES, io);
  assert.deepEqual(out, { kind: 'opened', file: 'C:\\Temp\\kinetic\\Match 3.wpilog', program: 'C:\\Programs\\AdvantageScope\\AdvantageScope.exe' });
  assert.deepEqual(calls, [
    ['writeTemp', 'Match 3.wpilog', 3],
    ['findAdvantageScope'],
    ['openPath', 'C:\\Temp\\kinetic\\Match 3.wpilog'],
  ]);
});

test('not found: reveals the file and never asks the OS to open it', async () => {
  const { io, calls } = fakeIo({ program: null });
  const out = await openInAdvantageScope('run.jsonl', BYTES, io);
  assert.deepEqual(out, { kind: 'revealed', file: 'C:\\Temp\\kinetic\\run.wpilog', reason: 'not-found' });
  assert.deepEqual(calls.map((c) => c[0]), ['writeTemp', 'findAdvantageScope', 'showItemInFolder']);
});

test('a search that fails counts as not found', async () => {
  const { io, calls } = fakeIo({ findThrows: true });
  const out = await openInAdvantageScope('run.jsonl', BYTES, io);
  assert.equal(out.kind, 'revealed');
  assert.equal(out.reason, 'not-found');
  assert.ok(!calls.some((c) => c[0] === 'openPath'));
});

test('the OS returns an error: reveals the file and keeps the error', async () => {
  const { io, calls } = fakeIo({ openError: 'No application is associated with the specified file.' });
  const out = await openInAdvantageScope('run.jsonl', BYTES, io);
  assert.deepEqual(out, {
    kind: 'revealed',
    file: 'C:\\Temp\\kinetic\\run.wpilog',
    reason: 'open-failed',
    error: 'No application is associated with the specified file.',
  });
  assert.deepEqual(calls.map((c) => c[0]), ['writeTemp', 'findAdvantageScope', 'openPath', 'showItemInFolder']);
});

test('the open call itself fails: reveals the file', async () => {
  const { io, calls } = fakeIo({ openThrows: 'Kinetic does not run programs or scripts' });
  const out = await openInAdvantageScope('run.jsonl', BYTES, io);
  assert.equal(out.kind, 'revealed');
  assert.equal(out.reason, 'open-failed');
  assert.equal(out.error, 'Kinetic does not run programs or scripts');
  assert.equal(calls.at(-1)[0], 'showItemInFolder');
});

test('a failed write throws and neither searches, opens, nor reveals', async () => {
  const { io, calls } = fakeIo({ writeThrows: 'disk full' });
  await assert.rejects(openInAdvantageScope('run.jsonl', BYTES, io), /disk full/);
  assert.deepEqual(calls.map((c) => c[0]), ['writeTemp']);
});

test('the open call fails over IPC: the error keeps no Electron prefix', async () => {
  const { io } = fakeIo({ openThrows: "Error invoking remote method 'shell.openPath': Error: path must be a string" });
  const out = await openInAdvantageScope('run.jsonl', BYTES, io);
  assert.equal(out.error, 'path must be a string');
});

test('bytes over the fs.writeTemp cap throw before anything is written', async () => {
  const { io, calls } = fakeIo();
  const big = { byteLength: WRITE_TEMP_MAX_BYTES + 1 };
  await assert.rejects(openInAdvantageScope('run.jsonl', big, io), /larger than 64 MB/);
  assert.deepEqual(calls, []);
});

test('messages: plain words, the recording named, the error kept', () => {
  const opened = advantageScopeMessage({ kind: 'opened', file: 'f', program: 'p' }, 'Match 3');
  assert.deepEqual(opened, { text: 'Opening Match 3 in AdvantageScope.', kind: 'ok' });
  const none = advantageScopeMessage({ kind: 'revealed', file: 'f', reason: 'not-found' }, 'Match 3');
  assert.equal(none.kind, 'info');
  assert.match(none.text, /^AdvantageScope was not found on this laptop, so the WPILOG file of Match 3 is shown in its folder\.$/);
  const failed = advantageScopeMessage({ kind: 'revealed', file: 'f', reason: 'open-failed', error: 'No program for this file. ' }, 'Match 3');
  assert.equal(failed.kind, 'warn');
  assert.equal(failed.text, 'AdvantageScope could not open Match 3 (No program for this file), so the WPILOG file is shown in its folder.');
  for (const m of [opened, none, failed]) assert.ok(!m.text.includes('!'), 'no exclamation points');
});

// ---------------------------------------------------------------- the temporary file name

test('file name: folder and extension dropped, unsafe characters replaced, .wpilog added', () => {
  assert.equal(advantageScopeFileName('C:\\rec\\Match 3.jsonl'), 'Match 3.wpilog');
  assert.equal(advantageScopeFileName('/home/team/rec/run.WPILOG'), 'run.wpilog');
  assert.equal(advantageScopeFileName('a:b*c?"d<e>f|g.jsonl'), 'a-b-c--d-e-f-g.wpilog');
  assert.equal(advantageScopeFileName('ends with dots...'), 'ends with dots.wpilog');
  assert.equal(advantageScopeFileName(''), 'recording.wpilog');
  assert.equal(advantageScopeFileName('.jsonl'), 'recording.wpilog');
  assert.equal(advantageScopeFileName('NUL.jsonl'), 'recording-NUL.wpilog');
  const long = advantageScopeFileName(`${'x'.repeat(300)}.jsonl`);
  assert.ok(long.length <= TEMP_NAME_MAX, 'fits fs.writeTemp');
  // Every name it makes passes the main process's own check.
  for (const n of ['C:\\rec\\Match 3.jsonl', 'a:b*c?"d<e>f|g.jsonl', 'x\u0001y.jsonl', '', `${'y'.repeat(300)}.jsonl`, 'nul']) {
    assert.doesNotThrow(() => tempFileName(advantageScopeFileName(n)), n);
  }
});

// ---------------------------------------------------------------- the WPILOG it writes

const TOPICS = [
  { name: 'Shooter/Velocity', type: 'double', writable: false },
  { name: 'Robot/Pose', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'ftc' } },
];

function recording() {
  const line = (o) => JSON.stringify(o);
  return parseRecording(
    'Match 3.jsonl',
    [
      line({ lt: 1000, m: { t: 'topics', topics: TOPICS } }),
      line({ lt: 1100, m: { t: 'values', ts: 1, v: { 'Shooter/Velocity': 1200, 'Robot/Pose': [72, 36, Math.PI / 2] } } }),
      line({ lt: 1200, mark: { kind: 'gain', label: 'kP 0.010 to 0.020' } }),
    ].join('\n'),
  );
}

test('the WPILOG holds every topic and mark, with poses in meters', () => {
  const rec = recording();
  const out = advantageScopeWpilog(rec);
  const file = readWpilog(out.bytes);
  const names = file.entries.map((e) => e.name);
  assert.ok(names.includes('/Shooter/Velocity'));
  assert.ok(names.includes('/Robot/Pose'));
  assert.equal(rec.marks.length, 1);
  assert.ok(names.includes(WPILOG_MARKS_ENTRY), 'marks as one string entry');
  const pose = file.entries.find((e) => e.name === '/Robot/Pose').records[0].value;
  assert.ok(Math.abs(pose[0] - 72 * METERS_PER_INCH) < 1e-9, 'x in meters');
  assert.ok(Math.abs(pose[1] - 36 * METERS_PER_INCH) < 1e-9, 'y in meters');
  assert.equal(JSON.parse(file.entries.find((e) => e.name === '/Robot/Pose').metadata).units, 'm');
});

// ---------------------------------------------------------------- fs.writeTemp's names and folder

test('fs.writeTemp names: plain file names only', () => {
  for (const ok of ['Match 3.wpilog', 'a-b_c.wpilog', 'x'.repeat(TEMP_NAME_MAX)]) assert.equal(tempFileName(ok), ok);
  for (const bad of ['', '.', '..', '../x.wpilog', 'a/b.wpilog', 'a\\b.wpilog', 'C:x.wpilog', 'x\u0000.wpilog', 'x.wpilog.', 'x ', 'con', 'NUL.wpilog', 'x'.repeat(TEMP_NAME_MAX + 1), 7, null]) {
    assert.throws(() => tempFileName(bad), undefined, JSON.stringify(bad));
  }
});

test('fs.writeTemp folder: one per data folder in os.tmpdir()/kinetic, so a copy of Kinetic removes only its own', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-ascope-test-'));
  try {
    const [a, b] = ['C:/data/a', 'C:/data/b'].map((data) => {
      const file = tempFilePath('run.wpilog', data, tmp);
      assert.equal(path.dirname(file), tempRoot(data, tmp));
      assert.equal(path.dirname(tempRoot(data, tmp)), path.join(tmp, TEMP_FOLDER));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'x');
      return file;
    });
    assert.notEqual(a, b);
    removeTempRoot('C:/data/b', tmp);
    assert.equal(fs.existsSync(b), false);
    assert.equal(fs.existsSync(a), true, 'the other copy still has its file');
    removeTempRoot('C:/data/a', tmp);
    assert.deepEqual(fs.readdirSync(tmp), [], 'the last one removes the shared folder too');
    assert.doesNotThrow(() => removeTempRoot('C:/data/a', tmp), 'a second removal is quiet');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- the finder, with a fake file system

/** A fake probe: `files` lists every file (folders are implied), `text` maps a file to its contents, `bins` PATH names. */
function fakeEnv(platform, { files = [], text = {}, bins = {}, env = {}, home } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const norm = (x) => (platform === 'win32' ? p.normalize(x).toLowerCase() : p.normalize(x));
  const fileSet = new Set(files.map(norm));
  const children = new Map();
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

test('names: AdvantageScope in its usual spellings', () => {
  for (const n of ['AdvantageScope', 'advantagescope', 'Advantage Scope', 'advantage-scope', 'AdvantageScope (WPILib).exe']) assert.ok(isAdvantageScopeName(n), n);
  for (const n of ['Advantage', 'Scope', 'REV Hardware Client']) assert.ok(!isAdvantageScopeName(n), n);
});

test('Windows: a per-user install, skipping the uninstaller', () => {
  const dir = 'C:\\Users\\team\\AppData\\Local\\Programs\\advantagescope';
  const env = fakeEnv('win32', { files: [`${dir}\\Uninstall AdvantageScope.exe`, `${dir}\\AdvantageScope.exe`] });
  assert.equal(findAdvantageScope(env), `${dir}\\AdvantageScope.exe`);
});

test('Windows: the WPILib copy, newest year first, when there is no stand-alone install', () => {
  const env = fakeEnv('win32', {
    files: [
      'C:\\Users\\Public\\wpilib\\2025\\advantagescope\\AdvantageScope (WPILib).exe',
      'C:\\Users\\Public\\wpilib\\2026\\advantagescope\\AdvantageScope (WPILib).exe',
    ],
  });
  assert.equal(findAdvantageScope(env), 'C:\\Users\\Public\\wpilib\\2026\\advantagescope\\AdvantageScope (WPILib).exe');
});

test('Windows: the stand-alone install wins over the WPILib copy', () => {
  const env = fakeEnv('win32', {
    files: ['C:\\Program Files\\AdvantageScope\\AdvantageScope.exe', 'C:\\Users\\Public\\wpilib\\2026\\advantagescope\\AdvantageScope (WPILib).exe'],
  });
  assert.equal(findAdvantageScope(env), 'C:\\Program Files\\AdvantageScope\\AdvantageScope.exe');
});

test('Windows: a Start-menu shortcut when nothing else is found', () => {
  const menu = 'C:\\Users\\team\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs';
  const env = fakeEnv('win32', { files: [`${menu}\\WPILib 2026\\AdvantageScope (WPILib) 2026.lnk`] });
  assert.equal(findAdvantageScope(env), `${menu}\\WPILib 2026\\AdvantageScope (WPILib) 2026.lnk`);
});

test('Windows: nothing installed', () => {
  assert.equal(findAdvantageScope(fakeEnv('win32', { files: ['C:\\Program Files\\Other\\Other.exe'] })), null);
});

test('macOS: /Applications, then ~/Applications, then the WPILib copy', () => {
  assert.equal(findAdvantageScope(fakeEnv('darwin', { files: ['/Applications/AdvantageScope.app/Contents/Info.plist'] })), '/Applications/AdvantageScope.app');
  assert.equal(
    findAdvantageScope(fakeEnv('darwin', { files: ['/Users/team/Applications/AdvantageScope.app/Contents/Info.plist'] })),
    '/Users/team/Applications/AdvantageScope.app',
  );
  assert.equal(
    findAdvantageScope(fakeEnv('darwin', { files: ['/Users/team/wpilib/2026/advantagescope/AdvantageScope (WPILib).app/Contents/Info.plist'] })),
    '/Users/team/wpilib/2026/advantagescope/AdvantageScope (WPILib).app',
  );
  assert.equal(findAdvantageScope(fakeEnv('darwin')), null);
});

test('Linux: PATH, a desktop entry, an AppImage, and the WPILib copy', () => {
  assert.equal(findAdvantageScope(fakeEnv('linux', { bins: { advantagescope: '/usr/bin/advantagescope' } })), '/usr/bin/advantagescope');
  const desktop = '/usr/share/applications/advantagescope.desktop';
  assert.equal(
    findAdvantageScope(
      fakeEnv('linux', {
        files: [desktop, '/opt/AdvantageScope/advantagescope'],
        text: { [desktop]: '[Desktop Entry]\nName=AdvantageScope\nExec="/opt/AdvantageScope/advantagescope" %U\n' },
      }),
    ),
    '/opt/AdvantageScope/advantagescope',
  );
  // A stale desktop entry (its program is gone) is skipped.
  assert.equal(
    findAdvantageScope(fakeEnv('linux', { files: [desktop], text: { [desktop]: '[Desktop Entry]\nName=AdvantageScope\nExec=/opt/AdvantageScope/advantagescope\n' } })),
    null,
  );
  assert.equal(
    findAdvantageScope(fakeEnv('linux', { files: ['/home/team/Applications/AdvantageScope-linux-x64.AppImage'] })),
    '/home/team/Applications/AdvantageScope-linux-x64.AppImage',
  );
  assert.equal(
    findAdvantageScope(fakeEnv('linux', { files: ['/home/team/wpilib/2026/advantagescope/AdvantageScope (WPILib).AppImage'] })),
    '/home/team/wpilib/2026/advantagescope/AdvantageScope (WPILib).AppImage',
  );
});

test('an unknown platform finds nothing', () => {
  assert.equal(findAdvantageScope(fakeEnv('freebsd')), null);
});
