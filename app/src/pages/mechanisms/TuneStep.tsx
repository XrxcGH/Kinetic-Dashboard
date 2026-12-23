// Mechanisms wizard, step 5 (MECHANISM-TOOLS-SPEC §4.1, §4.3, §3.6; item 7a plan A3c): the gains, feedforward first.
//   Lift and arm: HOLD PROBE gives kG and a starting kS (an optional STEP estimates kV), then SETPOINT RUN steps between
//     two positions with live gains (kP until it overshoots, then kD), then the motion profile and the setpoints.
//   Turret: kS from a nudge's breakaway, then kP and kD with SETPOINT RUN, profile, and setpoints.
//   Flywheel: a RAMP fitted through tuning/characterize/fit.ts (ScatterFit) gives kS and kV, then kP with speed steps.
//   Roller: direction and stall only.  Servo positions: named positions inside the range.
//   Lift, arm, turret, and flywheel also get "Measure automatically" (CharacterizePanel, §4.4): quasistatic and dynamic
//     runs fitted together for kS, kV, kA, and kG, after the first card.
// Live gains go to the robot's tuning session with testApply and are read back with testRead (tuning/GainEditor, test
// source) before the graph is trusted; each one is kept in the project and badged "Not saved" until the Save step.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import catalogJson from '@shared/motorCatalog.json';
import { motorById, parseMotorCatalog } from '@shared/motorCatalog';
import { useRobot } from '../../robot/store';
import { testSession } from '../../robot/testSession';
import { GainEditor, mechanismGainTarget } from '../../tuning/GainEditor';
import { TimeChart, type ChartSeries } from '../../widgets/basic/TimeChart';
import { atSpeedBands, flywheelResponse, mechanismResponse } from '../../widgets/basic/graphPresets';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { useElementSize } from '../../lib/canvas';
import { SERIES_COLORS } from '../../lib/theme';
import { listText } from '../../lib/text';
import { ScatterFit } from '../../tuning/ScatterFit';
import type { LineFit } from '../../tuning/characterize/fit';
import { Icon } from '../../components/icons';
import {
  GAIN_KEYS,
  MECHANISM_TYPE_LABELS,
  isPositionType,
  type GainKey,
  type KineticMechanism,
  type MechSetpoint,
} from '../../mechanisms/types';
import {
  STARTING_POINT_NOTE,
  feedforwardForm,
  gainLabel,
  gainUnits,
  presentHoldProbe,
  profileSuggestionText,
  recipeFor,
} from '../../mechanisms/recipes';
import { suggestProfile } from '../../mechanisms/validate';
import { mechanismClassName } from '../../mechanisms/codegen';
import {
  NUDGE_POWER_CAP,
  TEST_POWER_CAP,
  defaultStepPair,
  ksFromNudge,
  kvFromStep,
  rampKa,
  rampPoints,
  readChecks,
  readHoldProbe,
  readSetpointSteps,
  testParams,
} from '../../mechanisms/mechanismStore';
import { Issues } from './DevicesStep';
import { CheckList } from './CheckStep';
import { NumberField, TestCard, Verdict, cardKey, useCardRun, useMechTestGate, useOpenDefault, type CardRun, type MechStepProps } from './TestCard';
import { useRunBusy } from '../../tuning/runSettings';
import { CharacterizePanel } from './CharacterizePanel';
import { FlywheelTools } from './FlywheelTools';

const CATALOG = parseMotorCatalog(catalogJson);
const fmt = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? '—' : String(Number(x.toPrecision(d))));
const nowIso = () => new Date().toISOString();
const spins = (k: KineticMechanism) => k.type === 'flywheel' || k.type === 'roller';
/** Ticks per unit the tests can use (1 for ticks), or null. */
const tpuOf = (k: KineticMechanism) => (k.units === 'ticks' ? 1 : k.ticksPerUnit && k.ticksPerUnit > 0 ? k.ticksPerUnit : null);

export function TuneStep(p: MechStepProps) {
  const k = p.kinetic;
  const recipe = recipeFor(k.type);
  let body: ReactNode;
  if (k.type === 'servo') body = <ServoPositions {...p} />;
  else if (k.type === 'roller') body = <RollerTune {...p} />;
  else if (k.type === 'flywheel') body = <FlywheelTune {...p} />;
  else body = <PositionTune {...p} />;
  const form = k.type === 'servo' || k.type === 'roller' ? null : feedforwardForm(k.gains.gravity);
  return (
    <div className="mx-step-body" data-mech-body="tune">
      <div className="mx-body-head">
        <h2 className="mx-body-title">Tune</h2>
        <p className="mx-body-hint">{recipe.summary}</p>
      </div>
      {form && (
        <div className="mx-callout">
          <Icon name="info" size={16} />
          <div className="mx-callout-body">
            <p>
              <strong>{FEEDFORWARD_ACTION}</strong> {FEEDFORWARD_WHERE}
            </p>
            <details className="mx-howto" data-mech-howto>
              <summary>How it works</summary>
              <p>
                <strong>{form.label}:</strong> <span className="mono">{form.formula}</span>. {form.note}
              </p>
            </details>
          </div>
        </div>
      )}
      {body}
      <div className="mx-actions mx-actions-end">{p.footer}</div>
    </div>
  );
}

/** The Tune step's first line (SOLO-TESTING-SPEC §4.4.8): the action first; the formula is under "How it works". */
export const FEEDFORWARD_ACTION = 'Find the feedforward: 3 short runs, about 30 s.';
export const FEEDFORWARD_WHERE = 'They are under Measure automatically below.';

/** Plain names before the symbol for the feedforward gains ("Holds against gravity (kG)"); the others keep the symbol. */
const GAIN_PLAIN: Partial<Record<GainKey, string>> = {
  kG: 'Holds against gravity',
  kS: 'Gets it moving',
  kV: 'Speed',
  kA: 'Acceleration',
};
export function plainGainLabel(g: GainKey, type: KineticMechanism['type']): string {
  const plain = GAIN_PLAIN[g];
  // an arm's "kG (kCos)" reads "kG, kCos" inside the parentheses
  return plain ? `${plain} (${gainLabel(g, type).replace(/ \((\w+)\)$/, ', $1')})` : gainLabel(g, type);
}

/** The recipe card's sentence for a card id (recipes.ts), so the cards say what the recipe says. */
const recipeText = (k: KineticMechanism, id: string, fallback: string) => recipeFor(k.type).cards.find((c) => c.id === id)?.text ?? fallback;

// ------------------------------------------------------------------------------------------------ live gains

/** True while the robot's tuning session takes mechanism gains (connected, Mechanism Tuning in INIT or running). */
function useGainsReady(): boolean {
  const gate = useMechTestGate(false, true);
  const accepts = useRobot((s) => !!s.hello?.features?.tuning?.includes('mechanism'));
  return !gate && accepts;
}

/**
 * Keeps the robot's tuning session holding the project's gains: all of them each time it becomes ready (an INIT starts a
 * fresh session at zero), then any gain the project changes (a probe, a fit, or a typed value), so the live rows and the
 * next run use what the project holds.  `mark` records a value the gain row has just sent itself.
 */
function useLoadedGains(name: string, k: KineticMechanism, ready: boolean): { loaded: boolean; mark(g: GainKey, v: number): void } {
  const [loaded, setLoaded] = useState(false);
  const onRobot = useRef<{ name: string; gains: Partial<Record<GainKey, number>> }>({ name, gains: {} });
  if (onRobot.current.name !== name) onRobot.current = { name, gains: {} };
  const sig = GAIN_KEYS.map((g) => k.gains[g]).join('|');
  useEffect(() => {
    if (!ready) {
      onRobot.current = { name, gains: {} };
      setLoaded(false);
      return;
    }
    const todo = GAIN_KEYS.filter((g) => onRobot.current.gains[g] !== k.gains[g]);
    if (!todo.length) {
      setLoaded(true);
      return;
    }
    let cancelled = false;
    void (async () => {
      for (const g of todo) {
        const target = mechanismGainTarget(name, g, { min: 0 });
        try {
          const r = await testSession.apply(target, k.gains[g], 'mechanism');
          if (!r.error) {
            onRobot.current.gains[g] = k.gains[g];
            await testSession.read(target, 'mechanism');
          }
        } catch {
          /* the row shows why it has no value */
        }
      }
      if (!cancelled) setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, name, sig]);
  return {
    loaded,
    mark: (g, v) => {
      onRobot.current.gains[g] = v;
    },
  };
}

function LiveGains({ name, kinetic: k, session, dispatch, gains, title }: Pick<MechStepProps, 'name' | 'kinetic' | 'session' | 'dispatch'> & { gains: GainKey[]; title: string }) {
  const id = useId();
  const ready = useGainsReady();
  const { loaded, mark } = useLoadedGains(name, k, ready);
  const readyNow = useRef(ready);
  readyNow.current = ready;
  const sent = (gain: GainKey, v: number) => {
    // cut off by the end of the OpMode: the next INIT loads it
    if (readyNow.current) mark(gain, v);
    dispatch({ type: 'appliedOnRobot', name, gain, value: v });
    dispatch({ type: 'setGains', name, at: nowIso(), gains: { [gain]: v } });
  };
  return (
    <section className="mx-card" aria-labelledby={`${id}-gains`} data-mech-gains>
      <h3 id={`${id}-gains`} className="mx-card-title">
        {title}
      </h3>
      <p className="mx-note">
        <span>{STARTING_POINT_NOTE} A change goes to the robot at once and is read back; Save writes it to your code.</span>
      </p>
      {ready && loaded ? (
        <div className="mx-gains">
          {gains.map((g) => (
            <GainEditor
              key={g}
              source={{ kind: 'test', target: mechanismGainTarget(name, g, { min: 0 }), gain: gainLabel(g, k.type), keep: true }}
              quick="pid"
              label={plainGainLabel(g, k.type)}
              units={gainUnits(g, k.units, k.type)}
              powerAt12V
              unsaved={session.applied[g] !== undefined}
              initial={k.gains[g]}
              onSent={(_key, v) => sent(g, v)}
            />
          ))}
        </div>
      ) : (
        <>
          <dl className="mx-facts">
            {gains.map((g) => (
              <div key={g}>
                <dt>{plainGainLabel(g, k.type)}</dt>
                <dd className="mono">
                  {fmt(k.gains[g], 4)} {gainUnits(g, k.units, k.type)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mx-note">
            <span>{ready ? 'Loading the gains into the robot…' : 'INIT Kinetic Mechanism Tuning (Safety card) to change these live.'}</span>
          </p>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ setpoint runs

function StepsTable({ run, units }: { run: CardRun; units: string }) {
  const steps = readSetpointSteps(run.values);
  if (!steps.length) return null;
  return (
    <div className="mx-table-wrap">
      <table className="mx-table">
        <caption className="mx-table-caption">Each move</caption>
        <thead>
          <tr>
            <th scope="col">Target ({units})</th>
            <th scope="col">Time to target</th>
            <th scope="col">Overshoot</th>
            <th scope="col">Final error</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s, i) => (
            <tr key={i}>
              <th scope="row" className="mono">
                {fmt(s.setpoint, 4)}
              </th>
              <td>{s.reached ? `${fmt(s.timeToTarget, 3)} s` : 'Not reached'}</td>
              <td className="mono">{fmt(s.overshoot, 3)}</td>
              <td className="mono">{fmt(s.finalError, 3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const RESPONSE_GRAPH_H = 180;

/**
 * The live graph of a run: the mechanismResponse preset (a lift, arm, or turret) or the flywheelResponse preset with
 * its at-speed band (a flywheel or roller), for the mechanism group a running KineticMechanismControl publishes (the
 * mechanism's name).  Every line is found by role (graphPresets.ts); the setpoint is dashed and stepped, applied volts
 * are on the right axis, and the legend names each line (with "R" for the right axis), so no line is told by color
 * alone.
 */
function PresetResponseGraph({ name, kinetic: k }: { name: string; kinetic: KineticMechanism }) {
  const topics = useRobot((s) => s.topics);
  const fly = spins(k);
  const preset = useMemo(() => {
    if (!fly) return { cfg: mechanismResponse(topics, name), band: null };
    const cfg = flywheelResponse(topics, name);
    return { cfg, band: cfg.band };
  }, [topics, name, fly]);
  const target = useThrottledTopic(preset.band?.topic || undefined);
  const bands = preset.band ? atSpeedBands(target, preset.band) : undefined;
  const [ref, size] = useElementSize<HTMLDivElement>();
  const units = fly ? `${k.units}/s` : k.units;
  const series: ChartSeries[] = preset.cfg.series.map((s, i) => ({ ...s, color: `var(--series-${(i % 8) + 1}, ${SERIES_COLORS[i % SERIES_COLORS.length]})` }));
  if (!series.length) {
    return (
      <div className="mx-graph" data-mech-graph="waiting">
        <p className="mx-note">
          <span>The graph shows once the robot sends the measured value of {name} (Kinetic.mechanism).</span>
        </p>
      </div>
    );
  }
  const split = series.some((s) => s.axis === 'right') && series.some((s) => s.axis !== 'right');
  const names = (right: boolean) => listText(series.filter((s) => (s.axis === 'right') === right).map((s) => s.label ?? s.topic));
  const label = `${names(false)} (${units})${split ? `, with ${names(true).toLowerCase()} on the right axis` : ''}${
    bands?.length ? `, and the ±${Math.round((preset.band?.frac ?? 0) * 100)}% at-speed band` : ''
  }, over the last ${preset.cfg.windowSec} seconds`;
  return (
    <div className="mx-graph" data-mech-graph>
      <div className="bw-legend">
        <ul className="bw-legend-chips" aria-label="Lines" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {series.map((s) => (
            <li key={s.topic} className="bw-legend-chip" title={`${s.label}: ${s.topic}${split && s.axis === 'right' ? ', right axis' : ''}`}>
              <span
                className={s.dashed ? 'bw-swatch dashed' : 'bw-swatch'}
                style={{ background: s.dashed ? `linear-gradient(90deg, ${s.color} 0 4px, transparent 4px 7px, ${s.color} 7px)` : s.color }}
              />
              <span>{s.label}</span>
              {split && s.axis === 'right' && (
                <span className="bw-legend-axis">
                  <span aria-hidden>R</span>
                  <span className="sr-only">right axis</span>
                </span>
              )}
            </li>
          ))}
          {!!bands?.length && (
            <li className="bw-legend-chip">
              <span className="bw-swatch" style={{ background: 'var(--go-soft)', border: '1px solid var(--go)', borderRadius: 2 }} />
              <span>At-speed band</span>
            </li>
          )}
        </ul>
      </div>
      <div ref={ref} style={{ height: RESPONSE_GRAPH_H, minWidth: 0 }}>
        {size.width > 0 && (
          <TimeChart
            series={series}
            width={size.width}
            height={RESPONSE_GRAPH_H}
            windowSec={preset.cfg.windowSec}
            zeroLine={preset.cfg.zeroLine}
            rightLabel={preset.cfg.rightLabel}
            bands={bands}
            ariaLabel={`Graph of ${label}`}
          />
        )}
      </div>
    </div>
  );
}

function StepRunCard({ name, kinetic: k, onBlocks, title, summary, done }: Pick<MechStepProps, 'name' | 'kinetic' | 'onBlocks'> & { title: string; summary: string; done?: boolean }) {
  const key = cardKey(name, 'steps');
  const pair = defaultStepPair(k);
  const position = isPositionType(k.type);
  const units = spins(k) ? `${k.units}/s` : k.units;
  const range = position && k.limits ? { min: k.limits.min, max: k.limits.max } : { min: -1e6, max: 1e6 };
  const why = !tpuOf(k)
    ? position
      ? 'Calibrate first: the moves are in ' + k.units + '.'
      : 'Type the encoder ticks per wheel turn above first.'
    : position && !k.limits
      ? 'Set the soft limits in Calibrate first.'
      : !pair
        ? 'Set the soft limits first.'
        : null;
  return (
    <TestCard
      cardKey={key}
      id="steps"
      title={title}
      summary={summary}
      test="SETPOINT_RUN"
      mechanism={name}
      kinetic={k}
      powered
      what={`The ${MECHANISM_TYPE_LABELS[k.type].toLowerCase()} under closed-loop control with the live gains.`}
      howFar={position ? 'Between the two positions, inside the soft limits.' : 'Up to the two speeds.'}
      cap={TEST_POWER_CAP}
      onBlocks={onBlocks}
      startLabel="Step"
      blockedReason={why}
      inputs={[
        { key: 'a', label: position ? 'First position' : 'First speed', unit: units, default: pair?.[0] ?? 0, min: range.min, max: range.max },
        { key: 'b', label: position ? 'Second position' : 'Second speed', unit: units, default: pair?.[1] ?? 0, min: range.min, max: range.max },
        { key: 'holdS', label: 'Hold at each', unit: 's', default: 1, min: 0.2, max: 10, step: 0.1 },
      ]}
      params={(v) => testParams(name, k, { setpoints: [v.a, v.b, v.a], holdS: v.holdS })}
      setup={<p className="mx-note"><span>Change a gain between runs and watch the graph: setpoint dashed, measured solid.</span></p>}
      liveGraph={<PresetResponseGraph name={name} kinetic={k} />}
      result={(run) => <StepsTable run={run} units={units} />}
      done={done}
    />
  );
}

// ------------------------------------------------------------------------------------------------ profile and setpoints

function ProfileCard({ name, kinetic: k, issues, dispatch }: Pick<MechStepProps, 'name' | 'kinetic' | 'issues' | 'dispatch'>) {
  const id = useId();
  const s = suggestProfile(k);
  const p = k.profile;
  const set = (patch: Partial<{ maxVelocity: number; maxAcceleration: number }>) => {
    const base = p ?? { maxVelocity: s?.maxVelocity ?? 1, maxAcceleration: s?.maxAcceleration ?? (s ? s.maxVelocity * 2 : 1) };
    dispatch({ type: 'edit', name, at: nowIso(), patch: { profile: { ...base, ...patch } } });
  };
  return (
    <section className="mx-card" aria-labelledby={`${id}-profile`} data-mech-profile>
      <h3 id={`${id}-profile`} className="mx-card-title">
        Motion profile <span className="mx-optional">(optional)</span>
      </h3>
      <p className="mx-note">
        <span>
          {recipeText(k, 'profile', 'Limit how fast it moves between setpoints.')} {profileSuggestionText(k)}
        </span>
      </p>
      <div className="mx-form-grid">
        <NumberField label="Max velocity" unit={`${k.units}/s`} min={0} value={p?.maxVelocity ?? null} onCommit={(v) => (v == null ? dispatch({ type: 'edit', name, at: nowIso(), patch: { profile: null } }) : set({ maxVelocity: v }))} data="profile-v" />
        <NumberField label="Max acceleration" unit={`${k.units}/s²`} min={0} value={p?.maxAcceleration ?? null} onCommit={(v) => v != null && set({ maxAcceleration: v })} data="profile-a" />
      </div>
      {s && (
        <div className="mx-actions">
          <button type="button" className="btn small" onClick={() => set({ maxVelocity: s.maxVelocity, ...(s.maxAcceleration != null ? { maxAcceleration: s.maxAcceleration } : {}) })}>
            Use the suggestion
          </button>
        </div>
      )}
      <Issues list={issues.filter((i) => i.field === 'profile')} />
    </section>
  );
}

const SETPOINT_NAME = /[^A-Z0-9_]/g;

function SetpointsCard({
  name,
  kinetic: k,
  issues,
  dispatch,
  onEndGesture,
  onBlocks,
  runnable,
}: Pick<MechStepProps, 'name' | 'kinetic' | 'issues' | 'dispatch' | 'onEndGesture' | 'onBlocks'> & { runnable: boolean }) {
  const id = useId();
  const servo = k.type === 'servo';
  const units = servo ? 'position, 0 to 1' : spins(k) ? `${k.units}/s` : k.units;
  const list = k.setpoints;
  const write = (setpoints: MechSetpoint[], gesture?: string) =>
    dispatch({ type: 'edit', name, at: nowIso(), patch: { setpoints } }, gesture ? `mech:${name}:${gesture}` : undefined);
  const add = () => {
    const taken = new Set(list.map((s) => s.name));
    let n = list.length + 1;
    while (taken.has(`POSITION_${n}`)) n++;
    const mid = servo ? ((k.servoRange?.min ?? 0) + (k.servoRange?.max ?? 1)) / 2 : isPositionType(k.type) && k.limits ? (k.limits.min + k.limits.max) / 2 : 0;
    write([...list, { name: servo ? `POSITION_${n}` : `SETPOINT_${n}`, value: Number(mid.toPrecision(3)) }]);
  };
  const runKey = cardKey(name, 'setpoint');
  const [pick, setPick] = useState(0);
  const runBusy = useRunBusy();
  const chosen = list[Math.min(pick, list.length - 1)];
  const run = useCardRun(runKey);
  // A setpoint that reached its target counts as run this session (Save warns about the others).
  useEffect(() => {
    const sp = run?.params?.setpointName;
    if (!run?.ok || typeof sp !== 'string') return;
    if (readSetpointSteps(run.values).every((s) => s.reached)) dispatch({ type: 'setpointRun', name, setpoint: sp });
  }, [run, dispatch, name]);

  return (
    <section className="mx-card" aria-labelledby={`${id}-sp`} data-mech-setpoints>
      <h3 id={`${id}-sp`} className="mx-card-title">
        {servo ? 'Named positions' : spins(k) ? 'Speeds' : 'Setpoints'}
      </h3>
      <p className="mx-note">
        <span>{recipeText(k, servo ? 'positions' : 'setpoints', 'Name each position your code uses.')} Names are capital letters, digits, and underscores (for example HIGH).</span>
      </p>
      {list.length === 0 && <p className="mx-empty">None yet.</p>}
      <ul className="mx-setpoints">
        {list.map((s, i) => (
          <li key={i} className="mx-setpoint">
            <label className="mx-field mx-field-grow">
              <span>Name</span>
              <input
                className="input small mono"
                value={s.name}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => write(list.map((x, j) => (j === i ? { ...x, name: e.target.value.toUpperCase().replace(/\s+/g, '_').replace(SETPOINT_NAME, '') } : x)), `setpoint-${i}-name`)}
                onBlur={onEndGesture}
                data-mech-setpoint-name={i}
              />
            </label>
            <NumberField
              label="Value"
              unit={units}
              value={s.value}
              onCommit={(v) => v != null && write(list.map((x, j) => (j === i ? { ...x, value: v } : x)))}
              data={`setpoint-${i}`}
            />
            <button type="button" className="btn ghost small mx-remove" onClick={() => write(list.filter((_, j) => j !== i))} aria-label={`Remove ${s.name || `setpoint ${i + 1}`}`}>
              <Icon name="trash" size={14} /> Remove
            </button>
          </li>
        ))}
      </ul>
      <div className="mx-actions">
        <button type="button" className="btn small" onClick={add} data-mech-add-setpoint>
          <Icon name="plus" size={14} /> Add {servo ? 'a position' : spins(k) ? 'a speed' : 'a setpoint'}
        </button>
      </div>
      <Issues list={issues.filter((i) => i.field.startsWith('setpoints'))} />
      {runnable && list.length > 0 && chosen && (
        <TestCard
          cardKey={runKey}
          id="setpoint"
          title={`Run ${chosen.name || 'a setpoint'}`}
          summary="Moves to one setpoint with the live gains and holds it for a second."
          test="SETPOINT_RUN"
          mechanism={name}
          kinetic={k}
          powered
          what={`The ${MECHANISM_TYPE_LABELS[k.type].toLowerCase()}, to ${chosen.name || 'the setpoint'}.`}
          howFar={`To ${fmt(chosen.value, 4)} ${units}.`}
          cap={TEST_POWER_CAP}
          onBlocks={onBlocks}
          startLabel={`Run ${chosen.name || 'it'}`}
          blockedReason={!tpuOf(k) ? 'Calibrate first.' : isPositionType(k.type) && !k.limits ? 'Set the soft limits in Calibrate first.' : null}
          params={() => ({ ...testParams(name, k, { setpoints: [chosen.value], holdS: 1 }), setpointName: chosen.name })}
          liveGraph={<PresetResponseGraph name={name} kinetic={k} />}
          result={(r) => <StepsTable run={r} units={units} />}
        >
          <label className="mx-field">
            <span>Setpoint</span>
            <select className="select small" value={Math.min(pick, list.length - 1)} disabled={runBusy} onChange={(e) => setPick(Number(e.target.value))} data-mech-pick-setpoint>
              {list.map((s, i) => (
                <option key={i} value={i}>
                  {s.name || `Setpoint ${i + 1}`} ({fmt(s.value, 4)})
                </option>
              ))}
            </select>
          </label>
        </TestCard>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ lift, arm, turret

function PositionTune(p: MechStepProps) {
  const { name, kinetic: k, onBlocks, dispatch } = p;
  const keys = { probe: cardKey(name, 'probe'), stepV: cardKey(name, 'stepV'), ks: cardKey(name, 'ks'), steps: cardKey(name, 'steps') };
  const gravity = (k.type === 'lift' || k.type === 'arm') && k.gains.gravity !== 'NONE';
  const label = MECHANISM_TYPE_LABELS[k.type].toLowerCase();
  const noCal = !k.calibration || !tpuOf(k) ? `Calibrate first (the zero and ${k.type === 'turret' ? 'far end' : 'top'} marks, and the travel).` : !k.limits ? 'Set the soft limits in Calibrate first.' : null;
  const needsHorizontal = k.type === 'arm' && k.gains.gravity === 'COSINE' && k.calibration?.horizontalTicks == null ? 'Mark horizontal in Calibrate first.' : null;
  const [repeat, setRepeat] = useState(true);
  const runBusy = useRunBusy();
  const [dir, setDir] = useState<1 | -1>(1);
  const probeRun = useCardRun(keys.probe);
  // The first card to do opens when the step opens; a finished run keeps its card open so its result stays in view.
  const [first] = useState(() => (gravity && !probeRun ? keys.probe : k.type === 'turret' ? keys.ks : keys.steps));
  useOpenDefault([first]);
  const gains: GainKey[] = gravity ? ['kG', 'kS', 'kV', 'kP', 'kD', 'kI'] : ['kS', 'kV', 'kP', 'kD', 'kI'];

  return (
    <>
      {gravity ? (
        <>
          <TestCard
            cardKey={keys.probe}
            id="probe"
            title="1. Hold probe (kG and kS)"
            summary={recipeText(k, 'holdProbe', 'Finds the volts that hold it against gravity.')}
            test="HOLD_PROBE"
            mechanism={name}
            kinetic={k}
            powered
            what={`The ${label}, slowly, to ${k.type === 'arm' ? 'near horizontal' : 'mid-travel'}${repeat ? ', then 25% and 75% of the travel' : ''}.`}
            howFar="Small moves around each probe point, inside the soft limits."
            cap={TEST_POWER_CAP}
            onBlocks={onBlocks}
            blockedReason={noCal ?? needsHorizontal}
            inputs={[{ key: 'voltsPerS', label: 'Volts per second', default: 1, min: 0.25, max: 3, step: 0.05 }]}
            params={(v) => testParams(name, k, { voltsPerS: v.voltsPerS, repeat })}
            result={(run) => <ProbeResult run={run} {...p} />}
            done={k.gains.source === 'holdProbe' || k.gains.kG > 0}
          >
            <label className="mx-check">
              <input type="checkbox" checked={repeat} disabled={runBusy} onChange={(e) => setRepeat(e.target.checked)} />
              <span>Repeat at 25% and 75% of the travel (finds a spring or surgical tubing)</span>
            </label>
          </TestCard>
          <TestCard
            cardKey={keys.stepV}
            id="stepV"
            title="Optional: step (kV)"
            summary="A short push at constant volts; the top speed gives a rough kV."
            test="STEP"
            mechanism={name}
            kinetic={k}
            powered
            what={`The ${label}, ${dir > 0 ? 'up' : 'down'}, at constant volts for a moment.`}
            howFar="Kinetic lowers the volts so it travels less than 40% of the way to the soft limit, and stops near the limit."
            cap={TEST_POWER_CAP}
            onBlocks={onBlocks}
            blockedReason={noCal}
            inputs={[
              { key: 'volts', label: 'Volts', unit: 'V', default: 2, min: 0.5, max: 4, step: 0.1 },
              { key: 'durationS', label: 'Duration', unit: 's', default: 1, min: 0.1, max: 3, step: 0.1 },
            ]}
            params={(v) => testParams(name, k, { volts: v.volts, durationS: v.durationS, direction: dir })}
            result={(run) => <StepKv run={run} {...p} />}
          >
            <DirectionChoice dir={dir} setDir={setDir} up="Up" down="Down" />
          </TestCard>
        </>
      ) : (
        <TestCard
          cardKey={keys.ks}
          id="ks"
          title="1. Static friction (kS)"
          summary={recipeText(k, 'kS', 'The volts where it just starts to move.')}
          test="NUDGE"
          mechanism={name}
          kinetic={k}
          powered
          what={`The ${label}, a little, ${dir > 0 ? 'forward' : 'backward'}.`}
          howFar="A few ticks: at most 5% of the travel."
          cap={NUDGE_POWER_CAP}
          onBlocks={onBlocks}
          blockedReason={noCal}
          params={() => testParams(name, k, { sequence: 'together', direction: dir }, NUDGE_POWER_CAP)}
          result={(run) => <NudgeKs run={run} {...p} />}
          done={k.gains.kS > 0}
        >
          <DirectionChoice dir={dir} setDir={setDir} up="Forward" down="Backward" />
        </TestCard>
      )}

      <CharacterizePanel name={name} kinetic={k} onBlocks={onBlocks} dispatch={dispatch} blockedReason={noCal ?? needsHorizontal} />
      <LiveGains name={name} kinetic={k} session={p.session} dispatch={dispatch} gains={gains} title="2. Live gains" />
      <StepRunCard
        name={name}
        kinetic={k}
        onBlocks={onBlocks}
        title="3. Step between two positions (kP, then kD)"
        summary={`${recipeText(k, 'kP', 'Raise kP until it overshoots.')} ${recipeText(k, 'kD', 'Add kD to stop the overshoot.')}`}
        done={k.gains.kP > 0}
      />
      <ProfileCard {...p} />
      <SetpointsCard {...p} runnable />
    </>
  );
}

function DirectionChoice({ dir, setDir, up, down }: { dir: 1 | -1; setDir(d: 1 | -1): void; up: string; down: string }) {
  const id = useId();
  // a countdown or a run under way keeps the direction it started with (SOLO-TESTING-SPEC §2.4)
  const busy = useRunBusy();
  return (
    <fieldset className="mx-inline-choice" disabled={busy}>
      <legend>Direction</legend>
      <label className="mx-check">
        <input type="radio" name={`${id}-dir`} checked={dir > 0} onChange={() => setDir(1)} />
        <span>{up}</span>
      </label>
      <label className="mx-check">
        <input type="radio" name={`${id}-dir`} checked={dir < 0} onChange={() => setDir(-1)} />
        <span>{down}</span>
      </label>
    </fieldset>
  );
}

/** What a result would change in the code when saved. */
function CodeChange({ name, gains }: { name: string; gains: string[] }) {
  return (
    <p className="mx-note">
      <span>
        Save writes {gains.join(' and ')} into <span className="mono">{mechanismClassName(name)}.java</span>.
      </span>
    </p>
  );
}

function ProbeResult({ run, name, kinetic: k, dispatch }: { run: CardRun } & Pick<MechStepProps, 'name' | 'kinetic' | 'dispatch'>) {
  const r = readHoldProbe(run.values);
  if (!r) return <p className="mx-note"><span>The probe did not measure a value. Check that the mechanism moves freely, then run it again.</span></p>;
  const pres = presentHoldProbe(r, k.type);
  const same = Math.abs(k.gains.kG - r.kG) < 1e-9 && Math.abs(k.gains.kS - r.kS) < 1e-9;
  return (
    <div className="mx-test-out" data-mech-probe-result>
      <dl className="mx-facts">
        {pres.values.map((v) => (
          <div key={v.gain}>
            <dt>{v.label}</dt>
            <dd className="mono">
              {fmt(v.volts, 3)} V (= {fmt(v.powerAt12V, 3)} power at 12 V)
            </dd>
          </div>
        ))}
      </dl>
      <ul className="mx-verdicts">
        {pres.verdicts.map((v, i) => (
          <Verdict key={i} level={v.level === 'ok' ? 'ok' : 'warn'}>
            {v.text}
            {v.fix ? ` ${v.fix}` : ''}
          </Verdict>
        ))}
      </ul>
      <p className="mx-note">
        <span>{pres.note}</span>
      </p>
      <CodeChange name={name} gains={['kG', 'kS']} />
      <div className="mx-actions">
        <button type="button" className="btn primary small" disabled={same} onClick={() => dispatch({ type: 'applyHoldProbe', name, at: nowIso(), result: r })} data-mech-use-probe>
          <Icon name="check" size={14} /> {same ? 'In use' : 'Use these values'}
        </button>
      </div>
    </div>
  );
}

function StepKv({ run, name, kinetic: k, dispatch }: { run: CardRun } & Pick<MechStepProps, 'name' | 'kinetic' | 'dispatch'>) {
  const kv = kvFromStep(run.values, k);
  const tpu = tpuOf(k);
  const peak = typeof run.values?.peakTps === 'number' && tpu ? (run.values.peakTps as number) / tpu : null;
  return (
    <div className="mx-test-out">
      <dl className="mx-facts">
        <div>
          <dt>Volts held</dt>
          <dd className="mono">{fmt(run.values?.volts as number)} V{run.values?.reduced === true ? ' (lowered to stay clear of the limit)' : ''}</dd>
        </div>
        <div>
          <dt>Top speed</dt>
          <dd className="mono">{peak == null ? '—' : `${fmt(peak)} ${k.units}/s`}</dd>
        </div>
        <div>
          <dt>kV (rough)</dt>
          <dd className="mono">{kv == null ? '—' : `${fmt(kv, 3)} ${gainUnits('kV', k.units)}`}</dd>
        </div>
      </dl>
      {kv == null ? (
        <p className="mx-note"><span>It did not get up to speed: run the hold probe first (kS and kG are subtracted), or step with more volts.</span></p>
      ) : (
        <>
          <CodeChange name={name} gains={['kV']} />
          <div className="mx-actions">
            <button type="button" className="btn small" onClick={() => dispatch({ type: 'setGains', name, at: nowIso(), gains: { kV: Number(kv.toPrecision(3)), source: 'fit' } })}>
              Use kV
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function NudgeKs({ run, name, kinetic: k, dispatch }: { run: CardRun } & Pick<MechStepProps, 'name' | 'kinetic' | 'dispatch'>) {
  const ks = ksFromNudge(run.values);
  return (
    <div className="mx-test-out">
      <dl className="mx-facts">
        <div>
          <dt>kS</dt>
          <dd className="mono">{ks == null ? '—' : `${fmt(ks, 3)} V (= ${fmt(ks / 12, 3)} power at 12 V)`}</dd>
        </div>
      </dl>
      {ks == null ? (
        <p className="mx-note"><span>It did not move. Check it turns freely by hand, then nudge again.</span></p>
      ) : (
        <>
          <p className="mx-note"><span>{STARTING_POINT_NOTE}</span></p>
          <CodeChange name={name} gains={['kS']} />
          <div className="mx-actions">
            <button type="button" className="btn primary small" onClick={() => dispatch({ type: 'setGains', name, at: nowIso(), gains: { kS: Number(ks.toPrecision(3)), source: 'tuned' } })}>
              <Icon name="check" size={14} /> Use kS
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ flywheel

function FlywheelTune(p: MechStepProps) {
  const { name, kinetic: k, onBlocks, dispatch } = p;
  const id = useId();
  const keys = { ramp: cardKey(name, 'ramp'), steps: cardKey(name, 'steps') };
  const ramp = useCardRun(keys.ramp);
  const [first] = useState(() => (ramp ? keys.steps : keys.ramp));
  useOpenDefault([first]);
  const tpu = tpuOf(k);
  const catalogTicks = useMemo(() => {
    const ph = k.physics;
    const counts = ph.motor ? motorById(CATALOG, ph.motor)?.encoderCountsPerRev : ph.motorOther?.encoderCountsPerRev;
    return counts && counts > 0 ? counts * (ph.gearing > 0 ? ph.gearing : 1) : null;
  }, [k.physics]);
  return (
    <>
      {k.units !== 'ticks' && (
        <section className="mx-card" aria-labelledby={`${id}-tpu`}>
          <h3 id={`${id}-tpu`} className="mx-card-title">
            Encoder ticks per wheel turn
          </h3>
          <p className="mx-note">
            <span>Speeds are in {k.units === 'rev' ? 'turns' : k.units} per second, so Kinetic needs the encoder ticks for one turn of the wheel.</span>
          </p>
          <div className="mx-form-grid">
            <NumberField label="Ticks per wheel turn" min={0} value={k.ticksPerUnit} onCommit={(v) => dispatch({ type: 'edit', name, at: nowIso(), patch: { ticksPerUnit: v != null && v > 0 ? v : null } })} data="flywheel-tpu" />
          </div>
          {catalogTicks != null && (
            <div className="mx-actions">
              <button type="button" className="btn small" onClick={() => dispatch({ type: 'edit', name, at: nowIso(), patch: { ticksPerUnit: Number(catalogTicks.toPrecision(6)) } })}>
                Use the motor model ({fmt(catalogTicks, 5)})
              </button>
            </div>
          )}
        </section>
      )}
      <TestCard
        cardKey={keys.ramp}
        id="ramp"
        title="1. Ramp (kS and kV)"
        summary={recipeText(k, 'ramp', 'A slow volts ramp; a line through speed against volts gives kS and kV.')}
        test="RAMP"
        mechanism={name}
        kinetic={k}
        powered
        what="The wheel spins up slowly, coasts, then the same in reverse."
        howFar={`Up to the power cap (${Math.round(TEST_POWER_CAP * 100)}%).`}
        cap={TEST_POWER_CAP}
        onBlocks={onBlocks}
        blockedReason={k.motors.length ? (tpu ? null : 'Type the encoder ticks per wheel turn first.') : 'Add the motors in Devices first.'}
        inputs={[{ key: 'voltsPerS', label: 'Ramp rate', unit: 'V/s', default: 1.5, min: 0.25, max: 4, step: 0.05 }]}
        params={(v) => testParams(name, k, { voltsPerS: v.voltsPerS, reverse: true })}
        setup={<p className="mx-note"><span>Keep hands and game pieces clear of the wheel.</span></p>}
        result={(run) => <RampFit run={run} {...p} />}
        done={k.gains.source === 'fit' || k.gains.kV > 0}
      />
      <CharacterizePanel
        name={name}
        kinetic={k}
        onBlocks={onBlocks}
        dispatch={dispatch}
        blockedReason={k.motors.length ? (tpu ? null : 'Type the encoder ticks per wheel turn first.') : 'Add the motors in Devices first.'}
      />
      <LiveGains name={name} kinetic={k} session={p.session} dispatch={dispatch} gains={['kS', 'kV', 'kP']} title="2. Live gains" />
      <StepRunCard
        name={name}
        kinetic={k}
        onBlocks={onBlocks}
        title="3. Speed steps (kP)"
        summary={recipeText(k, 'kP', 'Raise kP until the speed recovers quickly.')}
        done={k.gains.kP > 0}
      />
      <SetpointsCard {...p} runnable />
      <FlywheelTools {...p} />
    </>
  );
}

function RampFit({ run, name, kinetic: k, dispatch }: { run: CardRun } & Pick<MechStepProps, 'name' | 'kinetic' | 'dispatch'>) {
  const tpu = tpuOf(k) ?? 1;
  // the wheel accelerates all through the ramp: without kA the line would start at kS + kA·rate/kV, not kS
  const kA = useMemo(() => rampKa(run.columns, run.rows, tpu), [run.columns, run.rows, tpu]);
  const pts = useMemo(() => rampPoints(run.columns, run.rows, tpu, 1, 0, kA ?? 0), [run.columns, run.rows, tpu, kA]);
  const [fit, setFit] = useState<LineFit | null>(null);
  if (pts.x.length < 5) return <p className="mx-note"><span>Too few moving samples to fit. Run the ramp again; check that the wheel spins freely.</span></p>;
  const ks = fit?.ok ? fit.intercept : NaN;
  const kv = fit?.ok ? fit.slope : NaN;
  const usable = Number.isFinite(kv) && kv > 0 && Number.isFinite(ks);
  return (
    <div className="mx-test-out">
      <ScatterFit x={pts.x} y={pts.y} xLabel={`Speed (${k.units}/s)`} yLabel="Volts" slopeLabel="kV" interceptLabel="kS" onFit={(f) => setFit(f)} />
      {kA != null && (
        <p className="mx-note">
          <span>{`Each point leaves out the volts that sped the wheel up (kA ${fmt(kA, 3)} ${gainUnits('kA', k.units)}), so the line starts at kS.`}</span>
        </p>
      )}
      {usable ? (
        <>
          <dl className="mx-facts">
            <div>
              <dt>kS</dt>
              <dd className="mono">{fmt(Math.max(0, ks), 3)} V</dd>
            </div>
            <div>
              <dt>kV</dt>
              <dd className="mono">
                {fmt(kv, 3)} {gainUnits('kV', k.units)}
              </dd>
            </div>
          </dl>
          <CodeChange name={name} gains={['kS', 'kV']} />
          <div className="mx-actions">
            <button
              type="button"
              className="btn primary small"
              onClick={() => dispatch({ type: 'setGains', name, at: nowIso(), gains: { kS: Number(Math.max(0, ks).toPrecision(3)), kV: Number(kv.toPrecision(3)), source: 'fit' } })}
              data-mech-use-fit
            >
              <Icon name="check" size={14} /> Use kS and kV
            </button>
          </div>
        </>
      ) : (
        <p className="mx-note"><span>{fit?.reason ?? 'The line does not rise with speed: check the encoder (Check step) and run the ramp again.'}</span></p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ roller and servo

function RollerTune({ name, kinetic: k, onBlocks }: MechStepProps) {
  const key = cardKey(name, 'stall');
  useOpenDefault([key]);
  return (
    <>
      <p className="mx-callout">
        <Icon name="info" size={16} />
        <span>A roller needs no gains. Check confirmed its direction; this makes sure nothing stalls.</span>
      </p>
      <TestCard
        cardKey={key}
        id="stall"
        title="Stall check"
        summary={recipeText(k, 'checks', 'Runs the roller briefly to make sure nothing stalls.')}
        test="CHECKS"
        mechanism={name}
        kinetic={k}
        powered
        what="The roller spins at low power for about a second."
        howFar="About a second of spinning."
        cap={TEST_POWER_CAP}
        onBlocks={onBlocks}
        blockedReason={k.motors.length ? null : 'Add the motors in Devices first.'}
        params={() => testParams(name, k, { checks: ['stall'] })}
        result={(run) => <CheckList lines={readChecks(run.values).lines} />}
      />
    </>
  );
}

function ServoPositions(p: MechStepProps) {
  return (
    <>
      {!p.kinetic.servoRange && (
        <p className="mx-callout mx-callout-warn">
          <Icon name="alert" size={16} />
          <span>Set the servo&rsquo;s range in Calibrate first: positions must sit inside it.</span>
        </p>
      )}
      <SetpointsCard {...p} runnable={false} />
    </>
  );
}
