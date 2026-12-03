// Hardware: Robot health first (the Hubs and Loop cards, pages/hardware/HealthSection.tsx), then the robot
// configuration's devices grouped by type (with Copy device report: plain text, nothing sent), a check of the device
// names the code expects (one letter or a capital off is the usual mistake), live readings (hardware monitor), and the
// device tester (hold-to-run motor power or velocity in ticks/s with an RPM view, Identify, servo positions, STOP ALL,
// the current limit, the guard's fault banner with Clear, and each motor's last-hold statistics) through the built-in
// "Kinetic Device Tester" OpMode (DIAGNOSTICS-SPEC §3.4, §4.5; MECHANISM-TOOLS-SPEC §4.8 (a) to (c)).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DEVICE_TESTER_OPMODE, DIAG_TOPICS, testerTopic, type DeviceInfo, type DeviceType } from '@shared/protocol';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { useRobot, useTopicValue } from '../robot/store';
import { useCompetitionOff } from '../robot/selectors';
import { askConfirm } from '../components/Modal';
import { Switch } from '../components/Switch';
import { Seg } from '../components/pickers';
import { notify, notifyError } from '../components/toast';
import { expectedDeviceNames, useNamesWithPrefix } from '../robot/discover';
import { groupHwNames, HW_PREFIX, sortProps, useHwMonitor } from '../robot/hw';
import { HwMonitorSwitch, HwValue } from '../widgets/special/HardwareMonitorWidget';
import { useOpModeActions } from '../components/OpModeRunner';
import { Empty, HeadButton, Icon, PanelCard } from '../components/panelKit';
import { usePersistentState } from '../lib/storage';
import { closestName, errorText } from '../lib/text';
import { navigate } from '../lib/nav';
import { TESTER_LIMIT_AMPS_RANGE, useDiagSettings, useProjectDir } from '../lib/appSettings';
import { isElectron, native } from '../lib/ipc';
import { joinPath } from '../lib/paths';
import { StateIcon } from '../widgets/basic/common';
import { NotConnected } from '../components/notConnected';
import { HealthSection } from './hardware/HealthSection';
import { DEVICE_TYPE_LABEL as TYPE_LABEL, DEVICE_TYPE_ORDER as TYPE_ORDER, deviceReportText } from './hardware/deviceReport';
import {
  choiceMotor,
  countsPerRev,
  IDENTIFY,
  maxTicksPerSec,
  OTHER_MOTOR,
  parseCountsPerRev,
  rpmText,
  servoWiggle,
  signed,
  snapVelocity,
  VELOCITY_PRESETS,
  velocityStep,
  type MotorChoice,
} from './hardware/velocity';
import '../components/panelKit.css';
import './hardware/hardware.css';

/** The FTC motor catalog (bad rows are skipped by the parser), for the velocity control's counts per revolution. */
const CATALOG = parseMotorCatalog(catalogJson).motors;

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

/** The tester's hwSet props (currentLimit and clearFault ignore the name; the robot needs hello.features.diag for them). */
type TesterProp = 'power' | 'position' | 'velocity' | 'stop' | 'currentLimit' | 'clearFault';

function sendSet(name: string, prop: TesterProp, value?: number) {
  return useRobot.getState().send({ t: 'hwSet', name, prop, value });
}

/**
 * One tester command that reports a refusal or a lost connection as an error toast (unless `quiet`, for a try that will
 * be repeated); true when the robot accepted it.
 */
async function requestSet(what: string, prop: TesterProp, value?: number, quiet = false): Promise<boolean> {
  try {
    const r = await useRobot.getState().request({ t: 'hwSet', name: '*', prop, value }, 2000);
    if (r.ok) return true;
    if (!quiet) notify(`${what}: ${r.error ?? 'refused'}`, 'err');
  } catch (e) {
    if (!quiet) notify(`${what}: ${errorText(e)}`, 'err');
  }
  return false;
}

function stopAll() {
  sendSet('*', 'stop');
}

/**
 * Hold-to-run: resends the power (or, in velocity mode, the velocity in ticks/s) every 200 ms while held (dead-man),
 * sends 0 on release.  While `blocked` (the guard's latched fault) the button is disabled and says why; a hold that is
 * running when the fault arrives is let go.
 */
function HoldButton({
  name,
  prop = 'power',
  value,
  valueText,
  onHeld,
  blocked,
  describedBy,
}: {
  name: string;
  prop?: 'power' | 'velocity';
  value: number;
  /** The value as the accessible name says it ("power 0.30", "840 ticks per second"). */
  valueText: string;
  onHeld(h: boolean): void;
  blocked?: boolean;
  describedBy?: string;
}) {
  const [held, setHeld] = useState(false);
  const heldRef = useRef(false);
  const timer = useRef<number | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  // the prop of the running hold: the release stops what the press started
  const propRef = useRef(prop);
  const release = () => {
    const was = heldRef.current || timer.current != null;
    if (timer.current != null) {
      clearInterval(timer.current);
      timer.current = null;
    }
    heldRef.current = false;
    if (was) {
      const p = propRef.current;
      sendSet(name, p, 0);
      window.setTimeout(() => sendSet(name, p, 0), 120);
      setHeld(false);
      onHeld(false);
    }
  };
  const press = async () => {
    if (heldRef.current) return;
    heldRef.current = true;
    const p = prop;
    propRef.current = p;
    setHeld(true);
    onHeld(true);
    timer.current = window.setInterval(() => sendSet(name, p, valueRef.current), 200);
    try {
      const r = await useRobot.getState().request({ t: 'hwSet', name, prop: p, value: valueRef.current }, 2000);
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
        sendSet(name, propRef.current, 0);
      }
    };
  }, []);
  useEffect(() => {
    if (blocked && (heldRef.current || timer.current != null)) release();
  }, [blocked]);
  if (blocked)
    return (
      <button type="button" className="btn sp-hold" disabled aria-describedby={describedBy} title="The guard stopped the tester: press Clear in the fault message first">
        <Icon name="nogo" size={15} /> Press Clear to run again
      </button>
    );
  return (
    <button
      type="button"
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
      aria-label={`Hold to run ${name} at ${valueText}`}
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

/** A finite number from a topic value, or null. */
function finite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * The guard's statistics of a motor's last hold (Tester/<motor>/peakA and meanA) and, on the card held last, the lowest
 * hub input voltage of that hold (Tester/MinV).  Nothing until the robot publishes them.
 */
function HoldStats({ name, motor, last }: { name: string; motor: boolean; last: boolean }) {
  const peak = finite(useTopicValue(motor ? testerTopic(name, 'peakA') : undefined));
  const mean = finite(useTopicValue(motor ? testerTopic(name, 'meanA') : undefined));
  const minV = finite(useTopicValue(last ? DIAG_TOPICS.testerMinV : undefined));
  const amps = [peak != null && `peak ${peak.toFixed(1)} A`, mean != null && `average ${mean.toFixed(1)} A`].filter(Boolean);
  if (!amps.length && minV == null) return null;
  return (
    <div className="sp-dev-stats" role="group" aria-label={`${name} last hold`}>
      {amps.length > 0 && <span>Last hold: {amps.join(', ')}</span>}
      {minV != null && <span>Lowest hub input {minV.toFixed(1)} V</span>}
    </div>
  );
}

/** The catalog grouped by vendor, for the motor picker. */
const VENDORS: [string, typeof CATALOG][] = [...new Set(CATALOG.map((m) => m.vendor))].map((v) => [v, CATALOG.filter((m) => m.vendor === v)]);

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/**
 * Identify a motor or continuous servo (§4.8 (b)): IDENTIFY.power for IDENTIFY.ms, then 0 (twice, as a release does).
 * The stop is timed from the send, not from the robot's answer; a refusal shows as an error toast.
 */
async function identifyMotor(name: string) {
  const answer = useRobot
    .getState()
    .request({ t: 'hwSet', name, prop: 'power', value: IDENTIFY.power }, 2000)
    .then(
      (r) => (r.ok ? null : (r.error ?? 'refused')),
      (e) => errorText(e),
    );
  await sleep(IDENTIFY.ms);
  sendSet(name, 'power', 0);
  window.setTimeout(() => sendSet(name, 'power', 0), 120);
  const error = await answer;
  if (error) notify(`Identify ${name}: ${error}`, 'err');
}

/** Identify a positional servo: a small wiggle around its commanded position and back (servoWiggle). */
async function identifyServo(name: string, from: number): Promise<number> {
  const steps = servoWiggle(from);
  try {
    const r = await useRobot.getState().request({ t: 'hwSet', name, prop: 'position', value: steps[0] }, 2000);
    if (!r.ok) {
      notify(`Identify ${name}: ${r.error ?? 'refused'}`, 'err');
      return from;
    }
  } catch (e) {
    notify(`Identify ${name}: ${errorText(e)}`, 'err');
    return from;
  }
  for (const p of steps.slice(1)) {
    await sleep(IDENTIFY.servoStepMs);
    sendSet(name, 'position', p);
  }
  return steps[steps.length - 1];
}

/**
 * The Identify button: disabled with the reason (title, and aria-describedby the text that explains it) when it cannot
 * run.  Busy while the nudge runs.
 */
function IdentifyButton({ name, reason, describedBy, run }: { name: string; reason: string | null; describedBy?: string; run(): Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`btn small sp-identify ${busy ? 'busy' : ''}`}
      disabled={!!reason}
      aria-disabled={busy || undefined}
      aria-describedby={reason ? describedBy : undefined}
      aria-label={`Identify ${name}`}
      title={reason ?? 'Moves it a little, so you can see which device has this name'}
      onClick={async () => {
        // busy stays focusable (aria-disabled), so a keyboard user keeps their place while the nudge runs
        if (busy) return;
        setBusy(true);
        try {
          await run();
        } finally {
          setBusy(false);
        }
      }}
    >
      <Icon name="target" size={14} /> Identify
    </button>
  );
}

/** Why a device cannot be commanded right now (null when it can), and the id of the text that says so. */
interface CardGate {
  /** The tester runs (INIT or RUNNING). */
  active: boolean;
  /** Connected, live, and not in competition mode (R704). */
  canSend: boolean;
  /** Competition mode is on (it says so rather than asking for a connection). */
  competition: boolean;
  /** The id of the tester status text (it says to start the tester). */
  notActiveId: string;
}

function gateReason(g: CardGate): [string | null, string | undefined] {
  // competition mode first: the tester cannot be started then, so "start the tester" would send the team the wrong way
  if (g.competition) return ['Competition mode is on: the tester sends nothing to the robot', undefined];
  if (!g.active) return ['Start the device tester first', g.notActiveId];
  if (!g.canSend) return ['Needs a live connection to the robot', undefined];
  return [null, undefined];
}

type DriveMode = 'power' | 'velocity';

function MotorCard({
  d,
  blocked,
  describedBy,
  last,
  onHold,
  gate,
}: {
  d: DeviceInfo;
  blocked: boolean;
  describedBy: string;
  last: boolean;
  onHold(name: string): void;
  gate: CardGate;
}) {
  // velocity control is the hub's (DcMotorEx.setVelocity, RUN_USING_ENCODER): motors only, not continuous servos
  const canVelocity = d.type === 'DcMotor';
  const [savedMode, setMode] = usePersistentState<DriveMode>(`kinetic.hw.driveMode.${d.name}`, 'power');
  const mode: DriveMode = canVelocity && savedMode === 'velocity' ? 'velocity' : 'power';
  const [power, setPower] = useState(0.3);
  const [savedChoice, setChoice] = usePersistentState<MotorChoice>(`kinetic.hw.motorModel.${d.name}`, { motor: '' });
  const choice: MotorChoice = savedChoice && typeof savedChoice.motor === 'string' ? savedChoice : { motor: '' };
  const [cprText, setCprText] = useState(choice.cpr != null ? String(choice.cpr) : '');
  const cpr = countsPerRev(choice, CATALOG);
  const picked = choiceMotor(choice, CATALOG);
  const max = maxTicksPerSec(choice, CATALOG);
  const step = velocityStep(max);
  const lim = Math.floor(max / step) * step;
  const [rawTicks, setTicks] = useState(() => snapVelocity(0.3 * max, max));
  // kept inside the picked motor's range (a slower motor picked after a fast one)
  const ticks = snapVelocity(rawTicks, max);
  const rpm = rpmText(ticks, cpr);
  const [held, setHeld] = useState(false);
  const id = useId();
  const onHeld = (h: boolean) => {
    setHeld(h);
    if (h) onHold(d.name);
  };
  const [gateText, gateId] = gateReason(gate);
  const identifyReason = gateText ?? (blocked ? 'The guard stopped the tester: press Clear in the fault message first' : held ? 'Let go of Hold to run first' : null);
  const identifyDescribedBy = gateText ? gateId : blocked ? describedBy : undefined;
  const commitCpr = () => {
    const n = parseCountsPerRev(cprText);
    setChoice({ motor: OTHER_MOTOR, cpr: n });
    setCprText(n != null ? String(n) : '');
  };
  const pct = (f: number) => `${f > 0 ? '+' : '−'}${Math.round(Math.abs(f) * 100)}%`;
  return (
    <div className={`sp-dev ${held ? 'active' : ''}`}>
      <div className="sp-dev-head">
        <span className="sp-dev-name sp-ellipsis" title={d.name}>
          {d.name}
        </span>
        <span className="badge off">{d.type === 'CRServo' ? 'CR servo' : 'Motor'}</span>
      </div>
      <div className="sp-dev-tools">
        {canVelocity && (
          <Seg<DriveMode>
            ariaLabel={`${d.name} control`}
            value={mode}
            disabled={held}
            onChange={setMode}
            options={[
              { value: 'power', label: 'Power', title: 'Run it at a power from −1 to +1' },
              { value: 'velocity', label: 'Velocity', title: 'Run it at a speed in ticks/s (the hub’s velocity control; the motor’s encoder must be plugged in)' },
            ]}
          />
        )}
        <IdentifyButton name={d.name} reason={identifyReason} describedBy={identifyDescribedBy} run={() => identifyMotor(d.name)} />
      </div>
      {mode === 'power' ? (
        <>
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
          <HoldButton name={d.name} value={power} valueText={`power ${power.toFixed(2)}`} onHeld={onHeld} blocked={blocked} describedBy={describedBy} />
        </>
      ) : (
        <>
          <label className="sp-dev-field" htmlFor={`${id}-motor`}>
            <span className="label">Motor</span>
            <select
              id={`${id}-motor`}
              className="select small"
              value={choice.motor}
              title={picked ? `${picked.vendor} ${picked.model}` : undefined}
              disabled={held}
              onChange={(e) => {
                const v = e.target.value;
                setChoice(v === OTHER_MOTOR ? { motor: v, cpr: parseCountsPerRev(cprText) } : { motor: v });
              }}
            >
              <option value="">Not chosen (no RPM)</option>
              {VENDORS.map(([vendor, motors]) => (
                <optgroup key={vendor} label={vendor}>
                  {motors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.model}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={OTHER_MOTOR}>Other (type the counts)</option>
              {choice.motor && choice.motor !== OTHER_MOTOR && !picked && <option value={choice.motor}>{choice.motor} (not in this version’s motor list)</option>}
            </select>
          </label>
          {choice.motor === OTHER_MOTOR && (
            <label className="sp-dev-field" htmlFor={`${id}-cpr`}>
              <span className="label">Counts per revolution</span>
              <input
                id={`${id}-cpr`}
                className="input small mono sp-dev-cpr"
                inputMode="decimal"
                value={cprText}
                placeholder="e.g. 537.7"
                onChange={(e) => setCprText(e.target.value.replace(/[^\d.,]/g, ''))}
                onBlur={commitCpr}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </label>
          )}
          <div className="sp-dev-head">
            <span className="label">Velocity</span>
            <span className="sp-dev-value">
              {signed(ticks)} <span className="sp-dev-unit">ticks/s</span>
            </span>
          </div>
          <div className="sp-dev-rpm">
            {rpm ?? (choice.motor === OTHER_MOTOR ? 'Type the counts per revolution to see RPM' : 'Pick the motor to see RPM')}
          </div>
          <input
            type="range"
            className="sp-range"
            min={-lim}
            max={lim}
            step={step}
            value={ticks}
            onChange={(e) => setTicks(Number(e.target.value))}
            style={rangeFill(0.5, (ticks + lim) / (2 * lim))}
            aria-label={`${d.name} velocity in ticks per second`}
            aria-valuetext={`${ticks} ticks per second${rpm ? `, ${rpm}` : ''}`}
          />
          <div className="sp-chiprow" role="group" aria-label={`${d.name} velocity presets, percent of free speed`}>
            {VELOCITY_PRESETS.map((f) => {
              const v = snapVelocity(f * max, max);
              const what = `${pct(f)} of free speed: ${signed(v)} ticks/s${cpr ? ` (${rpmText(v, cpr)})` : ''}`;
              return (
                <button type="button" key={f} className={`sp-quick ${ticks === v ? 'on' : ''}`} aria-pressed={ticks === v} onClick={() => setTicks(v)} aria-label={`Set velocity ${what}`} title={what}>
                  {pct(f)}
                </button>
              );
            })}
          </div>
          <HoldButton
            name={d.name}
            prop="velocity"
            value={ticks}
            valueText={`${ticks} ticks per second${rpm ? ` (${rpm})` : ''}`}
            onHeld={onHeld}
            blocked={blocked}
            describedBy={describedBy}
          />
        </>
      )}
      <HoldStats name={d.name} motor={d.type === 'DcMotor'} last={last} />
      <LiveLine name={d.name} />
    </div>
  );
}

function ServoCard({ d, gate }: { d: DeviceInfo; gate: CardGate }) {
  const [pos, setPos] = useState(0.5);
  const [commanded, setCommanded] = useState(false);
  const live = finite(useTopicValue(`${HW_PREFIX}${d.name}/position`));
  const last = useRef(0);
  const send = (v: number, force = false) => {
    setPos(v);
    const now = performance.now();
    if (force || now - last.current > 80) {
      last.current = now;
      setCommanded(true);
      sendSet(d.name, 'position', v);
    }
  };
  // Identify wiggles around where the servo was told to go: this card's last command, else the robot's reading of it
  const from = commanded ? pos : live;
  const [gateText, gateId] = gateReason(gate);
  const reason = gateText ?? (from == null ? 'Set a position first: Identify wiggles the servo around where it was told to go' : null);
  return (
    <div className="sp-dev">
      <div className="sp-dev-head">
        <span className="sp-dev-name sp-ellipsis" title={d.name}>
          {d.name}
        </span>
        <span className="badge off">Servo</span>
      </div>
      <div className="sp-dev-tools">
        <IdentifyButton
          name={d.name}
          reason={reason}
          describedBy={gateId}
          run={async () => {
            if (from == null) return;
            const end = await identifyServo(d.name, from);
            setPos(end);
            setCommanded(true);
          }}
        />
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

/**
 * The tester's current limit (DIAGNOSTICS-SPEC §4.5): 0.1 to 15 A for this session, starting at the Settings value
 * (diag.testerLimitAmps), sent as hwSet currentLimit when the tester starts and on every change while it runs.  "Off"
 * (currentLimit 0: no current or current-alert checks for this run; brownout and hub checks stay) only after a
 * confirmation that names the risk, and it turns back on when the tester stops.  Nothing is sent without a live
 * connection, in competition mode (R704), or to a robot library without the guard (hello.features.diag).
 */
function LimitControl({ active, canSend, supported }: { active: boolean; canSend: boolean; supported: boolean }) {
  const { testerLimitAmps } = useDiagSettings();
  const [amps, setAmps] = useState(testerLimitAmps);
  const [text, setText] = useState(String(testerLimitAmps));
  const [off, setOff] = useState(false);
  const id = useId();
  useEffect(() => {
    setAmps(testerLimitAmps);
    setText(String(testerLimitAmps));
  }, [testerLimitAmps]);
  useEffect(() => {
    if (!active) setOff(false);
  }, [active]);
  const value = off ? 0 : amps;
  const sent = useRef<number | null>(null);
  useEffect(() => {
    if (!active || !canSend || !supported) {
      sent.current = null;
      return;
    }
    if (sent.current === value) return;
    sent.current = value;
    // The robot reports INIT a moment before the tester OpMode takes device commands, so a refusal right at the start
    // is tried again (twice, 500 ms apart) before it shows as an error.
    let cancelled = false;
    let retry: number | undefined;
    const attempt = (left: number) => {
      void requestSet('Current limit', 'currentLimit', value, left > 0).then((ok) => {
        if (ok || cancelled) return;
        if (left > 0) retry = window.setTimeout(() => attempt(left - 1), 500);
        else if (sent.current === value) sent.current = null;
      });
    };
    attempt(2);
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [active, canSend, supported, value]);
  const { min, max } = TESTER_LIMIT_AMPS_RANGE;
  const commit = () => {
    const n = Number(text.replace(',', '.'));
    if (!text.trim() || !Number.isFinite(n)) {
      setText(String(amps));
      return;
    }
    const v = Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
    setText(String(v));
    setAmps(v);
  };
  const setChecks = async (on: boolean) => {
    if (on) return setOff(false);
    const ok = await askConfirm({
      title: 'Turn off the current limit?',
      message:
        'The tester will not stop a stalled or jammed motor. A stalled motor keeps pulling high current while you hold its button: it can overheat, burn out, or break the mechanism. Brownout and hub checks stay on, and the limit turns back on when the tester stops.',
      okLabel: 'Turn off the limit',
      danger: true,
    });
    if (ok) setOff(true);
  };
  return (
    <div className="sp-limit">
      <div className="sp-limit-row">
        <label className="sp-limit-label" htmlFor={off ? undefined : id}>
          Current limit
        </label>
        {off ? (
          <span className="badge err">✕ Off</span>
        ) : (
          <span className="sp-limit-field">
            <input
              id={id}
              className="input mono sp-limit-input"
              inputMode="decimal"
              value={text}
              aria-describedby={`${id}-hint`}
              onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                // Esc restores the field and, as everywhere on the card while the tester runs, still stops everything
                else if (e.key === 'Escape') setText(String(amps));
              }}
            />
            <span className="sp-limit-unit" aria-hidden="true">
              A
            </span>
          </span>
        )}
        <Switch
          checked={!off}
          onChange={(v) => void setChecks(v)}
          label="Current checks"
          disabled={!off && !(active && canSend && supported)}
          title={off || (active && canSend && supported) ? undefined : 'Current checks can be turned off only while the tester runs'}
        />
        <span className="hint sp-limit-hint" id={`${id}-hint`}>
          Stops a motor that stays above the limit for 0.3 s. {min} to {max} A; the starting value is in Settings › Network › Robot health.
        </span>
      </div>
      {!off && amps < 2 && (
        <div className="sp-warn">
          <span aria-hidden>▲</span>
          <span>Only for checking the guard on a free-spinning motor.</span>
        </div>
      )}
      {off && (
        <div className="sp-warn err">
          <span aria-hidden>▲</span>
          <span>Current checks are off until the tester stops: a stalled motor keeps running while you hold its button.</span>
        </div>
      )}
      {!supported && <div className="sp-note">The robot's Kinetic library has no current limit or fault guard. Update the robot code with the current Kinetic robot library.</div>}
    </div>
  );
}

/** The guard's latched trip (Tester/Fault) with Clear (hwSet clearFault, which also re-enables a disabled motor). */
function FaultBanner({ id, message, canSend }: { id: string; message: string; canSend: boolean }) {
  const [clearing, setClearing] = useState(false);
  const clear = async () => {
    setClearing(true);
    try {
      await requestSet('Clear', 'clearFault');
    } finally {
      setClearing(false);
    }
  };
  return (
    <div className="sp-banner err sp-tester-fault" role="alert">
      <span className="sp-tester-fault-text" id={id}>
        <b>Fault:</b> {message}
      </span>
      <button type="button" className={`btn small ${clearing ? 'busy' : ''}`} onClick={() => void clear()} disabled={!canSend || clearing} aria-describedby={id}>
        <Icon name="check" size={14} /> Clear
      </button>
    </div>
  );
}

export function DeviceTester({ devices }: { devices: DeviceInfo[] }) {
  const has = useRobot((s) => s.opModes.some((o) => o.name === DEVICE_TESTER_OPMODE));
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const live = useRobot((s) => s.source === 'live');
  const diag = useRobot((s) => !!s.hello?.features.diag);
  const competitionOff = useCompetitionOff();
  const rawFault = useTopicValue(DIAG_TOPICS.testerFault);
  const { busy, act } = useOpModeActions();
  const [lastHeld, setLastHeld] = useState<string | null>(null);
  const faultId = useId();
  const statusId = useId();
  const active = state?.name === DEVICE_TESTER_OPMODE && (state.state === 'INIT' || state.state === 'RUNNING');
  const otherRunning = !!state && !!state.name && state.state !== 'STOPPED' && !active && state.name !== '$Stop$Robot$';
  // R704: never a device command in competition mode (the app makes no connection then, and the robot refuses hwSet)
  const canSend = connected && live && !competitionOff;
  const fault = active && typeof rawFault === 'string' && rawFault.trim() ? rawFault.trim() : null;
  const motors = devices.filter((d) => d.type === 'DcMotor' || d.type === 'CRServo');
  const servos = devices.filter((d) => d.type === 'Servo');
  const gate = { active, canSend, competition: competitionOff, notActiveId: statusId };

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
          <span className="hint" id={statusId} style={{ flex: '1 1 220px', minWidth: 0 }}>
            {active
              ? 'The tester OpMode is running. Hold a button to run a motor.'
              : `Starts the "${DEVICE_TESTER_OPMODE}" OpMode on the robot. Run, identify, and move devices once it runs.`}
          </span>
          {active ? (
            <button className={`btn ${busy === 'stop' ? 'busy' : ''}`} onClick={() => act('stop')} disabled={!!busy}>
              <Icon name="stop" size={15} /> Stop the tester OpMode
            </button>
          ) : (
            <button
              className={`btn primary ${busy ? 'busy' : ''}`}
              onClick={startTester}
              disabled={!canSend || !has || !!busy || otherRunning}
              title={`INIT and START "${DEVICE_TESTER_OPMODE}"`}
            >
              <Icon name="play" size={15} /> Start device tester
            </button>
          )}
        </div>
        {fault && <FaultBanner id={faultId} message={fault} canSend={canSend} />}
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
        <LimitControl active={active} canSend={canSend} supported={!connected || diag} />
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
                  <MotorCard key={d.name} d={d} blocked={!!fault} describedBy={faultId} last={lastHeld === d.name} onHold={setLastHeld} gate={gate} />
                ))}
              </div>
            </div>
          )}
          {servos.length > 0 && (
            <div className="sp-col" style={{ gap: 8 }}>
              <h3 className="sp-section-title">Servos</h3>
              <div className="sp-dev-grid">
                {servos.map((d) => (
                  <ServoCard key={d.name} d={d} gate={gate} />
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
        <p className="hint sp-mech-link">
          <span>Setting up a lift, arm, turret, flywheel, roller, or servo? The Mechanisms page checks and tunes it step by step.</span>
          <button type="button" className="btn ghost small" onClick={() => navigate('mechanisms')} title="Mechanisms: set up, check, and tune a mechanism">
            <Icon name="sliders" size={14} /> Open Mechanisms
          </button>
        </p>
      </div>
    </PanelCard>
  );
}

export default function HardwarePage() {
  const devicesMsg = useRobot((s) => s.devices);
  const devices = devicesMsg?.devices ?? [];
  const monitorOn = useHwMonitor((s) => s.enabled);
  const connected = useRobot((s) => s.status === 'connected');
  const copyReport = () => {
    const st = useRobot.getState();
    const readings: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(st.values)) if (k.startsWith(HW_PREFIX)) readings[k] = v;
    const text = deviceReportText(st.devices?.devices ?? [], readings, {
      configName: st.devices?.configName,
      library: st.hello?.server,
      sdk: st.hello?.robot.sdk,
      rcApp: st.hello?.robot.rcApp,
      sim: st.hello?.robot.sim,
      monitorOn: useHwMonitor.getState().enabled,
    });
    // no await before the write: the clipboard needs the click's user activation
    navigator.clipboard.writeText(text).then(
      () => notify(`Copied the device report (${devices.length} device${devices.length === 1 ? '' : 's'}) to the clipboard.`, 'ok'),
      (e) => notifyError('Could not copy the device report', e),
    );
  };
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
      <PanelCard
        icon="usb"
        title="Configured devices"
        sub={monitorOn ? 'Live readings are on' : undefined}
        actions={
          <HeadButton
            icon="copy"
            label="Copy device report"
            showLabel
            onClick={copyReport}
            disabled={!devicesMsg}
            title={devicesMsg ? 'Copies the devices and their latest readings as plain text (nothing is sent)' : 'Connect to the robot to list its devices first'}
          />
        }
      >
        <div className="sp-col" style={{ gap: 12 }}>
          {!monitorOn && devices.length > 0 && <div className="sp-note">Turn on live readings (top right) to see power, position, velocity, and current.</div>}
          <DevicesTable devices={devices} connected={connected} />
        </div>
      </PanelCard>
      <DeviceTester devices={devices} />
    </div>
  );
}
