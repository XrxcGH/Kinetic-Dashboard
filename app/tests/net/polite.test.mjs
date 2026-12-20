// The main process's polite HTTP client (FRC plan P13; app/electron/lib/net/polite.ts): token bucket per source, the
// freshness window, ETag and If-Modified-Since revalidation, one request in flight per URL, backoff with jitter on
// 429, 5xx, and network failures, no retry on 4xx, no redirects, and requests only under the source's address.  A fake
// clock and a scripted fetch: nothing waits and nothing goes on the network.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryCache, PoliteClient, PoliteError } from '../../electron/lib/net/polite.ts';

const SRC = {
  id: 'demo',
  name: 'Demo source',
  baseUrl: 'https://api.example.org/v3',
  auth: { kind: 'header', header: 'X-Demo-Key' },
  requestsPerSecond: 2,
  conditional: 'etag',
};
const KEYLESS = { ...SRC, id: 'open', name: 'Open source', auth: { kind: 'none' } };
const BASIC = { ...SRC, id: 'basic', name: 'Basic source', auth: { kind: 'basic' }, conditional: 'last-modified' };
const KEY = () => ({ token: 'k-123' });

/**
 * A virtual clock that never waits: each sleep is a timer at now + ms, and the earliest timer fires next (one per
 * event-loop turn, after the promises it woke have run), moving the time to its due time.
 */
function fakeClock(start = 1_000_000) {
  const timers = [];
  let pumping = false;
  const pump = () => {
    if (pumping) return;
    pumping = true;
    setImmediate(() => {
      pumping = false;
      if (!timers.length) return;
      timers.sort((a, b) => a.due - b.due || a.seq - b.seq);
      const next = timers.shift();
      c.t = Math.max(c.t, next.due);
      next.resolve();
      pump();
    });
  };
  let seq = 0;
  const c = {
    t: start,
    sleeps: [],
    now: () => c.t,
    sleep: (ms) => {
      c.sleeps.push(ms);
      return new Promise((resolve) => {
        timers.push({ due: c.t + ms, seq: seq++, resolve });
        pump();
      });
    },
  };
  return c;
}
const res = (status, body = '', headers = {}) => ({ status, headers, body: new TextEncoder().encode(body) });
/** Answers in order; records each request's URL, headers, and clock time. */
function scripted(clock, answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, at: clock.now() });
    const a = answers.shift();
    if (!a) throw new Error('no more scripted answers');
    if (a instanceof Error) throw a;
    return a;
  };
  return { fetch, calls };
}
const text = (r) => new TextDecoder().decode(r.body);

test('a request goes under the base URL with the key header and Accept JSON', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(200, '{"ok":true}')]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  const r = await c.get('/teams?page=1');
  assert.equal(r.origin, 'network');
  assert.equal(text(r), '{"ok":true}');
  assert.equal(f.calls[0].url, 'https://api.example.org/v3/teams?page=1');
  assert.equal(f.calls[0].headers['X-Demo-Key'], 'k-123');
  assert.equal(f.calls[0].headers.Accept, 'application/json');
});

test('Basic auth sends username:key; a keyless source sends no auth header', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(200, 'a'), res(200, 'b')]);
  const basic = new PoliteClient(BASIC, { fetch: f.fetch, clock, credentials: () => ({ username: 'me', token: 'secret' }) });
  await basic.get('/x');
  assert.equal(f.calls[0].headers.Authorization, `Basic ${Buffer.from('me:secret').toString('base64')}`);
  const open = new PoliteClient(KEYLESS, { fetch: f.fetch, clock });
  await open.get('/x');
  assert.deepEqual(Object.keys(f.calls[1].headers), ['Accept']);
});

test('a missing key refuses before anything is sent', async () => {
  const clock = fakeClock();
  const f = scripted(clock, []);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: () => null });
  await assert.rejects(c.get('/x'), (e) => e instanceof PoliteError && /needs your key/.test(e.message));
  const b = new PoliteClient(BASIC, { fetch: f.fetch, clock, credentials: () => ({ token: 'only-key' }) });
  await assert.rejects(b.get('/x'), /needs your username and key/);
  assert.equal(f.calls.length, 0);
});

test('the key is read at every request (a key changed in Settings applies at once)', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(200, '1'), res(200, '2')]);
  let key = 'first';
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: () => ({ token: key }) });
  await c.get('/a');
  key = 'second';
  await c.get('/b');
  assert.deepEqual(f.calls.map((x) => x.headers['X-Demo-Key']), ['first', 'second']);
});

test('the token bucket spaces a burst at the chosen rate, so no burst exceeds it', async () => {
  const clock = fakeClock();
  const f = scripted(clock, Array.from({ length: 6 }, (_, i) => res(200, String(i))));
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  await Promise.all(['/1', '/2', '/3', '/4', '/5', '/6'].map((p) => c.get(p)));
  const times = f.calls.map((x) => x.at - f.calls[0].at);
  assert.deepEqual(times, [0, 500, 1000, 1500, 2000, 2500], '2 requests/s: one every 500 ms');
  // in any 1 s window there are at most 2 requests
  for (const t of times) assert.ok(times.filter((u) => u >= t && u < t + 1000).length <= 2);
  assert.equal(c.stats.requests, 6);
});

test('inside the freshness window a repeat fetch never leaves the laptop', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(200, 'body', { ETag: '"v1"', 'Cache-Control': 'max-age=300' })]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  await c.get('/x');
  clock.t += 299_000;
  const again = await c.get('/x');
  assert.equal(again.origin, 'fresh-cache');
  assert.equal(again.attempts, 0);
  assert.equal(text(again), 'body');
  assert.equal(f.calls.length, 1);
});

test('past the window it revalidates with If-None-Match, and a 304 serves the cached body', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(200, 'body', { etag: '"v1"', 'cache-control': 'max-age=10' }), res(304, '', { 'Cache-Control': 'max-age=60' })]);
  const cache = new MemoryCache();
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, cache, credentials: KEY });
  await c.get('/x');
  clock.t += 20_000;
  const second = await c.get('/x');
  assert.equal(second.origin, 'revalidated');
  assert.equal(second.status, 304);
  assert.equal(text(second), 'body');
  assert.equal(f.calls[1].headers['If-None-Match'], '"v1"');
  assert.equal(cache.get('https://api.example.org/v3/x').maxAge, 60, 'the 304 renews the window');
  assert.equal(c.stats.revalidations, 1);
});

test('a Last-Modified source sends If-Modified-Since, and no-cache answers are never served from the window', async () => {
  const clock = fakeClock();
  const lm = 'Wed, 21 Oct 2026 07:28:00 GMT';
  const f = scripted(clock, [res(200, 'x', { 'Last-Modified': lm, 'Cache-Control': 'no-cache, max-age=600' }), res(304)]);
  const c = new PoliteClient(BASIC, { fetch: f.fetch, clock, credentials: () => ({ username: 'u', token: 't' }) });
  await c.get('/s');
  const r = await c.get('/s');
  assert.equal(r.origin, 'revalidated');
  assert.equal(f.calls[1].headers['If-Modified-Since'], lm);
  assert.equal(f.calls[1].headers['If-None-Match'], undefined);
});

test('callers that ask for the same URL together share one request', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(200, 'once')]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  const [a, b, d] = await Promise.all([c.get('/same'), c.get('/same'), c.get('/same')]);
  assert.equal(f.calls.length, 1);
  assert.equal(text(a), 'once');
  assert.equal(a, b);
  assert.equal(b, d);
  assert.equal(c.stats.sharedInFlight, 2);
});

test('429 and 5xx back off with full jitter and then succeed; Retry-After is honored', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(503), res(429, '', { 'Retry-After': '3' }), res(200, 'ok')]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY, random: () => 0.5 });
  const r = await c.get('/x');
  assert.equal(r.origin, 'network');
  assert.equal(r.attempts, 3);
  assert.equal(c.stats.retries, 2);
  // first backoff: half of the 500 ms ceiling; second: the 3 s Retry-After
  assert.ok(clock.sleeps.includes(250), `sleeps ${clock.sleeps}`);
  assert.ok(clock.sleeps.includes(3000), `sleeps ${clock.sleeps}`);
});

test('a network failure is retried; after the last try the error says Kinetic could not reach the source', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [new Error('ECONNRESET'), new Error('timeout'), new Error('offline')]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY, maxAttempts: 3, random: () => 0 });
  await assert.rejects(c.get('/x'), (e) => e instanceof PoliteError && e.status === 0 && /could not reach Demo source after 3 tries/.test(e.message));
  assert.equal(f.calls.length, 3);
});

test('a 4xx is never retried', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(401)]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  await assert.rejects(c.get('/x'), (e) => e.status === 401 && /refused the request \(HTTP 401\)/.test(e.message));
  assert.equal(f.calls.length, 1);
});

test('a Retry-After longer than the longest wait ends the request with when to try again', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(429, '', { 'retry-after': '120' })]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  await assert.rejects(c.get('/x'), (e) => e.status === 429 && e.retryAfterMs === 120_000);
  assert.equal(f.calls.length, 1);
});

test('redirects are not followed', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(302, '', { location: 'https://elsewhere.example.com/' })]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  await assert.rejects(c.get('/x'), (e) => e.status === 302);
  assert.equal(f.calls.length, 1);
});

test('only paths under the source address are requested', async () => {
  const clock = fakeClock();
  const f = scripted(clock, []);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  for (const bad of ['https://evil.example.com/x', '//evil.example.com/x', 'x', '/../v2/x', '/%2e%2e/v2/x', '/a\\b', '/a b', '']) {
    await assert.rejects(c.get(bad), PoliteError, bad);
  }
  assert.equal(f.calls.length, 0);
  assert.equal(c.urlFor('/teams/1?x=2'), 'https://api.example.org/v3/teams/1?x=2');
});

test('a source with a bad rate or address is refused when the client is made', () => {
  const fetch = async () => res(200);
  assert.throws(() => new PoliteClient({ ...SRC, requestsPerSecond: 0 }, { fetch }), /requestsPerSecond/);
  assert.throws(() => new PoliteClient({ ...SRC, baseUrl: 'http://api.example.org' }, { fetch }), /https/);
  assert.throws(() => new PoliteClient({ ...SRC, baseUrl: 'https://api.example.org/' }, { fetch }), /trailing slash/);
});

test('getJson reports an unreadable answer in one sentence', async () => {
  const clock = fakeClock();
  const f = scripted(clock, [res(200, '{nope')]);
  const c = new PoliteClient(SRC, { fetch: f.fetch, clock, credentials: KEY });
  await assert.rejects(c.getJson('/x'), /could not read/);
});
