// Hardware: the robot configuration's devices grouped by type, a check of the device names the code expects
// (one letter or a capital off is the usual mistake), live readings (hardware monitor), and the device tester
// (hold-to-run motor power, servo positions, STOP ALL) through the built-in "Kinetic Device Tester" OpMode.
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEVICE_TESTER_OPMODE, type DeviceInfo, type DeviceType } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { notify } from '../components/toast';
import { expectedDeviceNames, useNamesWithPrefix } from '../special/discover';
import { groupHwNames, HW_PREFIX, sortProps, useHwMonitor } from '../special/hw';
import { HwMonitorSwitch, HwValue } from '../widgets/special/HardwareMonitorWidget';
import { useOpModeActions } from '../special/OpModeRunner';
import { closestName, errorText, usePersistentState } from '../special/util';
import '../special/special.css';

const TYPE_ORDER: DeviceType[] = [
  'DcMotor', 'Servo', 'CRServo', 'IMU', 'Pinpoint', 'Limelight', 'Webcam', 'DistanceSensor', 'ColorSensor', 'TouchSensor',
  'AnalogInput', 'DigitalChannel', 'LED', 'VoltageSensor', 'LynxModule', 'Other',
];
const TYPE_LABEL: Partial<Record<DeviceType, string>> = {
  DcMotor: 'Motors', Servo: 'Servos', CRServo: 'Continuous servos', IMU: 'IMU', Pinpoint: 'Odometry (Pinpoint)', Limelight: 'Limelight',
  Webcam: 'Webcams', DistanceSensor: 'Distance sensors', ColorSensor: 'Color sensors', TouchSensor: 'Touch sensors', AnalogInput: 'Analog inputs',
  DigitalChannel: 'Digital channels', LED: 'LEDs', VoltageSensor: 'Voltage sensors', LynxModule: 'Hubs', Other: 'Other',
};

// ------------------------------------------------------------------------------------------------ expected names

function ExpectedNames({ devices }: { devices: DeviceInfo[] }) {
  const groups = useRobot((s) => s.tunables);
  const auto = useMemo(() => expectedDeviceNames(groups), [groups]);
  const [custom, setCustom] = usePersistentState<string[] | null>('kinetic.hw.expected', null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const expected = custom ?? auto;
  const names = devices.map((d) => d.name);
  const results = expected.map((n) => {
    const present = names.includes(n);
    return { name: n, present, close: present ? null : closestName(n, names) };
  });
  const missing = results.filter((r) => !r.present).length;
  const expectedSet = new Set(expected);
  const extra = names.filter((n) => !expectedSet.has(n));

  return (
    <section className="panel slide-up" aria-label="Expected device names">
      <div className="panel-title">
        Expected names
        {expected.length > 0 &&
          (missing ? <span className="badge err">✕ {missing} missing</span> : <span className="badge ok">✓ all {expected.length} present</span>)}
        <span className="spacer" />
        <button
          className="btn small ghost"
          onClick={() => {
            setDraft(expected.join('\n'));
            setEditing(!editing);
          }}
        >
          {editing ? 'Cancel' : 'Edit list'}
        </button>
      </div>
      <div className="hint" style={{ marginBottom: 8 }}>
        {custom
          ? 'Your own list (saved on this laptop).'
          : auto.length
            ? 'Found in the code: the text constants in Hardware groups (for example Constants.Hardware.FRONT_LEFT_MOTOR = "frontLeft").'
            : 'No Hardware group of text constants found in the tunables. Press Edit list to type the names your code uses.'}
      </div>
      {editing ? (
        <div className="col">
          <textarea className="textarea mono" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Expected device names, one per line" />
          <div className="row">
            <button
              className="btn small primary"
              onClick={() => {
                setCustom(
                  draft
                    .split(/\n|,/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                );
                setEditing(false);
              }}
            >
              Save list
            </button>
            <button
              className="btn small ghost"
              onClick={() => {
                setCustom(null);
                setEditing(false);
              }}
            >
              Use the names from the code
            </button>
          </div>
        </div>
      ) : expected.length === 0 ? null : (
        <table className="table" aria-label="Expected device names check">
          <thead>
            <tr>
              <th>Name in the code</th>
              <th>In the robot configuration?</th>
              <th>Closest configured name</th>
            </tr>
          </thead>
          <tbody className="stagger">
            {results.map((r) => (
              <tr key={r.name}>
                <td className="mono">{r.name}</td>
                <td>{r.present ? <span className="badge ok">✓ PRESENT</span> : <span className="badge err">✕ MISSING</span>}</td>
                <td>
                  {r.close && r.close.distance <= 4 ? (
                    <span>
                      <span className="mono text-warn">"{r.close.name}"</span> <span className="hint">({r.close.hint}; rename one to match)</span>
                    </span>
                  ) : r.present ? (
                    ''
                  ) : (
                    <span className="hint">nothing close: add it in Configure Robot</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!editing && extra.length > 0 && devices.length > 0 && (
        <div className="hint" style={{ marginTop: 8 }}>
          Configured but not in the list: <span className="mono">{extra.join(', ')}</span>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ devices

function DevicesTable({ devices }: { devices: DeviceInfo[] }) {
  const hwNames = useNamesWithPrefix(HW_PREFIX);
  const hw = useMemo(() => groupHwNames(hwNames), [hwNames]);
  const byType = useMemo(() => {
    const m = new Map<DeviceType, DeviceInfo[]>();
    for (const d of devices) m.set(d.type, [...(m.get(d.type) ?? []), d]);
    return TYPE_ORDER.filter((t) => m.has(t)).map((t) => [t, m.get(t)!.sort((a, b) => a.name.localeCompare(b.name))] as const);
  }, [devices]);
  if (!devices.length) return <div className="empty">No devices yet. Connect to the robot; the active configuration is listed here.</div>;
  return (
    <div className="col" style={{ gap: 14 }}>
      {byType.map(([type, list]) => {
        const props = sortProps(Array.from(new Set(list.flatMap((d) => hw.get(d.name) ?? []))));
        return (
          <div key={type} className="col" style={{ gap: 4 }}>
            <h3>
              {TYPE_LABEL[type] ?? type} <span className="muted" style={{ fontSize: 13 }}>({list.length})</span>
            </h3>
            <div className="scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Class</th>
                    <th>Connection</th>
                    {props.map((p) => (
                      <th key={p} style={{ textAlign: 'right' }}>
                        {p}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => (
                    <tr key={d.name}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {d.name}
                      </td>
                      <td className="muted sp-ellipsis" style={{ maxWidth: 240 }} title={d.className}>
                        {d.className.split('.').pop()}
                      </td>
                      <td className="muted">{d.connection ?? (d.port != null ? `port ${d.port}` : '')}</td>
                      {props.map((p) => (
                        <td key={p} style={{ textAlign: 'right' }}>
                          {hw.get(d.name)?.includes(p) ? <HwValue name={`${HW_PREFIX}${d.name}/${p}`} /> : <span className="muted">·</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ device tester

function sendSet(name: string, prop: 'power' | 'position' | 'velocity' | 'stop', value?: number) {
  return useRobot.getState().send({ t: 'hwSet', name, prop, value });
}

function stopAll() {
  sendSet('*', 'stop');
}

/** Hold-to-run: resends the power every 200 ms while held (dead-man), sends 0 on release. */
function HoldButton({ name, power, onHeld }: { name: string; power: number; onHeld(h: boolean): void }) {
  const [held, setHeld] = useState(false);
  const heldRef = useRef(false);
  const timer = useRef<number | null>(null);
  const powerRef = useRef(power);
  powerRef.current = power;
  const release = () => {
    const was = heldRef.current || timer.current != null;
    if (timer.current != null) {
      clearInterval(timer.current);
      timer.current = null;
    }
    heldRef.current = false;
    if (was) {
      sendSet(name, 'power', 0);
      window.setTimeout(() => sendSet(name, 'power', 0), 120);
      setHeld(false);
      onHeld(false);
    }
  };
  const press = async () => {
    if (heldRef.current) return;
    heldRef.current = true;
    setHeld(true);
    onHeld(true);
    timer.current = window.setInterval(() => sendSet(name, 'power', powerRef.current), 200);
    try {
      const r = await useRobot.getState().request({ t: 'hwSet', name, prop: 'power', value: powerRef.current }, 2000);
      if (!r.ok) {
        notify(`${name}: ${r.error ?? 'refused'}`, 'err');
        release();
      }
    } catch (e) {
      notify(`${name}: ${errorText(e)}`, 'err');
      release();
    }
  };
  useEffect(() => {
    const onBlur = () => heldRef.current && release();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      if (timer.current != null) {
        clearInterval(timer.current);
        timer.current = null;
        sendSet(name, 'power', 0);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <button
      className={`btn sp-hold ${held ? 'held' : 'primary'}`}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        void press();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={() => heldRef.current && release()}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          void press();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      }}
      aria-pressed={held}
      aria-label={`Hold to run ${name} at power ${power.toFixed(2)}`}
      title="Hold (mouse or Space) to run; let go to stop"
    >
      {held ? '● RUNNING' : 'Hold to run'}
    </button>
  );
}

function MotorCard({ d }: { d: DeviceInfo }) {
  const [power, setPower] = useState(0.3);
  const [held, setHeld] = useState(false);
  return (
    <div className={`sp-dev ${held ? 'active' : ''}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="mono" style={{ fontWeight: 700 }}>
          {d.name}
        </span>
        <span className="hint">{d.type === 'CRServo' ? 'CR servo' : 'motor'}</span>
      </div>
      <label className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        <span className="hint">Power</span>
        <input
          type="range"
          className="slider"
          min={-1}
          max={1}
          step={0.05}
          value={power}
          onChange={(e) => setPower(Number(e.target.value))}
          style={{ flex: 1 }}
          aria-label={`${d.name} power`}
        />
        <span className="mono" style={{ width: 46, textAlign: 'right' }}>
          {power.toFixed(2)}
        </span>
      </label>
      <div className="row" style={{ gap: 4 }}>
        {[-1, -0.5, -0.2, 0.2, 0.5, 1].map((p) => (
          <button key={p} className={`btn small ${power === p ? 'sp-btn-on' : ''}`} onClick={() => setPower(p)} aria-label={`Set power ${p}`}>
            {p > 0 ? '+' : ''}
            {p}
          </button>
        ))}
      </div>
      <HoldButton name={d.name} power={power} onHeld={setHeld} />
      <LiveLine name={d.name} />
    </div>
  );
}

function ServoCard({ d }: { d: DeviceInfo }) {
  const [pos, setPos] = useState(0.5);
  const last = useRef(0);
  const send = (v: number, force = false) => {
    setPos(v);
    const now = performance.now();
    if (force || now - last.current > 80) {
      last.current = now;
      sendSet(d.name, 'position', v);
    }
  };
  return (
    <div className="sp-dev">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="mono" style={{ fontWeight: 700 }}>
          {d.name}
        </span>
        <span className="hint">servo</span>
      </div>
      <label className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        <span className="hint">Position</span>
        <input
          type="range"
          className="slider"
          min={0}
          max={1}
          step={0.01}
          value={pos}
          onChange={(e) => send(Number(e.target.value))}
          onPointerUp={(e) => send(Number((e.target as HTMLInputElement).value), true)}
          onKeyUp={(e) => send(Number((e.target as HTMLInputElement).value), true)}
          style={{ flex: 1 }}
          aria-label={`${d.name} position`}
        />
        <span className="mono" style={{ width: 46, textAlign: 'right' }}>
          {pos.toFixed(2)}
        </span>
      </label>
      <div className="row" style={{ gap: 4 }}>
        {[0, 0.25, 0.5, 0.75, 1].map((p) => (
          <button key={p} className="btn small" onClick={() => send(p, true)} aria-label={`Move ${d.name} to ${p}`}>
            {p}
          </button>
        ))}
      </div>
      <LiveLine name={d.name} />
    </div>
  );
}

function LiveLine({ name }: { name: string }) {
  const raw = useNamesWithPrefix(`${HW_PREFIX}${name}/`);
  if (!raw.length) return null;
  const names = sortProps(raw.map((n) => n.split('/').pop() ?? n)).map((p) => `${HW_PREFIX}${name}/${p}`);
  return (
    <div className="row hint" style={{ gap: 10 }}>
      {names.map((n) => (
        <span key={n}>
          {n.split('/').pop()} <HwValue name={n} />
        </span>
      ))}
    </div>
  );
}

function DeviceTester({ devices }: { devices: DeviceInfo[] }) {
  const has = useRobot((s) => s.opModes.some((o) => o.name === DEVICE_TESTER_OPMODE));
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const { busy, act } = useOpModeActions();
  const active = state?.name === DEVICE_TESTER_OPMODE && (state.state === 'INIT' || state.state === 'RUNNING');
  const otherRunning = !!state && !!state.name && state.state !== 'STOPPED' && !active && state.name !== '$Stop$Robot$';
  const motors = devices.filter((d) => d.type === 'DcMotor' || d.type === 'CRServo');
  const servos = devices.filter((d) => d.type === 'Servo');

  // Escape = STOP ALL while the tester runs
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopAll();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stopAll();
    };
  }, [active]);

  async function startTester() {
    if (!(await act('init', DEVICE_TESTER_OPMODE))) return;
    // wait for INIT, then press START
    const t0 = performance.now();
    while (performance.now() - t0 < 5000) {
      const st = useRobot.getState().opModeState;
      if (st?.name === DEVICE_TESTER_OPMODE && st.state === 'INIT') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await act('start');
  }

  return (
    <section className="panel slide-up" aria-label="Device tester">
      <div className="panel-title">
        Device tester
        {active ? <span className="badge ok">● {state!.state === 'RUNNING' ? 'RUNNING' : 'INIT'}</span> : <span className="badge off">■ off</span>}
        <span className="spacer" />
        {active ? (
          <button className={`btn small ${busy === 'stop' ? 'busy' : ''}`} onClick={() => act('stop')} disabled={!!busy}>
            Stop the tester OpMode
          </button>
        ) : (
          <button className={`btn small primary ${busy ? 'busy' : ''}`} onClick={startTester} disabled={!connected || !has || !!busy || otherRunning} title={`INIT and START "${DEVICE_TESTER_OPMODE}"`}>
            ▶ Start device tester
          </button>
        )}
      </div>
      <div className="sp-banner" role="alert" style={{ marginBottom: 10 }}>
        <b>⚠ Robot on blocks!</b>
        <span>Wheels off the floor, hands and cables clear. Motors run only while you hold the button. Esc or STOP ALL stops everything.</span>
      </div>
      {!has && connected && <div className="hint">The robot has no "{DEVICE_TESTER_OPMODE}" OpMode. Update the robot code with the current Kinetic robot library.</div>}
      {otherRunning && <div className="hint text-warn">Another OpMode ({state?.name}) is running. Stop it first.</div>}
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn stop sp-stop-all" onClick={stopAll} disabled={!connected} aria-label="Stop all devices">
          ■ STOP ALL
        </button>
        <span className="hint">
          Shortcut: <span className="kbd">Esc</span>
        </span>
      </div>
      <fieldset disabled={!active} style={{ border: 'none', padding: 0, margin: 0, opacity: active ? 1 : 0.55 }}>
        {motors.length > 0 && (
          <>
            <h3 style={{ marginBottom: 6 }}>Motors and continuous servos</h3>
            <div className="sp-dev-grid">
              {motors.map((d) => (
                <MotorCard key={d.name} d={d} />
              ))}
            </div>
          </>
        )}
        {servos.length > 0 && (
          <>
            <h3 style={{ margin: '12px 0 6px' }}>Servos</h3>
            <div className="sp-dev-grid">
              {servos.map((d) => (
                <ServoCard key={d.name} d={d} />
              ))}
            </div>
          </>
        )}
        {!motors.length && !servos.length && <div className="hint">No motors or servos in the configuration.</div>}
      </fieldset>
    </section>
  );
}

export default function HardwarePage() {
  const devicesMsg = useRobot((s) => s.devices);
  const devices = devicesMsg?.devices ?? [];
  const monitorOn = useHwMonitor((s) => s.enabled);
  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Hardware</h1>
        <span className="page-sub">
          {devicesMsg ? `Configuration "${devicesMsg.configName ?? '?'}": ${devices.length} devices` : 'Not connected'}
        </span>
        <div className="toolbar">
          <HwMonitorSwitch />
        </div>
      </div>
      <ExpectedNames devices={devices} />
      <section className="panel slide-up" aria-label="Configured devices">
        <div className="panel-title">
          Configured devices
          {!monitorOn && <span className="hint">Turn on live readings to see power, position, velocity, and current.</span>}
        </div>
        <DevicesTable devices={devices} />
      </section>
      <DeviceTester devices={devices} />
    </div>
  );
}
