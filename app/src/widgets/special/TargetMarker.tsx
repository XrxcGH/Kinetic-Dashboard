// The Camera view's tx/ty marker: a line from the picture's center to a ring, with the angles beside it.
import { markerReadout } from '../../components/cameraOverlay';
import { measureEm } from '../basic/common';
import type { CameraConfig } from './cameraConfig';

/** One character's advance in the overlay's labels: 12 px mono semibold (camera.css). */
export const overlayCharW = () => measureEm('0', 'mono', 600) * 12;

/**
 * Where the marker and its readout go on a picture w x h px, on screen and in the snapshot.  The mapping stays `linear`
 * (tx as a fraction of the half FOV) until a test with a real Limelight settles whether it is pinhole or linear, and the
 * ty sign.
 */
export const targetReadout = (config: CameraConfig, tx: number, ty: number, w: number, h: number) => markerReadout(tx, ty, config.hfov, config.vfov, w, h, overlayCharW());

export function TargetMarker({ config, tx, ty, dw, dh }: { config: CameraConfig; tx: number; ty: number; dw: number; dh: number }) {
  const m = targetReadout(config, tx, ty, dw, dh);
  if (!m) return null;
  const { x, y, lines, lx, by } = m;
  const cx = dw / 2;
  const cy = dh / 2;
  return (
    <g>
      <line className="halo" x1={cx} y1={cy} x2={x} y2={y} strokeWidth={4} />
      <circle className="halo" cx={x} cy={y} r={10} strokeWidth={5.5} />
      <line className="target" x1={cx} y1={cy} x2={x} y2={y} strokeWidth={1.75} strokeDasharray="4 4" />
      <circle className="target" cx={x} cy={y} r={10} strokeWidth={2.75} />
      <text x={lx + 2} y={by}>
        {lines.map((s, i) => (
          <tspan key={i} x={lx + 2} dy={i ? 14 : 0}>
            {s}
          </tspan>
        ))}
      </text>
    </g>
  );
}
