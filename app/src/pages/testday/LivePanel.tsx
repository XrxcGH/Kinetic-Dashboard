// Live robot parts of Test Day: the side panel (status, active OpMode, telemetry screen), the OpMode buttons of a step,
// and the telemetry values a step quotes.  An Autonomous in INIT also gets "Start in 5 s" beside START (AutoCountdown.tsx);
// START itself stays instant.
import { useEffect, useState } from 'react';
import type { OpModeInfo, TelemetryItem } from '@shared/protocol';
import { isConnecting, useRobot } from '../../robot/store';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { notifyOpModeFailed } from '../../robot/stopOpMode';
import { NOT_RESPONDING, useNotResponding, useUnreachable } from '../../robot/reach';
import { TELEMETRY } from '../../robot/contact';
import { BATTERY_TEXT, useBatteryStatus, useOldSince } from '../../robot/selectors';
import { useUnknownOpMode } from '../../robot/lastOpMode';
import { useEscStops } from '../../robot/autoStop';
import { confirmInit, initSwapBrief, initSwapText, useAskedInit, useConfirmInit, useInitSwap } from '../../robot/initGuard';
import { UseInit } from '../../components/UseInit';
import { formatVolts } from '../../robot/format';
import { navigate } from '../../lib/nav';
import { Icon } from '../../components/icons';
import { AutoNoticeCallout } from '../../components/AutoNoticeCallout';
import { Callout } from '../../components/pageKit';
import { StartIn5, StartIn5Note, TimedAutoHost } from './AutoCountdown';

/** Telemetry items whose caption (or line start) matches one of the phrases. */
export function matchTelemetry(items: TelemetryItem[] | undefined, phrases: string[]): TelemetryItem[] {
  if (!items || phrases.length === 0) return [];
  const want = phrases.map((p) => p.toLowerCase());
  const out: TelemetryItem[] = [];
  for (const it of items) {
    const cap = (it.k ?? '').trim().toLowerCase();
    const line = it.v.trim().toLowerCase();
    if (cap && want.some((w) => cap === w || (w.length >= 4 && cap.startsWith(w)))) out.push(it);
    else if (!cap && want.some((w) => w.length >= 4 && line.startsWith(w))) out.push(it);
  }
  return out;
}

export function telemetryText(items: TelemetryItem[]): string {
  return items.map((i) => (i.k ? `${i.k}: ${i.v}` : i.v)).join('\n');
}

/** INIT / START / STOP for an OpMode named in a step. */
export function OpModeButtons({ op }: { op: OpModeInfo }) {
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const quiet = useNotResponding();
  // The command waiting for its answer (a busy button takes no clicks).
  const [busy, setBusy] = useState<'' | 'init' | 'start' | 'stop'>('');
  const active = state?.name === op.name && state.state !== 'STOPPED';
  const running = active && state?.state === 'RUNNING';
  const inInit = active && !running;
  // STOP also takes back an INIT of this step that the robot has not reported yet.
  const asked = useAskedInit() === op.name;
  const canStop = useEscStops() && asked;
  const ends = !active && state?.name && !state.name.startsWith('$') && state.state !== 'STOPPED' ? state.name : null;
  const swap = useInitSwap(); // LivePanel has its confirmation, in view beside or under the steps
  const run = async (action: 'init' | 'start' | 'stop') => {
    setBusy(action);
    try {
      const r = await useRobot.getState().opMode(action, action === 'stop' ? undefined : op.name);
      if (!r.ok) notifyOpModeFailed(action, r.error ?? '');
    } catch (e) {
      notifyOpModeFailed(action, e);
    } finally {
      setBusy('');
    }
  };
  return (
    <span className="testday-opmode">
      <span className="chip truncate" title={`${op.flavor === 'AUTONOMOUS' ? 'Autonomous' : 'TeleOp'} OpMode: ${op.name}`}>
        {op.flavor === 'AUTONOMOUS' ? 'Auto' : 'TeleOp'}: {op.name}
      </span>
      {/* All of them always show, each in its own place: no late answer puts one under a second click on another. */}
      <button className={`btn small primary op-keep ${busy === 'init' ? 'busy' : ''}`} disabled={!connected || quiet || active} onClick={() => run('init')} title={quiet ? OFF_NOT_RESPONDING : active ? `${op.name} is ${running ? 'running' : 'in INIT'}` : ends ? `INIT ends ${ends}` : undefined}>
        INIT
      </button>
      <button className={`btn small go op-keep ${busy === 'start' ? 'busy' : ''}`} disabled={!inInit || quiet || !!swap} onClick={() => run('start')} title={running ? `${op.name} is running` : quiet ? OFF_NOT_RESPONDING : !active ? 'Press INIT first' : swap ? `Confirm ${swap.to} first` : undefined}>
        {busy !== 'start' && <Icon name="play" size={12} />} START
      </button>
      <StartIn5 op={op} small off={!inInit || !!swap} />
      <button className={`btn small stop op-stop op-keep ${busy === 'stop' ? 'busy' : ''}`} disabled={!active && !canStop} onClick={() => run('stop')}>
        {busy !== 'stop' && <Icon name="stop" size={12} />} STOP
      </button>
      <span className={`badge ${running ? 'ok' : active ? 'warn' : 'off'} ${quiet ? 'is-old' : ''} td-op-state`} title={ends ? `INIT ends ${ends}` : undefined}>
        <span className="truncate">{running ? '● Running' : active ? '◐ INIT' : ends ? `○ INIT ends ${ends}` : state ? '○ Stopped' : '? Unknown'}</span>
      </span>
    </span>
  );
}

/** Live telemetry values for the captions a step quotes (shown on the selected step only). */
export function LiveValues({ phrases }: { phrases: string[] }) {
  const tel = useRobot((s) => s.telemetry);
  const old = useOldSince([TELEMETRY]) != null;
  const matched = matchTelemetry(tel?.items, phrases);
  if (matched.length === 0) return null;
  return (
    <span className={`testday-live ${old ? 'is-old' : ''}`} aria-live="off">
      {matched.slice(0, 6).map((m, i) => (
        <span key={i} className="testday-live-chip" title={m.k ? `${m.k}: ${m.v}` : m.v}>
          {m.k && <b>{m.k}:</b>} <span className="mono">{m.v}</span>
        </span>
      ))}
    </span>
  );
}

/** After a click on Use, the bar stays this long, so that a second click does not reach the step behind it. */
const SWAP_BAR_LINGER_MS = 700;

/** The group with START and STOP in the panel. */
const opModeControls = () => document.querySelector<HTMLElement>('.td-side-actions');

/** In a narrow window, where the panel can be out of view above the steps: the confirmation at the lower edge. */
export function SwapBar() {
  const swap = useInitSwap();
  const [used, setUsed] = useState<string | null>(null);
  useEffect(() => {
    if (!used) return;
    const h = setTimeout(() => {
      setUsed(null);
      // The focus went away with the button.  Only the keyboard scrolls to START's group.
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost) opModeControls()?.focus({ preventScroll: true });
    }, SWAP_BAR_LINGER_MS);
    return () => clearTimeout(h);
  }, [used]);
  if (!swap && !used) return null;
  return (
    <div className="td-swap-bar" role="status">
      <span title={swap ? initSwapText(swap) : undefined}>{swap ? initSwapBrief(swap) : `START now starts ${used}.`}</span>
      {swap && (
        <UseInit
          key={swap.to}
          name={swap.to}
          title={`Use ${swap.to}`}
          onUse={(e) => {
            setUsed(swap.to);
            // By keyboard: at once, so that the next Tab goes on from there.
            if (e.detail === 0) opModeControls()?.focus();
            confirmInit(swap.to);
          }}
        />
      )}
    </div>
  );
}

/** Right side: robot status, the active OpMode with START / STOP, and the telemetry screen. */
export function LivePanel() {
  const status = useRobot((s) => s.status);
  const unreachable = useUnreachable();
  const quiet = useNotResponding();
  const state = useRobot((s) => s.opModeState);
  const tel = useRobot((s) => s.telemetry);
  const oldTel = useOldSince([TELEMETRY]) != null;
  const battery = useBatteryStatus();
  const active = state?.name && !state.name.startsWith('$') && state.state !== 'STOPPED' ? state : null;
  const running = active?.state === 'RUNNING';
  const activeInfo = useRobot((s) => (active ? s.opModes.find((o) => o.name === active.name) : undefined));
  const unknownOp = useUnknownOpMode();
  const swap = useInitSwap();
  const { focusRef, confirm } = useConfirmInit<HTMLDivElement>();
  const canStop = useEscStops();
  const [busy, setBusy] = useState<'' | 'start' | 'stop'>('');
  const act = async (action: 'start' | 'stop') => {
    setBusy(action);
    try {
      const r = await useRobot.getState().opMode(action, action === 'start' ? active?.name ?? undefined : undefined);
      if (!r.ok) notifyOpModeFailed(action, r.error ?? '');
    } catch (e) {
      notifyOpModeFailed(action, e);
    } finally {
      setBusy('');
    }
  };
  return (
    <aside className="testday-side panel" aria-label="Live robot">
      <div className={`td-side-head ${status === 'connected' ? 'live' : ''}`}>
        <Icon name="robot" size={18} />
        <h2>Live robot</h2>
        <span className="spacer" />
        <span className={`badge ${quiet ? 'warn' : status === 'connected' ? 'ok' : isConnecting(status) ? 'warn' : 'off'}`} role="status">
          <span className={`dot ${quiet ? 'warn' : status === 'connected' ? 'ok' : isConnecting(status) ? 'warn' : 'err'}`} />
          {quiet ? NOT_RESPONDING : status === 'connected' ? 'Connected' : isConnecting(status) ? (unreachable ? "Can't reach the robot" : 'Connecting…') : 'Not connected'}
        </span>
        {battery && (
          // The app's one battery level (the status bar and the Battery card agree); while an OpMode runs, a neutral
          // "under load" badge (a battery that was low at rest keeps its word), red at a brownout.
          <span className={`badge ${BATTERY_TEXT[battery.status].tone}`} title={`Battery ${formatVolts(battery.volts)} (${BATTERY_TEXT[battery.status].word})`}>
            <span aria-hidden>{BATTERY_TEXT[battery.status].icon}</span> <span className="mono">{formatVolts(battery.volts)}</span>
            {battery.status === 'load' ? ' under load' : ''}
            {battery.status !== 'load' && <span className="sr-only">, {BATTERY_TEXT[battery.status].word}</span>}
          </span>
        )}
      </div>
      <div className="td-side-body">
        {status !== 'connected' ? (
          <div className="td-offline">
            <Icon name="wifi" size={18} />
            <span>
              <strong>Not connected</strong>
              Join the robot's Wi-Fi; Kinetic connects by itself. You can still tick boxes and take notes. OpMode: {unknownOp}.
            </span>
          </div>
        ) : (
          <>
            <div className={`td-side-op ${quiet ? 'is-old' : ''}`}>
              <span className={`badge ${active?.state === 'RUNNING' ? 'ok' : active ? 'warn' : 'off'}`}>
                {active ? `${active.state === 'RUNNING' ? '● RUNNING' : '◐ INIT'}` : unknownOp ? '? OpMode unknown' : '○ No OpMode'}
              </span>
              {active && (
                <b className="truncate" title={active.name ?? ''}>
                  {active.name}
                </b>
              )}
            </div>
            <div ref={focusRef} tabIndex={-1} className="td-side-actions" role="group" aria-label="OpMode controls">
              {/* START keeps its place while the OpMode runs: STOP never moves under a second click on it. */}
              {active && (
                <button className={`btn go op-keep ${busy && !running ? 'busy' : ''}`} disabled={running || quiet || !!swap} onClick={() => act('start')} title={running ? `${active.name} is running` : quiet ? OFF_NOT_RESPONDING : swap ? `Confirm ${swap.to} first` : `Start ${active.name}`}>
                  {!busy && <Icon name="play" size={14} />}
                  <span className="td-start-label">
                    START <small className="truncate">{active.name}</small>
                  </span>
                </button>
              )}
              {!active && (
                <button className="btn td-choose" onClick={() => navigate('driver')}>
                  Choose an OpMode…
                </button>
              )}
              {/* Always there: another INIT during a press on it does not draw it again. */}
              <button className={`btn stop op-stop op-keep ${busy === 'stop' ? 'busy' : ''}`} disabled={!active && !canStop} onClick={() => act('stop')}>
                {busy !== 'stop' && <Icon name="stop" size={14} />} STOP
              </button>
              {/* Last, on a line of its own: it comes and goes, and STOP stays in place. */}
              {active && activeInfo && <StartIn5 op={activeInfo} off={running || !!swap} />}
            </div>
            {swap && (
              <Callout kind="warn" role="status" className="td-side-swap">
                <p style={{ margin: '0 0 8px', overflowWrap: 'anywhere' }}>{initSwapText(swap)}</p>
                <UseInit key={swap.to} name={swap.to} style={{ maxWidth: '100%' }} onUse={() => confirm(swap.to)} />
              </Callout>
            )}
            <AutoNoticeCallout />
            {active?.state === 'INIT' && activeInfo && <StartIn5Note flavor={activeInfo.flavor} />}
          </>
        )}
        <div className={`td-tel ${oldTel ? 'is-old' : ''}`}>
          <div className="label">Telemetry</div>
          <div className="testday-telemetry mono" aria-live="off">
            {tel?.items?.length ? (
              tel.items.map((it, i) => (
                <div key={i} className="testday-tel-line">
                  {it.k ? (
                    <>
                      <span className="muted">{it.k}: </span>
                      {it.v}
                    </>
                  ) : (
                    it.v
                  )}
                </div>
              ))
            ) : (
              <div className="nodata">{status === 'connected' ? 'No telemetry yet. Run an OpMode to see its screen here.' : 'No telemetry yet.'}</div>
            )}
          </div>
        </div>
      </div>
      <TimedAutoHost />
    </aside>
  );
}
