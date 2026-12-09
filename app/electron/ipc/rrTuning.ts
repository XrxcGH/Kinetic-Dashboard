// rrTuning.* : fetches a Road Runner 1.0 tuning log from the robot (DRIVE-TUNING-SPEC §5.4; item 10 S42a).
// road-runner-ftc's FileServing registers GET /tuning/<kind>/latest.json on the Robot Controller's web server and names
// the file in an X-Filename header.  The port (8080) and the on-robot folder come from RR's docs, not its code
// (UNVERIFIED), so every failure is soft: the result is ok false with FETCH_FALLBACK, which sends the student to RR's own
// /tuning page to download the file and open it in Kinetic instead.  Nothing here throws.
//
// The text is returned as served, unparsed: tsconfig.electron.json includes only electron and shared, so the main
// process cannot import src/tuning/drive/rrImport.ts (the page parses it).  Limits: the host must be a bare host name or
// an IP address (anything else is refused before any request), the kind one of RrTuningKind, the whole download must
// finish within FETCH_TIMEOUT_MS (the headers within HEADERS_TIMEOUT_MS), and the body is capped at MAX_BYTES (RR logs
// are pretty-printed JSON, roughly 1.5 to 3 MB per minute of ramp at a 50 Hz loop; 32 MiB leaves room for long runs and fast
// loops while keeping a stray large response out of memory).
import type { RrTuningFetchResult, RrTuningKind } from '../../shared/ipc';
import type { Handler } from './util';

/** RR's tuning files are served by the Robot Controller's web server (port from RR's docs; UNVERIFIED). */
export const RR_TUNING_PORT = 8080;
/** The one sentence every failure returns (the contract's sentence, DRIVE-TUNING-SPEC §5.4). */
export const FETCH_FALLBACK = "Download the file from the robot's /tuning page and open it here.";
/** The largest body read, in bytes. */
export const MAX_BYTES = 32 * 1024 * 1024;
/** The whole download, headers and body. */
export const FETCH_TIMEOUT_MS = 30000;
/** No answer at all within this means the robot (or RR's route) is not there. */
export const HEADERS_TIMEOUT_MS = 5000;

export const RR_TUNING_KINDS: readonly RrTuningKind[] = ['forward-ramp', 'lateral-ramp', 'angular-ramp'];

const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/**
 * A robot address as typed: a host name (RFC 1123 labels), an IPv4 address, or a bracketed IPv6 address.  No scheme,
 * user info, port, path, query, or spaces.  Returns the host to put in the URL, or null when it is refused.
 */
export function rrTuningHost(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const host = v.trim();
  if (!host || host.length > 253) return null;
  if (host.startsWith('[')) {
    if (!/^\[[0-9A-Fa-f:.]+\]$/.test(host) || (host.match(/:/g) ?? []).length < 2) return null;
  } else {
    const labels = (host.endsWith('.') ? host.slice(0, -1) : host).split('.');
    if (!labels.every((l) => LABEL.test(l))) return null;
  }
  // The URL parser must read it back as exactly this host (catches anything the patterns above let through).
  try {
    const u = new URL(`http://${host}:${RR_TUNING_PORT}/`);
    if (u.hostname.toLowerCase() !== host.toLowerCase() || u.username || u.password || u.pathname !== '/') return null;
  } catch {
    return null;
  }
  return host;
}

/** A port the caller passed (the USB forward of 8080), or null when it is missing or not a TCP port. */
export function rrTuningPort(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 65536 ? v : null;
}

const isKind = (v: unknown): v is RrTuningKind => typeof v === 'string' && (RR_TUNING_KINDS as readonly string[]).includes(v);

/** The X-Filename header reduced to a safe base name (no folders, no control characters), or undefined. */
export function safeFileName(v: string | null | undefined): string | undefined {
  if (!v) return undefined;
  const base = v.split(/[\\/]/).pop() ?? '';
  const clean = base.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 128);
  return clean && clean !== '.' && clean !== '..' ? clean : undefined;
}

export interface RrTuningClientOptions {
  /** The fetch to use (tests pass a spy); the global fetch by default (Node 20 in Electron 33's main process). */
  fetch?: typeof fetch;
  /** The port RR's routes are on (tests pass an ephemeral one). */
  port?: number;
  timeoutMs?: number;
  headersTimeoutMs?: number;
  maxBytes?: number;
}

/** Reads the body up to `max` bytes; null when it is larger. */
async function readCapped(r: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(r.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await r.body?.cancel().catch(() => {});
    return null;
  }
  if (!r.body) return new Uint8Array(0);
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** The rrTuning client.  createRrTuningClient is exported for the tests (a local HTTP server). */
export function createRrTuningClient(opts: RrTuningClientOptions = {}) {
  const doFetch = opts.fetch ?? fetch;
  const port = opts.port ?? RR_TUNING_PORT;
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const headersTimeoutMs = opts.headersTimeoutMs ?? HEADERS_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? MAX_BYTES;

  async function fetchLatest(hostArg: unknown, kindArg: unknown, portArg?: unknown): Promise<RrTuningFetchResult> {
    // The kind is echoed as given so the caller can match the answer to its request.
    const kind = (typeof kindArg === 'string' ? kindArg : '') as RrTuningKind;
    const fail = (): RrTuningFetchResult => ({ ok: false, kind, error: FETCH_FALLBACK });
    const host = rrTuningHost(hostArg);
    if (!host || !isKind(kindArg)) return fail();
    const at = portArg === undefined || portArg === null ? port : rrTuningPort(portArg);
    if (at == null) return fail();
    const head = new AbortController();
    const headTimer = setTimeout(() => head.abort(), headersTimeoutMs);
    try {
      const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), head.signal]);
      const r = await doFetch(`http://${host}:${at}/tuning/${kindArg}/latest.json`, { signal, redirect: 'error' });
      clearTimeout(headTimer);
      if (r.status !== 200) {
        await r.body?.cancel().catch(() => {});
        return fail();
      }
      const bytes = await readCapped(r, maxBytes);
      if (!bytes) return fail();
      const text = new TextDecoder('utf-8').decode(bytes); // TextDecoder drops a leading BOM
      const result: RrTuningFetchResult = { ok: true, kind: kindArg, text };
      const fileName = safeFileName(r.headers.get('x-filename'));
      if (fileName) result.fileName = fileName;
      return result;
    } catch {
      return fail();
    } finally {
      clearTimeout(headTimer);
    }
  }

  return { fetch: fetchLatest };
}

export type RrTuningClient = ReturnType<typeof createRrTuningClient>;

let client: RrTuningClient | null = null;
const theClient = (): RrTuningClient => (client ??= createRrTuningClient());

export const rrTuningHandlers = {
  'rrTuning.fetch': (host, kind, port) => theClient().fetch(host, kind, port),
} satisfies Record<string, Handler>;
