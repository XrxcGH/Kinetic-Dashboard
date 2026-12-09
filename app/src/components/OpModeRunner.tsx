// OpMode controls used by the ready-made pages: a list of OpModes (filtered by flavor) with INIT -> START -> STOP,
// the run state, and a countdown for autonomous (`countdownSec`, the season's AUTO period from the caller).  Also a
// one-line quick runner for a named OpMode.  Under an Autonomous with an `autoTransition` (the TeleOp the robot
// queues when it ends), the runner says "then TeleOp: <name>" (INTEROP-SPEC §6.4).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { OpModeFlavor, OpModeInfo } from '@shared/protocol';
import { robotNowMs, useRobot } from '../robot/store';
import { notify } from './toast';
import { useInterval } from '../lib/hooks';
import { usePersistentState } from '../lib/storage';
import { errorText } from '../lib/text';
import { Icon, InlineState } from './panelKit';
import { LINE_ICONS, LineIcon } from './LineIcon';
import './panelKit.css';

type Busy = '' | 'init' | 'start' | 'stop';

/** The TeleOp an Autonomous queues when it ends (its `autoTransition`, trimmed), or null (not an Autonomous, or none). */
export function autoTransitionOf(info: Pick<OpModeInfo, 'flavor' | 'autoTransition'> | null | undefined): string | null {
  if (!info || info.flavor !== 'AUTONOMOUS') return null;
  const t = typeof info.autoTransition === 'string' ? info.autoTransition.trim() : '';
  return t || null;
}

/** "then TeleOp: <name>" under an Autonomous that queues a TeleOp, in words with an arrow icon; nothing otherwise. */
export function AutoTransitionLine({ info, id }: { info: Pick<OpModeInfo, 'flavor' | 'autoTransition'> | null | undefined; id?: string }) {
  const next = autoTransitionOf(info);
  if (!next) return null;
  return (
    <span
      id={id}
      className="hint sp-auto-transition"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, overflowWrap: 'anywhere' }}
      title={`When this Autonomous ends, the robot queues ${next} as the next TeleOp.`}
    >
      <span style={{ display: 'inline-flex', flex: 'none' }}>
        <LineIcon d={LINE_ICONS.chevron} size={12} className="sp-auto-transition-ic" />
      </span>
      <span>then TeleOp: {next}</span>
    </span>
  );
}

export function useOpModeActions() {
  const [busy, setBusy] = useState<Busy>('');
  async function act(action: 'init' | 'start' | 'stop', name?: string) {
    setBusy(action);
    try {
      const r = await useRobot.getState().opMode(action, name);
      if (!r.ok) throw new Error(r.error || 'refused');
      return true;
    } catch (e) {
      notify(`${action.toUpperCase()} failed: ${errorText(e)}`, 'err');
      return false;
    } finally {
      setBusy('');
    }
  }
  return { busy, act };
}

/** Seconds since the current OpMode state began (robot clock), updated ~10x per second while active. */
export function useStateElapsed(active: boolean): number {
  const st = useRobot((s) => s.opModeState);
  const [, force] = useState(0);
  useInterval(() => force((n) => n + 1), active ? 100 : null);
  if (!st) return 0;
  const now = robotNowMs();
  return now > 0 ? Math.max(0, (now - st.ts) / 1000) : 0;
}

export function OpModeRunner({
  flavor,
  countdownSec,
  storageKey,
  title,
}: {
  flavor?: OpModeFlavor;
  countdownSec?: number;
  storageKey: string;
  title?: string;
}) {
  const opModes = useRobot((s) => s.opModes);
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const [selected, setSelected] = usePersistentState<string>(storageKey, '');
  const [stopAtZero, setStopAtZero] = usePersistentState<boolean>(storageKey + '.stopAtZero', true);
  const { busy, act } = useOpModeActions();
  const list = useMemo(() => opModes.filter((o) => !flavor || o.flavor === flavor), [opModes, flavor]);
  const groups = useMemo(() => {
    const m = new Map<string, OpModeInfo[]>();
    for (const o of list) {
      const g = o.group || '(no group)';
      m.set(g, [...(m.get(g) ?? []), o]);
    }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [list]);
  const active = state && state.name && state.name !== '$Stop$Robot$' && state.state !== 'STOPPED' ? state : null;
  const running = active?.state === 'RUNNING';
  const elapsed = useStateElapsed(!!active);
  // The countdown (and the automatic STOP at 0) only applies to an OpMode of this runner's flavor:
  // a TeleOp that is already running must never be stopped by the Autonomous page.
  const activeFlavor = active ? opModes.find((o) => o.name === active.name)?.flavor : undefined;
  const flavorMatches = !flavor || activeFlavor === flavor;
  const remaining = countdownSec != null && running && flavorMatches ? Math.max(0, countdownSec - elapsed) : null;
  const stopSent = useRef(false);

  useEffect(() => {
    stopSent.current = false;
  }, [active?.ts]);
  useEffect(() => {
    if (remaining === 0 && stopAtZero && !stopSent.current) {
      stopSent.current = true;
      void act('stop');
      notify(`Autonomous period over (${countdownSec} s): STOP sent.`, 'info');
    }
  }, [remaining, stopAtZero, countdownSec]);

  const sel = selected && list.some((o) => o.name === selected) ? selected : '';
  const selInfo = sel ? list.find((o) => o.name === sel) : undefined;
  const activeInfo = active ? opModes.find((o) => o.name === active.name) : undefined;
  const transitionId = useId();
  const selTransition = autoTransitionOf(selInfo);
  const initSel = active?.state === 'INIT' && active.name === sel;

  const timeTone = remaining == null ? 'muted' : remaining <= 5 ? 'text-stop' : remaining <= 10 ? 'text-warn' : 'text-go';

  return (
    <div className="sp-runner">
      {title && <h3 className="sp-section-title">{title}</h3>}
      <div className="sp-runner-now" style={{ flexWrap: 'wrap' }}>
        <div className="col" style={{ gap: 4, minWidth: 0, flex: 1 }}>
          <span className="label">Now</span>
          <span className="sp-runner-name sp-ellipsis" title={active?.name ?? ''}>
            {active ? active.name : 'No OpMode'}
          </span>
          <span aria-live="polite">
            {active ? (
              <span className={`badge ${running ? 'ok' : 'info'}`}>{running ? '▶ Running' : '◐ INIT'}</span>
            ) : (
              <span className="badge off">■ Stopped</span>
            )}
          </span>
          {active && active.name !== sel && <AutoTransitionLine info={activeInfo} />}
        </div>
        {countdownSec != null && (
          <div className="col" style={{ alignItems: 'flex-end', gap: 2, flex: 'none' }} role="timer" aria-label="Autonomous time left">
            <span className="label">Auto time left</span>
            <span className={`sp-countdown ${timeTone}`}>{(remaining ?? countdownSec).toFixed(1)}</span>
          </div>
        )}
      </div>
      <label className="sp-runner-step">
        <span className="sp-step-num">Step 1 · Choose</span>
        <select
          className="select"
          value={sel}
          onChange={(e) => setSelected(e.target.value)}
          aria-label="OpMode to run"
          aria-describedby={selTransition ? transitionId : undefined}
          disabled={!list.length}
          title={sel || (connected ? 'Choose an OpMode' : 'Connect to the robot to choose an OpMode')}
          style={{ width: '100%', minWidth: 0, textOverflow: 'ellipsis' }}
        >
          <option value="">{list.length || !connected ? 'Choose an OpMode…' : 'No OpModes of this kind'}</option>
          {groups.map(([g, items]) => (
            <optgroup key={g} label={g}>
              {items.map((o) => (
                <option key={o.name} value={o.name}>
                  {o.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <AutoTransitionLine info={selInfo} id={transitionId} />
      </label>
      <div className="sp-runner-step">
        <span className="sp-step-num">Step 2 · INIT, then START</span>
        <div className="sp-steps" role="group" aria-label="OpMode controls">
          <button className={`btn primary sp-big-btn op-keep ${busy === 'init' ? 'busy' : ''}`} disabled={!sel || !connected || !!busy || running} onClick={() => act('init', sel)} title={sel ? `Initialize ${sel}` : 'Choose an OpMode first'}>
            <Icon name="power" size={18} /> INIT
          </button>
          <button className={`btn go sp-big-btn op-keep ${busy === 'start' ? 'busy' : ''}`} disabled={!initSel || !!busy} onClick={() => act('start')} title={initSel ? `Start ${sel}` : 'INIT an OpMode first'}>
            <Icon name="play" size={18} /> START
          </button>
          <button className={`btn stop sp-big-btn op-keep ${busy === 'stop' ? 'busy' : ''}`} disabled={!active || !!busy} onClick={() => act('stop')} title="Stop the OpMode now">
            <Icon name="stop" size={18} /> STOP
          </button>
        </div>
      </div>
      {/* Its own row of the runner (14 px under the buttons, like every other row), at the left edge, hint in words. */}
      {!connected && <InlineState kind="offline" what="its OpModes" title="Waiting for the robot" hint="Connect to the robot to run OpModes. The Driver Station app stays the emergency stop." />}
      {countdownSec != null && (
        <label className="checkbox hint" title={`Send STOP when the ${countdownSec} s autonomous period ends`}>
          <input type="checkbox" checked={stopAtZero} onChange={(e) => setStopAtZero(e.target.checked)} /> Send STOP when the time reaches 0
        </label>
      )}
    </div>
  );
}

/** Compact INIT / START / STOP for one named OpMode (e.g. "Flywheel Tuner"), shown only if the robot has it. */
export function OpModeQuick({ name, label }: { name: string; label?: string }) {
  const exists = useRobot((s) => s.opModes.some((o) => o.name === name));
  const state = useRobot((s) => s.opModeState);
  const { busy, act } = useOpModeActions();
  if (!exists) return null;
  const mine = state?.name === name && state.state !== 'STOPPED';
  const running = mine && state?.state === 'RUNNING';
  return (
    <div className="sp-strip" style={{ gap: 8 }} role="group" aria-label={`Run ${name}`}>
      <span className="sp-ellipsis" style={{ fontWeight: 600, maxWidth: 200 }} title={name}>
        {label ?? name}
      </span>
      {mine ? <span className={`badge ${running ? 'ok' : 'info'}`}>{running ? '▶ Running' : '◐ INIT'}</span> : null}
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <button className={`btn small primary op-keep ${busy === 'init' ? 'busy' : ''}`} disabled={!!busy || running} onClick={() => act('init', name)} title={`Initialize ${name}`}>
          INIT
        </button>
        <button className={`btn small go op-keep ${busy === 'start' ? 'busy' : ''}`} disabled={!!busy || !mine || running} onClick={() => act('start')} title={mine ? `Start ${name}` : `INIT ${name} first`}>
          <Icon name="play" size={13} /> START
        </button>
        <button className={`btn small stop op-keep ${busy === 'stop' ? 'busy' : ''}`} disabled={!!busy || !mine} onClick={() => act('stop')} title="Stop the OpMode now">
          <Icon name="stop" size={13} /> STOP
        </button>
      </span>
    </div>
  );
}
