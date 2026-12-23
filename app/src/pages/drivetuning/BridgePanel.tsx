// Drive Tuning: the Pedro Pathing 3 AutoTune bridge panel (item 10 S41; DRIVE-TUNING-SPEC §5.3).  For the "Pedro Pathing 3
// (Foresight)" profile only (pedro3), and only when the student opens it from Run tests: Kinetic's own tests stay the
// default path (BridgeOffer in RunStep.tsx).  The main process is the one client of Pedro's tuning server
// (electron/ipc/pedroAutoTune.ts, item 10 S40); this panel lists the robot's procedures, starts one by name, and renders
// every server message natively through the S40 page model (tuning/drive/pedroAutoTune.ts: pedroSessionReduce,
// pedroStopPlan, pedroInputDefaults, pedroInputErrors, mapPedroResults, pedroStepCannotStop, and pedroDriftWarning).
//
//   - confirm: the step card; a step Pedro cannot stop from here (canStop false) first gets a red card the student must
//     acknowledge before Continue, with Kinetic's own Top speed and Coast deceleration tests offered instead;
//   - inputs: one field per input, with its type and bounds, and the error next to the field;
//   - opModeRunning: the running step with STOP (stopOpMode when the step can stop, then abort always);
//   - complete: the results mapped onto the profile's targets and accepted into the same Apply step as Kinetic's own
//     tests (pageStore accept, then applyModel targetsForKey); resultCode is shown read-only and never pasted; unknown
//     keys are shown raw with "Bind to a field";
//   - error: the server's message as one plain line; "already connected": the fix (close the other tab).
//
// Safety: never in competition mode (the panel says so and sends nothing).  In a plain browser (npm run web, the UI
// audit) native calls reject, so the panel says the bridge is in the desktop app instead of showing an error.  The audit
// lays out each state through bridgeAuditSeed.dev.ts (preview: nothing is sent).
//
// The model part (bridge* functions above the components) is pure and tested in tests/drive/bridgePanel.test.mjs.
import { useEffect, useId, useRef, useState } from 'react';
import { create } from 'zustand';
import type { DriveLocalizerKind, DriveTestKind } from '@shared/protocol';
import { PEDRO_DEFAULT_PORTS, type PedroInputField, type PedroRequestId, type PedroTuner } from '@shared/ipc';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { ipcErrorText, isElectron, native, onNative } from '../../lib/ipc';
import { joinPath } from '../../lib/paths';
import { robotEndpointAt, robotRequestsBlocked, useRobot } from '../../robot/store';
import { createCountdown, isCountdownCancelKey, type CountdownSnapshot } from '../../tuning/countdown';
import { CANCELLED_TEXT, REFUSE_FOCUS, startFocusOk } from '../../tuning/runModel';
import { playCue, prepareCues, type CueName, type CueSettings } from '../../tuning/runCues';
import { testOrder, TEST_LABELS } from '../../tuning/drive/order';
import {
  checkPedroProcedure,
  mapPedroResults,
  parsePedroValue,
  PEDRO_FINGERPRINTS,
  PEDRO_IDLE_SESSION,
  pedroDriftWarning,
  pedroInputDefaults,
  pedroInputErrors,
  pedroProcedureFor,
  pedroSessionReduce,
  pedroStopPlan,
  type PedroCard,
  type PedroInputValue,
  type PedroResultMap,
  type PedroSession,
  type PedroSessionEvent,
} from '../../tuning/drive/pedroAutoTune';
// --- d3-ff (item 11 S44): the resolved heading α on a Foresight result ---
import { bridgeAlphaText, resolveFollowerConstants } from '../../tuning/drive/estimators';
import { useTeamTuner } from './teamTuner';
// --- end d3-ff ---
import type { DriveKind, DriveTarget } from '../../tuning/drive/targetMap';
import type { MeasuredValue, TestAnalysis } from './analyze';
import { targetKey, targetsForKey, valueText } from './applyModel';
import { useTargets } from './driveData';
import { drivePage, useDrivePage } from './pageStore';
import type { DriveGate } from './pageState';
import { parseDecimal } from '../../lib/num';

// ------------------------------------------------------------------------------------------------ copy

/** The profile the bridge belongs to. */
export const BRIDGE_PROFILE = 'pedro3';
export const BRIDGE_TITLE = 'Pedro AutoTune bridge';
export const BRIDGE_NO_STOP_TITLE = 'Kinetic cannot stop this step';
/** The red card's text before a step with canStop false (DRIVE-TUNING-SPEC §5.3 item 3). */
export const BRIDGE_NO_STOP_TEXT = 'Kinetic cannot stop this Pedro step. Keep a hand on the Driver Station STOP.';
export const BRIDGE_NO_STOP_ACK = 'I will keep a hand on the Driver Station STOP during this step.';
export const BRIDGE_ACK_FIRST = 'Acknowledge the red card first.';
export const BRIDGE_DESKTOP_ONLY = 'The Pedro AutoTune bridge is available in the Kinetic desktop app. Kinetic’s own tests work here.';
export const BRIDGE_COMPETITION = 'Competition mode is on, so the Pedro AutoTune bridge sends nothing to the robot.';
export const BRIDGE_ALREADY_TITLE = 'Pedro’s tuning page is open somewhere else';
export const BRIDGE_ALREADY_FIX = 'Pedro’s tuning server takes one client at a time. Close the other tab that has Pedro’s tuning page open, then start again.';
/** Kinetic's own tests offered instead of a Pedro step it cannot stop. */
export const BRIDGE_KINETIC_INSTEAD: readonly DriveTestKind[] = ['VMAX', 'DECEL'];

// ------------------------------------------------------------------------------------------------ model (pure)

/** Why the bridge cannot send anything now, or null.  Competition mode comes first (R704, R904). */
export function bridgeSendBlocked(f: { desktop: boolean; competition: boolean }): string | null {
  if (f.competition) return BRIDGE_COMPETITION;
  if (!f.desktop) return BRIDGE_DESKTOP_ONLY;
  return null;
}

/** The card needs the red acknowledgment before Continue (a confirm whose step cannot be stopped from here). */
export function bridgeNeedsAck(card: PedroCard | null): boolean {
  return card?.kind === 'confirm' && card.cannotStop;
}

/** Why Continue cannot send the confirm yet, or null.  ackedFor: the requestId of the confirm card acknowledged. */
export function bridgeContinueBlocked(card: PedroCard | null, ackedFor: PedroRequestId | null): string | null {
  if (card?.kind !== 'confirm') return 'No step is waiting.';
  if (card.cannotStop && ackedFor !== card.requestId) return BRIDGE_ACK_FIRST;
  return null;
}

/** What the bridge sends through (native.pedroAutoTune, or the S40 client in tests). */
export interface BridgeApi {
  stopOpMode(requestId: PedroRequestId): Promise<void>;
  abort(): Promise<void>;
}

/**
 * STOP: pedroStopPlan through the api, stopOpMode first when the running step can stop, then abort always (abort is
 * sent even when stopOpMode fails).  Returns the messages sent, in order.
 */
export async function bridgeStop(session: PedroSession, api: BridgeApi): Promise<string[]> {
  const plan = pedroStopPlan(session);
  const sent: string[] = [];
  let failure: unknown = null;
  if (plan.stopOpMode !== undefined) {
    try {
      await api.stopOpMode(plan.stopOpMode);
      sent.push('stopOpMode');
    } catch (e) {
      failure = e;
    }
  }
  await api.abort();
  sent.push('abort');
  if (failure) throw failure;
  return sent;
}

/**
 * One step of "Steps so far": the last step is current while a card waits or runs, stopped when the session ended
 * without results (STOP, an error, or a lost connection), and done otherwise.
 */
export function bridgeStepStatus(session: PedroSession, index: number): 'current' | 'done' | 'stopped' {
  if (index < session.steps.length - 1) return 'done';
  if (session.card) return 'current';
  const ended = session.state.phase === 'closed' || session.state.phase === 'error' || session.state.phase === 'alreadyConnected';
  return ended && !session.results ? 'stopped' : 'done';
}

/** The form's text for each input (numbers as text, so a student can clear a field and type). */
export function bridgeInputText(fields: PedroInputField[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(pedroInputDefaults(fields))) out[k] = typeof v === 'boolean' ? v : String(v);
  return out;
}

/** The values the form sends: numbers parsed (an empty or unreadable number is NaN, so pedroInputErrors names it). */
export function bridgeInputValues(fields: PedroInputField[], text: Record<string, string | boolean>): Record<string, PedroInputValue> {
  const out: Record<string, PedroInputValue> = {};
  for (const f of fields) {
    const t = text[f.key];
    if (f.type === 'DOUBLE' || f.type === 'INT') {
      const s = typeof t === 'string' ? t.trim() : '';
      out[f.key] = parseDecimal(s);
    } else if (f.type === 'BOOLEAN') out[f.key] = t === true;
    else out[f.key] = typeof t === 'string' ? t : '';
  }
  return out;
}

/** The type and bounds of one input, in words. */
export function bridgeFieldHint(f: PedroInputField): string {
  if (f.type === 'STRING') return 'Text';
  if (f.type === 'BOOLEAN') return 'Yes or no';
  if (f.type === 'ENUM') return f.options?.length ? `One of ${f.options.length} options` : 'One of the options';
  const kind = f.type === 'INT' ? 'Whole number' : 'Number';
  if (f.min !== undefined && f.max !== undefined) return `${kind} from ${f.min} to ${f.max}`;
  if (f.min !== undefined) return `${kind}, at least ${f.min}`;
  if (f.max !== undefined) return `${kind}, at most ${f.max}`;
  return kind;
}

/**
 * One row of the results table.  apply: goes to Apply (applyTargets are the Apply step's rows for it); noTarget: mapped,
 * but this drive and localizer have no such value; invalid: the value fails the target's checks; info: shown, never
 * written; unknown: no map knows the key (bind it to a field); bound: an unknown key the student bound to a field.
 */
export interface BridgeResultRow {
  key: string;
  raw: string;
  kind: 'apply' | 'noTarget' | 'invalid' | 'info' | 'unknown' | 'bound';
  target?: DriveTarget;
  value?: number | string | boolean;
  reason?: string;
  applyTargets: DriveTarget[];
}

/** The fields an unknown key may be bound to: the profile's measured targets that Apply writes. */
export function bridgeBindable(targets: readonly DriveTarget[]): DriveTarget[] {
  return targets.filter((t) => !t.readOnly && (t.phase ?? 1) === 1 && (t.measuredBy?.length ?? 0) > 0);
}

/** The results table: complete.results through mapPedroResults, onto the resolved targets (and the student's bindings). */
export function bridgeResultRows(map: PedroResultMap, targets: readonly DriveTarget[], bindings: Readonly<Record<string, string>> = {}): BridgeResultRow[] {
  const rows: BridgeResultRow[] = [];
  for (const m of map.mapped) {
    const applyTargets = targetsForKey(targets, targetKey(m.target));
    rows.push({ key: m.key, raw: m.raw, kind: applyTargets.length ? 'apply' : 'noTarget', target: applyTargets[0] ?? m.target, value: m.value, applyTargets });
  }
  for (const m of map.invalid) rows.push({ key: m.key, raw: m.raw, kind: 'invalid', reason: m.reason, applyTargets: [] });
  const bindable = bridgeBindable(targets);
  for (const u of map.unknown) {
    const target = bindable.find((t) => t.id === bindings[u.key]);
    if (!target) {
      rows.push({ key: u.key, raw: u.raw, kind: 'unknown', applyTargets: [] });
      continue;
    }
    const parsed = parsePedroValue(u.raw, target);
    if ('reason' in parsed) rows.push({ key: u.key, raw: u.raw, kind: 'invalid', target, reason: parsed.reason, applyTargets: [] });
    else rows.push({ key: u.key, raw: u.raw, kind: 'bound', target, value: parsed.value, applyTargets: targetsForKey(targets, targetKey(target)) });
  }
  for (const i of map.info) rows.push({ key: i.key, raw: i.raw, kind: 'info', applyTargets: [] });
  return rows;
}

/**
 * The analyses that carry the accepted rows into Apply: one per Kinetic test the targets belong to (their measuredBy),
 * with that test's results from the profile's order (so later steps unlock as if Kinetic had measured them).
 */
export function bridgeAnalyses(
  rows: readonly BridgeResultRow[],
  procedure: string,
  ctx: { drive: DriveKind; localizer: DriveLocalizerKind | null; usesImu?: boolean },
): TestAnalysis[] {
  const order = testOrder({ profile: 'pedro3', drive: ctx.drive, localizer: ctx.localizer, usesImu: ctx.usesImu });
  const groups = new Map<DriveTestKind, MeasuredValue[]>();
  const seen = new Set<string>();
  for (const r of rows) {
    if ((r.kind !== 'apply' && r.kind !== 'bound') || !r.target || r.value === undefined) continue;
    const test = r.target.measuredBy?.[0];
    const key = targetKey(r.target);
    if (!test || seen.has(key)) continue;
    seen.add(key);
    const list = groups.get(test) ?? [];
    list.push({ key, label: r.target.label ?? r.target.member, value: r.value, units: r.target.units, estimator: `Pedro AutoTune, ${procedure}` });
    groups.set(test, list);
  }
  return [...groups].map(([test, values]) => ({
    test,
    ok: true,
    reason: null,
    values,
    produces: order.find((s) => s.test === test)?.produces ?? [],
    notes: [],
    warnings: [],
    canon: {},
  }));
}

/** Warnings for the team's procedure files that match an older upstream version (the drift check). */
export async function bridgeDriftWarnings(files: readonly { path: string; text: string }[]): Promise<string[]> {
  const out: string[] = [];
  for (const f of files) {
    const base = f.path.split(/[\\/]/).pop() ?? f.path;
    const w = pedroDriftWarning(base, await checkPedroProcedure(base, f.text));
    if (w) out.push(w);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ store

export interface BridgeState {
  /** The panel replaces Run tests (pedro3 only). */
  open: boolean;
  /** A dev-only audit layout: shown in a plain browser, and nothing is sent. */
  preview: boolean;
  session: PedroSession;
  host: string | null;
  tuners: PedroTuner[] | null;
  tunersError: string | null;
  picked: string | null;
  /** The requestId of the confirm card whose red card the student acknowledged. */
  ackedFor: PedroRequestId | null;
  /** Unknown result key → target id. */
  bindings: Record<string, string>;
  accepted: boolean;
  drift: string[];
  driftDir: string | null;
  sendError: string | null;
  busy: 'tuners' | 'start' | 'send' | null;
}

const BRIDGE_INITIAL: BridgeState = {
  open: false,
  preview: false,
  session: PEDRO_IDLE_SESSION,
  host: null,
  tuners: null,
  tunersError: null,
  picked: null,
  ackedFor: null,
  bindings: {},
  accepted: false,
  drift: [],
  driftDir: null,
  sendError: null,
  busy: null,
};

export const useBridge = create<BridgeState>(() => BRIDGE_INITIAL);

export const bridge = {
  setOpen(open: boolean): void {
    useBridge.setState({ open });
  },
  /** One pedroAutoTune event (message or state). */
  event(ev: PedroSessionEvent): void {
    useBridge.setState((s) => {
      if (s.preview) return {};
      const session = pedroSessionReduce(s.session, ev);
      const fresh = ev.kind === 'state' && ev.state.phase === 'connecting';
      const done = ev.kind === 'message' && ev.message.type === 'complete';
      return {
        session,
        ...(fresh ? { ackedFor: null, sendError: null, bindings: {}, accepted: false } : {}),
        ...(done ? { bindings: {}, accepted: false } : {}),
      };
    });
  },
  /** The audit seed's layout (bridgeAuditSeed.dev.ts); null clears it. */
  preview(patch: Partial<BridgeState> | null): void {
    useBridge.setState(patch ? { ...BRIDGE_INITIAL, preview: true, open: true, ...patch } : BRIDGE_INITIAL);
  },
};

let listening = false;
/** Subscribes to the pedroAutoTune events once (desktop app only); the session outlives the panel. */
function listen(): void {
  if (listening || !isElectron) return;
  listening = true;
  onNative('pedroAutoTune.message', (message) => bridge.event({ kind: 'message', message }));
  onNative('pedroAutoTune.state', (state) => bridge.event({ kind: 'state', state }));
  void native.pedroAutoTune
    .state()
    .then((state) => {
      if (useBridge.getState().session.state.phase === 'idle' && state.phase !== 'idle') bridge.event({ kind: 'state', state });
    })
    .catch(() => {});
}

/** Reads the team's copies of the upstream procedures (by file name) for the drift check. */
async function scanDrift(dir: string): Promise<string[]> {
  const names = new Set(Object.keys(PEDRO_FINGERPRINTS.procedures));
  const teamCode = joinPath(dir, 'TeamCode');
  const files = (await native.fs.exists(teamCode)) ? await native.fs.findFiles(teamCode, '*.java').catch(() => [] as string[]) : [];
  const read: { path: string; text: string }[] = [];
  for (const f of files) {
    const base = (f.split(/[\\/]/).pop() ?? '').replace(/\.java$/i, '');
    if (!names.has(base)) continue;
    try {
      read.push({ path: f, text: await native.fs.readText(f) });
    } catch {
      // unreadable: no warning for that file
    }
  }
  return bridgeDriftWarnings(read);
}

// ------------------------------------------------------------------------------------------------ offer (Run tests)

/** The offer at the top of Run tests (pedro3 only): Kinetic's own tests stay the default path. */
export function BridgeOffer({ testActive }: { testActive: boolean }) {
  const phase = useBridge((s) => s.session.state.phase);
  const titleId = useId();
  const live = phase === 'connecting' || phase === 'running';
  return (
    <aside className="dt-bridge-offer" aria-labelledby={titleId} data-bridge-offer>
      <LineIcon className="dt-ic" d={LINE_ICONS.plug} size={18} />
      <div className="dt-bridge-offer-text">
        <h3 id={titleId} className="dt-sub-title">
          Pedro’s own AutoTune
        </h3>
        <p className="dt-small-note">
          Kinetic can also run Pedro Pathing’s AutoTune procedures through Pedro’s tuning server and bring their results to Apply. Kinetic’s tests below stay the default: STOP ends them from here, and they draw graphs.
        </p>
        {live && (
          <p className="dt-inline-note">
            <LineIcon className="dt-ic" d={LINE_ICONS.play} size={14} />
            A Pedro procedure is running.
          </p>
        )}
        {testActive && (
          <p id={`${titleId}-busy`} className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            Stop the running test first.
          </p>
        )}
      </div>
      <button type="button" className="btn small" disabled={testActive} onClick={() => bridge.setOpen(true)} data-bridge-open aria-describedby={testActive ? `${titleId}-busy` : undefined}>
        <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
        Open the AutoTune bridge
      </button>
    </aside>
  );
}

// ------------------------------------------------------------------------------------------------ the panel

const PHASE_LINE: Record<PedroSession['state']['phase'], { icon: string; tone: 'ok' | 'warn' | 'block' | 'unknown' }> = {
  idle: { icon: LINE_ICONS.info, tone: 'unknown' },
  connecting: { icon: LINE_ICONS.clock, tone: 'unknown' },
  running: { icon: LINE_ICONS.play, tone: 'ok' },
  complete: { icon: LINE_ICONS.check, tone: 'ok' },
  error: { icon: LINE_ICONS.warn, tone: 'block' },
  alreadyConnected: { icon: LINE_ICONS.warn, tone: 'warn' },
  closed: { icon: LINE_ICONS.stop, tone: 'unknown' },
};

const STEP_ICON: Record<ReturnType<typeof bridgeStepStatus>, string> = {
  current: LINE_ICONS.play,
  done: LINE_ICONS.check,
  stopped: LINE_ICONS.stop,
};

function phaseText(s: PedroSession): string {
  const name = s.procedure ?? s.state.procedure ?? 'The procedure';
  const host = s.state.host ? ` at ${s.state.host}` : '';
  switch (s.state.phase) {
    case 'idle':
      return 'No Pedro procedure is running.';
    case 'connecting':
      return `Connecting to Pedro’s tuning server${host}.`;
    case 'running':
      return `${name} is running.`;
    case 'complete':
      return `${name} finished.`;
    case 'closed':
      return `${name} ended.`;
    case 'alreadyConnected':
      return `Pedro’s tuning server${host} refused the connection.`;
    case 'error':
      return `${name} stopped with an error.`;
  }
}

/**
 * Where Pedro's tuning server is reached for the typed address: the robot address goes through the route (over USB, the
 * forwards of 10158 and 12649 on 127.0.0.1); any other address uses Pedro's own ports.
 */
export function pedroEndpoint(host: string): { host: string; ports: { tuners: number; socket: number } } {
  const pages = robotEndpointAt(host, PEDRO_DEFAULT_PORTS.tuners);
  const socket = robotEndpointAt(host, PEDRO_DEFAULT_PORTS.socket);
  // Both ports must be on the same host (the USB forward of one is not ready yet: use the robot address for both).
  if (pages.host !== socket.host) return { host: host.trim(), ports: { ...PEDRO_DEFAULT_PORTS } };
  return { host: pages.host, ports: { tuners: pages.port, socket: socket.port } };
}

export function BridgePanel({ gate, testActive }: { gate: DriveGate; testActive: boolean }) {
  const s = useBridge();
  const robotHost = useRobot((r) => r.host);
  const competitionSetting = useRobot((r) => robotRequestsBlocked(r));
  const competition = gate.kind === 'competition' || competitionSetting;
  const desktop = isElectron || s.preview;
  const blocked = bridgeSendBlocked({ desktop, competition });
  const dir = useDrivePage((p) => p.project?.dir ?? null);
  const session = s.session;
  const phase = session.state.phase;
  const live = phase === 'connecting' || phase === 'running';
  const host = s.host ?? robotHost;
  const confirmCard = session.card?.kind === 'confirm' ? session.card : null;

  useEffect(listen, []);
  useEffect(() => {
    if (!isElectron || s.preview || !dir || s.driftDir === dir) return;
    let gone = false;
    void scanDrift(dir)
      .then((drift) => {
        if (!gone) useBridge.setState({ drift, driftDir: dir });
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [dir, s.preview, s.driftDir]);

  /** Sends through native.pedroAutoTune unless blocked; a preview sends nothing. */
  const send = async (what: (api: typeof native.pedroAutoTune) => Promise<unknown>, busy: BridgeState['busy'] = 'send'): Promise<unknown> => {
    if (blocked || useBridge.getState().preview) return undefined;
    useBridge.setState({ sendError: null, busy });
    try {
      return await what(native.pedroAutoTune);
    } catch (e) {
      useBridge.setState({ sendError: ipcErrorText(e) });
      return undefined;
    } finally {
      useBridge.setState({ busy: null });
    }
  };

  const listTuners = async () => {
    if (blocked || s.preview) return;
    useBridge.setState({ tunersError: null, busy: 'tuners' });
    try {
      const at = pedroEndpoint(host);
      const tuners = await native.pedroAutoTune.tuners(at.host, at.ports);
      const known = tuners.find((t) => pedroProcedureFor(t.name));
      useBridge.setState((st) => ({ tuners, picked: st.picked && tuners.some((t) => t.name === st.picked) ? st.picked : (known ?? tuners[0])?.name ?? null }));
    } catch (e) {
      useBridge.setState({ tuners: null, tunersError: ipcErrorText(e) });
    } finally {
      useBridge.setState({ busy: null });
    }
  };

  const start = () => {
    if (!s.picked) return;
    const at = pedroEndpoint(host);
    void send((api) => api.start(at.host, s.picked as string, at.ports), 'start');
  };
  const stop = () => void send((api) => bridgeStop(useBridge.getState().session, api));
  const pickKineticTest = (test: DriveTestKind) => {
    if (live) void send((api) => api.abort());
    bridge.setOpen(false);
    useDrivePage.setState({ selectedTest: test });
  };

  return (
    <div className="dt-step-body dt-bridge fade-in" data-step-body="bridge" data-bridge-phase={phase}>
      <div className="dt-bridge-head">
        <h2 className="dt-body-title">{BRIDGE_TITLE}</h2>
        <button type="button" className="btn small ghost" onClick={() => bridge.setOpen(false)} data-bridge-close>
          <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
          Back to Kinetic’s tests
        </button>
      </div>
      <p className="dt-body-hint">
        Runs Pedro Pathing’s own tuning procedures on the robot and shows each step here. Pedro sends no samples, so there are no graphs; Kinetic’s own tests have them.
      </p>

      {blocked && (
        <p className={`dt-inline-note ${competition ? 'dt-note-block' : ''}`} role="status" data-bridge-blocked={competition ? 'competition' : 'desktop'}>
          <LineIcon className="dt-ic" d={competition ? LINE_ICONS.stop : LINE_ICONS.info} size={14} />
          {blocked}
        </p>
      )}

      {s.drift.length > 0 && (
        <ul className="dt-checks" aria-label="Procedure versions" data-bridge-drift>
          {s.drift.map((w) => (
            <li key={w} className="dt-check dt-check-warn">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={16} />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}

      {desktop && (
        <>
          {phase !== 'idle' && (
            <p className={`dt-check dt-check-${PHASE_LINE[phase].tone} dt-bridge-phase`} role="status">
              <LineIcon className="dt-ic" d={PHASE_LINE[phase].icon} size={16} />
              <span>{phaseText(session)}</span>
            </p>
          )}

          {phase === 'alreadyConnected' && (
            <section className="dt-bridge-alert" aria-labelledby="dt-bridge-already" data-bridge-card="alreadyConnected">
              <LineIcon className="dt-ic" d={LINE_ICONS.tabs} size={18} />
              <div>
                <h3 id="dt-bridge-already" className="dt-card-title">
                  {BRIDGE_ALREADY_TITLE}
                </h3>
                <p className="dt-small-note">{BRIDGE_ALREADY_FIX}</p>
              </div>
            </section>
          )}

          {session.error && (phase === 'error' || phase === 'closed') && (
            <p className="dt-bridge-error" role="alert" data-bridge-card="error">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
              <span>{session.error}</span>
            </p>
          )}

          {s.sendError && (
            <p className="dt-bridge-error" role="alert">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
              <span>Kinetic could not reach Pedro’s tuning server: {s.sendError}</span>
            </p>
          )}

          {live && (
            <div className="dt-bridge-stop" data-bridge-stop-bar>
              <button type="button" className="btn stop" onClick={stop} disabled={!!blocked} data-bridge-stop>
                <LineIcon className="dt-ic" d={LINE_ICONS.stop} size={16} />
                STOP
              </button>
              <span className="dt-small-note">
                {session.card?.kind === 'running' && session.card.canStop
                  ? 'STOP ends this step, then the procedure.'
                  : 'STOP ends the procedure. A running step that Kinetic cannot stop keeps going until the Driver Station STOP.'}
              </span>
            </div>
          )}

          {confirmCard && (
            <ConfirmCard
              key={String(confirmCard.requestId)}
              card={confirmCard}
              acked={s.ackedFor === confirmCard.requestId}
              disabled={!!blocked || s.busy === 'send'}
              blockedReason={blocked}
              onAck={(on) => useBridge.setState({ ackedFor: on ? confirmCard.requestId : null })}
              onContinue={(id) => void send((api) => api.confirm(id))}
              onKinetic={pickKineticTest}
            />
          )}
          {session.card?.kind === 'inputs' && (
            <InputsCard key={String(session.card.requestId)} card={session.card} disabled={!!blocked || s.busy === 'send'} onSend={(id, values) => void send((api) => api.inputs(id, values))} />
          )}
          {session.card?.kind === 'running' && <RunningCard card={session.card} />}

          {session.steps.length > 0 && (
            <section className="dt-bridge-steps" aria-label="Steps so far" data-bridge-steps>
              <h3 className="dt-sub-title">Steps so far</h3>
              <ol>
                {session.steps.map((name, i) => {
                  const status = bridgeStepStatus(session, i);
                  return (
                    <li key={`${i}-${name}`} className={`dt-check ${status === 'stopped' ? 'dt-check-unknown' : 'dt-check-ok'}`} data-bridge-step={status}>
                      <LineIcon className="dt-ic" d={STEP_ICON[status]} size={14} />
                      <span>
                        {name}
                        {status === 'stopped' ? <span className="dt-estimator">Stopped before it finished</span> : <span className="sr-only">{status === 'current' ? ', current step' : ', done'}</span>}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {session.results && <ResultsCard session={session} testActive={testActive} />}

          {!live && <ProcedurePicker host={host} disabled={!!blocked} onList={() => void listTuners()} onStart={start} />}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ picker

function ProcedurePicker({ host, disabled, onList, onStart }: { host: string; disabled: boolean; onList(): void; onStart(): void }) {
  const tuners = useBridge((s) => s.tuners);
  const tunersError = useBridge((s) => s.tunersError);
  const picked = useBridge((s) => s.picked);
  const busy = useBridge((s) => s.busy);
  const id = useId();
  return (
    <section className="dt-card dt-bridge-picker" aria-labelledby={`${id}-t`} data-bridge-picker>
      <h3 id={`${id}-t`} className="dt-card-title">
        Choose a Pedro procedure
      </h3>
      <div className="dt-bridge-host">
        <label className="dt-field">
          <span>Robot address</span>
          <input className="input small" value={host} onChange={(e) => useBridge.setState({ host: e.target.value })} spellCheck={false} disabled={disabled} />
        </label>
        <button type="button" className="btn small" onClick={onList} disabled={disabled || busy === 'tuners' || !host.trim()} data-bridge-list>
          <LineIcon className="dt-ic" d={LINE_ICONS.list} size={14} />
          {busy === 'tuners' ? 'Listing…' : 'List procedures'}
        </button>
      </div>
      <p className="dt-small-note">Robot code with Pedro’s tuning library must be running. Kinetic finds each procedure by its name, because Pedro gives them new ids on every scan.</p>
      {tunersError && (
        <p className="dt-bridge-error" role="alert">
          <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
          <span>{tunersError}</span>
        </p>
      )}
      {tuners && tuners.length === 0 && <p className="dt-small-note">The robot lists no Pedro procedures.</p>}
      {tuners && tuners.length > 0 && (
        <fieldset className="dt-bridge-tuners" disabled={disabled}>
          <legend className="dt-legend">Procedures on the robot</legend>
          {tuners.map((t) => {
            const known = !!pedroProcedureFor(t.name);
            return (
              <label key={t.id} className="dt-checkline">
                <input type="radio" name={`${id}-p`} value={t.name} checked={picked === t.name} onChange={() => useBridge.setState({ picked: t.name })} />
                <span>
                  <span className="dt-value-label">{t.name}</span>
                  {t.description && <span className="dt-estimator">{t.description}</span>}
                  <span className="dt-estimator">{known ? 'Kinetic knows its results.' : 'Kinetic does not know its results; you can bind each one to a field.'}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      <div className="dt-actions">
        <button type="button" className="btn small primary" onClick={onStart} disabled={disabled || !picked || busy === 'start'} data-bridge-start>
          <LineIcon className="dt-ic" d={LINE_ICONS.play} size={14} />
          {picked ? `Start ${picked}` : 'Start'}
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ cards

function ConfirmCard({
  card,
  acked,
  disabled,
  blockedReason,
  onAck,
  onContinue,
  onKinetic,
}: {
  card: Extract<PedroCard, { kind: 'confirm' }>;
  acked: boolean;
  disabled: boolean;
  /** Why sending is blocked now (competition mode, not the desktop app); null while only a send is in flight. */
  blockedReason: string | null;
  onAck(on: boolean): void;
  onContinue(id: PedroRequestId): void;
  onKinetic(test: DriveTestKind): void;
}) {
  const id = useId();
  const reason = bridgeContinueBlocked(card, acked ? card.requestId : null);
  const cd = useContinueCountdown();
  const counting = cd.snap.state === 'counting';
  // The latest props for the countdown, which outlives the render that started it: the gate (every second and at 0)
  // and the send read these, never the values captured at the click.
  const latest = useRef({ acked, disabled, blockedReason, onContinue });
  latest.current = { acked, disabled, blockedReason, onContinue };
  // Continue starts the step's OpMode 3 s later (SOLO-TESTING-SPEC §4.1.9): nothing is sent until 0, and any key, a
  // click, or leaving the window cancels it first.  Every second and at 0 the robot gate (competition mode, the desktop
  // block, a send in flight), the card's reason, and the focus are asked again.
  const startContinue = (startKey: string | null) => {
    const gate = () => {
      const now = latest.current;
      if (now.disabled) return now.blockedReason ?? CANCELLED_TEXT;
      const why = bridgeContinueBlocked(card, now.acked ? card.requestId : null);
      if (why) return why;
      return startFocusOk(document) ? null : REFUSE_FOCUS;
    };
    cd.start(gate, () => latest.current.onContinue(card.requestId), startKey);
    // The countdown sits beside Continue, which can be at the bottom edge of the window: bring it into view.
    requestAnimationFrame(() => document.querySelector('[data-bridge-countdown]')?.scrollIntoView({ block: 'nearest' }));
  };
  return (
    <article className="dt-card dt-bridge-card" aria-labelledby={`${id}-t`} data-bridge-card={card.cannotStop ? 'noStop' : 'confirm'}>
      <h3 id={`${id}-t`} className="dt-card-title">
        {card.title || 'Next step'}
      </h3>
      {card.message && <p className="dt-bridge-message">{card.message}</p>}
      {card.cannotStop && (
        <section className={`dt-bridge-danger ${acked ? 'dt-bridge-danger-ok' : ''}`} aria-labelledby={`${id}-d`} data-bridge-nostop>
          <div className="dt-bridge-danger-head">
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={18} />
            <h4 id={`${id}-d`} className="dt-space-title">
              {BRIDGE_NO_STOP_TITLE}
            </h4>
            <span className={`badge ${acked ? 'ok' : 'err'}`}>{acked ? 'Acknowledged' : 'Not acknowledged'}</span>
          </div>
          <p className="dt-bridge-danger-text">{BRIDGE_NO_STOP_TEXT}</p>
          <label className="dt-checkline">
            <input type="checkbox" checked={acked} onChange={(e) => onAck(e.target.checked)} data-bridge-ack />
            <span>{BRIDGE_NO_STOP_ACK}</span>
          </label>
          <p className="dt-small-note">Kinetic’s own tests measure the same values, and STOP ends them from here:</p>
          <div className="dt-actions">
            {BRIDGE_KINETIC_INSTEAD.map((t) => (
              <button key={t} type="button" className="btn small" onClick={() => onKinetic(t)} data-bridge-kinetic={t}>
                <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
                Use Kinetic’s {TEST_LABELS[t]} test
              </button>
            ))}
          </div>
        </section>
      )}
      <p className="dt-small-note">The step’s OpMode starts 3 seconds after Continue. Any key or a click cancels it before then.</p>
      <div className="dt-actions">
        <button
          type="button"
          className="btn small primary"
          onClick={(e) => startContinue(e.detail === 0 ? 'Enter' : null)}
          disabled={disabled || !!reason || counting}
          data-bridge-continue
        >
          <LineIcon className="dt-ic" d={LINE_ICONS.play} size={14} />
          Continue
        </button>
        {counting && (
          <span className="dt-inline-note dt-bridge-countdown" role="status" aria-live="polite" data-bridge-countdown>
            <LineIcon className="dt-ic" d={LINE_ICONS.clock} size={14} />
            {`Starting in ${cd.snap.secondsLeft}`}
          </span>
        )}
        {cd.snap.state === 'cancelled' && cd.snap.reason && (
          <span className="dt-inline-note dt-note-warn" role="status">
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
            {cd.snap.reason}
          </span>
        )}
        {reason && (
          <span className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            {reason}
          </span>
        )}
      </div>
    </article>
  );
}

/**
 * The test sounds with the person's Run options (sounds, volume, voice).  The settings module is loaded on first use, so
 * this panel's model stays loadable on its own (tests/drive/bridgePanel.test.mjs bundles it without the app settings).
 */
function bridgeCue(name: CueName | 'prepare', secondsLeft?: number): void {
  void import('../../tuning/runSettings')
    .then((m) => {
      const s: CueSettings = m.getRunSettings();
      if (name === 'prepare') prepareCues(s);
      else playCue(name, s, secondsLeft);
    })
    .catch(() => undefined);
}

/**
 * The Continue countdown: the pure countdown machine (tuning/countdown.ts) with the window's cancel inputs (any key but a
 * modifier, any click, blur, a hidden page) and the shared cues (a tick each second, the go pair, the stopped note).
 * Unmounting the card cancels it.  (useCountdown is not used here: it brings the robot stores and the gamepad remote,
 * which this panel's model must load without.)
 */
function useContinueCountdown(): { snap: CountdownSnapshot; start(gate: () => string | null, onFire: () => void, startKey: string | null): void } {
  const ref = useRef<ReturnType<typeof createCountdown> | null>(null);
  if (!ref.current) {
    ref.current = createCountdown({
      now: () => performance.now(),
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
    });
  }
  const cd = ref.current;
  const [snap, setSnap] = useState<CountdownSnapshot>(() => cd.get());
  const startKey = useRef<string | null>(null);
  useEffect(() => cd.subscribe(setSnap), [cd]);
  useEffect(
    () => () => {
      cd.cancel(CANCELLED_TEXT);
      cd.dispose();
    },
    [cd],
  );
  const counting = snap.state === 'counting';
  useEffect(() => {
    if (!counting) return;
    const cancel = () => cd.cancel(CANCELLED_TEXT);
    const onKey = (e: KeyboardEvent) => {
      if (isCountdownCancelKey(e, startKey.current)) cancel();
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') cancel();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [counting, cd]);
  return {
    snap,
    start(gate, onFire, key) {
      startKey.current = key;
      bridgeCue('prepare');
      cd.start({
        seconds: 3,
        gate,
        onTick: (left, last) => bridgeCue(last ? 'tickLast' : 'tick', left),
        onFire: () => {
          bridgeCue('go');
          onFire();
        },
        onCancel: (reason) => bridgeCue(reason === CANCELLED_TEXT ? 'stopped' : 'fault'),
      });
    },
  };
}

function InputsCard({
  card,
  disabled,
  onSend,
}: {
  card: Extract<PedroCard, { kind: 'inputs' }>;
  disabled: boolean;
  onSend(id: PedroRequestId, values: Record<string, PedroInputValue>): void;
}) {
  const [text, setText] = useState(() => bridgeInputText(card.fields));
  const id = useId();
  const values = bridgeInputValues(card.fields, text);
  const errors = pedroInputErrors(card.fields, values);
  const bad = Object.keys(errors).length;
  return (
    <article className="dt-card dt-bridge-card" aria-labelledby={`${id}-t`} data-bridge-card="inputs">
      <h3 id={`${id}-t`} className="dt-card-title">
        Pedro needs these values
      </h3>
      {card.fields.length === 0 && <p className="dt-small-note">This step has no values to fill in.</p>}
      <div className="dt-bridge-fields">
        {card.fields.map((f, i) => {
          const fid = `${id}-f${i}`;
          const err = errors[f.key];
          const label = f.label || f.key;
          const described = `${fid}-h${err ? ` ${fid}-e` : ''}`;
          const t = text[f.key];
          return (
            <div key={f.key} className="dt-bridge-field" data-bridge-field={f.type}>
              {f.type === 'BOOLEAN' ? (
                <label className="dt-checkline">
                  <input id={fid} type="checkbox" checked={t === true} onChange={(e) => setText({ ...text, [f.key]: e.target.checked })} aria-describedby={described} aria-invalid={!!err || undefined} />
                  <span>{label}</span>
                </label>
              ) : (
                <>
                  <label htmlFor={fid} className="dt-bridge-label">
                    {label}
                  </label>
                  {f.type === 'ENUM' ? (
                    <select id={fid} className="select small" value={typeof t === 'string' ? t : ''} onChange={(e) => setText({ ...text, [f.key]: e.target.value })} aria-describedby={described} aria-invalid={!!err || undefined}>
                      {(f.options ?? []).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={fid}
                      className="input small"
                      inputMode={f.type === 'INT' ? 'numeric' : f.type === 'DOUBLE' ? 'decimal' : undefined}
                      value={typeof t === 'string' ? t : ''}
                      onChange={(e) => setText({ ...text, [f.key]: e.target.value })}
                      aria-describedby={described}
                      aria-invalid={!!err || undefined}
                      spellCheck={false}
                    />
                  )}
                </>
              )}
              <span id={`${fid}-h`} className="dt-estimator">
                {bridgeFieldHint(f)}
              </span>
              {err && (
                <span id={`${fid}-e`} className="dt-bridge-field-err" data-bridge-field-error>
                  <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
                  {err}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="dt-actions">
        <button type="button" className="btn small primary" onClick={() => onSend(card.requestId, values)} disabled={disabled || bad > 0} data-bridge-send>
          <LineIcon className="dt-ic" d={LINE_ICONS.upload} size={14} />
          Send to Pedro
        </button>
        {bad > 0 && (
          <span className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            {bad === 1 ? 'Fix the value marked above first.' : `Fix the ${bad} values marked above first.`}
          </span>
        )}
      </div>
    </article>
  );
}

function RunningCard({ card }: { card: Extract<PedroCard, { kind: 'running' }> }) {
  const id = useId();
  return (
    <article className="dt-card dt-bridge-card" aria-labelledby={`${id}-t`} data-bridge-card="running">
      <div className="dt-bridge-running-head">
        <LineIcon className="dt-ic" d={LINE_ICONS.play} size={16} />
        <h3 id={`${id}-t`} className="dt-card-title">
          Running: {card.name || 'Pedro step'}
        </h3>
        <span className={`badge ${card.canStop ? 'ok' : 'err'}`}>{card.canStop ? 'STOP works here' : 'Driver Station STOP only'}</span>
      </div>
      {card.warnNow && (
        <div className="dt-bridge-danger" role="alert" data-bridge-warn-now>
          <div className="dt-bridge-danger-head">
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={18} />
            <span className="dt-bridge-danger-text">{BRIDGE_NO_STOP_TEXT}</span>
          </div>
        </div>
      )}
      <p className="dt-small-note">
        {card.canStop
          ? 'Watch the robot. STOP ends this step and the procedure; Pedro shows its numbers on the Driver Station.'
          : 'Watch the robot with a hand on the Driver Station STOP. Pedro shows its numbers on the Driver Station.'}
      </p>
    </article>
  );
}

// ------------------------------------------------------------------------------------------------ results

const ROW_WORDS: Record<BridgeResultRow['kind'], { icon: string; text: string }> = {
  apply: { icon: LINE_ICONS.check, text: 'Ready to apply' },
  bound: { icon: LINE_ICONS.check, text: 'Bound, ready to apply' },
  noTarget: { icon: LINE_ICONS.info, text: 'Not used by this drive and localizer' },
  invalid: { icon: LINE_ICONS.warn, text: 'Never written' },
  info: { icon: LINE_ICONS.info, text: 'Shown only' },
  unknown: { icon: LINE_ICONS.pencil, text: 'Bind to a field' },
};

function ResultsCard({ session, testActive }: { session: PedroSession; testActive: boolean }) {
  const targets = useTargets();
  const bindings = useBridge((s) => s.bindings);
  const accepted = useBridge((s) => s.accepted);
  const setup = useDrivePage((p) => p.setup);
  const [note, setNote] = useState<string | null>(null);
  const id = useId();
  const map = mapPedroResults(session.procedure, session.results ?? {});
  const rows = bridgeResultRows(map, targets, bindings);
  const procedure = map.procedure?.pedroName ?? session.procedure ?? 'Pedro AutoTune';
  const analyses = bridgeAnalyses(rows, procedure, { drive: setup?.drive ?? 'mecanum', localizer: setup?.localizer ?? null, usesImu: setup?.usesImu });
  const count = analyses.reduce((n, a) => n + a.values.length, 0);
  const bindable = bridgeBindable(targets);
  // --- d3-ff (item 11 S44): one read-only line with the heading α the team's tuner copy uses, and ζ in words ---
  const tuner = useTeamTuner();
  const alphaLine = map.procedure?.kind === 'foresight' && 'heading kP' in (session.results ?? {}) ? bridgeAlphaText(resolveFollowerConstants(tuner)) : null;
  // --- end d3-ff ---

  const acceptAll = () => {
    for (const a of analyses) drivePage.accept(a, 'default', [], testActive);
    useBridge.setState({ accepted: true });
    notify(count === 1 ? 'Accepted one value from Pedro AutoTune.' : `Accepted ${count} values from Pedro AutoTune.`, 'ok', { timeoutMs: 2500 });
  };
  const openApply = () => {
    const reason = drivePage.goTo('apply', testActive);
    setNote(reason);
    if (!reason) bridge.setOpen(false);
  };

  return (
    <section className="dt-result dt-bridge-results" aria-labelledby={`${id}-t`} data-bridge-card="complete">
      <header className="dt-result-head">
        <LineIcon className="dt-ic" d={LINE_ICONS.check} size={16} />
        <h3 id={`${id}-t`} className="dt-result-title">
          Results from {procedure}
        </h3>
      </header>
      {rows.length === 0 ? (
        <p className="dt-small-note">Pedro returned no results.</p>
      ) : (
        <div className="table-box dt-table-box">
          <table className="table dt-table dt-table-stack">
            <thead>
              <tr>
                <th scope="col">Pedro result</th>
                <th scope="col">Value</th>
                <th scope="col">Field</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const words = ROW_WORDS[r.kind];
                return (
                  <tr key={r.key} data-bridge-row={r.kind}>
                    <td>
                      <span className="dt-value-label dt-bridge-key mono">{r.key}</span>
                    </td>
                    <td className="mono" data-label="Value">
                      {r.value !== undefined ? valueText(r.value) : r.raw || '—'}
                      {r.value !== undefined && r.target?.units ? <span className="dt-units"> {r.target.units}</span> : null}
                    </td>
                    <td data-label="Field">
                      {r.kind === 'unknown' || r.kind === 'bound' || (r.kind === 'invalid' && bindings[r.key]) ? (
                        <select
                          className="select small"
                          value={bindings[r.key] ?? ''}
                          aria-label={`Bind ${r.key} to a field`}
                          disabled={accepted}
                          onChange={(e) => useBridge.setState((s) => ({ bindings: { ...s.bindings, [r.key]: e.target.value } }))}
                          data-bridge-bind
                        >
                          <option value="">Bind to a field</option>
                          {bindable.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label ?? t.member}
                              {t.units ? ` (${t.units})` : ''}
                            </option>
                          ))}
                        </select>
                      ) : r.target ? (
                        <span className="dt-value-label">{r.target.label ?? r.target.member}</span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td data-label="Status">
                      <span className="dt-inline-note">
                        <LineIcon className="dt-ic" d={words.icon} size={14} />
                        {r.reason ? (/never written/i.test(r.reason) ? r.reason : `${words.text}. ${r.reason}`) : words.text}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {alphaLine && (
        <p className="dt-small-note" data-bridge-alpha>
          {alphaLine}
        </p>
      )}
      <div className="dt-actions">
        <button type="button" className="btn small primary" onClick={acceptAll} disabled={!count || accepted || testActive} data-bridge-accept>
          <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
          {accepted ? 'Accepted' : count ? `Accept ${count === 1 ? 'one value' : `all ${count} values`}` : 'Nothing to accept'}
        </button>
        {accepted && (
          <button type="button" className="btn small" onClick={openApply} data-bridge-apply>
            <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
            Next: Apply
          </button>
        )}
        {note && (
          <span className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            {note}
          </span>
        )}
      </div>
      {session.resultCode && (
        <section className="dt-bridge-code" aria-labelledby={`${id}-c`} data-bridge-code>
          <h4 id={`${id}-c`} className="dt-sub-title">
            Pedro’s generated code, for reference
          </h4>
          <p className="dt-small-note">Kinetic never pastes this code. Apply writes each value through its own writer, with a diff and a backup.</p>
          <pre className="mono" tabIndex={0} aria-label="Pedro’s generated code, read only">
            {session.resultCode}
          </pre>
        </section>
      )}
    </section>
  );
}
