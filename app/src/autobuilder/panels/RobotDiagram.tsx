// Live top view of the robot configuration (SVG): frame, bumpers, wheels for the drivetrain type, the front, the
// tracking point, and the mechanism points.  Forward (+x) points up, left (+y) points left.  Colors come from tokens
// (panels.css); every part also has its own shape or a text label.
import type { KRobotConfig } from '@shared/protocol';
import { formatNumber } from './logic';
import { listText } from '../../lib/text';

const DRIVE_NAME: Record<KRobotConfig['drivetrain'], string> = { mecanum: 'mecanum', xdrive: 'X-drive', swerve: 'swerve', tank: 'tank' };

export function RobotDiagram({ robot, size }: { robot: KRobotConfig; size: number }) {
  const r = robot;
  const b = Math.max(0, r.bumperIn);
  const hl = r.lengthIn / 2 + b;
  const hw = r.widthIn / 2 + b;
  let ext = Math.max(hl, hw, r.wheelbaseIn / 2 + r.wheelDiameterIn / 2, r.trackWidthIn / 2 + 1);
  for (const m of r.mechanisms) ext = Math.max(ext, Math.abs(m.xIn) + 1, Math.abs(m.yIn) + 1);
  ext = Math.max(ext, Math.abs(r.trackingOffset.xIn) + 1, Math.abs(r.trackingOffset.yIn) + 1);
  const pad = 34; // room for the dimension labels and the "Front" tag
  const k = (size - 2 * pad) / (2 * ext);
  const c = size / 2;
  // robot (x forward, y left) -> svg px
  const X = (x: number, y: number) => c - y * k;
  const Y = (x: number, _y?: number) => c - x * k;
  const rect = (x0: number, x1: number, y0: number, y1: number) => ({ x: X(0, Math.max(y0, y1)), y: Y(Math.max(x0, x1)), width: Math.abs(y1 - y0) * k, height: Math.abs(x1 - x0) * k });

  const wheelW = Math.max(1.2, Math.min(2, r.wheelDiameterIn * 0.4));
  const wheelL = Math.max(1, r.wheelDiameterIn);
  const wheels: { x: number; y: number; rot: number }[] = [];
  const wb = r.wheelbaseIn / 2;
  const tw = r.trackWidthIn / 2;
  if (r.drivetrain === 'tank') for (const x of [wb, 0, -wb]) for (const y of [tw, -tw]) wheels.push({ x, y, rot: 0 });
  else for (const x of [wb, -wb]) for (const y of [tw, -tw]) wheels.push({ x, y, rot: r.drivetrain === 'xdrive' ? (x * y > 0 ? -45 : 45) : 0 });

  const gridLines = Math.min(50, Math.floor(ext / 6));
  const desc =
    `Top view: ${formatNumber(r.widthIn, 2)} by ${formatNumber(r.lengthIn, 2)} in frame` +
    (b > 0 ? ` with ${formatNumber(b, 2)} in bumpers` : '') +
    `, ${DRIVE_NAME[r.drivetrain]} drive, track width ${formatNumber(r.trackWidthIn, 2)} in, wheelbase ${formatNumber(r.wheelbaseIn, 2)} in` +
    `, tracking point at ${formatNumber(r.trackingOffset.xIn, 2)}, ${formatNumber(r.trackingOffset.yIn, 2)} in` +
    (r.mechanisms.length ? `, mechanisms: ${listText(r.mechanisms.map((m) => m.name))}` : '');

  const fr = rect(-r.lengthIn / 2, r.lengthIn / 2, -r.widthIn / 2, r.widthIn / 2);
  const br = rect(-hl, hl, -hw, hw);
  const tx = X(0, r.trackingOffset.yIn);
  const ty = Y(r.trackingOffset.xIn);
  return (
    <svg className="ab-robot-diagram" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={desc}>
      <defs>
        <pattern id="ab-rd-bumper-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" className="ab-rd-hatch" />
        </pattern>
      </defs>
      {/* tile grid behind, one line per 6 in for scale */}
      <g className="ab-rd-grid" aria-hidden>
        {Array.from({ length: gridLines * 2 + 1 }, (_, i) => (i - gridLines) * 6).map((v) => (
          <g key={v}>
            <line x1={X(0, v)} x2={X(0, v)} y1={pad / 2} y2={size - pad / 2} />
            <line y1={Y(v)} y2={Y(v)} x1={pad / 2} x2={size - pad / 2} />
          </g>
        ))}
      </g>
      {b > 0 && (
        <g aria-hidden>
          <rect {...br} rx={Math.min(6, b * k)} className="ab-rd-bumper" />
          <rect {...br} rx={Math.min(6, b * k)} fill="url(#ab-rd-bumper-hatch)" stroke="none" />
        </g>
      )}
      <rect {...fr} rx={3} className="ab-rd-frame" aria-hidden />
      {r.drivetrain === 'tank' && (
        <g aria-hidden>
          {[tw, -tw].map((y) => (
            <rect key={y} {...rect(-wb - wheelL / 2 - 0.3, wb + wheelL / 2 + 0.3, y - wheelW / 2 - 0.3, y + wheelW / 2 + 0.3)} rx={wheelW * k * 0.6} className="ab-rd-tread" />
          ))}
        </g>
      )}
      <g aria-hidden>
        {wheels.map((w, i) => {
          const cx = X(w.x, w.y);
          const cy = Y(w.x);
          const ww = wheelW * k;
          const wl = wheelL * k;
          const diag = r.drivetrain === 'mecanum' ? (w.x * w.y > 0 ? 1 : -1) : 0;
          return (
            <g key={i} transform={`translate(${cx} ${cy}) rotate(${w.rot})`}>
              {r.drivetrain === 'swerve' && <circle r={Math.max(ww, wl) * 0.75} className="ab-rd-module" />}
              <rect x={-ww / 2} y={-wl / 2} width={ww} height={wl} rx={Math.min(3, ww / 3)} className="ab-rd-wheel" />
              {diag !== 0 &&
                [-0.3, 0, 0.3].map((f) => (
                  <line key={f} x1={-ww / 2 + 1} x2={ww / 2 - 1} y1={f * wl + (diag * ww) / 2.5} y2={f * wl - (diag * ww) / 2.5} className="ab-rd-roller" />
                ))}
            </g>
          );
        })}
      </g>
      {/* front tag */}
      <g aria-hidden>
        <path d={`M ${c - 7} ${Y(hl) - 4} L ${c} ${Y(hl) - 12} L ${c + 7} ${Y(hl) - 4} Z`} className="ab-rd-front" />
        <text x={c + 11} y={Y(hl) - 5} className="ab-rd-text">
          Front
        </text>
      </g>
      {/* dimensions */}
      <g aria-hidden className="ab-rd-dim">
        <line x1={X(0, hw)} x2={X(0, -hw)} y1={Y(-hl) + 12} y2={Y(-hl) + 12} />
        <line x1={X(0, hw)} x2={X(0, hw)} y1={Y(-hl) + 8} y2={Y(-hl) + 16} />
        <line x1={X(0, -hw)} x2={X(0, -hw)} y1={Y(-hl) + 8} y2={Y(-hl) + 16} />
        <text x={c} y={Y(-hl) + 27} textAnchor="middle" className="ab-rd-text">
          {formatNumber(r.widthIn + 2 * b, 2)} in wide
        </text>
        <line x1={X(0, -hw) + 12} x2={X(0, -hw) + 12} y1={Y(hl)} y2={Y(-hl)} />
        <line x1={X(0, -hw) + 8} x2={X(0, -hw) + 16} y1={Y(hl)} y2={Y(hl)} />
        <line x1={X(0, -hw) + 8} x2={X(0, -hw) + 16} y1={Y(-hl)} y2={Y(-hl)} />
        <text transform={`translate(${X(0, -hw) + 22} ${c}) rotate(90)`} textAnchor="middle" className="ab-rd-text">
          {formatNumber(r.lengthIn + 2 * b, 2)} in long
        </text>
      </g>
      {/* frame center */}
      <g aria-hidden className="ab-rd-center">
        <line x1={c - 5} x2={c + 5} y1={c} y2={c} />
        <line x1={c} x2={c} y1={c - 5} y2={c + 5} />
      </g>
      {/* mechanisms */}
      {r.mechanisms.map((m, i) => {
        const mx = X(m.xIn, m.yIn);
        const my = Y(m.xIn);
        const a = (m.headingDeg * Math.PI) / 180;
        // heading in robot frame (0 = forward, CCW positive) -> svg direction
        const dx = -Math.sin(a) * 16;
        const dy = -Math.cos(a) * 16;
        return (
          <g key={i} aria-hidden className="ab-rd-mech">
            <line x1={mx} y1={my} x2={mx + dx} y2={my + dy} />
            <path d={`M ${mx} ${my - 5} L ${mx + 5} ${my} L ${mx} ${my + 5} L ${mx - 5} ${my} Z`} />
            <text x={mx + 8} y={my + 13} className="ab-rd-text">
              {m.name}
            </text>
          </g>
        );
      })}
      {/* tracking point */}
      <g aria-hidden className="ab-rd-track">
        <circle cx={tx} cy={ty} r={5} />
        <line x1={tx - 8} x2={tx + 8} y1={ty} y2={ty} />
        <line x1={tx} x2={tx} y1={ty - 8} y2={ty + 8} />
        <text x={tx > c ? tx - 9 : tx + 9} y={ty - 9} textAnchor={tx > c ? 'end' : 'start'} className="ab-rd-text strong">
          Tracking point
        </text>
      </g>
    </svg>
  );
}
