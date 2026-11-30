// Trajectory widget: side view of the ball's flight from a flywheel shooter (fixed launch angle), the speed needed for a
// distance, and the predicted arcs of the shot table rows.  An estimate to pick starting speeds; the table is the truth.
import { useEffect, useMemo, useRef } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot, useTopicValue } from '../../robot/store';
import { cssVar } from '../../lib/theme';
import { notify } from '../../components/toast';
import { findShotTable } from '../../special/discover';
import { parseRows, sortRows, velocityAt } from '../../special/shotTable';
import { exitSpeed, hits, impliedEfficiency, MODEL_DEFAULTS, simulate, solveSpeed, tpsFor, type ShooterModel } from '../../special/trajectory';
import { NumberInput, Row, Seg, TopicInput, TunablePicker } from '../../special/pickers';
import { fx, monoFont, num, prepCanvas, uiFont, useCanvasLoop, useElementSize, usePersistentConfig } from '../../special/util';
import '../../special/special.css';

export interface TrajectoryConfig {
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
  useLiveDistance: true,
  distanceTopic: 'Shooter/RangeIn',
  distanceIn: 39,
  speedSource: 'table',
  speedTps: 1200,
  targetTopic: 'Shooter/TargetTps',
  showRows: true,
  tableId: null,
};

const MODEL_KEY = 'kinetic.trajectory.model';

function ModelForm({ model, set }: { model: ShooterModel; set(p: Partial<ShooterModel>): void }) {
  const n = (k: keyof ShooterModel, label: string, unit: string, step = 0.1, hint?: string) => (
    <>
      <label className="label" title={hint}>
        {label}
      </label>
      <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
        <NumberInput value={model[k] as number} onChange={(v) => set({ [k]: v } as Partial<ShooterModel>)} step={step} width={78} title={hint} />
        <span className="muted" style={{ fontSize: 12 }}>
          {unit}
        </span>
      </div>
    </>
  );
  return (
    <div className="form-grid" style={{ gap: '6px 10px' }}>
      {n('wheelDiameterIn', 'Wheel diameter', 'in')}
      {n('ticksPerRev', 'Ticks per rev', 'motor', 1, 'Encoder ticks per motor revolution (goBILDA 6000 rpm: 28)')}
      {n('gearRatio', 'Gear ratio', 'wheel/motor', 0.1, 'Wheel turns per motor turn (1 = direct drive)')}
      {n('efficiency', 'Efficiency', '0..1', 0.01, 'Ball exit speed divided by the wheel surface speed (slip). Calibrate from the table.')}
      {n('launchAngleDeg', 'Launch angle', '°', 0.5)}
      {n('exitHeightIn', 'Exit height', 'in')}
      {n('targetHeightIn', 'Target height', 'in', 0.5, 'Height of the middle of the opening')}
      {n('openingIn', 'Opening size', 'in', 0.5)}
      <label className="label">Opening</label>
      <Seg
        value={model.opening}
        onChange={(v) => set({ opening: v })}
        options={[
          { value: 'vertical', label: 'Window', title: 'An opening facing the robot: its height matters' },
          { value: 'horizontal', label: 'Basket', title: 'A horizontal opening the ball drops into: its width matters' },
        ]}
      />
      <label className="label">Air drag</label>
      <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
        <input type="checkbox" checked={model.drag} onChange={(e) => set({ drag: e.target.checked })} aria-label="Include air drag" />
        {model.drag && <NumberInput value={model.dragK} onChange={(v) => set({ dragK: v })} step={0.0001} width={90} title="Quadratic drag constant (1/in)" />}
      </div>
    </div>
  );
}

export function TrajectoryView({ config: raw }: { config: TrajectoryConfig }) {
  const config = { ...TRAJECTORY_DEFAULTS, ...raw };
  const [model, setModel] = usePersistentConfig<ShooterModel>(MODEL_KEY, MODEL_DEFAULTS);
  const liveD = num(useTopicValue(config.useLiveDistance ? config.distanceTopic : undefined));
  const liveTarget = num(useTopicValue(config.speedSource === 'target' ? config.targetTopic : undefined));
  const byId = useRobot((s) => s.tunableById);
  const table = config.tableId ? byId[config.tableId] : findShotTable(byId);
  const rows = useMemo(() => sortRows(parseRows(table?.value).filter((r) => r.d > 0 && r.v > 0)), [table?.value]);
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

  const markDirty = useCanvasLoop(() => {
    const c = canvasRef.current;
    const { width: w, height: h } = plotSizeRef.current;
    if (!c || w < 20 || h < 20) return;
    const ctx = prepCanvas(c, w, h);
    if (!ctx) return;
    const s = stateRef.current;
    const m = s.model;
    ctx.clearRect(0, 0, w, h);
    const maxRowD = s.rows.length ? s.rows[s.rows.length - 1].d : 0;
    const xMax = Math.max(s.d, maxRowD, 24) * 1.35 + 6;
    const arcs: { pts: number[]; color: string; width: number; dash?: number[] }[] = [];
    let yMax = Math.max(m.targetHeightIn + m.openingIn, m.exitHeightIn) + 8;
    if (s.showRows) {
      for (const r of s.rows) {
        const vv = exitSpeed(m, r.v);
        const a = simulate(m, vv, r.d, xMax);
        arcs.push({ pts: a.pts, color: cssVar('--muted'), width: 1 });
        yMax = Math.max(yMax, a.apex + 6);
      }
    }
    if (Number.isFinite(s.vNeed)) {
      const a = simulate(m, s.vNeed, s.d, xMax);
      arcs.push({ pts: a.pts, color: cssVar('--go'), width: 2, dash: [6, 4] });
      yMax = Math.max(yMax, a.apex + 6);
    }
    if (Number.isFinite(s.v) && s.v > 0) {
      const a = simulate(m, s.v, s.d, xMax);
      arcs.push({ pts: a.pts, color: cssVar('--accent'), width: 3 });
      yMax = Math.max(yMax, a.apex + 6);
    }
    const L = 40;
    const B = 26;
    const T = 8;
    const R = 8;
    // independent scales (fills the plot); the arc is stretched when the plot is not square
    const sx = (w - L - R) / xMax;
    const sy = (h - T - B) / yMax;
    const X = (x: number) => L + x * sx;
    const Y = (y: number) => h - B - y * sy;
    // floor + grid
    ctx.strokeStyle = cssVar('--border');
    ctx.fillStyle = cssVar('--muted');
    ctx.font = monoFont(11);
    ctx.lineWidth = 1;
    const stepFor = (range: number, px: number, per = 60) => {
      const n = Math.max(2, Math.floor(px / per));
      return [6, 12, 24, 48, 96].find((s) => range / s <= n) ?? 96;
    };
    const step = stepFor(xMax, w - L - R);
    const ystep = stepFor(yMax, h - T - B, 34);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let x = 0; x <= xMax; x += step) {
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(X(x), Y(0));
      ctx.lineTo(X(x), Y(yMax));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(x), X(x), Y(0) + 4);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = 0; y <= yMax; y += ystep) {
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(X(0), Y(y));
      ctx.lineTo(X(xMax), Y(y));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(y), L - 4, Y(y));
    }
    ctx.strokeStyle = cssVar('--text-2');
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(0));
    ctx.lineTo(X(xMax), Y(0));
    ctx.stroke();
    // targets of the table rows (small ticks)
    if (s.showRows) {
      ctx.fillStyle = cssVar('--muted');
      for (const r of s.rows) {
        ctx.fillRect(X(r.d) - 1, Y(m.targetHeightIn) - 3, 2, 6);
      }
    }
    // target opening
    ctx.strokeStyle = cssVar('--warn');
    ctx.lineWidth = 4;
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
    ctx.lineCap = 'butt';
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
    // shooter
    ctx.fillStyle = cssVar('--accent');
    ctx.beginPath();
    ctx.arc(X(0), Y(m.exitHeightIn), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = uiFont(11);
    ctx.fillStyle = cssVar('--muted');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('distance from the ball exit (in)', L + 4, T);
  });
  useEffect(markDirty, [model, d, v, vNeed, rows, config.showRows, plotSize.width, plotSize.height, markDirty]);

  function calibrate() {
    if (!Number.isFinite(meanEff)) {
      notify('Need shot table rows that the model can reach to calibrate.', 'warn');
      return;
    }
    setModel({ efficiency: Math.round(meanEff * 1000) / 1000 });
    notify(`Efficiency set to ${meanEff.toFixed(3)} (average of ${effs.length} table rows).`, 'ok');
  }

  return (
    <div ref={boxRef} className="sp-col sp-fill" style={{ gap: 8, overflow: 'auto' }}>
      <div className="sp-banner info" style={{ padding: '6px 10px', fontSize: 12 }} role="note">
        <b>Estimate only.</b> Use it to pick starting speeds. The shot table measured on the field is the truth.
      </div>
      <div style={{ display: 'flex', flexDirection: wide ? 'row' : 'column', gap: 10, flex: 1, minHeight: 0 }}>
        <div className="scroll" style={{ flex: wide ? '0 0 auto' : 'none', maxHeight: wide ? undefined : 170 }}>
          <details open={wide}>
            <summary className="label" style={{ cursor: 'pointer', marginBottom: 6 }}>
              Shooter model
            </summary>
            <ModelForm model={model} set={setModel} />
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn small" onClick={calibrate} disabled={!effs.length} title="Set the efficiency so the model matches the shot table rows on average">
                Calibrate from table
              </button>
              <button className="btn small ghost" onClick={() => setModel(MODEL_DEFAULTS)}>
                Defaults
              </button>
            </div>
          </details>
        </div>
        <div className="sp-col" style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          <div ref={plotRef} className="sp-grow" style={wide ? { minHeight: 200 } : { flex: 'none', height: 260 }}>
            <canvas
              ref={canvasRef}
              className="sp-canvas"
              role="img"
              aria-label={`Ball flight side view at ${d.toFixed(1)} in: ${ok ? 'predicted to go in' : 'predicted to miss'}.`}
            />
          </div>
          <div className="sp-stats" aria-label="Trajectory results">
            <div className="sp-stat">
              <span className="label">Distance</span>
              <span className="v">{fx(d)} in</span>
            </div>
            <div className="sp-stat">
              <span className="label">Trying</span>
              <span className="v">{fx(tryTps, 0)} t/s</span>
            </div>
            <div className="sp-stat">
              <span className="label">Exit speed</span>
              <span className="v">{fx(v / 12, 1)} ft/s</span>
            </div>
            <div className="sp-stat">
              <span className="label">Prediction</span>
              <span className={`v ${arc ? (ok ? 'text-go' : 'text-stop') : 'muted'}`}>{arc ? (ok ? '✓ In' : arc.heightAtTarget > model.targetHeightIn ? '✕ High' : '✕ Low') : '—'}</span>
            </div>
            <div className="sp-stat" title="Flywheel speed the model says puts the ball through the middle of the opening">
              <span className="label">Needed</span>
              <span className="v text-go">{Number.isFinite(tpsNeed) ? `${tpsNeed.toFixed(0)} t/s` : 'too far'}</span>
            </div>
            <div className="sp-stat">
              <span className="label">Height there</span>
              <span className="v">{fx(arc?.heightAtTarget)} in</span>
            </div>
            <div className="sp-stat">
              <span className="label">Apex</span>
              <span className="v">{fx(arc?.apex)} in</span>
            </div>
            <div className="sp-stat" title="Efficiency that would match the table rows (calibration)">
              <span className="label">Table fit eff.</span>
              <span className="v">{fx(meanEff, 3)}</span>
            </div>
          </div>
          <div className="row hint" style={{ gap: 12 }}>
            <span>
              <span style={{ color: 'var(--accent)' }}>━</span> trying
            </span>
            <span>
              <span style={{ color: 'var(--go)' }}>╍</span> needed
            </span>
            <span>
              <span style={{ color: 'var(--muted)' }}>─</span> table rows
            </span>
            <span>
              <span style={{ color: 'var(--warn)' }}>┃</span> opening
            </span>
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
  return (
    <div className="form-grid">
      <Row label="Distance">
        <div className="col">
          <label className="checkbox">
            <input type="checkbox" checked={config.useLiveDistance} onChange={(e) => setConfig({ useLiveDistance: e.target.checked })} /> Live from a topic
          </label>
          {config.useLiveDistance ? (
            <TopicInput value={config.distanceTopic} onChange={(v) => setConfig({ distanceTopic: v })} />
          ) : (
            <NumberInput value={config.distanceIn} onChange={(v) => setConfig({ distanceIn: v })} min={1} />
          )}
        </div>
      </Row>
      <Row label="Speed to try">
        <div className="col">
          <Seg
            value={config.speedSource}
            onChange={(v) => setConfig({ speedSource: v })}
            options={[
              { value: 'table', label: 'Shot table' },
              { value: 'target', label: 'Live target' },
              { value: 'manual', label: 'Typed' },
            ]}
          />
          {config.speedSource === 'manual' && <NumberInput value={config.speedTps} onChange={(v) => setConfig({ speedTps: v })} min={0} step={10} />}
          {config.speedSource === 'target' && <TopicInput value={config.targetTopic} onChange={(v) => setConfig({ targetTopic: v })} />}
        </div>
      </Row>
      <Row label="Shot table">
        <TunablePicker value={config.tableId} onChange={(v) => setConfig({ tableId: v })} accept={(f) => f.type === 'double[][]'} autoLabel="(automatic: SHOT_TABLE)" />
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
  defaultSize: { w: 7, h: 6 },
  minSize: { w: 4, h: 4 },
  defaultConfig: () => ({ ...TRAJECTORY_DEFAULTS }),
  component: TrajectoryWidget,
  settings: TrajectorySettings,
};
