// "Analyze step" and "Compare runs" in the Recording viewer (MECHANISM-TOOLS-SPEC §4.6.2; plan item 10 S29, mounted with
// one line in RecordingViewer.tsx after the Model check, C15). For each mechanism in the recording (a topic group with a
// `setpoint` and a `measured` topic, as Kinetic.mechanism and Kinetic.pidf publish them):
//   Analyze step   the same step stats the tuner widgets compute live (tuning/stepResponse.ts stepCycles), one row per
//                  setpoint step: 10-90% rise, dead time, overshoot, peak time, settling to 5% and 2%, and ITAE; a row's
//                  time button plots that step with its marks (the step, 90%, settled) and the recording's gain and test
//                  marks, all drawn by the one marker renderer (robot/events.ts, through RecordingPlot).
//   Compare runs   2 to 4 runs overlaid, aligned at their step (the response as % of the step, so steps of any size line
//                  up) or at START (each OpMode run from its start, in the mechanism's units), with a compare table
//                  whose best value per row is marked in words, never by color alone.
// The pure helpers (stepMechanisms, opModeRuns, stepRuns, startRuns, overlayRuns, compareRows) are exported for
// tests/mechanisms/stepAnalysis.test.mjs. A recording without such a mechanism shows nothing.
import { useId, useMemo, useState } from 'react';
import { extractSeries, type ParsedRecording } from './recording';
import { RecordingPlot } from './RecordingPlot';
import { holdRules } from './holdLine';
import { Icon } from '../../components/icons';
import { MARK_KIND_COLORS, MARK_KIND_PRIORITY, type MarkPlotData, type PlotMark } from '../../robot/events';
import type { Series } from '../../robot/history';
import { findSteps, stepMetrics, type StepMetrics } from '../../tuning/stepResponse';
import { velocityError } from '../../tuning/ffOverlay';

// ------------------------------------------------------------------------------------------------ pure helpers

/** A topic as the recording announced it (name and meta). */
export interface RecordedTopic {
  name: string;
  meta?: Record<string, unknown> | null;
}

/** A mechanism the step tools can read: its group's setpoint and measured topics. */
export interface StepMechanism {
  name: string;
  setpoint: string;
  /** A profiled KineticMechanismControl's goal topic (the target that steps; the setpoint is the profile's moving
   *  reference). The robot sends it only during profiled position moves, so it is used only in OpMode runs that have
   *  it (stepSetpointColumn). */
  goal?: string;
  measured: string;
  /** The measured topic's units ("in", "ticks/s"), '' when unset. */
  units: string;
}

/** The newest announcement of each topic in the recording (topics and announce messages). */
export function recordedTopics(rec: ParsedRecording): RecordedTopic[] {
  const infos = new Map<string, RecordedTopic>();
  for (const { m } of rec.entries) {
    if (m.t !== 'topics' && m.t !== 'announce') continue;
    for (const t of m.topics ?? []) infos.set(t.name, t as RecordedTopic);
  }
  return Array.from(infos.values());
}

/** Every group with a `setpoint` and a `measured` topic, sorted by name. A group that also has a `goal` (a profiled
 *  KineticMechanismControl: its setpoint is the profile's moving reference, its goal the target that steps) keeps it,
 *  so the OpMode runs that send it are analyzed against the goal: each move is one step, not a run of small ones. */
export function stepMechanisms(topics: readonly RecordedTopic[]): StepMechanism[] {
  const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
  const groups = new Map<string, { setpoint?: string; goal?: string; measured?: RecordedTopic }>();
  for (const t of topics) {
    const group = str(t.meta?.group);
    if (!group) continue;
    const g = groups.get(group) ?? {};
    groups.set(group, g);
    const role = str(t.meta?.role);
    if (role === 'setpoint') g.setpoint = t.name;
    else if (role === 'goal') g.goal = t.name;
    else if (role === 'measured') g.measured = t;
  }
  const out: StepMechanism[] = [];
  for (const [name, g] of groups) {
    if (g.setpoint && g.measured)
      out.push({ name, setpoint: g.setpoint, ...(g.goal ? { goal: g.goal } : {}), measured: g.measured.name, units: str(g.measured.meta?.units) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** One extracted column as a Series: the samples that are numbers, in strictly increasing time. */
/**
 * The column the step tools treat as the setpoint: the goal column inside each OpMode run that has at least one goal
 * value (a profiled run), the setpoint column everywhere else (unprofiled runs, velocity moves, and time outside any run).
 * With no OpMode runs the whole recording counts as one run.
 */
export function stepSetpointColumn(
  times: readonly number[],
  setpoint: readonly (number | null)[],
  goal: readonly (number | null)[] | null,
  runs: readonly OpModeRun[],
): (number | null)[] {
  if (!goal) return [...setpoint];
  const spans = runs.length ? runs : [{ name: '', start: -Infinity, end: Infinity }];
  const profiled = spans.filter((r) => times.some((t, i) => goal[i] != null && t >= r.start && t < r.end));
  return times.map((t, i) => (profiled.some((r) => t >= r.start && t < r.end) ? goal[i] : setpoint[i]));
}

/** The recording's times, step setpoint column (stepSetpointColumn), and measured column for a mechanism. */
export function stepColumns(rec: ParsedRecording, mech: StepMechanism): { times: number[]; setpoint: (number | null)[]; measured: (number | null)[] } {
  const d = extractSeries(rec, mech.goal ? [mech.setpoint, mech.goal, mech.measured] : [mech.setpoint, mech.measured]);
  const goal = mech.goal ? d.columns[1] : null;
  const measured = d.columns[mech.goal ? 2 : 1];
  return { times: d.times, setpoint: stepSetpointColumn(d.times, d.columns[0], goal, mech.goal ? opModeRuns(rec) : []), measured };
}

export function columnSeries(times: readonly number[], col: readonly (number | null)[]): Series {
  const out: Series = { t: [], v: [] };
  for (let i = 0; i < times.length; i++) {
    const v = col[i];
    if (v == null || !Number.isFinite(v) || !Number.isFinite(times[i])) continue;
    if (out.t.length && times[i] <= out.t[out.t.length - 1]) continue;
    out.t.push(times[i]);
    out.v.push(v);
  }
  return out;
}

/** The smallest setpoint change that counts as a step here: 2% of the setpoint's range (findSteps also needs 5% of
 *  the new value), so slow drifts and float noise are not steps. */
export function minStepOf(setpoint: Series): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of setpoint.v) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return hi > lo ? Math.max(1e-9, (hi - lo) * 0.02) : 1e-9;
}

/** One OpMode run of the recording: from START (RUNNING) to its stop, a new INIT, or the end. Seconds from the start. */
export interface OpModeRun {
  name: string;
  start: number;
  end: number;
}

/** The OpMode runs, on the recording's time axis (extractSeries: seconds from the first message). */
export function opModeRuns(rec: ParsedRecording): OpModeRun[] {
  if (!rec.entries.length) return [];
  const t0 = rec.entries[0].lt;
  const endS = Math.max(rec.durationMs / 1000, (rec.entries[rec.entries.length - 1].lt - t0) / 1000);
  const out: OpModeRun[] = [];
  let open: OpModeRun | null = null;
  for (const { lt, m } of rec.entries) {
    if (m.t !== 'opmodeState') continue;
    const t = (lt - t0) / 1000;
    const running = m.state === 'RUNNING' && !!m.name && !m.name.startsWith('$');
    if (running) {
      if (open && open.name === m.name) continue; // the same run announced again
      if (open) open.end = t;
      open = { name: m.name as string, start: t, end: endS };
      out.push(open);
    } else if (open) {
      open.end = t;
      open = null;
    }
  }
  return out.filter((r) => r.end > r.start);
}

/** A run to analyze or compare: one setpoint step, or one OpMode run from START. */
export interface StepRun {
  id: string;
  kind: 'step' | 'start';
  /** Where the run is aligned: the step, or START (seconds on the recording's axis). */
  at: number;
  /** The run's end: the next step, the OpMode's stop, or the end of the data. */
  end: number;
  /** For an OpMode run: its name. */
  name?: string;
  /** The step's metrics (an OpMode run: its first step's), null when it has no step. */
  metrics: StepMetrics | null;
  /** Steps inside the run (1 for a step run). */
  steps: number;
  /** RMS of measured minus setpoint over the run, NaN with no samples. */
  rms: number;
}

/** A sample at the very time of the next step already answers that step (a values batch carries both), so a step's
 *  metrics stop just before it. */
const BEFORE_NEXT_S = 1e-6;

/** One run per setpoint step, each window ending at the next step or the end of the data. */
export function stepRuns(setpoint: Series, measured: Series): StepRun[] {
  if (!setpoint.t.length || !measured.t.length) return [];
  const steps = findSteps(setpoint, { minStep: minStepOf(setpoint) });
  const dataEnd = Math.max(setpoint.t[setpoint.t.length - 1], measured.t[measured.t.length - 1]);
  return steps.map((k, j) => {
    const at = setpoint.t[k];
    const end = j + 1 < steps.length ? setpoint.t[steps[j + 1]] : dataEnd;
    return {
      id: `step-${j}`,
      kind: 'step' as const,
      at,
      end,
      metrics: stepMetrics(measured, at, setpoint.v[k - 1], setpoint.v[k], j + 1 < steps.length ? end - BEFORE_NEXT_S : end),
      steps: 1,
      rms: velocityError(setpoint, measured, { from: at, to: j + 1 < steps.length ? end - BEFORE_NEXT_S : end }).rms,
    };
  });
}

/** One run per OpMode run: its first setpoint step's metrics and the RMS error over the whole run. */
export function startRuns(runs: readonly OpModeRun[], setpoint: Series, measured: Series): StepRun[] {
  const min = minStepOf(setpoint);
  return runs.map((r, j) => {
    // a step at the run's very end belongs to the next run
    const steps = findSteps(setpoint, { minStep: min, from: r.start, to: r.end - 1e-6 });
    let metrics: StepMetrics | null = null;
    if (steps.length) {
      const k = steps[0];
      const end = steps.length > 1 ? setpoint.t[steps[1]] - BEFORE_NEXT_S : r.end;
      metrics = stepMetrics(measured, setpoint.t[k], setpoint.v[k - 1], setpoint.v[k], end);
    }
    return {
      id: `start-${j}`,
      kind: 'start' as const,
      at: r.start,
      end: r.end,
      name: r.name,
      metrics,
      steps: steps.length,
      rms: velocityError(setpoint, measured, { from: r.start, to: r.end }).rms,
    };
  });
}

/** The longest stretch of a run the overlay draws (s), so one long OpMode run does not squash the others. */
export const OVERLAY_MAX_S = 30;

/**
 * The overlay of 2 to 4 runs on one time axis (seconds from each run's step or START, ms resolution): at the step, the
 * measurement as % of the step (0 = where it started, 100 = the new setpoint), so steps of any size line up; at START,
 * the measurement in its own units.
 */
export function overlayRuns(runs: readonly StepRun[], measured: Series): { times: number[]; columns: (number | null)[][] } {
  const rows = new Map<number, (number | null)[]>();
  runs.forEach((r, c) => {
    const m = r.metrics;
    const norm = r.kind === 'step' && m && m.to !== m.from ? (v: number) => ((v - m.from) / (m.to - m.from)) * 100 : (v: number) => v;
    const until = Math.min(r.end, r.at + OVERLAY_MAX_S);
    for (let i = 0; i < measured.t.length; i++) {
      const t = measured.t[i];
      if (t < r.at || t > until) continue;
      const key = Math.round((t - r.at) * 1000);
      let row = rows.get(key);
      if (!row) rows.set(key, (row = new Array(runs.length).fill(null)));
      row[c] = norm(measured.v[i]);
    }
  });
  const keys = Array.from(rows.keys()).sort((a, b) => a - b);
  return { times: keys.map((k) => k / 1000), columns: runs.map((_, c) => keys.map((k) => rows.get(k)![c])) };
}

/** One row of the compare table. */
export interface CompareRow {
  key: string;
  label: string;
  /** What the row means, for its title. */
  hint: string;
  /** The value per run, NaN when the run has none. */
  values: number[];
  /** The text per run ("0.42 s", "4.1%", "not reached"). */
  texts: string[];
  /** The index of the best run (lowest value), or null when fewer than two runs have one or they tie. */
  best: number | null;
}

/** Three significant digits, or a plain number for larger values ("0.0123", "1.23", "123"). */
export function num3(x: number): string {
  if (!Number.isFinite(x)) return '—';
  const a = Math.abs(x);
  return a >= 100 ? x.toFixed(0) : String(Number(x.toPrecision(3)));
}

const sec = (x: number) => (Number.isFinite(x) ? `${x.toFixed(2)} s` : 'Not reached');

/** The compare table: one row per metric, one column per run, the lowest value marked best. */
export function compareRows(runs: readonly StepRun[], units: string): CompareRow[] {
  const u = units ? ` ${units}` : '';
  const pick = (f: (m: StepMetrics) => number | null) => runs.map((r) => (r.metrics ? (f(r.metrics) ?? NaN) : NaN));
  const defs: { key: string; label: string; hint: string; values: number[]; text(x: number): string }[] = [
    { key: 'rise1090', label: 'Rise 10–90%', hint: 'Time from 10% to 90% of the change', values: pick((m) => m.rise1090), text: sec },
    { key: 'deadTime', label: 'Dead time', hint: 'Time from the step until the measurement starts to move', values: pick((m) => m.deadTime), text: sec },
    { key: 'overshootPct', label: 'Overshoot', hint: 'How far it went past the new setpoint, as % of the step', values: pick((m) => m.overshootPct), text: (x) => (Number.isFinite(x) ? `${x.toFixed(1)}%` : '—') },
    { key: 'settling5', label: 'Settle to 5%', hint: 'Time until it stays within 5% of the step', values: pick((m) => m.settling5), text: sec },
    { key: 'settling2', label: 'Settle to 2%', hint: 'Time until it stays within 2% of the step', values: pick((m) => m.settling2), text: sec },
    { key: 'itae', label: 'ITAE', hint: 'Integral of time × absolute error after the step; it grows with the step size', values: pick((m) => m.itae), text: num3 },
    {
      key: 'steadyErr',
      label: 'Steady error',
      hint: 'Average error over the last fifth of the window (measured minus setpoint); the smallest size is best',
      values: pick((m) => (m.steadyErr == null ? null : Math.abs(m.steadyErr))),
      text: (x) => (Number.isFinite(x) ? `${num3(x)}${u}` : '—'),
    },
    { key: 'rms', label: 'RMS error', hint: 'Root mean square of measured minus setpoint over the whole run', values: runs.map((r) => r.rms), text: (x) => (Number.isFinite(x) ? `${num3(x)}${u}` : '—') },
  ];
  return defs.map((d) => {
    const texts = d.values.map(d.text);
    const finite = d.values.map((v, i) => [v, i] as const).filter(([v]) => Number.isFinite(v));
    let best: number | null = null;
    if (finite.length >= 2) {
      const min = Math.min(...finite.map(([v]) => v));
      // a tie as shown counts: "0.00 s" twice has no best, whatever the digits behind it
      const at = finite.filter(([v, i]) => v === min || texts[i] === d.text(min));
      if (at.length === 1) best = at[0][1];
    }
    return { key: d.key, label: d.label, hint: d.hint, values: d.values, texts, best };
  });
}

/** A run's short name in the table and legend: "Step at 3.2 s (12 → 22)" or "START 1: Lift Practice at 0.0 s". */
export function runLabel(r: StepRun, index: number): string {
  if (r.kind === 'step') {
    const m = r.metrics;
    return m ? `Step at ${r.at.toFixed(1)} s (${num3(m.from)} → ${num3(m.to)})` : `Step at ${r.at.toFixed(1)} s`;
  }
  return `START ${index + 1}${r.name ? `: ${r.name}` : ''} at ${r.at.toFixed(1)} s`;
}

/** The default runs to compare: the first ones, up to 4 (at least 2 when there are 2). */
export function defaultPicks(runs: readonly StepRun[]): string[] {
  return runs.slice(0, Math.min(4, runs.length)).map((r) => r.id);
}

// ------------------------------------------------------------------------------------------------ view

/** The most runs Compare runs overlays. */
const MAX_RUNS = 4;

const cellStyle = { padding: '6px 10px', whiteSpace: 'nowrap' } as const;

export function StepAnalysis({ rec }: { rec: ParsedRecording }) {
  const headId = useId();
  const mechs = useMemo(() => stepMechanisms(recordedTopics(rec)), [rec]);
  const [mechName, setMechName] = useState<string>('');
  const mech = mechs.find((m) => m.name === mechName) ?? mechs[0];
  const [analyzeOpen, setAnalyzeOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const analyzeId = useId();
  const compareId = useId();

  const data = useMemo(() => {
    if (!mech) return null;
    const d = stepColumns(rec, mech);
    return { times: d.times, setpoint: columnSeries(d.times, d.setpoint), measured: columnSeries(d.times, d.measured) };
  }, [rec, mech]);
  const steps = useMemo(() => (data ? stepRuns(data.setpoint, data.measured) : []), [data]);

  if (!mech || !data) return null;
  return (
    <section className="rec-step" aria-labelledby={headId} style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8, rowGap: 2, minWidth: 0 }}>
        <h3 id={headId} style={{ margin: 0, fontSize: 14 }}>
          Step response
        </h3>
        <span className="hint">The step stats the tuner widgets show live, worked out for every setpoint step in this recording.</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {mechs.length > 1 && (
          <label className="row" style={{ gap: 6 }}>
            <span className="hint">Mechanism</span>
            <select className="select" value={mech.name} onChange={(e) => setMechName(e.target.value)}>
              {mechs.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className="btn small"
          aria-expanded={analyzeOpen}
          aria-controls={analyzeId}
          onClick={() => setAnalyzeOpen((o) => !o)}
          title={`Step stats for each setpoint step of ${mech.name}`}
        >
          <Icon name="chart" size={14} /> {analyzeOpen ? 'Hide step stats' : 'Analyze step'}
        </button>
        <button
          type="button"
          className="btn small"
          aria-expanded={compareOpen}
          aria-controls={compareId}
          onClick={() => setCompareOpen((o) => !o)}
          title={`Overlay 2 to 4 runs of ${mech.name}, aligned at their step or at START`}
        >
          <Icon name="list" size={14} /> {compareOpen ? 'Hide the comparison' : 'Compare runs'}
        </button>
        <span className="hint">
          {steps.length === 1 ? '1 step' : `${steps.length.toLocaleString('en-US')} steps`} of {mech.name}
        </span>
      </div>
      <div id={analyzeId} hidden={!analyzeOpen}>
        {analyzeOpen && <AnalyzeStep rec={rec} mech={mech} runs={steps} data={data} />}
      </div>
      <div id={compareId} hidden={!compareOpen}>
        {compareOpen && <CompareRuns key={mech.name} rec={rec} mech={mech} steps={steps} data={data} />}
      </div>
    </section>
  );
}

interface MechData {
  times: number[];
  setpoint: Series;
  measured: Series;
}

/** The step table and the plot of the step picked in it. */
function AnalyzeStep({ rec, mech, runs, data }: { rec: ParsedRecording; mech: StepMechanism; runs: StepRun[]; data: MechData }) {
  const [picked, setPicked] = useState(0);
  const run = runs[Math.min(picked, runs.length - 1)];
  const u = mech.units;

  const plot = useMemo(() => {
    if (!run) return null;
    const len = Math.max(0.2, run.end - run.at);
    const from = run.at - Math.min(1, len * 0.25);
    const times: number[] = [];
    const sp: (number | null)[] = [];
    const ms: (number | null)[] = [];
    const d = stepColumns(rec, mech);
    // The setpoint holds until its next value (a goal is sent only when it changes), so it is drawn as steps.
    let held: number | null = null;
    d.times.forEach((t, i) => {
      const v = d.setpoint[i];
      if (v != null) held = v;
      if (t < from || t >= run.end) return; // the row at run.end is the next step
      times.push(t);
      sp.push(held);
      ms.push(d.measured[i]);
    });
    const m = run.metrics;
    const tick = (t: number, label: string, priority: number): PlotMark => ({ t, label, color: 'var(--accent)', priority });
    const marks: PlotMark[] = [tick(run.at, 'Step', 3)];
    if (m?.riseTime != null) marks.push(tick(run.at + m.riseTime, '90%', 2));
    if (m?.settling5 != null) marks.push(tick(run.at + m.settling5, 'Settled (5%)', 1));
    // the recording's gain changes and test starts and stops in the window
    for (const mk of rec.marks) {
      if ((mk.kind === 'gain' || mk.kind === 'test') && mk.t >= from && mk.t <= run.end)
        marks.push({ t: mk.t, label: mk.label, color: MARK_KIND_COLORS[mk.kind], priority: MARK_KIND_PRIORITY[mk.kind] });
    }
    const unitsText = u ? ` (${u})` : '';
    return {
      times,
      columns: [sp, ms],
      names: [mech.goal ?? mech.setpoint, mech.measured],
      labels: [`Setpoint${unitsText}`, `Measured${unitsText}`],
      marks: { marks, bands: [] } as MarkPlotData,
      hold: holdRules(rec, [mech.setpoint, mech.measured]).map((r) => r && { ...r, until: run.end }),
    };
  }, [rec, mech, run, u]);

  if (!runs.length)
    return (
      <p className="hint" style={{ margin: 0 }}>
        No setpoint steps in this recording for {mech.name}: a step is a setpoint change of at least 2% of its range.
      </p>
    );
  const sec = (x: number | null | undefined) => (x != null ? `${x.toFixed(2)} s` : '—');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <div className="table-box" role="region" aria-label={`Step stats of ${mech.name}`} tabIndex={0} style={{ maxHeight: 260 }}>
        <table className="table" style={{ fontSize: 12.5 }}>
          <thead>
            <tr>
              <th style={cellStyle}>Step at</th>
              <th style={cellStyle}>Change</th>
              <th style={cellStyle} title="Time from 10% to 90% of the change">Rise 10–90%</th>
              <th style={cellStyle} title="Time from the step until the measurement starts to move">Dead time</th>
              <th style={cellStyle} title="How far it went past the new setpoint, as % of the step">Overshoot</th>
              <th style={cellStyle} title="Time from the step to the overshoot's peak">Peak time</th>
              <th style={cellStyle} title="Time until it stays within 5% of the step">Settle 5%</th>
              <th style={cellStyle} title="Time until it stays within 2% of the step">Settle 2%</th>
              <th style={cellStyle} title="Integral of time × absolute error after the step">ITAE</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r, i) => {
              const m = r.metrics;
              const on = r === run;
              return (
                <tr key={r.id} aria-current={on ? 'true' : undefined}>
                  <td style={cellStyle}>
                    <button
                      type="button"
                      className={`btn small ${on ? '' : 'ghost'}`}
                      aria-pressed={on}
                      onClick={() => setPicked(i)}
                      title={`Plot the step at ${r.at.toFixed(1)} s`}
                    >
                      {on && <Icon name="check" size={13} />}
                      <span className="mono">{r.at.toFixed(1)} s</span>
                    </button>
                  </td>
                  <td style={cellStyle} className="mono">
                    {m ? `${num3(m.from)} → ${num3(m.to)}${u ? ` ${u}` : ''}` : '—'}
                  </td>
                  <td style={cellStyle} className="mono">{sec(m?.rise1090)}</td>
                  <td style={cellStyle} className="mono">{sec(m?.deadTime)}</td>
                  <td style={cellStyle} className="mono">{m?.overshootPct != null ? `${m.overshootPct.toFixed(1)}%` : '—'}</td>
                  <td style={cellStyle} className="mono">{sec(m?.peakTime)}</td>
                  <td style={cellStyle} className="mono">{m?.settling5 != null ? sec(m.settling5) : 'Not reached'}</td>
                  <td style={cellStyle} className="mono">{m?.settling2 != null ? sec(m.settling2) : 'Not reached'}</td>
                  <td style={cellStyle} className="mono">{m?.itae != null ? num3(m.itae) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {plot && (
        <div className="rec-plot-wrap" style={{ height: 240, minHeight: 240 }}>
          <RecordingPlot times={plot.times} columns={plot.columns} names={plot.names} labels={plot.labels} marks={plot.marks} hold={plot.hold} />
        </div>
      )}
      {data.measured.t.length === 0 && <p className="hint" style={{ margin: 0 }}>The measured topic has no numeric samples.</p>}
    </div>
  );
}

/** Compare runs: the alignment, the run picker (2 to 4), the overlay plot, and the compare table. */
function CompareRuns({ rec, mech, steps, data }: { rec: ParsedRecording; mech: StepMechanism; steps: StepRun[]; data: MechData }) {
  const [align, setAlign] = useState<'step' | 'start'>('step');
  const starts = useMemo(() => startRuns(opModeRuns(rec), data.setpoint, data.measured), [rec, data]);
  const runs = align === 'step' ? steps : starts;
  const [picks, setPicks] = useState<Record<'step' | 'start', string[]>>(() => ({ step: defaultPicks(steps), start: defaultPicks(starts) }));
  const chosen = useMemo(() => runs.filter((r) => picks[align].includes(r.id)), [runs, picks, align]);
  const labels = runs.map((r, i) => runLabel(r, i));
  const labelOf = (r: StepRun) => labels[runs.indexOf(r)];
  const name = useId();
  const [said, setSaid] = useState('');

  const toggle = (id: string) => {
    const cur = picks[align];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < MAX_RUNS ? [...cur, id] : cur;
    setPicks({ ...picks, [align]: next });
    setSaid(`${next.length} ${next.length === 1 ? 'run' : 'runs'} picked.`);
  };

  const overlay = useMemo(() => {
    if (chosen.length < 2) return null;
    const [rule] = holdRules(rec, [mech.measured]);
    const hold = chosen.map((r) => rule && { until: Math.min(r.end - r.at, OVERLAY_MAX_S), ends: rule.ends.map((e) => e - r.at) });
    return { ...overlayRuns(chosen, data.measured), hold };
  }, [rec, mech, chosen, data]);
  const rows = useMemo(() => (chosen.length >= 2 ? compareRows(chosen, mech.units) : []), [chosen, mech.units]);
  const u = mech.units;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <div role="radiogroup" aria-label="Align the runs at" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <span className="hint">Align at</span>
        <label className="checkbox">
          <input type="radio" name={name} checked={align === 'step'} onChange={() => setAlign('step')} />
          The step ({steps.length.toLocaleString('en-US')})
        </label>
        <label className="checkbox">
          <input type="radio" name={name} checked={align === 'start'} onChange={() => setAlign('start')} />
          START ({starts.length.toLocaleString('en-US')})
        </label>
      </div>
      {runs.length < 2 ? (
        <p className="hint" style={{ margin: 0 }}>
          {align === 'step'
            ? `This recording has ${runs.length === 1 ? 'only 1 step' : 'no steps'} of ${mech.name}. Compare runs needs at least 2.`
            : `This recording has ${runs.length === 1 ? 'only 1 OpMode run' : 'no OpMode runs'}. Compare runs needs at least 2: align at the step instead.`}
        </p>
      ) : (
        <>
          <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <legend className="hint" style={{ padding: 0, marginBottom: 4 }}>
              Pick 2 to 4 runs ({chosen.length} picked)
            </legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', minWidth: 0 }}>
              {runs.map((r, i) => {
                const on = picks[align].includes(r.id);
                const full = !on && picks[align].length >= MAX_RUNS;
                return (
                  <label key={r.id} className="checkbox" title={full ? 'Four runs are picked: clear one first' : undefined} style={{ minWidth: 0 }}>
                    <input type="checkbox" checked={on} disabled={full} onChange={() => toggle(r.id)} />
                    <span className="mono">{labels[i]}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {chosen.length < 2 ? (
            <p className="hint" style={{ margin: 0 }}>
              Pick at least 2 runs to compare.
            </p>
          ) : (
            <>
              {overlay && (
                <div className="rec-plot-wrap" style={{ height: 240, minHeight: 240 }}>
                  <RecordingPlot
                    times={overlay.times}
                    columns={overlay.columns}
                    hold={overlay.hold}
                    names={chosen.map((r) => r.id)}
                    labels={chosen.map((r) => (align === 'step' ? `${labelOf(r)}, % of step` : `${labelOf(r)}${u ? ` (${u})` : ''}`))}
                  />
                </div>
              )}
              <p className="hint" style={{ margin: 0 }}>
                {align === 'step'
                  ? 'Seconds from each step; the response as % of its step (100% is the new setpoint).'
                  : `Seconds from each START; the measured value in ${u || 'its units'}. Stats are each run's first step.`}
              </p>
              <div className="table-box" role="region" aria-label={`Compare ${chosen.length} runs of ${mech.name}`} tabIndex={0}>
                <table className="table" style={{ fontSize: 12.5 }}>
                  <thead>
                    <tr>
                      <th style={cellStyle}>Stat</th>
                      {chosen.map((r, i) => (
                        <th key={r.id} style={{ ...cellStyle, whiteSpace: 'normal', minWidth: 110, textTransform: 'none', letterSpacing: 0 }}>
                          <span aria-hidden className="rec-swatch" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, marginRight: 6, background: `var(--series-${(i % 8) + 1}, currentColor)` }} />
                          {labelOf(r)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.key}>
                        <th
                          scope="row"
                          style={{
                            ...cellStyle,
                            position: 'static',
                            background: 'transparent',
                            borderBottom: '1px solid var(--border)',
                            textTransform: 'none',
                            letterSpacing: 0,
                            fontFamily: 'var(--font-ui)',
                            fontSize: 12.5,
                            color: 'var(--text-2)',
                          }}
                          title={row.hint}
                        >
                          {row.label}
                        </th>
                        {row.texts.map((t, i) => (
                          <td key={chosen[i].id} style={cellStyle} className="mono">
                            {row.best === i ? (
                              <strong>
                                {t} (best)
                              </strong>
                            ) : (
                              t
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </div>
  );
}
