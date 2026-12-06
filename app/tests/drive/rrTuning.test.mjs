// Unit tests for electron/ipc/rrTuning.ts (item 10 S42a; DRIVE-TUNING-SPEC §5.4): the Road Runner tuning-log fetch
// against a local HTTP server on 127.0.0.1 with a free port standing in for road-runner-ftc's FileServing routes.
// Every failure must resolve to ok false with the one fallback sentence, never throw, and a refused host or kind must
// make no request at all.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  createRrTuningClient,
  FETCH_FALLBACK,
  MAX_BYTES,
  rrTuningHandlers,
  rrTuningHost,
  safeFileName,
} from '../../electron/ipc/rrTuning.ts';
import { PENDING_HANDLERS } from '../../electron/ipc/pending.ts';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closeServer = (server) =>
  new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });

const BODY = JSON.stringify({ type: 'MECANUM', voltages: { times: [0, 0.02], values: [12.5, 12.4] } }, null, 2);

/** A fake FileServing: forward-ramp answers, lateral-ramp is missing, angular-ramp never answers. */
async function fakeRobot({ big = 0, chunked = false, stall = false } = {}) {
  const requests = [];
  const hung = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/tuning/forward-ramp/latest.json' && stall) {
      // Headers and part of the body, then nothing: only the whole-download timeout can end it.
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 100000 });
      res.write('{"type": "MECANUM", ');
      hung.push(res);
      return;
    }
    if (req.url === '/tuning/forward-ramp/latest.json') {
      const body = big ? 'x'.repeat(big) : BODY;
      const headers = { 'Content-Type': 'application/json', 'X-Filename': '../../RoadRunner/tuning/forward-ramp/1765000000000.json' };
      if (!chunked) headers['Content-Length'] = Buffer.byteLength(body);
      res.writeHead(200, headers);
      if (chunked) {
        // Several writes without a length, so only the streamed count can catch the size.
        for (let i = 0; i < body.length; i += 512) res.write(body.slice(i, i + 512));
        res.end();
      } else res.end(body);
      return;
    }
    if (req.url === '/tuning/angular-ramp/latest.json') {
      hung.push(res); // never answered: the client's timeout must end it
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });
  const port = await listen(server);
  return { server, port, requests, close: () => closeServer(server) };
}

test('the handler is registered under its quoted channel key and is no longer pending', () => {
  assert.equal(typeof rrTuningHandlers['rrTuning.fetch'], 'function');
  assert.ok(!('rrTuning.fetch' in PENDING_HANDLERS));
  assert.equal(MAX_BYTES, 32 * 1024 * 1024);
});

test('200 with X-Filename: the text comes back unparsed and the file name is reduced to its base name', async () => {
  const robot = await fakeRobot();
  try {
    const client = createRrTuningClient({ port: robot.port });
    const r = await client.fetch('127.0.0.1', 'forward-ramp');
    assert.deepEqual(r, { ok: true, kind: 'forward-ramp', text: BODY, fileName: '1765000000000.json' });
    assert.deepEqual(robot.requests, ['/tuning/forward-ramp/latest.json']);
  } finally {
    await robot.close();
  }
});

test('404 resolves to the fallback sentence', async () => {
  const robot = await fakeRobot();
  try {
    const r = await createRrTuningClient({ port: robot.port }).fetch('127.0.0.1', 'lateral-ramp');
    assert.deepEqual(r, { ok: false, kind: 'lateral-ramp', error: FETCH_FALLBACK });
    assert.equal(FETCH_FALLBACK, "Download the file from the robot's /tuning page and open it here.");
  } finally {
    await robot.close();
  }
});

test('a robot that never answers times out and resolves to the fallback', async () => {
  const robot = await fakeRobot();
  try {
    const client = createRrTuningClient({ port: robot.port, headersTimeoutMs: 150, timeoutMs: 400 });
    const started = Date.now();
    const r = await client.fetch('127.0.0.1', 'angular-ramp');
    const took = Date.now() - started;
    assert.deepEqual(r, { ok: false, kind: 'angular-ramp', error: FETCH_FALLBACK });
    assert.ok(took < 2000, `took ${took} ms`);
  } finally {
    await robot.close();
  }
});

test('a body that stalls after the headers hits the whole-download timeout', async () => {
  const robot = await fakeRobot({ stall: true });
  try {
    const client = createRrTuningClient({ port: robot.port, headersTimeoutMs: 1000, timeoutMs: 300 });
    const started = Date.now();
    const r = await client.fetch('127.0.0.1', 'forward-ramp');
    assert.deepEqual(r, { ok: false, kind: 'forward-ramp', error: FETCH_FALLBACK });
    assert.ok(Date.now() - started < 2000);
  } finally {
    await robot.close();
  }
});

test('an oversized body is refused, with or without a Content-Length', async () => {
  for (const chunked of [false, true]) {
    const robot = await fakeRobot({ big: 5000, chunked });
    try {
      const r = await createRrTuningClient({ port: robot.port, maxBytes: 1000 }).fetch('127.0.0.1', 'forward-ramp');
      assert.deepEqual(r, { ok: false, kind: 'forward-ramp', error: FETCH_FALLBACK }, chunked ? 'chunked' : 'length');
      // At the cap exactly it is accepted.
      const ok = await createRrTuningClient({ port: robot.port, maxBytes: 5000 }).fetch('127.0.0.1', 'forward-ramp');
      assert.equal(ok.ok, true);
      assert.equal(ok.text.length, 5000);
    } finally {
      await robot.close();
    }
  }
});

test('a leading byte order mark is dropped from the text', async () => {
  const spy = async () => new Response(`﻿{"a": 1}`, { status: 200, headers: { 'X-Filename': 'x.json' } });
  const r = await createRrTuningClient({ fetch: spy }).fetch('robot.local', 'lateral-ramp');
  assert.deepEqual(r, { ok: true, kind: 'lateral-ramp', text: '{"a": 1}', fileName: 'x.json' });
});

test('nothing listening resolves to the fallback', async () => {
  const robot = await fakeRobot();
  const port = robot.port;
  await robot.close();
  const r = await createRrTuningClient({ port, headersTimeoutMs: 1000 }).fetch('127.0.0.1', 'forward-ramp');
  assert.deepEqual(r, { ok: false, kind: 'forward-ramp', error: FETCH_FALLBACK });
});

test('a refused host or kind makes no request', async () => {
  let calls = 0;
  const spy = async () => {
    calls++;
    throw new Error('should not be called');
  };
  const client = createRrTuningClient({ fetch: spy });
  const badHosts = [
    'http://192.168.43.1',
    '192.168.43.1:8080',
    '192.168.43.1/tuning',
    'user@192.168.43.1',
    'robot local',
    '',
    '   ',
    '-robot',
    'robot..local',
    'a'.repeat(64),
    '[::1',
    '[robot]',
    '192.168.43.1?x=1',
    '192.168.43.1#x',
    '%31%39%32',
    'robot\nlocal',
    123,
    null,
    undefined,
    { host: '192.168.43.1' },
  ];
  for (const h of badHosts) {
    assert.equal(rrTuningHost(h), null, `host ${JSON.stringify(h)}`);
    const r = await client.fetch(h, 'forward-ramp');
    assert.equal(r.ok, false);
    assert.equal(r.error, FETCH_FALLBACK);
  }
  for (const k of ['accel', '../forward-ramp', 'Forward-Ramp', '', 7, undefined]) {
    const r = await client.fetch('192.168.43.1', k);
    assert.equal(r.ok, false);
    assert.equal(r.error, FETCH_FALLBACK);
  }
  assert.equal(calls, 0);
});

test('host names and IP addresses are accepted as typed', async () => {
  for (const h of ['192.168.43.1', '192.168.49.1', 'localhost', 'robot.local', 'control-hub', 'Robot.Local.', '[::1]', '[fe80::1]']) {
    assert.equal(rrTuningHost(h), h, h);
  }
  assert.equal(rrTuningHost('  192.168.43.1  '), '192.168.43.1');
  const seen = [];
  const spy = async (url, init) => {
    seen.push(url);
    assert.ok(init.signal instanceof AbortSignal);
    return new Response('{}', { status: 200 });
  };
  const r = await createRrTuningClient({ fetch: spy }).fetch('192.168.43.1', 'angular-ramp');
  assert.deepEqual(r, { ok: true, kind: 'angular-ramp', text: '{}' });
  assert.deepEqual(seen, ['http://192.168.43.1:8080/tuning/angular-ramp/latest.json']);
});

test('safe file names: base name only, odd characters dropped', () => {
  assert.equal(safeFileName('1765000000000.json'), '1765000000000.json');
  assert.equal(safeFileName('C:\\robot\\tuning\\17.json'), '17.json');
  assert.equal(safeFileName('/sdcard/FIRST/RoadRunner/tuning/x y\u0000.json'), 'xy.json');
  assert.equal(safeFileName('..'), undefined);
  assert.equal(safeFileName('dir/'), undefined);
  assert.equal(safeFileName(null), undefined);
  assert.equal(safeFileName('a'.repeat(300)).length, 128);
});
