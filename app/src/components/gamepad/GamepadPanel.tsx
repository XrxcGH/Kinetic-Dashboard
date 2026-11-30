// Virtual gamepad panel for the Drive Station page.
// Source: on-screen controller, laptop keyboard, or a physical controller plugged into the laptop (browser Gamepad API).
// While enabled it sends a GamepadCmd at 30 Hz; it sends enabled:false when turned off, on unmount, on window blur,
// and when the source or slot changes (the robot also zeroes the gamepad if nothing arrives for 500 ms).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GamepadState } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { Switch } from '../Switch';
import { notify } from '../toast';
import { VirtualGamepad } from './VirtualGamepad';
import {
  BUTTONS, KEYBOARD_HELP, MAPPED_KEYS, gamepadApiAvailable, keyboardState, listPads, neutralGamepad, readPad,
  sameGamepad, samePadList, type GamepadButton, type GamepadSource, type PadInfo,
} from './state';

const SEND_INTERVAL_MS = 33; // ~30 Hz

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

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true;
  if (t instanceof HTMLInputElement) {
    const type = t.type;
    return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'reset'].includes(type);
  }
  return false;
}

const SOURCES: Array<{ id: GamepadSource; label: string; title: string }> = [
  { id: 'screen', label: 'On-screen', title: 'Click and hold the buttons, drag the sticks' },
  { id: 'keyboard', label: 'Keyboard', title: 'Drive with the laptop keyboard (mapping below)' },
  { id: 'physical', label: 'Controller', title: 'A controller plugged into this laptop (USB or Bluetooth)' },
];

export function GamepadPanel() {
  const status = useRobot((s) => s.status);
  const featureOn = useRobot((s) => s.hello?.features.gamepad);
  const gpStatus = useRobot((s) => s.gamepadStatus);

  const [source, setSourceState] = useState<GamepadSource>(() => {
    const v = lsGet('kinetic.driver.gpSource');
    return v === 'keyboard' || v === 'physical' ? v : 'screen';
  });
  const [slot, setSlotState] = useState<1 | 2>(() => (lsGet('kinetic.driver.gpSlot') === '2' ? 2 : 1));
  const [enabled, setEnabledState] = useState(false);
  const [display, setDisplay] = useState<GamepadState>(neutralGamepad);
  const [latched, setLatched] = useState<ReadonlySet<GamepadButton>>(() => new Set());
  const [pads, setPads] = useState<PadInfo[]>(() => listPads());
  const [padIndex, setPadIndexState] = useState<number | null>(null);
  const [sendOk, setSendOk] = useState(true);

  // Refs read by the 30 Hz loop and event handlers (no stale closures).
  const sourceRef = useRef(source);
  const slotRef = useRef(slot);
  const enabledRef = useRef(false);
  const padIndexRef = useRef<number | null>(null);
  const screenRef = useRef<GamepadState>(neutralGamepad());
  const latchedRef = useRef<Set<GamepadButton>>(new Set());
  const keysRef = useRef<Set<string>>(new Set());
  const lastDisplay = useRef<GamepadState>(display);
  const padsRef = useRef<PadInfo[]>(pads);
  const sendOkRef = useRef(true);

  const compute = useCallback((): GamepadState => {
    switch (sourceRef.current) {
      case 'screen':
        return { ...screenRef.current };
      case 'keyboard':
        return keyboardState(keysRef.current);
      case 'physical':
        return padIndexRef.current == null ? neutralGamepad() : readPad(padIndexRef.current) ?? neutralGamepad();
    }
  }, []);

  const refresh = useCallback((): GamepadState => {
    const s = compute();
    if (!sameGamepad(s, lastDisplay.current)) {
      lastDisplay.current = s;
      setDisplay(s);
      return s;
    }
    return lastDisplay.current;
  }, [compute]);

  const setEnabled = useCallback((on: boolean) => {
    enabledRef.current = on;
    setEnabledState(on);
  }, []);

  const resetInputs = useCallback(() => {
    screenRef.current = neutralGamepad();
    latchedRef.current = new Set();
    setLatched(new Set());
    keysRef.current.clear();
  }, []);

  const setSource = (s: GamepadSource) => {
    if (s === sourceRef.current) return;
    if (enabledRef.current) {
      setEnabled(false);
      notify('Virtual gamepad turned off because the input source changed. Turn it on again when ready.', 'info');
    }
    sourceRef.current = s;
    setSourceState(s);
    lsSet('kinetic.driver.gpSource', s);
    resetInputs();
    refresh();
  };

  const setSlot = (n: 1 | 2) => {
    if (n === slotRef.current) return;
    if (enabledRef.current) {
      setEnabled(false);
      notify(`Virtual gamepad turned off while switching to gamepad${n}. Turn it on again when ready.`, 'info');
    }
    slotRef.current = n;
    setSlotState(n);
    lsSet('kinetic.driver.gpSlot', String(n));
  };

  const setPadIndex = (i: number | null) => {
    if (enabledRef.current && i !== padIndexRef.current) {
      setEnabled(false);
      notify('Virtual gamepad turned off because the controller changed.', 'info');
    }
    padIndexRef.current = i;
    setPadIndexState(i);
  };

  // ------------------------------------------------------------------ the 30 Hz loop: read input, send while enabled
  useEffect(() => {
    let padCheck = 0;
    const id = window.setInterval(() => {
      if (sourceRef.current === 'physical' && ++padCheck >= 30) {
        padCheck = 0;
        const list = listPads();
        if (!samePadList(list, padsRef.current)) {
          padsRef.current = list;
          setPads(list);
        }
      }
      const s = refresh();
      if (enabledRef.current) {
        const ok = useRobot.getState().send({ t: 'gamepad', slot: slotRef.current, enabled: true, state: s });
        if (ok !== sendOkRef.current) {
          sendOkRef.current = ok;
          setSendOk(ok);
        }
      }
    }, SEND_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Turning off (or switching slot, or leaving the page) tells the robot to stop injecting right away.
  useEffect(() => {
    if (!enabled) return;
    const s = slot;
    sendOkRef.current = true;
    setSendOk(true);
    return () => {
      useRobot.getState().send({ t: 'gamepad', slot: s, enabled: false });
    };
  }, [enabled, slot]);

  // Safety: turn off when the window loses focus or is hidden, and when the robot disconnects.
  useEffect(() => {
    const off = (why: string) => {
      resetInputs();
      if (!enabledRef.current) return;
      setEnabled(false);
      notify(`Virtual gamepad turned off: ${why}.`, 'warn');
    };
    const onBlur = () => off('the Kinetic window lost focus');
    const onVis = () => {
      if (document.visibilityState === 'hidden') off('the Kinetic window was hidden');
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [resetInputs, setEnabled]);

  useEffect(() => {
    if (status !== 'connected' && enabledRef.current) {
      setEnabled(false);
      notify('Virtual gamepad turned off: the robot disconnected.', 'warn');
    }
  }, [status, setEnabled]);

  // ------------------------------------------------------------------ keyboard source
  useEffect(() => {
    if (source !== 'keyboard') return;
    const down = (e: KeyboardEvent) => {
      if (isTextTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!MAPPED_KEYS.has(e.code)) return;
      e.preventDefault();
      keysRef.current.add(e.code);
      refresh();
    };
    const up = (e: KeyboardEvent) => {
      if (keysRef.current.delete(e.code)) refresh();
      if (MAPPED_KEYS.has(e.code) && !isTextTarget(e.target)) e.preventDefault(); // e.g. Space must not click a focused button
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      keysRef.current.clear();
    };
  }, [source, refresh]);

  // ------------------------------------------------------------------ physical controller list
  useEffect(() => {
    if (source !== 'physical') return;
    const update = () => {
      const list = listPads();
      padsRef.current = list;
      setPads(list);
      const cur = padIndexRef.current;
      if (cur == null || !list.some((p) => p.index === cur)) setPadIndex(list.length ? list[0].index : null);
    };
    update();
    window.addEventListener('gamepadconnected', update);
    window.addEventListener('gamepaddisconnected', update);
    return () => {
      window.removeEventListener('gamepadconnected', update);
      window.removeEventListener('gamepaddisconnected', update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);
  // Pick the first controller when one appears later (found by the 1 s poll).
  useEffect(() => {
    if (source === 'physical' && pads.length && (padIndex == null || !pads.some((p) => p.index === padIndex))) {
      setPadIndex(pads[0].index);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pads, source]);

  // ------------------------------------------------------------------ on-screen controller input
  const onButton = useCallback(
    (b: GamepadButton, pressed: boolean, latch: boolean) => {
      const l = latchedRef.current;
      if (latch) {
        if (l.has(b)) {
          l.delete(b);
          screenRef.current = { ...screenRef.current, [b]: false };
        } else {
          l.add(b);
          screenRef.current = { ...screenRef.current, [b]: true };
        }
        setLatched(new Set(l));
      } else if (pressed) {
        if (l.delete(b)) setLatched(new Set(l));
        screenRef.current = { ...screenRef.current, [b]: true };
      } else {
        if (l.has(b)) return; // latched buttons stay down
        if (!screenRef.current[b]) return;
        screenRef.current = { ...screenRef.current, [b]: false };
      }
      refresh();
    },
    [refresh],
  );
  const onStick = useCallback(
    (side: 'left' | 'right', x: number, y: number, released: boolean, keep: boolean) => {
      const nx = released && !keep ? 0 : x;
      const ny = released && !keep ? 0 : y;
      screenRef.current =
        side === 'left'
          ? { ...screenRef.current, left_stick_x: nx, left_stick_y: ny }
          : { ...screenRef.current, right_stick_x: nx, right_stick_y: ny };
      refresh();
    },
    [refresh],
  );
  const onTrigger = useCallback(
    (side: 'left' | 'right', v: number) => {
      screenRef.current = side === 'left' ? { ...screenRef.current, left_trigger: v } : { ...screenRef.current, right_trigger: v };
      refresh();
    },
    [refresh],
  );
  const centerAll = () => {
    resetInputs();
    refresh();
  };

  // ------------------------------------------------------------------ status text
  const connected = status === 'connected';
  const injecting = slot === 1 ? gpStatus?.slot1.injecting : gpStatus?.slot2.injecting;
  const canEnable = connected && featureOn !== false && (source !== 'physical' || padIndex != null);
  const enableWhy = !connected
    ? 'Connect to the robot first.'
    : featureOn === false
      ? "This robot's Kinetic server has the virtual gamepad turned off."
      : source === 'physical' && padIndex == null
        ? 'Plug in a controller and press any button on it.'
        : '';

  let statusBadge: JSX.Element;
  if (!connected) statusBadge = <span className="badge off">Not connected</span>;
  else if (featureOn === false) statusBadge = <span className="badge err">Not supported by the robot</span>;
  else if (!enabled) statusBadge = <span className="badge off">Off</span>;
  else if (!sendOk) statusBadge = <span className="badge err">Cannot send</span>;
  else if (injecting) statusBadge = <span className="badge ok">Driving gamepad{slot}</span>;
  else
    statusBadge = (
      <span className="badge warn" title="The robot injects only while an OpMode is INIT or RUNNING">
        <span className="spinner" /> Sending, robot not injecting yet
      </span>
    );

  const pressedNames = BUTTONS.filter((b) => display[b]).length;

  return (
    <section className="panel ds-pad">
      <div className="panel-title ds-pad-title">
        <span>Virtual gamepad</span>
        {statusBadge}
        <span className="spacer" />
        <span title={enableWhy || (enabled ? 'Stop sending (the robot zeroes the gamepad)' : `Send this gamepad to the robot as gamepad${slot}`)}>
          <Switch big checked={enabled} disabled={!enabled && !canEnable} onChange={(on) => setEnabled(on)} label={enabled ? 'On' : 'Enable'} />
        </span>
      </div>

      <div className="ds-pad-body">
        <div className={`ds-pad-visual ${enabled ? 'live' : ''}`}>
          <VirtualGamepad
            state={display}
            interactive={source === 'screen'}
            latched={latched}
            onButton={onButton}
            onStick={onStick}
            onTrigger={onTrigger}
          />
        </div>

        <div className="ds-pad-side">
          <div className="ds-pad-field">
            <div className="label">Input</div>
            <div className="seg" role="tablist">
              {SOURCES.map((s) => (
                <button key={s.id} className={source === s.id ? 'active' : ''} onClick={() => setSource(s.id)} title={s.title}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {source === 'physical' && (
            <div className="ds-pad-field slide-down">
              <div className="label">Controller</div>
              {!gamepadApiAvailable() ? (
                <div className="hint text-stop">This window cannot read controllers (no Gamepad API).</div>
              ) : pads.length === 0 ? (
                <div className="hint">No controller found. Plug one in, then press any button on it to wake it up.</div>
              ) : (
                <>
                  <select
                    className="select ds-pad-select"
                    value={padIndex ?? ''}
                    onChange={(e) => setPadIndex(e.target.value === '' ? null : Number(e.target.value))}
                  >
                    {pads.map((p) => (
                      <option key={p.index} value={p.index}>
                        {p.index + 1}: {p.id}
                      </option>
                    ))}
                  </select>
                  {pads.find((p) => p.index === padIndex)?.standard === false && (
                    <div className="hint text-warn">This controller has no standard mapping; buttons may be mixed up.</div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="ds-pad-field">
            <div className="label">Send as</div>
            <div className="seg">
              {([1, 2] as const).map((n) => (
                <button key={n} className={slot === n ? 'active' : ''} onClick={() => setSlot(n)}>
                  gamepad{n}
                </button>
              ))}
            </div>
          </div>

          <div className="ds-pad-field">
            <div className="label">Robot</div>
            <div className="ds-pad-slots">
              <span className={`dot ${gpStatus?.slot1.injecting ? 'ok' : 'off'}`} /> gamepad1 {gpStatus?.slot1.injecting ? 'virtual' : 'idle'}
              <span className={`dot ${gpStatus?.slot2.injecting ? 'ok' : 'off'}`} style={{ marginLeft: 10 }} /> gamepad2{' '}
              {gpStatus?.slot2.injecting ? 'virtual' : 'idle'}
            </div>
          </div>

          {enableWhy && !enabled && <div className="hint">{enableWhy}</div>}

          {source === 'screen' && (
            <div className="hint">
              Click and hold buttons, drag the sticks, and press lower on a trigger to pull it harder. Shift+click latches a
              button; release a stick with Shift held to keep it there.{' '}
              {(latched.size > 0 || pressedNames > 0 || display.left_stick_x || display.right_stick_x || display.left_stick_y || display.right_stick_y) ? (
                <button className="btn small ghost" onClick={centerAll}>
                  Release all
                </button>
              ) : null}
            </div>
          )}

          {source === 'keyboard' && (
            <div className="ds-keymap slide-down">
              <div className="label">Keyboard mapping</div>
              <table className="ds-keymap-table">
                <tbody>
                  {KEYBOARD_HELP.map(([keys, what]) => (
                    <tr key={keys}>
                      <td>
                        {keys.split(/(, | \/ )/).map((part, i) =>
                          part === ', ' || part === ' / ' ? (
                            <span key={i} className="muted">
                              {part}
                            </span>
                          ) : (
                            <span key={i} className="kbd">
                              {part}
                            </span>
                          ),
                        )}
                      </td>
                      <td>{what}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="hint">Keys are ignored while you type in a text box.</div>
            </div>
          )}
        </div>
      </div>

      <div className="hint ds-pad-hint">
        A real Driver Station gamepad that changes state overrides the virtual one, and the Driver Station stays your emergency
        stop.
      </div>
    </section>
  );
}
