// Autos & Field: big field view, the robot's choosers (route, alliance), Autonomous OpModes with INIT -> START and a
// countdown of the season's AUTO period (lib/season.ts), the live pose and its distance from the start pose ("ends
// within 1-2 in of its start"), and the telemetry lines with READY / REFUSED / PROBLEM highlighted, and the planned
// route (topic kind 'route') step by step.
// The Field card's Export PNG button saves a route sheet (CONTROLLERS-SPEC 8.1): the main part and "Save PNG…" export
// the route chosen in its options (the first route by default, as in the Planned route card), and "All routes…" saves
// every live route and every auto of the project folder at once.
import { useCallback, useState } from 'react';
import { useRobot } from '../robot/store';
import { useRobotLive } from '../robot/selectors';
import { FieldView, FIELD_DEFAULTS, FieldSettings, POSE_HINT, useFieldSheetExport, type FieldConfig } from '../widgets/special/FieldWidget';
import { ExportPngButton } from '../components/export/ExportPngButton';
import { ExportAllDialog } from '../components/export/ExportAllDialog';
import { loadProjectRouteSources } from '../autobuilder/exportRoutes';
import { ChooserGroup } from '../widgets/special/ChooserWidgets';
import { OdometryView, ODOMETRY_DEFAULTS, type OdometryConfig } from '../widgets/special/DriveWidgets';
import { useOpModeSeen } from '../widgets/basic/common';
import { Modal } from '../components/Modal';
import { OpModeRunner } from '../components/OpModeRunner';
import { RouteSteps } from './autos/RouteSteps';
import { useTopicNamesOfKind } from '../robot/discover';
import { clearStartPoses, clearTrails, getStartPose, markStartPose } from '../robot/poseTrail';
import { HeadButton, Icon, InlineState, PanelCard, Stat } from '../components/panelKit';
import { useInterval } from '../lib/hooks';
import { navigate } from '../lib/nav';
import { deg, fx, numArray, wrapDeg } from '../lib/num';
import { readJSON, usePersistentConfig, writeJSON } from '../lib/storage';
import { useSeasonTiming } from '../lib/season';
import '../components/panelKit.css';
import './autos/autos.css';

const FIELD_KEY = 'kinetic.autos.field';

/**
 * The page's field settings, saved in this browser.  Only what the user changed here is stored, so the preset, frame,
 * and robot size follow the app defaults (Settings > Project > Field and robot) until overridden in Field settings.
 * (Values saved by older versions are kept as they are.)
 */
function useFieldOverrides(): [FieldConfig, (patch: Partial<FieldConfig>) => void] {
  const [stored, setStored] = useState<Partial<FieldConfig>>(() => {
    const v = readJSON<unknown>(FIELD_KEY, {});
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<FieldConfig>) : {};
  });
  const set = useCallback((patch: Partial<FieldConfig>) => {
    setStored((prev) => {
      const next: Record<string, unknown> = { ...prev, ...patch };
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
      writeJSON(FIELD_KEY, next);
      return next as Partial<FieldConfig>;
    });
  }, []);
  return [{ ...FIELD_DEFAULTS, ...stored }, set];
}

/** The page header has Export PNG, so the field's own tool column leaves it out (a stable array: no re-render). */
const OMIT_FIELD_TOOLS = ['export'] as const;

function PoseCheck() {
  const poses = useTopicNamesOfKind('pose');
  const main = poses[0];
  const live = useRobotLive();
  const opModeSeen = useOpModeSeen();
  const pose = numArray(useRobot((s) => (main ? s.values[main] : undefined)));
  const [, tick] = useState(0);
  useInterval(() => tick((n) => n + 1), 250);
  const start = main ? getStartPose(main) : undefined;
  const d = pose && start ? Math.hypot(pose[0] - start.x, pose[1] - start.y) : undefined;
  const dh = pose && start ? wrapDeg(deg((pose[2] ?? 0) - start.h)) : undefined;
  const verdict = d == null ? null : d <= 2 ? 'ok' : d <= 4 ? 'warn' : 'err';
  if (!main && !live) return <InlineState kind="offline" what="its pose" title="Waiting for the robot" hint="Connect to the robot, or replay a recording, to see its pose." />;
  if (!main)
    return opModeSeen ? (
      <InlineState kind="empty" icon="field" title="This robot publishes no pose" hint={POSE_HINT} />
    ) : (
      <InlineState kind="waiting" icon="field" title="No robot pose yet" hint={`Poses usually appear once an OpMode runs. ${POSE_HINT}`} />
    );
  return (
    <div className="sp-col sp-cq" style={{ gap: 12 }}>
      <span className="mono muted sp-ellipsis" style={{ fontSize: 12 }} title={main}>
        {main}
      </span>
      <div className="sp-stats sp-pose">
        <Stat label="X (in)" big>
          {fx(pose?.[0])}
        </Stat>
        <Stat label="Y (in)" big>
          {fx(pose?.[1])}
        </Stat>
        <Stat label="Heading" big>
          {pose ? `${wrapDeg(deg(pose[2] ?? 0)).toFixed(1)}°` : '—'}
        </Stat>
      </div>
      <div className="sp-strip" style={{ gap: '6px 12px' }} aria-live="polite">
        <span className="label">From start</span>
        {d != null ? (
          <>
            <span className={`num-big ${verdict === 'ok' ? 'text-go' : verdict === 'warn' ? 'text-warn' : 'text-stop'}`} style={{ fontSize: 22, lineHeight: 1.2 }}>
              {d.toFixed(1)} in
            </span>
            <span className="mono">{dh!.toFixed(1)}°</span>
            <span className={`badge ${verdict === 'ok' ? 'ok' : verdict === 'warn' ? 'warn' : 'err'}`}>
              {verdict === 'ok' ? '✓ Within 2 in' : verdict === 'warn' ? '▲ 2 to 4 in off' : '✕ More than 4 in'}
            </span>
          </>
        ) : (
          <span className="hint">The start pose is taken when an OpMode starts, or when you press Mark start.</span>
        )}
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn small" onClick={() => markStartPose()} title="Use the robot's pose now as the start pose">
          <Icon name="crosshair" size={14} /> Mark start
        </button>
        <button className="btn small ghost" onClick={() => clearStartPoses()}>
          Forget start
        </button>
        <button className="btn small ghost" onClick={() => clearTrails()}>
          <Icon name="eraser" size={14} /> Clear trail
        </button>
      </div>
    </div>
  );
}

function classify(text: string): '' | 'ok' | 'err' | 'warn' {
  if (/REFUSED|PROBLEM|STOPPED|ERROR|FAULT|FAIL/i.test(text)) return 'err';
  if (/READY|\bDONE\b/i.test(text)) return 'ok';
  if (/WARN|WAITING/i.test(text)) return 'warn';
  return '';
}

function TelemetryLines() {
  const items = useRobot((s) => s.telemetry?.items);
  const live = useRobotLive();
  if (!items || items.length === 0)
    return live ? (
      <InlineState kind="empty" icon="telemetry" title="No telemetry yet" hint="Lines from the running OpMode show up here." />
    ) : (
      <InlineState kind="offline" what="its telemetry" title="Waiting for the robot" hint="Connect to the robot, or replay a recording, to see its telemetry." />
    );
  return (
    <div className="sp-tele" role="log" aria-label="Telemetry lines">
      {items.map((it, i) => {
        const text = it.k ? `${it.k}: ${it.v}` : it.v;
        const c = classify(text);
        return (
          <div key={i} className={c}>
            {c === 'ok' ? '✓ ' : c === 'err' ? '✕ ' : c === 'warn' ? '▲ ' : ''}
            {text}
          </div>
        );
      })}
    </div>
  );
}

type ViewSide = 'red' | 'blue' | 'top';
const VIEWS: { id: ViewSide; label: string; title: string; rotation: FieldConfig['rotation'] }[] = [
  { id: 'red', label: 'Red side', title: 'Look from the red alliance wall', rotation: 90 },
  { id: 'blue', label: 'Blue side', title: 'Look from the blue alliance wall', rotation: 270 },
  { id: 'top', label: 'Top', title: 'Top view: the red alliance wall on the left', rotation: 0 },
];

export default function AutosPage() {
  const { autoS } = useSeasonTiming();
  const [field, setField] = useFieldOverrides();
  const [showSettings, setShowSettings] = useState(false);
  const [exportAll, setExportAll] = useState(false);
  const sheet = useFieldSheetExport(field);
  const [odo, setOdo] = usePersistentConfig<OdometryConfig>('kinetic.autos.odometry', ODOMETRY_DEFAULTS);
  const telemetryOpMode = useRobot((s) => s.telemetry?.opMode);
  // Wide windows give the Planned route a column of its own only when there is a route to show (autos.css).
  const hasRoute = useTopicNamesOfKind('route').length > 0;
  return (
    <div className="sp-page" style={{ height: '100%' }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Autos &amp; Field</h1>
        <span className="page-sub">Pick a route, run the auto, and watch the robot on the field.</span>
      </div>
      <div className={`sp-autos rs-autos ${hasRoute ? 'has-route' : ''}`}>
        <PanelCard
          icon="grid"
          title="Field"
          className="sp-autos-field"
          pad={12}
          actions={
            <>
              {VIEWS.map((v) => (
                <HeadButton key={v.id} label={v.label} title={v.title} showLabel on={!field.mirror && field.rotation === v.rotation} aria-pressed={!field.mirror && field.rotation === v.rotation} onClick={() => setField({ rotation: v.rotation, mirror: false })} />
              ))}
              <HeadButton icon="sliders" label="Field settings" onClick={() => setShowSettings(true)} />
              <ExportPngButton adapter={sheet.adapter} extraItems={[{ label: 'All routes…', onSelect: () => setExportAll(true) }]} />
            </>
          }
        >
          <FieldView config={field} setConfig={setField} briefState omitTools={OMIT_FIELD_TOOLS} />
        </PanelCard>
        {/* Beside the field on wide windows, under it on narrow ones (grid: .sp-autos in components/panelKit.css). */}
        <PanelCard
          icon="list"
          title="Planned route"
          className="rs-autos-route"
          actions={
            <HeadButton
              icon="pencil"
              label="Auto Builder"
              showLabel
              title="Open the Auto Builder to draw and change autos, then send them to the robot with no redeploy"
              onClick={() => navigate('autobuilder')}
            />
          }
        >
          <RouteSteps />
        </PanelCard>
        <div className="sp-autos-side">
          <PanelCard icon="filter" title="Choosers">
            <ChooserGroup topics={null} compact />
          </PanelCard>
          <PanelCard icon="play" title="Autonomous">
            <OpModeRunner flavor="AUTONOMOUS" countdownSec={autoS > 0 ? autoS : undefined} storageKey="kinetic.autos.opmode" />
          </PanelCard>
          <PanelCard icon="robot" title="Robot pose">
            <PoseCheck />
          </PanelCard>
          <PanelCard icon="route" title="Odometry distance check">
            <div className="sp-col" style={{ gap: 12 }}>
              <div className="hint">Zero here, push the robot along the tape (for example 48 in forward, then 48 in left), and read Moved.</div>
              <OdometryView config={odo} setConfig={setOdo} inline />
            </div>
          </PanelCard>
          <PanelCard icon="terminal" title="Telemetry" sub={telemetryOpMode || undefined}>
            <TelemetryLines />
          </PanelCard>
        </div>
      </div>
      {exportAll && (
        <ExportAllDialog
          onClose={() => setExportAll(false)}
          defaultAlliance={sheet.alliance()}
          load={async () => {
            const files = await loadProjectRouteSources(sheet.view());
            return { live: sheet.sources(), autos: files.autos, paths: files.paths, note: files.note };
          }}
        />
      )}
      {showSettings && (
        <Modal title="Field settings" onClose={() => setShowSettings(false)} width={720}>
          <FieldSettings config={field} setConfig={setField} />
        </Modal>
      )}
    </div>
  );
}
