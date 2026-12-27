// The volts a battery bar runs over and its automatic topic, shared by the Battery card and the voltage view.
import type { TopicInfo } from '@shared/protocol';
import type { RoleBind } from '../../dashboard/roleBind';

/**
 * The bar's range when the card does not set one, for the Battery card and the voltage view: from below the 12 V Low
 * limit to above a fresh pack, so Good, Getting low, and Low read clearly apart.
 */
export const BATTERY_MIN_V = 11;
export const BATTERY_MAX_V = 13.5;

/**
 * A saved range of exactly 4 to 13 V was the default before 1.9.13 (stored in every voltage view and default tab), not
 * a team's choice, so it reads as unset: BATTERY_MIN_V to BATTERY_MAX_V.  Exported for tests.
 */
export function withBatteryRange<C extends { min?: number; max?: number }>(c: C): C {
  return c.min === 4 && c.max === 13 ? { ...c, min: BATTERY_MIN_V, max: BATTERY_MAX_V } : c;
}

/** Settings: changing one end of an old 4 to 13 V range keeps the other end as shown (the new default). */
export function rangeSetter<C extends { min?: number; max?: number }>(c: C, set: (patch: Partial<C>) => void): (patch: Partial<C>) => void {
  return (patch) => set(withBatteryRange(c) !== c && ('min' in patch || 'max' in patch) ? { min: BATTERY_MIN_V, max: BATTERY_MAX_V, ...patch } : patch);
}

/** A battery card with no topic given binds its topic by role; a given topic is kept. */
export function batteryRoles(t: TopicInfo | undefined): { roles?: RoleBind[] } {
  return t ? {} : { roles: [{ key: 'topic', bind: 'battery' }] };
}
