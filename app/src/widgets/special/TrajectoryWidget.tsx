// Trajectory widget: side view of the ball's flight from a flywheel shooter (fixed launch angle), the speed needed for a
// distance, and the predicted arcs of the shot table rows.  An estimate to pick starting speeds; the table is the truth.
import { useEffect, useMemo, useRef } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useOldSince } from '../../robot/selectors';
import { useRobot } from '../../robot/store';
import { notify } from '../../components/toast';
import { findShotTable } from '../../robot/discover';
import { distanceTargetTopic, goalDistance, parseRows, sortRows, velocityAt } from '../../tuning/shotTable';
import { exitSpeed, hits, impliedEfficiency, MODEL_DEFAULTS, simulate, solveSpeed, tpsFor, type ShooterModel } from '../../tuning/trajectory';
import { NumberInput, Row, Seg, TopicInput, TunablePicker } from '../../components/pickers';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { AXIS_TITLE_MIN_H, AXIS_TITLE_ROOM, monoFont, palette, prepCanvas, uiFont, useCanvasLoop, useElementSize, useFitScale, useStyleVersion, withAlpha } from '../../lib/canvas';
import { fixed, fx, num, ticksFrom } from '../../lib/num';
import { usePersistentConfig } from '../../lib/storage';
import { plural } from '../../lib/text';
import { Icon, Stat } from '../../components/panelKit';
import { missingTitle, useOpModeSeen, WidgetState } from '../basic/common';
import { useShooterTopic } from '../../tuning/shooterTopics';
import { speedScale, unitsSent } from '../../tuning/speedUnits';
import { MechanismRow } from './TunerWidgets';
import '../../components/panelKit.css';

export interface TrajectoryConfig {
  /** The mechanism group whose range and target topics are found by role ('' or absent = automatic: the shooter's). */
  group?: string;
  useLiveDistance: boolean;
  distanceTopic: string;
  distanceIn: number;
  /** Speed to try: 'table' = the shot table at this distance, 'manual' = speedTps, 'target' = the live target topic. */
  speedSource: 'table' | 'manual' | 'target';
  speedTps: number;
  targetTopic: string;
  showRows: boolean;
  tableId: string | null;
}

export const TRAJECTORY_DEFAULTS: TrajectoryConfig = {
  group: '',
  useLiveDistance: true,
  distanceTopic: 'Shooter/RangeIn',
  distanceIn: 36,
  speedSource: 'table',
  speedTps: 1150,
  targetTopic: 'Shooter/TargetTps',
  showRows: true,
  tableId: null,
};

const MODEL_KEY = 'kinetic.trajectory.model';

function ModelForm({ model, ticks, set }: { model: ShooterModel; ticks: boolean; set(p: Partial<ShooterModel>): void }) {
  const n = (k: keyof ShooterModel, label: string, unit: string, step = 0.1, hint?: string) => (
    <>
      <label className="label" title={hint}>
        {label}
      </label>
      <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
        <NumberInput value={model[k] as number} onChange={(v) => set({ [k]: v } as Partial<ShooterModel>)} step={step} width={88} title={hint} ariaLabel={`${label} (${unit})`} />
        <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
          {unit}
        </span>
      </div>
    </>
  );
  return (
    <div className="form-grid" style={{ gap: '8px 12px' }}>
      {n('wheelDiameterIn', 'Wheel diameter', 'in')}
      {ticks && n('ticksPerRev', 'Ticks per rev', 'ticks', 1, 'Encoder ticks per motor revolution (goBILDA 6000 rpm: 28)')}
      {n('gearRatio', 'Gear ratio', 'wheel turns per motor turn', 0.1, 'Wheel turns per motor turn (1 = direct drive)')}
      {n('efficiency', 'Efficiency', '0 to 1', 0.01, 'Ball exit speed divided by the wheel surface speed (slip). Calibrate from the table.')}
      {n('launchAngleDeg', 'Launch angle', '°', 0.5)}
      {n('exitHeightIn', 'Exit height', 'in')}
      {n('targetHeightIn', 'Target height', 'in', 0.5, 'Height of the middle of the opening')}
      {n('openingIn', 'Opening size', 'in', 0.5)}
      <label className="label">Opening</label>
      {/* a row, so the control keeps its own width instead of stretching its track across the grid column */}
      <div className="row" style={{ minWidth: 0 }}>
        <Seg
          ariaLabel="Opening"
          value={model.opening}
          onChange={(v) => set({ opening: v })}
          options={[
            { value: 'vertical', label: 'Window', title: 'An opening facing the robot: its height matters' },
            { value: 'horizontal', label: 'Basket', title: 'A horizontal opening the ball drops into: its width matters' },
          ]}
        />
      </div>
      <label className="label">Air drag</label>
      <div className="row" style={{ flexWrap: 'nowrap', gap: 8, minHeight: 36 }}>
        <input type="checkbox" checked={model.drag} onChange={(e) => set({ drag: e.target.checked })} aria-label="Include air drag" />
        {model.drag && <NumberInput value={model.dragK} onChange={(v) => set({ dragK: v })} step={0.0001} width={96} title="Quadratic drag constant (1/in)" />}
      </div>
    </div>
  );
}

export function TrajectoryView({ config: raw }: { config: TrajectoryConfig }) {
  const merged = { ...TRAJECTORY_DEFAULTS, ...raw };
  // Still on the built-in Shooter/ names (or empty): read the range and target by role in the mechanism group, then the
  // built-in names, then this robot's own names (shooterTopics.ts).
  const distance = useShooterTopic(merged.distanceTopic, TRAJECTORY_DEFAULTS.distanceTopic, 'range', merged.group ?? '');
  const target = useShooterTopic(merged.targetTopic, TRAJECTORY_DEFAULTS.targetTopic, 'target', merged.group ?? '');
  const config = { ...merged, distanceTopic: distance.name, targetTopic: target.name };
  const distanceMissing = useRobot(
    (s) => config.useLiveDistance && !!config.distanceTopic && s.topicsListed && s.source === 'live' && !(config.distanceTopic in s.topics) && s.values[config.distanceTopic] === undefined,
  );
  const opModeSeen = useOpModeSeen();
  const units = useRobot((s) => unitsSent(s.topics, [config.targetTopic]));
  const scale = speedScale(units);
  const [typedModel, setModel] = usePersistentConfig<ShooterModel>(MODEL_KEY, MODEL_DEFAULTS);
  // Speeds in turns, radians, or degrees need no encoder ticks per turn.
  const model = scale.perRev == null ? typedModel : { ...typedModel, ticksPerRev: scale.perRev };
  const validTopic = useRobot((s) => distanceTargetTopic(s.topics, config.distanceTopic));
  const [liveDRaw, liveTargetRaw, validRaw] = useTopicValues([
    config.useLiveDistance ? config.distanceTopic : undefined,
    config.speedSource === 'target' ? config.targetTopic : undefined,
    validTopic,
  ]);
  // Without a target the topic keeps the last distance: the typed one is used, as when there is no topic.
  const liveD = validRaw === false || validRaw === 0 ? undefined : goalDistance(liveDRaw);
  const liveTarget = num(liveTargetRaw);
  const old = useOldSince([...(liveD != null ? [config.distanceTopic] : []), ...(liveTarget != null ? [config.targetTopic] : [])]) != null;
  const byId = useRobot((s) => s.tunableById);
  const table = config.tableId ? byId[config.tableId] : findShotTable(byId);
  const rows = useMemo(() => sortRows(parseRows(table?.value).filter((r) => goalDistance(r.d) != null && r.v > 0)), [table?.value]);
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const d = liveD ?? config.distanceIn;
  const tryTps = config.speedSource === 'table' ? (rows.length ? velocityAt(rows, d) : NaN) : config.speedSource === 'target' ? (liveTarget ?? NaN) : config.speedTps;
  const v = exitSpeed(model, tryTps);
  const arc = Number.isFinite(v) && v > 0 ? simulate(model, v, d, d * 1.6 + 30) : null;
  const ok = arc ? hits(model, arc, d, v) : false;
  const vNeed = solveSpeed(model, d);
  const tpsNeed = Number.isFinite(vNeed) ? tpsFor(model, vNeed) : NaN;
  const effs = rows.map((r) => impliedEfficiency(model, r.d, r.v)).filter((x) => Number.isFinite(x) && x > 0);
  const meanEff = effs.length ? effs.reduce((a, b) => a + b, 0) / effs.length : NaN;
  const wide = box.width > 640;

  const stateRef = useRef({ model, d, v, vNeed, rows, showRows: config.showRows });
  stateRef.current = { model, d, v, vNeed, rows, showRows: config.showRows };
  const [plotRef, plotSize] = useElementSize<HTMLDivElement>();
  const plotSizeRef = useRef(plotSize);
  plotSizeRef.current = plotSize;
  // A new Fit to window scale redraws the plot at it (prepCanvas), so it stays sharp at every scale.
  const plotFit = useFitScale(plotRef);

  const markDirty = useCanvasLoop(() => {
    const c = canvasRef.current;
    const { width: sw, height: sh } = plotSizeRef.current;
    if (!c || sw < 20 || sh < 20) return;
    // Lay out in the canvas's own CSS px; the backing store follows its size on screen (larger under a browser's CSS
    // zoom from the UI scale), so the labels grow with the UI scale like the rest of the page.
    const w = c.clientWidth || sw;
    const h = c.clientHeight || sh;
    const ctx = prepCanvas(c, sw, sh);
    if (!ctx) return;
    if (Math.abs(sw - w) > 0.5 || Math.abs(sh - h) > 0.5) ctx.scale(sw / w, sh / h);
    const s = stateRef.current;
    const m = s.model;
    const P = palette();
    ctx.clearRect(0, 0, w, h);
    const maxRowD = s.rows.length ? s.rows[s.rows.length - 1].d : 0;
    const xMax = Math.max(s.d, maxRowD, 24) * 1.35 + 6;
    const arcs: { pts: number[]; color: string; width: number; dash?: number[] }[] = [];
    let yMax = Math.max(m.targetHeightIn + m.openingIn, m.exitHeightIn) + 8;
    if (s.showRows) {
      for (const r of s.rows) {
        const vv = exitSpeed(m, r.v);
        const a = simulate(m, vv, r.d, xMax);
        arcs.push({ pts: a.pts, color: P.muted, width: 1.25 });
        yMax = Math.max(yMax, a.apex + 6);
      }
    }
    if (Number.isFinite(s.vNeed)) {
      const a = simulate(m, s.vNeed, s.d, xMax);
      arcs.push({ pts: a.pts, color: P.go, width: 2.5, dash: [7, 6] });
      yMax = Math.max(yMax, a.apex + 6);
    }
    if (Number.isFinite(s.v) && s.v > 0) {
      const a = simulate(m, s.v, s.d, xMax);
      arcs.push({ pts: a.pts, color: P.accent, width: 3.5 });
      yMax = Math.max(yMax, a.apex + 6);
    }
    // Margins: the height labels at the left, and under the plot a row of distance labels, then the axis title on its
    // own line (inside the plot the grid lines and the arcs would cross it).
    const L = 42;
    const B = 43;
    const titled = h >= AXIS_TITLE_MIN_H; // the height axis's title gets a line over the plot when there is room
    const T = titled ? AXIS_TITLE_ROOM : 12;
    const R = 12;
    // independent scales (fills the plot); the arc is stretched when the plot is not square
    const sx = (w - L - R) / xMax;
    const sy = (h - T - B) / yMax;
    const X = (x: number) => L + x * sx;
    const Y = (y: number) => h - B - y * sy;
    // rounded plot area, then floor + grid
    ctx.fillStyle = withAlpha(P.panel, 0.7);
    ctx.strokeStyle = P.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(L, T, w - L - R, h - T - B, P.radius);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = P.muted;
    ctx.font = monoFont(11);
    const stepFor = (range: number, px: number, per = 60) => {
      const n = Math.max(2, Math.floor(px / per));
      return [6, 12, 24, 48, 96].find((s) => range / s <= n) ?? 96 * Math.ceil(range / 96 / n);
    };
    const step = stepFor(xMax, w - L - R);
    const ystep = stepFor(yMax, h - T - B, 34);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const x of ticksFrom(0, xMax, step)) {
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(X(x), Y(0));
      ctx.lineTo(X(x), Y(yMax));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(x), X(x), Y(0) + 8);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const y of ticksFrom(0, yMax, ystep)) {
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(X(0), Y(y));
      ctx.lineTo(X(xMax), Y(y));
      ctx.stroke();
      ctx.globalAlpha = 1;
      // 8 px off the plot edge: the lowest one ("0") keeps clear of the "0" under the plot's corner
      ctx.fillText(String(y), L - 8, Y(y));
    }
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(L, T, w - L - R, h - T - B, P.radius);
    ctx.clip();
    ctx.lineJoin = 'round';
    // targets of the table rows (small ticks)
    if (s.showRows) {
      ctx.fillStyle = P.muted;
      for (const r of s.rows) {
        ctx.fillRect(X(r.d) - 1, Y(m.targetHeightIn) - 3, 2, 6);
      }
    }
    // target opening
    ctx.strokeStyle = P.warn;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (m.opening === 'vertical') {
      ctx.moveTo(X(s.d), Y(m.targetHeightIn - m.openingIn / 2));
      ctx.lineTo(X(s.d), Y(m.targetHeightIn + m.openingIn / 2));
    } else {
      ctx.moveTo(X(s.d - m.openingIn / 2), Y(m.targetHeightIn));
      ctx.lineTo(X(s.d + m.openingIn / 2), Y(m.targetHeightIn));
    }
    ctx.stroke();
    // arcs
    for (const a of arcs) {
      ctx.strokeStyle = a.color;
      ctx.lineWidth = a.width;
      ctx.setLineDash(a.dash ?? []);
      ctx.beginPath();
      for (let i = 0; i + 1 < a.pts.length; i += 2) {
        const px = X(a.pts[i]);
        const py = Y(Math.max(0, a.pts[i + 1]));
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
    // shooter (the ball exit)
    ctx.fillStyle = P.accent;
    ctx.strokeStyle = P.bg2;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(X(0), Y(m.exitHeightIn), 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // axis title, centered under the distance labels (the short form when the plot is narrow)
    ctx.font = uiFont(11, 500);
    ctx.fillStyle = P.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const plotW = w - L - R;
    const title = ctx.measureText('Distance from the ball exit (in)').width <= plotW ? 'Distance from the ball exit (in)' : 'Distance (in)';
    ctx.fillText(title, L + plotW / 2, h - 5);
    if (titled) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Height (in)', 4, 4);
    }
  });
  useEffect(markDirty, [model, d, v, vNeed, rows, config.showRows, plotSize.width, plotSize.height, plotFit, markDirty]);

  function calibrate() {
    if (!Number.isFinite(meanEff)) {
      notify('Calibration needs shot table rows that the model can reach.', 'warn');
      return;
    }
    setModel({ efficiency: Math.round(meanEff * 1000) / 1000 });
    notify(`Efficiency set to ${fixed(meanEff, 3)} (average of ${plural(effs.length, 'table row')}).`, 'ok');
  }

  useStyleVersion(); // re-render the legend after a theme or team-color change
  const P = palette();
  return (
    <div ref={boxRef} className="sp-bleed">
      <div className="sp-col" style={{ gap: 10, minHeight: '100%' }}>
        <div className="sp-banner info slim" role="note">
          <span>
            <b>Estimate only.</b> Use it to pick starting speeds. The shot table measured on the field is the truth.
          </span>
        </div>
        {distanceMissing && (
          <WidgetState
            kind={opModeSeen ? 'missing' : 'waiting'}
            className="ws-absent"
            compact
            title={opModeSeen ? `${missingTitle(config.distanceTopic, true, 'goal distance')}: using ${config.distanceIn} in` : `Using ${config.distanceIn} in until an OpMode runs`}
            hint={`The robot does not send "${config.distanceTopic}", so the estimate uses the typed distance. Choose your goal distance topic in the settings.`}
          />
        )}
        <div style={{ display: 'flex', flexDirection: wide ? 'row' : 'column', gap: 12, flex: 1, minHeight: 0 }}>
          <div style={{ flex: wide ? '0 0 auto' : 'none', minWidth: 0 }}>
            <details className="sp-details" open={wide}>
              <summary>Shooter model</summary>
              <div className="sp-details-body col" style={{ gap: 10 }}>
                <ModelForm model={model} ticks={scale.perRev == null} set={setModel} />
                <div className="row">
                  <button className="btn small" onClick={calibrate} disabled={!effs.length} title="Set the efficiency so the model matches the shot table rows on average">
                    <Icon name="target" size={14} /> Calibrate from table
                  </button>
                  <button className="btn small ghost" onClick={() => setModel(MODEL_DEFAULTS)}>
                    Defaults
                  </button>
                </div>
              </div>
            </details>
          </div>
          <div className={`sp-col ${old ? 'is-old' : ''}`} style={{ flex: 1, minWidth: 0, minHeight: 0, gap: 10 }}>
            <div className="sp-plot" style={{ flex: '1 1 auto', minHeight: wide ? 220 : 140 }}>
              <div ref={plotRef} className="sp-abs">
                <canvas
                  ref={canvasRef}
                  className="sp-canvas"
                  role="img"
                  aria-label={`Ball flight side view at ${fixed(d, 1)} in: ${ok ? 'predicted to go in' : 'predicted to miss'}.`}
                />
              </div>
            </div>
            <div className="sp-legend" aria-hidden>
              <span className="item">
                <span className="swatch" style={{ color: P.accent }} />
                Trying
              </span>
              <span className="item">
                <span className="swatch dash" style={{ color: P.go }} />
                Needed
              </span>
              <span className="item">
                <span className="swatch thin" style={{ color: P.muted }} />
                Table rows
              </span>
              <span className="item">
                <span className="swatch" style={{ color: P.warn }} />
                Opening
              </span>
            </div>
            <div className="sp-stats dense" style={{ gridTemplateColumns: `repeat(${plotSize.width >= 440 ? 4 : 2}, minmax(0, 1fr))` }} aria-label="Trajectory results">
              <Stat
                label="Distance"
                title={liveD == null && num(liveDRaw) != null ? 'The camera has no target or the distance is 0, so the estimate uses the distance typed in the settings' : undefined}
              >
                <span style={liveD != null ? undefined : { whiteSpace: 'normal' }}>
                  {fx(d)}
                  <span className="u">{liveD != null ? 'in' : 'in, typed'}</span>
                </span>
              </Stat>
              <Stat label="Trying">
                {fx(tryTps, scale.digits)}
                <span className="u">{units}</span>
              </Stat>
              <Stat label="Exit speed">
                {fx(v / 12, 1)}
                <span className="u">ft/s</span>
              </Stat>
              <Stat label="Prediction" tone={arc ? (ok ? 'go' : 'stop') : undefined} valueClass={arc ? (ok ? 'text-go' : 'text-stop') : 'muted'}>
                {arc ? (ok ? '✓ In' : arc.heightAtTarget > model.targetHeightIn ? '✕ High' : '✕ Low') : '—'}
              </Stat>
              <Stat label="Needed" title={Number.isFinite(tpsNeed) ? 'Flywheel speed the model says puts the ball through the middle of the opening' : 'No speed puts the ball in from here at this launch angle'} valueClass={Number.isFinite(tpsNeed) ? 'text-go' : 'muted'}>
                {Number.isFinite(tpsNeed) ? (
                  <>
                    {fixed(tpsNeed, scale.digits)}
                    <span className="u">{units}</span>
                  </>
                ) : (
                  <span style={{ whiteSpace: 'normal' }}>Not reachable</span>
                )}
              </Stat>
              <Stat label="At target" title="Ball height at the target distance">
                {fx(arc?.heightAtTarget)}
                <span className="u">in</span>
              </Stat>
              <Stat label="Apex">
                {fx(arc?.apex)}
                <span className="u">in</span>
              </Stat>
              <Stat label="Table fit" title="Efficiency that would match the table rows (calibration)">
                {fx(meanEff, 3)}
              </Stat>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TrajectoryWidget({ config }: WidgetProps<TrajectoryConfig>) {
  return <TrajectoryView config={config} />;
}

export function TrajectorySettings({ config: raw, setConfig }: WidgetSettingsProps<TrajectoryConfig>) {
  const config = { ...TRAJECTORY_DEFAULTS, ...raw };
  const distance = useShooterTopic(config.distanceTopic, TRAJECTORY_DEFAULTS.distanceTopic, 'range', config.group ?? '').name;
  const target = useShooterTopic(config.targetTopic, TRAJECTORY_DEFAULTS.targetTopic, 'target', config.group ?? '').name;
  const units = useRobot((s) => unitsSent(s.topics, [target]));
  return (
    <div className="form-grid">
      <MechanismRow
        value={config.group}
        onChange={(g) => setConfig({ group: g })}
        hint="The mechanism group whose range and target speed are found by role, when those topics are empty or the built-in names."
      />
      <Row label="Distance">
        <div className="col">
          <label className="checkbox">
            <input type="checkbox" checked={config.useLiveDistance} onChange={(e) => setConfig({ useLiveDistance: e.target.checked })} /> Live from a topic
          </label>
          {config.useLiveDistance ? (
            <TopicInput value={config.distanceTopic} onChange={(v) => setConfig({ distanceTopic: v })} reads={distance} />
          ) : (
            <NumberInput value={config.distanceIn} onChange={(v) => setConfig({ distanceIn: v })} min={1} ariaLabel="Distance (in)" />
          )}
        </div>
      </Row>
      <Row label="Speed to try">
        <div className="col">
          <Seg
            ariaLabel="Speed to try"
            value={config.speedSource}
            onChange={(v) => setConfig({ speedSource: v })}
            options={[
              { value: 'table', label: 'Shot table' },
              { value: 'target', label: 'Live target' },
              { value: 'manual', label: 'Typed' },
            ]}
          />
          {config.speedSource === 'manual' && <NumberInput value={config.speedTps} onChange={(v) => setConfig({ speedTps: v })} min={0} step={speedScale(units).nudge} ariaLabel={`Speed (${units})`} />}
          {config.speedSource === 'target' && <TopicInput value={config.targetTopic} onChange={(v) => setConfig({ targetTopic: v })} reads={target} />}
        </div>
      </Row>
      <Row label="Shot table">
        <TunablePicker value={config.tableId} onChange={(v) => setConfig({ tableId: v })} accept={(f) => f.type === 'double[][]'} autoLabel="(Automatic: SHOT_TABLE)" />
      </Row>
      <Row label="Rows">
        <label className="checkbox">
          <input type="checkbox" checked={config.showRows} onChange={(e) => setConfig({ showRows: e.target.checked })} /> Draw the shot table rows' arcs
        </label>
      </Row>
    </div>
  );
}

export const trajectoryWidget: WidgetDefinition<TrajectoryConfig> = {
  type: 'trajectory',
  name: 'Trajectory',
  category: 'Tuning',
  description: 'Ball flight estimate for a flywheel shooter: speed needed for a distance and the shot table rows. An estimate, not the truth.',
  defaultSize: { w: 8, h: 7 },
  minSize: { w: 4, h: 4 },
  icon: 'arc',
  defaultConfig: () => ({ ...TRAJECTORY_DEFAULTS }),
  component: TrajectoryWidget,
  settings: TrajectorySettings,
};
