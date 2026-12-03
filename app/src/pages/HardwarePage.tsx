// Hardware: Robot health first (the Hubs and Loop cards, pages/hardware/HealthSection.tsx), then the robot
// configuration's devices grouped by type, a check of the device names the code expects (one letter or a capital off
// is the usual mistake), live readings (hardware monitor), and the device tester (hold-to-run motor power, servo
// positions, STOP ALL) through the built-in "Kinetic Device Tester" OpMode.
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEVICE_TESTER_OPMODE, type DeviceInfo, type DeviceType } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { notify } from '../components/toast';
import { expectedDeviceNames, useNamesWithPrefix } from '../robot/discover';
import { groupHwNames, HW_PREFIX, sortProps, useHwMonitor } from '../robot/hw';
import { HwMonitorSwitch, HwValue } from '../widgets/special/HardwareMonitorWidget';
import { useOpModeActions } from '../components/OpModeRunner';
import { Empty, HeadButton, Icon, PanelCard } from '../components/panelKit';
import { usePersistentState } from '../lib/storage';
import { closestName, errorText } from '../lib/text';
import { useProjectDir } from '../lib/appSettings';
import { isElectron, native } from '../lib/ipc';
import { joinPath } from '../lib/paths';
import { StateIcon } from '../widgets/basic/common';
import { NotConnected } from '../components/notConnected';
import { HealthSection } from './hardware/HealthSection';
import '../components/panelKit.css';
import './hardware/hardware.css';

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

// Device names in the robot code: string literals (or String constants) passed to hardwareMap, in Java or Kotlin.
//   hardwareMap.get(DcMotor.class, "frontLeft")   hardwareMap.get("frontLeft")   hardwareMap.dcMotor.get("arm")
//   hardwareMap.tryGet(Servo.class, "claw")       hardwareMap.get(DcMotorEx::class.java, "lift")
//   hardwareMap.get(DcMotor.class, Names.FRONT_LEFT)  with  static final String FRONT_LEFT = "frontLeft"
const HW_CALL =
  /hardwareMap\s*(?:!!)?\.\s*(?:(?:get|tryGet)\s*\(\s*(?:[\w.:<>?]+(?:\.class|::class(?:\.java)?)\s*,\s*)?|\w+\s*\.\s*get\s*\(\s*)("(?:[^"\\\n]|\\.)+"|[A-Za-z_][\w.]*)\s*\)/g;
const STRING_CONST = /(?:\bString\s+|\b(?:const\s+)?val\s+)([A-Za-z_]\w*)\s*(?::\s*String\s*)?=\s*"((?:[^"\\\n]|\\.)*)"/g;
const SKIP_SOURCE = /[\\/](build|\.gradle|\.git|generated)[\\/]|[\\/]com[\\/]kinetic[\\/]/;

/** Scans TeamCode (or the whole project) for the device names its code passes to hardwareMap. */
async function scanCodeDeviceNames(projectDir: string): Promise<{ names: string[]; files: number }> {
  const teamCode = joinPath(projectDir, 'TeamCode');
  const root = (await native.fs.exists(teamCode).catch(() => false)) ? teamCode : projectDir;
  const found = [...(await native.fs.findFiles(root, '*.java').catch(() => [])), ...(await native.fs.findFiles(root, '*.kt').catch(() => []))];
  const files = found.filter((f) => !SKIP_SOURCE.test(f)).slice(0, 800);
  const literals = new Set<string>();
  const idents = new Set<string>();
  const consts = new Map<string, Set<string>>();
  let scanned = 0;
  for (let i = 0; i < files.length; i += 24) {
    const batch = files.slice(i, i + 24);
    const texts = await Promise.all(batch.map((f) => native.fs.readText(f).catch(() => '')));
    for (const raw of texts) {
      if (!raw) continue;
      scanned++;
      // Drop comments (block, then line comments that do not start inside a string or a URL).
      const text = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:"])\/\/[^\n]*/g, '$1');
      for (const m of text.matchAll(STRING_CONST)) {
        const set = consts.get(m[1]) ?? new Set<string>();
        set.add(m[2]);
        consts.set(m[1], set);
      }
      if (!text.includes('hardwareMap')) continue;
      for (const m of text.matchAll(HW_CALL)) {
        const arg = m[1];
        if (arg.startsWith('"')) literals.add(arg.slice(1, -1).replace(/\\(.)/g, '$1'));
        else idents.add(arg.split('.').pop()!);
      }
    }
  }
  // A constant counts only when it has one value everywhere (two classes with the same field name are ambiguous).
  for (const id of idents) {
    const vals = consts.get(id);
    if (vals && vals.size === 1) literals.add([...vals][0]);
  }
  const names = [...literals].filter((n) => n.trim() && n.length <= 64).sort((a, b) => a.localeCompare(b));
  return { names, files: scanned };
}

/** Device names found in the project's code (null while scanning, or without a project folder). */
function useCodeDeviceNames(): { names: string[]; files: number } | null {
  const [projectDir] = useProjectDir();
  const [found, setFound] = useState<{ names: string[]; files: number } | null>(null);
  useEffect(() => {
    if (!isElectron || !projectDir) return setFound(null);
    let alive = true;
    scanCodeDeviceNames(projectDir).then(
      (r) => alive && setFound(r),
      () => alive && setFound(null),
    );
    return () => {
      alive = false;
    };
  }, [projectDir]);
  return found;
}

function ExpectedNames({ devices, checked }: { devices: DeviceInfo[]; checked: boolean }) {
  const groups = useRobot((s) => s.tunables);
  const fromTunables = useMemo(() => expectedDeviceNames(groups), [groups]);
  const fromCode = useCodeDeviceNames();
  // Precedence: your own list, then a Hardware group of text tunables, then the names the code passes to hardwareMap.
  const auto = fromTunables.length ? fromTunables : (fromCode?.names ?? []);
  const autoSource: 'tunables' | 'code' | null = fromTunables.length ? 'tunables' : fromCode?.names.length ? 'code' : null;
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
    <PanelCard
      icon="clipboard"
      title="Expected names"
      sub="Does the robot configuration have every device the code asks for?"
      actions={
        <HeadButton
          icon={editing ? 'x' : 'pencil'}
          label={editing ? 'Cancel' : 'Edit list'}
          showLabel
          onClick={() => {
            setDraft(expected.join('\n'));
            setEditing(!editing);
          }}
        />
      }
    >
      <div className="sp-col" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 10 }}>
          {expected.length > 0 &&
            (!checked ? (
              <span className="badge off" aria-live="polite">
                ○ {expected.length} name{expected.length === 1 ? '' : 's'}, not checked yet
              </span>
            ) : missing ? (
              <span className="badge err" aria-live="polite">
                ✕ {missing} missing
              </span>
            ) : (
              <span className="badge ok" aria-live="polite">
                ✓ All {expected.length} present
              </span>
            ))}
          <span className="hint" style={{ flex: '1 1 260px', minWidth: 0 }}>
            {custom
              ? 'Your own list (saved on this laptop).'
              : autoSource === 'tunables'
                ? 'From the robot: the text constants in Hardware groups of the tunables (for example Constants.Hardware.FRONT_LEFT_MOTOR = "frontLeft").'
                : autoSource === 'code'
                  ? `Found in your code: the names passed to hardwareMap in ${fromCode!.files} source file${fromCode!.files === 1 ? '' : 's'} of the project folder.`
                  : fromCode
                    ? 'No hardwareMap names found in the project folder. Press Edit list to type the names your code uses.'
                    : 'Choose the project folder (Code & Deploy) to find the names in your code, or press Edit list to type them.'}
            {!checked && expected.length > 0 && ' Connect to the robot to check them against its configuration.'}
          </span>
        </div>
        {editing ? (
          <div className="col" style={{ gap: 10 }}>
            <textarea className="textarea mono" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Expected device names, one per line" spellCheck={false} />
            <div className="row">
              <button
                className="btn primary"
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
                <Icon name="check" size={15} /> Save list
              </button>
              <button
                className="btn ghost"
                onClick={() => {
                  setCustom(null);
                  setEditing(false);
                }}
              >
                Use the names from the code
              </button>
            </div>
          </div>
        ) : expected.length === 0 ? (
          <Empty icon={<StateIcon name="list" size={24} />} title="No expected names yet" page>
            Press Edit list and type the device names your code uses, one per line.
          </Empty>
        ) : (
          <div className="table-box">
            <table className="table sp-hw-check" aria-label="Expected device names check">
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
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {r.name}
                    </td>
                    <td>
                      {!checked ? (
                        <span className="badge off">○ Not checked</span>
                      ) : r.present ? (
                        <span className="badge ok">✓ Present</span>
                      ) : (
                        <span className="badge err">✕ Missing</span>
                      )}
                    </td>
                    <td>
                      {!checked ? (
                        ''
                      ) : r.close && r.close.distance <= 4 ? (
                        <span>
                          <span className="mono text-warn">"{r.close.name}"</span> <span className="hint">({r.close.hint}; rename one to match)</span>
                        </span>
                      ) : r.present ? (
                        ''
                      ) : (
                        <span className="hint">Nothing close: add it in Configure Robot</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!editing && extra.length > 0 && devices.length > 0 && (
          <div className="hint">
            Configured but not in the list: <span className="mono">{extra.join(', ')}</span>
          </div>
        )}
      </div>
    </PanelCard>
  );
}

// ------------------------------------------------------------------------------------------------ devices

function DevicesTable({ devices, connected }: { devices: DeviceInfo[]; connected: boolean }) {
  const hwNames = useNamesWithPrefix(HW_PREFIX);
  const hw = useMemo(() => groupHwNames(hwNames), [hwNames]);
  const byType = useMemo(() => {
    const m = new Map<DeviceType, DeviceInfo[]>();
    for (const d of devices) m.set(d.type, [...(m.get(d.type) ?? []), d]);
    return TYPE_ORDER.filter((t) => m.has(t)).map((t) => [t, m.get(t)!.sort((a, b) => a.name.localeCompare(b.name))] as const);
  }, [devices]);
  if (!devices.length)
    return connected ? (
      <Empty icon={<StateIcon name="list" size={24} />} title="No devices yet" page>
        The robot has not listed its active configuration yet, or the configuration has no devices.
      </Empty>
    ) : (
      <NotConnected icon="usb" what="the devices of its active configuration" compact />
    );
  return (
    <div className="col" style={{ gap: 18 }}>
      {byType.map(([type, list]) => {
        // a hub's nine readings are in the Hubs card (Robot health) above, with their units and verdicts: here they
        // would only make the table scroll sideways
        const props = type === 'LynxModule' ? [] : sortProps(Array.from(new Set(list.flatMap((d) => hw.get(d.name) ?? []))));
        return (
          <div key={type} className="col" style={{ gap: 8 }}>
            <h3 className="sp-section-title">
              {TYPE_LABEL[type] ?? type} <span className="badge off">{list.length}</span>
            </h3>
            {type === 'LynxModule' && <div className="hint">Readings for each hub are in the Hubs card above.</div>}
            <div className="table-box">
              <table className="table" aria-label={TYPE_LABEL[type] ?? type}>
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
      <Icon name={held ? 'record' : 'play'} size={15} /> {held ? 'Running: let go to stop' : 'Hold to run'}
    </button>
  );
}

/** Track fill of a .sp-range slider from fraction a to fraction b (0..1), lined up with the thumb's center. */
function rangeFill(a: number, b: number): React.CSSProperties {
  const at = (f: number) => `calc(11px + (100% - 22px) * ${Math.max(0, Math.min(1, f)).toFixed(4)})`;
  return { ['--sp-a' as string]: at(Math.min(a, b)), ['--sp-b' as string]: at(Math.max(a, b)) } as React.CSSProperties;
}

function MotorCard({ d }: { d: DeviceInfo }) {
  const [power, setPower] = useState(0.3);
  const [held, setHeld] = useState(false);
  return (
    <div className={`sp-dev ${held ? 'active' : ''}`}>
      <div className="sp-dev-head">
        <span className="sp-dev-name sp-ellipsis" title={d.name}>
          {d.name}
        </span>
        <span className="badge off">{d.type === 'CRServo' ? 'CR servo' : 'Motor'}</span>
      </div>
      <div className="sp-dev-head">
        <span className="label">Power</span>
        <span className="sp-dev-value">
          {power > 0 ? '+' : power < 0 ? '−' : ''}
          {Math.abs(power).toFixed(2)}
        </span>
      </div>
      <input
        type="range"
        className="sp-range"
        min={-1}
        max={1}
        step={0.05}
        value={power}
        onChange={(e) => setPower(Number(e.target.value))}
        style={rangeFill(0.5, (power + 1) / 2)}
        aria-label={`${d.name} power`}
      />
      <div className="sp-chiprow" role="group" aria-label={`${d.name} power presets`}>
        {[-1, -0.5, -0.2, 0.2, 0.5, 1].map((p) => (
          <button type="button" key={p} className={`sp-quick ${power === p ? 'on' : ''}`} aria-pressed={power === p} onClick={() => setPower(p)} aria-label={`Set power ${p}`}>
            {p > 0 ? '+' : '−'}
            {Math.abs(p)}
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
      <div className="sp-dev-head">
        <span className="sp-dev-name sp-ellipsis" title={d.name}>
          {d.name}
        </span>
        <span className="badge off">Servo</span>
      </div>
      <div className="sp-dev-head">
        <span className="label">Position</span>
        <span className="sp-dev-value">{pos.toFixed(2)}</span>
      </div>
      <input
        type="range"
        className="sp-range"
        min={0}
        max={1}
        step={0.01}
        value={pos}
        onChange={(e) => send(Number(e.target.value))}
        onPointerUp={(e) => send(Number((e.target as HTMLInputElement).value), true)}
        onKeyUp={(e) => send(Number((e.target as HTMLInputElement).value), true)}
        style={rangeFill(0, pos)}
        aria-label={`${d.name} position`}
      />
      <div className="sp-chiprow" role="group" aria-label={`${d.name} position presets`}>
        {[0, 0.25, 0.5, 0.75, 1].map((p) => (
          <button type="button" key={p} className={`sp-quick ${pos === p ? 'on' : ''}`} onClick={() => send(p, true)} aria-label={`Move ${d.name} to ${p}`}>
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
    <div className="sp-dev-live" aria-label={`${name} live readings`}>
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
    <PanelCard icon="cpu" title="Device tester" sub="Run one motor or servo at a time">
      <div className="sp-col" style={{ gap: 14 }}>
        <div className="row" style={{ gap: 10 }}>
          <span aria-live="polite">
            {active ? <span className="badge ok">● {state!.state === 'RUNNING' ? 'Running' : 'INIT'}</span> : <span className="badge off">■ Off</span>}
          </span>
          <span className="hint" style={{ flex: '1 1 220px', minWidth: 0 }}>
            {active ? 'The tester OpMode is running. Hold a button to run a motor.' : `Starts the "${DEVICE_TESTER_OPMODE}" OpMode on the robot.`}
          </span>
          {active ? (
            <button className={`btn ${busy === 'stop' ? 'busy' : ''}`} onClick={() => act('stop')} disabled={!!busy}>
              <Icon name="stop" size={15} /> Stop the tester OpMode
            </button>
          ) : (
            <button className={`btn primary ${busy ? 'busy' : ''}`} onClick={startTester} disabled={!connected || !has || !!busy || otherRunning} title={`INIT and START "${DEVICE_TESTER_OPMODE}"`}>
              <Icon name="play" size={15} /> Start device tester
            </button>
          )}
        </div>
        <div className="sp-banner" role="alert">
          {/* One paragraph, so the sentence runs on after the bold lead-in and wraps to the banner's full width. */}
          <span>
            <b>⚠ Robot on blocks.</b> Wheels off the floor, hands and cables clear. Motors run only while you hold the button. Esc or STOP ALL stops
            everything.
          </span>
        </div>
        {!has && connected && <div className="sp-note">The robot has no "{DEVICE_TESTER_OPMODE}" OpMode. Update the robot code with the current Kinetic robot library.</div>}
        {otherRunning && (
          <div className="sp-warn">
            <span aria-hidden>▲</span>
            <span>Another OpMode ({state?.name}) is running. Stop it first.</span>
          </div>
        )}
        <div className="sp-stop-row">
          <button className="btn stop sp-stop-all" onClick={stopAll} disabled={!connected} aria-label="Stop all devices">
            <Icon name="stop" size={22} /> STOP ALL
          </button>
          <span className="hint">
            Shortcut: <span className="kbd">Esc</span>
          </span>
        </div>
        {/* Each heading is grouped with its grid (8 px under it); the groups follow the card's 14 px rhythm. */}
        <fieldset className="sp-tester-body" disabled={!active} aria-label="Devices to test" style={{ gap: 14 }}>
          {motors.length > 0 && (
            <div className="sp-col" style={{ gap: 8 }}>
              <h3 className="sp-section-title">Motors and continuous servos</h3>
              <div className="sp-dev-grid">
                {motors.map((d) => (
                  <MotorCard key={d.name} d={d} />
                ))}
              </div>
            </div>
          )}
          {servos.length > 0 && (
            <div className="sp-col" style={{ gap: 8 }}>
              <h3 className="sp-section-title">Servos</h3>
              <div className="sp-dev-grid">
                {servos.map((d) => (
                  <ServoCard key={d.name} d={d} />
                ))}
              </div>
            </div>
          )}
          {!motors.length && !servos.length && (
            <Empty icon={<StateIcon name="gear" size={24} />} title="No motors or servos" page>
              {connected ? 'The active configuration has none.' : 'Connect to the robot to list them.'}
            </Empty>
          )}
        </fieldset>
      </div>
    </PanelCard>
  );
}

export default function HardwarePage() {
  const devicesMsg = useRobot((s) => s.devices);
  const devices = devicesMsg?.devices ?? [];
  const monitorOn = useHwMonitor((s) => s.enabled);
  const connected = useRobot((s) => s.status === 'connected');
  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Hardware</h1>
        <span className="page-sub">{devicesMsg ? `Configuration "${devicesMsg.configName ?? '?'}": ${devices.length} device${devices.length === 1 ? '' : 's'}` : 'Not connected'}</span>
        <div className="toolbar">
          <HwMonitorSwitch />
        </div>
      </div>
      <HealthSection />
      <ExpectedNames devices={devices} checked={!!devicesMsg} />
      <PanelCard icon="usb" title="Configured devices" sub={monitorOn ? 'Live readings are on' : undefined}>
        <div className="sp-col" style={{ gap: 12 }}>
          {!monitorOn && devices.length > 0 && <div className="sp-note">Turn on live readings (top right) to see power, position, velocity, and current.</div>}
          <DevicesTable devices={devices} connected={connected} />
        </div>
      </PanelCard>
      <DeviceTester devices={devices} />
    </div>
  );
}
