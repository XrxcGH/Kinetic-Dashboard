// The tick values of a uPlot number axis.
import { ticksFrom } from './num.ts';

/**
 * An axis's `splits` for every plot: the multiples of `incr` from min to max, as uPlot's own, but counted.  uPlot adds
 * the step until it passes max, which never happens for values so large that the step changes nothing.
 */
export function axisSplits(_u: unknown, _axis: number, min: number, max: number, incr: number): number[] {
  if (!(incr > 0)) return [];
  const digits = Math.min(100, Math.max(0, 1 - Math.floor(Math.log10(incr))));
  return ticksFrom(Math.ceil(min / incr - 1e-9) * incr, max + incr * 1e-9, incr).map((v) => Number(v.toFixed(digits)) + 0);
}
