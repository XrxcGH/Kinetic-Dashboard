// Virtual gamepad panel for the OpMode Control page.
// Source: on-screen controller, laptop keyboard, or a physical controller plugged into the laptop (browser Gamepad API).
// While enabled it sends a GamepadCmd at 30 Hz; it sends enabled:false when turned off, on unmount, on window blur,
// when the source or slot changes, when the robot stops responding, and when this page itself stood still for longer than
// the robot waits (a sleep or a freeze: the robot zeroes the gamepad if nothing arrives for 500 ms).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GamepadState } from '@shared/protocol';
import { useRobot } from '../../../robot/store';
import { holdsLastValues, lastValuesText } from '../../../robot/competition';
import { OFF_NOT_RESPONDING } from '../../../robot/opMode';
import { useNotResponding } from '../../../robot/reach';
import { padNotice, setKeyboardDriving, setPadLetGo, setPadSlot } from '../../../robot/drivingStore';
import { Switch } from '../../../components/Switch';
import { notify } from '../../../components/toast';
import { VirtualGamepad, type PadDrags } from './VirtualGamepad';
import { rovingKeyDown, rovingTabIndex } from '../../../lib/a11y';
import { isTextTarget } from '../../../lib/dom';
import { readLS, writeLS } from '../../../lib/storage';
import { navigate } from '../../../lib/nav';
import {
  BUTTONS, KEYBOARD_HELP, MAPPED_KEYS, gamepadApiAvailable, gamepadFrame, holdsDriveKey, keyboardState, listPads, neutralGamepad, readPad,
  sameGamepad, samePadList, sendPause, trackKey, type FrameTime, type GamepadButton, type GamepadSource, type PadInfo,
} from './state';

const SEND_INTERVAL_MS = 33; // ~30 Hz

const SOURCES: Array<{ id: GamepadSource; label: string; title: string }> = [
  { id: 'screen', label: 'On-screen', title: 'Click and hold the buttons, drag the sticks' },
  { id: 'keyboard', label: 'Keyboard', title: 'Drive with the laptop keyboard (mapping below)' },
  { id: 'physical', label: 'Controller', title: 'A controller plugged into this laptop (USB or Bluetooth)' },
];

export function GamepadPanel() {
  const status = useRobot((s) => s.status);
  const quiet = useNotResponding();
  const featureOn = useRobot((s) => s.hello?.features.gamepad);
  const gpStatus = useRobot((s) => s.gamepadStatus);
  const oldLibrary = useRobot((s) => holdsLastValues(s.hello));

  const [source, setSourceState] = useState<GamepadSource>(() => {
    const v = readLS('kinetic.driver.gpSource');
    return v === 'keyboard' || v === 'physical' ? v : 'screen';
  });
  const [slot, setSlotState] = useState<1 | 2>(() => (readLS('kinetic.driver.gpSlot') === '2' ? 2 : 1));
  const [enabled, setEnabledState] = useState(false);
  const [display, setDisplay] = useState<GamepadState>(neutralGamepad);
  const [latched, setLatched] = useState<ReadonlySet<GamepadButton>>(() => new Set());
  const [pads, setPads] = useState<PadInfo[]>(() => listPads());
  const [padIndex, setPadIndexState] = useState<number | null>(null);
  const [sendOk, setSendOk] = useState(true);
  /** Why the robot ignores the frames, since it was turned on. */
  const [ignored, setIgnored] = useState<'paused' | 'refused' | null>(null);
  /** Keys held from before do not drive: nothing goes out until every key but Shift is let go. */
  const [keysWait, setKeysWaitState] = useState(false);

  // Refs read by the 30 Hz loop and event handlers (no stale closures).
  const sourceRef = useRef(source);
  const slotRef = useRef(slot);
  const enabledRef = useRef(false);
  const padIndexRef = useRef<number | null>(null);
  const screenRef = useRef<GamepadState>(neutralGamepad());
  const latchedRef = useRef<Set<GamepadButton>>(new Set());
  const dragsRef = useRef<PadDrags>({});
  /** The mapped keys that are down, also while they wait: Shift must stay known. */
  const keysRef = useRef<Set<string>>(new Set());
  const keysWaitRef = useRef(false);
  const lastDisplay = useRef<GamepadState>(display);
  const padsRef = useRef<PadInfo[]>(pads);
  const sendOkRef = useRef(true);

  const setKeysWait = useCallback((on: boolean) => {
    keysWaitRef.current = on;
    setKeysWaitState(on);
  }, []);

  const compute = useCallback((): GamepadState => {
    switch (sourceRef.current) {
      case 'screen':
        return { ...screenRef.current };
      case 'keyboard':
        if (keysWaitRef.current && !holdsDriveKey(keysRef.current)) setKeysWait(false);
        return keysWaitRef.current ? neutralGamepad() : keyboardState(keysRef.current);
      case 'physical':
        return padIndexRef.current == null ? neutralGamepad() : readPad(padIndexRef.current) ?? neutralGamepad();
    }
  }, [setKeysWait]);

  const refresh = useCallback((): GamepadState => {
    const s = compute();
    if (!sameGamepad(s, lastDisplay.current)) {
      lastDisplay.current = s;
      setDisplay(s);
      return s;
    }
    return lastDisplay.current;
  }, [compute]);

  const resetInputs = useCallback(() => {
    screenRef.current = neutralGamepad();
    latchedRef.current = new Set();
    setLatched(new Set());
    dragsRef.current = {};
  }, []);

  /** Keys that are down now drive only after all of them were let go: a part of what is held could be faster than the whole. */
  const waitForKeys = useCallback(
    (since: string) => {
      if (!enabledRef.current || sourceRef.current !== 'keyboard' || keysWaitRef.current || !holdsDriveKey(keysRef.current)) return;
      setKeysWait(true);
      notify(`Virtual gamepad: let go of every key, then press again. Keys held since before ${since} do not drive.`, 'warn');
    },
    [setKeysWait],
  );

  /**
   * On and off both start from centered sticks and released buttons, so switching on moves nothing by itself, not even
   * with a stick that was latched while it was off.
   */
  const setEnabled = useCallback(
    (on: boolean) => {
      resetInputs();
      enabledRef.current = on;
      setEnabledState(on);
      if (on) waitForKeys('it was turned on');
      else setKeysWait(false);
      refresh();
    },
    [resetInputs, waitForKeys, setKeysWait, refresh],
  );

  /** Switches off by itself, and says why. */
  const turnOff = useCallback(
    (why: string) => {
      resetInputs();
      keysRef.current.clear(); // their release can go to another window, or get lost in a sleep
      if (!enabledRef.current) return;
      setEnabled(false);
      notify(`Virtual gamepad turned off: ${why}.`, 'warn');
    },
    [resetInputs, setEnabled],
  );

  const setSource = (s: GamepadSource) => {
    if (s === sourceRef.current) return;
    if (enabledRef.current) {
      setEnabled(false);
      notify('Virtual gamepad turned off because the input source changed. Turn it on again when ready.', 'info');
    }
    sourceRef.current = s;
    setSourceState(s);
    writeLS('kinetic.driver.gpSource', s);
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
    writeLS('kinetic.driver.gpSlot', String(n));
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
    let lastFrame: FrameTime | null = null;
    const id = window.setInterval(() => {
      if (sourceRef.current === 'physical' && ++padCheck >= 30) {
        padCheck = 0;
        const list = listPads();
        if (!samePadList(list, padsRef.current)) {
          padsRef.current = list;
          setPads(list);
        }
      }
      const frame = { mono: performance.now(), wall: Date.now() };
      const pause = enabledRef.current ? sendPause(lastFrame, frame) : null;
      // The robot let go during the pause, and this frame would drive it again with nobody at the laptop.
      if (pause != null) turnOff(`Kinetic or the laptop stood still for ${(pause / 1000).toFixed(1)} s. Turn it on again when ready`);
      lastFrame = enabledRef.current ? frame : null;
      const s = refresh();
      if (enabledRef.current) {
        const robot = useRobot.getState();
        const ok = robot.send(gamepadFrame(slotRef.current, s, sourceRef.current, robot.opModeState));
        if (ok !== sendOkRef.current) {
          sendOkRef.current = ok;
          setSendOk(ok);
        }
      }
    }, SEND_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [refresh, turnOff]);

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

  // The robot ignores the frames after a gap, or while another laptop drives: it says so once, to this laptop only.
  useEffect(() => {
    if (!enabled) return;
    setPadSlot(slot);
    const off = useRobot.subscribe((s, prev) => {
      if ((slot === 1 ? s.gamepadStatus?.slot1 : s.gamepadStatus?.slot2)?.injecting) setIgnored((w) => (w === 'paused' ? null : w));
      if (s.logs === prev.logs) return;
      const last = prev.logs.at(-1);
      for (let i = s.logs.length - 1; i >= 0 && s.logs[i] !== last; i--) {
        const n = padNotice(s.logs[i]);
        if (n?.slot !== slot) continue;
        setIgnored(n.why);
        break;
      }
    });
    return () => {
      off();
      setPadSlot(null);
      setIgnored(null);
    };
  }, [enabled, slot]);

  // Safety: turn off when the window loses focus or is hidden, and when the robot disconnects.
  useEffect(() => {
    const onBlur = () => turnOff('the Kinetic window lost focus');
    const onVis = () => {
      if (document.visibilityState === 'hidden') turnOff('the Kinetic window was hidden');
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [turnOff]);

  useEffect(() => {
    if (status !== 'connected' && enabledRef.current) turnOff('the robot disconnected');
  }, [status, turnOff]);

  // The robot times a frame by when it arrives, so frames held in a dead link drive it for half a second once the link is
  // back.  Off now puts "stop injecting" right behind them, and the person turns it on again.
  useEffect(() => {
    if (quiet && enabledRef.current) turnOff('the robot is not responding');
  }, [quiet, turnOff]);

  // A stick or button latched in one OpMode must not drive the next one, which can start from the Driver Station: every
  // INIT, START, and end of an OpMode begins from rest.  One that Kinetic sends has a frame at rest in front of it.
  useEffect(() => {
    const run = (s: ReturnType<typeof useRobot.getState>) => `${s.opModeState?.name}|${s.opModeState?.state}|${s.opModeState?.ts}`;
    const letGo = () => {
      const held = enabledRef.current && sourceRef.current === 'screen' && !sameGamepad(screenRef.current, neutralGamepad());
      resetInputs();
      waitForKeys('the OpMode changed');
      const state = refresh();
      const robot = useRobot.getState();
      if (enabledRef.current) robot.send(gamepadFrame(slotRef.current, state, sourceRef.current, robot.opModeState));
      if (held) notify('Virtual gamepad: the sticks and buttons were released because the OpMode changed. Press them again to drive.', 'info');
    };
    setPadLetGo(letGo);
    const off = useRobot.subscribe((s, prev) => {
      if (s.opModeState !== prev.opModeState && run(s) !== run(prev)) letGo();
    });
    return () => {
      off();
      setPadLetGo(null);
    };
  }, [resetInputs, waitForKeys, refresh]);

  // The title bar ignores Alt, F10, and the menu keys while the keyboard drives (robot/drivingStore.ts).
  useEffect(() => {
    setKeyboardDriving(source === 'keyboard' && enabled);
    return () => setKeyboardDriving(false);
  }, [source, enabled]);

  // ------------------------------------------------------------------ keyboard source
  useEffect(() => {
    if (source !== 'keyboard') return;
    const down = (e: KeyboardEvent) => {
      // A Mac sends no keyup for a key let go while Command is held, so Command lets go of all of them.
      if (e.key === 'Meta' && keysRef.current.size) {
        keysRef.current.clear();
        refresh();
      }
      if (isTextTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!MAPPED_KEYS.has(e.code)) return;
      e.preventDefault();
      const heldBefore = e.repeat && !keysRef.current.has(e.code); // down since before the gamepad lost track of the keys
      trackKey(keysRef.current, e.code, true, e.shiftKey);
      if (heldBefore) waitForKeys('it was turned on');
      refresh();
    };
    const up = (e: KeyboardEvent) => {
      if (!MAPPED_KEYS.has(e.code)) return;
      trackKey(keysRef.current, e.code, false, e.shiftKey);
      refresh();
      if (!isTextTarget(e.target)) e.preventDefault(); // e.g. Space must not click a focused button
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      keysRef.current.clear();
    };
  }, [source, refresh, waitForKeys]);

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
  }, [source]);
  // Pick the first controller when one appears later (found by the 1 s poll).
  useEffect(() => {
    if (source === 'physical' && pads.length && (padIndex == null || !pads.some((p) => p.index === padIndex))) {
      setPadIndex(pads[0].index);
    }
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
  const canEnable = connected && !quiet && featureOn !== false && (source !== 'physical' || padIndex != null);
  const enableWhy = !connected
    ? 'Connect to the robot first.'
    : quiet
      ? `${OFF_NOT_RESPONDING}.`
    : featureOn === false
      ? "This robot's Kinetic server has the virtual gamepad turned off."
      : source === 'physical' && padIndex == null
        ? 'Plug in a controller and press any button on it.'
        : '';

  let statusBadge: JSX.Element;
  if (!connected) statusBadge = <span className="badge off">Not connected</span>;
  else if (featureOn === false) statusBadge = <span className="badge err">✕ Not supported by the robot</span>;
  else if (!enabled) statusBadge = <span className="badge off">Off</span>;
  else if (!sendOk) statusBadge = <span className="badge err">✕ Cannot send</span>;
  else if (ignored === 'refused')
    statusBadge = (
      <span className="badge err" title={`Another laptop or Kinetic window drives gamepad${slot}. Turn its virtual gamepad off, then turn this one off and on.`}>
        ✕ Refused: {injecting ? 'another laptop drives' : 'turn it off and on'}
      </span>
    );
  else if (keysWait)
    statusBadge = (
      <span className="badge warn" title="Keys held since before the OpMode changed, or before the gamepad was turned on, do not drive. Let go of every key, then press again.">
        Paused: let go of the keys
      </span>
    );
  else if (ignored === 'paused')
    statusBadge = (
      <span className="badge warn" title="Nothing reached the robot for more than half a second. It waits until every stick, trigger, and button is let go, or until you turn the gamepad off and on.">
        Paused: let go of the sticks
      </span>
    );
  else if (injecting)
    // The robot does not say when the Driver Station's gamepad has it, so this does not claim to drive.
    statusBadge = (
      <span className="badge ok" title={`The robot gets it as gamepad${slot} while the Driver Station's gamepad ${slot} is at rest`}>
        ● On as gamepad{slot}
      </span>
    );
  else
    statusBadge = (
      <span className="badge warn" title="The robot injects only while an OpMode is INIT or RUNNING">
        <span className="spinner" /> Sending, robot not injecting yet
      </span>
    );

  const pressedNames = BUTTONS.filter((b) => display[b]).length;
  const anyHeld =
    latched.size > 0 ||
    pressedNames > 0 ||
    !!(display.left_stick_x || display.right_stick_x || display.left_stick_y || display.right_stick_y || display.left_trigger || display.right_trigger);
  const sourceLabel = SOURCES.find((s) => s.id === source)?.label ?? '';

  return (
    <section className="panel ds-pad" aria-labelledby="ds-pad-title">
      <div className="ds-card-head ds-pad-head">
        <span className="ds-card-icon" aria-hidden="true">
          <PadIcon d={IC_PAD} />
        </span>
        <h2 id="ds-pad-title" className="ds-card-title">
          Virtual gamepad
        </h2>
        <span role="status" aria-live="polite">
          {statusBadge}
        </span>
        <span className="spacer" />
        <span
          className={`ds-pad-enable ${enabled ? 'on' : ''}`}
          title={enableWhy || (enabled ? 'Stop sending (the robot zeroes the gamepad)' : `Send this gamepad to the robot as gamepad${slot}`)}
        >
          <Switch
            big
            checked={enabled}
            disabled={!enabled && !canEnable}
            onChange={(on) => setEnabled(on)}
            label={
              <>
                <span className="sr-only">Virtual gamepad: </span>
                {enabled ? 'On' : 'Enable'}
              </>
            }
          />
        </span>
      </div>

      <div className="ds-pad-body">
        <div className={`ds-pad-visual ${enabled ? 'live' : ''}`}>
          <VirtualGamepad
            state={display}
            interactive={source === 'screen'}
            latched={latched}
            drags={dragsRef}
            onButton={onButton}
            onStick={onStick}
            onTrigger={onTrigger}
          />
          <div className="ds-pad-caption">
            <span className={`badge ${enabled ? 'ok' : 'off'}`}>
              {sourceLabel} → gamepad{slot}
            </span>
            <span className="hint">{enabled ? 'Sending to the robot' : 'Preview only: not sent to the robot'}</span>
            <button type="button" className="btn ghost small" onClick={() => navigate('controllers')} title="Open the Controllers page: button checklist, stick drift, and action labels">
              Test on Controllers
            </button>
          </div>
        </div>

        <div className="ds-pad-side">
          {enableWhy && !enabled && (
            <div className={`ds-pad-note ${featureOn === false && connected ? 'err' : ''}`}>
              <PadIcon d={IC_INFO} />
              <span>{enableWhy}</span>
            </div>
          )}
          {connected && oldLibrary && (
            <div className="ds-pad-note">
              <PadIcon d={IC_INFO} />
              <span>{lastValuesText(oldLibrary)} Update the robot library.</span>
            </div>
          )}

          <div className="ds-pad-field">
            <div className="label" id="ds-pad-input-label">
              Input
            </div>
            <div className="seg" role="radiogroup" aria-labelledby="ds-pad-input-label" onKeyDown={(e) => rovingKeyDown(e, SOURCES.map((s) => s.id), source, setSource)}>
              {SOURCES.map((s, i) => (
                <button key={s.id} role="radio" aria-checked={source === s.id} tabIndex={rovingTabIndex(SOURCES.map((x) => x.id), source, i)} className={source === s.id ? 'active' : ''} onClick={() => setSource(s.id)} title={s.title}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {source === 'physical' && (
            <div className="ds-pad-field ds-pad-field-wide slide-down">
              <label className="label" htmlFor="ds-pad-controller">
                Controller
              </label>
              {!gamepadApiAvailable() ? (
                <div className="ds-pad-note err">
                  <span>✕ This window cannot read controllers (no Gamepad API).</span>
                </div>
              ) : pads.length === 0 ? (
                <div className="ds-pad-note">
                  <span>No controller found. Plug one in, then press any button on it to wake it up.</span>
                </div>
              ) : (
                <>
                  <select
                    id="ds-pad-controller"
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
                    <div className="ds-pad-note warn">
                      <span>! This controller has no standard mapping; buttons may be mixed up.</span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="ds-pad-field">
            <div className="label" id="ds-pad-slot-label">
              Send as
            </div>
            <div className="seg" role="radiogroup" aria-labelledby="ds-pad-slot-label" onKeyDown={(e) => rovingKeyDown(e, [1, 2] as const, slot, setSlot)}>
              {([1, 2] as const).map((n, i) => (
                <button key={n} role="radio" aria-checked={slot === n} tabIndex={rovingTabIndex([1, 2] as const, slot, i)} className={slot === n ? 'active' : ''} onClick={() => setSlot(n)}>
                  gamepad{n}
                </button>
              ))}
            </div>
          </div>

          <div className="ds-pad-field">
            <div className="label">Laptop input</div>
            <div className="ds-pad-slots">
              {([1, 2] as const).map((n) => {
                const inj = n === 1 ? gpStatus?.slot1.injecting : gpStatus?.slot2.injecting;
                return (
                  <span key={n} className={`ds-pad-slot ${inj ? 'on' : ''}`}>
                    <span className={`dot ${inj ? 'ok' : 'off'}`} />
                    <strong>gamepad{n}</strong> {inj ? 'Sending' : 'Off'}
                  </span>
                );
              })}
            </div>
          </div>

          {source === 'screen' && (
            <div className="ds-pad-note">
              <span>
                Click and hold buttons, drag the sticks, and press lower on a trigger to pull it harder. <span className="kbd">Shift</span>+click latches a
                button; release a stick with <span className="kbd">Shift</span> held to keep it there.
                {anyHeld && (
                  <>
                    <br />
                    <button className="btn small" onClick={centerAll}>
                      Release all
                    </button>
                  </>
                )}
              </span>
            </div>
          )}

          {source === 'keyboard' && (
            <div className="ds-keymap slide-down">
              <div className="label">Keyboard mapping</div>
              <dl className="ds-keymap-list">
                {KEYBOARD_HELP.map(([keys, what]) => (
                  <div key={keys}>
                    <dt>
                      {keys.split(/(, | \/ )/).map((part, i) =>
                        part === ', ' ? null : part === ' / ' ? (
                          <span key={i} className="muted">
                            or
                          </span>
                        ) : (
                          <span key={i} className="kbd">
                            {part}
                          </span>
                        ),
                      )}
                    </dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
              <div className="hint">Keys are ignored while you type in a text box.</div>
            </div>
          )}
        </div>
      </div>

      <div className="hint ds-pad-foot">
        <PadIcon d={IC_SHIELD} />
        <span>The Driver Station's gamepad {slot} wins while a button is held or a stick or trigger is at 5% or more, also when a worn stick rests there. The Driver Station stays your emergency stop.</span>
      </div>
    </section>
  );
}

const IC_PAD =
  'M7 8h10a4.5 4.5 0 0 1 4.4 5.4l-.7 3.4a2.5 2.5 0 0 1-4.4 1L14.5 16h-5l-1.8 1.8a2.5 2.5 0 0 1-4.4-1l-.7-3.4A4.5 4.5 0 0 1 7 8zM8 10.8v3M6.5 12.3h3M15.5 11.3h.01M17.3 13.3h.01';
const IC_INFO = 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v5.5M12 7.5h.01';
const IC_SHIELD = 'M12 3l8 3v6c0 4.5-3.2 7.9-8 9c-4.8-1.1-8-4.5-8-9V6z';

function PadIcon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg
      className="ds-ic"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}
