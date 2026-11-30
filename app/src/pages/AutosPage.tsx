// Autos & Field: big field view, the robot's choosers (route, alliance), Autonomous OpModes with INIT -> START and a
// 30 s countdown, the live pose and its distance from the start pose ("ends within 1-2 in of its start"), and the
// telemetry lines with READY / REFUSED / PROBLEM highlighted.
import { useState } from 'react';
import { useRobot } from '../robot/store';
import { FieldView, FIELD_DEFAULTS, FieldSettings, type FieldConfig } from '../widgets/special/FieldWidget';
import { ChooserGroup } from '../widgets/special/ChooserWidgets';
import { OdometryView, ODOMETRY_DEFAULTS, type OdometryConfig } from '../widgets/special/DriveWidgets';
import { Modal } from '../components/Modal';
import { OpModeRunner } from '../special/OpModeRunner';
import { useTopicNamesOfKind } from '../special/discover';
import { clearStartPoses, clearTrails, getStartPose, markStartPose } from '../special/poseTrail';
import { deg, fx, numArray, useInterval, usePersistentConfig, wrapDeg } from '../special/util';
import '../special/special.css';

function PoseCheck() {
  const poses = useTopicNamesOfKind('pose');
  const main = poses[0];
  const pose = numArray(useRobot((s) => (main ? s.values[main] : undefined)));
  const [, tick] = useState(0);
  useInterval(() => tick((n) => n + 1), 250);
  const start = main ? getStartPose(main) : undefined;
  const d = pose && start ? Math.hypot(pose[0] - start.x, pose[1] - start.y) : undefined;
  const dh = pose && start ? wrapDeg(deg((pose[2] ?? 0) - start.h)) : undefined;
  const verdict = d == null ? null : d <= 1 ? 'ok' : d <= 2 ? 'ok' : d <= 4 ? 'warn' : 'err';
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="panel-title">
        Robot pose{' '}
        <span className="mono muted sp-ellipsis" style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }} title={main}>
          {main ?? ''}
        </span>
      </div>
      {!main ? (
        <div className="hint">No pose topic yet. The robot code publishes [x, y, heading] as a pose topic (e.g. Field/Robot).</div>
      ) : (
        <>
          <div className="sp-stats" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            <div className="sp-stat">
              <span className="label">x (in)</span>
              <span className="sp-big-num">{fx(pose?.[0])}</span>
            </div>
            <div className="sp-stat">
              <span className="label">y (in)</span>
              <span className="sp-big-num">{fx(pose?.[1])}</span>
            </div>
            <div className="sp-stat">
              <span className="label">heading</span>
              <span className="sp-big-num">{pose ? `${wrapDeg(deg(pose[2] ?? 0)).toFixed(1)}°` : '—'}</span>
            </div>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <span className="label">From start</span>
            {d != null ? (
              <>
                <span className={`num-big ${verdict === 'ok' ? 'text-go' : verdict === 'warn' ? 'text-warn' : 'text-stop'}`} style={{ fontSize: 22 }}>
                  {d.toFixed(1)} in
                </span>
                <span className="mono">{dh!.toFixed(1)}°</span>
                <span className={`badge ${verdict === 'ok' ? 'ok' : verdict === 'warn' ? 'warn' : 'err'}`}>
                  {verdict === 'ok' ? '✓ within 2 in' : verdict === 'warn' ? '! 2 to 4 in off' : '✕ more than 4 in'}
                </span>
              </>
            ) : (
              <span className="hint">The start pose is taken when an OpMode starts, or press Mark start.</span>
            )}
          </div>
          <div className="row">
            <button className="btn small" onClick={() => markStartPose()} title="Use the robot's pose now as the start pose">
              ⌖ Mark start
            </button>
            <button className="btn small ghost" onClick={() => clearStartPoses()}>
              Forget start
            </button>
            <button className="btn small ghost" onClick={() => clearTrails()}>
              Clear trail
            </button>
          </div>
        </>
      )}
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
  const tel = useRobot((s) => s.telemetry);
  const items = tel?.items ?? [];
  return (
    <div className="col" style={{ gap: 6, minHeight: 0 }}>
      <div className="panel-title">
        Telemetry <span className="hint">{tel?.opMode ?? ''}</span>
      </div>
      {items.length === 0 ? (
        <div className="hint">No telemetry yet.</div>
      ) : (
        <div className="sp-tele" role="log" aria-label="Telemetry lines">
          {items.map((it, i) => {
            const text = it.k ? `${it.k}: ${it.v}` : it.v;
            const c = classify(text);
            return (
              <div key={i} className={c}>
                {c === 'ok' ? '✓ ' : c === 'err' ? '✕ ' : c === 'warn' ? '! ' : ''}
                {text}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function AutosPage() {
  const [field, setField] = usePersistentConfig<FieldConfig>('kinetic.autos.field', FIELD_DEFAULTS);
  const [showSettings, setShowSettings] = useState(false);
  const [odo, setOdo] = usePersistentConfig<OdometryConfig>('kinetic.autos.odometry', ODOMETRY_DEFAULTS);
  return (
    <div className="sp-page" style={{ height: '100%' }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Autos &amp; Field</h1>
        <span className="page-sub">Pick a route, run the auto, and watch the robot on the field.</span>
      </div>
      <div className="sp-autos" style={{ flex: 1, minHeight: 0 }}>
        <div className="panel sp-autos-field slide-up" style={{ display: 'flex', flexDirection: 'column', padding: 10 }}>
          <div className="row" style={{ marginBottom: 6 }}>
            <span className="panel-title" style={{ margin: 0 }}>
              Field
            </span>
            <span className="spacer" />
            <button className="btn small ghost" onClick={() => setField({ rotation: 90, mirror: false })} title="Look from the red wall (x = 0)">
              Red side
            </button>
            <button className="btn small ghost" onClick={() => setField({ rotation: 270, mirror: false })} title="Look from the blue wall (x = 144)">
              Blue side
            </button>
            <button className="btn small ghost" onClick={() => setField({ rotation: 0, mirror: false })} title="Default view (x right, y up)">
              Top
            </button>
            <button className="btn small icon" onClick={() => setShowSettings(true)} aria-label="Field settings" title="Field settings">
              ⚙
            </button>
          </div>
          <div style={{ flex: 1, minHeight: 0 }}>
            <FieldView config={field} setConfig={setField} />
          </div>
        </div>
        <div className="col scroll" style={{ gap: 14 }}>
          <div className="panel slide-up">
            <div className="panel-title">Choosers</div>
            <ChooserGroup topics={null} />
          </div>
          <div className="panel slide-up">
            <OpModeRunner flavor="AUTONOMOUS" countdownSec={30} storageKey="kinetic.autos.opmode" title="Autonomous" />
          </div>
          <div className="panel slide-up">
            <PoseCheck />
          </div>
          <div className="panel slide-up">
            <div className="panel-title">Odometry distance check</div>
            <div className="hint" style={{ marginBottom: 6 }}>
              Reset here, push the robot along the tape (for example 48 in forward, then 48 in left), and read Moved.
            </div>
            <OdometryView config={odo} setConfig={setOdo} />
          </div>
          <div className="panel slide-up">
            <TelemetryLines />
          </div>
        </div>
      </div>
      {showSettings && (
        <Modal title="Field settings" onClose={() => setShowSettings(false)} width={720}>
          <FieldSettings config={field} setConfig={setField} />
        </Modal>
      )}
    </div>
  );
}
