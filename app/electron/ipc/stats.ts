// stats.* : public season stats, fetched by the main process only (PRACTICE-MATCH-SPEC §4.15; item 11 S22, C9).
// The renderer never calls these hosts: whether FTCScout allows browser CORS is unknown, and the FTC Events API key
// (item 11 S24) must never reach the renderer.  Rules, all enforced here before any request:
//   - Only two hosts, over https: api.ftcscout.org (REST under /rest/v1/, GraphQL at /graphql) and
//     ftc-api.firstinspires.org (under /v2.0/).  The route is a path checked to stay on that host; the query is encoded here.
//   - One request per call, nothing polled.  The whole download must finish within STATS_TIMEOUT_MS (10 s), and the
//     body is capped at STATS_MAX_BYTES.
//   - Redirects are never followed automatically: one to another host is refused, and one to the same host is followed
//     (up to MAX_REDIRECTS) only when the fetch answers the 3xx (Electron's net.fetch refuses them all; see send()).
//   - Answers that are ok are cached in <userData>/stats-cache/ (one JSON file per request, with the fetch time).  A
//     later call for the same request is answered from the cache until the caller asks for a refresh (the Refresh
//     button); stats.cacheClear empties the folder.  No credentials are ever written to the cache.
// Nothing here throws to the renderer: a failure is a result with ok false and one sentence (the stats.fetch contract).
//
// The FTC Events API needs the user's own key, which item 11 S24 stores (stats.eventsKey*, still in pending.ts).  Until
// then createStatsClient's `auth` option returns null and an ftcEvents request answers EVENTS_KEY_MISSING without a call.
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, net } from 'electron';
import type { StatsFetchRequest, StatsFetchResult, StatsSource } from '../../shared/ipc';
import { writeAtomic } from '../lib/atomicWrite';
import type { Handler } from './util';

/** Each source's only origin.  Nothing else is ever fetched. */
export const STATS_ORIGINS: Readonly<Record<StatsSource, string>> = {
  ftcscout: 'https://api.ftcscout.org',
  ftcEvents: 'https://ftc-api.firstinspires.org',
};
/** The whole request, headers and body (PRACTICE-MATCH-SPEC §4.15: 10 s). */
export const STATS_TIMEOUT_MS = 10000;
/** The largest answer read, in bytes (a season of per-match details is well under this). */
export const STATS_MAX_BYTES = 8 * 1024 * 1024;
/** Same-host redirects followed before giving up. */
export const MAX_REDIRECTS = 3;
/** Longest route, query value, and GraphQL query text accepted. */
const MAX_ROUTE = 512;
const MAX_QUERY_VALUE = 256;
const MAX_GRAPHQL = 32 * 1024;
/** The cache folder under userData, and the format tag of its files. */
export const STATS_CACHE_DIR = 'stats-cache';
export const STATS_CACHE_FORMAT = 'kinetic.statsCache/1';

const SOURCE_NAMES: Readonly<Record<StatsSource, string>> = { ftcscout: 'FTCScout', ftcEvents: 'the FTC Events API' };
/** A source name at the start of a sentence. */
const first = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The one sentence of each failure (the renderer shows it as given). */
export const STATS_ERRORS = {
  badRequest: 'Kinetic asks only FTCScout and the FTC Events API for stats, so this request was not sent.',
  offline: (s: string) => `Could not reach ${s}. Check the internet connection and try again.`,
  timeout: (s: string) => `${first(s)} did not answer within 10 seconds. Try again later.`,
  redirect: (s: string) => `${first(s)} sent the request to another site, so Kinetic stopped.`,
  notFound: (s: string) => `${first(s)} has no data for that request.`,
  refused: (s: string) => `${first(s)} refused the request.`,
  busy: (s: string) => `${first(s)} is busy. Try again in a minute.`,
  down: (s: string) => `${first(s)} is not answering right now. Try again later.`,
  unreadable: (s: string) => `${first(s)} sent an answer Kinetic cannot read.`,
} as const;
/** An ftcEvents request with no stored key (item 11 S24 adds the key). */
export const EVENTS_KEY_MISSING = 'The FTC Events API is off until you add your own key.';

const isSource = (v: unknown): v is StatsSource => v === 'ftcscout' || v === 'ftcEvents';
const QUERY_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** A checked request: the URL to call and how.  `key` names the request in the cache (no credentials in it). */
export interface StatsPlan {
  source: StatsSource;
  url: string;
  method: 'GET' | 'POST';
  body?: string;
  refresh: boolean;
  key: string;
}

/**
 * Turns the renderer's request into a URL on the source's own origin, or null when anything about it is refused:
 * an unknown source, a route outside the source's prefix, '..' or '.' segments, backslashes, a query or fragment in the
 * route, control characters, query keys that are not plain names, or GraphQL anywhere but FTCScout's /graphql.
 */
export function planStatsRequest(req: unknown): StatsPlan | null {
  if (typeof req !== 'object' || req === null || Array.isArray(req)) return null;
  const r = req as Partial<Record<keyof StatsFetchRequest, unknown>>;
  if (!isSource(r.source)) return null;
  const source = r.source;
  const route = r.route;
  if (typeof route !== 'string' || !route.startsWith('/') || route.length > MAX_ROUTE) return null;
  if (/[\\?#%@\s\u0000-\u001f\u007f]/.test(route)) return null;
  const segments = route.split('/').slice(1);
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  const graphql = source === 'ftcscout' && route === '/graphql';
  const allowed = source === 'ftcscout' ? graphql || route.startsWith('/rest/v1/') : route.startsWith('/v2.0/');
  if (!allowed) return null;

  const origin = STATS_ORIGINS[source];
  let url: URL;
  try {
    url = new URL(route, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.pathname !== route || url.username || url.password) return null;

  if (r.query !== undefined && r.query !== null) {
    if (typeof r.query !== 'object' || Array.isArray(r.query)) return null;
    const keys = Object.keys(r.query).sort();
    for (const k of keys) {
      const v = (r.query as Record<string, unknown>)[k];
      if (!QUERY_KEY.test(k)) return null;
      if (typeof v === 'number' ? !Number.isFinite(v) : typeof v !== 'string' || v.length > MAX_QUERY_VALUE) return null;
      url.searchParams.append(k, String(v));
    }
  }

  let body: string | undefined;
  if (graphql) {
    const g = r.graphql;
    if (typeof g !== 'object' || g === null || Array.isArray(g)) return null;
    const { query, variables } = g as { query?: unknown; variables?: unknown };
    if (typeof query !== 'string' || !query.trim() || query.length > MAX_GRAPHQL) return null;
    if (variables !== undefined && (typeof variables !== 'object' || variables === null || Array.isArray(variables))) return null;
    try {
      body = JSON.stringify(variables === undefined ? { query } : { query, variables });
    } catch {
      return null;
    }
    if (body.length > MAX_GRAPHQL * 2) return null;
  } else if (r.graphql !== undefined && r.graphql !== null) {
    return null;
  }

  const method = graphql ? 'POST' : 'GET';
  const key = createHash('sha256').update(`${source}\n${method}\n${url.href}\n${body ?? ''}`).digest('hex');
  return { source, url: url.href, method, body, refresh: r.refresh === true, key };
}

/** The fetch the client calls (Electron's net.fetch in the app; tests pass a fake). */
export type StatsFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface StatsClientOptions {
  fetch?: StatsFetch;
  /** The cache folder (tests pass a temp folder); <userData>/stats-cache by default. */
  cacheDir?: () => string;
  timeoutMs?: number;
  maxBytes?: number;
  now?: () => number;
  /** The Authorization header for an ftcEvents request, or null when no key is stored (item 11 S24). */
  auth?: (source: StatsSource) => string | null | Promise<string | null>;
}

interface CacheFile {
  format: typeof STATS_CACHE_FORMAT;
  source: StatsSource;
  url: string;
  status: number;
  fetchedAt: number;
  data: unknown;
}

/**
 * Reads the body up to `max` bytes; null when it is larger.  When `signal` aborts (the 10 s timer), the read is cancelled
 * even if the fetch's own body stream ignores the signal, and the caller sees `signal.aborted`.
 */
async function readCapped(r: Response, max: number, signal: AbortSignal): Promise<Uint8Array | null> {
  const declared = Number(r.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await r.body?.cancel().catch(() => {});
    return null;
  }
  if (!r.body) return new Uint8Array(0);
  const reader = r.body.getReader();
  const stop = () => void reader.cancel().catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || signal.aborted) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
  } finally {
    signal.removeEventListener('abort', stop);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

class RefusedRedirect extends Error {}

/** The stats client.  createStatsClient is exported for the tests (an injected fetch, never the network). */
export function createStatsClient(opts: StatsClientOptions = {}) {
  const doFetch: StatsFetch = opts.fetch ?? ((url, init) => net.fetch(url, init));
  const cacheDir = opts.cacheDir ?? (() => path.join(app.getPath('userData'), STATS_CACHE_DIR));
  const timeoutMs = opts.timeoutMs ?? STATS_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? STATS_MAX_BYTES;
  const now = opts.now ?? Date.now;
  const auth = opts.auth ?? (() => null);

  const cacheFile = (key: string) => path.join(cacheDir(), `${key}.json`);

  async function readCache(plan: StatsPlan): Promise<CacheFile | null> {
    try {
      const c = JSON.parse(await fsp.readFile(cacheFile(plan.key), 'utf8')) as Partial<CacheFile>;
      if (c.format !== STATS_CACHE_FORMAT || c.url !== plan.url || c.source !== plan.source) return null;
      if (typeof c.fetchedAt !== 'number' || typeof c.status !== 'number') return null;
      return { ...c, data: c.data ?? null } as CacheFile;
    } catch {
      return null;
    }
  }

  async function writeCache(plan: StatsPlan, status: number, fetchedAt: number, data: unknown): Promise<void> {
    const c: CacheFile = { format: STATS_CACHE_FORMAT, source: plan.source, url: plan.url, status, fetchedAt, data };
    // A cache that cannot be written (disk full, folder locked) never fails the fetch.
    await writeAtomic(cacheFile(plan.key), JSON.stringify(c)).catch(() => undefined);
  }

  /** One request with redirects handled here: same host followed, another host refused. */
  async function send(plan: StatsPlan, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
    const origin = STATS_ORIGINS[plan.source];
    let url = plan.url;
    let method = plan.method;
    let body = plan.body;
    for (let hop = 0; ; hop++) {
      // Electron 33's net.fetch rejects a 'manual' redirect ("Redirect was cancelled") instead of answering the 3xx, so
      // in the app every redirect is refused; a fetch that answers the 3xx (WHATWG) gets the same-host rule below.
      const r = await doFetch(url, { method, headers, body, signal, redirect: 'manual', credentials: 'omit' }).catch((e: unknown) => {
        if (!signal.aborted && /redirect/i.test(e instanceof Error ? e.message : String(e))) throw new RefusedRedirect();
        throw e;
      });
      // An opaque redirect (status 0) or a 3xx: never followed by the fetch itself.
      if (r.type === 'opaqueredirect' || r.status === 0) throw new RefusedRedirect();
      if (r.status < 300 || r.status > 399 || r.status === 304) return r;
      await r.body?.cancel().catch(() => {});
      const loc = r.headers.get('location');
      if (!loc || hop >= MAX_REDIRECTS) throw new RefusedRedirect();
      let next: URL;
      try {
        next = new URL(loc, url);
      } catch {
        throw new RefusedRedirect();
      }
      if (next.origin !== origin || next.username || next.password) throw new RefusedRedirect();
      url = next.href;
      // 303 (and a 301 or 302 after a POST, as browsers do) turns into a GET with no body.
      if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
        delete headers['Content-Type'];
      }
    }
  }

  async function fetchStats(reqArg: unknown): Promise<StatsFetchResult> {
    const plan = planStatsRequest(reqArg);
    const fail = (status: number, error: string, data: unknown = null): StatsFetchResult => ({
      ok: false,
      status,
      data,
      fetchedAt: now(),
      fromCache: false,
      error,
    });
    if (!plan) return fail(0, STATS_ERRORS.badRequest);
    const who = SOURCE_NAMES[plan.source];

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (plan.body !== undefined) headers['Content-Type'] = 'application/json';
    if (plan.source === 'ftcEvents') {
      let authHeader: string | null = null;
      try {
        authHeader = await auth(plan.source);
      } catch {
        authHeader = null;
      }
      if (!authHeader) return fail(0, EVENTS_KEY_MISSING);
      headers.Authorization = authHeader;
    }

    if (!plan.refresh) {
      const hit = await readCache(plan);
      if (hit) return { ok: true, status: hit.status, data: hit.data, fetchedAt: hit.fetchedAt, fromCache: true };
    }

    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    try {
      const r = await send(plan, headers, timeout.signal);
      const bytes = await readCapped(r, maxBytes, timeout.signal);
      if (timeout.signal.aborted) return fail(0, STATS_ERRORS.timeout(who));
      if (!bytes) return fail(r.status, STATS_ERRORS.unreadable(who));
      const text = new TextDecoder('utf-8').decode(bytes);
      let data: unknown = null;
      let parsed = false;
      if (text.trim()) {
        try {
          data = JSON.parse(text);
          parsed = true;
        } catch {
          data = null;
        }
      }
      if (r.status >= 200 && r.status < 300) {
        if (!parsed) return fail(r.status, STATS_ERRORS.unreadable(who));
        const fetchedAt = now();
        // A GraphQL answer carrying `errors` is passed on but not cached, so the next Load asks again.
        const gqlErrors = plan.method === 'POST' && Array.isArray((data as { errors?: unknown } | null)?.errors);
        if (!gqlErrors) await writeCache(plan, r.status, fetchedAt, data);
        return { ok: true, status: r.status, data, fetchedAt, fromCache: false };
      }
      const error =
        r.status === 404
          ? STATS_ERRORS.notFound(who)
          : r.status === 429
            ? STATS_ERRORS.busy(who)
            : r.status === 401 || r.status === 403
              ? STATS_ERRORS.refused(who)
              : r.status >= 500
                ? STATS_ERRORS.down(who)
                : STATS_ERRORS.refused(who);
      return fail(r.status, error, data);
    } catch (e) {
      if (e instanceof RefusedRedirect) return fail(0, STATS_ERRORS.redirect(who));
      if (timeout.signal.aborted) return fail(0, STATS_ERRORS.timeout(who));
      return fail(0, STATS_ERRORS.offline(who));
    } finally {
      clearTimeout(timer);
    }
  }

  async function clearCache(): Promise<void> {
    // Retries cover a file briefly held by antivirus or a sync tool on Windows.
    await fsp.rm(cacheDir(), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }

  return { fetch: fetchStats, cacheClear: clearCache };
}

export type StatsClient = ReturnType<typeof createStatsClient>;

let client: StatsClient | null = null;
const theClient = (): StatsClient => (client ??= createStatsClient());

// stats.eventsKeyStatus, stats.eventsKeySet, and stats.eventsKeyRemove stay in pending.ts until item 11 S24.
export const statsHandlers = {
  'stats.fetch': (req) => theClient().fetch(req),
  'stats.cacheClear': () => theClient().cacheClear(),
} satisfies Record<string, Handler>;
