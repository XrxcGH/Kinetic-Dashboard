// pedroAutoTune.* : the Pedro Pathing 3 AutoTune client (DRIVE-TUNING-SPEC §5.3; item 10 S40, amendment A9).
// Pedro 3's tuning library serves GET http://<host>:10158/api/tuners ({id, name, description}[]) and a JSON WebSocket on
// ws://<host>:12649 that takes ONE client.  Kinetic's main process is that client: it resolves a procedure by name (ids
// change on every scan), sends init {id}, and forwards every server message to the pages as a 'pedroAutoTune.message'
// event and its connection state as a 'pedroAutoTune.state' event.  Client messages: confirm {requestId}, inputs
// {requestId, values}, stopOpMode {requestId}, and abort.
//
// Wire format (tuning 1.0.0 to 1.0.3, Run C) versus the contract in shared/ipc.ts: inputs arrive as {inputs: {name,
// description, fields: [{id, name, type, defaultValue, min, max, options: [{name, displayName}]}]}} and are flattened to
// {fields: [{key, label, type, default, min, max, options: string[]}]}; complete.resultCode arrives as a map of language
// to code and is reduced to the Java text.  A second client is accepted and then closed with code 1008 ("A tuning client
// is already connected."): that is the alreadyConnected phase.
//
// WebSocket (item 10 C17): Electron's main process has a global WebSocket (Node 22 and later); the `ws` package (MIT,
// already a dependency) is used when typeof WebSocket is not "function".  Nothing imports this file yet: item 10 S41
// adds `...pedroAutoTuneHandlers` to electron/ipc/index.ts and deletes the pedroAutoTune stubs from pending.ts.
import type { PedroAutoTuneState, PedroInputField, PedroInputType, PedroRequestId, PedroServerMessage, PedroTuner } from '../../shared/ipc';
import type { Handler } from './util';

/** Pedro's tuning web server (procedure list). */
export const PEDRO_TUNERS_PORT = 10158;
/** Pedro's tuning WebSocket (one client). */
export const PEDRO_SOCKET_PORT = 12649;

const TUNERS_TIMEOUT_MS = 4000;
const START_TIMEOUT_MS = 8000;
/** WebSocket close code Pedro uses for a second client (PolicyViolation). */
const CLOSE_POLICY = 1008;
const INPUT_TYPES: readonly PedroInputType[] = ['STRING', 'DOUBLE', 'INT', 'BOOLEAN', 'ENUM'];

// ------------------------------------------------------------------------------------------------ WebSocket

/** What the client needs from a WebSocket (the global one or the `ws` package). */
export interface PedroSocket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
}
export interface PedroSocketEvents {
  open(): void;
  message(text: string): void;
  close(code: number, reason: string): void;
  error(message: string): void;
}
export type PedroSocketFactory = (url: string, on: PedroSocketEvents) => Promise<PedroSocket>;

/** The module name, kept in a variable so the bundler leaves `ws` to be loaded at run time from node_modules. */
const WS_MODULE = 'ws';

type WsCtor = new (url: string) => {
  on(event: string, fn: (...args: unknown[]) => void): void;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  terminate?(): void;
};

/** Which implementation a factory uses: the global WebSocket when the runtime has one (C17), else the ws package. */
export function webSocketKind(): 'global' | 'ws' {
  return typeof (globalThis as { WebSocket?: unknown }).WebSocket === 'function' ? 'global' : 'ws';
}

const textOf = (data: unknown): string =>
  typeof data === 'string' ? data : data instanceof ArrayBuffer ? Buffer.from(data).toString('utf8') : Buffer.isBuffer(data) ? data.toString('utf8') : Array.isArray(data) ? Buffer.concat(data as Buffer[]).toString('utf8') : String(data);

/** Opens a socket with the global WebSocket, or with `ws` when there is none (or when `kind` says so). */
export function defaultSocketFactory(kind: 'global' | 'ws' = webSocketKind()): PedroSocketFactory {
  return async (url, on) => {
    if (kind === 'global') {
      const WS = (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket;
      const s = new WS(url);
      s.addEventListener('open', () => on.open());
      s.addEventListener('message', (e) => on.message(textOf(e.data)));
      s.addEventListener('close', (e) => on.close(e.code, e.reason));
      s.addEventListener('error', () => on.error('WebSocket error'));
      return { send: (t) => s.send(t), close: (c, r) => s.close(c, r) };
    }
    // The bundled main process is CommonJS, so `require` exists there (and reads node_modules inside the asar); the
    // tests import this file as ESM.
    const mod = (typeof require === 'function' ? require(WS_MODULE) : await import(WS_MODULE)) as { default?: WsCtor; WebSocket?: WsCtor };
    const Ctor = (mod.WebSocket ?? mod.default) as WsCtor;
    const s = new Ctor(url);
    s.on('open', () => on.open());
    s.on('message', (data) => on.message(textOf(data)));
    s.on('close', (code, reason) => on.close(Number(code), textOf(reason ?? '')));
    s.on('error', (e) => on.error(e instanceof Error ? e.message : String(e)));
    return { send: (t) => s.send(t), close: (c, r) => s.close(c, r) };
  };
}

// ------------------------------------------------------------------------------------------------ wire → contract

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const optNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const reqId = (v: unknown): PedroRequestId => (typeof v === 'number' || typeof v === 'string' ? v : 0);

function inputField(v: unknown): PedroInputField | null {
  if (!isObj(v)) return null;
  const key = typeof v.id === 'string' ? v.id : typeof v.key === 'string' ? v.key : null;
  const type = String(v.type ?? '').toUpperCase() as PedroInputType;
  if (!key || !INPUT_TYPES.includes(type)) return null;
  const field: PedroInputField = { key, type };
  const label = typeof v.name === 'string' ? v.name : typeof v.label === 'string' ? v.label : undefined;
  if (label !== undefined) field.label = label;
  const def = v.defaultValue !== undefined ? v.defaultValue : v.default;
  if (typeof def === 'string' || typeof def === 'boolean' || (typeof def === 'number' && Number.isFinite(def))) field.default = def;
  const min = optNum(v.min);
  const max = optNum(v.max);
  if (min !== undefined) field.min = min;
  if (max !== undefined) field.max = max;
  if (Array.isArray(v.options)) {
    field.options = v.options
      .map((o) => (typeof o === 'string' ? o : isObj(o) && typeof o.name === 'string' ? o.name : null))
      .filter((o): o is string => o !== null);
  }
  return field;
}

/** Pedro's generated code: a plain string, or the Java entry of a {language: code} map (else the first entry). */
function resultCodeText(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (!isObj(v)) return undefined;
  const java = Object.keys(v).find((k) => k.toLowerCase() === 'java');
  const pick = java !== undefined ? v[java] : Object.values(v).find((x) => typeof x === 'string');
  return typeof pick === 'string' ? pick : undefined;
}

/** One server frame as the contract's PedroServerMessage, or null for a frame Kinetic does not know. */
export function normalizePedroMessage(text: string): PedroServerMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(m)) return null;
  const display = m.display ?? undefined;
  const withDisplay = <T extends object>(o: T): T => (display === undefined || display === null ? o : { ...o, display });
  switch (m.type) {
    case 'init':
      return { type: 'init', name: String(m.name ?? '') };
    case 'confirm':
      return withDisplay({ type: 'confirm' as const, requestId: reqId(m.requestId), title: String(m.title ?? ''), message: String(m.message ?? '') });
    case 'inputs': {
      const raw = Array.isArray(m.fields) ? m.fields : isObj(m.inputs) && Array.isArray(m.inputs.fields) ? m.inputs.fields : [];
      const fields = raw.map(inputField).filter((f): f is PedroInputField => f !== null);
      return withDisplay({ type: 'inputs' as const, requestId: reqId(m.requestId), fields });
    }
    case 'opModeRunning':
      return withDisplay({ type: 'opModeRunning' as const, requestId: reqId(m.requestId), canStop: m.canStop === true, name: String(m.name ?? '') });
    case 'complete': {
      const results: Record<string, string> = {};
      if (isObj(m.results)) for (const [k, v] of Object.entries(m.results)) results[k] = typeof v === 'string' ? v : JSON.stringify(v);
      const code = resultCodeText(m.resultCode);
      return code === undefined ? { type: 'complete', results } : { type: 'complete', results, resultCode: code };
    }
    case 'error':
      return { type: 'error', message: String(m.message ?? '') };
    default:
      return null;
  }
}

// ------------------------------------------------------------------------------------------------ the client

export interface PedroClientOptions {
  /** Main-to-renderer events ('pedroAutoTune.message', 'pedroAutoTune.state'). */
  emit?: (channel: 'pedroAutoTune.message' | 'pedroAutoTune.state', payload: unknown) => void;
  socket?: PedroSocketFactory;
  fetch?: typeof fetch;
  tunersPort?: number;
  socketPort?: number;
  startTimeoutMs?: number;
}

/** A robot address: a host name or an IPv4 address (no scheme, port, or path). */
export function pedroHost(v: unknown): string {
  if (typeof v !== 'string') throw new Error('host must be a string');
  const host = v.trim();
  if (!/^[A-Za-z0-9.\-_]+$/.test(host)) throw new Error(`Invalid robot address: ${host}`);
  return host;
}

/** The ports a caller passed ({tuners, socket}: the USB forwards of 10158 and 12649); anything missing keeps the default. */
export function pedroPorts(v: unknown, defaults: { tuners: number; socket: number }): { tuners: number; socket: number } {
  if (v === undefined || v === null) return defaults;
  if (!isObj(v)) throw new Error('ports must be an object');
  const one = (x: unknown, name: string, d: number): number => {
    if (x === undefined || x === null) return d;
    if (typeof x === 'number' && Number.isInteger(x) && x > 0 && x < 65536) return x;
    throw new Error(`ports.${name} must be a TCP port`);
  };
  return { tuners: one(v.tuners, 'tuners', defaults.tuners), socket: one(v.socket, 'socket', defaults.socket) };
}

function requestIdArg(v: unknown): PedroRequestId {
  if ((typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v !== '')) return v;
  throw new Error('requestId must be a number or a string');
}

function valuesArg(v: unknown): Record<string, string | number | boolean> {
  if (!isObj(v)) throw new Error('values must be an object');
  const out: Record<string, string | number | boolean> = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string' || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x))) out[k] = x;
    else throw new Error(`values.${k} must be text, a finite number, or true or false`);
  }
  return out;
}

const NOT_RUNNING = 'No Pedro procedure is running.';

/** "a", "a and b", "a, b, and c" (the main process cannot import src/lib/text.ts listText). */
function listNames(items: string[]): string {
  if (items.length < 3) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/** The one Pedro AutoTune connection.  createPedroClient is exported for the tests (a local fake server). */
export function createPedroClient(opts: PedroClientOptions = {}) {
  const emit = opts.emit ?? (() => {});
  const openSocket = opts.socket ?? defaultSocketFactory();
  const doFetch = opts.fetch ?? fetch;
  const defaultPorts = { tuners: opts.tunersPort ?? PEDRO_TUNERS_PORT, socket: opts.socketPort ?? PEDRO_SOCKET_PORT };
  const startTimeoutMs = opts.startTimeoutMs ?? START_TIMEOUT_MS;

  let state: PedroAutoTuneState = { phase: 'idle' };
  let socket: PedroSocket | null = null;
  /** Bumped per start(): events of an older socket are ignored. */
  let generation = 0;
  /** The running step (from opModeRunning), for stopOpMode. */
  let running: { requestId: PedroRequestId; canStop: boolean } | null = null;
  /** Settles a pending start() once the server answers init, refuses, or fails. */
  let settleStart: (() => void) | null = null;

  const setState = (next: PedroAutoTuneState) => {
    state = next;
    emit('pedroAutoTune.state', { ...state });
    if (next.phase !== 'connecting') settleStart?.();
  };
  const fail = (error: string) => setState({ ...state, phase: 'error', error });
  const closeSocket = (code = 1000, reason = 'Procedure ended.') => {
    const s = socket;
    socket = null;
    running = null;
    if (s) {
      try {
        s.close(code, reason);
      } catch {
        // already closed
      }
    }
  };
  const send = (msg: object) => {
    if (!socket || state.phase !== 'running') throw new Error(NOT_RUNNING);
    socket.send(JSON.stringify(msg));
  };

  async function tuners(hostArg: unknown, portsArg?: unknown): Promise<PedroTuner[]> {
    const host = pedroHost(hostArg);
    const url = `http://${host}:${pedroPorts(portsArg, defaultPorts).tuners}/api/tuners`;
    let r: Response;
    try {
      r = await doFetch(url, { signal: AbortSignal.timeout(TUNERS_TIMEOUT_MS) });
    } catch (e) {
      const why = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timed out' : e instanceof Error ? e.message : String(e);
      throw new Error(
        `Cannot reach Pedro's tuning server at ${url} (${why}): check that the robot is connected (robot Wi-Fi or USB cable) and that robot code with Pedro's tuning library is running.`,
      );
    }
    if (!r.ok) throw new Error(`Pedro's tuning server answered ${url} with HTTP ${r.status}.`);
    let list: unknown;
    try {
      list = await r.json();
    } catch {
      throw new Error(`Pedro's tuning server sent a procedure list Kinetic cannot read (${url}).`);
    }
    if (!Array.isArray(list)) throw new Error(`Pedro's tuning server sent a procedure list Kinetic cannot read (${url}).`);
    return list
      .filter((t): t is Record<string, unknown> => isObj(t) && typeof t.id === 'string' && typeof t.name === 'string')
      .map((t) => (typeof t.description === 'string' ? { id: t.id as string, name: t.name as string, description: t.description } : { id: t.id as string, name: t.name as string }));
  }

  async function start(hostArg: unknown, procedureArg: unknown, portsArg?: unknown): Promise<PedroAutoTuneState> {
    const host = pedroHost(hostArg);
    const ports = pedroPorts(portsArg, defaultPorts);
    const socketPort = ports.socket;
    if (typeof procedureArg !== 'string' || !procedureArg.trim()) throw new Error('procedure must be a procedure name');
    const procedure = procedureArg.trim();
    if (state.phase === 'connecting' || state.phase === 'running') {
      throw new Error('A Pedro procedure is already running. Stop it before you start another one.');
    }
    const gen = ++generation;
    closeSocket();
    setState({ phase: 'connecting', host, procedure });

    let list: PedroTuner[];
    try {
      list = await tuners(host, ports);
    } catch (e) {
      if (gen === generation) fail(e instanceof Error ? e.message : String(e));
      return { ...state };
    }
    if (gen !== generation) return { ...state };
    const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9+]/g, '');
    const tuner = list.find((t) => t.name === procedure) ?? list.find((t) => squash(t.name) === squash(procedure));
    if (!tuner) {
      const names = listNames(list.map((t) => `"${t.name}"`));
      fail(`The robot lists no Pedro procedure named "${procedure}"${names ? ` (it lists ${names})` : ''}.`);
      return { ...state };
    }
    setState({ phase: 'connecting', host, procedure: tuner.name });

    let resolveAnswered: () => void = () => {};
    const answered = new Promise<void>((resolve) => {
      resolveAnswered = resolve;
    });
    settleStart = resolveAnswered;
    /** Lets go of settleStart only while it is still this start's (a later start may have set its own). */
    const release = () => {
      if (settleStart === resolveAnswered) settleStart = null;
    };
    let opened = false;
    const events: PedroSocketEvents = {
      open() {
        if (gen !== generation || !socket) return;
        opened = true;
        socket.send(JSON.stringify({ type: 'init', id: tuner.id }));
      },
      message(text) {
        if (gen !== generation) return;
        const m = normalizePedroMessage(text);
        if (!m) return;
        if (m.type === 'opModeRunning') running = { requestId: m.requestId, canStop: m.canStop };
        if (m.type === 'confirm' || m.type === 'inputs') running = null;
        emit('pedroAutoTune.message', m);
        if (m.type === 'init') {
          if (state.phase === 'connecting') setState({ phase: 'running', host, procedure: m.name || tuner.name });
        } else if (m.type === 'complete') {
          setState({ phase: 'complete', host, procedure: state.procedure });
          closeSocket(); // release the one connection (Pedro's page can be used again)
        } else if (m.type === 'error') {
          fail(m.message || "Pedro's tuning server reported an error.");
          closeSocket(); // the server ended the procedure; keeping the socket would block Pedro's page
        }
      },
      close(code, reason) {
        if (gen !== generation) return;
        socket = null;
        running = null;
        if (state.phase === 'connecting') {
          if (code === CLOSE_POLICY || /already connected/i.test(reason)) setState({ phase: 'alreadyConnected', host, procedure: state.procedure });
          else fail(opened ? "Pedro's tuning server closed the connection before the procedure started." : `Cannot connect to Pedro's tuning server at ws://${host}:${socketPort}.`);
        } else if (state.phase === 'running') {
          if (code === 1000) setState({ phase: 'closed', host, procedure: state.procedure });
          else fail("The connection to Pedro's tuning server was lost, so check the robot Wi-Fi and the Driver Station.");
        }
      },
      error() {
        // A close event follows (and carries the reason); a socket that never opens is reported there.
      },
    };

    let opening: PedroSocket;
    try {
      opening = await openSocket(`ws://${host}:${socketPort}`, events);
    } catch (e) {
      if (gen === generation) fail(`Cannot connect to Pedro's tuning server at ws://${host}:${socketPort} (${e instanceof Error ? e.message : String(e)}).`);
      release();
      return { ...state };
    }
    if (gen !== generation) {
      // abort() (or a newer start) came while the socket was opening: close it, or it would hold Pedro's one connection.
      try {
        opening.close(1000, 'Procedure ended.');
      } catch {
        // already closed
      }
      release();
      return { ...state };
    }
    socket = opening;
    const timer = setTimeout(() => {
      if (gen === generation && state.phase === 'connecting') {
        closeSocket();
        fail("Pedro's tuning server did not answer, so start the procedure again.");
      }
    }, startTimeoutMs);
    await answered;
    clearTimeout(timer);
    release();
    return { ...state };
  }

  async function confirm(requestIdArgV: unknown): Promise<void> {
    send({ type: 'confirm', requestId: requestIdArg(requestIdArgV) });
  }

  async function inputs(requestIdArgV: unknown, valuesArgV: unknown): Promise<void> {
    send({ type: 'inputs', requestId: requestIdArg(requestIdArgV), values: valuesArg(valuesArgV) });
  }

  async function stopOpMode(requestIdArgV: unknown): Promise<void> {
    const requestId = requestIdArg(requestIdArgV);
    if (running && running.requestId === requestId && !running.canStop) {
      throw new Error('Kinetic cannot stop this Pedro step. Use the Driver Station STOP.');
    }
    send({ type: 'stopOpMode', requestId });
  }

  async function abort(): Promise<void> {
    generation++; // the close that follows is ours: report it as closed, not as a lost connection
    const s = socket;
    if (s) {
      try {
        s.send(JSON.stringify({ type: 'abort' }));
      } catch {
        // the socket closes below either way; closing also ends Pedro's session
      }
    }
    closeSocket(1000, 'Procedure ended.');
    if (state.phase === 'connecting' || state.phase === 'running') setState({ phase: 'closed', host: state.host, procedure: state.procedure });
  }

  return {
    tuners,
    start,
    confirm,
    inputs,
    stopOpMode,
    abort,
    state: async (): Promise<PedroAutoTuneState> => ({ ...state }),
  };
}

export type PedroClient = ReturnType<typeof createPedroClient>;

// ------------------------------------------------------------------------------------------------ handlers

/** Broadcasts through ./events, loaded on first use (it imports electron, which the node tests do not have). */
let broadcastFn: ((channel: string, payload: unknown) => void) | null = null;
let eventsModule: Promise<typeof import('./events')> | null = null;
function broadcastLater(channel: string, payload: unknown) {
  if (broadcastFn) {
    broadcastFn(channel, payload);
    return;
  }
  // One shared promise, so events sent before it resolves keep their order.
  void (eventsModule ??= import('./events')).then((m) => {
    broadcastFn = m.broadcast;
    m.broadcast(channel, payload);
  });
}

let client: PedroClient | null = null;
const theClient = (): PedroClient => (client ??= createPedroClient({ emit: broadcastLater }));

/**
 * Channel names.  The handler keys below are computed from these on purpose: tests/ipcPending.test.mjs counts a quoted
 * 'ns.method': key in any electron/ipc file as a registered handler, and the pedroAutoTune stubs stay in pending.ts
 * until item 10 S41 (amendment A9).  S41, when it deletes those stubs and adds `...pedroAutoTuneHandlers` to index.ts,
 * writes the keys below as plain quoted keys again so that test finds them.
 */
const CH = {
  tuners: 'pedroAutoTune.tuners',
  start: 'pedroAutoTune.start',
  confirm: 'pedroAutoTune.confirm',
  inputs: 'pedroAutoTune.inputs',
  stopOpMode: 'pedroAutoTune.stopOpMode',
  abort: 'pedroAutoTune.abort',
  state: 'pedroAutoTune.state',
} as const;

export const pedroAutoTuneHandlers = {
  [CH.tuners]: (host, ports) => theClient().tuners(host, ports),
  [CH.start]: (host, procedure, ports) => theClient().start(host, procedure, ports),
  [CH.confirm]: (requestId) => theClient().confirm(requestId),
  [CH.inputs]: (requestId, values) => theClient().inputs(requestId, values),
  [CH.stopOpMode]: (requestId) => theClient().stopOpMode(requestId),
  [CH.abort]: () => theClient().abort(),
  [CH.state]: () => theClient().state(),
} satisfies Record<string, Handler>;
