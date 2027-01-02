// The parts of scripts/update-click-test.mjs that need no app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localFeed, previousRelease, serveFiles } from '../scripts/update-click-lib.mjs';

const release = (tagName, more) => ({ tagName, isDraft: false, isPrerelease: false, ...more });

test('the older release is the newest published one below the built version', () => {
  const list = [release('v1.10.0'), release('v1.9.9'), release('v1.9.40'), release('v1.9.41', { isDraft: true }), release('v1.9.42-beta.1', { isPrerelease: true })];
  assert.equal(previousRelease(list, '1.9.41'), 'v1.9.40');
  assert.equal(previousRelease(list, '1.10.0'), 'v1.9.40');
  assert.equal(previousRelease(list, '1.10.1'), 'v1.10.0');
  assert.equal(previousRelease(list, '1.9.9'), null);
});

test('app-update.yml reads from the local server and keeps its other lines', () => {
  const yml = 'owner: someone\r\nrepo: thing\r\nprovider: github\r\nreleaseType: release\r\nupdaterCacheDirName: kinetic-updater\r\n';
  assert.equal(localFeed(yml, 'http://127.0.0.1:1/'), 'provider: generic\nurl: http://127.0.0.1:1/\nuseMultipleRangeRequest: false\nupdaterCacheDirName: kinetic-updater\n');
});

test('the file server gives whole files and byte ranges, and only files of its folders', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-click-'));
  fs.writeFileSync(path.join(dir, 'a.bin'), '0123456789');
  const server = await serveFiles([dir]);
  try {
    const get = async (name, range) => {
      const r = await fetch(server.url + name, { headers: range ? { range } : {} });
      return [r.status, await r.text()];
    };
    assert.deepEqual(await get('a.bin'), [200, '0123456789']);
    assert.deepEqual(await get('a.bin', 'bytes=2-4'), [206, '234']);
    assert.deepEqual(await get('a.bin', 'bytes=7-'), [206, '789']);
    assert.equal((await get('a.bin', 'bytes=20-30'))[0], 416);
    assert.equal((await get('..%2Fpackage.json'))[0], 404);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
