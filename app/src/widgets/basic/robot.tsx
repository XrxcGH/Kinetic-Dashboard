// Robot widgets: match timer, OpMode control, telemetry mirror, log, and alerts.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogLevel, OpModeInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { robotNowMs, useRobot } from '../../robot/store';
import { useThrottledRobot } from '../../dashboard/widgetEnv';
import { formatClock } from '../../components/format';
import { notify, notifyError } from '../../components/toast';
import { Field, NoData, NumberInput, fitFont } from './common';

const isIdle = (name: string | null | undefined) => !name || name.startsWith('$');

// ------------------------------------------------------------------------------------------------ match timer

interface TimerCfg {
  mode: 'robot' | 'stopwatch';
  autoSec: number;
  teleopSec: number;
  endgameSec: number;
}

function MatchTimer({ config, width, height }: WidgetProps<TimerCfg>) {
  const state = useRobot((s) => s.opModeState);
  const opModes = useRobot((s) => s.opModes);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((t) => t + 1), 100);
    return () => clearInterval(id);
  }, []);
  const flavor = useMemo(() => opModes.find((o) => o.name === state?.name)?.flavor, [opModes, state?.name]);
  const running = state?.state === 'RUNNING' && !isIdle(state.name);
  const inInit = state?.state === 'INIT' && !isIdle(state.name);
  const total = flavor === 'AUTONOMOUS' ? config.autoSec ?? 30 : config.teleopSec ?? 120;
  const elapsed = running ? Math.max(0, (robotNowMs() - state!.ts) / 1000) : 0;
  let seconds: number;
  let phase: string;
  if (config.mode === 'stopwatch') {
    seconds = elapsed;
    phase = running ? 'RUNNING' : inInit ? 'INIT' : 'STOPPED';
  } else {
    seconds = running ? Math.max(0, total - elapsed) : total;
    phase = !running && !inInit ? 'NO OPMODE' : flavor === 'AUTONOMOUS' ? (inInit ? 'AUTO · INIT' : 'AUTONOMOUS') : inInit ? 'TELEOP · INIT' : 'TELEOP';
  }
  const endgame = config.mode !== 'stopwatch' && running && flavor !== 'AUTONOMOUS' && seconds <= (config.endgameSec ?? 20);
  const over = config.mode !== 'stopwatch' && running && seconds <= 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const text = `${m}:${String(s).padStart(2, '0')}`;
  const cls = over ? 'over' : endgame ? 'endgame' : seconds <= 10 && running && config.mode !== 'stopwatch' ? 'last' : running ? 'running' : 'idle';
  return (
    <div className={`bw-timer ${cls}`} role="timer" aria-label={`${phase} ${text}`}>
      <span className="label">{endgame ? `${phase} · ENDGAME` : over ? `${phase} · TIME` : phase}</span>
      <span className="mono bw-timer-time" style={{ fontSize: fitFont(width, height - 18, 5, 18, 150) }}>
        {text}
      </span>
    </div>
  );
}

export const matchTimer: WidgetDefinition<TimerCfg> = {
  type: 'match-timer',
  name: 'Match timer',
  category: 'Robot',
  description: 'Counts down 0:30 for Autonomous OpModes and 2:00 for TeleOp from the moment the OpMode starts; turns amber in the endgame and red at the end.',
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 1 },
  defaultConfig: () => ({ mode: 'robot', autoSec: 30, teleopSec: 120, endgameSec: 20 }),
  component: MatchTimer,
  settings: ({ config, setConfig }) => (
    <>
      <div className="seg">
        <button className={config.mode !== 'stopwatch' ? 'active' : ''} onClick={() => setConfig({ mode: 'robot' })}>
          Match countdown
        </button>
        <button className={config.mode === 'stopwatch' ? 'active' : ''} onClick={() => setConfig({ mode: 'stopwatch' })}>
          Stopwatch
        </button>
      </div>
      <div className="form-grid">
        <Field label="Autonomous (s)">
          <NumberInput value={config.autoSec} onChange={(autoSec) => setConfig({ autoSec: autoSec ?? 30 })} />
        </Field>
        <Field label="TeleOp (s)">
          <NumberInput value={config.teleopSec} onChange={(teleopSec) => setConfig({ teleopSec: teleopSec ?? 120 })} />
        </Field>
        <Field label="Endgame, last (s)">
          <NumberInput value={config.endgameSec} onChange={(endgameSec) => setConfig({ endgameSec: endgameSec ?? 20 })} />
        </Field>
      </div>
    </>
  ),
};

// ------------------------------------------------------------------------------------------------ OpMode control

function OpModeControl({ height }: WidgetProps<Record<string, never>>) {
  const opModes = useRobot((s) => s.opModes);
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const active = !isIdle(state?.name) && state?.state !== 'STOPPED' ? state : null;
  useEffect(() => {
    if (active?.name) setChoice(active.name);
  }, [active?.name]);
  const groups = useMemo(() => {
    const out: Record<string, OpModeInfo[]> = {};
    for (const o of opModes) {
      if (o.flavor === 'SYSTEM') continue;
      const key = `${o.flavor === 'AUTONOMOUS' ? 'Autonomous' : 'TeleOp'}${o.group ? ` · ${o.group}` : ''}`;
      (out[key] ||= []).push(o);
    }
    return Object.entries(out).sort(([a], [b]) => a.localeCompare(b));
  }, [opModes]);
  const run = async (action: 'init' | 'start' | 'stop') => {
    setBusy(action);
    try {
      const r = await useRobot.getState().opMode(action, action === 'init' ? choice : undefined);
      if (!r.ok) notify(r.error || `Could not ${action} the OpMode`, 'err');
    } catch (e) {
      notifyError(`Could not ${action} the OpMode`, e);
    } finally {
      setBusy(null);
    }
  };
  const big = height > 90;
  return (
    <div className={`bw-opmode ${big ? 'big' : ''}`}>
      <select className="select" value={choice} onChange={(e) => setChoice(e.target.value)} disabled={!connected || !!active} aria-label="OpMode">
        <option value="" disabled>
          Choose an OpMode…
        </option>
        {groups.map(([g, list]) => (
          <optgroup key={g} label={g}>
            {list.map((o) => (
              <option key={o.name} value={o.name}>
                {o.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <div className="row">
        {!active && (
          <button className={`btn primary ${busy === 'init' ? 'busy' : ''}`} disabled={!connected || !choice} onClick={() => run('init')}>
            INIT
          </button>
        )}
        {active?.state === 'INIT' && (
          <button className={`btn go ${busy === 'start' ? 'busy' : ''}`} onClick={() => run('start')}>
            ▶ START
          </button>
        )}
        <button className={`btn stop ${busy === 'stop' ? 'busy' : ''}`} disabled={!active} onClick={() => run('stop')}>
          ■ STOP
        </button>
        <span className={`badge ${active?.state === 'RUNNING' ? 'ok' : active ? 'warn' : 'off'}`}>
          {active ? (active.state === 'RUNNING' ? '● RUNNING' : '◐ INIT') : '○ stopped'}
        </span>
      </div>
    </div>
  );
}

export const opModeControl: WidgetDefinition<Record<string, never>> = {
  type: 'opmode-control',
  name: 'OpMode control',
  category: 'Robot',
  description: 'Choose an OpMode, then INIT, START, and STOP it from the laptop. The Driver Station stays the emergency stop.',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 3, h: 1 },
  defaultConfig: () => ({}),
  component: OpModeControl,
};

// ------------------------------------------------------------------------------------------------ telemetry

function Telemetry({ config, width }: WidgetProps<{ fontSize?: number }>) {
  const tel = useThrottledRobot((s) => s.telemetry);
  if (!tel || tel.items.length === 0) return <NoData text="No telemetry yet. Start an OpMode." />;
  return (
    <div className="bw-telemetry mono" style={{ fontSize: config.fontSize ?? (width > 500 ? 15 : 13) }} aria-live="off">
      {tel.items.map((it, i) => (
        <div key={i} className="bw-tel-line">
          {it.k ? (
            <>
              <span className="bw-tel-key">{it.k}:</span> <span>{it.v}</span>
            </>
          ) : (
            <span>{it.v}</span>
          )}
        </div>
      ))}
    </div>
  );
}

export const telemetry: WidgetDefinition<{ fontSize?: number }> = {
  type: 'telemetry',
  name: 'Telemetry',
  category: 'Robot',
  description: 'The Driver Station telemetry screen of the running OpMode, larger and easier to read.',
  defaultSize: { w: 5, h: 5 },
  minSize: { w: 3, h: 2 },
  defaultConfig: () => ({}),
  component: Telemetry,
  settings: ({ config, setConfig }) => (
    <Field label="Font size (px, empty = automatic)">
      <NumberInput value={config.fontSize} onChange={(fontSize) => setConfig({ fontSize })} />
    </Field>
  ),
};

// ------------------------------------------------------------------------------------------------ log

interface LogCfg {
  minLevel: LogLevel;
  source?: string;
}
const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];

function LogWidget({ config }: WidgetProps<LogCfg>) {
  const logs = useThrottledRobot((s) => s.logs);
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const min = LEVELS.indexOf(config.minLevel ?? 'info');
  const shown = useMemo(
    () => logs.filter((l) => LEVELS.indexOf(l.level) >= min && (!config.source || l.src === config.source)).slice(-400),
    [logs, min, config.source],
  );
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown]);
  if (shown.length === 0) return <NoData text="No messages yet." />;
  return (
    <div
      className="bw-log mono"
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {shown.map((l, i) => (
        <div key={i} className={`bw-log-line ${l.level}`}>
          <span className="muted">{formatClock(Date.now() - (robotNowMs() - l.ts), false)}</span>{' '}
          <b>{l.level === 'error' ? '✕' : l.level === 'warn' ? '!' : '·'}</b> <span className="muted">[{l.src}]</span> {l.msg}
        </div>
      ))}
    </div>
  );
}

export const logWidget: WidgetDefinition<LogCfg> = {
  type: 'log',
  name: 'Log',
  category: 'Robot',
  description: 'Messages from the robot: Kinetic messages, telemetry.log() lines, and OpMode events.',
  defaultSize: { w: 6, h: 3 },
  minSize: { w: 3, h: 2 },
  defaultConfig: () => ({ minLevel: 'info' }),
  component: LogWidget,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Lowest level shown">
        <div className="seg">
          {LEVELS.map((l) => (
            <button key={l} className={(config.minLevel ?? 'info') === l ? 'active' : ''} onClick={() => setConfig({ minLevel: l })}>
              {l}
            </button>
          ))}
        </div>
      </Field>
      <Field label="Only this source (empty = all)">
        <input className="input" value={config.source ?? ''} placeholder="e.g. telemetry, opmode, dashboard" onChange={(e) => setConfig({ source: e.target.value })} />
      </Field>
    </>
  ),
};

// ------------------------------------------------------------------------------------------------ alerts

function Alerts({ id }: WidgetProps<Record<string, never>>) {
  const logs = useThrottledRobot((s) => s.logs);
  const key = `kinetic.alerts.dismissed.${id}`;
  const [dismissed, setDismissed] = useState<number>(() => Number(localStorage.getItem(key) || 0));
  const alerts = useMemo(() => logs.filter((l) => l.src === 'notify' && l.ts > dismissed).slice(-50).reverse(), [logs, dismissed]);
  const clear = () => {
    const last = logs.length ? logs[logs.length - 1].ts : 0;
    setDismissed(last);
    try {
      localStorage.setItem(key, String(last));
    } catch {
      /* ignore */
    }
  };
  if (alerts.length === 0) return <NoData text="✓ No alerts" />;
  return (
    <div className="bw-alerts col">
      <div className="row">
        <span className="hint">{alerts.length} alert{alerts.length === 1 ? '' : 's'}</span>
        <span className="spacer" />
        <button className="btn ghost small" onClick={clear}>
          Dismiss all
        </button>
      </div>
      <div className="bw-alert-list stagger">
        {alerts.map((a, i) => {
          const [title, ...body] = a.msg.split('\n');
          return (
            <div key={`${a.ts}-${i}`} className={`bw-alert ${a.level}`} role={a.level === 'error' ? 'alert' : undefined}>
              <b>
                {a.level === 'error' ? '✕ ' : a.level === 'warn' ? '! ' : 'ℹ '}
                {title}
              </b>
              {body.length > 0 && <div className="hint">{body.join(' ')}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const alerts: WidgetDefinition<Record<string, never>> = {
  type: 'alerts',
  name: 'Alerts',
  category: 'Robot',
  description: 'Notifications the robot sent with Kinetic.notify(...), kept until you dismiss them.',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: () => ({}),
  component: Alerts,
};

export const robotWidgets = [matchTimer, opModeControl, telemetry, logWidget, alerts];
