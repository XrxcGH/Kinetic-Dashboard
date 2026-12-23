// The robot refuses a WebSocket whose Origin is not the app's (robot HttpUtil.isAppSocketOrigin), so the Origin that
// Electron really sends for a page opened with loadFile must stay "file://" on every system, or no app could connect.
// Starts Electron once with a small page. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const electron = createRequire(import.meta.url)('electron');

test('a page opened with loadFile sends Origin: file:// on its WebSocket', { timeout: 60_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-origin-'));
  let child;
  let exited;
  const server = http.createServer();
  try {
    const origin = await new Promise((resolve, reject) => {
      server.on('upgrade', (req, socket) => {
        socket.destroy();
        resolve(req.headers.origin ?? '(none)');
      });
      server.listen(0, '127.0.0.1', () => {
        fs.writeFileSync(path.join(tmp, 'index.html'), `<script>new WebSocket('ws://127.0.0.1:${server.address().port}/ws')</script>`);
        fs.writeFileSync(
          path.join(tmp, 'main.cjs'),
          `const { app, BrowserWindow } = require('electron');
app.setPath('userData', ${JSON.stringify(path.join(tmp, 'data'))});
app.whenReady().then(() => new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false } }).loadFile(${JSON.stringify(path.join(tmp, 'index.html'))}));
setTimeout(() => app.exit(1), 45000);`,
        );
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        child = spawn(electron, [path.join(tmp, 'main.cjs')], { env, stdio: 'ignore' });
        exited = new Promise((r) => child.once('close', r));
        child.once('error', reject);
        child.once('exit', (code) => reject(new Error(`Electron ended (${code}) before the page connected`)));
      });
    });
    assert.equal(origin, 'file://');
  } finally {
    child?.kill();
    await exited;
    server.close();
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* Windows can hold the profile's files for longer than this; the system empties its temp folder */
    }
  }
});
