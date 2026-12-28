// The tick values of a uPlot number axis, and their labels.
import { clamp, ticksFrom } from './num.ts';

/**
 * An axis's `splits` for every plot: the multiples of `incr` from min to max, as uPlot's own, but counted.  uPlot adds
 * the step until it passes max, which never happens for values so large that the step changes nothing.
 */
export function axisSplits(_u: unknown, _axis: number, min: number, max: number, incr: number): number[] {
  if (!(incr > 0)) return [];
  const digits = Math.min(100, Math.max(0, 1 - Math.floor(Math.log10(incr))));
  return ticksFrom(Math.ceil(min / incr - 1e-9) * incr, max + incr * 1e-9, incr).map((v) => Number(v.toFixed(digits)) + 0);
}

/** Decimals a tick step needs (0.25: 2; 2.5e-5: 6; 500: 0). */
function decimalsOf(step: number): number {
  const d = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  const s = step * 10 ** d;
  return Math.abs(s - Math.round(s)) < 1e-6 * s ? d : d + 1;
}

/**
 * An axis's `values` for every plot of measured values: uPlot's own text, but with as many decimals as the step needs.
 * uPlot stops at 3, so all the labels of very small values read "0".  Below 0.001 as the Graph card writes them: "5e-5".
 */
export function axisValues(_u: unknown, splits: (number | null)[], _axis: number, _space: number, incr: number): string[] {
  const decimals = incr > 0 ? decimalsOf(incr) : 0;
  const tiny = decimals > 3 && splits.every((v) => Math.abs(v ?? 0) < 0.001);
  const f = new Intl.NumberFormat(typeof navigator === 'undefined' ? 'en-US' : navigator.language, { maximumFractionDigits: clamp(decimals, 3, 20) });
  return splits.map((v) => {
    if (v == null) return '';
    if (!tiny || v === 0) return f.format(v);
    return v.toExponential(clamp(Math.floor(Math.log10(Math.abs(v)) + 1e-9) + decimals, 0, 20)).replace(/\.?0+e/, 'e');
  });
}
