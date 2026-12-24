// Unit tests for the auto-updater: version comparison (shared/semver.ts) and the state machine in
// electron/lib/updateLogic.ts, driven by a fake electron-updater (an EventEmitter with the same methods).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { compareVersions, extractVersion, isVersion } from '../shared/semver.ts';
import { UpdateController, classifyUpdateError, notesText } from '../electron/lib/updateLogic.ts';

test('compareVersions orders releases and prereleases', () => {
  assert.ok(compareVersions('1.0.1', '1.0.0') > 0);
  assert.ok(compareVersions('1.0.0', '1.0.1') < 0);
  assert.equal(compareVersions('1.2.0', 'v1.2.0'), 0);
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
  assert.ok(compareVersions('1.2.0', '1.2.0-beta.1') > 0);
  assert.ok(compareVersions('1.2.0-beta.2', '1.2.0-beta.10') < 0);
  assert.ok(compareVersions('1.2.0-alpha', '1.2.0-beta') < 0);
  assert.equal(extractVersion('kinetic-robot/1.0.0'), '1.0.0');
  assert.equal(extractVersion('no version'), null);
  assert.ok(isVersion('1.2.3') && isVersion('1.2.3-beta.1') && !isVersion('v1.2.3') && !isVersion('1.2'));
});

test('notesText joins release-note arrays and passes strings through', () => {
  assert.equal(notesText(null), '');
  assert.equal(notesText('* fixed'), '* fixed');
  assert.equal(notesText([{ version: '1.0.1', note: 'A' }, { version: '1.0.0', note: null }]), '## 1.0.1\n\nA\n\n## 1.0.0');
});

test('classifyUpdateError: offline, rate limit, no releases, other', () => {
  assert.equal(classifyUpdateError(new Error('net::ERR_INTERNET_DISCONNECTED')).kind, 'offline');
  assert.equal(classifyUpdateError(Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' })).kind, 'offline');
  assert.equal(classifyUpdateError(new Error('HttpError: 403 Forbidden "API rate limit exceeded"')).kind, 'rateLimited');
  assert.equal(classifyUpdateError(new Error('Unable to find latest version on GitHub')).kind, 'noReleases');
  const other = classifyUpdateError(new Error('A new failure\nmore'));
  assert.equal(other.kind, 'other');
  assert.equal(other.quiet, false);
  assert.equal(other.message, 'A new failure');
  // electron-updater's own words for a download that fails.
  for (const [raw, shown] of [
    ['Cannot download "https://example.com/Kinetic-1.0.1-setup.exe", status 404: Not Found', /missing its installer/],
    ['sha512 checksum mismatch, expected pKvUR, got x', /damaged and was deleted/],
    ['net::ERR_CONTENT_LENGTH_MISMATCH', /stopped before it was complete/],
    ["ENOTDIR: not a directory, mkdir 'C:\\\\x'", /could not be saved/],
    ['ENOSPC: no space left on device, write', /disk is full/],
  ]) {
    const c = classifyUpdateError(new Error(raw));
    assert.deepEqual([c.kind, c.quiet], ['other', false], raw);
    assert.match(c.message, shown);
    assert.doesNotMatch(c.message, /sha512|net::|ENO|status/);
  }
  assert.doesNotMatch(classifyUpdateError(new Error('connect EACCES 1.2.3.4:443')).message, /saved/);
});

class FakeUpdater extends EventEmitter {
  constructor() {
    super();
    this.autoDownload = true;
    this.autoInstallOnAppQuit = false;
    this.allowPrerelease = false;
    this.allowDowngrade = true;
    this.checks = 0;
    this.installed = null;
    this.next = null; // what the next check does
  }
  async checkForUpdates() {
    this.checks++;
    this.emit('checking-for-update');
    return this.next ? this.next(this) : null;
  }
  async downloadUpdate() {
    this.emit('download-progress', { percent: 50, bytesPerSecond: 1000, transferred: 5, total: 10 });
    this.emit('update-downloaded', { version: '1.0.1', releaseNotes: 'Notes', releaseDate: '2026-12-01T00:00:00Z' });
    return ['file'];
  }
  /** Closing Kinetic: electron-updater starts the installer when autoInstallOnAppQuit is on. */
  quit() {
    if (this.autoInstallOnAppQuit) this.installed = { onQuit: true };
  }
  quitAndInstall(isSilent, isForceRunAfter) {
    this.installed = { isSilent, isForceRunAfter };
  }
}

function make(opts = {}) {
  const u = new FakeUpdater();
  const changes = [];
  const logs = [];
  const saved = {};
  const c = new UpdateController(u, {
    currentVersion: '1.0.0',
    supported: true,
    unsupportedReason: null,
    feed: 'http://localhost:5299/',
    logFile: 'updater.log',
    autoDownload: true,
    allowPrerelease: false,
    lastChecked: null,
    now: () => 1234,
    compareVersions,
    log: (level, m) => logs.push(`${level}: ${m}`),
    onChange: (s) => changes.push(s.state.kind),
    onChecked: (at) => (saved.checked = at),
    onDownloaded: (d) => (saved.downloaded = d),
    ...opts,
  });
  return { u, c, changes, logs, saved };
}

test('controller: settings are applied; downgrades are never allowed', () => {
  const { u, c } = make({ autoDownload: false, allowPrerelease: true });
  assert.equal(u.autoDownload, false);
  assert.equal(u.allowPrerelease, true);
  assert.equal(u.allowDowngrade, false);
  const s = c.setOptions(true, false);
  assert.equal(s.autoDownload, true);
  assert.equal(s.allowPrerelease, false);
  assert.equal(u.allowDowngrade, false);
});

test('controller: available -> downloading -> downloaded -> restart', async () => {
  const { u, c, changes, saved } = make();
  u.next = (up) => {
    up.emit('update-available', { version: '1.0.1', releaseNotes: 'Notes', releaseDate: '2026-12-01T00:00:00Z' });
    return { downloadPromise: up.downloadUpdate() };
  };
  const s = await c.check(false);
  assert.deepEqual(changes, ['checking', 'downloading', 'downloading', 'downloaded']);
  assert.equal(s.state.kind, 'downloaded');
  assert.equal(s.state.version, '1.0.1');
  assert.equal(s.state.notes, 'Notes');
  assert.equal(s.lastChecked, 1234);
  assert.equal(saved.checked, 1234);
  assert.equal(saved.downloaded.version, '1.0.1');
  // No more checks once an update waits for the restart.
  await c.check(false);
  assert.equal(u.checks, 1);
  assert.equal(c.restartAndInstall(), true);
  assert.deepEqual(u.installed, { isSilent: true, isForceRunAfter: true });
});

test('controller: closing Kinetic never installs a downloaded update; Restart and update does', async () => {
  const { u, c } = make();
  u.next = (up) => {
    up.emit('update-available', { version: '1.0.1' });
    return { downloadPromise: up.downloadUpdate() };
  };
  assert.equal((await c.check(false)).state.kind, 'downloaded');
  c.setOptions(true, true);
  u.quit();
  assert.equal(u.installed, null);
  assert.equal(c.restartAndInstall(), true);
  assert.deepEqual(u.installed, { isSilent: true, isForceRunAfter: true });
});

test('controller: autoDownload off stops at available; download() fetches it', async () => {
  const { u, c } = make({ autoDownload: false });
  u.next = (up) => {
    up.emit('update-available', { version: '1.0.1', releaseNotes: [{ version: '1.0.1', note: 'X' }] });
    return {};
  };
  let s = await c.check(true);
  assert.equal(s.state.kind, 'available');
  assert.equal(s.state.notes, '## 1.0.1\n\nX');
  assert.equal(c.restartAndInstall(), false);
  s = await c.download();
  assert.equal(s.state.kind, 'downloaded');
});

test('controller: not newer is ignored (never downgrade)', async () => {
  const { u, c } = make();
  u.next = (up) => {
    up.emit('update-available', { version: '0.9.0' });
    return {};
  };
  const s = await c.check(true);
  assert.equal(s.state.kind, 'notAvailable');
});

test('controller: automatic offline check is quiet; a manual one shows the error', async () => {
  const { u, c, logs } = make();
  u.next = (up) => {
    up.emit('update-not-available', { version: '1.0.0' });
    return {};
  };
  assert.equal((await c.check(false)).state.kind, 'notAvailable');
  const offline = () => {
    const e = new Error('net::ERR_INTERNET_DISCONNECTED');
    u.emit('error', e);
    throw e; // electron-updater emits AND rejects with the same error
  };
  u.next = offline;
  let s = await c.check(false);
  assert.equal(s.state.kind, 'notAvailable', 'quiet: back to the settled state');
  assert.equal(logs.filter((l) => l.includes('ERR_INTERNET_DISCONNECTED')).length, 1, 'the same error is logged once');
  s = await c.check(true);
  assert.equal(s.state.kind, 'error');
  assert.match(s.state.message, /internet/);
});

test('controller: no release published yet reads as up to date', async () => {
  const { u, c } = make();
  u.next = () => {
    throw new Error('Unable to find latest version on GitHub (https://github.com/XrxcGH/Kinetic-Dashboard/releases/latest)');
  };
  const s = await c.check(true);
  assert.equal(s.state.kind, 'notAvailable');
});

test('controller: a 404 while downloading is an error, not "up to date"', async () => {
  const { u, c } = make();
  u.next = (up) => {
    up.emit('checking-for-update');
    up.emit('update-available', { version: '1.0.1' });
    const e = new Error('HttpError: 404 Not Found');
    up.emit('error', e);
    return {};
  };
  const s = await c.check(false);
  assert.equal(s.state.kind, 'error');
  assert.match(s.state.message, /missing its installer/);
});

test('controller: unsupported builds never check', async () => {
  const { u, c } = make({ supported: false, unsupportedReason: 'development build' });
  const s = await c.check(true);
  assert.equal(u.checks, 0);
  assert.equal(s.supported, false);
  assert.equal(s.unsupportedReason, 'development build');
});

test('controller: whatsNew is reported until acknowledged', () => {
  const { c } = make();
  c.setWhatsNew({ from: '1.0.0', version: '1.0.1', notes: 'N', url: 'u' });
  assert.equal(c.status().whatsNew.version, '1.0.1');
  c.setWhatsNew(null);
  assert.equal(c.status().whatsNew, null);
});
