// Shooter & Vision: a ready-made layout for the shop.  Camera + Limelight readout, shot table editor, shot session
// (TEST_DAY 2.6), flywheel tuner, and the trajectory estimate.  Each panel's settings are saved on this laptop.
import { useState, type ComponentType, type ReactNode } from 'react';
import { Modal } from '../components/Modal';
import type { WidgetSettingsProps } from '../dashboard/types';
import { CameraView, CameraSettings, CAMERA_DEFAULTS, type CameraConfig } from '../widgets/special/CameraWidget';
import { LimelightReadout, LimelightSettings, LIMELIGHT_DEFAULTS, type LimelightConfig } from '../widgets/special/LimelightWidget';
import { ShotTableEditor, ShotTableSettings, SHOT_TABLE_DEFAULTS, type ShotTableConfig } from '../widgets/special/ShotTableWidget';
import { ControlTuner, FLYWHEEL_DEFAULTS, TunerSettings, type TunerConfig } from '../widgets/special/TunerWidgets';
import { TrajectorySettings, TrajectoryView, TRAJECTORY_DEFAULTS, type TrajectoryConfig } from '../widgets/special/TrajectoryWidget';
import { ShotSession } from '../special/ShotSession';
import { OpModeQuick } from '../special/OpModeRunner';
import { usePersistentConfig, usePersistentState } from '../special/util';
import '../special/special.css';

function Panel<C>({
  title,
  children,
  settings: Settings,
  config,
  setConfig,
  height,
  extra,
  style,
}: {
  title: string;
  children: ReactNode;
  settings?: ComponentType<WidgetSettingsProps<C>>;
  config?: C;
  setConfig?(p: Partial<C>): void;
  height?: number | string;
  extra?: ReactNode;
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className="panel slide-up" style={style} aria-label={title}>
      <div className="panel-title">
        <span className="sp-ellipsis">{title}</span>
        <span className="spacer" />
        {extra}
        {Settings && (
          <button className="btn small ghost icon" onClick={() => setOpen(true)} aria-label={`${title} settings`} title="Settings">
            ⚙
          </button>
        )}
      </div>
      <div className="sp-panel-body" style={{ height }}>
        {children}
      </div>
      {open && Settings && config && setConfig && (
        <Modal title={`${title} settings`} onClose={() => setOpen(false)} width={680}>
          <Settings config={config} setConfig={setConfig} />
        </Modal>
      )}
    </section>
  );
}

export default function ShooterPage() {
  const [camera, setCamera] = usePersistentConfig<CameraConfig>('kinetic.shooter.camera', CAMERA_DEFAULTS);
  const [ll, setLl] = usePersistentConfig<LimelightConfig>('kinetic.shooter.limelight', LIMELIGHT_DEFAULTS);
  const [table, setTable] = usePersistentConfig<ShotTableConfig>('kinetic.shooter.shotTable', SHOT_TABLE_DEFAULTS);
  const [tuner, setTuner] = usePersistentConfig<TunerConfig>('kinetic.shooter.flywheel', FLYWHEEL_DEFAULTS);
  const [traj, setTraj] = usePersistentConfig<TrajectoryConfig>('kinetic.shooter.trajectory', TRAJECTORY_DEFAULTS);
  const [tunerOpMode, setTunerOpMode] = usePersistentState<string>('kinetic.shooter.tunerOpMode', 'Shooter Tuner');
  const [diagOpMode] = usePersistentState<string>('kinetic.shooter.diagOpMode', 'Limelight Diagnostic');

  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Shooter &amp; Vision</h1>
        <span className="page-sub">Aim with the Limelight, build the shot table, and tune the flywheel without redeploying.</span>
        <div className="toolbar">
          <OpModeQuick name={tunerOpMode} />
          <OpModeQuick name={diagOpMode} />
        </div>
      </div>

      <div className="sp-shooter-grid">
        <Panel title="Limelight" settings={LimelightSettings} config={ll} setConfig={setLl}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <div style={{ aspectRatio: '4 / 3', minHeight: 180 }}>
              <CameraView config={camera} />
            </div>
            <div style={{ minHeight: 240 }}>
              <LimelightReadout config={{ ...ll, showCamera: false }} />
            </div>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <CameraSettingsButton config={camera} setConfig={setCamera} />
          </div>
        </Panel>

        <Panel title="Shot table" settings={ShotTableSettings} config={table} setConfig={setTable} height={460}>
          <ShotTableEditor config={table} setConfig={setTable} />
        </Panel>

        <Panel title="Shot session" style={{ gridColumn: '1 / -1' }}>
          <ShotSession tableConfig={table} />
        </Panel>

        <Panel
          title="Flywheel tuner"
          settings={(p: WidgetSettingsProps<TunerConfig>) => <TunerSettings mode="flywheel" {...p} />}
          config={tuner}
          setConfig={setTuner}
          extra={
            <label className="row hint" style={{ gap: 4 }} title="Name of the OpMode the quick buttons at the top run">
              Tuner OpMode
              <input className="input" style={{ width: 140, padding: '2px 6px' }} value={tunerOpMode} onChange={(e) => setTunerOpMode(e.target.value)} aria-label="Shooter tuner OpMode name" />
            </label>
          }
        >
          <ControlTuner mode="flywheel" config={tuner} setConfig={setTuner} />
        </Panel>

        <Panel title="Trajectory (estimate)" settings={TrajectorySettings} config={traj} setConfig={setTraj}>
          <TrajectoryView config={traj} />
        </Panel>
      </div>
    </div>
  );
}

function CameraSettingsButton({ config, setConfig }: { config: CameraConfig; setConfig(p: Partial<CameraConfig>): void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn small ghost" onClick={() => setOpen(true)}>
        Camera settings…
      </button>
      {open && (
        <Modal title="Camera settings" onClose={() => setOpen(false)} width={640}>
          <CameraSettings config={config} setConfig={setConfig} />
        </Modal>
      )}
    </>
  );
}
