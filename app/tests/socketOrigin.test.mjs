// The robot refuses a WebSocket and a write (PUT, DELETE, POST) whose Origin is not the app's (robot HttpUtil.isAppOrigin).
// A page opened with loadFile must keep sending "file://" on its WebSocket and no Origin (or "file://") on a PUT, on
// every system, or no app could connect or save an auto to the robot.  "null" is refused: any website can send it.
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

test('a page opened with loadFile sends an Origin that the robot accepts on its WebSocket and on a PUT', { timeout: 60_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-origin-'));
  let child;
  let exited;
  const server = http.createServer();
  try {
    const seen = await new Promise((resolve, reject) => {
      const got = {};
      const note = (kind, req) => {
        got[kind] = req.headers.origin ?? '(none)';
        if (got.socket && got.put) resolve(got);
      };
      server.on('upgrade', (req, socket) => {
        socket.destroy();
        note('socket', req);
      });
      // As the robot does: a preflight, when the page sends one, allows the write.  The PUT itself is what counts.
      server.on('request', (req, res) => {
        res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'PUT', 'Access-Control-Allow-Headers': '*' });
        res.end();
        if (req.method === 'PUT') note('put', req);
      });
      server.listen(0, '127.0.0.1', () => {
        fs.writeFileSync(path.join(tmp, 'index.html'), `<script>new WebSocket('ws://127.0.0.1:${server.address().port}/ws'); fetch('http://127.0.0.1:${server.address().port}/f', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })</script>`);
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
    assert.equal(seen.socket, 'file://');
    assert.ok(['(none)', 'file://'].includes(seen.put), `the PUT sent Origin: ${seen.put}`);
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
