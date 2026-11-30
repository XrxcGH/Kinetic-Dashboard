// Drive Station: the laptop version of the REV Driver Station screen.
// OpMode chooser (TeleOp / Autonomous, groups, search, recently used), INIT / START / STOP (Esc = STOP anywhere on
// this page), run state with elapsed time and an optional 30 s Autonomous auto-stop, a large telemetry mirror, and
// the virtual gamepad (on-screen controller, keyboard, or a controller plugged into the laptop).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OpModeInfo, OpModeStateMsg } from '@shared/protocol';
import { robotNowMs, useRobot } from '../robot/store';
import { notify, notifyError } from '../components/toast';
import { formatDuration } from '../components/format';
import { GamepadPanel } from '../components/gamepad/GamepadPanel';
import '../styles/driver.css';

// ------------------------------------------------------------------------------------------------ helpers

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

const RECENT_KEY = 'kinetic.driver.recent';
const MAX_RECENT = 5;
const AUTO_MS = 30_000;

function loadRecent(): string[] {
  try {
    const v = JSON.parse(lsGet(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

/** The OpMode currently INIT / RUNNING, or null ("$Stop$Robot$" and null mean none). */
function activeName(st: OpModeStateMsg | null): string | null {
  if (!st || st.state === 'STOPPED') return null;
  if (!st.name || st.name.startsWith('$')) return null;
  return st.name;
}

const FLAVOR_LABEL: Record<string, string> = { TELEOP: 'TeleOp', AUTONOMOUS: 'Autonomous', SYSTEM: 'System' };

type FlavorFilter = 'ALL' | 'TELEOP' | 'AUTONOMOUS';

/** Sends STOP; used by the button and the Esc key. */
async function sendStop(): Promise<void> {
  const st = useRobot.getState();
  if (st.status !== 'connected') {
    notify('Not connected to the robot. Use the Driver Station to stop the robot.', 'err');
    return;
  }
  try {
    const r = await st.opMode('stop');
    if (!r.ok) notifyError('STOP failed', r.error ?? 'the robot refused');
  } catch (e) {
    notifyError('STOP failed', e);
  }
}

// ------------------------------------------------------------------------------------------------ page

export default function DriverPage() {
  const [stopPing, setStopPing] = useState(0);

  // Esc = STOP, anywhere on this page (even while typing in the search box).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat) return;
      setStopPing((n) => n + 1);
      void sendStop();
    };
    // Capture phase, so it runs even when a dialog handles Esc itself.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return (
    <div className="ds-page page-anim">
      <div className="page-header">
        <h1>Drive Station</h1>
        <span className="page-sub">Choose, INIT, start, and stop OpModes from the laptop.</span>
        <div className="toolbar">
          <span className="hint">
            <span className="kbd">Esc</span> stops the OpMode
          </span>
        </div>
      </div>
      <div className="ds-grid">
        <OpModePanel stopPing={stopPing} />
        <TelemetryPanel />
        <GamepadPanel />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OpMode control

function OpModePanel({ stopPing }: { stopPing: number }) {
  const status = useRobot((s) => s.status);
  const opModes = useRobot((s) => s.opModes);
  const opState = useRobot((s) => s.opModeState);
  const controlOn = useRobot((s) => s.hello?.features.opmodeControl);
  const connected = status === 'connected';

  const [selected, setSelectedState] = useState<string | null>(() => lsGet('kinetic.driver.selected'));
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [busy, setBusy] = useState<null | 'init' | 'start'>(null);
  const [stopBusy, setStopBusy] = useState(false);

  const setSelected = useCallback((name: string | null) => {
    setSelectedState(name);
    if (name) lsSet('kinetic.driver.selected', name);
  }, []);

  const active = activeName(opState);
  const state = opState?.state ?? 'STOPPED';

  // Follow the robot: when an OpMode is INIT / RUNNING (maybe started from the Driver Station), select it.
  useEffect(() => {
    if (active) setSelected(active);
  }, [active, setSelected]);

  const pushRecent = (name: string) => {
    setRecent((r) => {
      const next = [name, ...r.filter((x) => x !== name)].slice(0, MAX_RECENT);
      lsSet(RECENT_KEY, JSON.stringify(next));
      return next;
    });
  };

  const selectedInfo = opModes.find((o) => o.name === selected);
  const canInit = connected && controlOn !== false && !!selectedInfo && state !== 'RUNNING';
  const canStart = connected && controlOn !== false && state === 'INIT';

  const why = !connected
    ? 'Connect to the robot to run OpModes.'
    : controlOn === false
      ? "This robot's Kinetic server cannot control OpModes (feature turned off)."
      : state === 'RUNNING'
        ? 'Stop the running OpMode before you INIT another one.'
        : !selected
          ? 'Choose an OpMode, then press INIT.'
          : !selectedInfo
            ? `"${selected}" is not on this robot.`
            : state === 'INIT'
              ? 'Initialized. Press START when ready.'
              : '';

  const doInit = async (name = selected) => {
    if (!name || busy) return;
    setBusy('init');
    try {
      const r = await useRobot.getState().opMode('init', name);
      if (!r.ok) notifyError(`INIT ${name} failed`, r.error ?? 'the robot refused');
      else pushRecent(name);
    } catch (e) {
      notifyError(`INIT ${name} failed`, e);
    } finally {
      setBusy(null);
    }
  };

  const doStart = async () => {
    if (busy) return;
    setBusy('start');
    try {
      const r = await useRobot.getState().opMode('start', active ?? selected ?? undefined);
      if (!r.ok) notifyError('START failed', r.error ?? 'the robot refused');
    } catch (e) {
      notifyError('START failed', e);
    } finally {
      setBusy(null);
    }
  };

  const doStop = async () => {
    setStopBusy(true);
    try {
      await sendStop();
    } finally {
      setStopBusy(false);
    }
  };

  return (
    <section className="panel ds-control">
      <RunStatus opState={opState} opModes={opModes} connected={connected} />

      <div className="ds-actions">
        <button
          className={`btn ds-btn ${state === 'INIT' ? 'warn' : 'primary'} ${busy === 'init' ? 'busy' : ''}`}
          disabled={!canInit}
          onClick={() => doInit()}
          title={selected ? `Initialize ${selected}` : 'Choose an OpMode first'}
        >
          <span className="ds-btn-label">INIT</span>
          <span className="ds-btn-sub truncate">{state === 'INIT' && active ? active : selected ?? 'no OpMode'}</span>
        </button>
        <button
          className={`btn ds-btn go ${busy === 'start' ? 'busy' : ''}`}
          disabled={!canStart}
          onClick={doStart}
          title={canStart ? `Start ${active ?? selected}` : 'INIT an OpMode first'}
        >
          <span className="ds-btn-label">▶ START</span>
          <span className="ds-btn-sub">{state === 'INIT' ? 'ready' : 'after INIT'}</span>
        </button>
        <button
          key={stopPing}
          className={`btn ds-btn stop ${stopPing ? 'ds-ping' : ''}`}
          onClick={doStop}
          title="Stop the OpMode (Esc)"
        >
          <span className="ds-btn-label">■ STOP</span>
          <span className="ds-btn-sub">{stopBusy ? <span className="spinner" /> : 'Esc'}</span>
        </button>
      </div>
      <div className={`ds-why hint ${state === 'INIT' ? 'text-warn' : ''}`}>{why || ' '}</div>

      <OpModeChooser
        opModes={opModes}
        selected={selected}
        active={active}
        activeState={state}
        recent={recent}
        connected={connected}
        onSelect={setSelected}
        onInit={(name) => {
          setSelected(name);
          if (connected && controlOn !== false && state !== 'RUNNING') void doInit(name);
        }}
      />
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ run state + clock

const RunStatus = memo(function RunStatus({
  opState,
  opModes,
  connected,
}: {
  opState: OpModeStateMsg | null;
  opModes: OpModeInfo[];
  connected: boolean;
}) {
  const [, setTick] = useState(0);
  const [autoStop, setAutoStopState] = useState(() => lsGet('kinetic.driver.autoStop') !== '0');
  const stoppedFor = useRef<number | null>(null);

  const active = activeName(opState);
  const state = opState?.state ?? 'STOPPED';
  const flavor = active ? opModes.find((o) => o.name === active)?.flavor : undefined;
  const isAuto = flavor === 'AUTONOMOUS';

  // Local performance.now() at which the current state began (from the robot's ts when the clock is known).
  const startLocal = useMemo(() => {
    if (!opState) return null;
    const now = robotNowMs();
    return now > 0 ? performance.now() - Math.max(0, now - opState.ts) : performance.now();
  }, [opState]);

  useEffect(() => {
    if (!connected || state === 'STOPPED') return;
    const id = window.setInterval(() => setTick((t) => t + 1), 100);
    return () => window.clearInterval(id);
  }, [connected, state]);

  const elapsed = startLocal == null ? 0 : performance.now() - startLocal;
  const countdown = isAuto && state === 'RUNNING' && autoStop;
  const remaining = Math.max(0, AUTO_MS - elapsed);

  // Autonomous auto-stop at 30 s (once per run).
  useEffect(() => {
    if (!countdown || !opState || remaining > 0) return;
    if (stoppedFor.current === opState.ts) return;
    stoppedFor.current = opState.ts;
    notify('Autonomous reached 30 seconds: STOP sent.', 'info');
    void sendStop();
  });

  const setAutoStop = (on: boolean) => {
    setAutoStopState(on);
    lsSet('kinetic.driver.autoStop', on ? '1' : '0');
  };

  const stateClass = !connected ? 'muted' : state === 'RUNNING' ? 'text-go' : state === 'INIT' ? 'text-warn' : 'muted';

  return (
    <div className="ds-status">
      <div className="ds-status-main">
        <div className="ds-status-left">
          <div className="label">{active ? (FLAVOR_LABEL[flavor ?? ''] ?? 'OpMode') : 'OpMode'}</div>
          <div className={`ds-state-word ${stateClass}`} key={`${state}-${connected}`}>
            {connected ? state : 'OFFLINE'}
          </div>
          <div className="ds-active-name truncate" title={active ?? undefined}>
            {connected ? active ?? 'No OpMode running' : 'Not connected to the robot'}
          </div>
        </div>
        <div className="ds-status-right">
          <div className="label">{countdown ? 'Autonomous left' : state === 'STOPPED' ? 'Elapsed' : `${state === 'INIT' ? 'In INIT' : 'Running'} for`}</div>
          <div className={`ds-clock num-big ${countdown && remaining < 5000 ? 'text-stop' : ''}`}>
            {connected && state !== 'STOPPED' ? formatDuration(countdown ? remaining : elapsed, true) : '–:––'}
          </div>
        </div>
      </div>
      {countdown && (
        <div className="ds-auto-bar" title="Autonomous period (30 s)">
          <div className="ds-auto-fill" style={{ width: `${(remaining / AUTO_MS) * 100}%` }} />
        </div>
      )}
      <label className="checkbox hint ds-autostop">
        <input type="checkbox" checked={autoStop} onChange={(e) => setAutoStop(e.target.checked)} />
        Stop Autonomous OpModes after 30 seconds (while this page is open)
      </label>
    </div>
  );
});

// ------------------------------------------------------------------------------------------------ chooser

interface ChooserProps {
  opModes: OpModeInfo[];
  selected: string | null;
  active: string | null;
  activeState: string;
  recent: string[];
  connected: boolean;
  onSelect(name: string): void;
  onInit(name: string): void;
}

interface Section {
  key: string;
  title: string;
  groups: Array<{ group: string; items: OpModeInfo[] }>;
}

function OpModeChooser({ opModes, selected, active, activeState, recent, connected, onSelect, onInit }: ChooserProps) {
  const [query, setQuery] = useState('');
  const [flavor, setFlavorState] = useState<FlavorFilter>(() => {
    const v = lsGet('kinetic.driver.flavor');
    return v === 'TELEOP' || v === 'AUTONOMOUS' ? v : 'ALL';
  });
  const listRef = useRef<HTMLDivElement>(null);

  const setFlavor = (f: FlavorFilter) => {
    setFlavorState(f);
    lsSet('kinetic.driver.flavor', f);
  };

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      opModes.filter(
        (o) =>
          (flavor === 'ALL' || o.flavor === flavor) &&
          (!q || o.name.toLowerCase().includes(q) || o.group.toLowerCase().includes(q)),
      ),
    [opModes, flavor, q],
  );

  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    if (!q) {
      const rec = recent
        .map((n) => opModes.find((o) => o.name === n))
        .filter((o): o is OpModeInfo => !!o && (flavor === 'ALL' || o.flavor === flavor));
      if (rec.length) out.push({ key: 'recent', title: 'Recently used', groups: [{ group: '', items: rec }] });
    }
    for (const fl of ['TELEOP', 'AUTONOMOUS', 'SYSTEM'] as const) {
      const items = filtered.filter((o) => o.flavor === fl);
      if (!items.length) continue;
      const byGroup = new Map<string, OpModeInfo[]>();
      for (const o of items) {
        const g = byGroup.get(o.group) ?? [];
        g.push(o);
        byGroup.set(o.group, g);
      }
      const groups = Array.from(byGroup.entries())
        .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
        .map(([group, list]) => ({ group, items: list.slice().sort((a, b) => a.name.localeCompare(b.name)) }));
      out.push({ key: fl, title: FLAVOR_LABEL[fl], groups });
    }
    return out;
  }, [filtered, recent, opModes, flavor, q]);

  // Flat order (without the recent section) for arrow-key navigation in the search box.
  const flat = useMemo(() => sections.filter((s) => s.key !== 'recent').flatMap((s) => s.groups.flatMap((g) => g.items)), [sections]);

  const move = (dir: 1 | -1) => {
    if (!flat.length) return;
    const i = flat.findIndex((o) => o.name === selected);
    const next = flat[i < 0 ? (dir > 0 ? 0 : flat.length - 1) : (i + dir + flat.length) % flat.length];
    onSelect(next.name);
    requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLElement>(`[data-op="${CSS.escape(next.name)}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  };

  const counts = useMemo(() => {
    let t = 0;
    let a = 0;
    for (const o of opModes) {
      if (o.flavor === 'TELEOP') t++;
      else if (o.flavor === 'AUTONOMOUS') a++;
    }
    return { t, a };
  }, [opModes]);

  return (
    <div className="ds-chooser">
      <div className="ds-chooser-bar">
        <input
          className="input ds-search"
          placeholder="Search OpModes…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              move(1);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              move(-1);
            } else if (e.key === 'Enter') {
              if (!flat.some((o) => o.name === selected) && flat[0]) onSelect(flat[0].name);
            }
          }}
          title="Type to filter; arrow keys move the selection; double-click an OpMode to INIT it"
        />
        <div className="seg">
          <button className={flavor === 'ALL' ? 'active' : ''} onClick={() => setFlavor('ALL')}>
            All
          </button>
          <button className={flavor === 'TELEOP' ? 'active' : ''} onClick={() => setFlavor('TELEOP')}>
            TeleOp <span className="ds-count">{counts.t}</span>
          </button>
          <button className={flavor === 'AUTONOMOUS' ? 'active' : ''} onClick={() => setFlavor('AUTONOMOUS')}>
            Auto <span className="ds-count">{counts.a}</span>
          </button>
        </div>
      </div>

      <div className="ds-list" ref={listRef}>
        {!connected && opModes.length === 0 ? (
          <div className="empty">Connect to the robot to see its OpModes.</div>
        ) : opModes.length === 0 ? (
          <div className="empty">The robot has not sent its OpMode list yet.</div>
        ) : sections.length === 0 ? (
          <div className="empty">No OpMode matches “{query}”.</div>
        ) : (
          sections.map((sec) => (
            <div key={sec.key} className="ds-section fade-in">
              <div className="ds-section-title">{sec.title}</div>
              {sec.groups.map((g) => (
                <div key={g.group || '_'} className="ds-group">
                  {g.group && sec.key !== 'recent' && <div className="ds-group-title truncate">{g.group}</div>}
                  {g.items.map((o) => {
                    const isActive = o.name === active;
                    return (
                      <button
                        key={o.name}
                        data-op={o.name}
                        className={`ds-item ${o.name === selected ? 'selected' : ''} ${isActive ? 'active' : ''}`}
                        onClick={() => onSelect(o.name)}
                        onDoubleClick={() => onInit(o.name)}
                        title={`${o.name}${o.group ? ` (${o.group})` : ''}: double-click to INIT`}
                      >
                        <span className={`ds-flavor ${o.flavor === 'AUTONOMOUS' ? 'auto' : o.flavor === 'TELEOP' ? 'tele' : 'sys'}`}>
                          {o.flavor === 'AUTONOMOUS' ? 'A' : o.flavor === 'TELEOP' ? 'T' : 'S'}
                        </span>
                        <span className="ds-item-name truncate">{o.name}</span>
                        {sec.key === 'recent' && o.group && <span className="ds-item-group truncate">{o.group}</span>}
                        {isActive && (
                          <span className={`badge ${activeState === 'RUNNING' ? 'ok' : 'warn'}`}>{activeState}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ telemetry mirror

function TelemetryPanel() {
  const telemetry = useRobot((s) => s.telemetry);
  const status = useRobot((s) => s.status);
  const logs = useRobot((s) => s.logs);
  const [font, setFontState] = useState(() => {
    const n = Number(lsGet('kinetic.driver.telFont'));
    return Number.isFinite(n) && n >= 11 && n <= 44 ? n : 18;
  });
  const setFont = (n: number) => {
    const v = Math.max(11, Math.min(44, n));
    setFontState(v);
    lsSet('kinetic.driver.telFont', String(v));
  };

  const telLog = useMemo(() => {
    const out = [];
    for (let i = logs.length - 1; i >= 0 && out.length < 6; i--) if (logs[i].src === 'telemetry') out.push(logs[i]);
    return out.reverse();
  }, [logs]);

  const connected = status === 'connected';
  const items = telemetry?.items ?? [];

  return (
    <section className="panel ds-tel">
      <div className="panel-title">
        <span>Telemetry</span>
        {telemetry?.opMode && (
          <span className="chip truncate" title={telemetry.opMode}>
            {telemetry.opMode}
          </span>
        )}
        <TelemetryAge ts={telemetry?.ts ?? null} connected={connected} />
        <span className="spacer" />
        <button className="btn small ghost" onClick={() => setFont(font - 2)} title="Smaller text" disabled={font <= 11}>
          A−
        </button>
        <button className="btn small ghost" onClick={() => setFont(font + 2)} title="Larger text" disabled={font >= 44}>
          A+
        </button>
      </div>
      <div className="ds-tel-body" style={{ fontSize: font }}>
        {!connected && !telemetry ? (
          <div className="empty">Not connected. Telemetry shows up here while an OpMode runs.</div>
        ) : items.length === 0 ? (
          <div className="empty">No telemetry yet. Start an OpMode that calls telemetry.update().</div>
        ) : (
          items.map((it, i) =>
            it.k != null && it.k !== '' ? (
              <div key={`${i}:${it.k}`} className="ds-tel-row">
                <span className="ds-tel-k">{it.k}</span>
                <span className="ds-tel-sep">:</span>
                <span className="ds-tel-v">{it.v}</span>
              </div>
            ) : (
              <div key={`${i}:line`} className="ds-tel-line">
                {it.v}
              </div>
            ),
          )
        )}
        {telLog.length > 0 && (
          <div className="ds-tel-log">
            {telLog.map((l, i) => (
              <div key={`${l.ts}:${i}`} className={`ds-tel-logline ${l.level}`}>
                {l.msg}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function TelemetryAge({ ts, connected }: { ts: number | null; connected: boolean }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  if (ts == null || !connected) return null;
  const now = robotNowMs();
  if (now <= 0) return null;
  const age = Math.max(0, now - ts);
  if (age < 1500) return <span className="badge ok">live</span>;
  return (
    <span className="badge off" title="Time since the last telemetry.update()">
      {age < 60_000 ? `${(age / 1000).toFixed(0)} s ago` : `${Math.floor(age / 60_000)} min ago`}
    </span>
  );
}
