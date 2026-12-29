// OpMode Control: the laptop version of the REV Driver Station screen.
// Staged flow: 1 choose an OpMode (TeleOp / Autonomous, groups, search, recently used) -> 2 INIT -> 3 START, with STOP
// always available (Esc = STOP on every page: robot/autoStop.ts, which flashes this page's STOP button).  Shows the run
// state with elapsed time and the countdown of the app-wide Autonomous auto-stop at the end of the season's AUTO period
// (lib/season.ts; its switch is the app setting autoStopAuto), a large telemetry mirror, and the virtual gamepad
// (on-screen controller, keyboard, or a controller plugged into the laptop).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OpModeInfo, OpModeStateMsg } from '@shared/protocol';
import { robotNowMs, useRobot } from '../robot/store';
import { formatDuration } from '../lib/format';
import { Switch } from '../components/Switch';
import { GamepadPanel } from './driver/gamepad/GamepadPanel';
import { notifyOpModeFailed, sendStop } from '../robot/stopOpMode';
import { ESC_STOP_EVENT } from '../robot/autoStop';
import { useAutoStopAuto } from '../lib/appSettings';
import { rovingKeyDown, rovingTabIndex } from '../lib/a11y';
import { COMPETITION_SETTINGS_PLACE, NotConnected, useCompetitionOffKind, type CompetitionOff } from '../components/notConnected';
import { PRODUCT } from '@shared/names';
import { readLS, writeLS } from '../lib/storage';
import { OPMODE, TELEMETRY } from '../robot/contact';
import { activeOpModeName, useOldSince } from '../robot/selectors';
import { initSwapShort, initSwapText, pickOpMode, useConfirmInit, useInitSwap } from '../robot/initGuard';
import { UseInit } from '../components/UseInit';
import { OFF_NOT_RESPONDING, opModeButtonTitles } from '../robot/opMode';
import { autoNoticeText, useAutoNotice } from '../robot/autoNotice';
import { NOT_RESPONDING, useNotResponding } from '../robot/reach';
import { useUnknownOpMode } from '../robot/lastOpMode';
import { secondsLabel, secondsWords, useSeasonTiming } from '../lib/season';
import './driver/driver.css';
import { LINE_ICONS, LineIcon, type LineIconProps } from '../components/LineIcon';
import { LastValues } from '../components/LastValues';
import { AutoTransitionLine } from '../components/OpModeRunner';
import { KineticLoader } from '../components/brand/KineticMark';
import { groupLabel, opModeGroups } from '../lib/opModeOrder';

// ------------------------------------------------------------------------------------------------ helpers

const RECENT_KEY = 'kinetic.driver.recent';
const MAX_RECENT = 5;

function loadRecent(): string[] {
  try {
    const v = JSON.parse(readLS(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

const FLAVOR_LABEL: Record<string, string> = { TELEOP: 'TeleOp', AUTONOMOUS: 'Autonomous', SYSTEM: 'System' };
const FLAVOR_TAG: Record<string, string> = { TELEOP: 'TeleOp', AUTONOMOUS: 'Auto', SYSTEM: 'System' };

/** A running OpMode of a robot that is not responding. */
const WAS_RUNNING = 'Was running';

type FlavorFilter = 'ALL' | 'TELEOP' | 'AUTONOMOUS';

// ------------------------------------------------------------------------------------------------ icons

const IC = LINE_ICONS;
const Icon = (p: LineIconProps) => <LineIcon className="ds-ic" {...p} />;

// ------------------------------------------------------------------------------------------------ page

export default function DriverPage() {
  const [stopPing, setStopPing] = useState(0);

  // Esc = STOP is app-wide (robot/autoStop.ts, registered by App.tsx); here it only flashes the STOP button.
  useEffect(() => {
    const onPing = () => setStopPing((n) => n + 1);
    window.addEventListener(ESC_STOP_EVENT, onPing);
    return () => window.removeEventListener(ESC_STOP_EVENT, onPing);
  }, []);

  return (
    <div className="ds-page page-anim">
      <div className="page-header">
        <h1>OpMode Control</h1>
        <span className="page-sub">Choose an OpMode, INIT it, then start and stop it from the laptop.</span>
        <div className="toolbar">
          <span className="ds-esc-hint">
            <span className="kbd">Esc</span> stops the OpMode on every page
          </span>
        </div>
      </div>
      <div className="ds-grid">
        <OpModeControl stopPing={stopPing} />
        <GamepadPanel />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OpMode control

type StepState = 'done' | 'current' | 'todo';

function OpModeControl({ stopPing }: { stopPing: number }) {
  const status = useRobot((s) => s.status);
  const opModes = useRobot((s) => s.opModes);
  const opState = useRobot((s) => s.opModeState);
  const controlOn = useRobot((s) => s.hello?.features.opmodeControl);
  const noLibrary = useRobot((s) => s.noLibrary);
  const connected = status === 'connected';
  const quiet = useNotResponding();
  // Competition mode keeps Kinetic off the robot on purpose: say so instead of "connect" (Connect is disabled).
  const competition = useCompetitionOffKind();

  const [selected, setSelectedState] = useState<string | null>(() => readLS('kinetic.driver.selected'));
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [busy, setBusy] = useState<null | 'init' | 'start'>(null);
  const [stopBusy, setStopBusy] = useState(false);

  const setSelected = useCallback((name: string | null) => {
    setSelectedState(name);
    if (name) writeLS('kinetic.driver.selected', name);
    pickOpMode(name ?? '');
  }, []);

  const active = activeOpModeName(opState);
  const state = opState?.state ?? 'STOPPED';

  // An OpMode in INIT or running that was initialized elsewhere (the Driver Station, another laptop) is shown and can be
  // started here; it never changes `selected`, the person's own choice.
  const swap = useInitSwap();
  const { focusRef, confirm } = useConfirmInit<HTMLDivElement>();
  const foreign = !!active && active !== selected;

  const pushRecent = (name: string) => {
    setRecent((r) => {
      const next = [name, ...r.filter((x) => x !== name)].slice(0, MAX_RECENT);
      writeLS(RECENT_KEY, JSON.stringify(next));
      return next;
    });
  };

  const selectedInfo = opModes.find((o) => o.name === selected);
  const canInit = connected && !quiet && controlOn !== false && !!selectedInfo && state !== 'RUNNING';
  const canStart = connected && !quiet && controlOn !== false && state === 'INIT' && !swap;
  const titles = opModeButtonTitles({
    connected,
    notResponding: quiet,
    competition: !!competition,
    controlOn,
    state,
    selected: selectedInfo?.name ?? null,
    inInit: active,
    missing: selected && !selectedInfo && opModes.length ? selected : null,
    unconfirmed: swap?.to,
  });

  const notice = useAutoNotice();
  const unknownOp = useUnknownOpMode();
  const why = !connected
    ? competition === 'local'
      ? `Competition mode is on, so ${PRODUCT} does not connect to the robot. Turn it off in ${COMPETITION_SETTINGS_PLACE} to run OpModes from here.`
      : competition === 'robot'
        ? 'The robot has competition mode on, so run OpModes from the Driver Station.'
        : noLibrary
          ? `The robot's code has no ${PRODUCT} library, so run OpModes from the Driver Station for now.`
          : `Connect to the robot to run OpModes.${unknownOp?.includes('last seen') ? ` OpMode: ${unknownOp}.` : ''}`
    : quiet
      ? `${OFF_NOT_RESPONDING}, so INIT and START are off until it answers.`
    : controlOn === false
      ? "This robot's Kinetic server cannot control OpModes (feature turned off)."
      : swap
        ? initSwapText(swap)
      : notice
        ? autoNoticeText(notice)
      : state === 'RUNNING'
        ? `${foreign ? `${active} was not picked here. ` : ''}Stop the running OpMode before you INIT another one.`
      : state === 'INIT' && foreign
        ? `${active} was not picked here. START runs it.`
        : !selected
          ? 'Choose an OpMode, then press INIT.'
          : !selectedInfo
            ? `"${selected}" is not on the robot now.`
            : state === 'INIT'
              ? `Press START to run ${active}.`
              : `Press INIT to initialize ${selected}.`;

  const doInit = async (name = selected) => {
    if (!name || busy) return;
    pickOpMode(name);
    setBusy('init');
    try {
      const r = await useRobot.getState().opMode('init', name);
      if (!r.ok) notifyOpModeFailed('init', r.error ?? '');
      else pushRecent(name);
    } catch (e) {
      notifyOpModeFailed('init', e);
    } finally {
      setBusy(null);
    }
  };

  const doStart = async () => {
    if (busy) return;
    setBusy('start');
    try {
      const r = await useRobot.getState().opMode('start', active ?? selected ?? undefined);
      if (!r.ok) notifyOpModeFailed('start', r.error ?? '');
    } catch (e) {
      notifyOpModeFailed('start', e);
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

  // The three stages: choose -> INIT -> START.
  const chosen = !!active || !!selectedInfo;
  const steps: Array<{ n: number; label: string; detail: string; state: StepState }> = [
    {
      n: 1,
      label: 'Choose',
      detail: chosen ? (active ?? selected ?? '') : 'Pick an OpMode',
      state: chosen ? 'done' : 'current',
    },
    {
      n: 2,
      label: 'INIT',
      detail: state === 'INIT' ? 'Initialized' : state === 'RUNNING' ? 'Done' : 'Initialize it',
      state: state === 'INIT' || state === 'RUNNING' ? 'done' : chosen ? 'current' : 'todo',
    },
    {
      n: 3,
      label: 'START',
      detail: state === 'RUNNING' ? (quiet ? WAS_RUNNING : 'Running') : 'Run it',
      state: state === 'RUNNING' ? 'done' : state === 'INIT' ? 'current' : 'todo',
    },
  ];
  const whyTone = !connected || quiet || controlOn === false ? 'off' : notice || swap || state === 'INIT' ? 'warn' : state === 'RUNNING' ? 'run' : '';

  return (
    <>
      <section className="panel ds-choose" aria-labelledby="ds-choose-title">
        <div className="ds-card-head">
          <span className={`ds-step-num ${chosen ? 'done' : ''}`} aria-hidden="true">
            {chosen ? <Icon d={IC.check} size={14} /> : 1}
          </span>
          <h2 id="ds-choose-title" className="ds-card-title">
            Choose an OpMode
          </h2>
          <span className="spacer" />
          {opModes.length > 0 && <span className="ds-card-meta">{opModes.length} on the robot</span>}
        </div>
        <OpModeChooser
          opModes={opModes}
          selected={selected}
          active={active}
          activeState={state}
          quiet={quiet}
          recent={recent}
          connected={connected}
          onSelect={setSelected}
          onInit={(name) => {
            setSelected(name);
            if (connected && !quiet && controlOn !== false && state !== 'RUNNING') void doInit(name);
          }}
        />
      </section>

      <div className="ds-col-run">
        <section className="panel ds-run" aria-label="Run the OpMode">
          <RunStatus opState={opState} opModes={opModes} connected={connected} quiet={quiet} competition={competition} />

          {/* The confirmation lies on the steps, right above the buttons: it moves none of them, and small windows show it. */}
          <div className={swap ? 'ds-swapped' : undefined}>
            {swap && (
              <div className="ds-swap">
                <span className="ds-swap-text" title={initSwapText(swap)}>
                  {initSwapShort(swap)}. Confirm it to START.
                </span>
                <UseInit key={swap.to} name={swap.to} onUse={() => confirm(swap.to)} />
              </div>
            )}
            <ol className="ds-steps" aria-label="Steps to run an OpMode">
              {steps.map((s) => (
                <li key={s.n} className={`ds-step ${s.state}`} aria-current={s.state === 'current' ? 'step' : undefined}>
                  <span className="ds-step-dot" aria-hidden="true">
                    {s.state === 'done' ? <Icon d={IC.check} size={13} /> : s.n}
                  </span>
                  <span className="ds-step-text">
                    <span className="ds-step-label">{s.label}</span>
                    <span className="ds-step-detail truncate" title={s.detail}>
                      {s.detail}
                    </span>
                  </span>
                  <span className="sr-only">{s.state === 'done' ? ' (done)' : s.state === 'current' ? ' (next)' : ''}</span>
                </li>
              ))}
            </ol>
          </div>

          <div ref={focusRef} tabIndex={-1} className="ds-actions" role="group" aria-label="OpMode controls">
            <button
              className={`btn ds-btn ds-btn-init ${state === 'INIT' ? '' : 'primary'} ${busy === 'init' ? 'ds-pending' : ''}`}
              disabled={!canInit}
              aria-busy={busy === 'init'}
              onClick={() => doInit()}
              title={titles.init}
            >
              <span className="ds-btn-icon">{busy === 'init' ? <span className="spinner lg" /> : <Icon d={IC.power} size={26} />}</span>
              <span className="ds-btn-label">INIT</span>
              <span className="ds-btn-sub truncate" title={selected ?? undefined}>
                {selected ?? 'None chosen'}
              </span>
            </button>
            <button
              className={`btn ds-btn ds-btn-start go ${busy === 'start' ? 'ds-pending' : ''} ${canStart ? 'ds-ready' : ''}`}
              disabled={!canStart}
              aria-busy={busy === 'start'}
              onClick={doStart}
              title={titles.start}
            >
              <span className="ds-btn-icon">{busy === 'start' ? <span className="spinner lg" /> : <Icon d={IC.play} size={26} solid />}</span>
              <span className="ds-btn-label">START</span>
              <span className="ds-btn-sub truncate" title={state === 'INIT' ? active ?? undefined : undefined}>
                {state === 'INIT' ? active : state === 'RUNNING' ? (quiet ? WAS_RUNNING : 'Running') : 'After INIT'}
              </span>
            </button>
            <button
              key={stopPing}
              className={`btn ds-btn ds-btn-stop stop op-stop ${stopPing ? 'ds-ping' : ''} ${stopBusy ? 'ds-pending-soft' : ''}`}
              aria-busy={stopBusy}
              onClick={doStop}
              title="Stop the OpMode (Esc)"
            >
              <span className="ds-btn-icon">{stopBusy ? <span className="spinner lg" /> : <Icon d={IC.stop} size={26} solid />}</span>
              <span className="ds-btn-label">STOP</span>
              <span className="ds-btn-sub">
                Press <span className="ds-btn-key">Esc</span>
              </span>
            </button>
          </div>
          {/* "then TeleOp: <name>" for the Autonomous in INIT or running, else for the picked one; under the buttons, so they stay */}
          <AutoTransitionLine info={connected && active ? opModes.find((o) => o.name === active) : selectedInfo} />

          <div className={`ds-why ${whyTone}`} role="status" aria-live="polite">
            {why}
          </div>
        </section>

        <TelemetryPanel />
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ run state + clock

const RunStatus = memo(function RunStatus({
  opState,
  opModes,
  connected,
  quiet,
  competition,
}: {
  opState: OpModeStateMsg | null;
  opModes: OpModeInfo[];
  connected: boolean;
  /** The robot is connected but silent: the state and the time are the last ones known, so nothing reads as live. */
  quiet: boolean;
  /** Competition mode keeps Kinetic off the robot (the pill and the OpMode line say so). */
  competition: CompetitionOff;
}) {
  const [, setTick] = useState(0);
  const { autoS } = useSeasonTiming();
  const autoMs = autoS * 1000;
  // The app-wide auto-stop's setting (robot/autoStop.ts sends the STOP on every page); this card shows its countdown.
  const [autoStop, setAutoStop] = useAutoStopAuto();

  const active = activeOpModeName(opState);
  const unknownOp = useUnknownOpMode();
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
    if (!connected || quiet || state === 'STOPPED') return;
    const id = window.setInterval(() => setTick((t) => t + 1), 100);
    return () => window.clearInterval(id);
  }, [connected, quiet, state]);

  // A replay runs on its own clock: it can pause, and play faster or slower.
  const replay = useRobot((s) => s.source === 'replay');
  // While the robot is silent, the time stays at the last contact.
  const oldAt = useOldSince([OPMODE]);
  const elapsed = replay ? Math.max(0, robotNowMs() - (opState?.ts ?? 0)) : startLocal == null ? 0 : Math.max(0, (oldAt ?? performance.now()) - startLocal);
  const countdown = isAuto && state === 'RUNNING' && autoStop && autoS > 0;
  const remaining = Math.max(0, autoMs - elapsed);

  const pill = !connected
    ? competition
      ? { cls: 'off', word: 'Off', icon: <Icon d={IC.power} size={18} /> }
      : { cls: 'off', word: 'Not connected', icon: <Icon d={IC.plug} size={18} /> }
    : quiet
      ? { cls: 'off', word: NOT_RESPONDING, icon: <Icon d={IC.plug} size={18} /> }
    : state === 'RUNNING'
      ? { cls: 'run', word: 'Running', icon: <span className="ds-pill-live" /> }
      : state === 'INIT'
        ? { cls: 'init', word: 'Initialized', icon: <Icon d={IC.pause} size={18} /> }
        : unknownOp
          ? { cls: 'off', word: 'Unknown', icon: <Icon d={IC.plug} size={18} /> }
          : { cls: 'idle', word: 'Stopped', icon: <Icon d={IC.stop} size={16} solid /> };

  const clockLabel = quiet && state !== 'STOPPED' ? 'Last known time' : countdown ? 'Autonomous left' : state === 'STOPPED' || !connected ? 'Elapsed' : state === 'INIT' ? 'In INIT for' : 'Running for';
  const low = countdown && !quiet && remaining < 5000;

  return (
    <div className="ds-status">
      <div className="ds-status-main">
        <div className="ds-status-left">
          <div className={`ds-pill ${pill.cls}`} key={`${state}-${connected}-${quiet}`} role="status" aria-live="polite">
            {pill.icon}
            <span>{pill.word}</span>
          </div>
          <div className="ds-active">
            <span className="ds-active-kind">{active ? (FLAVOR_LABEL[flavor ?? ''] ?? 'OpMode') : 'OpMode'}</span>
            <span className="ds-active-name truncate" title={active ?? unknownOp ?? undefined}>
              {connected ? active ?? unknownOp ?? 'None running' : competition ? 'Competition mode is on' : unknownOp}
            </span>
          </div>
        </div>
        <div className="ds-status-right">
          <div className="label">{clockLabel}</div>
          <div className={`ds-clock num-big ${low ? 'low' : ''} ${connected && !quiet && state !== 'STOPPED' ? 'live' : ''}`}>
            {connected && state !== 'STOPPED' ? formatDuration(countdown ? remaining : elapsed, true) : '0:00'}
          </div>
        </div>
      </div>
      {/* until an Autonomous runs it only keeps its place, so INIT, START, and STOP under it never move */}
      {autoStop && autoS > 0 && !countdown && <div className="ds-auto-bar" style={{ visibility: 'hidden' }} />}
      {countdown && (
        <div className="ds-auto-bar" title={`Autonomous period (${secondsLabel(autoS)})`} role="progressbar" aria-label="Autonomous time left" aria-valuemin={0} aria-valuemax={autoS} aria-valuenow={Math.round(remaining / 1000)}>
          <div className={`ds-auto-fill ${low ? 'low' : ''}`} style={{ transform: `scaleX(${autoMs > 0 ? remaining / autoMs : 0})` }} />
        </div>
      )}
      <div className="ds-autostop" title="On every page. In the AUTO of a practice match, the match sends that STOP itself.">
        <Switch checked={autoStop} onChange={setAutoStop} label={`Stop Autonomous OpModes after ${secondsWords(autoS)}`} />
        <span className="hint">On every page. In the AUTO of a practice match, the match sends that STOP itself.</span>
      </div>
    </div>
  );
});

// ------------------------------------------------------------------------------------------------ chooser

interface ChooserProps {
  opModes: OpModeInfo[];
  selected: string | null;
  active: string | null;
  activeState: string;
  /** The robot is silent: the active OpMode is the last one known. */
  quiet: boolean;
  recent: string[];
  connected: boolean;
  onSelect(name: string): void;
  onInit(name: string): void;
}

interface Section {
  key: string;
  title: string;
  groups: Array<{ group: string; label: string; items: OpModeInfo[] }>;
}

function OpModeChooser({ opModes, selected, active, activeState, quiet, recent, connected, onSelect, onInit }: ChooserProps) {
  const [query, setQuery] = useState('');
  const [flavor, setFlavorState] = useState<FlavorFilter>(() => {
    const v = readLS('kinetic.driver.flavor');
    return v === 'TELEOP' || v === 'AUTONOMOUS' ? v : 'ALL';
  });
  const listRef = useRef<HTMLDivElement>(null);

  const setFlavor = (f: FlavorFilter) => {
    setFlavorState(f);
    writeLS('kinetic.driver.flavor', f);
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
      if (rec.length) out.push({ key: 'recent', title: 'Recently used', groups: [{ group: '', label: '', items: rec }] });
    }
    for (const fl of ['TELEOP', 'AUTONOMOUS', 'SYSTEM'] as const) {
      const items = filtered.filter((o) => o.flavor === fl);
      if (!items.length) continue;
      out.push({ key: fl, title: FLAVOR_LABEL[fl], groups: opModeGroups(items) });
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

  const filters: Array<{ id: FlavorFilter; label: string; count?: number }> = [
    { id: 'ALL', label: 'All' },
    { id: 'TELEOP', label: 'TeleOp', count: counts.t },
    { id: 'AUTONOMOUS', label: 'Auto', count: counts.a },
  ];

  return (
    <div className="ds-chooser">
      <div className="ds-chooser-bar">
        <div className="ds-search-wrap">
          <Icon d={IC.search} size={15} />
          <input
            className="input ds-search"
            placeholder="Search OpModes…"
            aria-label="Search OpModes"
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
        </div>
        <div className="seg ds-flavor-seg" role="radiogroup" aria-label="Show" onKeyDown={(e) => rovingKeyDown(e, filters.map((f) => f.id), flavor, setFlavor)}>
          {filters.map((f, i) => (
            <button key={f.id} role="radio" aria-checked={flavor === f.id} tabIndex={rovingTabIndex(filters.map((x) => x.id), flavor, i)} className={flavor === f.id ? 'active' : ''} onClick={() => setFlavor(f.id)}>
              {f.label}
              {f.count != null && <span className="ds-count">{f.count}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="ds-list" ref={listRef}>
        {!connected && opModes.length === 0 ? (
          <NotConnected className="ds-empty" iconNode={<Icon d={IC.plug} size={26} />} what="its OpModes" />
        ) : opModes.length === 0 ? (
          <div className="empty ds-empty">
            <span className="empty-icon">
              {/* It picks up from the connecting loader, so it shows at once instead of blanking the tile. */}
              <KineticLoader size={26} delayMs={0} />
            </span>
            <div className="empty-title">Waiting for the OpMode list</div>
            <div className="empty-hint">The robot has not sent its OpModes yet.</div>
          </div>
        ) : sections.length === 0 ? (
          <div className="empty ds-empty">
            <span className="empty-icon">
              <Icon d={IC.search} size={26} />
            </span>
            <div className="empty-title">No OpMode matches</div>
            <div className="empty-hint">
              {q ? `Nothing matches “${query.trim()}”` : 'Nothing matches this filter'}.{' '}
              <button
                className="ds-link"
                onClick={() => {
                  setQuery('');
                  setFlavor('ALL');
                }}
              >
                Show all OpModes
              </button>
            </div>
          </div>
        ) : (
          sections.map((sec) => (
            <div key={sec.key} className="ds-section">
              <div className="ds-section-title">
                <span>{sec.title}</span>
                <span className="ds-section-n">{sec.groups.reduce((n, g) => n + g.items.length, 0)}</span>
              </div>
              {sec.groups.map((g) => (
                <div key={g.group || '_'} className="ds-group">
                  {sec.key !== 'recent' && (g.group || sec.groups.length > 1) && (
                    <div className="ds-group-title truncate" title={g.group || undefined}>
                      {g.label}
                    </div>
                  )}
                  {g.items.map((o) => {
                    const isActive = o.name === active;
                    const isSel = o.name === selected;
                    const fl = o.flavor === 'AUTONOMOUS' ? 'auto' : o.flavor === 'TELEOP' ? 'tele' : 'sys';
                    return (
                      <button
                        key={o.name}
                        data-op={o.name}
                        className={`ds-item ${isSel ? 'selected' : ''} ${isActive ? 'active' : ''}`}
                        aria-pressed={isSel}
                        onClick={() => onSelect(o.name)}
                        onDoubleClick={() => onInit(o.name)}
                        title={`${o.name}${o.group ? ` (${o.group})` : ''}: double-click to INIT`}
                      >
                        {/* under a TeleOp or Autonomous heading the flavor is already said; Recently used mixes them */}
                        {sec.key === 'recent' && <span className={`ds-flavor ${fl}`}>{FLAVOR_TAG[o.flavor] ?? 'OpMode'}</span>}
                        <span className="ds-item-name">{o.name}</span>
                        {sec.key === 'recent' && o.group && <span className="ds-item-group truncate">{groupLabel(o.group)}</span>}
                        {isActive ? (
                          <span className={`badge ${quiet ? 'off' : activeState === 'RUNNING' ? 'ok' : 'warn'}`}>
                            {quiet ? (activeState === 'RUNNING' ? WAS_RUNNING : 'Was in INIT') : activeState === 'RUNNING' ? '● Running' : '◐ INIT'}
                          </span>
                        ) : (
                          isSel && (
                            <span className="ds-item-check" aria-hidden="true">
                              <Icon d={IC.check} size={15} />
                            </span>
                          )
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
      <div className="ds-chooser-foot hint">
        <span>
          <span className="kbd">↑</span> <span className="kbd">↓</span> Move the selection
        </span>
        <span>Double-click to INIT</span>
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
    const n = Number(readLS('kinetic.driver.telFont'));
    return Number.isFinite(n) && n >= 11 && n <= 44 ? n : 18;
  });
  const setFont = (n: number) => {
    const v = Math.max(11, Math.min(44, n));
    setFontState(v);
    writeLS('kinetic.driver.telFont', String(v));
  };

  const telLog = useMemo(() => {
    const out = [];
    for (let i = logs.length - 1; i >= 0 && out.length < 6; i--) if (logs[i].src === 'telemetry') out.push(logs[i]);
    return out.reverse();
  }, [logs]);

  const connected = status === 'connected';
  const oldAt = useOldSince([TELEMETRY]);
  const items = telemetry?.items ?? [];

  return (
    <section className="panel ds-tel" aria-labelledby="ds-tel-title">
      <div className="ds-card-head ds-tel-head">
        <span className="ds-card-icon" aria-hidden="true">
          <Icon d={IC.lines} size={16} />
        </span>
        <h2 id="ds-tel-title" className="ds-card-title">
          Telemetry
        </h2>
        {telemetry?.opMode && (
          // Any team's OpMode name: the chip takes the header's whole row before it shortens the name with an
          // ellipsis; the full name stays in the tooltip and, with its "OpMode:" label, for screen readers.
          <span className="chip ds-tel-op" title={`OpMode: ${telemetry.opMode}`} data-audit-allow-truncate>
            <span className="sr-only">OpMode: </span>
            <span className="truncate">{telemetry.opMode}</span>
          </span>
        )}
        <TelemetryAge ts={telemetry?.ts ?? null} connected={connected} oldAt={oldAt} />
        <span className="spacer" />
        <div className="ds-font" role="group" aria-label="Telemetry text size">
          <button className="btn small ghost" onClick={() => setFont(font - 2)} title="Smaller text" aria-label="Smaller text" disabled={font <= 11}>
            A−
          </button>
          <span className="ds-font-n" aria-hidden="true">
            {font}
          </span>
          <button className="btn small ghost" onClick={() => setFont(font + 2)} title="Larger text" aria-label="Larger text" disabled={font >= 44}>
            A+
          </button>
        </div>
      </div>
      <div className={`ds-tel-body ${oldAt != null ? 'is-old' : ''}`} style={{ fontSize: font }}>
        {!connected && !telemetry ? (
          <NotConnected
            className="ds-empty"
            iconNode={<Icon d={IC.plug} size={26} />}
            what="telemetry"
            // The OpMode list beside it shows the page's one loader while connecting.
            loader={false}
            hint={`Telemetry shows up here while an OpMode runs. Connect from the top bar; the robot's code needs the ${PRODUCT} robot library.`}
          />
        ) : items.length === 0 ? (
          <div className="empty ds-empty">
            <span className="empty-icon">
              <Icon d={IC.lines} size={26} />
            </span>
            <div className="empty-title">No telemetry yet</div>
            <div className="empty-hint">
              Start an OpMode that calls <span className="mono">telemetry.update()</span>.
            </div>
          </div>
        ) : (
          items.map((it, i) =>
            it.k != null && it.k !== '' ? (
              <div key={`${i}:${it.k}`} className="ds-tel-row">
                <span className="ds-tel-k" title={it.k}>
                  {it.k}
                </span>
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
            <div className="ds-tel-log-title">Telemetry log</div>
            {telLog.map((l, i) => (
              <div key={`${l.ts}:${i}`} className={`ds-tel-logline ${l.level}`}>
                {l.level === 'error' ? '✕ ' : l.level === 'warn' ? '! ' : ''}
                {l.msg}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** Telemetry this much (ms) ahead of the robot clock is from another clock, not a clock estimate that is a little off. */
const AHEAD_MS = 2000;

function TelemetryAge({ ts, connected, oldAt }: { ts: number | null; connected: boolean; oldAt: number | null }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  if (ts == null) return null;
  const now = robotNowMs();
  // The lines may have stopped before the robot did.
  if (oldAt != null) return <LastValues since={now > 0 ? Math.min(oldAt, performance.now() - (now - ts)) : oldAt} className="badge off" />;
  if (!connected) return null;
  if (now <= 0) return null;
  const age = now - ts;
  if (age < -AHEAD_MS) return <span className="badge off" title="From before the robot's clock started over">Old</span>;
  if (age < 1500) return <span className="badge ok">● Live</span>;
  return (
    <span className="badge off" title="Time since the last telemetry.update()">
      {age < 60_000 ? `${(age / 1000).toFixed(0)} s ago` : `${Math.floor(age / 60_000)} min ago`}
    </span>
  );
}
