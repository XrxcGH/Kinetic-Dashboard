// One robot test in the Mechanisms wizard (MECHANISM-TOOLS-SPEC §3.6 "Procedure shape", §8.3; item 7a plan A3c), the
// Pedro AutoTune card shape: a confirm part (what will move, how far, the power cap, and the setup), typed inputs with a
// default, minimum, and maximum, a running part with STOP and the live readings, and a result part with the values and
// the code that would change, or an error with a fix.
//
// One card is open at a time on the page; only the open card shows the start control, so the test that starts belongs to
// it.  Start, hold-to-run, STOP, Esc, and the status line are tuning/TestControls (the page's safety column keeps its own
// STOP, the page-level Esc, and the fault card, so a fault shows and is announced once).  All traffic goes through robot/testSession.  The result of each
// card is kept for the session, so it stays when another card runs.  Gating (§8.3): connected, "Kinetic Mechanism
// Tuning" in INIT or running, competition mode off, the battery at least 12.0 V, and for powered tests "Robot on blocks /
// mechanism free" ticked; the robot enforces every guard itself.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { MECHANISM_TUNING_OPMODE, type TestFault } from '@shared/protocol';
import { isTestActive, testSession, useTestSession, type TestPhase, type TestSessionState } from '../../robot/testSession';
import { isReplaying, robotRequestsBlocked, useRobot } from '../../robot/store';
import { activeOpModeName, useBatteryVolts } from '../../robot/selectors';
import { TestControls } from '../../tuning/TestControls';
import { Icon } from '../../components/icons';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { ticksToUnits, type KineticMechanism } from '../../mechanisms/types';
import { TEST_BATTERY_BLOCK_V, type MechanismAction, type SessionFlags } from '../../mechanisms/mechanismStore';
import type { Issue } from '../../mechanisms/validate';
// A test's samples are drawn with a graph preset's lines (widgets/basic/graphPresets.ts) on the drive-tuning sample graph.
import { presetSampleLines } from '../../widgets/basic/graphPresets';
import { LiveGraph, type GraphSeries } from '../drivetuning/LiveGraph';

// ------------------------------------------------------------------------------------------------ card runs

/** A card's last test, kept for the session. */
export interface CardRun {
  test: string;
  phase: TestPhase;
  ok: boolean;
  /** The robot's sentence (the stop reason, the note, or the error). */
  message: string | null;
  /** testResult.values (null until the result arrives, or when the robot refused the start). */
  values: Record<string, unknown> | null;
  columns: string[] | null;
  rows: number[][];
  fault: TestFault | null;
  /** The params the test started with. */
  params: Record<string, unknown> | null;
}

interface MechCardsState {
  /** The open card (`<mechanism>:<card id>`), or null. */
  open: string | null;
  /** The card whose test is running (or ran last). */
  owner: string | null;
  runs: Record<string, CardRun>;
}

export const useMechCards = create<MechCardsState>(() => ({ open: null, owner: null, runs: {} }));

const ENDED: readonly TestPhase[] = ['done', 'stopped', 'fault'];

/** The spec each open card would start (kept per render), and the params the owner's test started with. */
const openSpecs = new Map<string, Record<string, unknown>>();
let startParams: Record<string, unknown> | null = null;

function snapshot(s: TestSessionState): CardRun {
  const samples = testSession.getSamples();
  const values = (s.result?.values as Record<string, unknown> | undefined) ?? null;
  return {
    test: s.test ?? '',
    phase: s.phase,
    ok: s.phase === 'done' && (s.result ? s.result.ok : true),
    // A finished test says only what its result says (the last progress line, such as "lowering volts", is not news).
    message:
      s.phase === 'idle'
        ? s.error
        : s.result?.message || s.stopReason || (s.phase === 'done' ? null : s.message) || null,
    values,
    columns: samples.columns,
    rows: samples.rows,
    fault: s.result?.fault ?? s.fault ?? null,
    params: startParams,
  };
}

// The open card owns the test that starts; its result (and the result that arrives after the last progress) is kept.
useTestSession.subscribe((s, prev) => {
  const st = useMechCards.getState();
  if (!isTestActive(prev) && isTestActive(s)) {
    const owner = s.target?.kind === 'mechanism' ? st.open : null;
    startParams = owner ? (openSpecs.get(owner) ?? null) : null;
    useMechCards.setState({ owner });
    return;
  }
  const owner = st.owner;
  if (!owner || s.target?.kind !== 'mechanism') return;
  const refused = isTestActive(prev) && s.phase === 'idle' && !!s.error;
  if (!ENDED.includes(s.phase) && !refused) return;
  if (s.phase === prev.phase && s.result === prev.result && s.samplesVersion === prev.samplesVersion && !refused) return;
  useMechCards.setState({ runs: { ...st.runs, [owner]: snapshot(s) } });
});

export const cardKey = (mechanism: string, id: string) => `${mechanism}:${id}`;

/** Opens the first of `keys` when no card of this step is open (and no test is running). */
export function useOpenDefault(keys: readonly string[]) {
  const sig = keys.join('|');
  useEffect(() => {
    const { open } = useMechCards.getState();
    if (isTestActive(testSession.getState())) return;
    if (open && keys.includes(open)) return;
    if (keys.length) useMechCards.setState({ open: keys[0] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
}

/** The card's kept run (null before its first test). */
export const useCardRun = (key: string): CardRun | null => useMechCards((s) => s.runs[key] ?? null);

/** Forgets a card's run (after the devices change, an old nudge no longer applies). */
export function clearCardRun(key: string) {
  const { runs } = useMechCards.getState();
  if (!runs[key]) return;
  const next = { ...runs };
  delete next[key];
  useMechCards.setState({ runs: next });
}

// ------------------------------------------------------------------------------------------------ gate (§8.3)

/**
 * Why this page cannot start a mechanism test now (the app-side mirror of §8.2), or null.  TestControls adds the
 * session's own reasons (the robot's tuning support, a latched fault, a test already running).
 */
export function useMechTestGate(powered: boolean, onBlocks: boolean): string | null {
  const competition = useRobot((s) => robotRequestsBlocked(s));
  const replay = useRobot((s) => s.source === 'replay') || isReplaying();
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const active = useRobot((s) => activeOpModeName(s.opModeState));
  const volts = useBatteryVolts();
  if (competition) return 'Competition mode is on: tests do not run.';
  if (replay) return 'Replay: tests need the live robot.';
  if (!connected) return 'Connect to the robot first.';
  if (active !== MECHANISM_TUNING_OPMODE) {
    return active
      ? `${active} is running. Stop it, then INIT "${MECHANISM_TUNING_OPMODE}" (Safety card).`
      : `INIT "${MECHANISM_TUNING_OPMODE}" first (Safety card).`;
  }
  if (powered && volts !== undefined && volts < TEST_BATTERY_BLOCK_V) {
    return `Battery ${volts.toFixed(2)} V: charge or swap it. Tests need at least ${TEST_BATTERY_BLOCK_V.toFixed(1)} V.`;
  }
  if (powered && !onBlocks) return 'Check "Robot on blocks / mechanism free to move" in the Safety card first.';
  return null;
}

// ------------------------------------------------------------------------------------------------ inputs

/** A typed input of a test (§3.6: defaults, minimum, and maximum). */
export interface TestInput {
  key: string;
  label: string;
  unit?: string;
  default: number;
  min: number;
  max: number;
  step?: number;
}

const fmtNum = (x: number, d = 3) => (Number.isFinite(x) ? String(Number(x.toPrecision(d))) : '—');

/** The inputs' values, or the first problem ("Type a number from 0.25 to 3 for Volts per second."). */
export function readInputs(inputs: readonly TestInput[], text: Record<string, string>): { values: Record<string, number>; problem: string | null } {
  const values: Record<string, number> = {};
  for (const i of inputs) {
    const raw = (text[i.key] ?? String(i.default)).trim();
    const n = raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(n) || n < i.min || n > i.max) {
      return { values, problem: `Type a number from ${fmtNum(i.min)} to ${fmtNum(i.max)} for ${i.label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}.` };
    }
    values[i.key] = n;
  }
  return { values, problem: null };
}

/** A fix for the usual stop reasons (the robot's own messages already carry theirs). */
export function fixFor(message: string | null): string | null {
  if (!message) return null;
  if (/released/i.test(message)) return 'Keep holding the button (or Enter) until the test finishes.';
  if (/Connection lost/i.test(message)) return 'Check the Wi-Fi link to the robot, then run it again.';
  if (/Battery|brownout/i.test(message)) return 'Charge or swap the battery, then run it again.';
  if (/calibrat/i.test(message)) return 'Finish the Calibrate step first.';
  if (/Init "|INIT/i.test(message)) return `INIT "${MECHANISM_TUNING_OPMODE}" from the Safety card.`;
  return null;
}

// ------------------------------------------------------------------------------------------------ graph

const MAX_GRAPH_POINTS = 1500;

/**
 * A test's samples over time, drawn with a graph preset's lines (graphPresets.presetSampleLines): a lift, arm, or
 * turret is the mechanismResponse preset (the measured position, in the mechanism's units once calibrated, and applied
 * volts on the right axis); a flywheel or roller is the characterization preset (the velocity in ticks/s, and applied
 * volts).  The samples have no setpoint column, so that line is left out.  A line on the right axis is dashed, the
 * sample graph's non-color cue.
 */
export function sampleGraph(kinetic: KineticMechanism, columns: readonly string[] | null, rows: readonly (readonly number[])[]) {
  if (!columns || rows.length < 2) return null;
  const it = columns.indexOf('tNanos');
  const spins = kinetic.type === 'flywheel' || kinetic.type === 'roller';
  const lines = presetSampleLines(spins ? 'characterization' : 'mechanismResponse', columns, spins);
  const key = lines.find((l) => l.line.key);
  if (it < 0 || !key) return null;
  const stride = Math.max(1, Math.ceil(rows.length / MAX_GRAPH_POINTS));
  const picked = rows.filter((_, i) => i % stride === 0 || i === rows.length - 1);
  const scaled = !spins && ticksToUnits(kinetic, 0) != null && kinetic.units !== 'ticks';
  const pos = (raw: number) => (scaled ? (ticksToUnits(kinetic, raw) as number) : raw);
  const x = picked.map((r) => r[it] / 1e9);
  const leftUnits = spins ? 'ticks/s' : scaled ? kinetic.units : 'ticks';
  const series: GraphSeries[] = lines.map(({ line, column }, i) => {
    const right = line.axis === 'right';
    const value = (r: readonly number[]) => (Number.isFinite(r[column]) ? (right || spins ? r[column] : pos(r[column])) : null);
    return {
      label: right ? line.label : `${line === key.line && !spins ? 'Position' : line.label} (${leftUnits})`,
      data: picked.map(value),
      axis: right ? 'right' : 'left',
      ...(right || line.dashed ? { dash: true } : {}),
      color: i,
    };
  });
  return { x, series, leftLabel: leftUnits };
}

function SampleGraph({ kinetic, columns, rows, label }: { kinetic: KineticMechanism; columns: readonly string[] | null; rows: readonly (readonly number[])[]; label: string }) {
  const g = useMemo(() => sampleGraph(kinetic, columns, rows), [kinetic, columns, rows]);
  if (!g) return null;
  return (
    <div className="mx-graph">
      <LiveGraph x={g.x} series={g.series} leftLabel={g.leftLabel} rightLabel="Volts" label={label} height={160} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the card

export interface TestCardProps {
  /** cardKey(mechanism, id). */
  cardKey: string;
  /** Short id for selectors (data-mech-test). */
  id: string;
  title: string;
  /** One line under the title: what the test finds. */
  summary: string;
  /** The robot test kind (MechanismTests.KINDS). */
  test: string;
  mechanism: string;
  kinetic: KineticMechanism;
  /** Drives motors: hold-to-run, the battery block, and the on-blocks tick apply. */
  powered: boolean;
  /** What will move. */
  what: string;
  /** How far it moves. */
  howFar: string;
  /** Power cap (0..1) the test uses, or null for an unpowered test. */
  cap: number | null;
  /** The power-cap fact in words, when the cap alone would mislead (a powered test that drives nothing). */
  capText?: string;
  /** Setup instructions before the start. */
  setup?: ReactNode;
  inputs?: TestInput[];
  /** testStart params from the typed inputs. */
  params(values: Record<string, number>): Record<string, unknown>;
  /** The step's own reason it cannot run yet (a missing calibration, …); null = none. */
  blockedReason?: string | null;
  onBlocks: boolean;
  startLabel?: string;
  /** More of the confirm part (choices that are not numbers). */
  children?: ReactNode;
  /** Extra controls while it runs (the Mark buttons of a sweep). */
  running?(s: TestSessionState): ReactNode;
  /** A live graph instead of the sample graph (SETPOINT RUN draws the published topics). */
  liveGraph?: ReactNode;
  /** The result part for a finished test (values, verdicts, and the code that would change). */
  result?(run: CardRun): ReactNode;
  /** The card counts as done (a check in its header). */
  done?: boolean;
  /** STOP, Esc, or letting go is how this test normally ends (SWEEP, JOG): a stop with a result reads as finished. */
  stopEnds?: boolean;
}

export function TestCard(p: TestCardProps) {
  const titleId = useId();
  const open = useMechCards((s) => s.open === p.cardKey);
  const owner = useMechCards((s) => s.owner === p.cardKey);
  const kept = useCardRun(p.cardKey);
  const run = kept && p.stopEnds && kept.phase === 'stopped' && !kept.fault && kept.values ? { ...kept, ok: true, message: null } : kept;
  const session = useTestSession((s) => s);
  const anyActive = isTestActive(session);
  const live = owner && anyActive;
  // A card shows only its own run's status.  The status line (TestControls) reads the one shared session, so a card that
  // did not run the last test, opened after it ended ("Finished coasting", "Stopped with Esc"), puts the session back to
  // Ready; the run itself stays with the card that ran it (useMechCards.runs).  A latched fault stays until cleared.
  const ended = session.phase === 'done' || session.phase === 'stopped';
  useEffect(() => {
    if (open && !owner && ended) testSession.reset();
  }, [open, owner, ended]);
  const [text, setText] = useState<Record<string, string>>({});
  const inputs = p.inputs ?? [];
  const { values, problem } = readInputs(inputs, text);
  const gate = useMechTestGate(p.powered, p.onBlocks);
  const blocked = p.blockedReason || problem || gate;
  // Always a spec, so the start control shows (disabled, with the reason) while the test cannot start.
  const spec = { test: p.test, target: { kind: 'mechanism' as const, group: p.mechanism }, params: problem ? {} : p.params(values) };
  if (open) openSpecs.set(p.cardKey, spec.params);
  // live samples (re-read when new chunks arrive)
  const liveSamples = useMemo(
    () => (live ? testSession.getSamples() : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live, session.samplesVersion],
  );

  const state: 'running' | 'ok' | 'error' | 'idle' = live ? 'running' : run ? (run.ok ? 'ok' : 'error') : 'idle';
  const badge =
    state === 'running'
      ? { icon: LINE_ICONS.play, word: 'Running' }
      : p.done
        ? { icon: LINE_ICONS.check, word: 'Done' }
        : state === 'ok'
          ? { icon: LINE_ICONS.check, word: 'Finished' }
          : state === 'error'
            ? { icon: LINE_ICONS.warn, word: 'Stopped' }
            : { icon: LINE_ICONS.clock, word: 'Not run yet' };

  return (
    <section className={`mx-test${open ? ' mx-test-open' : ''}`} aria-labelledby={titleId} data-mech-test={p.id}>
      <div className="mx-test-head">
        <div className="mx-test-headtext">
          <h3 id={titleId} className="mx-card-title">
            {p.title}
          </h3>
          <p className="mx-test-summary">{p.summary}</p>
        </div>
        <span className={`mx-test-badge mx-test-badge-${p.done ? 'done' : state}`}>
          <LineIcon className="mx-ic" d={badge.icon} size={14} />
          {badge.word}
        </span>
        <button
          type="button"
          className="btn small"
          aria-expanded={open}
          disabled={anyActive && !open}
          title={anyActive && !open ? 'Wait for the running test to end' : undefined}
          onClick={() => useMechCards.setState({ open: open ? null : p.cardKey })}
          data-mech-open={p.id}
        >
          {open ? 'Close' : run ? 'Open' : 'Set up'}
        </button>
      </div>

      {open && (
        <div className="mx-test-body">
          <dl className="mx-test-facts">
            <div>
              <dt>What moves</dt>
              <dd>{p.what}</dd>
            </div>
            <div>
              <dt>How far</dt>
              <dd>{p.howFar}</dd>
            </div>
            <div>
              <dt>Power cap</dt>
              <dd>{p.capText ?? (p.cap == null ? 'No power: the motors float' : `${Math.round(p.cap * 100)}% of full power`)}</dd>
            </div>
          </dl>
          {p.setup && <div className="mx-test-setup">{p.setup}</div>}
          {p.children}
          {inputs.length > 0 && (
            <div className="mx-form-grid">
              {inputs.map((i) => (
                <label key={i.key} className="mx-field">
                  <span>
                    {i.label}
                    {i.unit ? ` (${i.unit})` : ''}
                  </span>
                  <input
                    className="input small mono"
                    type="number"
                    inputMode="decimal"
                    min={i.min}
                    max={i.max}
                    step={i.step ?? 'any'}
                    value={text[i.key] ?? String(i.default)}
                    disabled={anyActive}
                    onChange={(e) => setText((t) => ({ ...t, [i.key]: e.target.value }))}
                    aria-describedby={`${titleId}-${i.key}`}
                  />
                  <span id={`${titleId}-${i.key}`} className="mx-field-range">
                    {fmtNum(i.min)} to {fmtNum(i.max)}, default {fmtNum(i.default)}
                  </span>
                </label>
              ))}
            </div>
          )}

          <TestControls
            spec={spec}
            holdToRun={p.powered}
            blockedReason={live ? null : blocked}
            startLabel={p.startLabel ?? (p.powered ? 'Hold to run' : 'Start')}
            escToStop={false}
            showFault={false}
          />

          {live && (
            <div className="mx-test-live" role="group" aria-label="While it runs">
              <LiveValues kinetic={p.kinetic} values={session.values} />
              {p.running?.(session)}
            </div>
          )}

          {live
            ? (p.liveGraph ?? (liveSamples && <SampleGraph kinetic={p.kinetic} columns={liveSamples.columns} rows={liveSamples.rows} label={`${p.title}: live`} />))
            : run && <Result run={run} kinetic={p.kinetic} title={p.title} render={p.result} liveGraph={p.liveGraph} />}
        </div>
      )}
    </section>
  );
}

function LiveValues({ kinetic, values }: { kinetic: KineticMechanism; values: Record<string, number> }) {
  const pos = values.positionTicks;
  const units = Number.isFinite(pos) ? ticksToUnits(kinetic, pos) : null;
  const items: [string, string][] = [];
  if (Number.isFinite(pos)) items.push(['Position', `${fmtNum(pos, 5)} ticks${units != null && kinetic.units !== 'ticks' ? ` (${fmtNum(units)} ${kinetic.units})` : ''}`]);
  if (Number.isFinite(values.velocityTps)) items.push(['Velocity', `${fmtNum(values.velocityTps, 4)} ticks/s`]);
  if (Number.isFinite(values.power)) items.push(['Power', fmtNum(values.power, 2)]);
  if (Number.isFinite(values.volts)) items.push(['Volts', `${fmtNum(values.volts, 3)} V`]);
  if (Number.isFinite(values.setpoint)) items.push(['Setpoint', fmtNum(values.setpoint)]);
  if (Number.isFinite(values.measured)) items.push(['Measured', fmtNum(values.measured)]);
  if (!items.length) return null;
  return (
    <dl className="mx-facts mx-test-values">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd className="mono">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Result({ run, kinetic, title, render, liveGraph }: { run: CardRun; kinetic: KineticMechanism; title: string; render?: (r: CardRun) => ReactNode; liveGraph?: ReactNode }) {
  const fix = run.ok ? null : fixFor(run.message);
  return (
    <div className="mx-test-result" data-mech-result>
      {run.ok ? (
        <p className="mx-callout mx-callout-ok" role="status">
          <Icon name="check" size={16} />
          <span>{run.message ? `Finished. ${run.message}` : 'Finished.'}</span>
        </p>
      ) : (
        <div className="mx-callout mx-callout-warn" role="status">
          <Icon name="alert" size={16} />
          <span>
            {run.fault ? `${run.fault.message} ` : ''}
            {run.message ?? 'The test stopped.'}
            {fix && <span className="mx-test-fix"> Fix: {fix}</span>}
          </span>
        </div>
      )}
      {run.values && render?.(run)}
      {liveGraph ?? <SampleGraph kinetic={kinetic} columns={run.columns} rows={run.rows} label={`${title}: samples`} />}
    </div>
  );
}

/** A result line with an icon and words (never color alone). */
export function Verdict({ level, children }: { level: 'ok' | 'warn' | 'fail' | 'skip' | 'info'; children: ReactNode }) {
  const icon = level === 'ok' ? 'check' : level === 'warn' ? 'alert' : level === 'fail' ? 'stopSign' : level === 'skip' ? 'minus' : 'info';
  const word = level === 'ok' ? 'Pass' : level === 'warn' ? 'Warning' : level === 'fail' ? 'Fail' : level === 'skip' ? 'Skipped' : 'Note';
  return (
    <li className={`mx-verdict mx-verdict-${level}`}>
      <span className="mx-verdict-icon" role="img" aria-label={`${word}:`}>
        <Icon name={icon} size={14} />
      </span>
      <span className="mx-verdict-text">{children}</span>
    </li>
  );
}

/** A small number field that commits on Enter or blur (null = empty). */
export function NumberField({
  label,
  value,
  onCommit,
  min,
  max,
  unit,
  placeholder,
  data,
}: {
  label: string;
  value: number | null;
  onCommit(v: number | null): void;
  min?: number;
  max?: number;
  unit?: string;
  placeholder?: string;
  data?: string;
}) {
  const shown = value == null || !Number.isFinite(value) ? '' : String(Number(value.toPrecision(6)));
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const t = text.trim();
    if (t === '') {
      // a field that cannot be empty keeps its value: show it again (one that can, empties through `shown`)
      if (value != null) onCommit(null);
      setText(shown);
      return;
    }
    const n = Number(t);
    if (!Number.isFinite(n) || (min != null && n < min) || (max != null && n > max)) {
      setText(shown);
      return;
    }
    if (n !== value) onCommit(n);
  };
  return (
    <label className="mx-field">
      <span>
        {label}
        {unit ? ` (${unit})` : ''}
      </span>
      <input
        className="input small mono"
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step="any"
        value={text}
        placeholder={placeholder}
        data-mech-field={data}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
}

// ------------------------------------------------------------------------------------------------ step props

/** What the page gives the Calibrate, Check, and Tune steps. */
export interface MechStepProps {
  name: string;
  kinetic: KineticMechanism;
  /** This session's flags (directions confirmed, sweeps, gains applied but not saved). */
  session: SessionFlags;
  /** validateMechanism's issues for the mechanism. */
  issues: Issue[];
  /** "Robot on blocks / mechanism free" is ticked in the Safety card. */
  onBlocks: boolean;
  /** Runs a wizard action and writes it to the project (gesture: edits with the same id are one undo step). */
  dispatch(action: MechanismAction, gesture?: string): void;
  /** Ends the open typing gesture (on blur), so the next typing is its own undo step. */
  onEndGesture(): void;
  footer: ReactNode;
}
