// Flywheel tuner and generic PID tuner: live graph (setpoint vs measurement), step-response stats from history,
// inline gain editors, a history of tried gain sets (PID), and an optional automatic step test (PID).  Topics and gains
// are found by ROLE in a mechanism group (Kinetic.mechanism / Kinetic.pidf): the flywheel tuner's automatic group is
// the shooter's; the PID tuner uses the group chosen in its settings (none = topics chosen by hand, or the robot's only
// mechanism while nothing is chosen).
// Add to tried sets (both tuners) keeps the gains with the step stats they gave,
// so the tried sets can be compared; "More stats" shows more metrics (10-90% rise, dead time, peak time, settling
// to 5% and 2%, and ITAE). The Flywheel tuner's graph adds the feedforward overlay: the RMS speed error over
// the window and "Suggest kV and kA" (tuning/ResponseGraph.tsx), with its lines found by role (graphPresets.presetOverlay).
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { getSeries, latestTime } from '../../robot/history';
import { robotNowMs, useRobot } from '../../robot/store';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { useNotResponding } from '../../robot/reach';
import { useOldSince } from '../../robot/selectors';
import { notify } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { findGains, gainScore, roleTopicFor, shooterGroup, topicGroup, useRoleGroups, type RoleTopicResult, type TopicMap } from '../../robot/discover';
import { ResponseGraph } from '../../tuning/ResponseGraph';
import { bandFloorFor, speedScale, unitsSent } from '../../tuning/speedUnits';
import { computeStepStats, type StepStats } from '../../tuning/stepResponse';
import { GainEditor, gainLabel, gainValue, isTunableGain, topicGainName, tuneValue } from '../../tuning/GainEditor';
import { NumberInput, Row, TopicInput, TunablePicker } from '../../components/pickers';
import { useThrottledRobot, useTopicValues } from '../../dashboard/widgetEnv';
import { useElementSize } from '../../lib/canvas';
import { useInterval } from '../../lib/hooks';
import { clamp, fixed, fx } from '../../lib/num';
import { useWriteToCode } from '../../tuning/writeCode';
import { Icon, Stat } from '../../components/panelKit';
import { isOffSpeed } from '../basic/speedIdle';
import { MissingState, shortName, Unbound, useTopicState, WidgetState } from '../basic/common';
import { useShooterTopic } from '../../tuning/shooterTopics';
import { pidAutoGroup, presetOverlay } from '../basic/graphPresets';
import '../../components/panelKit.css';

export interface GainSet {
  time: number; // Date.now()
  gains: Record<string, number>;
  note?: string; // stats summary when saved
  /** The step stats when the set was remembered (sets saved before Kinetic kept them have only `note`). */
  stats?: RememberedStats;
}

/** The step stats kept with a remembered gain set: the finite StepStats numbers, 4 significant digits. */
export interface RememberedStats {
  riseTime?: number;
  rise1090?: number;
  deadTime?: number;
  overshootPct?: number;
  peakTime?: number;
  settlingTime?: number;
  settling5?: number;
  settling2?: number;
  steadyErr?: number;
  itae?: number;
  dipPct?: number;
  dipRecovery?: number;
  dips?: number;
}

const REMEMBERED_KEYS = [
  'riseTime',
  'rise1090',
  'deadTime',
  'overshootPct',
  'peakTime',
  'settlingTime',
  'settling5',
  'settling2',
  'steadyErr',
  'itae',
  'dipPct',
  'dipRecovery',
] as const satisfies readonly (keyof RememberedStats & keyof StepStats)[];

/** The stats to keep with a gain set (undefined when no step was found, so there is nothing to compare). */
export function rememberStats(s: StepStats | null | undefined): RememberedStats | undefined {
  if (!s || s.stepAt == null) return undefined;
  const out: RememberedStats = {};
  for (const k of REMEMBERED_KEYS) {
    const v = s[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Number(v.toPrecision(4));
  }
  if (s.dips > 0) out.dips = s.dips;
  return Object.keys(out).length ? out : undefined;
}

/** A remembered set's stats in words ("rise 0.32 s, overshoot 4.1%, settle 0.80 s"); '' with none. */
export function rememberedLine(st: RememberedStats | undefined, units: string): string {
  if (!st) return '';
  const parts: string[] = [];
  if (st.riseTime != null) parts.push(`rise ${fixed(st.riseTime, 2)} s`);
  if (st.overshootPct != null) parts.push(`overshoot ${fixed(st.overshootPct, 1)}%`);
  if (st.settlingTime != null) parts.push(`settle ${fixed(st.settlingTime, 2)} s`);
  if (st.steadyErr != null) parts.push(`error ${fx(st.steadyErr, Math.abs(st.steadyErr) >= 10 ? 0 : 2)}${units ? ` ${units}` : ''}`);
  if (st.dipPct != null) parts.push(`dip ${fixed(st.dipPct, 1)}%`);
  if (st.itae != null) parts.push(`ITAE ${fx(st.itae, Math.abs(st.itae) >= 10 ? 0 : 2)}`);
  return parts.join(', ');
}

export interface TunerConfig {
  /** The mechanism group whose topics and gains are found by role ('' = automatic: the shooter's for a flywheel; for PID, the robot's only mechanism while no topic is chosen). */
  group: string;
  setpointTopic: string;
  measTopic: string;
  outputTopic: string;
  atSpeedTopic: string;
  windowSec: number;
  /** Band around the setpoint (fraction) for "at speed" / settled, plus an absolute floor. */
  bandFrac: number;
  bandFloor: number;
  /** Flywheel: a person typed the floor.  Without it, 25 (the default) means automatic (tuning/speedUnits.ts bandFloorFor). */
  bandFloorTyped?: boolean;
  /** null or [] = automatic (the mechanism's gains; for a flywheel, else its PIDF tunables).  "topic:<name>" = a gain topic. */
  gainIds: string[] | null;
  history: GainSet[];
  stepA: number;
  stepB: number;
  stepPeriod: number;
  units: string;
}

export const FLYWHEEL_DEFAULTS: TunerConfig = {
  group: '',
  setpointTopic: 'Shooter/TargetTps',
  measTopic: 'Shooter/VelocityTps',
  outputTopic: '',
  atSpeedTopic: 'Shooter/AtSpeed',
  windowSec: 10,
  bandFrac: 0.05,
  bandFloor: 25,
  gainIds: null,
  history: [],
  stepA: 0,
  stepB: 1150,
  stepPeriod: 3,
  units: 'ticks/s',
};

export const PID_DEFAULTS: TunerConfig = {
  group: '',
  setpointTopic: '',
  measTopic: '',
  outputTopic: '',
  atSpeedTopic: '',
  windowSec: 10,
  bandFrac: 0.02,
  bandFloor: 0,
  gainIds: [],
  history: [],
  stepA: 0,
  stepB: 100,
  stepPeriod: 3,
  units: '',
};

/**
 * The units the tuner writes beside its numbers, and nothing else: no value it reads or sends is converted. The unit the
 * robot sends with the measured speed (or its target) wins while the setting is still the default one.
 */
export function tunerUnits(topics: TopicMap, t: { setpointTopic: string; measTopic: string }, configured: string, builtIn: string): string {
  return unitsSent(topics, [t.measTopic, t.setpointTopic], configured, builtIn);
}

function statsLine(s: StepStats, units: string): string {
  const parts: string[] = [];
  if (s.riseTime != null) parts.push(`rise ${fixed(s.riseTime, 2)} s`);
  if (s.overshootPct != null) parts.push(`overshoot ${fixed(s.overshootPct, 1)}%`);
  if (s.settlingTime != null) parts.push(`settle ${fixed(s.settlingTime, 2)} s`);
  if (s.steadyErr != null) parts.push(`error ${fixed(s.steadyErr, 1)} ${units}`);
  return parts.join(', ');
}

/** Why the tuner reads the topics it does, for the "Found automatically" line's tooltip. */
function foundHow(topics: TopicMap, results: { name: string; via: string }[], group: string): string {
  if (results.some((r) => r.via === 'guess')) return 'Guessed from the names: this robot sets no roles for them. Change them in the card settings.';
  const byRole = results.filter((r) => r.via === 'role');
  const g = byRole.length ? group || byRole.map((r) => topicGroup(topics, r.name)).find(Boolean) : undefined;
  return g ? `Found by role in group ${g}. Change them in the card settings.` : 'Found by their names. Change them in the card settings.';
}

/**
 * The tuner's topics.  Flywheel: the configured ones, except that one still on a built-in Shooter/ name (or empty)
 * reads the topic with the role in the mechanism group (automatic: the shooter's), then the built-in name, then a
 * guess (see shooterTopics.ts).  PID: with a mechanism group chosen, an empty setpoint, measurement, or output reads the
 * topic with that role in the group; with nothing chosen, the robot's only mechanism (pidAutoGroup); else the topics
 * chosen by hand.
 */
function useTunerTopics(mode: 'flywheel' | 'pid', config: TunerConfig) {
  const fly = mode === 'flywheel';
  const topics = useRobot((s) => s.topics);
  const group = (config.group ?? '').trim() || (fly ? '' : pidAutoGroup(topics, config));
  // hooks run in both modes; a PID tuner ignores the flywheel results
  const sp = useShooterTopic(config.setpointTopic, FLYWHEEL_DEFAULTS.setpointTopic, 'target', group);
  const meas = useShooterTopic(config.measTopic, FLYWHEEL_DEFAULTS.measTopic, 'actual', group);
  const at = useShooterTopic(config.atSpeedTopic, FLYWHEEL_DEFAULTS.atSpeedTopic, 'atSpeed', group);
  const pid = useMemo(() => {
    const one = (configured: string, role: string): RoleTopicResult =>
      group
        ? roleTopicFor(topics, { configured, builtIn: '', role, groups: [group], fallbackNames: [] })
        : { name: configured.trim(), via: configured.trim() ? 'user' : 'none' };
    return { sp: one(config.setpointTopic, 'setpoint'), meas: one(config.measTopic, 'measured'), out: one(config.outputTopic, 'output') };
  }, [topics, group, config.setpointTopic, config.measTopic, config.outputTopic]);
  return useMemo(() => {
    if (fly) {
      const found = [sp, meas].filter((r) => r.guessed);
      return {
        setpointTopic: sp.name,
        measTopic: meas.name,
        outputTopic: config.outputTopic,
        atSpeedTopic: at.name,
        guessed: found.length > 0,
        how: foundHow(topics, found, group),
        gainGroup: group || shooterGroup(topics) || '',
      };
    }
    const found = [pid.sp, pid.meas].filter((r) => r.via === 'role');
    return {
      setpointTopic: pid.sp.name,
      measTopic: pid.meas.name,
      outputTopic: pid.out.name,
      atSpeedTopic: '',
      guessed: found.length > 0,
      how: foundHow(topics, found, group),
      gainGroup: group,
    };
  }, [fly, sp, meas, at, pid, topics, group, config.outputTopic]);
}

/** The response graph, or the shared state in its place when there is nothing to graph. */
function TunerGraph({ mode, config, gainGroup, gainIds }: { mode: 'flywheel' | 'pid'; config: TunerConfig; gainGroup: string; gainIds: string[] }) {
  const state = useTunerGraphState(mode, config.setpointTopic, config.measTopic);
  const topicMap = useRobot((s) => s.topics);
  // The flywheel's applied volts, found by role in its group (the overlay line graphPresets flags), for "Suggest kV and kA".
  const voltsTopic = useMemo(
    () => (mode === 'flywheel' && gainGroup ? (presetOverlay('flywheelResponse', topicMap, gainGroup)?.volts ?? '') : ''),
    [mode, gainGroup, topicMap],
  );
  // The feedforward gains in use now (gains named kS, kV, or kA), read when "Suggest kV and kA" is pressed, so a gain
  // sent since the last render is the one the suggestion's change is measured from.
  const current = () => {
    const out: { kS?: number; kV?: number; kA?: number } = {};
    for (const id of gainIds) {
      const k = /^k([SVA])$/i.exec(gainLabel(id))?.[1]?.toUpperCase();
      const v = k ? gainValue(id) : undefined;
      if (k && v !== undefined) out[`k${k}` as 'kS' | 'kV' | 'kA'] = v;
    }
    return out;
  };
  const off = useFlywheelOff(mode, config.setpointTopic);
  if (state)
    return (
      <div className="sp-plot ws-host" style={{ flex: '1 1 auto', minHeight: 140 }}>
        {state}
      </div>
    );
  return (
    <ResponseGraph
      setpointTopic={config.setpointTopic}
      measTopic={config.measTopic}
      outputTopic={config.outputTopic || undefined}
      windowSec={config.windowSec}
      bandFrac={off ? undefined : config.bandFrac}
      bandFloor={off ? undefined : config.bandFloor}
      showError={mode === 'pid'}
      setpointLabel={mode === 'flywheel' ? 'Target' : 'Setpoint'}
      measLabel={mode === 'flywheel' ? 'Actual' : 'Measured'}
      units={config.units}
      valueName={mode === 'flywheel' ? 'Speed' : undefined}
      overlay={mode === 'flywheel' && !off ? { voltsTopic, model: 'simple', current } : undefined}
    />
  );
}

/** true while a flywheel's target speed is 0: its error, its band, and "at speed" mean nothing then. */
function useFlywheelOff(mode: 'flywheel' | 'pid', setpointTopic: string): boolean {
  return useThrottledRobot((s) => mode === 'flywheel' && !!setpointTopic && isOffSpeed(s.values[setpointTopic]));
}

/** What the graph box shows when there is nothing to graph (null = the graph).  A hook: call it on every render. */
function useTunerGraphState(mode: 'flywheel' | 'pid', setpointTopic: string, measTopic: string): ReactNode {
  const hasValue = useRobot((s) => (!!setpointTopic && s.values[setpointTopic] !== undefined) || (!!measTopic && s.values[measTopic] !== undefined));
  const st = useTopicState([setpointTopic, measTopic], hasValue);
  const fly = mode === 'flywheel';
  const spWord = fly ? 'target' : 'setpoint';
  const measWord = fly ? 'actual' : 'measurement';
  if (!setpointTopic || !measTopic) {
    const which = !setpointTopic && !measTopic ? `${spWord} and ${measWord} topics` : !setpointTopic ? `${spWord} topic` : `${measWord} topic`;
    return <Unbound overlay what={`the ${which}`} title={`Choose the ${which}`} hint={`The graph draws the ${spWord} against the ${measWord}. Choose them in the card settings.`} />;
  }
  if (!st) return null;
  if (st === 'missing')
    return (
      <MissingState topic={[setpointTopic, measTopic]} name={fly ? 'Flywheel speed' : 'Setpoint or measurement'} overlay icon="chart" />
    );
  if (st === 'offline') return <WidgetState kind="offline" overlay hint={`Connect to the robot, or replay a recording, to graph ${shortName(setpointTopic)} and ${shortName(measTopic)}.`} />;
  return <WidgetState kind="waiting" overlay hint={`Connected. The graph starts as soon as the robot sends ${shortName(setpointTopic)} and ${shortName(measTopic)}, usually once an OpMode runs.`} />;
}

/** The numbers and the gains under the graph of a tall card (they scroll before the graph gets too short to read). */
const TALL_NUMBERS: CSSProperties = {
  flex: '0 1 auto',
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gridTemplateRows: 'auto 1fr',
  alignItems: 'start',
  gap: 16,
  minHeight: 0,
  overflow: 'auto',
  padding: 4,
  margin: -4,
};

export function ControlTuner({ mode, config: base, setConfig }: { mode: 'flywheel' | 'pid'; config: TunerConfig; setConfig(p: Partial<TunerConfig>): void }) {
  const merged = { ...(mode === 'flywheel' ? FLYWHEEL_DEFAULTS : PID_DEFAULTS), ...base };
  const topics = useTunerTopics(mode, merged);
  const config = { ...merged, setpointTopic: topics.setpointTopic, measTopic: topics.measTopic, outputTopic: topics.outputTopic, atSpeedTopic: topics.atSpeedTopic };
  const byId = useRobot((s) => s.tunableById);
  const topicMap = useRobot((s) => s.topics);
  config.units = tunerUnits(topicMap, topics, merged.units, (mode === 'flywheel' ? FLYWHEEL_DEFAULTS : PID_DEFAULTS).units);
  // The built-in floor and the smallest step are in ticks/s: a flywheel in other units gets the ones that fit them.
  if (mode === 'flywheel') config.bandFloor = bandFloorFor(merged.bandFloor, config.units, merged.bandFloorTyped);
  const autoIds = useMemo(
    () => (mode === 'flywheel' || topics.gainGroup ? findGains(byId, topicMap, topics.gainGroup, { flywheel: mode === 'flywheel' }) : []),
    [mode, byId, topicMap, topics.gainGroup],
  );
  const manualGains = !!(config.gainIds && config.gainIds.length);
  const gainIds = manualGains ? (config.gainIds as string[]) : autoIds;
  const [stats, setStats] = useState<StepStats | null>(null);
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const wc = useWriteToCode();
  // graph beside the numbers when there is room; otherwise stacked, and the card scrolls
  const wide = box.width >= 520;
  // stacked: the graph takes most of a short card and leaves a row of numbers peeking, so it is clear there is more below
  const graphH = Math.round(clamp(box.height - 124, 150, 236));
  // a tall card: the graph over the numbers and the gains, side by side, so every gain shows
  const tall = wide && box.width < 760 && box.height >= 640;

  useInterval(() => {
    const now = robotNowMs() > 0 ? robotNowMs() / 1000 : latestTime();
    setStats(
      computeStepStats(getSeries(config.setpointTopic), getSeries(config.measTopic), {
        bandFrac: config.bandFrac,
        bandFloor: config.bandFloor,
        minStep: mode === 'flywheel' ? speedScale(config.units).minStep : 1e-6,
        lookbackS: 60,
        now,
      }),
    );
  }, 500);

  // automatic step test (PID): alternate the setpoint between A and B every period, only while enabled
  const [stepOn, setStepOn] = useState(false);
  const stepPhase = useRef(false);
  const spInfo = useRobot((s) => (config.setpointTopic ? s.topics[config.setpointTopic] : undefined));
  const connected = useRobot((s) => s.status === 'connected');
  const quiet = useNotResponding();
  useEffect(() => {
    if (!stepOn) return;
    if (!connected || quiet) {
      setStepOn(false);
      if (connected) notify('Step test stopped: the robot is not responding.', 'err');
      return;
    }
    const tick = () => {
      stepPhase.current = !stepPhase.current;
      useRobot
        .getState()
        .setTopic(config.setpointTopic, stepPhase.current ? config.stepB : config.stepA)
        .then((r) => {
          if (!r.ok) throw new Error(r.error || 'the robot refused the value.');
        })
        .catch((e) => {
          setStepOn(false);
          notify(`Step test stopped: ${e instanceof Error ? e.message : e}`, 'err');
        });
    };
    tick();
    const id = window.setInterval(tick, Math.max(0.5, config.stepPeriod) * 1000);
    return () => clearInterval(id);
  }, [stepOn, connected, quiet, config.setpointTopic, config.stepA, config.stepB, config.stepPeriod]);

  // the latest stats, for a Remember that runs from a timer (auto-remember after a send)
  const statsRef = useRef<StepStats | null>(null);
  statsRef.current = stats;

  /** Adds the current gains to the history with the step stats they gave (`withStats`: a manual Add to tried sets). An
   *  unchanged set updates the newest entry's stats instead of adding a copy. */
  function remember(withStats: boolean) {
    const gains: Record<string, number> = {};
    for (const id of gainIds) {
      const v = gainValue(id);
      if (v !== undefined) gains[id] = v;
    }
    if (!Object.keys(gains).length) return;
    const st = withStats ? rememberStats(statsRef.current) : undefined;
    const note = withStats && statsRef.current ? statsLine(statsRef.current, config.units) || undefined : undefined;
    const last = config.history[0];
    if (last && JSON.stringify(last.gains) === JSON.stringify(gains)) {
      if (st) setConfig({ history: [{ ...last, stats: st, note }, ...config.history.slice(1)] });
      return;
    }
    setConfig({ history: [{ time: Date.now(), gains, ...(note ? { note } : {}), ...(st ? { stats: st } : {}) }, ...config.history].slice(0, 20) });
  }

  async function restore(g: GainSet) {
    for (const [id, v] of Object.entries(g.gains)) await tuneValue(id, v);
    notify('Gains restored (live).', 'ok');
  }

  async function saveGains() {
    try {
      // gain topics live in the robot code: only tunables can be saved on the robot
      const r = await useRobot.getState().tuneSave(gainIds.filter(isTunableGain));
      if (!r.ok) throw new Error(r.error || 'refused');
      notify('Gains kept on the robot.', 'ok');
    } catch (e) {
      notify(`Keep failed: ${e instanceof Error ? e.message : e}`, 'err');
    }
  }

  const s = stats;
  const off = useFlywheelOff(mode, config.setpointTopic);
  // tunables (saved on the robot, written to code) and gain topics (live only) that the robot has
  const fields = gainIds.filter(isTunableGain).map((id) => byId[id]).filter(Boolean);
  const topicGains = gainIds.filter((id) => {
    const name = topicGainName(id);
    return name !== undefined && !!topicMap[name];
  });
  const gainCount = fields.length + topicGains.length;

  const dash = '—';
  return (
    <div ref={boxRef} className={`sp-bleed ${connected ? '' : 'ws-host'}`}>
      <div className="sp-col" style={wide ? { gap: 10, height: '100%' } : { gap: 10, minHeight: '100%' }}>
        <TunerLive mode={mode} config={config} />
        {topics.guessed && (
          <div className="hint" title={topics.how}>
            Found automatically: {config.setpointTopic} and {config.measTopic}.
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: wide && !tall ? 'row' : 'column', gap: 12, flex: 1, minHeight: 0, minWidth: 0 }}>
          <div className="sp-col" style={wide ? { flex: 1, minWidth: 0, minHeight: 200 } : { flex: 'none', height: graphH, minWidth: 0 }}>
            <TunerGraph mode={mode} config={config} gainGroup={topics.gainGroup} gainIds={gainIds} />
          </div>
          <div className={tall ? undefined : 'sp-col'} style={tall ? TALL_NUMBERS : wide ? { flex: '0 0 clamp(252px, 44%, 330px)', minWidth: 0, overflow: 'auto', gap: 10, padding: 4, margin: -4 } : { flex: 'none', minWidth: 0, gap: 10 }}>
            <div className="sp-col" style={{ flex: 'none', gap: 10 }}>
              {/* 112 px: room for the longest caption ("Steady error") inside the tile's 8 px inset */}
              <div className="sp-stats dense" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))' }} aria-label="Step response">
                <Stat label="Rise to 90%" title="Time from the last setpoint step to 90% of the change">
                  {s?.riseTime != null ? `${fixed(s.riseTime, 2)} s` : dash}
                </Stat>
                <Stat label="Overshoot" title="How far it went past the new setpoint, as % of the step" tone={s?.overshootPct != null && s.overshootPct > 10 ? 'warn' : undefined}>
                  {s?.overshootPct != null ? `${s.overshootPct > 10 ? '▲ ' : ''}${fixed(s.overshootPct, 1)}%` : dash}
                </Stat>
                <Stat label="Settling" title={`Time until it stays within ±${(config.bandFrac * 100).toFixed(0)}% for 0.3 s`}>
                  {s?.settlingTime != null ? `${fixed(s.settlingTime, 2)} s` : dash}
                </Stat>
                <Stat label="Steady error" title="Average error once settled (measured minus setpoint)">
                  {!off && s?.steadyErr != null ? `${fixed(s.steadyErr, mode === 'flywheel' ? 0 : 2)}${s.steadyErrPct != null ? ` (${fixed(s.steadyErrPct, 1)}%)` : ''}` : dash}
                </Stat>
                {mode === 'flywheel' && (
                  <>
                    <Stat label="Dip on feed" title="Deepest drop below the band in the last dip (a ball being fed)">
                      {s?.dipPct != null ? `${fixed(s.dipPct, 1)}%` : dash}
                    </Stat>
                    <Stat label="Recovery" title="Time to get back into the band after the dip">
                      {s?.dipRecovery != null ? `${fixed(s.dipRecovery, 2)} s` : dash}
                    </Stat>
                    <Stat label="Dips" title="Dips counted since the last step (balls fed)">
                      {s ? s.dips : dash}
                    </Stat>
                  </>
                )}
              </div>
              <MoreStats stats={s} />
            </div>
            <div className="sp-col" style={{ flex: 'none', gap: 10, gridColumn: 2, gridRow: '1 / span 2' }}>
              <div className="row" style={{ gap: 8, marginTop: 2 }}>
                <span className="label">Gains</span>
                {!manualGains && gainCount > 0 && (
                  <span
                    className="hint"
                    title={
                      !topics.gainGroup
                        ? 'Tunables named like flywheel gains'
                        : mode === 'flywheel'
                          ? `The gains of group ${topics.gainGroup}, else tunables named like flywheel gains`
                          : `The gains of group ${topics.gainGroup}`
                    }
                  >
                    Found automatically
                  </span>
                )}
              </div>
              {gainCount === 0 && (
                <div className="sp-note">
                  {mode === 'flywheel'
                    ? 'No flywheel gains found (the tuner looks for the gains of the shooter mechanism and for tunables such as FLYWHEEL_P or SHOOTER_PIDF_F). Pick yours in the card settings.'
                    : topics.gainGroup && !manualGains
                      ? `No gains found in ${topics.gainGroup}. Pick them in the card settings (search for _P, kP, or PIDF).`
                      : 'No gains chosen yet. Pick them in the card settings (search for _P, kP, or PIDF), or choose a mechanism.'}
                </div>
              )}
              <div className="col" style={{ gap: 8 }}>
                {gainIds.map((id) => (
                  <GainEditor key={id} id={id} quick={mode === 'pid' ? 'pid' : 'step'} onSent={() => mode === 'pid' && setTimeout(() => remember(false), 50)} />
                ))}
              </div>
              {topicGains.length > 0 && (
                <div className="hint">Gains marked Live (code) are not kept on the robot. To keep a value, change it in the robot code.</div>
              )}
            </div>
            <div className="sp-col" style={{ flex: 'none', gap: 10 }}>
              {gainCount > 0 && (
                <div className="row" style={{ gap: 6 }}>
                  {fields.length > 0 && (
                    <>
                      <button className="btn small" onClick={saveGains} title="Keep these gains on the robot across restarts">
                        <Icon name="save" size={14} /> Keep on robot
                      </button>
                      <button
                        className={`btn small ${wc.busy ? 'busy' : ''}`}
                        onClick={() => wc.start(fields.map((f) => ({ field: f, value: f.value })))}
                        title="Write these gains into the Java source (shows the change first)"
                      >
                        <Icon name="code" size={14} /> Write to code
                      </button>
                    </>
                  )}
                  <button className="btn small ghost" onClick={() => remember(true)} title="Add the current gains to the history, with the step stats they gave">
                    <Icon name="history" size={14} /> Add to tried sets
                  </button>
                </div>
              )}
              {config.history.length > 0 && (
                <div className="sp-subcard">
                  <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                    <span className="label">Tried gain sets</span>
                    <button className="btn small ghost" onClick={() => setConfig({ history: [] })}>
                      Clear
                    </button>
                  </div>
                  <ul className="col stagger" style={{ gap: 2, listStyle: 'none', margin: 0, padding: 0 }}>
                    {config.history.map((g, i) => {
                      const statText = rememberedLine(g.stats, config.units) || g.note || '';
                      return (
                        <li key={g.time + '-' + i}>
                          <button
                            type="button"
                            className="sp-history-item"
                            onClick={() => restore(g)}
                            title={statText ? `${statText}. Click to restore.` : 'Click to restore these gains'}
                            style={statText ? { alignItems: 'flex-start' } : undefined}
                          >
                            <Icon name="undo" size={13} />
                            <span className="sp-col" style={{ gap: 1, minWidth: 0, flex: 1 }}>
                              <span className="sp-ellipsis">
                                {Object.entries(g.gains)
                                  .map(([id, v]) => `${gainLabel(id)}=${v}`)
                                  .join('  ')}
                              </span>
                              {statText && (
                                <span className="sp-ellipsis hint" style={{ fontFamily: 'var(--font-ui)' }}>
                                  <span className="sr-only">Step stats: </span>
                                  {statText}
                                </span>
                              )}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {mode === 'pid' && (
                <div className="sp-subcard">
                  <span className="label">Step test</span>
                  {spInfo?.writable ? (
                    <>
                      <div className="row" style={{ gap: 6 }}>
                        <NumberInput className="input mono small" value={config.stepA} onChange={(v) => setConfig({ stepA: v })} width={72} title="Value A" />
                        <span aria-hidden>⇄</span>
                        <NumberInput className="input mono small" value={config.stepB} onChange={(v) => setConfig({ stepB: v })} width={72} title="Value B" />
                        <span className="hint">every</span>
                        <NumberInput className="input mono small" value={config.stepPeriod} onChange={(v) => setConfig({ stepPeriod: v })} min={0.5} width={60} title="Seconds" />
                        <span className="hint">s</span>
                      </div>
                      <button
                        className={`btn ${stepOn ? 'stop' : 'warn'}`}
                        disabled={!stepOn && quiet}
                        title={!stepOn && quiet ? OFF_NOT_RESPONDING : undefined}
                        onClick={async () => {
                          if (stepOn) return setStepOn(false);
                          const ok = await askConfirm({
                            title: 'Start the step test?',
                            message: `The mechanism will move BY ITSELF between ${config.stepA} and ${config.stepB} every ${config.stepPeriod} s until you stop it. Keep hands and cables clear.`,
                            okLabel: 'Start step test',
                            danger: true,
                          });
                          if (ok) setStepOn(true);
                        }}
                      >
                        <Icon name={stepOn ? 'stop' : 'play'} size={15} /> {stepOn ? 'Stop step test' : 'Start step test'}
                      </button>
                      {stepOn && (
                        <div className="sp-warn err pulse" role="status">
                          <span aria-hidden>●</span>
                          <span>Step test running: the mechanism moves by itself.</span>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="sp-note">The setpoint topic is not writable, so the step test is off. The robot code must publish it as a number input.</div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      {wc.dialog}
    </div>
  );
}

/** "More stats": more metrics of the last step, behind a toggle (aria-expanded) so the card stays short. */
function MoreStats({ stats: s }: { stats: StepStats | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const dash = '—';
  const secs = (v: number | null | undefined) => (v != null ? `${fixed(v, 2)} s` : dash);
  return (
    // flex: none, so the card's scrolling column never squeezes it under the rows that follow
    <div className="sp-col" style={{ gap: 6, flex: 'none' }}>
      <button
        type="button"
        className="btn small ghost"
        style={{ alignSelf: 'flex-start' }}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        title="Rise from 10% to 90%, dead time, peak time, settling to 5% and 2%, and ITAE of the last step"
      >
        <Icon name="sliders" size={14} /> {open ? 'Fewer stats' : 'More stats'}
      </button>
      <div id={id} hidden={!open}>
        {open && (
          <div className="sp-stats dense" role="group" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))' }} aria-label="More step response stats">
            <Stat label="Rise 10–90%" title="Time from 10% to 90% of the change">
              {secs(s?.rise1090)}
            </Stat>
            <Stat label="Dead time" title="Time from the step until the measurement starts to move toward the new setpoint">
              {secs(s?.deadTime)}
            </Stat>
            <Stat label="Peak time" title="Time from the step to the overshoot's peak">
              {secs(s?.peakTime)}
            </Stat>
            <Stat label="Settle to 5%" title="Time until it stays within 5% of the step around the setpoint">
              {secs(s?.settling5)}
            </Stat>
            <Stat label="Settle to 2%" title="Time until it stays within 2% of the step around the setpoint">
              {secs(s?.settling2)}
            </Stat>
            <Stat label="ITAE" title="Integral of time × absolute error after the step: lower is better for the same step">
              {s?.itae != null ? fx(s.itae, Math.abs(s.itae) >= 10 ? 0 : 2) : dash}
            </Stat>
            {s?.cycles && s.cycles.length > 1 && (
              <Stat label="Steps" title="Steps found in the last 60 s (the stats above are the last one's)">
                {s.cycles.length}
              </Stat>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function TunerLive({ mode, config }: { mode: 'flywheel' | 'pid'; config: TunerConfig }) {
  // One throttled subscription (the widget's update period) for the three fast topics.
  const [atSpeed, spRaw, measRaw] = useTopicValues([config.atSpeedTopic || undefined, config.setpointTopic || undefined, config.measTopic || undefined]);
  const old = useOldSince([config.setpointTopic, config.measTopic]) != null;
  const sp = spRaw as number | undefined;
  const meas = measRaw as number | undefined;
  const atSpeedKnown = atSpeed !== undefined && !old;
  const isAt = atSpeed === true || atSpeed === 1;
  const err = typeof sp === 'number' && typeof meas === 'number' ? meas - sp : undefined;
  const d = mode === 'flywheel' ? 0 : 2;
  const off = mode === 'flywheel' && isOffSpeed(sp);
  return (
    <div className={`sp-strip ${old ? 'is-old' : ''}`} aria-label={old ? 'Last values' : 'Live values'}>
      <span className="kv1">
        {mode === 'flywheel' ? 'Target' : 'Setpoint'} <b>{fx(typeof sp === 'number' ? sp : undefined, d)}</b>
      </span>
      <span className="kv1">
        {mode === 'flywheel' ? 'Actual' : 'Measured'} <b>{fx(typeof meas === 'number' ? meas : undefined, d)}</b>
      </span>
      <span className="kv1">
        Error <b>{off ? '–' : fx(err, d)}</b> {config.units}
      </span>
      {off && (
        <span className="badge off" style={{ marginLeft: 'auto' }} title="The target speed is 0">
          Off
        </span>
      )}
      {mode === 'flywheel' && !off && atSpeedKnown && (
        <span className={`badge ${isAt ? 'ok' : 'warn'}`} style={{ marginLeft: 'auto' }} aria-live="polite">
          {isAt ? '✓ At speed' : '… Not ready'}
        </span>
      )}
    </div>
  );
}

/** The mechanism groups the robot publishes (groups of 'measured' or 'setpoint' topics). */
const MECHANISM_GROUP_ROLES = ['measured', 'setpoint'] as const;

/**
 * The "Mechanism" setting: Automatic (or None), then every mechanism group the robot publishes.  A chosen group the
 * robot does not publish right now stays listed, so the setting is never lost while the robot is off.
 */
export function MechanismRow({
  value,
  onChange,
  auto = 'shooter',
  only = '',
  hint,
}: {
  value: string | undefined;
  onChange(group: string): void;
  auto?: 'shooter' | 'none';
  /** With auto 'none': the robot's only mechanism, which the card reads while nothing is chosen. */
  only?: string;
  hint?: ReactNode;
}) {
  const groups = useRoleGroups(MECHANISM_GROUP_ROLES);
  const shooter = useRobot((s) => (auto === 'shooter' ? shooterGroup(s.topics) : undefined));
  const v = (value ?? '').trim();
  const known = !v || groups.some((g) => g.toLowerCase() === v.toLowerCase());
  const autoLabel = auto === 'shooter' ? (shooter ? `Automatic (${shooter})` : 'Automatic') : only ? `Automatic (${only})` : 'None: choose the topics below';
  return (
    <Row
      label="Mechanism"
      hint={
        hint ??
        (auto === 'shooter'
          ? 'The mechanism group whose topics are found by role. Automatic: the one your robot code calls a flywheel, or one named like a shooter.'
          : 'The mechanism group whose setpoint, measurement, output, and gains are found by role.')
      }
    >
      <select className="select" value={v} onChange={(e) => onChange(e.target.value)} aria-label="Mechanism" style={{ width: '100%' }}>
        <option value="">{autoLabel}</option>
        {groups.map((g) => (
          <option key={g} value={g}>
            {g}
          </option>
        ))}
        {!known && <option value={v}>{v} (not on the robot now)</option>}
      </select>
    </Row>
  );
}

export function TunerSettings({ mode, config: raw, setConfig }: { mode: 'flywheel' | 'pid' } & WidgetSettingsProps<TunerConfig>) {
  const config = { ...(mode === 'flywheel' ? FLYWHEEL_DEFAULTS : PID_DEFAULTS), ...raw };
  const [adding, setAdding] = useState<string | null>(null);
  const found = useTunerTopics(mode, config);
  const builtInUnits = (mode === 'flywheel' ? FLYWHEEL_DEFAULTS : PID_DEFAULTS).units;
  const units = useRobot((s) => tunerUnits(s.topics, found, config.units, builtInUnits));
  const ids = config.gainIds ?? [];
  const fly = mode === 'flywheel';
  const autoFloor = bandFloorFor(FLYWHEEL_DEFAULTS.bandFloor, units);
  const floorIsAuto = fly && !config.bandFloorTyped && config.bandFloor === FLYWHEEL_DEFAULTS.bandFloor;
  const only = useRobot((s) => (fly ? '' : pidAutoGroup(s.topics, config)));
  const group = (config.group ?? '').trim() || only;
  // flywheel: empty or the built-in name is found by role; PID: empty is found by role once a mechanism is chosen
  const byRoleHint = fly ? 'Leave empty to find it automatically.' : group ? `Leave empty to find it automatically in ${group}.` : undefined;
  return (
    <div className="form-grid">
      <MechanismRow value={config.group} onChange={(g) => setConfig({ group: g })} auto={fly ? 'shooter' : 'none'} only={only} />
      <Row label={fly ? 'Target topic' : 'Setpoint topic'} hint={byRoleHint}>
        <TopicInput value={config.setpointTopic} onChange={(v) => setConfig({ setpointTopic: v })} reads={found.setpointTopic} />
      </Row>
      <Row label={fly ? 'Actual topic' : 'Measurement topic'} hint={byRoleHint}>
        <TopicInput value={config.measTopic} onChange={(v) => setConfig({ measTopic: v })} reads={found.measTopic} />
      </Row>
      {mode === 'pid' ? (
        <Row label="Output topic" hint={group ? `Optional: motor power, drawn on its own axis. Leave empty to find it automatically in ${group}.` : 'Optional: motor power, drawn on its own axis.'}>
          <TopicInput value={config.outputTopic} onChange={(v) => setConfig({ outputTopic: v })} reads={found.outputTopic} />
        </Row>
      ) : (
        <Row label="At-speed topic" hint="Optional. True or false.">
          <TopicInput value={config.atSpeedTopic} onChange={(v) => setConfig({ atSpeedTopic: v })} reads={found.atSpeedTopic} />
        </Row>
      )}
      <Row label="Window (s)">
        <NumberInput value={config.windowSec} onChange={(v) => setConfig({ windowSec: v })} min={1} max={120} ariaLabel="Window (s)" />
      </Row>
      <Row label="Band" hint={fly ? `At-speed window: fraction of the target plus an absolute floor. Leave the floor empty for the one that fits the unit, ${autoFloor} ${units}.` : 'Settled when within this fraction (plus floor) of the setpoint.'}>
        <div className="row">
          ±<NumberInput value={config.bandFrac} onChange={(v) => setConfig({ bandFrac: v })} min={0} step={0.01} width={80} ariaLabel="Band (fraction of the target)" /> of target, at least
          <NumberInput
            value={floorIsAuto ? NaN : config.bandFloor}
            placeholder={fly ? String(autoFloor) : undefined}
            onChange={(v) => setConfig(fly ? { bandFloor: v, bandFloorTyped: true } : { bandFloor: v })}
            onEmpty={fly ? () => setConfig({ bandFloor: FLYWHEEL_DEFAULTS.bandFloor, bandFloorTyped: false }) : undefined}
            min={0}
            width={80}
            ariaLabel="Band floor"
          />
        </div>
      </Row>
      <Row label="Units" hint={units !== config.units ? `The card shows the unit your robot sends, ${units}. To show another one, type it here.` : undefined}>
        <input className="input" value={config.units} placeholder={units} onChange={(e) => setConfig({ units: e.target.value })} style={{ width: 140 }} aria-label="Units" />
      </Row>
      <Row
        label="Gains"
        hint={
          ids.length
            ? undefined
            : fly
              ? 'Automatic: the gains of the mechanism, else tunables such as FLYWHEEL_PIDF_P/I/D/F.'
              : group
                ? `Automatic: the gains of ${group}.`
                : undefined
        }
      >
        <div className="col">
          {ids.map((id) => (
            <div key={id} className="row" style={{ flexWrap: 'nowrap' }}>
              <span className="mono sp-ellipsis" title={id} style={{ flex: 1 }}>
                {topicGainName(id) ?? id}
              </span>
              <button className="btn small ghost icon" aria-label={`Remove ${topicGainName(id) ?? id}`} title="Remove" onClick={() => setConfig({ gainIds: ids.filter((x) => x !== id) })}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
          <TunablePicker value={adding} onChange={setAdding} accept={(f) => gainScore(f) > 0} score={gainScore} autoLabel="(Choose a gain to add)" />
          <div className="row">
            <button
              className="btn small"
              disabled={!adding || ids.includes(adding)}
              onClick={() => {
                if (adding) setConfig({ gainIds: [...ids, adding] });
                setAdding(null);
              }}
            >
              <Icon name="plus" size={14} /> Add gain
            </button>
            {(fly || group) && ids.length > 0 && (
              <button className="btn small ghost" onClick={() => setConfig({ gainIds: null })}>
                Back to automatic
              </button>
            )}
          </div>
        </div>
      </Row>
    </div>
  );
}

function FlywheelTunerWidget({ config, setConfig }: WidgetProps<TunerConfig>) {
  return <ControlTuner mode="flywheel" config={config} setConfig={setConfig} />;
}
function PidTunerWidget({ config, setConfig }: WidgetProps<TunerConfig>) {
  return <ControlTuner mode="pid" config={config} setConfig={setConfig} />;
}

export const flywheelTunerWidget: WidgetDefinition<TunerConfig> = {
  type: 'flywheelTuner',
  name: 'Flywheel tuner',
  category: 'Tuning',
  description: 'Target vs. actual flywheel speed with the at-speed band, rise time, overshoot, steady error, dip on feed, and PIDF editors.',
  defaultSize: { w: 9, h: 6 },
  minSize: { w: 4, h: 4 },
  icon: 'wheel',
  defaultConfig: () => ({ ...FLYWHEEL_DEFAULTS }),
  fit: (t) => (/flywheel|shooter/i.test(t.name) && /velocity|tps|speed/i.test(t.name) ? 5 : 0),
  component: FlywheelTunerWidget,
  settings: (p) => <TunerSettings mode="flywheel" {...p} />,
};

export const pidTunerWidget: WidgetDefinition<TunerConfig> = {
  type: 'pidTuner',
  name: 'PID tuner',
  category: 'Tuning',
  description: 'Any setpoint vs. measurement: graph, step-response stats, gain editors with quick steps, gain history, and an optional step test.',
  defaultSize: { w: 9, h: 7 },
  minSize: { w: 4, h: 4 },
  icon: 'pulse',
  defaultConfig(topic) {
    return { ...PID_DEFAULTS, measTopic: topic && topic.type === 'double' ? topic.name : '' };
  },
  fit: (t) => (t.type === 'double' ? 1 : 0),
  component: PidTunerWidget,
  settings: (p) => <TunerSettings mode="pid" {...p} />,
};
