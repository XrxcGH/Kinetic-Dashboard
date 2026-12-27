// The shot table's chart: speed against distance on a canvas, with the live values and the fit.
import { useEffect, useRef } from 'react';
import { AXIS_TITLE_MIN_H, AXIS_TITLE_ROOM, monoFont, palette, prepCanvas, uiFont, useCanvasLoop, useElementSize, useFitScale, useStyleVersion, withAlpha } from '../../lib/canvas';
import { num } from '../../lib/num';
import { plural } from '../../lib/text';
import { useRobot } from '../../robot/store';
import { fitAt, liveGoalDistance, velocityAt, type ShotFit, type ShotRow } from '../../tuning/shotTable';
import { DEFAULT_SPEED_UNITS, roundSpeed, speedScale, type SpeedScale } from '../../tuning/speedUnits';

/** Speed vs distance: rows, the robot's interpolation (flat beyond the ends), live range and speeds, and the fit overlay. */
export function ShotChart({
  rows,
  rangeTopic,
  targetTopic,
  actualTopic,
  fit = null,
  scale = speedScale(DEFAULT_SPEED_UNITS),
  units = DEFAULT_SPEED_UNITS,
}: {
  rows: ShotRow[];
  rangeTopic: string;
  targetTopic: string;
  actualTopic: string;
  /** The advisory fit drawn between the first and last rows, with each row's residual as a thin line (null = none). */
  fit?: ShotFit | null;
  /** The sizes that go with the speeds' unit. */
  scale?: SpeedScale;
  /** The speeds' unit, for the axis title. */
  units?: string;
}) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  // A new Fit to window scale redraws the chart at it (prepCanvas), so it stays sharp at every scale.
  const fitK = useFitScale(ref);
  const topicsRef = useRef({ rangeTopic, targetTopic, actualTopic });
  topicsRef.current = { rangeTopic, targetTopic, actualTopic };
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const unitsRef = useRef(units);
  unitsRef.current = units;

  const markDirty = useCanvasLoop(() => {
    const c = canvasRef.current;
    const { width: sw, height: sh } = sizeRef.current;
    if (!c || sw < 20 || sh < 20) return;
    // Lay out in the canvas's own CSS px; the backing store follows its size on screen (larger under a browser's CSS
    // zoom from the UI scale), so the labels grow with the UI scale like the rest of the page.
    const w = c.clientWidth || sw;
    const h = c.clientHeight || sh;
    const ctx = prepCanvas(c, sw, sh);
    if (!ctx) return;
    if (Math.abs(sw - w) > 0.5 || Math.abs(sh - h) > 0.5) ctx.scale(sw / w, sh / h);
    ctx.clearRect(0, 0, w, h);
    const P = palette();
    const rs = rowsRef.current;
    const robot = useRobot.getState();
    const vals = robot.values;
    const t = topicsRef.current;
    const range = liveGoalDistance(robot, t.rangeTopic);
    const target = num(vals[t.targetTopic]);
    const actual = num(vals[t.actualTopic]);
    const ds = rs.map((r) => r.d);
    const vs = rs.map((r) => r.v);
    if (range != null) ds.push(range);
    // live speeds widen the chart only when they are near the table (not while spinning up from 0)
    const minRow = rs.length ? Math.min(...rs.map((r) => r.v)) : 0;
    if (target != null && target > minRow * 0.6) vs.push(target);
    if (actual != null && actual > minRow * 0.6) vs.push(actual);
    if (!ds.length || !vs.length) {
      ctx.fillStyle = P.muted;
      ctx.font = uiFont(13, 500);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No rows yet', w / 2, h / 2);
      return;
    }
    let d0 = Math.min(...ds);
    let d1 = Math.max(...ds);
    let v0 = Math.min(...vs);
    let v1 = Math.max(...vs);
    const dp = Math.max(4, (d1 - d0) * 0.12);
    const vp = Math.max(scaleRef.current.minStep, (v1 - v0) * 0.15);
    d0 -= dp;
    d1 += dp;
    v0 -= vp;
    v1 += vp;
    const L = 54;
    const R = 12;
    // the speed axis's title gets a line over the plot, except on a chart too low to give it one
    const titled = h >= AXIS_TITLE_MIN_H;
    const T = titled ? AXIS_TITLE_ROOM : 12;
    const B = 39;
    const X = (d: number) => L + ((d - d0) / (d1 - d0)) * (w - L - R);
    const Y = (v: number) => T + (1 - (v - v0) / (v1 - v0)) * (h - T - B);
    // rounded plot area, then grid + axes
    ctx.fillStyle = withAlpha(P.panel, 0.7);
    ctx.strokeStyle = P.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(L, T, w - L - R, h - T - B, P.radius);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = P.muted;
    ctx.font = monoFont(11);
    const ticks = (a: number, b: number, n: number) => {
      const step = Math.pow(10, Math.floor(Math.log10((b - a) / n)));
      const m = [1, 2, 5, 10].find((k) => (b - a) / (k * step) <= n) ?? 10;
      const s = m * step;
      const out: number[] = [];
      for (let x = Math.ceil(a / s) * s; x <= b; x += s) out.push(x);
      return out;
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const d of ticks(d0, d1, Math.max(2, Math.floor((w - L) / 70)))) {
      ctx.strokeStyle = P.border;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(X(d), T);
      ctx.lineTo(X(d), h - B);
      ctx.stroke();
      ctx.globalAlpha = 1;
      // A distance label at the plot's left edge would sit on the bottom speed label in the corner: grid line only.
      if (X(d) - L >= 14) ctx.fillText(String(Math.round(d * 10) / 10), X(d), h - B + 5);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of ticks(v0, v1, Math.max(2, Math.floor((h - T - B) / 36)))) {
      ctx.strokeStyle = P.border;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(L, Y(v));
      ctx.lineTo(w - R, Y(v));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(roundSpeed(v, scaleRef.current.digits)), L - 7, Y(v));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.font = uiFont(11, 500);
    ctx.fillText('Distance (in)', L + (w - L - R) / 2, h - 4);
    if (titled) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`Speed (${unitsRef.current})`, 4, 4);
    }
    // interpolation (clipped to the rounded plot area)
    const accent = P.accent;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(L, T, w - L - R, h - T - B, P.radius);
    ctx.clip();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // the fit (a guide only): a dotted curve between the first and last rows, and each row's residual as a thin line
    const f = fitRef.current;
    if (f?.ok && rs.length >= 2) {
      const a = rs[0].d;
      const b = rs[rs.length - 1].d;
      ctx.strokeStyle = P.text2;
      ctx.lineWidth = 1.25;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (const r of rs) {
        ctx.moveTo(X(r.d), Y(r.v));
        ctx.lineTo(X(r.d), Y(fitAt(f, r.d)));
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const d = a + ((b - a) * i) / 48;
        if (i) ctx.lineTo(X(d), Y(fitAt(f, d)));
        else ctx.moveTo(X(d), Y(fitAt(f, d)));
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (rs.length) {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(X(d0), Y(rs[0].v));
      ctx.lineTo(X(rs[0].d), Y(rs[0].v));
      ctx.moveTo(X(rs[rs.length - 1].d), Y(rs[rs.length - 1].v));
      ctx.lineTo(X(d1), Y(rs[rs.length - 1].v));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      rs.forEach((r, i) => (i ? ctx.lineTo(X(r.d), Y(r.v)) : ctx.moveTo(X(r.d), Y(r.v))));
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.strokeStyle = P.bg2;
      ctx.lineWidth = 2;
      for (const r of rs) {
        ctx.beginPath();
        ctx.arc(X(r.d), Y(r.v), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    // live
    if (range != null) {
      const x = X(range);
      ctx.strokeStyle = P.text2;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x, T);
      ctx.lineTo(x, h - B);
      ctx.stroke();
      ctx.setLineDash([]);
      if (rs.length) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, Y(velocityAt(rs, range)), 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = P.bg2;
      ctx.lineWidth = 1.5;
      if (target != null && target > 0) {
        ctx.fillStyle = P.warn;
        const y = Y(target);
        ctx.beginPath();
        ctx.moveTo(x, y - 7);
        ctx.lineTo(x + 7, y);
        ctx.lineTo(x, y + 7);
        ctx.lineTo(x - 7, y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      if (actual != null && actual > 0) {
        ctx.fillStyle = P.alt;
        ctx.beginPath();
        ctx.arc(x, Y(actual), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  });

  useEffect(
    () =>
      useRobot.subscribe((s, p) => {
        const t = topicsRef.current;
        if (liveGoalDistance(s, t.rangeTopic) !== liveGoalDistance(p, t.rangeTopic) || s.values[t.targetTopic] !== p.values[t.targetTopic] || s.values[t.actualTopic] !== p.values[t.actualTopic]) markDirty();
      }),
    [markDirty],
  );
  useEffect(markDirty, [rows, fit, scale, units, size.width, size.height, fitK, markDirty]);

  useStyleVersion(); // re-render the legend after a theme or team-color change
  const P = palette();
  return (
    <div className="sp-col sp-fill" style={{ gap: 6 }}>
      <div className="sp-plot sp-grow">
        <div ref={ref} className="sp-abs">
          <canvas
            ref={canvasRef}
            className="sp-canvas"
            role="img"
            aria-label={`Shot table chart: ${plural(rows.length, 'row')} from ${rows[0]?.d ?? '-'} to ${rows[rows.length - 1]?.d ?? '-'} in, with the live range and speeds${
              fit?.ok ? ` and a ${fit.degree === 1 ? 'line' : 'curve'} fit (a guide only)` : ''
            }.`}
          />
        </div>
      </div>
      <div className="sp-legend" aria-hidden>
        <span className="item">
          <span className="swatch" style={{ color: P.accent }} />
          Table (robot math)
        </span>
        <span className="item">
          <span className="swatch ring" style={{ color: P.accent }} />
          Table at this distance
        </span>
        <span className="item">
          <span className="swatch diamond" style={{ color: P.warn }} />
          Target
        </span>
        <span className="item">
          <span className="swatch dot" style={{ color: P.alt }} />
          Actual
        </span>
      </div>
    </div>
  );
}
