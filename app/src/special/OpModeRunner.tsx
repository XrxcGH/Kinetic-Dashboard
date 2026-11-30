// OpMode controls used by the ready-made pages: a list of OpModes (filtered by flavor) with INIT -> START -> STOP,
// the run state, and a countdown for autonomous (30 s).  Also a one-line quick runner for a named OpMode.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { OpModeFlavor, OpModeInfo } from '@shared/protocol';
import { robotNowMs, useRobot } from '../robot/store';
import { notify } from '../components/toast';
import { errorText, useInterval, usePersistentState } from './util';

type Busy = '' | 'init' | 'start' | 'stop';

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
      notify('Autonomous period over (30 s): STOP sent.', 'info');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, stopAtZero]);

  const sel = selected && list.some((o) => o.name === selected) ? selected : '';
  const initSel = active?.state === 'INIT' && active.name === sel;

  return (
    <div className="col" style={{ gap: 10 }}>
      {title && <div className="panel-title">{title}</div>}
      <div className="row" style={{ alignItems: 'center', gap: 12 }}>
        <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
          <span className="label">Now</span>
          <span className="sp-ellipsis" style={{ fontWeight: 700 }} title={active?.name ?? ''}>
            {active ? active.name : 'No OpMode'}
          </span>
          <span>
            {active ? (
              <span className={`badge ${running ? 'ok' : 'info'}`}>{running ? '▶ RUNNING' : '◐ INIT'}</span>
            ) : (
              <span className="badge off">■ STOPPED</span>
            )}
          </span>
        </div>
        {countdownSec != null && (
          <div className="col" style={{ alignItems: 'flex-end', gap: 2 }} aria-label="Autonomous time left">
            <span className="label">Auto time left</span>
            <span className={`sp-countdown ${remaining == null ? 'muted' : remaining <= 5 ? 'text-stop' : remaining <= 10 ? 'text-warn' : ''}`}>
              {(remaining ?? countdownSec).toFixed(1)}
            </span>
          </div>
        )}
      </div>
      <select className="select" value={sel} onChange={(e) => setSelected(e.target.value)} aria-label="OpMode to run" disabled={!list.length}>
        <option value="">{list.length ? 'Choose an OpMode…' : connected ? 'No OpModes of this kind' : 'Not connected'}</option>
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
      <div className="row" style={{ gap: 8 }}>
        <button className={`btn primary ${busy === 'init' ? 'busy' : ''}`} disabled={!sel || !connected || !!busy || running} onClick={() => act('init', sel)} title="Run the OpMode's init">
          INIT
        </button>
        <button className={`btn go ${busy === 'start' ? 'busy' : ''}`} disabled={!initSel || !!busy} onClick={() => act('start')} title="Press PLAY">
          ▶ START
        </button>
        <button className={`btn stop ${busy === 'stop' ? 'busy' : ''}`} disabled={!active || !!busy} onClick={() => act('stop')} title="Stop the OpMode now">
          ■ STOP
        </button>
        {countdownSec != null && (
          <label className="checkbox hint" title="Send STOP when the 30 s autonomous period ends">
            <input type="checkbox" checked={stopAtZero} onChange={(e) => setStopAtZero(e.target.checked)} /> Stop at 0
          </label>
        )}
      </div>
    </div>
  );
}

/** Compact INIT / START / STOP for one named OpMode (e.g. "Shooter Tuner"), shown only if the robot has it. */
export function OpModeQuick({ name, label }: { name: string; label?: string }) {
  const exists = useRobot((s) => s.opModes.some((o) => o.name === name));
  const state = useRobot((s) => s.opModeState);
  const { busy, act } = useOpModeActions();
  if (!exists) return null;
  const mine = state?.name === name && state.state !== 'STOPPED';
  const running = mine && state?.state === 'RUNNING';
  return (
    <div className="row" style={{ gap: 6 }} role="group" aria-label={`Run ${name}`}>
      <span className="hint">{label ?? name}:</span>
      {mine ? <span className={`badge ${running ? 'ok' : 'info'}`}>{running ? '▶ RUNNING' : '◐ INIT'}</span> : null}
      <button className={`btn small primary ${busy === 'init' ? 'busy' : ''}`} disabled={!!busy || running} onClick={() => act('init', name)}>
        INIT
      </button>
      <button className={`btn small go ${busy === 'start' ? 'busy' : ''}`} disabled={!!busy || !mine || running} onClick={() => act('start')}>
        ▶ START
      </button>
      <button className={`btn small stop ${busy === 'stop' ? 'busy' : ''}`} disabled={!!busy || !mine} onClick={() => act('stop')}>
        ■ STOP
      </button>
    </div>
  );
}
