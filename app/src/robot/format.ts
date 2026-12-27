// Shared number formats for robot readings, so the connection bar, the status bar, and their tooltips show the same
// text for the same value.  Pure (relative .ts imports only): node tests load this file directly.
import { fixed } from '../lib/num.ts';

/**
 * The battery voltage as "12.96 V": two decimals, like the FTC Driver Station.  One decimal can disagree with the
 * battery's color (11.96 V reads "12.0 V" but is already low, under 12 V), so both bars use two.
 */
export function formatVolts(volts: number): string {
  return Number.isFinite(volts) ? `${fixed(volts, 2)} V` : '– V';
}
