// Projectile model for a fixed-angle flywheel shooter.  An ESTIMATE to pick starting speeds: the shot table measured on
// the field is the truth.  Units: inches, seconds, degrees in the inputs.

export const G_IN_S2 = 386.09;

export interface ShooterModel {
  wheelDiameterIn: number;
  ticksPerRev: number; // encoder ticks per MOTOR revolution
  gearRatio: number; // wheel revolutions per motor revolution
  efficiency: number; // ball exit speed / wheel surface speed (slip, compression, single wheel ~ 0.4-0.6)
  launchAngleDeg: number;
  exitHeightIn: number;
  targetHeightIn: number;
  openingIn: number; // opening size (vertical window height, or horizontal basket width)
  opening: 'vertical' | 'horizontal';
  drag: boolean;
  dragK: number; // quadratic drag, 1/in  (a = -k |v| v)
}

export const MODEL_DEFAULTS: ShooterModel = {
  wheelDiameterIn: 4.0,
  ticksPerRev: 28,
  gearRatio: 1,
  efficiency: 0.5,
  // Launch angle and exit height are placeholders: measure your own launcher.
  launchAngleDeg: 60,
  exitHeightIn: 12,
  targetHeightIn: 58.254,
  openingIn: 14.03,
  opening: 'vertical',
  drag: false,
  dragK: 0.0006,
};

/** Ball exit speed (in/s) for a flywheel speed (ticks/s). */
export function exitSpeed(m: ShooterModel, tps: number): number {
  return (tps / m.ticksPerRev) * m.gearRatio * Math.PI * m.wheelDiameterIn * m.efficiency;
}

/** Flywheel speed (ticks/s) for an exit speed (in/s). */
export function tpsFor(m: ShooterModel, v: number): number {
  return (v / (m.efficiency * Math.PI * m.wheelDiameterIn * m.gearRatio)) * m.ticksPerRev;
}

export interface Arc {
  pts: number[]; // x0, y0, x1, y1 ... (x = horizontal distance from the exit, y = height above the floor)
  apex: number;
  /** Height when the ball reaches the target distance (NaN if it never gets there). */
  heightAtTarget: number;
  /** Ball descending at the target distance. */
  descending: boolean;
  timeAtTarget: number;
  entryAngleDeg: number; // below horizontal, at the target distance
}

/** Flies the ball until it falls below the floor or passes maxX. */
export function simulate(m: ShooterModel, v: number, targetX: number, maxX: number): Arc {
  const a = (m.launchAngleDeg * Math.PI) / 180;
  let x = 0;
  let y = m.exitHeightIn;
  let vx = v * Math.cos(a);
  let vy = v * Math.sin(a);
  let t = 0;
  const pts = [x, y];
  let apex = y;
  let hT = NaN;
  let desc = false;
  let tT = NaN;
  let entry = NaN;
  const dt = 0.002;
  for (let i = 0; i < 20000; i++) {
    const sp = Math.hypot(vx, vy);
    const ax = m.drag ? -m.dragK * sp * vx : 0;
    const ay = -G_IN_S2 - (m.drag ? m.dragK * sp * vy : 0);
    const nx = x + vx * dt;
    const ny = y + vy * dt;
    if (Number.isNaN(hT) && nx >= targetX && x < targetX) {
      const f = (targetX - x) / (nx - x || 1);
      hT = y + (ny - y) * f;
      desc = vy < 0;
      tT = t + dt * f;
      entry = (Math.atan2(-vy, vx) * 180) / Math.PI;
    }
    vx += ax * dt;
    vy += ay * dt;
    x = nx;
    y = ny;
    t += dt;
    if (y > apex) apex = y;
    if (i % 5 === 0) pts.push(x, y);
    if (y < 0 || x > maxX || vx <= 0) break;
  }
  pts.push(x, y);
  return { pts, apex, heightAtTarget: hT, descending: desc, timeAtTarget: tT, entryAngleDeg: entry };
}

/** Does the arc go through the opening at (targetX, targetHeight)? */
export function hits(m: ShooterModel, arc: Arc, targetX: number, v: number): boolean {
  if (m.opening === 'vertical') return Math.abs(arc.heightAtTarget - m.targetHeightIn) <= m.openingIn / 2;
  // horizontal opening (basket): where does the descending ball cross the target height?
  const x = crossingX(m, v);
  return Number.isFinite(x) && Math.abs(x - targetX) <= m.openingIn / 2;
}

/** Horizontal distance where the ball comes DOWN through the target height (no drag closed form; drag via simulation). */
export function crossingX(m: ShooterModel, v: number): number {
  const a = (m.launchAngleDeg * Math.PI) / 180;
  const dh = m.targetHeightIn - m.exitHeightIn;
  if (!m.drag) {
    const vy = v * Math.sin(a);
    const disc = vy * vy - 2 * G_IN_S2 * dh;
    if (disc < 0) return NaN;
    const t = (vy + Math.sqrt(disc)) / G_IN_S2;
    return v * Math.cos(a) * t;
  }
  const arc = simulate(m, v, Infinity, 2000);
  const p = arc.pts;
  for (let i = 2; i + 1 < p.length; i += 2) {
    if (p[i + 1] <= m.targetHeightIn && p[i - 1] > m.targetHeightIn && p[i + 1] < p[i - 1]) return p[i];
  }
  return NaN;
}

/**
 * Exit speed (in/s) that puts the ball through the aim point at distance x (vertical opening: height at x = target height;
 * horizontal: comes down through the target height at x).  NaN when impossible at this launch angle, also when the ball
 * could only pass a basket's height on its way up.
 */
export function solveSpeed(m: ShooterModel, x: number): number {
  const a = (m.launchAngleDeg * Math.PI) / 180;
  const dh = m.targetHeightIn - m.exitHeightIn;
  if (!m.drag) {
    const den = 2 * Math.cos(a) ** 2 * (x * Math.tan(a) - dh);
    if (den <= 0) return NaN;
    const v = Math.sqrt((G_IN_S2 * x * x) / den);
    return m.opening === 'horizontal' && G_IN_S2 * x <= v * v * Math.sin(a) * Math.cos(a) ? NaN : v;
  }
  // bisection on the height at x (drag): height grows with speed for a fixed x below the apex region
  let lo = 10;
  let hi = 2000;
  // A ball that never gets there is too slow.
  const f = (v: number) => {
    const arc = simulate(m, v, x, x + 1);
    return (Number.isNaN(arc.heightAtTarget) ? -1e6 : arc.heightAtTarget) - m.targetHeightIn;
  };
  if (f(hi) < 0) return NaN;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0) lo = mid;
    else hi = mid;
  }
  if (m.opening === 'horizontal' && !simulate(m, hi, x, x + 1).descending) return NaN;
  return (lo + hi) / 2;
}

/** The efficiency that makes the model match a measured row exactly (calibration). */
export function impliedEfficiency(m: ShooterModel, distanceIn: number, tps: number): number {
  const v = solveSpeed({ ...m, efficiency: 1 }, distanceIn);
  const surface = exitSpeed({ ...m, efficiency: 1 }, tps);
  return Number.isFinite(v) && surface > 0 ? v / surface : NaN;
}
