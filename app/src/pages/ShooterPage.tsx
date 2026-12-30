// Shooter & Vision: a ready-made page for a robot with a camera or vision code, a shot table, or a flywheel.  Camera
// and aim readout, shot table editor, shot session, flywheel tuner, and the trajectory estimate.  Each
// panel shows when this robot has what it needs (a camera or vision topics, a SHOT_TABLE tunable, flywheel topics or
// gains); a robot with none of them gets one setup card instead of a page of empty panels.  The navigation shows the
// page only for such robots (useShooterPageRelevant in shooter/shooterSources.ts).  Panel settings are saved on this laptop.
// Under the shot table, the shot log by distance: each bin's shots since the setup changed, and
// "promote this bin to a row" once a bin reaches the hit-rate threshold; the table itself shows the stale tags and the
// fit overlay.  Under the shot session, the shot analytics: make rates by distance, battery, piece, and
// result, and the cycle times.
// The header's one "OpModes" menu (shooter/OpModesMenu.tsx) runs the shooter tuner and the
// vision check OpModes; while one is in INIT or running, its name, state, and STOP stay in the header outside the menu.
import { useId, useMemo, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import { Modal } from '../components/Modal';
import type { WidgetSettingsProps } from '../dashboard/types';
import { openDoc } from '../lib/nav';
import { useRobot } from '../robot/store';
import { ANY_VALUES } from '../robot/contact';
import { useOldSince } from '../robot/selectors';
import { CAMERA_DEFAULTS, type CameraConfig } from '../widgets/special/cameraConfig';
import { CameraSettings } from '../widgets/special/CameraSettings';
import { CameraView } from '../widgets/special/CameraView';
import { LimelightReadout, LimelightSettings, LIMELIGHT_DEFAULTS, type LimelightConfig } from '../widgets/special/LimelightWidget';
import { autoVisionPrefix, visionSourceGroups } from '../widgets/special/visionTopics';
import { groupOfPrefix } from '../robot/roles';
import { Seg } from '../components/pickers';
import { ShotBinsTable } from '../widgets/special/ShotBinsTable';
import type { ShotTableWidgetConfig } from '../widgets/special/shotTableConfig';
import { ShotTableSettings } from '../widgets/special/ShotTableSettings';
import { ShotTableEditor } from '../widgets/special/ShotTableWidget';
import { SHOT_TABLE_DEFAULTS } from '../tuning/shotTable';
import { ControlTuner, FLYWHEEL_DEFAULTS, TunerSettings, type TunerConfig } from '../widgets/special/TunerWidgets';
import { TrajectorySettings, TrajectoryView, TRAJECTORY_DEFAULTS, type TrajectoryConfig } from '../widgets/special/TrajectoryWidget';
import { WidgetState } from '../widgets/basic/common';
import { ShotSession } from './shooter/ShotSession';
import type { SessionShot } from './shooter/shotLog';
import { ShotAnalytics } from './shooter/ShotAnalytics';
import { useActiveSeason } from '../lib/season';
import { usePracticeShotLink } from '../practice/clockStore';
import { useMatchAlliance } from '../robot/alliance';
import { OpModesMenu } from './shooter/OpModesMenu';
import { quickRunNames } from './shooter/quickRun';
import { LastValues } from '../components/LastValues';
import { HeadButton, PanelCard } from '../components/panelKit';
import type { IconName as SharedIconName } from '../components/icons';
import { usePersistentConfig, usePersistentState } from '../lib/storage';
import { useShooterSources } from './shooter/shooterSources';
import { connectMatchScorer } from '../practice/matchStore';
import { connectRobotEvents, HeldReadout } from '../practice/RobotEventChips';
import { GameValueCard } from '../practice/GameValueCard';
import '../components/panelKit.css';
import '../practice/practice.css';
import './shooter/shooter.css';

// The shot log's "+1 <achievement>" goes to the practice match's scorer (practice/matchStore.ts), which counts it at the
// shot's match time; attached here too, so it works whichever page loaded first.
connectMatchScorer();
// The robot's game counts: launchCount rises during a practice match feed the Practice page's tip assist, and
// the held count shows in the toolbar ("Held 3 of 4"); started here too, so it works whichever page loaded first.
connectRobotEvents();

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
      <input className="input" list={listId} value={value} placeholder="First match" onChange={(e) => set(e.target.value)} spellCheck={false} aria-label={label} />
      <span className="hint">{hint}</span>
    </label>
  );
  return (
    <Modal title="Choose OpModes" onClose={onClose} width={520}>
      <div className="col" style={{ gap: 14 }}>
        <p className="hint" style={{ margin: 0 }}>
          The OpModes menu in the page header runs these two OpModes when the robot has them. When it has no OpMode with the name, the page picks the first
          one whose name fits.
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

// ------------------------------------------------------------------------------------------------ vision source

/**
 * With more than one camera on the robot (vision roles in more than one group), a switch above the aim readout that
 * sets its prefix to "<camera>/" (saved with the readout settings).  A segmented switch where the names fit the
 * readout's column, else a select.
 */
function VisionSourceSwitch({ prefix, onPick }: { prefix: string; onPick(prefix: string): void }) {
  const topics = useRobot((s) => s.topics);
  const groups = useMemo(() => visionSourceGroups(topics), [topics]);
  const current = groupOfPrefix(autoVisionPrefix(topics, prefix))?.toLowerCase();
  if (groups.length < 2) return null;
  const value = groups.find((g) => g.toLowerCase() === current) ?? '';
  // About 8 px a character at 13 px semibold, plus each button's padding: the readout column is at least 250 px.
  const fitsSeg = groups.length <= 4 && 8 + groups.length * 26 + groups.join('').length * 8 <= 190;
  return (
    <div className="row" style={{ gap: 8, minWidth: 0, marginBottom: 10, flexWrap: 'wrap' }}>
      <span className="label">Source</span>
      {fitsSeg ? (
        <Seg
          ariaLabel="Vision source"
          value={value}
          onChange={(g) => onPick(`${g}/`)}
          options={groups.map((g) => ({ value: g, label: g, title: `Read the ${g} vision topics` }))}
        />
      ) : (
        <select className="select" style={{ minWidth: 0, maxWidth: '100%' }} value={value} onChange={(e) => onPick(`${e.target.value}/`)} aria-label="Vision source">
          {!value && (
            <option value="" disabled>
              Choose a camera
            </option>
          )}
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ page

const SHOW_ALL_KEY = 'kinetic.shooter.showAll';

export default function ShooterPage() {
  const [camera, setCamera] = usePersistentConfig<CameraConfig>('kinetic.shooter.camera', CAMERA_DEFAULTS);
  const [ll, setLl] = usePersistentConfig<LimelightConfig>('kinetic.shooter.limelight', LIMELIGHT_DEFAULTS);
  const [table, setTable] = usePersistentConfig<ShotTableWidgetConfig>('kinetic.shooter.shotTable', SHOT_TABLE_DEFAULTS);
  const [tuner, setTuner] = usePersistentConfig<TunerConfig>('kinetic.shooter.flywheel', FLYWHEEL_DEFAULTS);
  const [traj, setTraj] = usePersistentConfig<TrajectoryConfig>('kinetic.shooter.trajectory', TRAJECTORY_DEFAULTS);
  const [tunerOpMode, setTunerOpMode] = usePersistentState<string>('kinetic.shooter.tunerOpMode', '');
  const [diagOpMode, setDiagOpMode] = usePersistentState<string>('kinetic.shooter.diagOpMode', '');
  const [showAll, setShowAll] = usePersistentState<boolean>(SHOW_ALL_KEY, false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [readoutOpen, setReadoutOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  // The shot log follows the active season pack (its result words and launch rules) and links shots to a running
  // practice match (match time and period; "+1" only once the Practice page's scorer is attached).
  const seasonPack = useActiveSeason().pack;
  const practiceLink = usePracticeShotLink<SessionShot>();
  // The match-wide alliance (the connection bar's chip) for the launch-area check.
  const matchAlliance = useMatchAlliance();

  const oldAt = useOldSince([ANY_VALUES]);
  const src = useShooterSources(ll.prefix);
  // With no camera chosen, the picture is the one from the camera the readout reads.
  const readoutGroup = useRobot((s) => groupOfPrefix(autoVisionPrefix(s.topics, ll.prefix)));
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
      {/* The wrapper is the container the layout queries (shooter.css): the content area's width, not the window's,
          so the 224 px side menu counts. */}
      <div className="sp-shooter-wrap">
        <div className="page-header sp-shooter-head" style={{ marginBottom: 0 }}>
          <h1>Shooter &amp; Vision</h1>
          <span className="sp-lv-room">
            <LastValues since={oldAt} />
          </span>
          <span className="page-sub">Camera and aim readout, shot table, and flywheel tuning, for robots that have them. Changes go live without redeploying.</span>
          <div className="toolbar">
            <HeldReadout pack={seasonPack} />
            <OpModesMenu names={quickRunNames(tunerName, diagName)} onChoose={() => setQuickOpen(true)} />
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
              <button type="button" className="btn ghost" onClick={() => void openDoc('shooter-vision.md')}>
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
                        <CameraView config={camera} cameraHint={readoutGroup} onSettings={() => setCameraOpen(true)} />
                      </div>
                    )}
                    {showReadout ? (
                      <div style={{ minWidth: 0 }}>
                        <VisionSourceSwitch prefix={ll.prefix} onPick={(prefix) => setLl({ prefix })} />
                        <div className={oldAt != null ? 'is-old' : undefined}>
                          <LimelightReadout config={{ ...ll, showCamera: false }} onSettings={() => setReadoutOpen(true)} />
                        </div>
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
                  className="sp-shot-table-panel"
                  bodyStyle={{ minHeight: 500, display: 'flex', flexDirection: 'column' }}
                >
                  <ShotTableEditor config={table} setConfig={setTable} onSettings={() => setTableOpen(true)} />
                </Panel>
              )}

              {showTable && (
                <Panel icon="chart" title="Shot log by distance" sub="Promote a distance that scores to a table row" className="sp-span-all">
                  <ShotBinsTable config={table} />
                </Panel>
              )}

              {showTable && (
                <Panel icon="clipboard" title="Shot session" sub="Record, tape, and export the shots of the day" className="sp-span-all">
                  <ShotSession tableConfig={table} dipBand={{ frac: tuner.bandFrac, floor: tuner.bandFloor, floorTyped: tuner.bandFloorTyped }} pack={seasonPack} match={practiceLink} alliance={matchAlliance} />
                </Panel>
              )}

              {showTable && (
                <Panel icon="chart" title="Shot analytics" sub="Make rates and cycle times from the shot session" className="sp-span-all">
                  <ShotAnalytics pack={seasonPack} />
                </Panel>
              )}

              {showTable && <GameValueCard pack={seasonPack} className="sp-span-all" />}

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
      </div>
      {quickOpen && <QuickRunSettings tuner={tunerOpMode} setTuner={setTunerOpMode} diag={diagOpMode} setDiag={setDiagOpMode} onClose={() => setQuickOpen(false)} />}
    </div>
  );
}
