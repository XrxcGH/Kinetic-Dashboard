// Robot status ('robot-status', DEFAULT-TABS-SPEC §6.8): the robot's connection, its OpMode, the loop time, Kinetic's own
// link to this laptop, the robot's status line, and how much of the dashboard has found its data, ending in ONE next
// step ("Join the robot's Wi-Fi, then press Connect at the top.").  The card is store-based, so it is never
// "unresolved": its three optional role binds (items.0 status, items.1 statusLevel, items.2 loopTime) only fill rows.
//
// Size tiers (the minimum is 3×3): four rows or taller shows every row and the whole next step; three rows tall and
// four or more columns wide shows Connection, OpMode, and Loop time with the next step on one truncating line; 3×3
// shows Connection and OpMode, and the next step is an icon button whose name reads it.
//
// Also here, shared with ReadoutsWidget.tsx: the help list dialog ("What's missing?" and "Show how") and the local
// stand-ins for stage B1's coverage API (§2.5).  See "B1 interface" below.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TopicValue } from '@shared/protocol';
import type { DashboardLayout, WidgetDefinition, WidgetProps } from '../../dashboard/types';
import type { RoleBind } from '../../dashboard/roleBind';
import { BIND_HELP, helpTitle, snippetText, type HelpId, type SlotHelpEntry, helpFor } from '../../dashboard/slotHelp';
import { useLayout, selectTab } from '../../dashboard/layoutStore';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { useRobot, type RobotStore } from '../../robot/store';
import { activeOpModeName, addrText, opStateInfo, useCompetitionOff, useRobotLive, visibleOpModeName } from '../../robot/selectors';
import { Modal } from '../../components/Modal';
import { notify } from '../../components/toast';
import { openDoc } from '../../lib/nav';
import { formatNumber } from '../../lib/format';
import { StateIcon, STATUS_GLYPH, useOpModeSeen, type StateIconName } from './common';
import './robotStatus.css';

// ------------------------------------------------------------------------------------------------ B1 interface
// Stage B1 builds dashboard/slotCoverage.ts (coverageOf, §2.5) and dashboard/SlotHelpDialog.tsx (§2.4).  Until it
// merges, these local stand-ins keep this lane compiling: the CoverageEntry shape is §2.5's, and coverageOf returns no
// entries (the "Dashboard data" row and next-step rule 4 stay hidden).  At merge, replace the stub with
//   import { coverageOf, type CoverageEntry } from '../../dashboard/slotCoverage';
// and, if B1's SlotHelpDialog covers list mode, render it in place of HelpListDialog below.

/** One discovery point of the current layout (§2.5). */
export interface CoverageEntry {
  tabName: string;
  cardTitle: string;
  slot: string;
  bind: string;
  found: boolean | 'checking';
}

/** What coverageOf reads of the robot (the whole store state is passed, so any Pick of it fits). */
export type CoverageRobotState = Pick<RobotStore, 'topics' | 'topicsListed' | 'hello' | 'tunableById'>;

/** STUB for dashboard/slotCoverage.ts coverageOf (B1): no entries until B1 merges. */
function coverageOf(_layout: DashboardLayout, _robot: CoverageRobotState): CoverageEntry[] {
  return [];
}

// ------------------------------------------------------------------------------------------------ config

export type StatusRow = 'status' | 'statusLevel' | 'loopTime';

export interface RobotStatusConfig {
  /** items.0 the status line, items.1 its level, items.2 the loop time (ms); '' = automatic (role bind) or none. */
  items: { row: StatusRow; topic: string }[];
  roles?: RoleBind[];
  slot?: string;
}

/** The saved form: three automatic rows, each with an optional bind (§6.8). */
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
}

/** The Connection row's words. */
export function connectionLine(f: ConnFacts): Line {
  if (f.competition) return { text: 'Competition mode: Kinetic is off', tone: 'off', tip: 'Kinetic makes no robot connection while competition mode is on.' };
  if (f.source === 'replay') return { text: `Replaying ${f.replayName || 'a recording'}`, tone: 'info', tip: 'The data comes from a recording, not from the robot.' };
  const addr = addrText(f.host, f.port);
  if (f.status === 'connected') {
    const name = f.robotName?.trim() ? `${f.robotName.trim()}${f.sim ? ' (simulator)' : ''}` : addr;
    return { text: `Connected to ${name}`, tone: 'ok', tip: `Connected to ${addr}` };
  }
  if (f.noLibrary) return { text: "Kinetic isn't in the robot's code", tone: 'warn', tip: `The robot at ${addr} answers, but its code has no Kinetic library.` };
  if (f.status === 'connecting') return { text: `Connecting to ${addr}`, tone: 'off' };
  return { text: 'Not connected', tone: 'off', tip: `Kinetic connects to ${addr}.` };
}

/** The OpMode row: the name and a state chip, or "No OpMode running". */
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

/** Coverage counts for the "Dashboard data" row and next-step rule 4. */
export interface CoverageSummary {
  total: number;
  found: number;
  checking: boolean;
  missing: CoverageEntry[];
  /** Distinct cards (tab and title) with a missing entry. */
  missingCards: number;
}

export function coverageSummary(entries: readonly CoverageEntry[]): CoverageSummary {
  const missing = entries.filter((e) => e.found === false);
  const cards = new Set(missing.map((e) => `${e.tabName}\n${e.cardTitle}`));
  return {
    total: entries.length,
    found: entries.filter((e) => e.found === true).length,
    checking: entries.some((e) => e.found === 'checking'),
    missing,
    missingCards: cards.size,
  };
}

export type NextStepKind = 'competition' | 'connect' | 'library' | 'opMode' | 'missing' | 'ready';

export interface NextStep {
  kind: NextStepKind;
  text: string;
}

/**
 * The one next step (§6.8), from the first rule that applies: competition mode; not connected (or, when the robot
 * answers without the Kinetic library, add the library); no OpMode run yet; cards waiting for data; else ready.
 */
export function nextStep(f: { competition: boolean; live: boolean; noLibrary: boolean; opModeSeen: boolean; coverage: CoverageSummary }): NextStep {
  if (f.competition) return { kind: 'competition', text: 'Competition mode is on. Turn it off in Settings to practice with Kinetic.' };
  if (!f.live && f.noLibrary) return { kind: 'library', text: 'Add Kinetic to your robot code from Code & Deploy, then deploy.' };
  if (!f.live) return { kind: 'connect', text: "Join the robot's Wi-Fi, then press Connect at the top." };
  if (!f.opModeSeen) return { kind: 'opMode', text: 'Pick an OpMode on the Driver Station or the OpMode card, then press INIT.' };
  const n = f.coverage.missingCards;
  if (n > 0) return { kind: 'missing', text: n === 1 ? '1 card is waiting for data.' : `${n} cards are waiting for data.` };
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

// ------------------------------------------------------------------------------------------------ help list dialog

/** One help entry to show, with where it is needed ("Readouts on Setup"). */
export interface HelpItem {
  help: SlotHelpEntry;
  where?: string;
  /** The tab and card to jump to (Go to card). */
  tabName?: string;
  cardTitle?: string;
  slot?: string;
}

export interface HelpRequest {
  title: string;
  intro?: string;
  items: HelpItem[];
  /** Offer "Choose topic" (opens the card's settings). */
  openSettings?: () => void;
}

/** Help items for coverage entries that found nothing, one per kind of data (the first card that needs it). */
export function missingHelp(entries: readonly CoverageEntry[]): HelpItem[] {
  const out: HelpItem[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (e.found !== false) continue;
    const id = e.bind as HelpId;
    let help: SlotHelpEntry | undefined;
    try {
      help = helpFor(id);
    } catch {
      help = undefined;
    }
    if (!help || seen.has(help.id)) continue;
    seen.add(help.id);
    out.push({ help, where: `${e.cardTitle} on ${e.tabName}`, tabName: e.tabName, cardTitle: e.cardTitle, slot: e.slot });
  }
  return out;
}

/** Opens the tab with this name and puts the focus on the card (by slot, else by title). */
function goToCard(item: HelpItem): void {
  const tabs = useLayout.getState().layout.tabs;
  const tab = tabs.find((t) => t.name === item.tabName);
  if (!tab) return;
  selectTab(tab.id);
  const card = tab.widgets.find((w) => (item.slot && w.config?.slot === item.slot) || w.title === item.cardTitle);
  if (!card) return;
  window.setTimeout(() => {
    const el = document.querySelector<HTMLElement>(`[data-widget-id="${CSS.escape(card.id)}"]`);
    el?.focus();
    el?.scrollIntoView({ block: 'nearest' });
  }, 60);
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify('Copied the code', 'ok');
  } catch {
    notify('Could not copy. Select the code and copy it by hand.', 'warn');
  }
}

function HelpCard({ item, onGo }: { item: HelpItem; onGo?: () => void }) {
  const h = item.help;
  const code = snippetText(h);
  return (
    <section className="rs-help-item">
      <h3 className="rs-help-title">{helpTitle(h)}</h3>
      {item.where && <p className="rs-help-where">Needed by {item.where}</p>}
      <p className="rs-help-text">
        {h.why} {h.hint}
      </p>
      {code && (
        <div className="rs-help-code">
          <pre className="mono" tabIndex={0} aria-label={`Code: ${helpTitle(h)}`}>
            {code}
          </pre>
          <button type="button" className="btn small" onClick={() => void copyText(code)}>
            Copy
          </button>
        </div>
      )}
      {h.note && <p className="rs-help-note">{h.note}</p>}
      <div className="rs-help-actions">
        <button type="button" className="btn small" onClick={() => void openDoc(h.doc.page, h.doc.anchor)}>
          Open the guide
        </button>
        {onGo && (
          <button type="button" className="btn small" onClick={onGo}>
            Go to card
          </button>
        )}
      </div>
    </section>
  );
}

/** The help dialog in list mode (What's missing?) or for one card (Show how).  Stand-in for B1's SlotHelpDialog. */
export function HelpListDialog({ request, onClose }: { request: HelpRequest; onClose(): void }) {
  return (
    <Modal
      title={request.title}
      onClose={onClose}
      width={560}
      actions={
        <>
          {request.openSettings && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onClose();
                request.openSettings?.();
              }}
            >
              Choose topic
            </button>
          )}
          <button type="button" className="btn primary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="rs-help">
        {request.intro && <p className="rs-help-text">{request.intro}</p>}
        {request.items.length === 0 ? (
          <p className="rs-help-text">Every card has found its data.</p>
        ) : (
          request.items.map((it) => (
            <HelpCard
              key={`${it.help.id}:${it.slot ?? ''}`}
              item={it}
              onGo={
                it.tabName
                  ? () => {
                      onClose();
                      goToCard(it);
                    }
                  : undefined
              }
            />
          ))
        )}
      </div>
    </Modal>
  );
}

/** "What's missing?": every kind of data the layout looks for and has not found. */
export function missingRequest(entries: readonly CoverageEntry[]): HelpRequest {
  return {
    title: "What's missing?",
    intro: 'These cards are waiting for data that this robot does not send yet. Each one shows how to send it.',
    items: missingHelp(entries),
  };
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

function Row({ id, compact, children, tip }: { id: StatusRowId; compact: boolean; children: ReactNode; tip?: string }) {
  return (
    <div className="rs-row" title={tip ?? (compact ? ROW_LABEL[id] : undefined)}>
      <dt className={compact ? 'rs-label rs-label-icon' : 'rs-label'}>
        <StateIcon name={ROW_ICON[id]} size={15} className="rs-icon" />
        <span className={compact ? 'sr-only' : 'rs-label-text'}>{ROW_LABEL[id]}</span>
      </dt>
      <dd className="rs-value">{children}</dd>
    </div>
  );
}

function Value({ line }: { line: Line }) {
  return (
    <span className={`rs-text tone-${line.tone}`} title={line.tip ? `${line.text}\n${line.tip}` : line.text} data-audit-allow-truncate>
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
  return { status, source, replayName, robotName, sim, host, port, noLibrary, competition };
}

/** The layout's coverage (§2.5), recomputed when the layout or the robot's topics, cameras, or tunables change. */
export function useCoverage(): CoverageEntry[] {
  const layout = useLayout((s) => s.layout);
  const topics = useRobot((s) => s.topics);
  const listed = useRobot((s) => s.topicsListed);
  const hello = useRobot((s) => s.hello);
  const tunables = useRobot((s) => s.tunableById);
  return useMemo(() => coverageOf(layout, useRobot.getState()), [layout, topics, listed, hello, tunables]);
}

function RobotStatusWidget({ config, width, height }: WidgetProps<RobotStatusConfig>) {
  const facts = useConnFacts();
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const opState = useRobot((s) => s.opModeState);
  const latencyMs = useRobot((s) => s.latencyMs);
  const opModeSeen = useOpModeSeen();
  const coverage = coverageSummary(useCoverage());
  const [help, setHelp] = useState<HelpRequest | null>(null);

  const statusTopic = rowTopic(config, 'status');
  const levelTopic = rowTopic(config, 'statusLevel');
  const loopTopic = rowTopic(config, 'loopTime');
  const [says, level, loopMs, loopHz] = useTopicValues([statusTopic, levelTopic, loopTopic, live ? 'Robot/LoopHz' : '']) as (TopicValue | undefined)[];

  const tier = statusTier(width, height);
  // Text labels need room: below LABELS_PX wide each row shows its icon, and the label is read out and in the tooltip.
  const compact = width < LABELS_PX;
  const conn = connectionLine(facts);
  const op = opModeLine(opState);
  const opActive = !!activeOpModeName(opState);
  const loop = loopLine(loopMs, loopHz, { live, topic: loopTopic, listed, opModeActive: opActive });
  const step = nextStep({ competition: facts.competition, live, noLibrary: facts.noLibrary, opModeSeen, coverage });
  const showMissing = () => setHelp(missingRequest(coverage.missing));

  // Close the list when its reason goes away (a reconnect fills the cards).
  useEffect(() => {
    if (help && !coverage.missing.length && help.title === "What's missing?") setHelp(null);
  }, [help, coverage.missing.length]);

  const rows = tier.rows.filter((r) => r !== 'coverage' || coverage.total > 0);

  const sayLine = (): Line => {
    if (!live) return { text: '–', tone: 'off' };
    const text = typeof says === 'string' ? says.trim() : says != null ? String(says) : '';
    if (text) {
      const mark = levelMark(statusLevelOf(level));
      return { text: mark.glyph ? `${mark.glyph} ${text}` : text, tone: mark.tone };
    }
    if (listed && !statusTopic) return { text: 'No status line yet', tone: 'off', tip: BIND_HELP.status.hint };
    return { text: '–', tone: 'off' };
  };

  const covLine = (): Line =>
    coverage.checking && !listed
      ? { text: 'Checking…', tone: 'off' }
      : { text: `${coverage.found} of ${coverage.total} found`, tone: coverage.missing.length ? 'warn' : 'ok' };

  return (
    <div className={`rs${compact ? ' rs-compact' : ''}`}>
      {/* The rows scroll when the next step takes more lines than the card has left; the region takes the focus, so a
          keyboard can scroll it too. */}
      <div className="rs-scroll" tabIndex={0} role="group" aria-label="Robot status">
        <dl className="rs-rows">
          {rows.map((id) => {
            if (id === 'connection')
              return (
                <Row key={id} id={id} compact={compact}>
                  <Value line={conn} />
                </Row>
              );
            if (id === 'opMode')
              return (
                <Row key={id} id={id} compact={compact}>
                  {op.name ? (
                    <span className="rs-op">
                      <span className="rs-text" title={op.name} data-audit-allow-truncate>
                        {op.name}
                      </span>
                      {op.chip && (
                        <span className={`rs-chip tone-${op.chip.tone}`}>
                          <span aria-hidden>{op.chip.icon}</span> {op.chip.word}
                        </span>
                      )}
                    </span>
                  ) : (
                    <Value line={{ text: 'No OpMode running', tone: 'off' }} />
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
                  <Value line={facts.status === 'connected' && facts.source !== 'replay' && latencyMs != null ? { text: `${Math.round(latencyMs)} ms`, tone: 'info' } : { text: '–', tone: 'off' }} />
                </Row>
              );
            if (id === 'says')
              return (
                <Row key={id} id={id} compact={compact}>
                  <Value line={sayLine()} />
                </Row>
              );
            return (
              <Row key={id} id={id} compact={compact}>
                <span className="rs-op">
                  <Value line={covLine()} />
                  {/* One What's missing? per card: when it is the next step, the footer has the button. */}
                  {coverage.missing.length > 0 && step.kind !== 'missing' && (
                    <button type="button" className="btn small ghost rs-link" onClick={showMissing}>
                      What's missing?
                    </button>
                  )}
                </span>
              </Row>
            );
          })}
        </dl>
      </div>
      <NextStepView step={step} mode={tier.footer} onMissing={showMissing} />
      {help && <HelpListDialog request={help} onClose={() => setHelp(null)} />}
    </div>
  );
}

function NextStepView({ step, mode, onMissing }: { step: NextStep; mode: 'full' | 'line' | 'icon'; onMissing(): void }) {
  const ready = step.kind === 'ready';
  const tone = ready ? 'ok' : step.kind === 'library' ? 'warn' : 'info';
  if (mode === 'icon')
    return (
      <div className="rs-step rs-step-icon">
        <button
          type="button"
          className={`btn small icon rs-step-btn tone-${tone}`}
          aria-label={`Next step: ${step.text}`}
          title={step.text}
          onClick={() => (step.kind === 'missing' ? onMissing() : notify(step.text, ready ? 'ok' : 'info'))}
        >
          <StateIcon name={STEP_ICON[step.kind]} size={15} />
        </button>
      </div>
    );
  return (
    <div className={`rs-step rs-step-${mode} tone-${tone}`} role="status" aria-live="polite">
      {!ready && <StateIcon name={STEP_ICON[step.kind]} size={15} className="rs-step-icon-mark" />}
      <span className="rs-step-text" title={step.text} data-audit-allow-truncate={mode === 'line' ? '' : undefined}>
        {step.text}
      </span>
      {step.kind === 'missing' && (
        <button type="button" className="btn small rs-link" onClick={onMissing}>
          What's missing?
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ definition

export const robotStatus: WidgetDefinition<RobotStatusConfig> = {
  type: 'robot-status',
  name: 'Robot status',
  category: 'Robot',
  description: "The connection, the OpMode, the loop time, and the robot's status line in one card, with the one next step to take.",
  icon: '📶',
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 3 },
  defaultConfig: () => robotStatusDefaults(),
  topicsOf: (c) => (Array.isArray(c.items) ? c.items.map((i) => i?.topic).filter((n): n is string => !!n) : []),
  component: RobotStatusWidget,
};
