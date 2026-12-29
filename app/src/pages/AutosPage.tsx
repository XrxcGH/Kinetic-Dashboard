// Autos & Field: big field view, the robot's choosers (route, alliance), Autonomous OpModes with INIT -> START and a
// countdown of the season's AUTO period (lib/season.ts), the live pose and its distance from the start pose ("ends
// within 1-2 in of its start"), and the telemetry lines with READY / REFUSED / PROBLEM highlighted, and the planned
// route (topic kind 'route') step by step.
// The Field card's Export PNG button saves a route sheet: the main part and "Save PNG…" export
// the route chosen in its options (the first route by default, as in the Planned route card), and "All routes…" saves
// every live route and every auto of the project folder at once.
// The Field card's Shot map button draws the shot session's shots where the robot stood: a filled circle
// for makes, a cross for misses, and "made/shots" per square (pages/shooter/ShotAnalytics.tsx), with a key under the field.
import { useCallback, useMemo, useState } from 'react';
import { useRobot } from '../robot/store';
import { ANY_VALUES, TELEMETRY } from '../robot/contact';
import { useOldSince, useRobotLive } from '../robot/selectors';
import { FieldView } from '../widgets/special/FieldWidget';
import { displayFrameOf, FIELD_DEFAULTS, fieldSizeOf, fieldViewMode, resolveFieldConfig, topicFrameOf, type FieldConfig } from '../widgets/special/fieldConfig';
import { useFieldSheetExport } from '../widgets/special/fieldExport';
import { FieldSettings } from '../widgets/special/FieldSettings';
import { POSE_HINT } from '../widgets/special/fieldTopics';
import { convertPose, frameLabel } from '../widgets/special/limelightPose';
import { useAllianceView } from '../widgets/special/useAllianceView';
import { ExportPngButton } from '../components/export/ExportPngButton';
import { ExportAllDialog } from '../components/export/ExportAllDialog';
import { loadProjectRouteSources } from '../autobuilder/exportRoutes';
import { ChooserGroup } from '../widgets/special/ChooserWidgets';
import { OdometryView, ODOMETRY_DEFAULTS, type OdometryConfig } from '../widgets/special/DriveWidgets';
import { useOpModeSeen } from '../widgets/basic/common';
import { Modal } from '../components/Modal';
import { AutoNoticeBadge } from '../components/AutoNoticeCallout';
import { OpModeRunner } from '../components/OpModeRunner';
import { RouteSteps } from './autos/RouteSteps';
import { useTopicNamesOfKind } from '../robot/discover';
import { mainPoseTopic } from '../robot/poseRank';
import { clearStartPoses, clearTrails, getStartPose, markStartPose } from '../robot/poseTrail';
import { LastValues } from '../components/LastValues';
import { HeadButton, Icon, InlineState, PanelCard, Stat } from '../components/panelKit';
import { useInterval } from '../lib/hooks';
import { navigate, openDoc } from '../lib/nav';
import { deg, fixed, fx, numArray, shownDeg } from '../lib/num';
import { readJSON, usePersistentConfig, usePersistentState, writeJSON } from '../lib/storage';
import { useActiveSeason, useFieldDefaults, useSeasonTiming } from '../lib/season';
import { plural } from '../lib/text';
import { shotMapLayer, shotMapSummary, useSessionShots } from './shooter/ShotAnalytics';
import type { SeasonPack } from '@shared/season';
import '../components/panelKit.css';
import './autos/autos.css';

const FIELD_KEY = 'kinetic.autos.field';
const SHOT_MAP_KEY = 'kinetic.autos.shotMap';

/**
 * The page's field settings, saved in this browser.  Only what the user changed here is stored, so the preset, frame,
 * and robot size follow the app defaults (Settings > Project > Field and robot) until overridden in Field settings.
 * (Values saved by older versions are kept as they are: a turn saved before the field followed the alliance stays fixed,
 * also Top, whose rotation is the default.)
 */
function useFieldOverrides(): [FieldConfig, (patch: Partial<FieldConfig>) => void] {
  const [stored, setStored] = useState<Partial<FieldConfig>>(() => {
    const v = readJSON<unknown>(FIELD_KEY, {});
    const saved = v && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<FieldConfig>) : {};
    return !saved.view && (saved.rotation !== undefined || saved.mirror !== undefined) ? { ...saved, view: 'fixed' } : saved;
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

/** The key under the field while the shot map is on: the two shapes, what the numbers mean, and what was left out. */
function ShotMapKey({ placed, noPose, offField }: { placed: number; noPose: number; offField: number }) {
  const left = noPose + offField;
  return (
    <p className="hint sp-shotmap-key" aria-live="polite">
      {placed ? (
        <>
          <span>
            <span className="text-go" aria-hidden>
              ●
            </span>{' '}
            Made
          </span>
          <span>
            <span className="text-stop" aria-hidden>
              ✕
            </span>{' '}
            Missed
          </span>
          <span>3/5 means 3 made of 5 shots in that square</span>
        </>
      ) : (
        <span>No rated shot with a robot pose yet. Shots recorded on the Shooter &amp; Vision page show here.</span>
      )}
      {left > 0 && <span>{`${plural(left, 'shot')} left out (no pose, or off the field)`}</span>}
    </p>
  );
}

/** The robot's main pose (the one the field draws as the robot), in the frame of the page's field. */
function PoseCheck({ field }: { field: FieldConfig }) {
  const topics = useRobot((s) => s.topics);
  const main = mainPoseTopic(topics);
  const app = useFieldDefaults();
  const live = useRobotLive();
  const opModeSeen = useOpModeSeen();
  const pose = numArray(useRobot((s) => (main ? s.values[main] : undefined)));
  const [, tick] = useState(0);
  useInterval(() => tick((n) => n + 1), 250);
  const start = main ? getStartPose(main) : undefined;
  const d = pose && start ? Math.hypot(pose[0] - start.x, pose[1] - start.y) : undefined;
  const dh = pose && start ? shownDeg(deg((pose[2] ?? 0) - start.h)) : undefined;
  const old = useOldSince(main ? [main] : []) != null;
  const verdict = d == null || old ? null : d <= 2 ? 'ok' : d <= 4 ? 'warn' : 'err';
  if (!main && !live) return <InlineState kind="offline" what="its pose" title="Waiting for the robot" hint="Connect to the robot, or replay a recording, to see its pose." />;
  if (!main)
    return opModeSeen ? (
      <InlineState kind="empty" icon="field" title="This robot publishes no pose" hint={POSE_HINT} />
    ) : (
      <InlineState kind="waiting" icon="field" title="No robot pose yet" hint={`Poses usually appear once an OpMode runs. ${POSE_HINT}`} />
    );
  const shown = resolveFieldConfig(field, app);
  const frame = displayFrameOf(shown.frame, topics[main]);
  const at = pose && pose.length >= 2 ? convertPose(pose.slice(0, 3), topicFrameOf(topics[main], shown.frame), frame, fieldSizeOf(shown)) : undefined;
  return (
    <div className="sp-col sp-cq" style={{ gap: 12 }}>
      <span className="mono muted sp-ellipsis" style={{ fontSize: 12 }} title={`${main}, shown in the ${frameLabel(frame)} frame`}>
        {main}
      </span>
      <div className={`sp-stats sp-pose ${old ? 'is-old' : ''}`}>
        <Stat label="X (in)" big>
          {fx(at?.[0])}
        </Stat>
        <Stat label="Y (in)" big>
          {fx(at?.[1])}
        </Stat>
        <Stat label="Heading" big>
          {at ? `${fixed(shownDeg(deg(at[2] ?? 0)), 1)}°` : '—'}
        </Stat>
      </div>
      <div className={`sp-strip ${old ? 'is-old' : ''}`} style={{ gap: '6px 12px' }} aria-live="polite">
        <span className="label">From start</span>
        {d != null ? (
          <>
            <span className={`num-big ${verdict === 'ok' ? 'text-go' : verdict === 'warn' ? 'text-warn' : verdict === 'err' ? 'text-stop' : ''}`} style={{ fontSize: 22, lineHeight: 1.2 }}>
              {fixed(d, 1)} in
            </span>
            <span className="mono">{fixed(dh!, 1)}°</span>
            {verdict && (
              <span className={`badge ${verdict}`}>
                {verdict === 'ok' ? '✓ Within 2 in' : verdict === 'warn' ? '▲ 2 to 4 in off' : '✕ More than 4 in'}
              </span>
            )}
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
  const old = useOldSince([TELEMETRY]) != null;
  if (!items || items.length === 0)
    return live ? (
      <InlineState kind="empty" icon="telemetry" title="No telemetry yet" hint="Lines from the running OpMode show up here." />
    ) : (
      <InlineState kind="offline" what="its telemetry" title="Waiting for the robot" hint="Connect to the robot, or replay a recording, to see its telemetry." />
    );
  return (
    <div className={`sp-tele ${old ? 'is-old' : ''}`} role="log" aria-label="Telemetry lines">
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

/**
 * The field, with the shot map layer and its key under it while `on` (the session is read only then).  The field keeps
 * its place in the tree either way, so turning the map on or off never resets the field's tools.
 */
function ShotMapField({ on, field, setField, pack }: { on: boolean; field: FieldConfig; setField(p: Partial<FieldConfig>): void; pack: SeasonPack | null }) {
  const shots = useSessionShots(on);
  const layers = useMemo(() => (on ? [shotMapLayer(shots, pack)] : undefined), [on, shots, pack]);
  const summary = useMemo(() => (on ? shotMapSummary(shots, pack) : null), [on, shots, pack]);
  return (
    <div className="sp-shotmap">
      <div className="sp-shotmap-field">
        <FieldView config={field} setConfig={setField} briefState omitTools={OMIT_FIELD_TOOLS} layers={layers} />
      </div>
      {summary && <ShotMapKey {...summary} />}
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
  const oldAt = useOldSince([ANY_VALUES]);
  const { autoS } = useSeasonTiming();
  // Like a dashboard Field card: the field turns to the match-wide alliance's side until a view is chosen here.
  const [stored, setStored] = useFieldOverrides();
  const [field, setField] = useAllianceView(stored, setStored);
  const following = fieldViewMode(stored) === 'alliance';
  const [showSettings, setShowSettings] = useState(false);
  const [exportAll, setExportAll] = useState(false);
  const sheet = useFieldSheetExport(field);
  const [odo, setOdo] = usePersistentConfig<OdometryConfig>('kinetic.autos.odometry', ODOMETRY_DEFAULTS);
  const telemetryOpMode = useRobot((s) => s.telemetry?.opMode);
  // Very wide windows give the Planned route a column of its own only when there is a route to show (routeSteps.css).
  const hasRoute = useTopicNamesOfKind('route').length > 0;
  // The shot map layer: the shot session's rated shots where the robot stood (read only while the map is on).
  const [shotMap, setShotMap] = usePersistentState<boolean>(SHOT_MAP_KEY, false);
  const pack = useActiveSeason().pack;
  return (
    <div className="sp-page" style={{ height: '100%' }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Autos &amp; Field</h1>
        <LastValues since={oldAt} className="sp-note lv-gap" />
        <span className="page-sub">Pick a route, run the auto, and watch the robot on the field.</span>
        <div className="toolbar">
          <button type="button" className="btn small ghost" onClick={() => void openDoc('autos-field.md', 'how-autos-fit-together')}>
            How autos fit together
          </button>
        </div>
      </div>
      <div className={`sp-autos rs-autos ${hasRoute ? 'has-route' : ''}`}>
        <PanelCard
          icon="grid"
          title="Field"
          className="sp-autos-field"
          pad={12}
          actions={
            <>
              <HeadButton label="Alliance side" title="Follow the alliance chosen in the connection bar" showLabel on={following} aria-pressed={following} onClick={() => setField({ view: 'alliance' })} />
              {VIEWS.map((v) => {
                const on = !following && !field.mirror && field.rotation === v.rotation;
                return <HeadButton key={v.id} label={v.label} title={v.title} showLabel on={on} aria-pressed={on} onClick={() => setField({ view: 'fixed', rotation: v.rotation, mirror: false })} />;
              })}
              <HeadButton
                icon="target"
                label="Shot map"
                title={shotMap ? 'Hide the shot map' : 'Show the shot session on the field: where each shot was taken, made or missed'}
                on={shotMap}
                aria-pressed={shotMap}
                onClick={() => setShotMap(!shotMap)}
              />
              <HeadButton icon="sliders" label="Field settings" onClick={() => setShowSettings(true)} />
              <ExportPngButton adapter={sheet.adapter} extraItems={[{ label: 'All routes…', onSelect: () => setExportAll(true) }]} />
            </>
          }
        >
          <ShotMapField on={shotMap} field={field} setField={setField} pack={pack} />
        </PanelCard>
        {/* Beside the field on wide windows, under it on narrow ones (grid: .sp-autos in components/styles/pages.css).
            INIT, START, and STOP come first: the cards after them grow and shrink while an OpMode runs. */}
        <div className="sp-autos-side">
          <PanelCard icon="play" title="Autonomous">
            <OpModeRunner flavor="AUTONOMOUS" countdownSec={autoS > 0 ? autoS : undefined} storageKey="kinetic.autos.opmode" />
          </PanelCard>
          <PanelCard icon="filter" title="Auto choices" actions={<AutoNoticeBadge />}>
            <ChooserGroup topics={null} compact />
          </PanelCard>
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
          <PanelCard icon="robot" title="Robot pose">
            <PoseCheck field={field} />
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
