// The curvature strip of a path (trimmed: no raw jerk plot), above the preview's marker lane: the sideways
// acceleration (speed² × curvature) as a line against time, the curvature as a soft area behind it, the sideways limit
// as a dashed line, and a warning sign at each join where the curve changes suddenly (the Issues panel's join rows,
// math/joinLint.ts).  The head says the values at the preview time in words, and the whole strip has one accessible
// name (curvatureLine's summary), so nothing is told by the drawing or by color alone.
import { useMemo } from 'react';
import type { KPath } from '@shared/protocol';
import { pathJoinIssues, usePathTrajectory } from './derived';
import { AbIcon } from './icons';
import { curvatureAt, curvatureLine } from './math/joinLint';
import { formatSeconds } from './panels/logic';
import { shownState } from './optimize/ui/state';
import { fileKey, useAutoBuilder } from './store';

/** Width and height of the drawing (viewBox units; the SVG stretches to the track). */
const W = 1000;
const H = 18;
/** At most this many points per line (the trajectory has one every half inch). */
const MAX_POINTS = 600;

export function CurvatureStrip({ pathName, timeS }: { pathName: string; timeS: number }) {
  const res = usePathTrajectory(pathName);
  const path = useAutoBuilder((s) => shownState(s).files[fileKey('path', pathName)]?.doc as KPath | undefined);
  const project = useAutoBuilder((s) => shownState(s).project);
  const data = useMemo(() => {
    if (!res?.traj || !path) return null;
    const joins = pathJoinIssues(path, project);
    const line = curvatureLine(res.traj, project, joins);
    if (line.totalS <= 0) return null;
    const span = line.totalS;
    const x = (t: number) => (Math.max(0, Math.min(span, t)) / span) * W;
    // 1.5 units of room at the top and bottom, so a 1.5 px line at 0 or at the top is not cut
    const y = (a: number) => 1.5 + (1 - Math.min(a, line.yMax) / line.yMax) * (H - 3);
    const step = Math.max(1, Math.ceil(line.points.length / MAX_POINTS));
    const pts = line.points.filter((_, i) => i % step === 0 || i === line.points.length - 1);
    const lateral = pts.map((p) => `${x(p.timeS).toFixed(1)},${y(p.lateralIn).toFixed(2)}`).join(' ');
    const maxCurv = Math.max(...pts.map((p) => p.curv));
    const yc = (c: number) => H - (maxCurv > 0 ? (c / maxCurv) * (H - 3) : 0);
    const area = maxCurv > 1e-4 ? `0,${H} ${pts.map((p) => `${x(p.timeS).toFixed(1)},${yc(p.curv).toFixed(2)}`).join(' ')} ${W},${H}` : '';
    const limitPts = line.unlimited || line.limitIn !== null ? '' : pts.map((p) => `${x(p.timeS).toFixed(1)},${y(p.limitIn).toFixed(2)}`).join(' ');
    return { line, joins, x, y, lateral, area, limitPts };
  }, [res, path, project]);
  if (!data) return null;
  const { line, joins, x, y, lateral, area, limitPts } = data;
  const now = curvatureAt(line, timeS);
  const radius = now && now.curv > 1e-4 ? `${Math.round(1 / now.curv)} in` : 'Straight';
  const first = joins[0];
  return (
    <div className="ab-curv" role="img" aria-label={line.summary}>
      <div className="ab-curv-head" aria-hidden>
        <div className="ab-curv-now">
          <span className="ab-curv-key ab-curv-key-line" />
          Sideways <b>{`${Math.round(now?.lateralIn ?? 0)} in/s²`}</b>
        </div>
        <div className="ab-curv-now">
          <span className="ab-curv-key ab-curv-key-area" />
          Turn radius <b>{radius}</b>
        </div>
        {first && (
          <span className="ab-curv-note">
            <AbIcon name="warn" size={12} />
            {`Sudden change at waypoint ${first.waypoint + 1}, ${formatSeconds(first.timeS)}`}
          </span>
        )}
        {!line.unlimited && <span className="ab-curv-limit">{line.limitIn !== null ? `Limit ${Math.round(line.limitIn)} in/s²` : 'Limit varies by zone'}</span>}
      </div>
      <div className="ab-curv-plot" aria-hidden>
        <svg className="ab-curv-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" focusable="false">
          {area && <polygon className="ab-curv-area" points={area} />}
          {limitPts && <polyline className="ab-curv-limit-line" points={limitPts} vectorEffect="non-scaling-stroke" />}
          <polyline className="ab-curv-line" points={lateral} vectorEffect="non-scaling-stroke" />
        </svg>
        {line.limitIn !== null && <div className="ab-curv-max" style={{ top: `${(y(line.limitIn) / H) * 100}%` }} />}
        <div className="ab-curv-now-line" style={{ left: `${(x(timeS) / W) * 100}%` }} />
        {joins.map((j) => (
          <span key={j.waypoint} className="ab-curv-mark" style={{ left: `${(x(j.timeS) / W) * 100}%` }}>
            <AbIcon name="warn" size={12} />
          </span>
        ))}
      </div>
    </div>
  );
}
