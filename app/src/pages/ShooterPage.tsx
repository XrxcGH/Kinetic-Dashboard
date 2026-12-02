// Shooter & Vision: a ready-made page for a robot with a camera or vision code, a shot table, or a flywheel.  Camera
// and aim readout, shot table editor, shot session (TEST_DAY 2.6), flywheel tuner, and the trajectory estimate.  Each
// panel shows when this robot has what it needs (a camera or vision topics, a SHOT_TABLE tunable, flywheel topics or
// gains); a robot with none of them gets one setup card instead of a page of empty panels.  The navigation shows the
// page only for such robots (useShooterPageRelevant, pages/index.ts).  Panel settings are saved on this laptop.
import { useEffect, useId, useMemo, useState, useSyncExternalStore, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import { Modal } from '../components/Modal';
import type { WidgetSettingsProps } from '../dashboard/types';
import { isElectron, native } from '../lib/ipc';
import { navigate } from '../lib/nav';
import { useRobot, type RobotStore } from '../robot/store';
import { CameraView, CameraSettings, CAMERA_DEFAULTS, isLimelightCamera, type CameraConfig } from '../widgets/special/CameraWidget';
import { LimelightReadout, LimelightSettings, LIMELIGHT_DEFAULTS, type LimelightConfig } from '../widgets/special/LimelightWidget';
import { ShotTableEditor, ShotTableSettings, SHOT_TABLE_DEFAULTS, type ShotTableConfig } from '../widgets/special/ShotTableWidget';
import { ControlTuner, FLYWHEEL_DEFAULTS, TunerSettings, type TunerConfig } from '../widgets/special/TunerWidgets';
import { TrajectorySettings, TrajectoryView, TRAJECTORY_DEFAULTS, type TrajectoryConfig } from '../widgets/special/TrajectoryWidget';
import { guessShooterTopics } from '../widgets/special/shooterTopics';
import { WidgetState } from '../widgets/basic/common';
import { findShotTable, hasFlywheelGains } from '../special/discover';
import { ShotSession } from '../special/ShotSession';
import { OpModeQuick } from '../special/OpModeRunner';
import { HeadButton, Icon, PanelCard } from '../special/ui';
import type { IconName as SharedIconName } from '../code/icons';
import { usePersistentConfig, usePersistentState } from '../special/util';
import '../special/special.css';

// ------------------------------------------------------------------------------------------------ what the robot has

export interface ShooterSources {
  /** A robot camera, or topics of vision code (Limelight/, Vision/, AprilTag/...). */
  vision: boolean;
  /** Topics under the readout prefix (Limelight/ by default): the aim readout has something to show. */
  readout: boolean;
  /** A camera or topics that are the Limelight's. */
  limelight: boolean;
  /** A shot table tunable (SHOT_TABLE, or a double[][] named like one). */
  shotTable: boolean;
  /** Flywheel topics (Shooter/VelocityTps or this robot's own), or flywheel gains. */
  flywheel: boolean;
}
const NONE: ShooterSources = { vision: false, readout: false, limelight: false, shotTable: false, flywheel: false };
const KEYS = Object.keys(NONE) as (keyof ShooterSources)[];
const anySource = (s: ShooterSources) => s.vision || s.shotTable || s.flywheel;

const VISION_TOPIC = /^(limelight|vision|apriltags?|camera|photon\w*)\//i;

// Computed from the topic list, the tunables, and hello, which change far less often than the values: cached per
// set of references, so the store selector below stays cheap at the data rate.
const memos = new Map<string, { topics: unknown; tunables: unknown; hello: unknown; out: ShooterSources }>();
function computeSources(s: RobotStore, prefix: string): ShooterSources {
  const memo = memos.get(prefix);
  if (memo && s.topics === memo.topics && s.tunableById === memo.tunables && s.hello === memo.hello) return memo.out;
  const names = Object.keys(s.topics);
  const cams = s.hello?.cameras ?? [];
  const pre = prefix.trim();
  const readout = !!pre && names.some((n) => n.startsWith(pre));
  const limelight = names.some((n) => /^limelight\//i.test(n)) || cams.some((c) => isLimelightCamera(c.name));
  const vision = readout || limelight || cams.length > 0 || names.some((n) => VISION_TOPIC.test(n));
  const shotTable = !!findShotTable(s.tunableById);
  const g = guessShooterTopics(s.topics);
  // Gains named like a flywheel's only: an arm's or a lift's PIDF does not make a shooter.
  const flywheel = names.includes(FLYWHEEL_DEFAULTS.measTopic) || (!!g.target && !!g.actual) || hasFlywheelGains(s.tunableById);
  const out = { vision, readout, limelight, shotTable, flywheel };
  if (memos.size > 8) memos.clear();
  memos.set(prefix, { topics: s.topics, tunables: s.tunableById, hello: s.hello, out });
  return out;
}
const encode = (s: ShooterSources) => KEYS.map((k) => (s[k] ? '1' : '0')).join('');
const decode = (bits: string): ShooterSources => Object.fromEntries(KEYS.map((k, i) => [k, bits[i] === '1'])) as unknown as ShooterSources;

// What the last robot that sent its topic list had, remembered on this laptop, so the page and its nav entry stay put
// while the robot is off (and appear at start-up for a team that has a shooter).
const SEEN_KEY = 'kinetic.shooter.seen';
let seenBits: string | null = (() => {
  try {
    const bits = localStorage.getItem(SEEN_KEY);
    if (bits != null) return bits;
    // A laptop that used this page before the page became optional keeps it until a robot says otherwise.
    const usedBefore =
      localStorage.getItem('kinetic.page') === 'shooter' ||
      ['camera', 'limelight', 'shotTable', 'flywheel', 'trajectory', 'tunerOpMode'].some((k) => localStorage.getItem(`kinetic.shooter.${k}`) != null);
    return usedBefore ? encode({ vision: true, readout: true, limelight: true, shotTable: true, flywheel: true }) : null;
  } catch {
    return null;
  }
})();
const seenListeners = new Set<() => void>();
function setSeen(bits: string) {
  if (bits === seenBits) return;
  seenBits = bits;
  try {
    localStorage.setItem(SEEN_KEY, bits);
  } catch {
    /* private mode */
  }
  seenListeners.forEach((l) => l());
}
function subscribeSeen(l: () => void) {
  seenListeners.add(l);
  return () => {
    seenListeners.delete(l);
  };
}

/**
 * What this robot has for the page.  While connected (after the topic list arrived) it is what the robot publishes;
 * otherwise what the last robot had.  `known` is false when there is neither.
 */
export function useShooterSources(prefix = LIMELIGHT_DEFAULTS.prefix): ShooterSources & { live: boolean; known: boolean } {
  const live = useRobot((s) => s.status === 'connected' && s.source === 'live' && s.topicsListed);
  const bits = useRobot((s) => (s.status === 'connected' && s.topicsListed ? encode(computeSources(s, prefix)) : ''));
  const seen = useSyncExternalStore(subscribeSeen, () => seenBits);
  useEffect(() => {
    if (live && bits) setSeen(bits);
  }, [live, bits]);
  const use = bits || seen;
  return useMemo(() => ({ ...(use ? decode(use) : NONE), live: !!bits, known: !!use }), [use, bits]);
}

/** Whether the navigation should list this page: the robot (or the last one) has a camera, vision, a shot table, or a flywheel. */
export function useShooterPageRelevant(): boolean {
  return anySource(useShooterSources());
}

// ------------------------------------------------------------------------------------------------ panel

/** A page panel (purple header, padded body) with an optional settings dialog behind a header button. */
function Panel<C>({
  icon,
  title,
  sub,
  children,
  settings: Settings,
  settingsTitle,
  config,
  setConfig,
  actions,
  className,
  bodyStyle,
  open: openProp,
  setOpen: setOpenProp,
}: {
  icon?: SharedIconName;
  title: string;
  sub?: ReactNode;
  children: ReactNode;
  settings?: ComponentType<WidgetSettingsProps<C>>;
  settingsTitle?: string;
  config?: C;
  setConfig?(p: Partial<C>): void;
  actions?: ReactNode;
  className?: string;
  bodyStyle?: CSSProperties;
  /** Controlled settings dialog (so the panel's content can open it too). */
  open?: boolean;
  setOpen?(v: boolean): void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const setOpen = setOpenProp ?? setOwnOpen;
  const st = settingsTitle ?? `${title} settings`;
  return (
    <PanelCard
      icon={icon}
      title={title}
      sub={sub}
      className={className}
      bodyStyle={bodyStyle}
      actions={
        actions || Settings ? (
          <>
            {actions}
            {Settings && <HeadButton icon="sliders" label={st} onClick={() => setOpen(true)} />}
          </>
        ) : undefined
      }
    >
      {children}
      {open && Settings && config && setConfig && (
        <Modal title={st} onClose={() => setOpen(false)} width={680}>
          <Settings config={config} setConfig={setConfig} />
        </Modal>
      )}
    </PanelCard>
  );
}

function FlywheelSettings(p: WidgetSettingsProps<TunerConfig>) {
  return <TunerSettings mode="flywheel" {...p} />;
}

/** Opens one of the guides shipped with the app on the Help page. */
async function openGuide(file: string) {
  if (isElectron) {
    try {
      const info = await native.app.info();
      const sep = info.docsDir.includes('\\') ? '\\' : '/';
      navigate('docs', { path: `${info.docsDir}${sep}${file}` });
      return;
    } catch {
      /* fall through to the Help page */
    }
  }
  navigate('docs');
}

// ------------------------------------------------------------------------------------------------ quick-run OpModes

const TUNER_TEST = (n: string) => /tun(er|ing)/i.test(n) && /(shoot|flywheel|launch)/i.test(n);
const DIAG_TEST = (n: string) => /(diagnos|check|test)/i.test(n) && /(vision|limelight|camera|apriltag)/i.test(n);

/** The stored name when the robot has that OpMode, otherwise the first of the robot's OpModes that fits. */
function useOpModeChoice(stored: string, fits: (n: string) => boolean): string {
  return useRobot((s) => {
    if (!s.opModes.length || s.opModes.some((o) => o.name === stored)) return stored;
    return s.opModes.find((o) => fits(o.name))?.name ?? stored;
  });
}

function QuickRunSettings({
  tuner,
  setTuner,
  diag,
  setDiag,
  onClose,
}: {
  tuner: string;
  setTuner(v: string): void;
  diag: string;
  setDiag(v: string): void;
  onClose(): void;
}) {
  const opModes = useRobot((s) => s.opModes);
  const listId = useId();
  const field = (label: string, value: string, set: (v: string) => void, hint: string) => (
    <label className="col" style={{ gap: 4 }}>
      <span className="label">{label}</span>
      <input className="input" list={listId} value={value} onChange={(e) => set(e.target.value)} spellCheck={false} aria-label={label} />
      <span className="hint">{hint}</span>
    </label>
  );
  return (
    <Modal title="Quick-run OpModes" onClose={onClose} width={520}>
      <div className="col" style={{ gap: 14 }}>
        <p className="hint" style={{ margin: 0 }}>
          The page header gets INIT, START, and STOP buttons for these two OpModes when the robot has them. When it has no OpMode with the name, the page
          picks the first one whose name fits.
        </p>
        {field('Shooter tuner OpMode', tuner, setTuner, 'Used when it exists; otherwise the first OpMode with "tuner" and "shooter" or "flywheel" in its name.')}
        {field('Vision check OpMode', diag, setDiag, 'Used when it exists; otherwise the first OpMode with "diagnostic", "check", or "test" and "vision", "Limelight", or "camera" in its name.')}
        <datalist id={listId}>
          {opModes.map((o) => (
            <option key={o.name} value={o.name} />
          ))}
        </datalist>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ page

const SHOW_ALL_KEY = 'kinetic.shooter.showAll';

export default function ShooterPage() {
  const [camera, setCamera] = usePersistentConfig<CameraConfig>('kinetic.shooter.camera', CAMERA_DEFAULTS);
  const [ll, setLl] = usePersistentConfig<LimelightConfig>('kinetic.shooter.limelight', LIMELIGHT_DEFAULTS);
  const [table, setTable] = usePersistentConfig<ShotTableConfig>('kinetic.shooter.shotTable', SHOT_TABLE_DEFAULTS);
  const [tuner, setTuner] = usePersistentConfig<TunerConfig>('kinetic.shooter.flywheel', FLYWHEEL_DEFAULTS);
  const [traj, setTraj] = usePersistentConfig<TrajectoryConfig>('kinetic.shooter.trajectory', TRAJECTORY_DEFAULTS);
  const [tunerOpMode, setTunerOpMode] = usePersistentState<string>('kinetic.shooter.tunerOpMode', 'Shooter Tuner');
  const [diagOpMode, setDiagOpMode] = usePersistentState<string>('kinetic.shooter.diagOpMode', 'Limelight Diagnostic');
  const [showAll, setShowAll] = usePersistentState<boolean>(SHOW_ALL_KEY, false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [readoutOpen, setReadoutOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);

  const src = useShooterSources(ll.prefix);
  const connected = useRobot((s) => s.status === 'connected');
  const hasCamera = useRobot((s) => (s.hello?.cameras?.length ?? 0) > 0) || camera.source !== 'robot';
  const tunerName = useOpModeChoice(tunerOpMode, TUNER_TEST);
  const diagName = useOpModeChoice(diagOpMode, DIAG_TEST);

  const all = showAll;
  const showVision = all || src.vision;
  const showTable = all || src.shotTable;
  const showFlywheel = all || src.flywheel;
  const showTrajectory = all || src.shotTable || src.flywheel;
  const nothing = !showVision && !showTable && !showFlywheel;
  // While connected, the camera shows only when the robot has one (or a custom source is set); offline it keeps its
  // place, so the page does not jump at connect.
  const showCamera = hasCamera || !connected || all;
  // A robot with a Limelight keeps the readout: many publish Limelight/tx and the rest only once an OpMode runs, and
  // the readout then says so itself ("No vision topics yet").
  const showReadout = src.readout || src.limelight || all || !src.live;
  const visionTitle = src.limelight ? 'Limelight' : 'Vision';

  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Shooter &amp; Vision</h1>
        <span className="page-sub">Camera and aim readout, shot table, and flywheel tuning, for robots that have them. Changes go live without redeploying.</span>
        <div className="toolbar">
          <OpModeQuick name={tunerName} />
          {diagName !== tunerName && <OpModeQuick name={diagName} />}
          <button type="button" className="btn ghost small" onClick={() => setQuickOpen(true)} title="Choose the OpModes the quick buttons run">
            <Icon name="sliders" size={15} /> Quick-run OpModes
          </button>
        </div>
      </div>

      {nothing ? (
        <section className="panel sp-panel slide-up" aria-label="Shooter and vision setup">
          <div style={{ height: 220 }}>
            {!src.known ? (
              <WidgetState
                kind="offline"
                action={null}
                hint="The camera, aim readout, shot table, and flywheel tuner show here once the app finds them on the robot."
              />
            ) : (
              <WidgetState
                kind="empty"
                icon="target"
                action={null}
                title="No camera, shot table, or flywheel on this robot"
                hint="It fills in when the robot has a camera, vision topics (such as Limelight/tx), a SHOT_TABLE tunable, or flywheel gains."
              />
            )}
          </div>
          <div className="row" style={{ justifyContent: 'center', gap: 8, paddingBottom: 6 }}>
            <button type="button" className="btn" onClick={() => setShowAll(true)}>
              Show the panels anyway
            </button>
            <button type="button" className="btn ghost" onClick={() => void openGuide('shooter-vision.md')}>
              Open the shooter and vision guide
            </button>
          </div>
        </section>
      ) : (
        <>
          {all && !(src.vision && src.shotTable && src.flywheel) && src.known && (
            <div className="sp-banner info slim" role="note">
              <span>Showing every panel, including the ones this robot has nothing for yet.</span>
              <button type="button" className="btn small ghost" style={{ marginLeft: 'auto' }} onClick={() => setShowAll(false)}>
                Show only what this robot has
              </button>
            </div>
          )}
          <div className="sp-shooter-grid">
            {showVision && (
              <Panel
                icon="eye"
                title={visionTitle}
                settings={LimelightSettings}
                settingsTitle="Aim readout settings"
                config={ll}
                setConfig={setLl}
                open={readoutOpen}
                setOpen={setReadoutOpen}
                actions={<HeadButton icon="camera" label="Camera settings" onClick={() => setCameraOpen(true)} />}
              >
                <div className="sp-ll-grid">
                  {showCamera && (
                    <div className="sp-ll-cam">
                      <CameraView config={camera} onSettings={() => setCameraOpen(true)} />
                    </div>
                  )}
                  {showReadout ? (
                    <div>
                      <LimelightReadout config={{ ...ll, showCamera: false }} onSettings={() => setReadoutOpen(true)} />
                    </div>
                  ) : (
                    <div style={{ alignSelf: 'center' }}>
                      <WidgetState kind="empty" compact icon="target" title="No aim readout" />
                      <p className="hint" style={{ margin: '6px 0 0', textAlign: 'center' }}>
                        Publish {ll.prefix}valid, tx, and ty from your vision code to see the target, or change the prefix in the readout settings.
                      </p>
                    </div>
                  )}
                </div>
                {cameraOpen && (
                  <Modal title="Camera settings" onClose={() => setCameraOpen(false)} width={640}>
                    <CameraSettings config={camera} setConfig={setCamera} />
                  </Modal>
                )}
              </Panel>
            )}

            {showTable && (
              <Panel
                icon="list"
                title="Shot table"
                settings={ShotTableSettings}
                config={table}
                setConfig={setTable}
                open={tableOpen}
                setOpen={setTableOpen}
                bodyStyle={{ height: 500 }}
              >
                <ShotTableEditor config={table} setConfig={setTable} onSettings={() => setTableOpen(true)} />
              </Panel>
            )}

            {showTable && (
              <Panel icon="clipboard" title="Shot session" sub="Record, tape, and export the shots of the day" className="sp-span-all">
                <ShotSession tableConfig={table} />
              </Panel>
            )}

            {showFlywheel && (
              <Panel icon="chart" title="Flywheel tuner" settings={FlywheelSettings} config={tuner} setConfig={setTuner}>
                <ControlTuner mode="flywheel" config={tuner} setConfig={setTuner} />
              </Panel>
            )}

            {showTrajectory && (
              <Panel icon="route" title="Trajectory" sub="An estimate" settings={TrajectorySettings} config={traj} setConfig={setTraj}>
                <TrajectoryView config={traj} />
              </Panel>
            )}
          </div>
        </>
      )}
      {quickOpen && <QuickRunSettings tuner={tunerOpMode} setTuner={setTunerOpMode} diag={diagOpMode} setDiag={setDiagOpMode} onClose={() => setQuickOpen(false)} />}
    </div>
  );
}
