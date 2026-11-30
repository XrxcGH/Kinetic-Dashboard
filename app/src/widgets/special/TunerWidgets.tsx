// Flywheel tuner and generic PID tuner: live graph (setpoint vs measurement), step-response stats from history,
// inline gain editors, a history of tried gain sets (PID), and an optional automatic step test (PID).
import { useEffect, useRef, useState } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { getSeries, latestTime } from '../../robot/history';
import { robotNowMs, useRobot, useTopicValue } from '../../robot/store';
import { notify } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { findFlywheelPidf, gainScore } from '../../special/discover';
import { ResponseGraph } from '../../special/ResponseGraph';
import { computeStepStats, type StepStats } from '../../special/stepResponse';
import { GainEditor, tuneValue } from '../../special/GainEditor';
import { NumberInput, Row, TopicInput, TunablePicker } from '../../special/pickers';
import { fx, useElementSize, useInterval } from '../../special/util';
import { useWriteToCode } from '../../special/writeCode';
import '../../special/special.css';

export interface GainSet {
  time: number; // Date.now()
  gains: Record<string, number>;
  note?: string; // stats summary when saved
}

export interface TunerConfig {
  setpointTopic: string;
  measTopic: string;
  outputTopic: string;
  atSpeedTopic: string;
  windowSec: number;
  /** Band around the setpoint (fraction) for "at speed" / settled, plus an absolute floor. */
  bandFrac: number;
  bandFloor: number;
  /** null = automatic (flywheel PIDF). */
  gainIds: string[] | null;
  history: GainSet[];
  stepA: number;
  stepB: number;
  stepPeriod: number;
  units: string;
}

export const FLYWHEEL_DEFAULTS: TunerConfig = {
  setpointTopic: 'Shooter/TargetTps',
  measTopic: 'Shooter/VelocityTps',
  outputTopic: '',
  atSpeedTopic: 'Shooter/AtSpeed',
  windowSec: 10,
  bandFrac: 0.06,
  bandFloor: 20,
  gainIds: null,
  history: [],
  stepA: 0,
  stepB: 1200,
  stepPeriod: 3,
  units: 'ticks/s',
};

export const PID_DEFAULTS: TunerConfig = {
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

function statsLine(s: StepStats, units: string): string {
  const parts: string[] = [];
  if (s.riseTime != null) parts.push(`rise ${s.riseTime.toFixed(2)} s`);
  if (s.overshootPct != null) parts.push(`overshoot ${s.overshootPct.toFixed(1)}%`);
  if (s.settlingTime != null) parts.push(`settle ${s.settlingTime.toFixed(2)} s`);
  if (s.steadyErr != null) parts.push(`error ${s.steadyErr.toFixed(1)} ${units}`);
  return parts.join(', ');
}

export function ControlTuner({ mode, config: raw, setConfig }: { mode: 'flywheel' | 'pid'; config: TunerConfig; setConfig(p: Partial<TunerConfig>): void }) {
  const config = { ...(mode === 'flywheel' ? FLYWHEEL_DEFAULTS : PID_DEFAULTS), ...raw };
  const byId = useRobot((s) => s.tunableById);
  const autoIds = mode === 'flywheel' ? findFlywheelPidf(byId) : [];
  const gainIds = config.gainIds && config.gainIds.length ? config.gainIds : autoIds;
  const [stats, setStats] = useState<StepStats | null>(null);
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const wc = useWriteToCode();
  const wide = box.width > 620;

  useInterval(() => {
    const now = robotNowMs() > 0 ? robotNowMs() / 1000 : latestTime();
    setStats(
      computeStepStats(getSeries(config.setpointTopic), getSeries(config.measTopic), {
        bandFrac: config.bandFrac,
        bandFloor: config.bandFloor,
        minStep: mode === 'flywheel' ? 50 : 1e-6,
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
  useEffect(() => {
    if (!stepOn) return;
    if (!connected) {
      setStepOn(false);
      return;
    }
    const tick = () => {
      stepPhase.current = !stepPhase.current;
      useRobot
        .getState()
        .setTopic(config.setpointTopic, stepPhase.current ? config.stepB : config.stepA)
        .catch((e) => {
          setStepOn(false);
          notify(`Step test stopped: ${e instanceof Error ? e.message : e}`, 'err');
        });
    };
    tick();
    const id = window.setInterval(tick, Math.max(0.5, config.stepPeriod) * 1000);
    return () => clearInterval(id);
  }, [stepOn, connected, config.setpointTopic, config.stepA, config.stepB, config.stepPeriod]);

  function remember(note?: string) {
    const gains: Record<string, number> = {};
    for (const id of gainIds) {
      const f = useRobot.getState().tunableById[id];
      if (f && typeof f.value === 'number') gains[id] = f.value;
    }
    if (!Object.keys(gains).length) return;
    const last = config.history[0];
    if (last && JSON.stringify(last.gains) === JSON.stringify(gains)) return;
    setConfig({ history: [{ time: Date.now(), gains, note }, ...config.history].slice(0, 20) });
  }

  async function restore(g: GainSet) {
    for (const [id, v] of Object.entries(g.gains)) await tuneValue(id, v);
    notify('Gains restored (live).', 'ok');
  }

  async function saveGains() {
    try {
      const r = await useRobot.getState().tuneSave(gainIds);
      if (!r.ok) throw new Error(r.error || 'refused');
      notify('Gains saved on the robot.', 'ok');
    } catch (e) {
      notify(`Save failed: ${e instanceof Error ? e.message : e}`, 'err');
    }
  }

  const s = stats;
  const fields = gainIds.map((id) => byId[id]).filter(Boolean);

  return (
    <div ref={boxRef} className="sp-col sp-fill" style={{ gap: 8, overflow: 'auto' }}>
      <TunerLive mode={mode} config={config} />
      <div style={{ display: 'flex', flexDirection: wide ? 'row' : 'column', gap: 10, flex: 1, minHeight: 0 }}>
        <div className="sp-col" style={wide ? { flex: 1, minWidth: 0, minHeight: 220 } : { flex: 'none', height: 240, minWidth: 0 }}>
          {config.setpointTopic && config.measTopic ? (
            <ResponseGraph
              setpointTopic={config.setpointTopic}
              measTopic={config.measTopic}
              outputTopic={config.outputTopic || undefined}
              windowSec={config.windowSec}
              bandFrac={config.bandFrac}
              bandFloor={config.bandFloor}
              showError={mode === 'pid'}
              setpointLabel={mode === 'flywheel' ? 'Target' : 'Setpoint'}
              measLabel={mode === 'flywheel' ? 'Actual' : 'Measured'}
            />
          ) : (
            <div className="nodata">Pick a setpoint topic and a measurement topic in the widget settings.</div>
          )}
        </div>
        <div className="sp-col scroll" style={{ flex: wide ? '0 0 300px' : 'none', minWidth: 0 }}>
          <div className="sp-stats" aria-label="Step response">
            <div className="sp-stat" title="Time from the last setpoint step to 90 % of the change">
              <span className="label">Rise to 90%</span>
              <span className="v">{s?.riseTime != null ? `${s.riseTime.toFixed(2)} s` : '—'}</span>
            </div>
            <div className="sp-stat" title="How far it went past the new setpoint, as % of the step">
              <span className="label">Overshoot</span>
              <span className={`v ${s?.overshootPct != null && s.overshootPct > 10 ? 'text-warn' : ''}`}>{s?.overshootPct != null ? `${s.overshootPct.toFixed(1)}%` : '—'}</span>
            </div>
            <div className="sp-stat" title={`Time until it stays within ±${(config.bandFrac * 100).toFixed(0)}% for 0.3 s`}>
              <span className="label">Settling</span>
              <span className="v">{s?.settlingTime != null ? `${s.settlingTime.toFixed(2)} s` : '—'}</span>
            </div>
            <div className="sp-stat" title="Average error once settled (measured minus setpoint)">
              <span className="label">Steady error</span>
              <span className="v">{s?.steadyErr != null ? `${s.steadyErr.toFixed(mode === 'flywheel' ? 0 : 2)}${s.steadyErrPct != null ? ` (${s.steadyErrPct.toFixed(1)}%)` : ''}` : '—'}</span>
            </div>
            {mode === 'flywheel' && (
              <>
                <div className="sp-stat" title="Deepest drop below the band in the last dip (a ball being fed)">
                  <span className="label">Dip on feed</span>
                  <span className="v">{s?.dipPct != null ? `${s.dipPct.toFixed(1)}%` : '—'}</span>
                </div>
                <div className="sp-stat" title="Time to get back into the band after the dip">
                  <span className="label">Recovery</span>
                  <span className="v">{s?.dipRecovery != null ? `${s.dipRecovery.toFixed(2)} s` : '—'}</span>
                </div>
                <div className="sp-stat" title="Dips counted since the last step (balls fed)">
                  <span className="label">Dips</span>
                  <span className="v">{s ? s.dips : '—'}</span>
                </div>
              </>
            )}
          </div>
          <div className="label" style={{ marginTop: 6 }}>
            Gains {mode === 'flywheel' && !(config.gainIds && config.gainIds.length) && <span className="hint">(found automatically)</span>}
          </div>
          {fields.length === 0 && <div className="hint">No gain tunables yet. Pick them in the widget settings (search *_P, kP, PIDF).</div>}
          <div className="col" style={{ gap: 6 }}>
            {gainIds.map((id) => (
              <GainEditor key={id} id={id} quick={mode === 'pid' ? 'pid' : 'step'} onSent={() => mode === 'pid' && setTimeout(() => remember(), 50)} />
            ))}
          </div>
          {fields.length > 0 && (
            <div className="row" style={{ marginTop: 4 }}>
              <button className="btn small" onClick={saveGains} title="Keep these gains on the robot across restarts">
                Save on robot
              </button>
              <button
                className={`btn small ${wc.busy ? 'busy' : ''}`}
                onClick={() => wc.start(fields.map((f) => ({ field: f, value: f.value })))}
                title="Write these gains into the Java source (shows the change first)"
              >
                Write to code
              </button>
              {mode === 'pid' && (
                <button className="btn small ghost" onClick={() => remember(s ? statsLine(s, config.units) : undefined)} title="Add the current gains to the history">
                  Remember
                </button>
              )}
            </div>
          )}
          {mode === 'pid' && config.history.length > 0 && (
            <>
              <div className="label" style={{ marginTop: 6 }}>
                Tried gain sets (click to restore)
              </div>
              <ul className="col stagger" style={{ gap: 3, listStyle: 'none', margin: 0, padding: 0 }}>
                {config.history.map((g, i) => (
                  <li key={g.time + '-' + i}>
                    <button className="btn small ghost" style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left' }} onClick={() => restore(g)} title={g.note}>
                      <span className="mono sp-ellipsis">
                        {Object.entries(g.gains)
                          .map(([id, v]) => `${id.split('.').pop()}=${v}`)
                          .join('  ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <button className="btn small ghost" onClick={() => setConfig({ history: [] })}>
                Clear history
              </button>
            </>
          )}
          {mode === 'pid' && (
            <div className="col" style={{ gap: 6, marginTop: 8, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
              <div className="label">Step test</div>
              {spInfo?.writable ? (
                <>
                  <div className="row" style={{ gap: 4 }}>
                    <NumberInput value={config.stepA} onChange={(v) => setConfig({ stepA: v })} width={70} title="Value A" />
                    ⇄
                    <NumberInput value={config.stepB} onChange={(v) => setConfig({ stepB: v })} width={70} title="Value B" />
                    every
                    <NumberInput value={config.stepPeriod} onChange={(v) => setConfig({ stepPeriod: v })} min={0.5} width={56} title="Seconds" />s
                  </div>
                  <button
                    className={`btn small ${stepOn ? 'stop' : 'warn'}`}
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
                    {stepOn ? '■ Stop step test' : '▶ Start step test'}
                  </button>
                  {stepOn && <div className="sp-warn err pulse">● Step test running: the mechanism moves by itself.</div>}
                </>
              ) : (
                <div className="hint">The setpoint topic is not writable, so the step test is off. The robot code must publish it as a number input.</div>
              )}
            </div>
          )}
        </div>
      </div>
      {wc.dialog}
    </div>
  );
}

function TunerLive({ mode, config }: { mode: 'flywheel' | 'pid'; config: TunerConfig }) {
  const atSpeed = useTopicValue(config.atSpeedTopic || undefined);
  const sp = useTopicValue<number>(config.setpointTopic || undefined);
  const meas = useTopicValue<number>(config.measTopic || undefined);
  const atSpeedKnown = atSpeed !== undefined;
  const isAt = atSpeed === true || atSpeed === 1;
  const err = typeof sp === 'number' && typeof meas === 'number' ? meas - sp : undefined;
  const d = mode === 'flywheel' ? 0 : 2;
  return (
    <div className="sp-toolbar mono" style={{ fontSize: 13 }} aria-label="Live values">
      <span>
        {mode === 'flywheel' ? 'Target' : 'Setpoint'} <b>{fx(typeof sp === 'number' ? sp : undefined, d)}</b>
      </span>
      <span>
        {mode === 'flywheel' ? 'Actual' : 'Measured'} <b>{fx(typeof meas === 'number' ? meas : undefined, d)}</b>
      </span>
      <span>
        Error <b>{fx(err, d)}</b> {config.units}
      </span>
      <span className="spacer" />
      {mode === 'flywheel' && atSpeedKnown && <span className={`badge ${isAt ? 'ok' : 'warn'}`}>{isAt ? '✓ AT SPEED' : '… NOT READY'}</span>}
    </div>
  );
}

export function TunerSettings({ mode, config: raw, setConfig }: { mode: 'flywheel' | 'pid' } & WidgetSettingsProps<TunerConfig>) {
  const config = { ...(mode === 'flywheel' ? FLYWHEEL_DEFAULTS : PID_DEFAULTS), ...raw };
  const [adding, setAdding] = useState<string | null>(null);
  const ids = config.gainIds ?? [];
  return (
    <div className="form-grid">
      <Row label={mode === 'flywheel' ? 'Target topic' : 'Setpoint topic'}>
        <TopicInput value={config.setpointTopic} onChange={(v) => setConfig({ setpointTopic: v })} />
      </Row>
      <Row label={mode === 'flywheel' ? 'Actual topic' : 'Measurement topic'}>
        <TopicInput value={config.measTopic} onChange={(v) => setConfig({ measTopic: v })} />
      </Row>
      {mode === 'pid' ? (
        <Row label="Output topic" hint="Optional: motor power, drawn on its own axis.">
          <TopicInput value={config.outputTopic} onChange={(v) => setConfig({ outputTopic: v })} />
        </Row>
      ) : (
        <Row label="At-speed topic" hint="Optional boolean.">
          <TopicInput value={config.atSpeedTopic} onChange={(v) => setConfig({ atSpeedTopic: v })} />
        </Row>
      )}
      <Row label="Window (s)">
        <NumberInput value={config.windowSec} onChange={(v) => setConfig({ windowSec: v })} min={1} max={120} />
      </Row>
      <Row label="Band" hint={mode === 'flywheel' ? 'At-speed window: fraction of the target plus an absolute floor.' : 'Settled when within this fraction (plus floor) of the setpoint.'}>
        <div className="row">
          ±<NumberInput value={config.bandFrac} onChange={(v) => setConfig({ bandFrac: v })} min={0} step={0.01} width={70} /> of target, at least
          <NumberInput value={config.bandFloor} onChange={(v) => setConfig({ bandFloor: v })} min={0} width={70} />
        </div>
      </Row>
      <Row label="Units">
        <input className="input" value={config.units} onChange={(e) => setConfig({ units: e.target.value })} style={{ width: 120 }} />
      </Row>
      <Row label="Gains" hint={mode === 'flywheel' && !ids.length ? 'Automatic: FLYWHEEL_PIDF_P/I/D/F (or similar).' : undefined}>
        <div className="col">
          {ids.map((id) => (
            <div key={id} className="row" style={{ flexWrap: 'nowrap' }}>
              <span className="mono sp-ellipsis" title={id} style={{ flex: 1 }}>
                {id}
              </span>
              <button className="btn small ghost" aria-label={`Remove ${id}`} onClick={() => setConfig({ gainIds: ids.filter((x) => x !== id) })}>
                ×
              </button>
            </div>
          ))}
          <TunablePicker value={adding} onChange={setAdding} accept={(f) => gainScore(f) > 0} score={gainScore} autoLabel="(choose a gain to add)" />
          <div className="row">
            <button
              className="btn small"
              disabled={!adding || ids.includes(adding)}
              onClick={() => {
                if (adding) setConfig({ gainIds: [...ids, adding] });
                setAdding(null);
              }}
            >
              Add gain
            </button>
            {mode === 'flywheel' && ids.length > 0 && (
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
  name: 'Flywheel Tuner',
  category: 'Tuning',
  description: 'Target vs actual flywheel speed with the at-speed band, rise time, overshoot, steady error, dip on feed, and PIDF editors.',
  defaultSize: { w: 8, h: 5 },
  minSize: { w: 4, h: 4 },
  defaultConfig: () => ({ ...FLYWHEEL_DEFAULTS }),
  fit: (t) => (/flywheel|shooter/i.test(t.name) && /velocity|tps|speed/i.test(t.name) ? 5 : 0),
  component: FlywheelTunerWidget,
  settings: (p) => <TunerSettings mode="flywheel" {...p} />,
};

export const pidTunerWidget: WidgetDefinition<TunerConfig> = {
  type: 'pidTuner',
  name: 'PID Tuner',
  category: 'Tuning',
  description: 'Any setpoint vs measurement: graph, step-response stats, gain editors with quick steps, gain history, and an optional step test.',
  defaultSize: { w: 8, h: 6 },
  minSize: { w: 4, h: 4 },
  defaultConfig(topic) {
    return { ...PID_DEFAULTS, measTopic: topic && topic.type === 'double' ? topic.name : '' };
  },
  fit: (t) => (t.type === 'double' ? 1 : 0),
  component: PidTunerWidget,
  settings: (p) => <TunerSettings mode="pid" {...p} />,
};
