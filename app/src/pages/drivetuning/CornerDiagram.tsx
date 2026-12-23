// The robot seen from above for the Setup step: the front, the driven wheels with their corner and
// direction, the localizer (a Pinpoint or OTOS in the middle, or the dead-wheel pods), and the hub with its logo and USB
// directions.  Words sit beside it in the form, so nothing here is the only place a fact is shown (and nothing clips).
import type { HubFacing } from '@shared/protocol';
import { CORNERS, oneMotorSides, type Corner, type DriveSetup } from './setupModel';

const POS: Record<Corner, { x: number; y: number }> = { fl: { x: 46, y: 46 }, fr: { x: 154, y: 46 }, bl: { x: 46, y: 154 }, br: { x: 154, y: 154 } };
const SHORT: Record<Corner, string> = { fl: 'FL', fr: 'FR', bl: 'BL', br: 'BR' };
const TANK_SHORT: Record<Corner, string> = { fl: 'L1', fr: 'R1', bl: 'L2', br: 'R2' };

/** The arrow of a hub face seen from above (UP and DOWN point out of and into the page). */
const FACE_VEC: Record<HubFacing, [number, number] | null> = { FORWARD: [0, -1], BACKWARD: [0, 1], LEFT: [-1, 0], RIGHT: [1, 0], UP: null, DOWN: null };

export function CornerDiagram({ setup }: { setup: DriveSetup }) {
  const tank = setup.drive === 'tank';
  const two = oneMotorSides(setup);
  const pods = setup.localizer === 'deadWheels2' ? 2 : setup.localizer === 'deadWheels3' ? 3 : 0;
  const center = setup.localizer === 'pinpoint' || setup.localizer === 'otos' || setup.localizer === 'octoquad';
  const usb = FACE_VEC[setup.imu.usb];
  const title = `Robot from above, front at the top. ${two ? 'Tank drive with one motor on each side' : tank ? 'Tank drive' : 'Mecanum drive'}; localizer: ${setup.localizer}.`;
  return (
    <svg className="dt-diagram" viewBox="0 0 200 200" role="img" aria-label={title}>
      <title>{title}</title>
      <rect x="36" y="30" width="128" height="140" rx="10" className="dt-dg-frame" />
      <path d="M100 6 L112 22 L88 22 Z" className="dt-dg-front" />
      <text x="100" y="40" className="dt-dg-text dt-dg-small" textAnchor="middle">
        Front
      </text>
      {(two ? (['fl', 'fr'] as const) : CORNERS).map((c) => {
        const p = two ? { x: POS[c].x, y: 100 } : POS[c];
        const m = setup.motors[c];
        const rev = m.direction === 'REVERSE';
        return (
          <g key={c} className="dt-dg-wheel">
            <rect x={p.x - 14} y={p.y - 22} width="28" height="44" rx="5" />
            {!tank && <path d={c === 'fl' || c === 'br' ? `M${p.x - 10} ${p.y + 14} L${p.x + 10} ${p.y - 14}` : `M${p.x - 10} ${p.y - 14} L${p.x + 10} ${p.y + 14}`} className="dt-dg-roller" />}
            {/* A plate behind the corner name, so the roller line does not strike through it. */}
            {!tank && <rect x={p.x - 11} y={p.y - 7} width="22" height="15" rx="3" className="dt-dg-label-bg" />}
            <text x={p.x} y={p.y + 4} textAnchor="middle" className="dt-dg-text dt-dg-label">
              {two ? TANK_SHORT[c][0] : (tank ? TANK_SHORT : SHORT)[c]}
            </text>
            {/* Two wheels: clear of the frame's side. */}
            <text x={two ? (c === 'fl' ? p.x + 7 : p.x - 7) : p.x} y={c[0] === 'f' ? p.y - 27 : p.y + 34} textAnchor="middle" className="dt-dg-text dt-dg-small">
              {rev ? 'REV' : 'FWD'}
            </text>
          </g>
        );
      })}
      {center && <rect x="88" y="88" width="24" height="24" rx="4" className="dt-dg-loc" />}
      {pods >= 2 && (
        <g className="dt-dg-loc">
          <rect x="70" y="80" width="8" height="22" rx="2" />
          <rect x={pods === 3 ? 122 : 96} y={pods === 3 ? 80 : 120} width={pods === 3 ? 8 : 22} height={pods === 3 ? 22 : 8} rx="2" />
          {pods === 3 && <rect x="89" y="120" width="22" height="8" rx="2" />}
        </g>
      )}
      <g className="dt-dg-hub">
        <rect x="84" y="136" width="32" height="22" rx="3" />
        {usb && <path d={`M100 147 L${100 + usb[0] * 22} ${147 + usb[1] * 18}`} className="dt-dg-usb" />}
        <text x="100" y="151" textAnchor="middle" className="dt-dg-text dt-dg-small">
          {setup.imu.logo === 'UP' ? 'logo' : setup.imu.logo === 'DOWN' ? 'flip' : 'hub'}
        </text>
      </g>
    </svg>
  );
}
