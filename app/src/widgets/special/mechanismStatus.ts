// Mechanism view: a mechanism's status in words (at target, moving, idle, or no new values).
import { rollerDirection } from './mechanismDrawing.ts';
import type { ViewKind } from './mechanismView.ts';

/**
 * A mechanism whose values claimed motion (a wheel turning, or Moving toward a target) and then did not change for
 * this long (s) is stale: the robot stopped sending it (a test ended, an OpMode stopped calling update).  The robot
 * sends a value only when it changes, so a lift or an arm resting at its target, or a stopped wheel, is never stale; a
 * spinning wheel's speed reading always jitters, so a turning wheel whose speed stops changing is.
 */
export const STALE_AFTER_S = 3;

export type MechStatusKind = 'at' | 'moving' | 'idle' | 'stale';

/** A mechanism's status as an icon plus words (never color alone). */
export interface MechStatus {
  kind: MechStatusKind;
  icon: string;
  text: string;
}

/** A duration in words: "4 s", "2 min 5 s", "12 min", "1 h 3 min". */
export function ageWords(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'a while';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const min = Math.floor(seconds / 60);
  if (min < 60) {
    const s = Math.floor(seconds - min * 60);
    return min < 10 && s > 0 ? `${min} min ${s} s` : `${min} min`;
  }
  const h = Math.floor(min / 60);
  const m = min - h * 60;
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

/**
 * The status of one mechanism (not a tree), in this order:
 *   stale: its values claimed motion and have not changed for STALE_AFTER_S ("No new values for 12 s");
 *   idle: no target ("Idle"), or a wheel with a zero target that is stopped ("Off", as At speed and the tuner say; under
 *     2% of `hi`, the roller rule), whatever AtTarget says (many robots send AtTarget false while idle);
 *   at target or moving: from AtTarget; null when the robot sends no AtTarget and there is no target.
 * `ageS` is the seconds since any of its topics last changed (null: not known); `hi` the largest speed seen.
 */
export function mechStatus(o: { kind: ViewKind | 'tree'; at: boolean | null; value: number | null; target: number | null; hi: number; ageS: number | null }): MechStatus | null {
  const speed = o.kind === 'flywheel' || o.kind === 'roller';
  const stopped = speed && rollerDirection(o.value, o.hi) === 0;
  const claimsMotion = o.value != null && (speed ? !stopped : o.at === false && o.target != null);
  if (claimsMotion && o.ageS != null && o.ageS >= STALE_AFTER_S) return { kind: 'stale', icon: '⏸', text: `No new values for ${ageWords(o.ageS)}` };
  if (o.target == null) return o.at == null ? null : { kind: 'idle', icon: '–', text: 'Idle' };
  if (speed && stopped && rollerDirection(o.target, o.hi) === 0) return { kind: 'idle', icon: '–', text: 'Off' };
  if (o.at == null) return null;
  return o.at ? { kind: 'at', icon: '✓', text: 'At target' } : { kind: 'moving', icon: '…', text: 'Moving' };
}

/**
 * The seconds since any of `names` last changed, against `now` (both robot seconds); null when none has a time.
 * (`valueTs` is the robot store's ms per topic.)
 */
export function ageOf(valueTs: Readonly<Record<string, number>>, names: readonly (string | undefined)[], now: number): number | null {
  let last = -Infinity;
  for (const n of names) {
    const t = n ? valueTs[n] : undefined;
    if (typeof t === 'number' && Number.isFinite(t) && t / 1000 > last) last = t / 1000;
  }
  return Number.isFinite(last) && now > 0 ? Math.max(0, now - last) : null;
}
