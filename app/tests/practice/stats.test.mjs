// stats.* IPC tests (item 11 S22, PRACTICE-MATCH-SPEC §4.15): the main process fetches public stats only from
// api.ftcscout.org and ftc-api.firstinspires.org, over https, within 10 s, refuses a redirect to another host, and caches
// answers in <userData>/stats-cache/ with the fetch time.  Every fetch here is an injected fake (createStatsClient's
// fetch, or the stub 'electron' module's net.fetch): no test reaches the network.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './seasonHooks.mjs';

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-stats-'));
globalThis.__kineticUserData = userData;
after(() => {
  delete globalThis.__kineticNetFetch;
  fs.rmSync(userData, { recursive: true, force: true });
});

const {
  createStatsClient,
  planStatsRequest,
  statsHandlers,
  STATS_ORIGINS,
  STATS_TIMEOUT_MS,
  STATS_CACHE_DIR,
  STATS_ERRORS,
  EVENTS_KEY_MISSING,
} = await import('../../electron/ipc/stats.ts');
const { PENDING_HANDLERS } = await import('../../electron/ipc/pending.ts');

let dirCount = 0;
const freshDir = () => path.join(userData, `cache-${++dirCount}`);
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** A fake fetch that records every call and answers with `answer(url, init)`. */
function fakeFetch(answer) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    return answer(url, init, calls.length);
  };
  f.calls = calls;
  return f;
}

const REST = { source: 'ftcscout', route: '/rest/v1/teams/1234/events/2025' };

test('the contract pins the two origins and the 10 s timeout', () => {
  assert.deepEqual(STATS_ORIGINS, { ftcscout: 'https://api.ftcscout.org', ftcEvents: 'https://ftc-api.firstinspires.org' });
  assert.equal(STATS_TIMEOUT_MS, 10000);
  assert.equal(STATS_CACHE_DIR, 'stats-cache');
});

test('allowlist: only the two hosts and their own route prefixes are planned', () => {
  const ok = planStatsRequest({ ...REST, query: { season: 2025 } });
  assert.equal(ok.url, 'https://api.ftcscout.org/rest/v1/teams/1234/events/2025?season=2025');
  assert.equal(ok.method, 'GET');
  assert.equal(planStatsRequest({ source: 'ftcEvents', route: '/v2.0/2025/teams' }).url, 'https://ftc-api.firstinspires.org/v2.0/2025/teams');
  const gql = planStatsRequest({ source: 'ftcscout', route: '/graphql', graphql: { query: '{ x }', variables: { n: 1 } } });
  assert.equal(gql.url, 'https://api.ftcscout.org/graphql');
  assert.equal(gql.method, 'POST');
  assert.deepEqual(JSON.parse(gql.body), { query: '{ x }', variables: { n: 1 } });

  const refused = [
    null,
    'x',
    [],
    { source: 'example', route: '/rest/v1/teams/1' },
    { source: 'ftcscout', route: 'rest/v1/teams/1' },
    { source: 'ftcscout', route: '//evil.example/rest/v1/' },
    { source: 'ftcscout', route: '/rest/v1/../../graphql' },
    { source: 'ftcscout', route: '/rest/v1/./teams' },
    { source: 'ftcscout', route: '/rest/v1//teams' },
    { source: 'ftcscout', route: '/rest/v1/teams\\1' },
    { source: 'ftcscout', route: '/rest/v1/teams?x=1' },
    { source: 'ftcscout', route: '/rest/v1/teams#x' },
    { source: 'ftcscout', route: '/rest/v1/teams/%2e%2e' },
    { source: 'ftcscout', route: '/rest/v1/teams/1 2' },
    { source: 'ftcscout', route: '/rest/v1/@evil.example' },
    { source: 'ftcscout', route: '/rest/v2/teams' },
    { source: 'ftcscout', route: '/v2.0/2025/teams' },
    { source: 'ftcEvents', route: '/rest/v1/teams/1' },
    { source: 'ftcEvents', route: '/graphql', graphql: { query: '{ x }' } },
    { source: 'ftcscout', route: '/graphql' },
    { source: 'ftcscout', route: '/graphql', graphql: { query: '' } },
    { source: 'ftcscout', route: '/rest/v1/teams/1', graphql: { query: '{ x }' } },
    { ...REST, query: { 'a b': 1 } },
    { ...REST, query: { season: Number.NaN } },
    { ...REST, query: { season: { nested: 1 } } },
    { ...REST, query: [1] },
    { ...REST, route: `/rest/v1/${'a'.repeat(600)}` },
  ];
  for (const r of refused) assert.equal(planStatsRequest(r), null, JSON.stringify(r));
});

test('a refused request is answered with ok false and never calls the fetch', async () => {
  const f = fakeFetch(() => json({}));
  const c = createStatsClient({ fetch: f, cacheDir: freshDir });
  for (const bad of [{ source: 'ftcscout', route: '/rest/v1/../x' }, { source: 'other', route: '/x' }, undefined]) {
    const r = await c.fetch(bad);
    assert.equal(r.ok, false);
    assert.equal(r.status, 0);
    assert.equal(r.error, STATS_ERRORS.badRequest);
  }
  assert.equal(f.calls.length, 0);
});

test('a live answer is fetched once, over https, with no credentials, then served from the cache', async () => {
  const dir = freshDir();
  let t = 1000;
  const f = fakeFetch(() => json({ events: [1, 2] }));
  const c = createStatsClient({ fetch: f, cacheDir: () => dir, now: () => t });
  const first = await c.fetch(REST);
  assert.deepEqual(first, { ok: true, status: 200, data: { events: [1, 2] }, fetchedAt: 1000, fromCache: false });
  assert.equal(f.calls.length, 1);
  const { url, init } = f.calls[0];
  assert.equal(url, 'https://api.ftcscout.org/rest/v1/teams/1234/events/2025');
  assert.equal(init.method, 'GET');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.credentials, 'omit');
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.headers.Authorization, undefined);

  // Cache hit: same request, no second call, the original fetch time.
  t = 5000;
  const second = await c.fetch(REST);
  assert.deepEqual(second, { ok: true, status: 200, data: { events: [1, 2] }, fetchedAt: 1000, fromCache: true });
  assert.equal(f.calls.length, 1);
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[0-9a-f]{64}\.json$/);
  const cached = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'));
  assert.equal(cached.format, 'kinetic.statsCache/1');
  assert.equal(cached.fetchedAt, 1000);
  assert.equal(cached.url, 'https://api.ftcscout.org/rest/v1/teams/1234/events/2025');

  // A different query is a different cache entry.
  await c.fetch({ ...REST, query: { season: 2024 } });
  assert.equal(f.calls.length, 2);

  // Refresh skips the cache and rewrites it.
  t = 9000;
  const fresh = await c.fetch({ ...REST, refresh: true });
  assert.equal(fresh.fromCache, false);
  assert.equal(fresh.fetchedAt, 9000);
  assert.equal(f.calls.length, 3);
  assert.equal((await c.fetch(REST)).fetchedAt, 9000);

  // cacheClear empties the folder, so the next call fetches again.
  await c.cacheClear();
  assert.equal(fs.existsSync(dir), false);
  await c.fetch(REST);
  assert.equal(f.calls.length, 4);
});

test('a corrupt or mismatched cache file is ignored, and failures are never cached', async () => {
  const dir = freshDir();
  let answer = () => json({ error: 'nope' }, 404);
  const f = fakeFetch((...a) => answer(...a));
  const c = createStatsClient({ fetch: f, cacheDir: () => dir });
  const miss = await c.fetch(REST);
  assert.equal(miss.ok, false);
  assert.equal(miss.status, 404);
  assert.deepEqual(miss.data, { error: 'nope' });
  assert.equal(miss.error, STATS_ERRORS.notFound('FTCScout'));
  assert.equal(fs.existsSync(dir), false, 'nothing cached');
  answer = () => json({ good: true });
  await c.fetch(REST);
  const [file] = fs.readdirSync(dir);
  fs.writeFileSync(path.join(dir, file), '{ not json');
  const again = await c.fetch(REST);
  assert.equal(again.fromCache, false);
  assert.equal(f.calls.length, 3);
});

test('GraphQL goes to FTCScout as one POST with a JSON body', async () => {
  const f = fakeFetch(() => json({ data: { teamByNumber: null } }));
  const c = createStatsClient({ fetch: f, cacheDir: freshDir });
  const r = await c.fetch({ source: 'ftcscout', route: '/graphql', graphql: { query: 'query { a }', variables: { season: 2025 } } });
  assert.equal(r.ok, true);
  const { url, init } = f.calls[0];
  assert.equal(url, 'https://api.ftcscout.org/graphql');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(init.body), { query: 'query { a }', variables: { season: 2025 } });
  // A GraphQL answer with `errors` is passed on but never cached, so the next Load asks again.
  const dir = freshDir();
  const e = fakeFetch(() => json({ data: null, errors: [{ message: 'bad field' }] }));
  const ec = createStatsClient({ fetch: e, cacheDir: () => dir });
  const gq = { source: 'ftcscout', route: '/graphql', graphql: { query: 'query { b }' } };
  assert.equal((await ec.fetch(gq)).ok, true);
  assert.equal((await ec.fetch(gq)).fromCache, false);
  assert.equal(e.calls.length, 2);
  assert.equal(fs.existsSync(dir), false);
});

test('redirect refusal: another host is refused, the same host is followed', async () => {
  for (const loc of ['https://evil.example/rest/v1/teams/1', 'http://api.ftcscout.org/rest/v1/teams/1', '//evil.example/x', 'https://user@api.ftcscout.org/rest/v1/x']) {
    const f = fakeFetch(() => new Response(null, { status: 302, headers: { location: loc } }));
    const r = await createStatsClient({ fetch: f, cacheDir: freshDir }).fetch(REST);
    assert.equal(r.ok, false, loc);
    assert.equal(r.status, 0);
    assert.equal(r.error, STATS_ERRORS.redirect('FTCScout'));
    assert.equal(f.calls.length, 1, `${loc}: the other host is never called`);
  }
  // A 3xx with no Location, an opaque redirect, and Electron's "Redirect was cancelled" are refused too.
  for (const answer of [
    () => new Response(null, { status: 301 }),
    () => ({ type: 'opaqueredirect', status: 0, headers: new Headers(), body: null }),
    () => Promise.reject(new Error('Redirect was cancelled')),
  ]) {
    const r = await createStatsClient({ fetch: fakeFetch(answer), cacheDir: freshDir }).fetch(REST);
    assert.equal(r.error, STATS_ERRORS.redirect('FTCScout'));
  }
  // Same host: followed, and the answer is from the new path.
  const f = fakeFetch((url) =>
    url.endsWith('/2025') ? new Response(null, { status: 301, headers: { location: '/rest/v1/teams/1234/events/2025/' } }) : json({ moved: true }),
  );
  const r = await createStatsClient({ fetch: f, cacheDir: freshDir }).fetch(REST);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { moved: true });
  assert.deepEqual(f.calls.map((c) => c.url), ['https://api.ftcscout.org/rest/v1/teams/1234/events/2025', 'https://api.ftcscout.org/rest/v1/teams/1234/events/2025/']);
  // A redirect loop on the same host stops.
  const loop = fakeFetch(() => new Response(null, { status: 307, headers: { location: '/rest/v1/teams/1234/events/2025' } }));
  const looped = await createStatsClient({ fetch: loop, cacheDir: freshDir }).fetch(REST);
  assert.equal(looped.error, STATS_ERRORS.redirect('FTCScout'));
  assert.equal(loop.calls.length, 4);
});

test('timeout: a source that never answers fails with the timeout sentence', async () => {
  const f = fakeFetch(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  );
  const started = Date.now();
  const r = await createStatsClient({ fetch: f, cacheDir: freshDir, timeoutMs: 50 }).fetch(REST);
  assert.equal(r.ok, false);
  assert.equal(r.status, 0);
  assert.equal(r.error, STATS_ERRORS.timeout('FTCScout'));
  assert.ok(Date.now() - started < 2000);
  // A body that stalls after the headers is cut off by the same timer.
  const stall = fakeFetch(
    (_url, init) =>
      new Response(
        new ReadableStream({
          start(ctl) {
            ctl.enqueue(new TextEncoder().encode('{"a":'));
            init.signal.addEventListener('abort', () => ctl.error(new DOMException('aborted', 'AbortError')));
          },
        }),
        { status: 200 },
      ),
  );
  const s = await createStatsClient({ fetch: stall, cacheDir: freshDir, timeoutMs: 50 }).fetch(REST);
  assert.equal(s.error, STATS_ERRORS.timeout('FTCScout'));
  // A body stream that ignores the signal is cancelled by the timer too, and nothing is cached.
  const deaf = fakeFetch(
    () =>
      new Response(
        new ReadableStream({
          start(ctl) {
            ctl.enqueue(new TextEncoder().encode('{"a":'));
          },
        }),
        { status: 200 },
      ),
  );
  const deafDir = freshDir();
  const d = await createStatsClient({ fetch: deaf, cacheDir: () => deafDir, timeoutMs: 50 }).fetch(REST);
  assert.equal(d.status, 0);
  assert.equal(d.error, STATS_ERRORS.timeout('FTCScout'));
  assert.equal(fs.existsSync(deafDir), false);
});

test('offline, server errors, oversize, and unreadable answers are results, never thrown', async () => {
  const cases = [
    [() => Promise.reject(new TypeError('net::ERR_INTERNET_DISCONNECTED')), 0, STATS_ERRORS.offline('FTCScout')],
    [() => json({}, 500), 500, STATS_ERRORS.down('FTCScout')],
    [() => json({}, 429), 429, STATS_ERRORS.busy('FTCScout')],
    [() => json({}, 403), 403, STATS_ERRORS.refused('FTCScout')],
    [() => new Response('<html>', { status: 200 }), 200, STATS_ERRORS.unreadable('FTCScout')],
    [() => new Response('', { status: 200 }), 200, STATS_ERRORS.unreadable('FTCScout')],
    [() => new Response('x'.repeat(100), { status: 200 }), 200, STATS_ERRORS.unreadable('FTCScout'), 10],
    [() => new Response('[]', { status: 200, headers: { 'content-length': '999999' } }), 200, STATS_ERRORS.unreadable('FTCScout'), 10],
  ];
  for (const [answer, status, error, maxBytes] of cases) {
    const r = await createStatsClient({ fetch: fakeFetch(answer), cacheDir: freshDir, maxBytes }).fetch(REST);
    assert.equal(r.ok, false, error);
    assert.equal(r.status, status, error);
    assert.equal(r.error, error);
    assert.equal(r.fromCache, false);
  }
});

test('the FTC Events API is off with no key, and the key header is never cached', async () => {
  const dir = freshDir();
  const f = fakeFetch(() => json({ teams: [] }));
  const ev = { source: 'ftcEvents', route: '/v2.0/2025/teams', query: { teamNumber: 1234 } };
  const off = await createStatsClient({ fetch: f, cacheDir: () => dir }).fetch(ev);
  assert.equal(off.ok, false);
  assert.equal(off.error, EVENTS_KEY_MISSING);
  assert.equal(f.calls.length, 0);
  // With S24's auth hook (a fake header here), the call goes out with it, and the cache file holds no credentials.
  const secret = 'Basic dGVzdHVzZXI6dGVzdGtleQ==';
  const r = await createStatsClient({ fetch: f, cacheDir: () => dir, auth: () => secret }).fetch(ev);
  assert.equal(r.ok, true);
  assert.equal(f.calls[0].url, 'https://ftc-api.firstinspires.org/v2.0/2025/teams?teamNumber=1234');
  assert.equal(f.calls[0].init.headers.Authorization, secret);
  for (const file of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, file), 'utf8').includes('dGVzdHVzZXI6dGVzdGtleQ'));
});

test('the handlers use net.fetch and <userData>/stats-cache; the key channels stay pending for S24', async () => {
  assert.deepEqual(Object.keys(statsHandlers).sort(), ['stats.cacheClear', 'stats.fetch']);
  assert.ok(!('stats.fetch' in PENDING_HANDLERS) && !('stats.cacheClear' in PENDING_HANDLERS));
  for (const ch of ['stats.eventsKeyStatus', 'stats.eventsKeySet', 'stats.eventsKeyRemove']) assert.ok(ch in PENDING_HANDLERS, ch);
  const f = fakeFetch(() => json({ quickStats: 1 }));
  globalThis.__kineticNetFetch = f;
  const r = await statsHandlers['stats.fetch']({ source: 'ftcscout', route: '/rest/v1/teams/1234/quick-stats', query: { season: 2025 } });
  assert.equal(r.ok, true);
  assert.equal(f.calls[0].url, 'https://api.ftcscout.org/rest/v1/teams/1234/quick-stats?season=2025');
  const dir = path.join(userData, 'stats-cache');
  assert.equal(fs.readdirSync(dir).length, 1);
  await statsHandlers['stats.cacheClear']();
  assert.equal(fs.existsSync(dir), false);
  // A bad request through the channel is still a result, not a thrown error.
  const bad = await statsHandlers['stats.fetch']({ source: 'ftcscout', route: 'https://evil.example/' });
  assert.equal(bad.ok, false);
  assert.equal(f.calls.length, 1);
});
