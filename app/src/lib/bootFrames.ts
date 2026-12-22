// The startup screen's step-response plot (index.html #boot): its geometry and the CSS keyframes that swing the Kinetic
// mark about the dashed setpoint while the app loads.  The keyframes are written into index.html by
// scripts/make-boot-frames.mjs (between the boot-frames markers) and checked against this file by
// tests/brand/bootScreen.test.mjs, so the startup screen paints and moves before any script has loaded, and its every
// frame is a trace of the mark's own family (markGeometry.ts: curvePath and markJoins).
import { LOGO_H, MARK_SQUARE_VIEWBOX, curvePath, markJoins } from '../components/brand/markGeometry.ts';

/** The plot's box (px at 100 %), and where the mark sits in it (a MARK_SQUARE_VIEWBOX square). */
export const BOOT_PLOT = { w: 560, h: 360, markX: 160, markY: 60, markSize: 240 } as const;
/** The setpoint's row in the plot: the mark's target line (y 93 of the 256 box) at the mark's scale. */
export const BOOT_SETPOINT_Y = (() => {
  const [, y0, size] = MARK_SQUARE_VIEWBOX.split(' ').map(Number);
  return +(BOOT_PLOT.markY + ((93 - y0) * BOOT_PLOT.markSize) / size).toFixed(2);
})();
/**
 * The swing while loading: the overshoot moves LOGO_H +- amp, a cosine with this period, from the top of the swing
 * (calmer than the in-app loader's 25 units and 1.5 s, at this size).  The trace draws in from the dot over drawS.
 */
export const BOOT_SWING = { amp: 22, periodS: 1.8, drawS: 1.1, steps: 12, settleMs: 600 } as const;

/** One keyframe stop: the overshoot h, the trace, and its round joins. */
export interface BootStop {
  pct: number;
  h: number;
  trace: string;
  joins: string;
}

/** Half a swing, top to bottom, in BOOT_SWING.steps equal time steps (the animation runs it alternate, linear). */
export function bootStops(): BootStop[] {
  const out: BootStop[] = [];
  for (let i = 0; i <= BOOT_SWING.steps; i++) {
    const h = LOGO_H + BOOT_SWING.amp * Math.cos((Math.PI * i) / BOOT_SWING.steps);
    const trace = curvePath(h);
    out.push({ pct: +((100 * i) / BOOT_SWING.steps).toFixed(2), h, trace, joins: markJoins(trace).d });
  }
  return out;
}

/** The CSS keyframes for the trace and the joins (the text between the boot-frames markers in index.html). */
export function bootKeyframesCss(): string {
  const stops = bootStops();
  const kf = (name: string, pick: (s: BootStop) => string) =>
    `      @keyframes ${name} {\n${stops.map((s) => `        ${s.pct}% { d: path('${pick(s)}'); }`).join('\n')}\n      }`;
  return `${kf('boot-swing-trace', (s) => s.trace)}\n${kf('boot-swing-joins', (s) => s.joins)}\n`;
}
