// The main process's polite HTTP client (FRC plan prerequisite P13; FRC-SPEC §3.13 and FR14, SCOUTING-SPEC §5.7).
// Every event-data and vendor web call (The Blue Alliance, FRC Events, Statbotics, Nexus, FTCScout, FTC Events) goes
// through one client per source, so Kinetic stays a well-behaved guest of services that publish few or no limits:
//
//   - a token bucket per source at Kinetic's own chosen rate (one token, so a burst never goes over the rate);
//   - conditional requests (If-None-Match with the ETag, or If-Modified-Since), so a repeat fetch costs a 304;
//   - a local freshness window from Cache-Control max-age, so a repeat fetch inside it never leaves the laptop;
//   - one request in flight per URL (a second caller shares the first one's answer);
//   - exponential backoff with full jitter on 429, 5xx, and network failures, Retry-After honored; no retry on 4xx;
//   - requests only under the source's base URL, and no redirects followed (a 3xx is an error).
//
// Ported from the author's FRC-Tools `@courier/ledger` PoliteClient (relicensed to Apache 2.0 with Kinetic,
// FRC-SPEC Q8). The sources and their chosen limits are the callers' (FRC plan S74 and S133; FTCScout, FTC Events,
// and Nexus limits come from S0a).  Keys never live here: `credentials` is read at each request (from keys.ts in the
// main process).
//
// Node-only (no electron import), so `node --test` can load it: fetch, clock, and jitter are injected.

/** How a source authenticates. */
export type PoliteAuth = { kind: 'none' } | { kind: 'header'; header: string } | { kind: 'basic' };

/** One web source and the limits Kinetic chose for it. */
export interface PoliteSource {
  /** Stable id: `tba`, `frcEvents`, `statbotics`, `nexus`, `ftcscout`, `ftcEvents`. */
  readonly id: string;
  /** As shown in messages: "The Blue Alliance". */
  readonly name: string;
  /** https://host/prefix with no trailing slash; every request is under it. */
  readonly baseUrl: string;
  readonly auth: PoliteAuth;
  /** Kinetic's own chosen rate (not a published limit unless S0a found one). */
  readonly requestsPerSecond: number;
  /** The conditional request the source supports. */
  readonly conditional: 'etag' | 'last-modified' | 'none';
}

export interface HttpResponse {
  readonly status: number;
  /** Header names in any case. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

export type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<HttpResponse>;

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface CacheEntry {
  readonly etag?: string;
  readonly lastModified?: string;
  readonly body: Uint8Array;
  /** When the entry was last confirmed current (clock ms). */
  readonly validatedAt: number;
  /** Seconds the source said it stays fresh (Cache-Control max-age), 0 when it did not say. */
  readonly maxAge: number;
}

/** Where answers are kept between requests: in memory by default; the event-data cache can persist it. */
export interface ConditionalCache {
  get(key: string): CacheEntry | undefined;
  set(key: string, entry: CacheEntry): void;
}

export class MemoryCache implements ConditionalCache {
  readonly #m = new Map<string, CacheEntry>();
  get(key: string): CacheEntry | undefined {
    return this.#m.get(key);
  }
  set(key: string, entry: CacheEntry): void {
    this.#m.set(key, entry);
  }
  get size(): number {
    return this.#m.size;
  }
}

/** The user's key for a source: the header value, or the username and key for Basic auth. */
export interface PoliteCredentials {
  readonly token?: string;
  readonly username?: string;
}

export interface PoliteClientOptions {
  readonly fetch: FetchLike;
  readonly clock?: Clock;
  readonly cache?: ConditionalCache;
  /** Read at every request, so a key set or removed in Settings applies at once and is never kept here. */
  readonly credentials?: () => PoliteCredentials | null;
  /** A value in [0, 1) for the backoff jitter (injected for tests). */
  readonly random?: () => number;
  /** Tries per request, the first included (default 5). */
  readonly maxAttempts?: number;
  /** First backoff ceiling in ms (default 500); it doubles per retry. */
  readonly baseBackoffMs?: number;
  /** Largest wait between tries in ms (default 30 s).  A longer Retry-After ends the request instead. */
  readonly maxBackoffMs?: number;
}

export interface GetResult {
  readonly body: Uint8Array;
  /** fresh-cache: never left the laptop; revalidated: a 304; network: a new body. */
  readonly origin: 'fresh-cache' | 'revalidated' | 'network';
  readonly status: number;
  /** Requests this answer took (0 for a fresh cache hit). */
  readonly attempts: number;
}

export interface PoliteStats {
  requests: number;
  freshCacheHits: number;
  revalidations: number;
  networkBodies: number;
  retries: number;
  sharedInFlight: number;
  throttledMs: number;
}

/** A request that failed: `status` is 0 when no answer arrived (offline, timeout, refused URL). */
export class PoliteError extends Error {
  readonly source: string;
  readonly status: number;
  /** Set when the source asked Kinetic to wait longer than the client waits: try again after this many ms. */
  readonly retryAfterMs?: number;
  constructor(source: string, message: string, status = 0, retryAfterMs?: number) {
    super(message);
    this.name = 'PoliteError';
    this.source = source;
    this.status = status;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BASE_BACKOFF_MS = 500;
const DEFAULT_MAX_BACKOFF_MS = 30_000;

/** One client per source: the main process keeps one each, so the token bucket covers every caller. */
export class PoliteClient {
  readonly source: PoliteSource;
  readonly stats: PoliteStats = { requests: 0, freshCacheHits: 0, revalidations: 0, networkBodies: 0, retries: 0, sharedInFlight: 0, throttledMs: 0 };

  readonly #fetch: FetchLike;
  readonly #clock: Clock;
  readonly #cache: ConditionalCache;
  readonly #credentials: () => PoliteCredentials | null;
  readonly #random: () => number;
  readonly #maxAttempts: number;
  readonly #baseBackoff: number;
  readonly #maxBackoff: number;
  readonly #inFlight = new Map<string, Promise<GetResult>>();
  /** The earliest clock time the bucket has a token again. */
  #nextAllowedAt = 0;

  constructor(source: PoliteSource, opts: PoliteClientOptions) {
    if (!(source.requestsPerSecond > 0) || !Number.isFinite(source.requestsPerSecond)) {
      throw new Error(`${source.name}: requestsPerSecond must be a positive number.`);
    }
    if (!/^https:\/\/[^/?#]+(?:\/[^?#]*[^/?#])?$/.test(source.baseUrl)) {
      throw new Error(`${source.name}: baseUrl must be an https URL with no trailing slash.`);
    }
    this.source = source;
    this.#fetch = opts.fetch;
    this.#clock = opts.clock ?? systemClock;
    this.#cache = opts.cache ?? new MemoryCache();
    this.#credentials = opts.credentials ?? (() => null);
    this.#random = opts.random ?? Math.random;
    this.#maxAttempts = Math.max(1, opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    this.#baseBackoff = opts.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.#maxBackoff = opts.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  }

  /** The full URL of a path under the source, or null when the path would leave it. */
  urlFor(path: string): string | null {
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || /[\\\s]/.test(path)) return null;
    let u: URL;
    try {
      u = new URL(this.source.baseUrl + path);
    } catch {
      return null;
    }
    const base = new URL(this.source.baseUrl);
    if (u.origin !== base.origin) return null;
    if (u.pathname !== base.pathname && !u.pathname.startsWith(base.pathname.replace(/\/?$/, '/'))) return null;
    return u.href;
  }

  /** GETs a path under the source's base URL (with its query string), politely. */
  get(path: string): Promise<GetResult> {
    const url = this.urlFor(path);
    if (!url) return Promise.reject(new PoliteError(this.source.id, `Kinetic only asks ${this.source.name} for pages under its own address.`));
    const shared = this.#inFlight.get(url);
    if (shared) {
      this.stats.sharedInFlight++;
      return shared;
    }
    const p = this.#get(url).finally(() => this.#inFlight.delete(url));
    this.#inFlight.set(url, p);
    return p;
  }

  /** GETs and parses JSON (the raw bytes stay in the cache). */
  async getJson<T = unknown>(path: string): Promise<T> {
    const { body } = await this.get(path);
    try {
      return JSON.parse(new TextDecoder().decode(body)) as T;
    } catch {
      throw new PoliteError(this.source.id, `${this.source.name} sent an answer Kinetic could not read.`, 200);
    }
  }

  #authHeaders(): Record<string, string> {
    const a = this.source.auth;
    if (a.kind === 'none') return {};
    const c = this.#credentials() ?? {};
    if (a.kind === 'header') {
      if (!c.token) throw new PoliteError(this.source.id, `${this.source.name} needs your key. Add it in Settings.`);
      return { [a.header]: c.token };
    }
    if (!c.username || !c.token) throw new PoliteError(this.source.id, `${this.source.name} needs your username and key. Add them in Settings.`);
    return { Authorization: `Basic ${Buffer.from(`${c.username}:${c.token}`).toString('base64')}` };
  }

  /** Waits for a token.  The slot is taken before the wait, so callers that arrive together queue up in order. */
  async #throttle(): Promise<void> {
    const interval = 1000 / this.source.requestsPerSecond;
    const now = this.#clock.now();
    const readyAt = Math.max(now, this.#nextAllowedAt);
    this.#nextAllowedAt = readyAt + interval;
    const wait = readyAt - now;
    if (wait > 0) {
      this.stats.throttledMs += wait;
      await this.#clock.sleep(wait);
    }
  }

  /** Full jitter: a wait drawn evenly from [0, ceiling], the ceiling doubling per retry. */
  #backoffFor(attempt: number): number {
    const ceiling = Math.min(this.#maxBackoff, this.#baseBackoff * 2 ** (attempt - 1));
    return Math.floor(this.#random() * ceiling);
  }

  async #get(url: string): Promise<GetResult> {
    const cached = this.#cache.get(url);
    if (cached && this.#clock.now() - cached.validatedAt < cached.maxAge * 1000) {
      this.stats.freshCacheHits++;
      return { body: cached.body, origin: 'fresh-cache', status: 200, attempts: 0 };
    }
    const headers: Record<string, string> = { Accept: 'application/json', ...this.#authHeaders() };
    if (cached) {
      if (this.source.conditional === 'etag' && cached.etag) headers['If-None-Match'] = cached.etag;
      else if (this.source.conditional === 'last-modified' && cached.lastModified) headers['If-Modified-Since'] = cached.lastModified;
    }

    let lastStatus = 0;
    for (let attempt = 1; attempt <= this.#maxAttempts; attempt++) {
      await this.#throttle();
      this.stats.requests++;
      let res: HttpResponse | null = null;
      try {
        res = await this.#fetch(url, { headers: { ...headers } });
      } catch {
        res = null; // offline, a timeout, or a refused connection: retried like a 5xx
      }
      lastStatus = res?.status ?? 0;

      if (res && res.status === 304) {
        if (!cached) throw new PoliteError(this.source.id, `${this.source.name} answered "not changed" to a first request.`, 304);
        this.stats.revalidations++;
        this.#cache.set(url, { ...cached, validatedAt: this.#clock.now(), maxAge: maxAgeOf(res, cached.maxAge) });
        return { body: cached.body, origin: 'revalidated', status: 304, attempts: attempt };
      }
      if (res && res.status >= 200 && res.status < 300) {
        this.stats.networkBodies++;
        const entry: CacheEntry = { body: res.body, validatedAt: this.#clock.now(), maxAge: maxAgeOf(res, 0) };
        const etag = header(res, 'etag');
        const lastModified = header(res, 'last-modified');
        this.#cache.set(url, { ...entry, ...(etag ? { etag } : {}), ...(lastModified ? { lastModified } : {}) });
        return { body: res.body, origin: 'network', status: res.status, attempts: attempt };
      }
      if (res && res.status >= 300 && res.status < 400) {
        throw new PoliteError(this.source.id, `${this.source.name} sent Kinetic to another address, so Kinetic stopped.`, res.status);
      }
      const retriable = !res || res.status === 429 || (res.status >= 500 && res.status < 600);
      if (!retriable) {
        throw new PoliteError(this.source.id, `${this.source.name} refused the request (HTTP ${lastStatus}).`, lastStatus);
      }
      if (attempt === this.#maxAttempts) break;
      const asked = res ? retryAfterMs(res, this.#clock.now()) : null;
      if (asked !== null && asked > this.#maxBackoff) {
        throw new PoliteError(this.source.id, `${this.source.name} asked Kinetic to wait before asking again.`, lastStatus, asked);
      }
      this.stats.retries++;
      await this.#clock.sleep(asked ?? this.#backoffFor(attempt));
    }
    throw new PoliteError(
      this.source.id,
      lastStatus
        ? `${this.source.name} did not answer after ${this.#maxAttempts} tries (HTTP ${lastStatus}).`
        : `Kinetic could not reach ${this.source.name} after ${this.#maxAttempts} tries.`,
      lastStatus,
    );
  }
}

function header(res: HttpResponse, name: string): string | undefined {
  for (const [k, v] of Object.entries(res.headers)) if (k.toLowerCase() === name) return v;
  return undefined;
}

function maxAgeOf(res: HttpResponse, fallback: number): number {
  const cc = header(res, 'cache-control');
  if (!cc) return fallback;
  if (/\bno-(?:cache|store)\b/i.test(cc)) return 0;
  const m = /\bmax-age\s*=\s*(\d+)/i.exec(cc);
  return m ? Number(m[1]) : fallback;
}

/** Retry-After in ms (seconds or an HTTP date), or null when absent or unreadable. */
function retryAfterMs(res: HttpResponse, now: number): number | null {
  const v = header(res, 'retry-after')?.trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - now) : null;
}

/**
 * The real fetch for PoliteClient: global fetch (Electron's main process has it), redirects not followed, a timeout
 * per request (default 10 s), header names lowercased.  A timeout or a network failure rejects (the client retries).
 */
export function httpFetch(timeoutMs = 10_000): FetchLike {
  return async (url, init) => {
    const res = await fetch(url, { headers: init.headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return { status: res.status, headers, body: new Uint8Array(await res.arrayBuffer()) };
  };
}
