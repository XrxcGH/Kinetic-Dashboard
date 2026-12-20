// The simulator's first-run form (FTC-SIM-SPEC §5.1 "First-run setup" and FS3): load the robot configuration (a saved
// file, the robot's active configuration over the connection, or a file pulled from the robot over adb), show its
// devices and what the simulator binds each one to, fill the physical constants (prefilled from kinetic.project.json and
// the motor catalog), and save kinetic-sim.json and a copy of the configuration into the project.  Not in the navigation
// yet: FS6's Run in simulator button opens it.
// Loading or pulling a configuration only fills the form: TeamCode/kinetic-sim-robot.xml and kinetic-sim.json are written
// on Save (user, 2026-12-20), and leaving the page with unsaved changes asks first.  A value still at its generic default
// shows a "Default" tag and a short hint on how to measure it.
// The pure part (draft, prefill, checks, unsaved, hints) is simSetupModel.ts.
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
  serializeSimConfig,
  setOwn,
  type SimBinding,
  type SimConfigFile,
  type SimConfigurationRef,
  type SimDrivetrainType,
  type SimMechanism,
  type SimMotor,
  type SimOdometry,
  type SimOdometryKind,
  type SimPlant,
  type SimPod,
} from '@shared/simConfig';
import type { AdbDevice } from '@shared/ipc';
import { AUTO_PROJECT_FILE } from '@shared/protocol';
import { PRODUCT } from '@shared/names';
import { ipcErrorText, isElectron, native } from '../../../lib/ipc';
import { guardLeave, useNav } from '../../../lib/nav';
import { joinPath } from '../../../lib/paths';
import { vocab } from '../../../lib/vocab';
import { robotFiles as robotFilesService } from '../../../robot/files';
import { robotRequestsBlocked, useRobot } from '../../../robot/store';
import { useCompetitionOff } from '../../../robot/selectors';
import { Icon } from '../../../components/icons';
import { askConfirm } from '../../../components/Modal';
import { Callout, CardHead, EmptyState, PathText } from '../../../components/pageKit';
import { notify } from '../../../components/toast';
import { AsyncButton } from '../shared';
import {
  buildDraft,
  checkDraft,
  defaultHint,
  defaultServo,
  leaveNeedsConfirm,
  readActiveConfig,
  setupUnsaved,
  tagImuDefaults,
  type SavedSetup,
} from './simSetupModel';
import './simSetup.css';

const CATALOG = parseMotorCatalog(catalogJson).motors;
const PROJECT_JSON_PLACES = [`TeamCode/src/main/assets/kinetic/${AUTO_PROJECT_FILE}`, AUTO_PROJECT_FILE];
const OTHER = '__other__';
/** How long the robot has to send its active configuration. */
const ACTIVE_CONFIG_TIMEOUT_MS = 8000;

const LEAVE_TITLE = 'Leave without saving the simulator robot?';
const LEAVE_MESSAGE = 'The simulator robot has changes that are not saved in TeamCode. Save them first, or leave without saving.';
const LEAVE_OK = 'Leave without saving';

/** The mounted form's unsaved state, for the page or panel that hosts it (FS6) to ask before closing it. */
let unsavedNow = false;

/** True while the simulator robot form shows changes that are not saved in the project. */
export function hasUnsavedSimSetup(): boolean {
  return unsavedNow;
}

/** Asks before discarding the form's unsaved changes; true when there are none or the team chose to leave. */
export function confirmLeaveSimSetup(): Promise<boolean> {
  return unsavedNow ? askConfirm({ title: LEAVE_TITLE, message: LEAVE_MESSAGE, okLabel: LEAVE_OK, danger: true }) : Promise.resolve(true);
}

/** Asks before a load or pull replaces unsaved changes. */
function confirmReplace(): Promise<boolean> {
  return unsavedNow
    ? askConfirm({
        title: 'Replace the unsaved simulator robot?',
        message: 'The simulator robot has changes that are not saved. Loading another configuration replaces them.',
        okLabel: 'Replace them',
        danger: true,
      })
    : Promise.resolve(true);
}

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
  sensor: 'Sensor',
  inert: 'Inert',
};
const PROVENANCE_WORDS: Record<string, string> = { measured: 'measured', datasheet: 'datasheet', estimated: 'estimated' };
const DRIVE_LABELS: Record<SimDrivetrainType, string> = { mecanum: 'Mecanum', xdrive: 'X-drive', tank: 'Tank' };
const DRIVE_CHOICES: SimDrivetrainType[] = ['mecanum', 'xdrive', 'tank'];
const MECH_FIELDS = ['gearing', 'movingMassLb', 'spoolDiameterIn', 'travelIn', 'comIn', 'moiLbIn2', 'minDeg', 'maxDeg', 'startDeg'] as const;
const CUSTOM_FIELDS = ['freeRpm', 'stallTorqueNm', 'stallCurrentA', 'freeCurrentA', 'encoderCountsPerRev'] as const;

/** Tags the values a mechanism gained (added, or a new plant) as generic defaults. */
function tagNewDefaults(c: SimConfigFile, before: SimMechanism | null, after: SimMechanism): void {
  for (const f of MECH_FIELDS) {
    if (after[f] !== undefined && (!before || before[f] === undefined)) setOwn(c.provenance, `mechanisms.${after.name}.${f}`, 'default');
  }
}

/** Tags the numbers of a newly chosen odometry kind as generic defaults. */
function tagOdometryDefaults(c: SimConfigFile): void {
  const o = c.odometry as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) if (typeof v === 'number') setOwn(c.provenance, `odometry.${k}`, 'default');
  if ('pods' in c.odometry) {
    c.odometry.pods.forEach((_, i) => {
      for (const f of ['xIn', 'yIn', 'wheelDiameterIn', 'ticksPerRev']) setOwn(c.provenance, `odometry.pods.${i}.${f}`, 'default');
    });
  }
}

/** Marks or clears a mechanism motor's "Mounted mirrored" flag (motors.<name>.reversed, written only when true). */
function setMirrored(c: SimConfigFile, name: string, on: boolean): void {
  const m = ownValue(c.motors, name);
  if (!m) return;
  if (on) m.reversed = true;
  else delete m.reversed;
}

/** Clears the flag on motors that are in no mechanism any more (one may still be in another while the team edits). */
function dropStrayMirrored(c: SimConfigFile, names: readonly string[]): void {
  for (const n of names) if (!c.mechanisms.some((x) => x.motors.includes(n))) setMirrored(c, n, false);
}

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
  at,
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
  /** The value's dotted path, for its "measure it" hint while it is a default (defaultHint). */
  at?: string;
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
  const isDefault = prov === 'default';
  const word = prov ? PROVENANCE_WORDS[prov] : undefined;
  const measure = isDefault && at ? defaultHint(at) : null;
  const shownHint = measure ?? hint;
  return (
    <label className="sim-field">
      <span className="sim-field-label">
        {label}
        {isDefault && <span className="sim-default">Default</span>}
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
      {shownHint && <span className="hint">{shownHint}</span>}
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
  prov,
  at,
}: {
  label: string;
  value: T | '';
  options: { value: T; label: string; disabled?: boolean }[];
  onChange(v: T): void;
  invalid?: boolean;
  placeholder?: string;
  /** The value's provenance: "default" shows the Default tag and, with `at`, its "measure it" hint (defaultHint). */
  prov?: string;
  at?: string;
}) {
  const measure = prov === 'default' && at ? defaultHint(at) : null;
  return (
    <label className="sim-field">
      <span className="sim-field-label">
        {label}
        {prov === 'default' && <span className="sim-default">Default</span>}
      </span>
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
      {measure && <span className="hint">{measure}</span>}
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
  /** What the project holds (read or last saved), or null when it has no kinetic-sim.json yet. */
  const [saved, setSaved] = useState<SavedSetup | null>(null);
  const competition = useCompetitionOff();
  const activeConfig = useRobot((s) => s.devices?.configName ?? null);
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');

  // pull from the robot
  const [adbDevices, setAdbDevices] = useState<AdbDevice[] | null>(null);
  const [serial, setSerial] = useState('');
  const [robotFiles, setRobotFiles] = useState<string[] | null>(null);
  const [robotFile, setRobotFile] = useState('');

  const simPath = dir ? joinPath(dir, SIM_CONFIG_REL) : '';

  /** Fills the form from a configuration; `fromProject` marks it as what the project already holds (not unsaved). */
  const start = useCallback(
    async (xml: string, fallbackName: string, kind: SimConfigurationRef['source'], existing: SimConfigFile | null, fromProject = false) => {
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
      if (fromProject) setSaved({ text: serializeSimConfig(built.config), xml });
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
    setSaved(null);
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
      await start(xml, p.config.configuration.name, p.config.configuration.source, p.config, true);
    })().finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [dir, start]);

  const openFile = async () => {
    if (!(await confirmReplace())) return;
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

  // a pulled configuration fills the form only; adb puts the file in Kinetic's robot-logs folder, not in the project
  const pullRobotFile = async () => {
    if (!robotFile || !dir) return;
    if (!(await confirmReplace())) return;
    try {
      const local = await native.adb.pullLog(robotFile, serial);
      const xml = await native.fs.readText(local);
      if (await start(xml, configNameFromPath(robotFile), 'robot', null)) notify(`Pulled the configuration "${configNameFromPath(robotFile)}" from the robot. Save to keep it.`, 'ok');
    } catch (e) {
      setError(ipcErrorText(e));
    }
  };

  // the robot's active configuration over the current connection (Wi-Fi, or the USB cable's forwards); read only
  const pullActiveConfig = async () => {
    if (!dir) return;
    if (robotRequestsBlocked()) return setError('Competition mode is on, so Kinetic does not reach the robot.');
    if (!(await confirmReplace())) return;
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
    if (await start(got.xml, got.name, 'robot', null)) notify(`Pulled the active configuration "${got.name}" from the robot. Save to keep it.`, 'ok');
  };

  const check = useMemo(() => (draft && source ? checkDraft(draft, source.configuration) : null), [draft, source]);
  const unsaved = setupUnsaved(saved, check?.serialized ?? null, source?.xml ?? null);
  useEffect(() => {
    unsavedNow = unsaved;
  }, [unsaved]);

  // Leaving the page with unsaved changes asks first (every way of leaving goes through lib/nav.ts navigate()); as on
  // the Mechanisms page, the navigation is put back at once, then the confirmation decides.
  useEffect(() => {
    const home = useNav.getState().page;
    const unsub = guardLeave({
      needsConfirm: (from, to) => leaveNeedsConfirm(home, from, to, unsavedNow),
      confirm: confirmLeaveSimSetup,
    });
    return () => {
      unsub();
      unsavedNow = false;
    };
  }, []);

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
      setSaved({ text: check.text, xml: source.xml });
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
              <NumField label="Mass" unit="lb" value={draft.robot.massLb} prov={prov('robot.massLb')} at="robot.massLb" invalid={issueAt('robot.massLb')} onChange={(v) => edit((c) => (c.robot.massLb = v ?? NaN), 'robot.massLb')} />
              <NumField label="Width" unit="in" value={draft.robot.widthIn} prov={prov('robot.widthIn')} at="robot.widthIn" invalid={issueAt('robot.widthIn')} onChange={(v) => edit((c) => (c.robot.widthIn = v ?? NaN), 'robot.widthIn')} />
              <NumField label="Length" unit="in" value={draft.robot.lengthIn} prov={prov('robot.lengthIn')} at="robot.lengthIn" invalid={issueAt('robot.lengthIn')} onChange={(v) => edit((c) => (c.robot.lengthIn = v ?? NaN), 'robot.lengthIn')} />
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
              <NumField label="Battery, no load" unit="V" value={draft.battery.openCircuitVolts} prov={prov('battery.openCircuitVolts')} at="battery.openCircuitVolts" invalid={issueAt('battery.openCircuitVolts')} onChange={(v) => edit((c) => (c.battery.openCircuitVolts = v ?? NaN), 'battery.openCircuitVolts')} />
              <NumField label="Battery resistance" unit="Ω" value={draft.battery.internalOhms} prov={prov('battery.internalOhms')} at="battery.internalOhms" invalid={issueAt('battery.internalOhms')} onChange={(v) => edit((c) => (c.battery.internalOhms = v ?? NaN), 'battery.internalOhms')} />
            </div>
          </Section>

          <Section title="Drivetrain">
            <PickField
              label="Type"
              value={draft.drivetrain?.type ?? 'none'}
              options={[{ value: 'none', label: 'No drivetrain' }, ...DRIVE_CHOICES.map((t) => ({ value: t, label: DRIVE_LABELS[t] }))]}
              onChange={(t) =>
                edit((c) => {
                  if (t === 'none') {
                    c.drivetrain = null;
                    if (c.odometry.kind === 'driveEncoders') c.odometry = { kind: 'none' };
                    return;
                  }
                  const prev = c.drivetrain;
                  // mecanum and X-drive name a motor per corner (kept when switching between them); tank lists sides
                  const corners = prev && 'frontLeft' in prev.motors ? { ...prev.motors } : { frontLeft: '', frontRight: '', backLeft: '', backRight: '' };
                  c.drivetrain = {
                    type: t,
                    motors: t === 'tank' ? { left: [], right: [] } : corners,
                    wheelDiameterIn: prev?.wheelDiameterIn ?? SIM_DEFAULTS.wheelDiameterIn,
                    gearRatio: prev?.gearRatio ?? SIM_DEFAULTS.gearRatio,
                    trackWidthIn: prev?.trackWidthIn ?? SIM_DEFAULTS.trackWidthIn,
                    wheelbaseIn: prev?.wheelbaseIn ?? SIM_DEFAULTS.wheelbaseIn,
                    strafeEfficiency: t === 'mecanum' ? SIM_DEFAULTS.strafeEfficiency : 1,
                  };
                  if (!prev) for (const f of ['wheelDiameterIn', 'gearRatio', 'trackWidthIn', 'wheelbaseIn']) setOwn(c.provenance, `drivetrain.${f}`, 'default');
                  if (t === 'mecanum') setOwn(c.provenance, 'drivetrain.strafeEfficiency', 'default');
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
                  <NumField label="Wheel diameter" unit="in" value={draft.drivetrain.wheelDiameterIn} prov={prov('drivetrain.wheelDiameterIn')} at="drivetrain.wheelDiameterIn" invalid={issueAt('drivetrain.wheelDiameterIn')} onChange={(v) => edit((c) => (c.drivetrain!.wheelDiameterIn = v ?? NaN), 'drivetrain.wheelDiameterIn')} />
                  <NumField label="Gear ratio" unit="motor : wheel" value={draft.drivetrain.gearRatio} prov={prov('drivetrain.gearRatio')} at="drivetrain.gearRatio" invalid={issueAt('drivetrain.gearRatio')} onChange={(v) => edit((c) => (c.drivetrain!.gearRatio = v ?? NaN), 'drivetrain.gearRatio')} />
                  <NumField label="Track width" unit="in" value={draft.drivetrain.trackWidthIn} prov={prov('drivetrain.trackWidthIn')} at="drivetrain.trackWidthIn" invalid={issueAt('drivetrain.trackWidthIn')} onChange={(v) => edit((c) => (c.drivetrain!.trackWidthIn = v ?? NaN), 'drivetrain.trackWidthIn')} />
                  <NumField label="Wheelbase" unit="in" value={draft.drivetrain.wheelbaseIn} prov={prov('drivetrain.wheelbaseIn')} at="drivetrain.wheelbaseIn" invalid={issueAt('drivetrain.wheelbaseIn')} onChange={(v) => edit((c) => (c.drivetrain!.wheelbaseIn = v ?? NaN), 'drivetrain.wheelbaseIn')} />
                  {draft.drivetrain.type === 'mecanum' && (
                    <NumField
                      label="Strafe efficiency"
                      unit="0 to 1"
                      value={draft.drivetrain.strafeEfficiency}
                      prov={prov('drivetrain.strafeEfficiency')}
                      at="drivetrain.strafeEfficiency"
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
                onChange={(k) =>
                  edit((c) => {
                    c.odometry = odometryOf(k, devices, motors.map((d) => d.name));
                    tagOdometryDefaults(c);
                  })
                }
              />
              <PickField
                label="IMU"
                value={draft.imu?.device ?? '__none__'}
                options={[{ value: '__none__', label: 'None' }, ...imuOptions]}
                invalid={issueAt('imu')}
                onChange={(n) =>
                  edit((c) => {
                    const added = !c.imu;
                    c.imu = n === '__none__' ? null : { device: n, logo: c.imu?.logo ?? 'UP', usb: c.imu?.usb ?? 'FORWARD' };
                    if (c.imu && added) tagImuDefaults(c);
                  })
                }
              />
              {draft.imu && (
                <>
                  <PickField label="Hub logo faces" value={draft.imu.logo} options={HUB_FACINGS.map((f) => ({ value: f, label: f.toLowerCase() }))} invalid={issueAt('imu.usb')} prov={prov('imu.logo')} at="imu.logo" onChange={(f) => edit((c) => (c.imu!.logo = f), 'imu.logo')} />
                  <PickField label="Hub USB ports face" value={draft.imu.usb} options={HUB_FACINGS.map((f) => ({ value: f, label: f.toLowerCase() }))} invalid={issueAt('imu.usb')} prov={prov('imu.usb')} at="imu.usb" onChange={(f) => edit((c) => (c.imu!.usb = f), 'imu.usb')} />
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
                        edit((c) => {
                          const had = ownValue(c.motors, d.name);
                          const next: SimMotor =
                            v === OTHER
                              ? { catalogId: null, custom: had?.custom ?? { freeRpm: 300, stallTorqueNm: 1, stallCurrentA: 9, freeCurrentA: 0.3, encoderCountsPerRev: 560 } }
                              : { catalogId: v, custom: null };
                          if (had?.reversed) next.reversed = true;
                          setOwn(c.motors, d.name, next);
                          for (const f of CUSTOM_FIELDS) {
                            const key = `motors.${d.name}.custom.${f}`;
                            if (v !== OTHER) delete c.provenance[key];
                            else if (!had?.custom) setOwn(c.provenance, key, 'default');
                          }
                        }, `motors.${d.name}`)
                      }
                    />
                    {m?.custom && (
                      <div className="sim-grid">
                        {(
                          [
                            ['freeRpm', 'Free speed', 'rpm'],
                            ['stallTorqueNm', 'Stall torque', 'N·m'],
                            ['stallCurrentA', 'Stall current', 'A'],
                            ['freeCurrentA', 'Free current', 'A'],
                            ['encoderCountsPerRev', 'Encoder counts', 'per output turn'],
                          ] as const
                        ).map(([f, label, unit]) => (
                          <NumField
                            key={f}
                            label={label}
                            unit={unit}
                            value={m.custom![f]}
                            prov={prov(`motors.${d.name}.custom.${f}`)}
                            at={`motors.${d.name}.custom.${f}`}
                            invalid={issueAt(`motors.${d.name}.custom.${f}`)}
                            onChange={(v) => edit((c) => (c.motors[d.name].custom![f] = v ?? NaN), `motors.${d.name}.custom.${f}`)}
                          />
                        ))}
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
                            <NumField label="Range" unit="°" value={s.rangeDeg} prov={prov(`servos.${d.name}`)} at={`servos.${d.name}.rangeDeg`} invalid={issueAt(`servos.${d.name}`)} onChange={(v) => edit((c) => setOwn(c.servos, d.name, { ...((ownValue(c.servos, d.name) ?? s) as typeof s), rangeDeg: v ?? NaN }), `servos.${d.name}`)} />
                            <NumField label="Speed" unit="s per 60°" value={s.secPer60Deg} prov={prov(`servos.${d.name}`)} at={`servos.${d.name}.secPer60Deg`} invalid={issueAt(`servos.${d.name}`)} onChange={(v) => edit((c) => setOwn(c.servos, d.name, { ...((ownValue(c.servos, d.name) ?? s) as typeof s), secPer60Deg: v ?? NaN }), `servos.${d.name}`)} />
                          </>
                        ) : (
                          <NumField label="Free speed" unit="rpm" value={s.freeRpm} prov={prov(`servos.${d.name}`)} at={`servos.${d.name}.freeRpm`} invalid={issueAt(`servos.${d.name}`)} onChange={(v) => edit((c) => setOwn(c.servos, d.name, { kind: 'crServo', freeRpm: v ?? NaN }), `servos.${d.name}`)} />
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
                <MechanismFields key={i} m={m} i={i} motorModels={draft.motors} motorOptions={motorOptions} switchOptions={switchOptions} edit={edit} issueAt={issueAt} prov={prov} />
              ))}
              <div className="cd-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    edit((c) => {
                      const added = withPlant({ name: `Mechanism ${c.mechanisms.length + 1}`, plant: 'simple', motors: [], encoder: null, gearing: 1, limitSwitches: [] }, 'simple');
                      c.mechanisms.push(added);
                      tagNewDefaults(c, null, added);
                    })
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
            {unsaved && <p className="hint">Not saved yet. Nothing is written to TeamCode until you save.</p>}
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
      at={`odometry.${key}`}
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
            <NumField label="Ahead of center" unit="in" value={p.xIn} prov={prov(`odometry.pods.${i}.xIn`)} at={`odometry.pods.${i}.xIn`} invalid={issueAt(`odometry.pods.${i}.xIn`)} onChange={(v) => setPod(i, (x) => (x.xIn = v ?? NaN), 'xIn')} />
            <NumField label="Left of center" unit="in" value={p.yIn} prov={prov(`odometry.pods.${i}.yIn`)} at={`odometry.pods.${i}.yIn`} invalid={issueAt(`odometry.pods.${i}.yIn`)} onChange={(v) => setPod(i, (x) => (x.yIn = v ?? NaN), 'yIn')} />
            <NumField label="Wheel diameter" unit="in" value={p.wheelDiameterIn} prov={prov(`odometry.pods.${i}.wheelDiameterIn`)} at={`odometry.pods.${i}.wheelDiameterIn`} invalid={issueAt(`odometry.pods.${i}.wheelDiameterIn`)} onChange={(v) => setPod(i, (x) => (x.wheelDiameterIn = v ?? NaN), 'wheelDiameterIn')} />
            <NumField label="Encoder counts" unit="per turn" value={p.ticksPerRev} prov={prov(`odometry.pods.${i}.ticksPerRev`)} at={`odometry.pods.${i}.ticksPerRev`} invalid={issueAt(`odometry.pods.${i}.ticksPerRev`)} onChange={(v) => setPod(i, (x) => (x.ticksPerRev = v ?? NaN), 'ticksPerRev')} />
            <div className="sim-field">
              <span className="sim-field-label">Counts</span>
              <label className="sim-check sim-check-field">
                <input type="checkbox" checked={p.reversed} onChange={(e) => setPod(i, (x) => (x.reversed = e.target.checked))} />
                <span>Reversed</span>
              </label>
            </div>
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function MechanismFields({
  m,
  i,
  motorModels,
  motorOptions,
  switchOptions,
  edit,
  issueAt,
  prov,
}: {
  m: SimMechanism;
  i: number;
  /** The file's motor models, for each motor's "Mounted mirrored" flag. */
  motorModels: Readonly<Record<string, SimMotor>>;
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
      at={`mechanisms.${m.name}.${field}`}
      invalid={issueAt(`${p}.${field}`)}
      onChange={(v) => set((x) => ((x as unknown as Record<string, number>)[field] = v ?? NaN), field)}
    />
  );
  const stop = (field: 'minDeg' | 'maxDeg', label: string) => (
    <NumField key={field} label={label} unit="°" nullable value={m[field]} prov={prov(`mechanisms.${m.name}.${field}`)} at={`mechanisms.${m.name}.${field}`} invalid={issueAt(`${p}.${field}`)} onChange={(v) => set((x) => (x[field] = v), field)} />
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
        <PickField
          label="Plant"
          value={m.plant}
          options={SIM_PLANTS.map((k) => ({ value: k, label: PLANT_LABELS[k] }))}
          onChange={(k) =>
            edit((c) => {
              const before = c.mechanisms[i];
              c.mechanisms[i] = withPlant(before, k);
              tagNewDefaults(c, before, c.mechanisms[i]);
            })
          }
        />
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
                edit((c) => {
                  const x = c.mechanisms[i];
                  x.motors = e.target.checked ? [...x.motors, o.value] : x.motors.filter((n) => n !== o.value);
                  if (x.encoder && !x.motors.includes(x.encoder)) x.encoder = null;
                  if (!e.target.checked) dropStrayMirrored(c, [o.value]);
                })
              }
            />
            <span className="mono">{o.label}</span>
          </label>
        ))}
      </fieldset>
      {m.motors.length > 0 && (
        <fieldset className="sim-checks">
          <legend className="sim-field-label">Mounted mirrored</legend>
          {m.motors.map((n) => (
            <label key={n} className="sim-check">
              <input type="checkbox" checked={!!ownValue(motorModels, n)?.reversed} onChange={(e) => edit((c) => setMirrored(c, n, e.target.checked))} />
              <span className="mono">{n}</span>
            </label>
          ))}
          <span className="hint sim-checks-hint">Check each motor that is mounted facing the other way (your code sets it to REVERSE).</span>
        </fieldset>
      )}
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
              const [gone] = c.mechanisms.splice(i, 1);
              dropStrayMirrored(c, gone.motors);
              for (const k of Object.keys(c.provenance)) if (k.startsWith(from)) delete c.provenance[k];
            })
          }>
          <Icon name="trash" size={14} /> Remove {m.name || 'this mechanism'}
        </button>
      </div>
    </fieldset>
  );
}
