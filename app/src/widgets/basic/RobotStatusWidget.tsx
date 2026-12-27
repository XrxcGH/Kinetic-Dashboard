// Robot status ('robot-status'): the robot's connection, its OpMode, the loop time, Kinetic's own
// link to this laptop, the robot's status line, and how much of the dashboard has found its data, ending in ONE next
// step ("Join the robot's Wi-Fi, then press Connect at the top.").  The card is store-based, so it is never
// "unresolved": its three optional role binds (items.0 status, items.1 statusLevel, items.2 loopTime) only fill rows.
//
// Size tiers (the minimum is 3×3): four rows or taller shows every row and the whole next step; three rows tall and
// four or more columns wide shows Connection, OpMode, and Loop time with the next step clamped to two lines (a longer
// step opens to its full text on a click, a tap, Enter, or Space, and its name is always the full text); 3×3 shows
// Connection and OpMode, and the next step is an icon button whose name reads it.  The Dashboard data count never
// truncates: What's missing? wraps under it when the row is narrow.
//
// The "Dashboard data" row and next-step rule 4 read the layout's coverage (dashboard/slotCoverage.ts through
// useCoverageSummary), and What's missing? opens the shared help dialog in list mode (dashboard/SlotHelpDialog.tsx).
// Also here, shared with ReadoutsWidget.tsx: the status level rules (statusLevelOf, levelMark) and numberOf.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { TopicValue } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import type { RoleBind } from '../../dashboard/roleBind';
import { BIND_HELP } from '../../dashboard/slotHelp';
import type { CoverageSummary } from '../../dashboard/slotCoverage';
import { SlotHelpDialog, useCoverageSummary } from '../../dashboard/SlotHelpDialog';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { NOT_RESPONDING, PAGE_REFUSED, pageRefused, reachChecks, useNotResponding, useUnreachable } from '../../robot/reach';
import { isLocalHost } from '../../robot/competitionStatus';
import type { RobotStore } from '../../robot/storeTypes';
import { isConnecting, useRobot } from '../../robot/store';
import { activeOpModeName, addrText, opStateInfo, useCompetitionOff, useRobotLive, visibleOpModeName } from '../../robot/selectors';
import { UNKNOWN_OPMODE_TIP, useUnknownOpMode } from '../../robot/lastOpMode';
import { isElectron } from '../../lib/ipc';
import { notify } from '../../components/toast';
import { SimulatorButton, SimulatorConnect } from '../../components/SimulatorButton';
import { useFirstRunCard } from '../../lib/firstRun';
import { formatNumber } from '../../lib/format';
import { plainText } from '../../lib/num';
import { plural } from '../../lib/text';
import { StateIcon, STATUS_GLYPH, useOpModeSeen, type StateIconName } from './common';
import './robotStatus.css';

// ------------------------------------------------------------------------------------------------ config

export type StatusRow = 'status' | 'statusLevel' | 'loopTime';

export interface RobotStatusConfig {
  /** items.0 the status line, items.1 its level, items.2 the loop time (ms); '' = automatic (role bind) or none. */
  items: { row: StatusRow; topic: string }[];
  roles?: RoleBind[];
  slot?: string;
}

/** The saved form: three automatic rows, each with an optional bind. */
export function robotStatusDefaults(): RobotStatusConfig {
  return {
    items: [
      { row: 'status', topic: '' },
      { row: 'statusLevel', topic: '' },
      { row: 'loopTime', topic: '' },
    ],
    roles: [
      { key: 'items.0.topic', bind: 'status', role: 'status', optional: true },
      { key: 'items.1.topic', bind: 'status', role: 'statusLevel', optional: true },
      { key: 'items.2.topic', bind: 'loopTime', optional: true },
    ],
  };
}

/** The topic of a row ('' when none): found by row name, so an older or hand-edited order still works. */
export function rowTopic(config: Partial<RobotStatusConfig> | undefined, row: StatusRow): string {
  const items = Array.isArray(config?.items) ? config.items : [];
  const hit = items.find((i) => i && i.row === row);
  return hit && typeof hit.topic === 'string' ? hit.topic.trim() : '';
}

// ------------------------------------------------------------------------------------------------ pure rules

export type Tone = 'ok' | 'warn' | 'err' | 'off' | 'info';

export interface Line {
  text: string;
  tone: Tone;
  /** Tooltip with more detail (optional). */
  tip?: string;
}

/** The facts the Connection row and the next step read. */
export interface ConnFacts {
  status: RobotStore['status'];
  source: RobotStore['source'];
  replayName?: string | null;
  robotName?: string | null;
  sim?: boolean;
  host: string;
  port: number;
  noLibrary: boolean;
  competition: boolean;
  /** Tried for a while with no answer (robot/reach.ts). */
  unreachable?: boolean;
  /** Connected, but the robot has gone silent (robot/silence.ts). */
  notResponding?: boolean;
}

/** The Connection row's words. */
export function connectionLine(f: ConnFacts): Line {
  if (f.competition) return { text: 'Competition mode: Kinetic is off', tone: 'off', tip: 'Kinetic makes no robot connection while competition mode is on.' };
  if (f.source === 'replay') return { text: `Replaying ${f.replayName || 'a recording'}`, tone: 'info', tip: 'The data comes from a recording, not from the robot.' };
  const addr = addrText(f.host, f.port);
  if (f.status === 'connected' && f.notResponding) return { text: NOT_RESPONDING, tone: 'warn', tip: `Nothing arrives from the robot at ${addr}.` };
  if (f.status === 'connected') {
    const name = f.robotName?.trim() ? `${f.robotName.trim()}${f.sim ? ' (simulator)' : ''}` : addr;
    return { text: `Connected to ${name}`, tone: 'ok', tip: `Connected to ${addr}` };
  }
  if (f.noLibrary) return { text: "Kinetic isn't in the robot's code", tone: 'warn', tip: `The robot at ${addr} answers, but its code has no Kinetic library.` };
  if (isConnecting(f.status) && f.unreachable) return { text: `Can't reach ${f.host}`, tone: 'warn', tip: 'Kinetic keeps trying.' };
  if (isConnecting(f.status)) return { text: `Connecting to ${addr}`, tone: 'off' };
  return { text: 'Not connected', tone: 'off', tip: `Kinetic connects to ${addr}.` };
}

/** The OpMode row: the name and a state chip; no name when none runs, or when the state is unknown (lastOpMode.ts). */
export function opModeLine(st: { name?: string | null; state?: string | null } | null | undefined): { name: string | null; chip: { icon: string; word: string; tone: string } | null } {
  const name = visibleOpModeName(st ? { name: st.name ?? '' } : null);
  if (!name) return { name: null, chip: null };
  return { name, chip: opStateInfo(st?.state) };
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A number from a topic value (numbers, and numeric strings), else NaN. */
export function numberOf(v: unknown): number {
  if (finite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return NaN;
}

/**
 * The Loop time row: "18.4 ms (54 Hz)" (the rate from Robot/LoopHz when it is sent, else 1000 / ms), a dash while no
 * robot data flows, "Start an OpMode" while none runs, "Not sent by this library" once the topic list is complete
 * without one, else a dash.
 */
export function loopLine(ms: unknown, hz: unknown, facts: { live: boolean; topic: string; listed: boolean; opModeActive: boolean }): Line {
  if (!facts.live) return { text: '–', tone: 'off', tip: 'The loop time shows while the robot runs an OpMode.' };
  const m = numberOf(ms);
  if (Number.isFinite(m) && m >= 0) {
    const h = numberOf(hz);
    const rate = Number.isFinite(h) && h > 0 ? h : m > 0 ? 1000 / m : NaN;
    return { text: Number.isFinite(rate) ? `${formatNumber(m, 1)} ms (${formatNumber(rate, 0)} Hz)` : `${formatNumber(m, 1)} ms`, tone: 'info' };
  }
  if (!facts.opModeActive) return { text: 'Start an OpMode', tone: 'off', tip: 'The loop time shows while an OpMode runs.' };
  if (facts.listed && !facts.topic) return { text: 'Not sent by this library', tone: 'off', tip: 'Update the Kinetic library from Code & Deploy to see the loop time.' };
  return { text: '–', tone: 'off', tip: 'Waiting for the loop time.' };
}

export type StatusLevel = 'ok' | 'info' | 'warn' | 'error';

/** A status level from the robot's words (the library sends ok, info, warn, or error; older words are mapped too). */
export function statusLevelOf(v: unknown): StatusLevel | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith('ok') || s.startsWith('good') || s.startsWith('success')) return 'ok';
  if (s.startsWith('warn')) return 'warn';
  if (s.startsWith('err') || s.startsWith('fail')) return 'error';
  return 'info';
}

/** The glyph and tone for a status level (info has no glyph: it is neutral text, so color carries nothing). */
export function levelMark(level: StatusLevel | null): { glyph: string; tone: Tone } {
  if (level === 'ok') return { glyph: STATUS_GLYPH.ok, tone: 'ok' };
  if (level === 'warn') return { glyph: STATUS_GLYPH.warn, tone: 'warn' };
  if (level === 'error') return { glyph: STATUS_GLYPH.err, tone: 'err' };
  return { glyph: '', tone: 'info' };
}

/**
 * The "Dashboard data" row: a dash while no robot data flows, "Checking…" until the robot's topic list is complete,
 * else "9 of 13 found" (warn while some are missing), with ", 4 not sent yet" until an OpMode has run.  null hides the row (a layout with no discovery points).
 */
export function coverageLine(c: CoverageSummary, live: boolean): Line | null {
  if (c.total === 0) return null;
  if (!live) return { text: '–', tone: 'off', tip: 'Connect to the robot to check what it sends.' };
  if (c.checking) return { text: 'Checking…', tone: 'off', tip: "Kinetic is reading the robot's topic list." };
  // Before an OpMode has run, what is missing may still come: say so, without the warning color.
  if (c.notSentYet) return { text: `${c.found} of ${c.total} found, ${c.notSentYet} not sent yet`, tone: 'info', tip: 'Many robots send some of their data only while an OpMode runs.' };
  return { text: `${c.found} of ${c.total} found`, tone: c.missing.length ? 'warn' : 'ok' };
}

export type NextStepKind = 'competition' | 'connect' | 'library' | 'opMode' | 'missing' | 'ready';

export interface NextStep {
  kind: NextStepKind;
  text: string;
}

/**
 * The one next step, from the first rule that applies: competition mode; not connected (or, when the robot
 * answers without the Kinetic library, add the library; the simulator's address, start it; an attempt under way, say so);
 * no OpMode run yet; cards waiting for data; else ready.
 */
export function nextStep(f: {
  competition: boolean;
  live: boolean;
  noLibrary: boolean;
  opModeSeen: boolean;
  coverage: CoverageSummary;
  /** A connection attempt is under way. */
  connecting?: boolean;
  /** The robot address Kinetic connects to. */
  host?: string;
  /** What to check, once the attempts have gone unanswered or the robot has been silent for a while (robot/reach.ts reachChecks). */
  checks?: string;
  /** The desktop app, which can start the simulator itself. */
  desktop?: boolean;
}): NextStep {
  if (f.competition) return { kind: 'competition', text: 'Competition mode is on. Turn it off in Settings > Network to practice with Kinetic.' };
  if (!f.live && f.noLibrary) return { kind: 'library', text: 'Add Kinetic to your robot code from Code & Deploy, then deploy.' };
  if (!f.live && pageRefused()) return { kind: 'connect', text: PAGE_REFUSED };
  if (!f.live && f.host && isLocalHost(f.host)) return { kind: 'connect', text: f.desktop ? 'Start the simulator on this laptop.' : 'Start the simulator on this laptop. Kinetic can start it only in the desktop app.' };
  if (!f.live && f.connecting && f.checks) return { kind: 'connect', text: f.checks };
  if (!f.live && f.connecting && f.host) return { kind: 'connect', text: `Connecting to ${f.host}…` };
  if (f.live && f.checks) return { kind: 'connect', text: f.checks };
  if (!f.live) return { kind: 'connect', text: "Join the robot's Wi-Fi, then press Connect at the top." };
  if (!f.opModeSeen) return { kind: 'opMode', text: 'Pick an OpMode on the Driver Station or the OpMode card, then press INIT.' };
  const n = f.coverage.missingCards;
  if (n > 0) return { kind: 'missing', text: `${plural(n, 'card')} ${n === 1 ? 'is' : 'are'} waiting for data.` };
  return { kind: 'ready', text: `${STATUS_GLYPH.ok} Ready` };
}

export type StatusRowId = 'connection' | 'opMode' | 'loopTime' | 'link' | 'says' | 'coverage';

/** Content sizes (px) at which the card counts as four rows tall and four columns wide (64 px cells, 10 px gaps). */
export const TALL_PX = 170;
export const WIDE_PX = 200;
/** Content width from which the rows show their text labels (five columns). */
export const LABELS_PX = 270;

/** Which rows show and how the next step shows, for the card's content size. */
export function statusTier(width: number, height: number): { rows: StatusRowId[]; footer: 'full' | 'line' | 'icon' } {
  const tall = height >= TALL_PX;
  const wide = width >= WIDE_PX;
  if (tall) return { rows: ['connection', 'opMode', 'loopTime', 'link', 'says', 'coverage'], footer: 'full' };
  if (wide) return { rows: ['connection', 'opMode', 'loopTime'], footer: 'line' };
  return { rows: ['connection', 'opMode'], footer: 'icon' };
}

// ------------------------------------------------------------------------------------------------ widget

const ROW_ICON: Record<StatusRowId, StateIconName> = {
  connection: 'robot',
  opMode: 'play',
  loopTime: 'gauge',
  link: 'waiting',
  says: 'telemetry',
  coverage: 'list',
};

const ROW_LABEL: Record<StatusRowId, string> = {
  connection: 'Connection',
  opMode: 'OpMode',
  loopTime: 'Loop time',
  link: 'Laptop link',
  says: 'Robot says',
  coverage: 'Dashboard data',
};

function Row({ id, compact, children, tip, className }: { id: StatusRowId; compact: boolean; children: ReactNode; tip?: string; className?: string }) {
  return (
    <div className={className ? `rstat-row ${className}` : 'rstat-row'} title={tip ?? (compact ? ROW_LABEL[id] : undefined)}>
      <dt className={compact ? 'rstat-label rstat-label-icon' : 'rstat-label'}>
        <StateIcon name={ROW_ICON[id]} size={15} className="rstat-icon" />
        <span className={compact ? 'sr-only' : 'rstat-label-text'}>{ROW_LABEL[id]}</span>
      </dt>
      <dd className="rstat-value">{children}</dd>
    </div>
  );
}

/**
 * A row's value: one truncating line with a tooltip, `wrap` 'two': up to two lines (a robot's name, its status line), or
 * `wrap` 'all': words that wrap and never truncate.
 */
function Value({ line, wrap }: { line: Line; wrap?: 'two' | 'all' }) {
  return (
    <span
      className={`rstat-text${wrap === 'all' ? ' rstat-text-wrap' : wrap === 'two' ? ' rstat-text-two' : ''} tone-${line.tone}`}
      title={line.tip ? `${line.text}\n${line.tip}` : line.text}
      data-audit-allow-truncate={wrap === 'all' ? undefined : ''}
    >
      {line.text}
    </span>
  );
}

const STEP_ICON: Record<NextStepKind, StateIconName> = {
  competition: 'offline',
  connect: 'offline',
  library: 'warning',
  opMode: 'play',
  missing: 'help',
  ready: 'checkCircle',
};

/** Picks every value this card reads from the store, re-rendering only when one of them changes. */
function useConnFacts(): ConnFacts {
  const status = useRobot((s) => s.status);
  const source = useRobot((s) => s.source);
  const replayName = useRobot((s) => s.replay?.name ?? null);
  const robotName = useRobot((s) => s.hello?.robot.name ?? null);
  const sim = useRobot((s) => !!s.hello?.robot.sim);
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const noLibrary = useRobot((s) => s.noLibrary);
  const competition = useCompetitionOff();
  const unreachable = useUnreachable();
  const notResponding = useNotResponding();
  return { status, source, replayName, robotName, sim, host, port, noLibrary, competition, unreachable, notResponding };
}

function RobotStatusWidget({ config, width, height, editing }: WidgetProps<RobotStatusConfig>) {
  const facts = useConnFacts();
  const link = useRobot((s) => s.link);
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const opState = useRobot((s) => s.opModeState);
  const latencyMs = useRobot((s) => s.latencyMs);
  const opModeSeen = useOpModeSeen();
  const coverage = useCoverageSummary();
  const [missingOpen, setMissingOpen] = useState(false);

  const statusTopic = rowTopic(config, 'status');
  const levelTopic = rowTopic(config, 'statusLevel');
  const loopTopic = rowTopic(config, 'loopTime');
  const [says, level, loopMs, loopHz] = useTopicValues([statusTopic, levelTopic, loopTopic, live ? 'Robot/LoopHz' : '']) as (TopicValue | undefined)[];

  const tier = statusTier(width, height);
  // Text labels need room: below LABELS_PX wide each row shows its icon, and the label is read out and in the tooltip.
  const compact = width < LABELS_PX;
  const conn = connectionLine(facts);
  const op = opModeLine(opState);
  const unknownOp = useUnknownOpMode();
  const opActive = !!activeOpModeName(opState);
  const loop = loopLine(loopMs, loopHz, { live, topic: loopTopic, listed, opModeActive: opActive });
  const step = nextStep({ competition: facts.competition, live, noLibrary: facts.noLibrary, opModeSeen, coverage, connecting: isConnecting(facts.status), host: facts.host, checks: facts.unreachable || facts.notResponding ? reachChecks(facts.host, link) : undefined, desktop: isElectron });
  const showMissing = () => setMissingOpen(true);
  const cov = coverageLine(coverage, live);

  const rows = tier.rows.filter((r) => r !== 'coverage' || cov);

  const sayLine = (): Line => {
    if (!live) return { text: '–', tone: 'off' };
    const text = typeof says === 'string' ? says.trim() : typeof says === 'number' ? plainText(says) : says != null ? String(says) : '';
    if (text) {
      const mark = levelMark(statusLevelOf(level));
      return { text: mark.glyph ? `${mark.glyph} ${text}` : text, tone: mark.tone };
    }
    // Before any OpMode has run there is nothing to miss yet: the row says where the line comes from.
    if (listed && !statusTopic) return { text: opModeSeen ? 'No status line yet' : 'Set by your OpMode', tone: 'off', tip: BIND_HELP.status.hint };
    return { text: '–', tone: 'off' };
  };

  return (
    <div className={`rstat${compact ? ' rstat-compact' : ''}`}>
      {/* The rows scroll when the next step takes more lines than the card has left; the region takes the focus, so a
          keyboard can scroll it too. */}
      <div className="rstat-scroll" tabIndex={0} role="group" aria-label="Robot status">
        <dl className="rstat-rows">
          {rows.map((id) => {
            if (id === 'connection')
              return (
                <Row key={id} id={id} compact={compact}>
                  <Value line={conn} wrap="two" />
                </Row>
              );
            if (id === 'opMode')
              return (
                <Row key={id} id={id} compact={compact}>
                  {op.name ? (
                    <span className="rstat-op">
                      <span className="rstat-text" title={op.name} data-audit-allow-truncate>
                        {op.name}
                      </span>
                      {op.chip && (
                        <span className={`rstat-chip tone-${op.chip.tone}`}>
                          <span aria-hidden>{op.chip.icon}</span> {op.chip.word}
                        </span>
                      )}
                    </span>
                  ) : (
                    <Value line={unknownOp ? { text: unknownOp, tone: 'off', tip: UNKNOWN_OPMODE_TIP } : { text: 'No OpMode running', tone: 'off' }} wrap="two" />
                  )}
                </Row>
              );
            if (id === 'loopTime')
              return (
                <Row key={id} id={id} compact={compact}>
                  <Value line={loop} />
                </Row>
              );
            if (id === 'link')
              return (
                <Row key={id} id={id} compact={compact} tip="Kinetic's own connection to this laptop (round trip), not the Driver Station link">
                  <Value line={facts.status === 'connected' && facts.source !== 'replay' && !facts.notResponding && latencyMs != null ? { text: `${Math.round(latencyMs)} ms`, tone: 'info' } : { text: '–', tone: 'off' }} />
                </Row>
              );
            if (id === 'says')
              return (
                <Row key={id} id={id} compact={compact}>
                  <Value line={sayLine()} wrap="two" />
                </Row>
              );
            // One What's missing? per card: when it is the next step, the footer has the button.  It is a setup helper:
            // none while the layout is locked (run mode); the count stays.
            const missingBtn = editing && live && coverage.missing.length > 0 && step.kind !== 'missing';
            return (
              // The count never truncates: What's missing? wraps under it when the row is too narrow for both, and the
              // label stays level with the count.
              <Row key={id} id={id} compact={compact} className={missingBtn ? 'rstat-row-cov' : undefined}>
                <span className="rstat-op rstat-cov">
                  {cov && <Value line={cov} wrap="all" />}
                  {missingBtn && (
                    <button type="button" className="btn small ghost rstat-link" onClick={showMissing}>
                      What's missing?
                    </button>
                  )}
                </span>
              </Row>
            );
          })}
        </dl>
      </div>
      <NextStepView step={step} mode={tier.footer} live={live} onMissing={editing ? showMissing : undefined} />
      {missingOpen && <SlotHelpDialog list onClose={() => setMissingOpen(false)} />}
    </div>
  );
}

/** `onMissing` opens What's missing?; without it (the layout is locked) the step shows no button for it. */
function NextStepView({ step, mode, live, onMissing }: { step: NextStep; mode: 'full' | 'line' | 'icon'; live: boolean; onMissing?: () => void }) {
  const ready = step.kind === 'ready';
  const settingUp = useFirstRunCard();
  const tone = ready ? 'ok' : step.kind === 'library' ? 'warn' : 'info';
  if (mode === 'icon')
    return (
      <div className="rstat-step rstat-step-icon">
        <button
          type="button"
          className={`btn small icon rstat-step-btn tone-${tone}`}
          aria-label={`Next step: ${step.text}`}
          title={step.text}
          onClick={() => (step.kind === 'missing' && onMissing ? onMissing() : notify(step.text, ready ? 'ok' : 'info'))}
        >
          <StateIcon name={STEP_ICON[step.kind]} size={15} />
        </button>
      </div>
    );
  return (
    <div className={`rstat-step rstat-step-${mode} tone-${tone}`} role="status" aria-live="polite">
      {!ready && <StateIcon name={STEP_ICON[step.kind]} size={15} className="rstat-step-icon-mark" />}
      <StepText text={step.text} clamp={mode === 'line'} />
      {step.kind === 'missing' && onMissing && (
        <button type="button" className="btn small rstat-link" onClick={onMissing}>
          What's missing?
        </button>
      )}
      {/* The first-run card has the same button. */}
      {mode === 'full' && step.kind === 'connect' && !live && !settingUp && (
        <>
          <SimulatorConnect className="small ghost rstat-link" />
          <SimulatorButton className="small ghost rstat-link" />
        </>
      )}
    </div>
  );
}

/**
 * The next step's words.  With `clamp` (the 4×3 and 5×3 tier) they show at most two lines; when they are longer, the
 * words become a toggle (a click, a tap, Enter, or Space) that opens them to their full text and closes them again.
 * The clamp is visual only, so the live region and the toggle's name always read the whole step.
 */
function StepText({ text, clamp }: { text: string; clamp: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  const [open, setOpen] = useState(false);
  // A new step starts closed, and so does the step when the card moves to or from the clamped tier.
  useEffect(() => setOpen(false), [text, clamp]);
  useEffect(() => {
    const el = ref.current;
    if (!clamp || open || !el) {
      if (!clamp) setClipped(false);
      return;
    }
    const check = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [clamp, open, text]);

  const toggle = clamp && (clipped || open);
  const clamped = clamp && !open;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setOpen((o) => !o);
    }
  };
  return (
    <span
      ref={ref}
      className={`rstat-step-text${clamped ? ' rstat-step-clamp' : ''}${toggle ? ' rstat-step-toggle' : ''}`}
      title={clamped ? text : undefined}
      data-audit-allow-truncate={clamped ? '' : undefined}
      {...(toggle ? { role: 'button', tabIndex: 0, 'aria-expanded': open, onClick: () => setOpen((o) => !o), onKeyDown: onKey } : {})}
    >
      {text}
    </span>
  );
}

// ------------------------------------------------------------------------------------------------ definition

export const robotStatus: WidgetDefinition<RobotStatusConfig> = {
  type: 'robot-status',
  name: 'Robot status',
  category: 'Robot',
  description: "The connection, the OpMode, the loop time, and the robot's status line in one card, with the one next step to take.",
  icon: 'robot',
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 3 },
  defaultConfig: () => robotStatusDefaults(),
  topicsOf: (c) => (Array.isArray(c.items) ? c.items.map((i) => i?.topic).filter((n): n is string => !!n) : []),
  component: RobotStatusWidget,
};
