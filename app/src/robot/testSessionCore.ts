// The tuning-test client: one
// session at a time for Drive Tuning now and the mechanism tools later.  It sends testStart, the 100 ms testHeartbeat
// with the hold-to-run state, testStop (STOP always wins), and testApply, testRead, testRebuild, and testClearFault; it
// reassembles testSamples chunks in order, acknowledges them (testAck), asks again for missing ones (testResend), and
// mirrors the robot's latched fault.  Every guard is enforced on the robot; this only mirrors them.
//
// Pure: the transport (send, request, and why commands are blocked) and the clock are injected, so node tests drive it
// with fakes.  robot/testSession.ts wires it to the robot store.  Runtime imports use .ts suffixes (node tests load it).
import type {
  ClientMsg, DriveTestKind, ResultMsg, TestApplyResult, TestAttend, TestFault, TestProgressMsg, TestResultMsg, TestRunParams,
  TestRunState, TestSamplesMsg, TestStartCmd, TestTarget, TestValueTarget,
} from '@shared/protocol';
import { DRIVE_TUNING_OPMODE, MECHANISM_TUNING_OPMODE, TEST_HEARTBEAT_MS } from '../../shared/protocol.ts';
import { soloStartParams, type SoloRunLevel } from '../tuning/soloRun.ts';
import { STOP_HINT } from './silentGate.ts';

/** Name of the mechanism tuning OpMode; the robot library registers it in step 12. */
export { MECHANISM_TUNING_OPMODE };

/** A missing sample chunk is asked for again this often, at most RESEND_MAX_TRIES times, then counted as lost. */
export const RESEND_RETRY_MS = 500;
export const RESEND_MAX_TRIES = 3;
/** A longer gap is not asked for: the robot keeps at most this many chunks (SampleBuffer.MAX_CHUNKS). */
export const SEQ_GAP_MAX = 12000;
/** The robot numbers its chunks with a Java int. */
const SEQ_MAX = 2 ** 31 - 1;
/** How long an apply or read waits for the robot's testResult. */
export const APPLY_TIMEOUT_MS = 5000;
/** A rebuild constructs the team's follower or drive: give it longer. */
export const REBUILD_TIMEOUT_MS = 15000;
/** After STOP, the session ends locally if the robot has not reported the end by then (the robot already stopped). */
export const STOP_SETTLE_MS = 2000;

export const STOP_REASON_BUTTON = 'Stopped from Kinetic.';
export const STOP_REASON_RELEASED = 'Stopped: the hold-to-run control was released.';
export const STOP_REASON_ESC = 'Stopped with Esc.';

// ------------------------------------------------------------------------------------------------ blocked reasons

export const BLOCKED_COMPETITION = 'Competition mode is on, so Kinetic sends no test commands to the robot.';
export const BLOCKED_REPLAY = 'Replay mode: tests need the live robot. Exit replay first.';
export const BLOCKED_DISCONNECTED = 'Not connected to the robot.';
export const BLOCKED_NO_LIBRARY_SUPPORT =
  "This robot's Kinetic library has no tuning tests. Update Kinetic in the robot code (Code & Deploy), then build and deploy.";

/** What decides whether test commands may go to the robot (read from the robot store by robot/testSession.ts). */
export interface TestGateFacts {
  /** The competition mode setting is on (robotRequestsBlocked). */
  competition: boolean;
  replay: boolean;
  connected: boolean;
  /** hello.features.tuning: the target kinds the robot accepts now; undefined = a library without tuning tests. */
  tuning: readonly string[] | undefined;
}

/** 'INIT "Kinetic Drive Tuning" on the robot first.' for a target kind the robot does not accept now. */
export function initFirstText(kind: TestTarget['kind']): string {
  return `INIT "${kind === 'drive' ? DRIVE_TUNING_OPMODE : MECHANISM_TUNING_OPMODE}" on the robot first.`;
}

/**
 * Why test commands cannot go to the robot now, or null when they can.  Without `kind` only the connection rules apply
 * (STOP, heartbeat, ack); with it, the robot must also list that kind in hello.features.tuning (docs/protocol.md).
 * Competition mode comes first: it blocks every robot request.
 */
export function testBlockedReason(f: TestGateFacts, kind?: TestTarget['kind']): string | null {
  if (f.competition) return BLOCKED_COMPETITION;
  if (f.replay) return BLOCKED_REPLAY;
  if (!f.connected) return BLOCKED_DISCONNECTED;
  if (kind == null) return null;
  if (f.tuning == null) return BLOCKED_NO_LIBRARY_SUPPORT;
  if (!f.tuning.includes(kind)) return initFirstText(kind);
  return null;
}

// ------------------------------------------------------------------------------------------------ keys

/**
 * What a key does on a test page: Esc stops.  Space is NOT a stop
 * key (it plays and pauses the replay bar app-wide, and a test page must not intercept it), so it maps to nothing.
 */
export function testKeyAction(key: string): 'stop' | null {
  return key === 'Escape' || key === 'Esc' ? 'stop' : null;
}

// ------------------------------------------------------------------------------------------------ injected parts

export interface TestTransport {
  /** Send one message without a req id; false when it could not be sent. */
  send(msg: ClientMsg): boolean;
  /** Send with a req id and resolve with the robot's ResultMsg (rejects on timeout or when not connected). */
  request(msg: ClientMsg, timeoutMs?: number): Promise<ResultMsg>;
  /** testBlockedReason for the current robot state. */
  blockedReason(kind?: TestTarget['kind']): string | null;
  /** Why no test starts though the connection is up: the robot is not responding.  STOP still goes out. */
  silentReason?(): string | null;
  /** What the robot's library does with testStart params.run (tuning/soloRun.ts); absent: 'none'. */
  soloLevel?(): SoloRunLevel;
}

export type TimerHandle = unknown;
export interface TestClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(h: TimerHandle): void;
  setInterval(fn: () => void, ms: number): TimerHandle;
  clearInterval(h: TimerHandle): void;
}

// ------------------------------------------------------------------------------------------------ state

/** idle = no test this session (or after reset); otherwise the robot's run state for the last test. */
export type TestPhase = 'idle' | TestRunState;

/** A test to start: what TestStartCmd carries. */
export interface TestStartSpec {
  test: DriveTestKind | (string & {});
  target: TestTarget;
  params: TestStartCmd['params'];
}

export interface TestStartOptions {
  /** A powered test: it runs only while the hold-to-run control is held, and releasing it stops the test. */
  holdToRun?: boolean;
  /**
   * An attended click-mode run: `held` stays true until the run ends, and setHeld(false) and
   * release() do nothing while it is active.  Only stop(reason) ends it (or the robot, or the connection).
   */
  latch?: boolean;
  /**
   * How the run was started: sent as testStart params.run when the robot's library reads
   * it (transport.soloLevel above 'none'); otherwise nothing is added and testStart is byte for byte as before.
   */
  run?: TestRunParams | null;
}

/** The sample stream of the current test. */
export interface TestSampleStatus {
  columns: string[] | null;
  /** Rows received (lost chunks excluded). */
  rows: number;
  chunks: number;
  /** Chunks known to be missing and still asked for. */
  missing: number[];
  /** Chunks the robot recycled ("samples lost") or never sent again. */
  lost: number[];
  /** Highest chunk acknowledged with testAck (every chunk up to it arrived or was lost); -1 before the first. */
  acked: number;
}

/** One value's last apply or read. */
export interface TestApplyEntry {
  op: 'apply' | 'read';
  pending: boolean;
  /** The value sent (apply only). */
  value?: unknown;
  result: TestApplyResult | null;
  /** The robot's refusal, its apply error, or a timeout. */
  error: string | null;
}

export interface TestSessionState {
  phase: TestPhase;
  test: string | null;
  target: TestTarget | null;
  holdToRun: boolean;
  /** The hold-to-run control is held (sent as testHeartbeat.held). */
  held: boolean;
  /** A latched (click-mode) run is active: held stays true until it ends. */
  latched: boolean;
  /** Clock ms when the test was started from here; null when idle. */
  startedAt: number | null;
  elapsedS: number;
  /** The robot's current phase or stop sentence. */
  message: string | null;
  /** Live readouts from the last testProgress. */
  values: Record<string, number>;
  /** The test's testResult (not an apply answer). */
  result: TestResultMsg | null;
  /** Why the test ended when it did not finish on its own; null otherwise. */
  stopReason: string | null;
  /** The robot's latched PowerGuard trip (mirror); cleared only by clearFault(). */
  fault: TestFault | null;
  /** The last command error (a refused start, apply, rebuild, or Clear). */
  error: string | null;
  samples: TestSampleStatus;
  /** Increments whenever the samples change (getSamples() rebuilds its rows then). */
  samplesVersion: number;
  /** Last apply or read per value target id. */
  applies: Record<string, TestApplyEntry>;
  rebuilding: boolean;
  /** The solo level the current (or last) run's testStart carried params.run for; 'none' when it carried none. */
  soloLevel: SoloRunLevel;
  /** params.run.attend of that testStart; null when it carried no run descriptor. */
  soloAttend: TestAttend | null;
}

export const ACTIVE_PHASES: readonly TestPhase[] = ['starting', 'running', 'stopping'];
/** true while a test is starting, running, or stopping (the heartbeat runs then). */
export function isTestActive(s: Pick<TestSessionState, 'phase'>): boolean {
  return ACTIVE_PHASES.includes(s.phase);
}
/** true while a Drive Tuning test runs (RobotStore.driveTuningActive). */
export function isDriveTestActive(s: Pick<TestSessionState, 'phase' | 'target'>): boolean {
  return isTestActive(s) && s.target?.kind === 'drive';
}

function emptySamples(): TestSampleStatus {
  return { columns: null, rows: 0, chunks: 0, missing: [], lost: [], acked: -1 };
}

export function initialTestSessionState(): TestSessionState {
  return {
    phase: 'idle',
    test: null,
    target: null,
    holdToRun: false,
    held: false,
    latched: false,
    startedAt: null,
    elapsedS: 0,
    message: null,
    values: {},
    result: null,
    stopReason: null,
    fault: null,
    error: null,
    samples: emptySamples(),
    samplesVersion: 0,
    applies: {},
    rebuilding: false,
    soloLevel: 'none',
    soloAttend: null,
  };
}

/** The assembled sample rows of the current test, in chunk order. */
export interface TestSamples {
  columns: string[] | null;
  rows: number[][];
  /** No chunk is missing or lost. */
  complete: boolean;
  lost: number[];
}

// ------------------------------------------------------------------------------------------------ words

const FAULT_TITLES: Record<TestFault['kind'], string> = {
  brownout: 'Battery voltage dropped (brownout)',
  overCurrent: 'Motor current too high',
  stall: 'Motor stalled',
  hubUnresponsive: 'A hub stopped responding',
  hubReset: 'A hub reset',
  noBattery: 'No battery voltage reading',
};
/** A short title for a fault kind ("Motor stalled"). */
export function faultTitle(kind: TestFault['kind'] | string): string {
  return FAULT_TITLES[kind as TestFault['kind']] ?? 'The robot stopped the test';
}

export type TestStatusIcon = 'idle' | 'run' | 'stop' | 'done' | 'fault';
export interface TestStatusText {
  icon: TestStatusIcon;
  /** One word or two ("Running"). */
  word: string;
  /** The detail line: the robot's phase or the stop reason; '' when none. */
  detail: string;
  /** Elapsed time while running ("4.2 s"), '' otherwise.  Kept apart from the live status so it is not announced. */
  elapsed: string;
}

/** Elapsed seconds as "4.2 s". */
export function formatElapsed(s: number): string {
  return `${(Number.isFinite(s) && s > 0 ? s : 0).toFixed(1)} s`;
}

/** The status line TestControls shows (icon plus words, never color alone). */
export function testStatusText(s: TestSessionState): TestStatusText {
  const elapsed = '';
  switch (s.phase) {
    case 'idle':
      return { icon: 'idle', word: 'No test running', detail: s.error ?? '', elapsed };
    case 'starting':
      return { icon: 'run', word: 'Starting', detail: s.message ?? '', elapsed };
    case 'running':
      return { icon: 'run', word: 'Running', detail: s.message ?? '', elapsed: formatElapsed(s.elapsedS) };
    case 'stopping':
      return { icon: 'stop', word: 'Stopping', detail: s.stopReason ?? s.message ?? '', elapsed };
    case 'done':
      return { icon: 'done', word: 'Finished', detail: s.result?.message ?? s.message ?? '', elapsed };
    case 'stopped':
      return { icon: 'stop', word: 'Stopped', detail: s.stopReason ?? s.result?.message ?? s.message ?? '', elapsed };
    case 'fault':
      return { icon: 'fault', word: 'Stopped by a fault', detail: s.fault?.message ?? s.stopReason ?? '', elapsed };
    default:
      return { icon: 'idle', word: 'No test running', detail: '', elapsed };
  }
}

// ------------------------------------------------------------------------------------------------ the session

export interface TestSession {
  getState(): TestSessionState;
  subscribe(fn: (s: TestSessionState) => void): () => void;
  /** Why a test of this kind cannot start now (blocked, a latched fault, or a test already running); null = it can. */
  startBlockedReason(kind: TestTarget['kind']): string | null;
  /** Start a test; resolves once the robot accepted it, rejects with the reason it was refused. */
  start(spec: TestStartSpec, opts?: TestStartOptions): Promise<void>;
  /** STOP: always sent while connected, whatever the state. */
  stop(reason?: string): void;
  /** The hold-to-run control changed; releasing it during a hold-to-run test stops the test. */
  setHeld(held: boolean): void;
  /** Same as setHeld(false). */
  release(): void;
  /** A message the robot sent (testProgress, testResult, testSamples). */
  handleMessage(msg: TestProgressMsg | TestResultMsg | TestSamplesMsg): void;
  apply(target: TestValueTarget, value: unknown, kind?: TestTarget['kind']): Promise<TestApplyResult>;
  read(target: TestValueTarget, kind?: TestTarget['kind']): Promise<TestApplyResult>;
  /** testRebuild (drive targets only; refused while a test runs). */
  rebuild(factory: string): Promise<void>;
  clearFault(): Promise<void>;
  /** The connection ended or competition mode turned on: the robot stops the test (no heartbeat); end it here. */
  connectionLost(reason: string): void;
  getSamples(): TestSamples;
  /** Back to idle after a finished test (the fault mirror stays until cleared). */
  reset(): void;
  dispose(): void;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

interface Waiter {
  resolve(r: TestApplyResult): void;
  reject(e: Error): void;
}

export function createTestSession(transport: TestTransport, clock: TestClock): TestSession {
  let state = initialTestSessionState();
  const subs = new Set<(s: TestSessionState) => void>();

  // samples
  let base: number | null = null;
  let highest = -1;
  const chunks = new Map<number, number[][]>();
  const lost = new Set<number>();
  /** Gaps too long to ask for: the first chunk of each -> its last one. */
  const gaps = new Map<number, number>();
  /** missing seq -> {tries, lastAsk} */
  const missing = new Map<number, { tries: number; lastAsk: number }>();
  let cache: { version: number; value: TestSamples } | null = null;

  let heartbeat: TimerHandle | null = null;
  let retryTimer: TimerHandle | null = null;
  let settleTimer: TimerHandle | null = null;
  const waiters = new Map<string, Waiter[]>();
  const waitTimers = new Map<string, TimerHandle>();
  /** Bumped by every start(), so a late answer to an earlier start is ignored. */
  let runId = 0;

  function set(patch: Partial<TestSessionState>) {
    state = { ...state, ...patch };
    for (const fn of subs) fn(state);
  }

  /** Commands that need only the connection (STOP, heartbeat, ack, resend). */
  function canSend(): boolean {
    return transport.blockedReason() == null;
  }

  // ---------------------------------------------------------------------------------- heartbeat

  function sendHeartbeat() {
    if (!canSend()) return;
    transport.send({ t: 'testHeartbeat', held: state.held });
  }
  function startHeartbeat() {
    stopHeartbeat();
    sendHeartbeat();
    heartbeat = clock.setInterval(sendHeartbeat, TEST_HEARTBEAT_MS);
  }
  function stopHeartbeat() {
    if (heartbeat != null) clock.clearInterval(heartbeat);
    heartbeat = null;
  }
  function clearSettle() {
    if (settleTimer != null) clock.clearTimeout(settleTimer);
    settleTimer = null;
  }

  /** The test ended (the robot said so, or the connection is gone). */
  function endRun(patch: Partial<TestSessionState>) {
    stopHeartbeat();
    clearSettle();
    set({ ...patch, held: false, latched: false });
    // Chunks still missing are asked for once more now that the robot has finished writing them.
    if (missing.size && askMissing([...missing.keys()], true)) {
      advanceAck();
      publishSamples();
    }
  }

  // ---------------------------------------------------------------------------------- samples

  function resetSamples() {
    base = null;
    highest = -1;
    chunks.clear();
    lost.clear();
    gaps.clear();
    missing.clear();
    stopRetry();
    cache = null;
  }

  function sampleStatus(): TestSampleStatus {
    let rows = 0;
    for (const r of chunks.values()) rows += r.length;
    return {
      columns: state.samples.columns,
      rows,
      chunks: chunks.size,
      missing: [...missing.keys()].sort((a, b) => a - b),
      lost: [...lost].sort((a, b) => a - b),
      acked: state.samples.acked,
    };
  }

  function publishSamples(patch: Partial<TestSampleStatus> = {}) {
    const st = { ...sampleStatus(), ...patch };
    set({ samples: st, samplesVersion: state.samplesVersion + 1 });
  }

  /** Asks for missing chunks again; true when one was given up on (moved to lost), so the caller re-acks and publishes. */
  function askMissing(seqs: number[], force = false): boolean {
    const lostBefore = lost.size;
    const now = clock.now();
    const ask: number[] = [];
    for (const s of seqs) {
      const m = missing.get(s);
      if (!m) continue;
      if (!force && m.tries > 0 && now - m.lastAsk < RESEND_RETRY_MS) continue;
      if (m.tries >= RESEND_MAX_TRIES) {
        // The robot never sent it again: count it as lost.
        missing.delete(s);
        lost.add(s);
        continue;
      }
      m.tries++;
      m.lastAsk = now;
      ask.push(s);
    }
    if (ask.length && canSend()) transport.send({ t: 'testResend', seqs: ask });
    if (missing.size) startRetry();
    else stopRetry();
    return lost.size !== lostBefore;
  }

  function startRetry() {
    if (retryTimer != null) return;
    retryTimer = clock.setInterval(() => {
      if (askMissing([...missing.keys()])) {
        advanceAck();
        publishSamples();
      }
    }, RESEND_RETRY_MS);
  }
  function stopRetry() {
    if (retryTimer != null) clock.clearInterval(retryTimer);
    retryTimer = null;
  }

  /** Acknowledge every chunk up to the highest contiguous one (arrived or lost). */
  function advanceAck() {
    if (base == null) return;
    let a = state.samples.acked < base ? base - 1 : state.samples.acked;
    while (chunks.has(a + 1) || lost.has(a + 1) || gaps.has(a + 1)) a = gaps.get(a + 1) ?? a + 1;
    if (a > state.samples.acked && a >= base) {
      if (canSend()) transport.send({ t: 'testAck', seq: a });
      state = { ...state, samples: { ...state.samples, acked: a } };
    }
  }

  function onSamples(msg: TestSamplesMsg) {
    const seq = msg.seq;
    if (!Number.isInteger(seq) || seq < 0 || seq > SEQ_MAX) return;
    // The first chunk of a test names the columns and sets where the numbering starts; until it arrives the numbering
    // is taken to start at 0 (docs/protocol.md: the first chunk carries columns).
    if (msg.columns && (base == null || chunks.size === 0)) base = seq;
    if (base == null) base = 0;
    if (seq < base) return; // a chunk of an earlier test
    let columns = state.samples.columns;
    if (msg.columns) columns = msg.columns.slice();
    if (msg.error) {
      // The robot recycled it before we asked: report the loss once (ignore a repeat, or a chunk we already have).
      if (chunks.has(seq) || lost.has(seq)) return;
      missing.delete(seq);
      lost.add(seq);
    } else if (!chunks.has(seq) && !lost.has(seq)) {
      chunks.set(seq, Array.isArray(msg.rows) ? msg.rows : []);
      missing.delete(seq);
    } else {
      return; // a duplicate
    }
    const fresh: number[] = [];
    const next = Math.max(base, highest + 1);
    const tooLong = seq - next > SEQ_GAP_MAX;
    if (tooLong) gaps.set(next, seq - 1);
    for (let s = next; s < seq && !tooLong; s++) {
      if (!chunks.has(s) && !lost.has(s) && !missing.has(s)) {
        missing.set(s, { tries: 0, lastAsk: 0 });
        fresh.push(s);
      }
    }
    highest = Math.max(highest, seq);
    state = { ...state, samples: { ...state.samples, columns } };
    if (fresh.length) askMissing(fresh, true);
    else if (!missing.size) stopRetry();
    advanceAck();
    publishSamples();
  }

  // ---------------------------------------------------------------------------------- apply and read

  function settleWaiters(id: string, fn: (w: Waiter) => void) {
    const list = waiters.get(id);
    waiters.delete(id);
    const t = waitTimers.get(id);
    if (t != null) clock.clearTimeout(t);
    waitTimers.delete(id);
    for (const w of list ?? []) fn(w);
  }

  function failApply(id: string, error: string) {
    const prev = state.applies[id];
    if (prev) set({ applies: { ...state.applies, [id]: { ...prev, pending: false, error } } });
    settleWaiters(id, (w) => w.reject(new Error(error)));
  }

  function valueOp(op: 'apply' | 'read', target: TestValueTarget, value: unknown, kind: TestTarget['kind']): Promise<TestApplyResult> {
    const blocked = transport.blockedReason(kind);
    if (blocked) {
      set({ error: blocked });
      return Promise.reject(new Error(blocked));
    }
    const id = target.id;
    const entry: TestApplyEntry = { op, pending: true, result: null, error: null, ...(op === 'apply' ? { value } : {}) };
    set({ applies: { ...state.applies, [id]: entry }, error: null });
    const p = new Promise<TestApplyResult>((resolve, reject) => {
      const list = waiters.get(id) ?? [];
      list.push({ resolve, reject });
      waiters.set(id, list);
    });
    const old = waitTimers.get(id);
    if (old != null) clock.clearTimeout(old);
    waitTimers.set(
      id,
      clock.setTimeout(() => failApply(id, op === 'apply' ? `The robot did not confirm this value, so it may or may not have arrived. ${STOP_HINT}` : 'The robot did not answer in time.'), APPLY_TIMEOUT_MS),
    );
    const msg: ClientMsg = op === 'apply' ? { t: 'testApply', target, value } : { t: 'testRead', target };
    transport.request(msg).then(
      (r) => {
        if (!r.ok) failApply(id, r.error || `The robot refused the ${op === 'apply' ? 'change' : 'read'}.`);
      },
      (e) => failApply(id, errText(e)),
    );
    return p;
  }

  function onApplyResult(msg: TestResultMsg) {
    const a = msg.apply!;
    const id = a.target?.id;
    if (typeof id !== 'string') return;
    const prev = state.applies[id];
    const entry: TestApplyEntry = {
      op: prev?.op ?? 'read',
      pending: false,
      ...(prev && 'value' in prev ? { value: prev.value } : {}),
      result: a,
      error: a.error ?? null,
    };
    set({ applies: { ...state.applies, [id]: entry } });
    settleWaiters(id, (w) => w.resolve(a));
  }

  // ---------------------------------------------------------------------------------- messages

  function latchFault(f: TestFault | undefined): TestFault | null {
    return f ? f : state.fault;
  }

  function sameTest(msg: { test: string | null; target: TestTarget }): boolean {
    return (
      state.test != null &&
      msg.test === state.test &&
      !!state.target &&
      msg.target?.kind === state.target.kind &&
      msg.target?.group === state.target.group
    );
  }

  function onProgress(msg: TestProgressMsg) {
    const fault = latchFault(msg.fault);
    // Progress of a test this session is not running (another client's, or one that already ended): only the fault
    // matters.
    if (!sameTest(msg) || !isTestActive(state)) {
      if (fault !== state.fault) set({ fault });
      return;
    }
    const st = msg.state;
    const patch: Partial<TestSessionState> = {
      elapsedS: Number.isFinite(msg.elapsedS) ? msg.elapsedS : state.elapsedS,
      // The last phase or question ("press A to keep the result") is over once the run is done.
      message: msg.message ?? (st === 'done' ? null : state.message),
      values: msg.values ?? state.values,
      fault,
    };
    if (st === 'done' || st === 'stopped' || st === 'fault') {
      endRun({
        ...patch,
        phase: msg.fault || st === 'fault' ? 'fault' : st,
        stopReason: st === 'done' ? null : state.stopReason ?? msg.message ?? null,
      });
    } else if (st === 'stopping' || state.phase !== 'stopping') {
      // Once STOP was pressed here the state stays "stopping" until the robot reports the end.
      set({ ...patch, phase: st });
    } else {
      set(patch);
    }
  }

  function onResult(msg: TestResultMsg) {
    if (msg.apply) {
      onApplyResult(msg);
      if (msg.fault) set({ fault: msg.fault });
      return;
    }
    const fault = latchFault(msg.fault);
    if (!sameTest(msg)) {
      if (fault !== state.fault) set({ fault });
      return;
    }
    const phase: TestPhase = msg.fault ? 'fault' : msg.ok ? 'done' : 'stopped';
    endRun({
      phase,
      result: msg,
      fault,
      message: msg.message ?? (phase === 'done' ? null : state.message),
      stopReason: msg.ok && !msg.fault ? null : state.stopReason ?? msg.fault?.message ?? msg.message ?? null,
    });
  }

  // ---------------------------------------------------------------------------------- API

  const session: TestSession = {
    getState: () => state,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },

    startBlockedReason(kind) {
      const blocked = transport.blockedReason(kind);
      if (blocked) return blocked;
      const silent = transport.silentReason?.();
      if (silent) return silent;
      if (state.fault) return 'Clear the fault first.';
      if (isTestActive(state)) return 'A test is already running.';
      if (state.rebuilding) return 'Wait for the rebuild to finish.';
      return null;
    },

    start(spec, opts = {}) {
      const why = session.startBlockedReason(spec.target.kind);
      if (why) {
        set({ error: why });
        return Promise.reject(new Error(why));
      }
      const id = ++runId;
      const holdToRun = !!opts.holdToRun;
      const latched = !!opts.latch;
      // params.run only for a robot that reads it; older robots get the page's params object as it is
      const level = transport.soloLevel?.() ?? 'none';
      const params = soloStartParams(spec.test, spec.params, level, opts.run);
      resetSamples();
      set({
        ...initialTestSessionState(),
        fault: state.fault,
        applies: state.applies,
        phase: 'starting',
        test: spec.test,
        target: { kind: spec.target.kind, group: spec.target.group },
        holdToRun,
        held: holdToRun,
        latched,
        startedAt: clock.now(),
        samplesVersion: state.samplesVersion + 1,
        soloLevel: params !== spec.params ? level : 'none',
        soloAttend: params !== spec.params ? ((opts.run?.attend as TestAttend | undefined) ?? null) : null,
      });
      const req = transport.request({ t: 'testStart', test: spec.test, target: spec.target, params });
      startHeartbeat();
      return req.then(
        (r) => {
          if (r.ok) return;
          const why2 = r.error || 'The robot refused to start the test.';
          if (id === runId && state.phase === 'starting') {
            stopHeartbeat();
            set({ phase: 'idle', held: false, latched: false, error: why2, startedAt: null });
          }
          throw new Error(why2);
        },
        (e) => {
          const why2 = errText(e);
          if (id === runId && state.phase === 'starting') {
            stopHeartbeat();
            set({ phase: 'idle', held: false, latched: false, error: why2, startedAt: null });
          }
          throw new Error(why2);
        },
      );
    },

    stop(reason = STOP_REASON_BUTTON) {
      // STOP always wins: sent first, whatever the local state (the robot may run a test this session lost track of).
      if (canSend()) transport.send({ t: 'testStop', reason });
      if (!isTestActive(state)) {
        if (state.held) set({ held: false });
        return;
      }
      set({ phase: 'stopping', held: false, stopReason: state.stopReason ?? reason });
      sendHeartbeat();
      clearSettle();
      const id = runId;
      settleTimer = clock.setTimeout(() => {
        settleTimer = null;
        if (id === runId && state.phase === 'stopping') endRun({ phase: 'stopped' });
      }, STOP_SETTLE_MS);
    },

    setHeld(held) {
      const h = !!held;
      if (h === state.held) return;
      // A latched run keeps held true until it ends: only stop() (or the robot, or the connection) ends it.
      if (!h && state.latched && isTestActive(state)) return;
      if (h) {
        // Pressing again only counts while a hold-to-run test is starting or running.
        if (state.holdToRun && (state.phase === 'starting' || state.phase === 'running')) {
          set({ held: true });
          sendHeartbeat();
        }
        return;
      }
      set({ held: false });
      if (state.holdToRun && isTestActive(state)) {
        sendHeartbeat();
        if (state.phase !== 'stopping') session.stop(STOP_REASON_RELEASED);
      }
    },

    release() {
      if (state.latched && isTestActive(state)) return;
      session.setHeld(false);
    },

    handleMessage(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'testProgress') onProgress(msg);
      else if (msg.t === 'testResult') onResult(msg);
      else if (msg.t === 'testSamples') onSamples(msg);
    },

    apply(target, value, kind = 'drive') {
      return valueOp('apply', target, value, kind);
    },
    read(target, kind = 'drive') {
      return valueOp('read', target, undefined, kind);
    },

    rebuild(factory) {
      const blocked = transport.blockedReason('drive');
      const why = blocked ?? (isTestActive(state) ? 'Stop the test before rebuilding.' : state.rebuilding ? 'A rebuild is already running.' : null);
      if (why) {
        set({ error: why });
        return Promise.reject(new Error(why));
      }
      set({ rebuilding: true, error: null });
      return transport.request({ t: 'testRebuild', factory }, REBUILD_TIMEOUT_MS).then(
        (r) => {
          set({ rebuilding: false, error: r.ok ? null : r.error || 'The robot could not rebuild.' });
          if (!r.ok) throw new Error(state.error!);
        },
        (e) => {
          set({ rebuilding: false, error: errText(e) });
          throw e instanceof Error ? e : new Error(errText(e));
        },
      );
    },

    clearFault() {
      const blocked = transport.blockedReason();
      if (blocked) {
        set({ error: blocked });
        return Promise.reject(new Error(blocked));
      }
      return transport.request({ t: 'testClearFault' }).then(
        (r) => {
          if (r.ok) {
            set({ fault: null, error: null });
            return;
          }
          const why = r.error || 'The robot did not clear the fault.';
          set({ error: why });
          throw new Error(why);
        },
        (e) => {
          set({ error: errText(e) });
          throw e instanceof Error ? e : new Error(errText(e));
        },
      );
    },

    connectionLost(reason) {
      for (const id of [...waiters.keys()]) failApply(id, reason);
      if (state.rebuilding) set({ rebuilding: false });
      if (isTestActive(state)) endRun({ phase: 'stopped', stopReason: reason });
      else if (state.held) set({ held: false });
      stopRetry();
    },

    getSamples() {
      if (cache && cache.version === state.samplesVersion) return cache.value;
      const seqs = [...chunks.keys()].sort((a, b) => a - b);
      const rows: number[][] = [];
      for (const s of seqs) for (const r of chunks.get(s)!) rows.push(r);
      const value: TestSamples = {
        columns: state.samples.columns,
        rows,
        complete: missing.size === 0 && lost.size === 0 && gaps.size === 0,
        lost: [...lost].sort((a, b) => a - b),
      };
      cache = { version: state.samplesVersion, value };
      return value;
    },

    reset() {
      if (isTestActive(state)) return;
      resetSamples();
      set({ ...initialTestSessionState(), fault: state.fault, applies: state.applies, samplesVersion: state.samplesVersion + 1 });
    },

    dispose() {
      stopHeartbeat();
      stopRetry();
      clearSettle();
      for (const t of waitTimers.values()) clock.clearTimeout(t);
      waitTimers.clear();
      waiters.clear();
      subs.clear();
    },
  };
  return session;
}
