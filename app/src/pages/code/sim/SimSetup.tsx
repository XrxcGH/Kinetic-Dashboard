// The simulator's first-run form (FTC-SIM-SPEC §5.1 "First-run setup" and FS3): load the robot configuration (a saved
// file, the robot's active configuration over the connection, or a file pulled from the robot over adb), show its
// devices and what the simulator binds each one to, fill the physical constants (prefilled from kinetic.project.json and
// the motor catalog), and save kinetic-sim.json and a copy of the configuration into the project.  Not in the navigation
// yet: FS6's Run in simulator button opens it.
// The pure part (draft, prefill, checks) is simSetupModel.ts.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import {
  DEVICE_KIND_LABELS,
  IMU_TAGS,
  OTOS_TAG,
  PINPOINT_TAG,
  ROBOT_CONFIG_DIR,
  configNameFromPath,
  deviceWhere,
  parseRobotConfigXml,
  type ConfigDevice,
  type RobotConfiguration,
} from '@shared/robotConfigXml';
import {
  HUB_FACINGS,
  SIM_CONFIG_FILE,
  SIM_CONFIG_MAX_BYTES,
  SIM_CONFIG_REL,
  SIM_DEFAULTS,
  SIM_PLANTS,
  SIM_ROBOT_XML_REL,
  ownValue,
  parseSimConfig,
  setOwn,
  type SimBinding,
  type SimConfigFile,
  type SimConfigurationRef,
  type SimMechanism,
  type SimOdometry,
  type SimOdometryKind,
  type SimPlant,
  type SimPod,
} from '@shared/simConfig';
import type { AdbDevice } from '@shared/ipc';
import { AUTO_PROJECT_FILE } from '@shared/protocol';
import { PRODUCT } from '@shared/names';
import { ipcErrorText, isElectron, native } from '../../../lib/ipc';
import { joinPath } from '../../../lib/paths';
import { vocab } from '../../../lib/vocab';
import { robotFiles as robotFilesService } from '../../../robot/files';
import { robotRequestsBlocked, useRobot } from '../../../robot/store';
import { useCompetitionOff } from '../../../robot/selectors';
import { Icon } from '../../../components/icons';
import { Callout, CardHead, EmptyState, PathText } from '../../../components/pageKit';
import { notify } from '../../../components/toast';
import { AsyncButton } from '../shared';
import { buildDraft, checkDraft, defaultServo, readActiveConfig } from './simSetupModel';
import './simSetup.css';

const CATALOG = parseMotorCatalog(catalogJson).motors;
const PROJECT_JSON_PLACES = [`TeamCode/src/main/assets/kinetic/${AUTO_PROJECT_FILE}`, AUTO_PROJECT_FILE];
const OTHER = '__other__';
/** How long the robot has to send its active configuration. */
const ACTIVE_CONFIG_TIMEOUT_MS = 8000;

interface Source {
  xml: string;
  configuration: RobotConfiguration;
  ref: SimConfigurationRef;
}

async function readIf(path: string): Promise<string | null> {
  try {
    return (await native.fs.exists(path)) ? await native.fs.readText(path) : null;
  } catch {
    return null;
  }
}

async function readProjectJson(dir: string): Promise<Record<string, unknown> | null> {
  for (const rel of PROJECT_JSON_PLACES) {
    const text = await readIf(joinPath(dir, rel));
    if (text == null) continue;
    try {
      const v = JSON.parse(text) as unknown;
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

const PLANT_LABELS: Record<SimPlant, string> = { elevator: 'Lift (elevator)', arm: 'Arm (gravity by angle)', flywheel: 'Flywheel', simple: 'Turret or roller (inertia only)' };
const ODOMETRY_LABELS: Record<SimOdometryKind, string> = {
  none: 'None',
  driveEncoders: 'Drive motor encoders',
  deadWheels2: 'Two dead wheels',
  deadWheels3: 'Three dead wheels',
  pinpoint: 'goBILDA Pinpoint',
  otos: 'SparkFun OTOS',
};
const BINDING_LABELS: Record<SimBinding['to'], string> = {
  drivetrain: 'Drivetrain',
  mechanism: 'Mechanism',
  free: 'Free motor',
  servo: 'Servo model',
  limit: 'Limit switch',
  imu: 'IMU',
  odometry: 'Odometry',
  inert: 'Inert',
};
const PROVENANCE_WORDS: Record<string, string> = { measured: 'measured', datasheet: 'datasheet', estimated: 'estimated', default: 'default' };

/** A mechanism with the fields of its plant (values kept where the plants share them). */
function withPlant(m: SimMechanism, plant: SimPlant): SimMechanism {
  const base: SimMechanism = { name: m.name, plant, motors: m.motors, encoder: m.encoder, gearing: m.gearing, limitSwitches: m.limitSwitches };
  if (plant === 'elevator') return { ...base, movingMassLb: m.movingMassLb ?? 2, spoolDiameterIn: m.spoolDiameterIn ?? 1.5, travelIn: m.travelIn ?? 30 };
  if (plant === 'arm') return { ...base, movingMassLb: m.movingMassLb ?? 2, comIn: m.comIn ?? 6, minDeg: m.minDeg ?? null, maxDeg: m.maxDeg ?? null, startDeg: m.startDeg ?? 0 };
  if (plant === 'flywheel') return { ...base, moiLbIn2: m.moiLbIn2 ?? 5 };
  return { ...base, moiLbIn2: m.moiLbIn2 ?? 10, minDeg: m.minDeg ?? null, maxDeg: m.maxDeg ?? null, startDeg: m.startDeg ?? 0 };
}

function odometryOf(kind: SimOdometryKind, devices: readonly ConfigDevice[], motors: readonly string[]): SimOdometry {
  const pod = (i: number, direction: SimPod['direction'], xIn: number, yIn: number): SimPod => ({
    encoder: motors[i] ?? '',
    direction,
    xIn,
    yIn,
    wheelDiameterIn: SIM_DEFAULTS.podWheelDiameterIn,
    ticksPerRev: SIM_DEFAULTS.podTicksPerRev,
    reversed: false,
  });
  switch (kind) {
    case 'deadWheels2':
      return { kind, pods: [pod(0, 'forward', 0, 4), pod(1, 'strafe', -2.5, 0)] };
    case 'deadWheels3':
      return { kind, pods: [pod(0, 'forward', 0, 6.5), pod(1, 'forward', 0, -6.5), pod(2, 'strafe', -2.5, 0)] };
    case 'pinpoint':
      return { kind, device: devices.find((d) => d.tag === PINPOINT_TAG)?.name ?? '', forwardPodYIn: 0, strafePodXIn: 0, podTicksPerMm: SIM_DEFAULTS.pinpointTicksPerMm };
    case 'otos':
      return { kind, device: devices.find((d) => d.tag === OTOS_TAG)?.name ?? '', offsetXIn: 0, offsetYIn: 0, offsetHeadingDeg: 0, linearScalar: 1, angularScalar: 1 };
    default:
      return { kind };
  }
}

// ------------------------------------------------------------------------------------------------ fields

/** A number field with its unit; commits on blur or Enter.  `nullable` lets an empty field mean "none". */
function NumField({
  label,
  unit,
  value,
  onChange,
  invalid,
  prov,
  nullable,
  step,
  hint,
}: {
  label: string;
  unit?: string;
  value: number | null | undefined;
  onChange(v: number | null): void;
  invalid?: boolean;
  prov?: string;
  nullable?: boolean;
  step?: number;
  hint?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value == null || !Number.isFinite(value) ? '' : String(value));
  const commit = () => {
    if (text == null) return;
    setText(null);
    const t = text.trim();
    if (t === '' && nullable) return onChange(null);
    const v = Number(t);
    if (t !== '' && Number.isFinite(v)) onChange(v);
  };
  const word = prov ? PROVENANCE_WORDS[prov] : undefined;
  return (
    <label className="sim-field">
      <span className="sim-field-label">
        {label}
        {word && <span className="sim-prov">{word}</span>}
      </span>
      <span className="sim-input-unit">
        <input
          className="input mono"
          type="number"
          inputMode="decimal"
          step={step ?? 'any'}
          value={shown}
          placeholder={nullable ? 'None' : undefined}
          aria-invalid={invalid || undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setText(null);
          }}
        />
        {unit && <span className="sim-unit">{unit}</span>}
      </span>
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

function PickField<T extends string>({
  label,
  value,
  options,
  onChange,
  invalid,
  placeholder,
}: {
  label: string;
  value: T | '';
  options: { value: T; label: string; disabled?: boolean }[];
  onChange(v: T): void;
  invalid?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="sim-field">
      <span className="sim-field-label">{label}</span>
      <select className="select" value={value} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value as T)}>
        {(value === '' || placeholder) && (
          <option value="" disabled>
            {placeholder ?? 'Choose…'}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Section({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <section className="sim-section" aria-label={title}>
      <h3 className="sim-h">{title}</h3>
      {sub != null && <p className="hint sim-sub">{sub}</p>}
      {children}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ card

export function SimSetupCard({ dir }: { dir: string }) {
  const [source, setSource] = useState<Source | null>(null);
  const [draft, setDraft] = useState<SimConfigFile | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const competition = useCompetitionOff();
  const activeConfig = useRobot((s) => s.devices?.configName ?? null);
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');

  // pull from the robot
  const [adbDevices, setAdbDevices] = useState<AdbDevice[] | null>(null);
  const [serial, setSerial] = useState('');
  const [robotFiles, setRobotFiles] = useState<string[] | null>(null);
  const [robotFile, setRobotFile] = useState('');

  const simPath = dir ? joinPath(dir, SIM_CONFIG_REL) : '';

  const start = useCallback(
    async (xml: string, fallbackName: string, kind: SimConfigurationRef['source'], existing: SimConfigFile | null) => {
      const parsed = parseRobotConfigXml(xml, fallbackName);
      if (!parsed.ok) {
        setError(parsed.error);
        return false;
      }
      const ref: SimConfigurationRef = { name: parsed.config.name, source: kind, file: SIM_ROBOT_XML_REL };
      const project = await readProjectJson(dir);
      const built = buildDraft({ configuration: parsed.config, ref, project, catalog: CATALOG, existing });
      setSource({ xml, configuration: parsed.config, ref });
      setDraft(built.config);
      setNotes(built.notes);
      setError(null);
      return true;
    },
    [dir],
  );

  // the project's saved file, when there is one
  useEffect(() => {
    let live = true;
    setSource(null);
    setDraft(null);
    setNotes([]);
    setError(null);
    if (!dir || !isElectron) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void (async () => {
      const text = await readIf(joinPath(dir, SIM_CONFIG_REL));
      if (!live || text == null) return;
      if (text.length > SIM_CONFIG_MAX_BYTES) return setError(`${SIM_CONFIG_FILE} is larger than ${SIM_CONFIG_MAX_BYTES / 1024} KB, so ${PRODUCT} did not read it.`);
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return setError(`${SIM_CONFIG_FILE} in this project is not valid JSON. Load the configuration again to make a new one.`);
      }
      const p = parseSimConfig(raw);
      if (!p.ok) return setError(`${SIM_CONFIG_FILE} in this project has problems: ${p.issues.filter((i) => i.level === 'error').map((i) => i.message).join(' ')}`);
      const xml = await readIf(joinPath(dir, p.config.configuration.file));
      if (!live) return;
      if (xml == null) return setError(`The configuration copy ${p.config.configuration.file} is missing. Load the configuration again.`);
      await start(xml, p.config.configuration.name, p.config.configuration.source, p.config);
    })().finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [dir, start]);

  const openFile = async () => {
    const f = await native.dialog.openFile('Choose the robot configuration file (.xml)', [{ name: 'Robot configuration', extensions: ['xml'] }]);
    if (!f) return;
    try {
      const xml = await native.fs.readText(f);
      if (await start(xml, configNameFromPath(f), 'file', null)) notify(`Loaded the configuration "${configNameFromPath(f)}".`, 'ok');
    } catch (e) {
      setError(ipcErrorText(e));
    }
  };

  const findRobotFiles = async () => {
    try {
      const devs = (await native.adb.devices()).filter((d) => d.state === 'device');
      setAdbDevices(devs);
      const s = devs.find((d) => d.serial === serial)?.serial ?? devs.find((d) => d.transport === 'usb')?.serial ?? devs[0]?.serial ?? '';
      setSerial(s);
      if (!s) {
        setRobotFiles(null);
        return setError(`No robot answered over adb. Plug the ${vocab('controller')} in with a USB cable, or connect over Wi-Fi first.`);
      }
      const files = (await native.adb.listFiles([ROBOT_CONFIG_DIR], s)).filter((f) => /\.xml$/i.test(f.name)).map((f) => f.path);
      setRobotFiles(files);
      if (files.length === 0) return setError('The robot has no saved configurations yet. Make one on the robot first.');
      const active = activeConfig ? files.find((p) => configNameFromPath(p) === activeConfig) : undefined;
      setRobotFile(active ?? (files.length === 1 ? files[0] : ''));
      setError(null);
    } catch (e) {
      setError(ipcErrorText(e));
    }
  };

  /** Puts back the project's configuration copy as it was before a pull that did not give a configuration. */
  const restoreCopy = async (path: string, before: string | null) => {
    try {
      if (before != null) await native.fs.writeText(path, before);
      else if (await native.fs.exists(path)) await native.fs.trash(path);
    } catch {
      // the pull's own error is the one to show
    }
  };

  // a pulled configuration lands in the project, as the copy the simulator reads (TeamCode/kinetic-sim-robot.xml)
  const pullRobotFile = async () => {
    if (!robotFile || !dir) return;
    const dest = joinPath(dir, SIM_ROBOT_XML_REL);
    const before = await readIf(dest);
    try {
      await native.adb.pullLog(robotFile, serial, dest);
      const xml = await native.fs.readText(dest);
      if (await start(xml, configNameFromPath(robotFile), 'robot', null)) notify(`Pulled the configuration "${configNameFromPath(robotFile)}" from the robot.`, 'ok');
      else await restoreCopy(dest, before);
    } catch (e) {
      await restoreCopy(dest, before);
      setError(ipcErrorText(e));
    }
  };

  // the robot's active configuration over the current connection (Wi-Fi, or the USB cable's forwards); read only
  const pullActiveConfig = async () => {
    if (!dir) return;
    if (robotRequestsBlocked()) return setError('Competition mode is on, so Kinetic does not reach the robot.');
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), ACTIVE_CONFIG_TIMEOUT_MS);
    let status = 0;
    let text = '';
    try {
      const res = await robotFilesService().activeConfig({ cache: 'no-store', signal: ctrl.signal });
      status = res.status;
      text = await res.text();
    } catch {
      return setError('Could not reach the robot. Check the connection, then try again.');
    } finally {
      window.clearTimeout(timer);
    }
    const got = readActiveConfig(status, text);
    if ('error' in got) return setError(got.error);
    if (!(await start(got.xml, got.name, 'robot', null))) return;
    try {
      await native.fs.writeText(joinPath(dir, SIM_ROBOT_XML_REL), got.xml);
      notify(`Pulled the active configuration "${got.name}" from the robot.`, 'ok');
    } catch (e) {
      setError(`Could not save the configuration copy in TeamCode: ${ipcErrorText(e)}`);
    }
  };

  const check = useMemo(() => (draft && source ? checkDraft(draft, source.configuration) : null), [draft, source]);
  const issueAt = useCallback((path: string) => !!check?.issues.some((i) => i.level === 'error' && (i.path === path || i.path.startsWith(`${path}.`))), [check]);

  /** Changes the draft; a typed value's provenance becomes "typed". */
  const edit = (fn: (c: SimConfigFile) => void, ...typed: string[]) => {
    setDraft((d) => {
      if (!d) return d;
      const c = structuredClone(d);
      fn(c);
      for (const p of typed) c.provenance[p] = 'typed';
      return c;
    });
  };

  const save = async () => {
    if (!check?.text || !source) return;
    try {
      await native.fs.writeText(joinPath(dir, SIM_ROBOT_XML_REL), source.xml);
      await native.fs.writeText(simPath, check.text);
      notify(`Saved ${SIM_CONFIG_FILE} and the configuration copy in TeamCode.`, 'ok');
    } catch (e) {
      notify(`Could not save: ${ipcErrorText(e)}`, 'err');
    }
  };

  if (!isElectron) {
    return (
      <Callout kind="info">The simulator setup reads and writes files in your project, so it needs the Kinetic desktop app.</Callout>
    );
  }

  const devices = source?.configuration.devices ?? [];
  const motors = devices.filter((d) => d.kind === 'motor');
  const motorOptions = motors.map((d) => ({ value: d.name, label: d.name }));
  const switchOptions = devices.filter((d) => d.kind === 'digital' || d.kind === 'analog').map((d) => ({ value: d.name, label: d.name }));
  const imuOptions = devices.filter((d) => d.kind === 'i2c' && IMU_TAGS.includes(d.tag)).map((d) => ({ value: d.name, label: d.name }));
  const bindingOf = new Map((check?.bindings ?? []).map((b) => [b.device, b]));
  const errors = check?.issues.filter((i) => i.level === 'error') ?? [];
  const warnings = [...(source?.configuration.warnings ?? []), ...(check?.issues.filter((i) => i.level === 'warning').map((i) => i.message) ?? [])];
  const prov = (p: string) => draft?.provenance[p];

  return (
    <section className="panel pg-card cd-card sim-card" aria-labelledby="sim-setup-title">
      <CardHead icon="robot" title="Simulator robot" id="sim-setup-title" sub="The robot configuration and the physical values the simulator needs" />

      <Section title="Robot configuration" sub="The simulator builds the same devices the robot has, from the configuration file the robot saved.">
        <div className="cd-actions">
          <AsyncButton className="btn" onClick={openFile}>
            <Icon name="file" size={15} /> Open a configuration file…
          </AsyncButton>
          <AsyncButton
            className="btn"
            onClick={pullActiveConfig}
            disabled={competition || !connected}
            title={
              competition
                ? 'Competition mode is on, so Kinetic does not reach the robot.'
                : !connected
                  ? 'Connect to the robot first.'
                  : "Read the robot's active configuration over the current connection (read-only)"
            }
          >
            <Icon name="wifi" size={15} /> Pull the active configuration
          </AsyncButton>
          <AsyncButton
            className="btn"
            onClick={findRobotFiles}
            disabled={competition}
            title={competition ? 'Competition mode is on, so Kinetic does not reach the robot.' : 'List the configurations saved on the robot (adb, read-only)'}
          >
            <Icon name="usb" size={15} /> Choose a file on the robot
          </AsyncButton>
        </div>
        {robotFiles && robotFiles.length > 0 && (
          <div className="sim-row">
            {adbDevices && adbDevices.length > 1 && (
              <PickField
                label="Device"
                value={serial}
                options={adbDevices.map((d) => ({ value: d.serial, label: `${d.model?.trim() || 'Device'} (${d.serial})` }))}
                onChange={(s) => {
                  setSerial(s);
                  setRobotFiles(null);
                }}
              />
            )}
            <PickField
              label="Configuration on the robot"
              value={robotFile}
              options={robotFiles.map((p) => ({ value: p, label: `${configNameFromPath(p)}${configNameFromPath(p) === activeConfig ? ' (active)' : ''}` }))}
              onChange={setRobotFile}
            />
            <AsyncButton className="btn primary sim-row-btn" onClick={pullRobotFile} disabled={!robotFile}>
              <Icon name="download" size={15} /> Pull this file
            </AsyncButton>
          </div>
        )}
        {error && (
          <Callout kind="err" role="alert">
            {error}
          </Callout>
        )}
        {loading && !source && <p className="hint">Looking for a saved {SIM_CONFIG_FILE}…</p>}
        {!loading && !source && !error && (
          <EmptyState icon="file" title="No configuration yet" compact>
            Open the robot's configuration file (.xml), or pull it from the robot. Any device name your code asks for that the
            configuration lacks is created when the simulator runs, and flagged.
          </EmptyState>
        )}
        {source && (
          <dl className="cd-kv">
            <dt>Configuration</dt>
            <dd>
              {source.configuration.name || 'Unnamed'}
              <span className="hint"> · {source.ref.source === 'robot' ? 'pulled from the robot' : 'from a file'}</span>
            </dd>
            <dt>Hubs</dt>
            <dd>{source.configuration.hubs.map((h) => h.name).join(', ') || 'None'}</dd>
            <dt>Devices</dt>
            <dd>{devices.length}</dd>
          </dl>
        )}
        {notes.length > 0 && (
          <Callout kind="info">
            <ul className="sim-list">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </Callout>
        )}
      </Section>

      {source && draft && (
        <>
          <Section title="Devices" sub="What drives or reads each configured device in the simulator.">
            <div className="table-box sim-table-box">
              <table className="table" aria-label="Configured devices">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Type</th>
                    <th scope="col">Where</th>
                    <th scope="col">Simulated as</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d, i) => {
                    const b = bindingOf.get(d.name);
                    return (
                      <tr key={`${d.name}-${i}`}>
                        <td className="mono sim-wrap">{d.name}</td>
                        <td className="sim-wrap">
                          {DEVICE_KIND_LABELS[d.kind]}
                          <span className="hint sim-block">{d.tag}</span>
                        </td>
                        <td className="sim-wrap">{deviceWhere(d)}</td>
                        <td className="sim-wrap">
                          {b ? (
                            <>
                              <span className={`badge ${b.to === 'inert' ? 'off' : 'ok'}`}>{BINDING_LABELS[b.to]}</span>
                              {b.detail && <span className="hint sim-block">{b.detail}</span>}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title="Robot and battery">
            <div className="sim-grid">
              <NumField label="Mass" unit="lb" value={draft.robot.massLb} prov={prov('robot.massLb')} invalid={issueAt('robot.massLb')} onChange={(v) => edit((c) => (c.robot.massLb = v ?? NaN), 'robot.massLb')} />
              <NumField label="Width" unit="in" value={draft.robot.widthIn} prov={prov('robot.widthIn')} invalid={issueAt('robot.widthIn')} onChange={(v) => edit((c) => (c.robot.widthIn = v ?? NaN), 'robot.widthIn')} />
              <NumField label="Length" unit="in" value={draft.robot.lengthIn} prov={prov('robot.lengthIn')} invalid={issueAt('robot.lengthIn')} onChange={(v) => edit((c) => (c.robot.lengthIn = v ?? NaN), 'robot.lengthIn')} />
              <NumField
                label="Turning inertia"
                unit="lb·in²"
                nullable
                value={draft.robot.moiLbIn2}
                prov={prov('robot.moiLbIn2')}
                invalid={issueAt('robot.moiLbIn2')}
                hint="Empty: estimated from mass and size"
                onChange={(v) => edit((c) => (c.robot.moiLbIn2 = v), 'robot.moiLbIn2')}
              />
              <NumField label="Battery, no load" unit="V" value={draft.battery.openCircuitVolts} prov={prov('battery.openCircuitVolts')} invalid={issueAt('battery.openCircuitVolts')} onChange={(v) => edit((c) => (c.battery.openCircuitVolts = v ?? NaN), 'battery.openCircuitVolts')} />
              <NumField label="Battery resistance" unit="Ω" value={draft.battery.internalOhms} prov={prov('battery.internalOhms')} invalid={issueAt('battery.internalOhms')} onChange={(v) => edit((c) => (c.battery.internalOhms = v ?? NaN), 'battery.internalOhms')} />
            </div>
          </Section>

          <Section title="Drivetrain">
            <PickField
              label="Type"
              value={draft.drivetrain?.type ?? 'none'}
              options={[
                { value: 'none', label: 'No drivetrain' },
                { value: 'mecanum', label: 'Mecanum' },
                { value: 'tank', label: 'Tank' },
              ]}
              onChange={(t) =>
                edit((c) => {
                  if (t === 'none') {
                    c.drivetrain = null;
                    if (c.odometry.kind === 'driveEncoders') c.odometry = { kind: 'none' };
                    return;
                  }
                  const prev = c.drivetrain;
                  c.drivetrain = {
                    type: t,
                    motors: t === 'mecanum' ? { frontLeft: '', frontRight: '', backLeft: '', backRight: '' } : { left: [], right: [] },
                    wheelDiameterIn: prev?.wheelDiameterIn ?? SIM_DEFAULTS.wheelDiameterIn,
                    gearRatio: prev?.gearRatio ?? SIM_DEFAULTS.gearRatio,
                    trackWidthIn: prev?.trackWidthIn ?? SIM_DEFAULTS.trackWidthIn,
                    wheelbaseIn: prev?.wheelbaseIn ?? SIM_DEFAULTS.wheelbaseIn,
                    strafeEfficiency: t === 'mecanum' ? SIM_DEFAULTS.strafeEfficiency : 1,
                  };
                })
              }
            />
            {draft.drivetrain && (
              <>
                <div className="sim-grid">
                  {'frontLeft' in draft.drivetrain.motors ? (
                    (['frontLeft', 'frontRight', 'backLeft', 'backRight'] as const).map((corner) => (
                      <PickField
                        key={corner}
                        label={{ frontLeft: 'Front left motor', frontRight: 'Front right motor', backLeft: 'Back left motor', backRight: 'Back right motor' }[corner]}
                        value={(draft.drivetrain!.motors as unknown as Record<string, string>)[corner]}
                        options={motorOptions}
                        invalid={issueAt('drivetrain.motors')}
                        onChange={(n) => edit((c) => ((c.drivetrain!.motors as unknown as Record<string, string>)[corner] = n))}
                      />
                    ))
                  ) : (
                    (['left', 'right'] as const).map((side) => (
                      <fieldset key={side} className="sim-checks">
                        <legend className="sim-field-label">{side === 'left' ? 'Left side motors' : 'Right side motors'}</legend>
                        {motors.map((d) => {
                          const list = (draft.drivetrain!.motors as { left: string[]; right: string[] })[side];
                          return (
                            <label key={d.name} className="sim-check">
                              <input
                                type="checkbox"
                                checked={list.includes(d.name)}
                                onChange={(e) =>
                                  edit((c) => {
                                    const m = c.drivetrain!.motors as { left: string[]; right: string[] };
                                    m[side] = e.target.checked ? [...m[side], d.name] : m[side].filter((x) => x !== d.name);
                                  })
                                }
                              />
                              <span className="mono">{d.name}</span>
                            </label>
                          );
                        })}
                      </fieldset>
                    ))
                  )}
                </div>
                <div className="sim-grid">
                  <NumField label="Wheel diameter" unit="in" value={draft.drivetrain.wheelDiameterIn} prov={prov('drivetrain.wheelDiameterIn')} invalid={issueAt('drivetrain.wheelDiameterIn')} onChange={(v) => edit((c) => (c.drivetrain!.wheelDiameterIn = v ?? NaN), 'drivetrain.wheelDiameterIn')} />
                  <NumField label="Gear ratio" unit="motor : wheel" value={draft.drivetrain.gearRatio} prov={prov('drivetrain.gearRatio')} invalid={issueAt('drivetrain.gearRatio')} onChange={(v) => edit((c) => (c.drivetrain!.gearRatio = v ?? NaN), 'drivetrain.gearRatio')} />
                  <NumField label="Track width" unit="in" value={draft.drivetrain.trackWidthIn} prov={prov('drivetrain.trackWidthIn')} invalid={issueAt('drivetrain.trackWidthIn')} onChange={(v) => edit((c) => (c.drivetrain!.trackWidthIn = v ?? NaN), 'drivetrain.trackWidthIn')} />
                  <NumField label="Wheelbase" unit="in" value={draft.drivetrain.wheelbaseIn} prov={prov('drivetrain.wheelbaseIn')} invalid={issueAt('drivetrain.wheelbaseIn')} onChange={(v) => edit((c) => (c.drivetrain!.wheelbaseIn = v ?? NaN), 'drivetrain.wheelbaseIn')} />
                  {draft.drivetrain.type === 'mecanum' && (
                    <NumField
                      label="Strafe efficiency"
                      unit="0 to 1"
                      value={draft.drivetrain.strafeEfficiency}
                      prov={prov('drivetrain.strafeEfficiency')}
                      invalid={issueAt('drivetrain.strafeEfficiency')}
                      onChange={(v) => edit((c) => (c.drivetrain!.strafeEfficiency = v ?? NaN), 'drivetrain.strafeEfficiency')}
                    />
                  )}
                </div>
              </>
            )}
          </Section>

          <Section title="Odometry and IMU">
            <div className="sim-grid">
              <PickField<SimOdometryKind>
                label="Odometry"
                value={draft.odometry.kind}
                options={(Object.keys(ODOMETRY_LABELS) as SimOdometryKind[]).map((k) => ({
                  value: k,
                  label: ODOMETRY_LABELS[k],
                  disabled:
                    (k === 'driveEncoders' && !draft.drivetrain) ||
                    (k === 'pinpoint' && !devices.some((d) => d.tag === PINPOINT_TAG)) ||
                    (k === 'otos' && !devices.some((d) => d.tag === OTOS_TAG)),
                }))}
                onChange={(k) => edit((c) => (c.odometry = odometryOf(k, devices, motors.map((d) => d.name))))}
              />
              <PickField
                label="IMU"
                value={draft.imu?.device ?? '__none__'}
                options={[{ value: '__none__', label: 'None' }, ...imuOptions]}
                invalid={issueAt('imu')}
                onChange={(n) => edit((c) => (c.imu = n === '__none__' ? null : { device: n, logo: c.imu?.logo ?? 'UP', usb: c.imu?.usb ?? 'FORWARD' }))}
              />
              {draft.imu && (
                <>
                  <PickField label="Hub logo faces" value={draft.imu.logo} options={HUB_FACINGS.map((f) => ({ value: f, label: f.toLowerCase() }))} invalid={issueAt('imu.usb')} onChange={(f) => edit((c) => (c.imu!.logo = f))} />
                  <PickField label="Hub USB ports face" value={draft.imu.usb} options={HUB_FACINGS.map((f) => ({ value: f, label: f.toLowerCase() }))} invalid={issueAt('imu.usb')} onChange={(f) => edit((c) => (c.imu!.usb = f))} />
                </>
              )}
            </div>
            <OdometryFields draft={draft} devices={devices} motorOptions={motorOptions} edit={edit} issueAt={issueAt} prov={prov} />
          </Section>

          <Section title="Motors" sub="The model sets each motor's speed, torque, and encoder counts. The configuration names only the motor family.">
            <div className="sim-stack">
              {motors.map((d) => {
                const m = ownValue(draft.motors, d.name);
                const value = !m ? '' : m.custom ? OTHER : (m.catalogId ?? '');
                return (
                  <div key={d.name} className="sim-motor">
                    <PickField
                      label={`${d.name} (${deviceWhere(d)})`}
                      value={value}
                      placeholder="Choose the motor…"
                      invalid={issueAt(`motors.${d.name}`)}
                      options={[...CATALOG.map((c) => ({ value: c.id, label: `${c.vendor} ${c.model}` })), { value: OTHER, label: 'Other (type values)' }]}
                      onChange={(v) =>
                        edit(
                          (c) =>
                            setOwn(
                              c.motors,
                              d.name,
                              {
                                ...(v === OTHER
                                  ? { catalogId: null, custom: ownValue(c.motors, d.name)?.custom ?? { freeRpm: 300, stallTorqueNm: 1, stallCurrentA: 9, freeCurrentA: 0.3, encoderCountsPerRev: 560 } }
                                  : { catalogId: v, custom: null }),
                                ...(ownValue(c.motors, d.name)?.reversed ? { reversed: true } : {}),
                              },
                            ),
                          `motors.${d.name}`,
                        )
                      }
                    />
                    {m?.custom && (
                      <div className="sim-grid">
                        <NumField label="Free speed" unit="rpm" value={m.custom.freeRpm} onChange={(v) => edit((c) => (c.motors[d.name].custom!.freeRpm = v ?? NaN))} invalid={issueAt(`motors.${d.name}.custom.freeRpm`)} />
                        <NumField label="Stall torque" unit="N·m" value={m.custom.stallTorqueNm} onChange={(v) => edit((c) => (c.motors[d.name].custom!.stallTorqueNm = v ?? NaN))} invalid={issueAt(`motors.${d.name}.custom.stallTorqueNm`)} />
                        <NumField label="Stall current" unit="A" value={m.custom.stallCurrentA} onChange={(v) => edit((c) => (c.motors[d.name].custom!.stallCurrentA = v ?? NaN))} invalid={issueAt(`motors.${d.name}.custom.stallCurrentA`)} />
                        <NumField label="Free current" unit="A" value={m.custom.freeCurrentA} onChange={(v) => edit((c) => (c.motors[d.name].custom!.freeCurrentA = v ?? NaN))} invalid={issueAt(`motors.${d.name}.custom.freeCurrentA`)} />
                        <NumField label="Encoder counts" unit="per output turn" value={m.custom.encoderCountsPerRev} onChange={(v) => edit((c) => (c.motors[d.name].custom!.encoderCountsPerRev = v ?? NaN))} invalid={issueAt(`motors.${d.name}.custom.encoderCountsPerRev`)} />
                      </div>
                    )}
                  </div>
                );
              })}
              {motors.length === 0 && <p className="hint">The configuration has no motors.</p>}
            </div>
          </Section>

          {Object.keys(draft.servos).length > 0 && (
            <Section title="Servos">
              <div className="sim-stack">
                {devices
                  .filter((d) => d.kind === 'servo' || d.kind === 'crServo')
                  .map((d) => {
                    const s = ownValue(draft.servos, d.name) ?? defaultServo(d.kind === 'crServo');
                    return (
                      <div key={d.name} className="sim-grid">
                        <span className="sim-field-label sim-servo-name mono">{d.name}</span>
                        {s.kind === 'servo' ? (
                          <>
                            <NumField label="Range" unit="°" value={s.rangeDeg} prov={prov(`servos.${d.name}`)} invalid={issueAt(`servos.${d.name}`)} onChange={(v) => edit((c) => setOwn(c.servos, d.name, { ...((ownValue(c.servos, d.name) ?? s) as typeof s), rangeDeg: v ?? NaN }), `servos.${d.name}`)} />
                            <NumField label="Speed" unit="s per 60°" value={s.secPer60Deg} invalid={issueAt(`servos.${d.name}`)} onChange={(v) => edit((c) => setOwn(c.servos, d.name, { ...((ownValue(c.servos, d.name) ?? s) as typeof s), secPer60Deg: v ?? NaN }), `servos.${d.name}`)} />
                          </>
                        ) : (
                          <NumField label="Free speed" unit="rpm" value={s.freeRpm} prov={prov(`servos.${d.name}`)} invalid={issueAt(`servos.${d.name}`)} onChange={(v) => edit((c) => setOwn(c.servos, d.name, { kind: 'crServo', freeRpm: v ?? NaN }), `servos.${d.name}`)} />
                        )}
                      </div>
                    );
                  })}
              </div>
            </Section>
          )}

          <Section title="Mechanisms" sub="Motors that are not in the drivetrain or a mechanism spin with no load.">
            <div className="sim-stack">
              {draft.mechanisms.map((m, i) => (
                <MechanismFields key={i} m={m} i={i} motorOptions={motorOptions} switchOptions={switchOptions} edit={edit} issueAt={issueAt} prov={prov} />
              ))}
              <div className="cd-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    edit((c) =>
                      c.mechanisms.push(withPlant({ name: `Mechanism ${c.mechanisms.length + 1}`, plant: 'simple', motors: [], encoder: null, gearing: 1, limitSwitches: [] }, 'simple')),
                    )
                  }
                >
                  <Icon name="plus" size={15} /> Add a mechanism
                </button>
              </div>
            </div>
          </Section>

          <Section title="Save">
            {errors.length > 0 && (
              <Callout kind="err">
                <span>
                  Fix {errors.length === 1 ? 'this problem' : `these ${errors.length} problems`} to save:
                </span>
                <ul className="sim-list">
                  {errors.map((e) => (
                    <li key={`${e.path}:${e.message}`}>{e.message}</li>
                  ))}
                </ul>
              </Callout>
            )}
            {warnings.length > 0 && (
              <Callout kind="warn">
                <ul className="sim-list">
                  {warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Callout>
            )}
            <div className="cd-field-note">
              <span>Saves to</span>
              <PathText path={simPath} />
            </div>
            <div className="cd-actions">
              <AsyncButton className="btn primary" onClick={save} disabled={!check?.text}>
                <Icon name="check" size={15} /> Save {SIM_CONFIG_FILE}
              </AsyncButton>
            </div>
          </Section>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ parts

type Edit = (fn: (c: SimConfigFile) => void, ...typed: string[]) => void;

function OdometryFields({
  draft,
  devices,
  motorOptions,
  edit,
  issueAt,
  prov,
}: {
  draft: SimConfigFile;
  devices: readonly ConfigDevice[];
  motorOptions: { value: string; label: string }[];
  edit: Edit;
  issueAt(path: string): boolean;
  prov(path: string): string | undefined;
}) {
  const o = draft.odometry;
  const num = (key: string, label: string, unit: string) => (
    <NumField
      key={key}
      label={label}
      unit={unit}
      value={(o as unknown as Record<string, number>)[key]}
      prov={prov(`odometry.${key}`)}
      invalid={issueAt(`odometry.${key}`)}
      onChange={(v) => edit((c) => ((c.odometry as unknown as Record<string, number>)[key] = v ?? NaN), `odometry.${key}`)}
    />
  );
  if (o.kind === 'pinpoint' || o.kind === 'otos') {
    const tag = o.kind === 'pinpoint' ? PINPOINT_TAG : OTOS_TAG;
    return (
      <div className="sim-grid">
        <PickField
          label={o.kind === 'pinpoint' ? 'Pinpoint' : 'OTOS'}
          value={o.device}
          options={devices.filter((d) => d.tag === tag).map((d) => ({ value: d.name, label: d.name }))}
          invalid={issueAt('odometry.device')}
          onChange={(n) => edit((c) => ((c.odometry as { device: string }).device = n))}
        />
        {o.kind === 'pinpoint'
          ? [num('forwardPodYIn', 'Forward pod, left of center', 'in'), num('strafePodXIn', 'Strafe pod, ahead of center', 'in'), num('podTicksPerMm', 'Pod resolution', 'ticks per mm')]
          : [
              num('offsetXIn', 'Offset forward', 'in'),
              num('offsetYIn', 'Offset left', 'in'),
              num('offsetHeadingDeg', 'Offset heading', '°'),
              num('linearScalar', 'Linear scalar', '×'),
              num('angularScalar', 'Angular scalar', '×'),
            ]}
      </div>
    );
  }
  if (o.kind !== 'deadWheels2' && o.kind !== 'deadWheels3') return null;
  const setPod = (i: number, fn: (p: SimPod) => void, typed?: string) =>
    edit((c) => fn((c.odometry as { pods: SimPod[] }).pods[i]), ...(typed ? [`odometry.pods.${i}.${typed}`] : []));
  return (
    <div className="sim-stack">
      {o.pods.map((p, i) => (
        <fieldset key={i} className="sim-pod">
          <legend className="sim-field-label">Pod {i + 1}</legend>
          <div className="sim-grid">
            <PickField label="Encoder port of" value={p.encoder} options={motorOptions} invalid={issueAt(`odometry.pods.${i}.encoder`)} onChange={(n) => setPod(i, (x) => (x.encoder = n))} />
            <PickField
              label="Measures"
              value={p.direction}
              options={[
                { value: 'forward', label: 'Forward' },
                { value: 'strafe', label: 'Strafe' },
              ]}
              invalid={issueAt('odometry.pods')}
              onChange={(v) => setPod(i, (x) => (x.direction = v))}
            />
            <NumField label="Ahead of center" unit="in" value={p.xIn} invalid={issueAt(`odometry.pods.${i}.xIn`)} onChange={(v) => setPod(i, (x) => (x.xIn = v ?? NaN), 'xIn')} />
            <NumField label="Left of center" unit="in" value={p.yIn} invalid={issueAt(`odometry.pods.${i}.yIn`)} onChange={(v) => setPod(i, (x) => (x.yIn = v ?? NaN), 'yIn')} />
            <NumField label="Wheel diameter" unit="in" value={p.wheelDiameterIn} invalid={issueAt(`odometry.pods.${i}.wheelDiameterIn`)} onChange={(v) => setPod(i, (x) => (x.wheelDiameterIn = v ?? NaN), 'wheelDiameterIn')} />
            <NumField label="Encoder counts" unit="per turn" value={p.ticksPerRev} invalid={issueAt(`odometry.pods.${i}.ticksPerRev`)} onChange={(v) => setPod(i, (x) => (x.ticksPerRev = v ?? NaN), 'ticksPerRev')} />
            <label className="sim-check sim-check-field">
              <input type="checkbox" checked={p.reversed} onChange={(e) => setPod(i, (x) => (x.reversed = e.target.checked))} />
              <span>Reversed</span>
            </label>
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function MechanismFields({
  m,
  i,
  motorOptions,
  switchOptions,
  edit,
  issueAt,
  prov,
}: {
  m: SimMechanism;
  i: number;
  motorOptions: { value: string; label: string }[];
  switchOptions: { value: string; label: string }[];
  edit: Edit;
  issueAt(path: string): boolean;
  prov(path: string): string | undefined;
}) {
  const p = `mechanisms.${i}`;
  const set = (fn: (x: SimMechanism) => void, field?: string) => edit((c) => fn(c.mechanisms[i]), ...(field ? [`mechanisms.${m.name}.${field}`] : []));
  const num = (field: 'movingMassLb' | 'spoolDiameterIn' | 'travelIn' | 'comIn' | 'moiLbIn2' | 'gearing' | 'startDeg', label: string, unit: string) => (
    <NumField
      key={field}
      label={label}
      unit={unit}
      value={m[field]}
      prov={prov(`mechanisms.${m.name}.${field}`)}
      invalid={issueAt(`${p}.${field}`)}
      onChange={(v) => set((x) => ((x as unknown as Record<string, number>)[field] = v ?? NaN), field)}
    />
  );
  const stop = (field: 'minDeg' | 'maxDeg', label: string) => (
    <NumField key={field} label={label} unit="°" nullable value={m[field]} prov={prov(`mechanisms.${m.name}.${field}`)} invalid={issueAt(`${p}.${field}`)} onChange={(v) => set((x) => (x[field] = v), field)} />
  );
  const sw = m.limitSwitches[0];
  return (
    <fieldset className="sim-mech">
      <legend className="sim-field-label">{m.name || `Mechanism ${i + 1}`}</legend>
      <div className="sim-grid">
        <label className="sim-field">
          <span className="sim-field-label">Name</span>
          <input
            className="input"
            value={m.name}
            aria-invalid={issueAt(`${p}.name`) || undefined}
            onChange={(e) =>
              edit((c) => {
                const from = `mechanisms.${c.mechanisms[i].name}.`;
                c.mechanisms[i].name = e.target.value;
                for (const k of Object.keys(c.provenance)) {
                  if (!k.startsWith(from)) continue;
                  c.provenance[`mechanisms.${e.target.value}.${k.slice(from.length)}`] = c.provenance[k];
                  delete c.provenance[k];
                }
              })
            }
          />
        </label>
        <PickField label="Plant" value={m.plant} options={SIM_PLANTS.map((k) => ({ value: k, label: PLANT_LABELS[k] }))} onChange={(k) => edit((c) => (c.mechanisms[i] = withPlant(c.mechanisms[i], k)))} />
        {num('gearing', 'Gearing', 'motor : output')}
      </div>
      <fieldset className="sim-checks">
        <legend className="sim-field-label">Motors</legend>
        {motorOptions.map((o) => (
          <label key={o.value} className="sim-check">
            <input
              type="checkbox"
              checked={m.motors.includes(o.value)}
              onChange={(e) =>
                set((x) => {
                  x.motors = e.target.checked ? [...x.motors, o.value] : x.motors.filter((n) => n !== o.value);
                  if (x.encoder && !x.motors.includes(x.encoder)) x.encoder = null;
                })
              }
            />
            <span className="mono">{o.label}</span>
          </label>
        ))}
      </fieldset>
      <div className="sim-grid">
        <PickField
          label="Encoder"
          value={m.encoder ?? '__first__'}
          options={[{ value: '__first__', label: 'The first motor' }, ...m.motors.map((n) => ({ value: n, label: n }))]}
          onChange={(n) => set((x) => (x.encoder = n === '__first__' ? null : n))}
        />
        {m.plant === 'elevator' && [num('movingMassLb', 'Moving mass', 'lb'), num('spoolDiameterIn', 'Spool diameter', 'in'), num('travelIn', 'Travel', 'in')]}
        {m.plant === 'arm' && [num('movingMassLb', 'Moving mass', 'lb'), num('comIn', 'Pivot to center of mass', 'in')]}
        {(m.plant === 'flywheel' || m.plant === 'simple') && num('moiLbIn2', 'Load inertia', 'lb·in²')}
        {(m.plant === 'arm' || m.plant === 'simple') && [stop('minDeg', 'Lower stop'), stop('maxDeg', 'Upper stop'), num('startDeg', 'Starts at', '°')]}
        <PickField
          label="Limit switch"
          value={sw?.device ?? '__none__'}
          options={[{ value: '__none__', label: 'None' }, ...switchOptions]}
          invalid={issueAt(`${p}.limitSwitches`)}
          onChange={(n) => set((x) => (x.limitSwitches = n === '__none__' ? [] : [{ device: n, at: x.limitSwitches[0]?.at ?? 'min' }]))}
        />
        {sw && (
          <PickField
            label="Pressed at"
            value={sw.at}
            options={[
              { value: 'min', label: 'The bottom (lowest position)' },
              { value: 'max', label: 'The top (highest position)' },
            ]}
            onChange={(at) => set((x) => (x.limitSwitches = [{ device: x.limitSwitches[0].device, at }]))}
          />
        )}
      </div>
      <div className="cd-actions">
        <button type="button" className="btn ghost small" onClick={() =>
            edit((c) => {
              const from = `mechanisms.${c.mechanisms[i].name}.`;
              c.mechanisms.splice(i, 1);
              for (const k of Object.keys(c.provenance)) if (k.startsWith(from)) delete c.provenance[k];
            })
          }>
          <Icon name="trash" size={14} /> Remove {m.name || 'this mechanism'}
        </button>
      </div>
    </fieldset>
  );
}
