// The one timing source: seasonTiming().
import type { Period, PeriodKind, SeasonPack } from './schema.ts';

// ------------------------------------------------------------------------------------------------ timing

export interface TimingPeriod {
  id: string;
  label: string;
  kind: PeriodKind;
  /** Match time (s from the start of AUTO) at which the period starts and ends. */
  startS: number;
  endS: number;
  seconds: number;
  driverControl: boolean;
  penalized: boolean;
}

export interface TimingCue {
  id: string;
  label: string;
  /** Period id. */
  phase: string;
  kind: PeriodKind;
  remainingS: number;
  /** Match time (s) at which it fires. */
  atS: number;
  tone?: string;
  style?: 'endgame' | 'info';
}

export interface SeasonTiming {
  autoS: number;
  transitionS: number;
  teleopS: number;
  totalS: number;
  cues: TimingCue[];
  periods: TimingPeriod[];
}

function freezeTiming(t: SeasonTiming): SeasonTiming {
  t.cues.forEach((c) => Object.freeze(c));
  t.periods.forEach((p) => Object.freeze(p));
  Object.freeze(t.cues);
  Object.freeze(t.periods);
  return Object.freeze(t);
}

/** Timing with no season pack ("None"): today's values (AUTO 30 s, no transition, TELEOP 120 s, "Endgame" at 20 s). */
export const NO_SEASON_TIMING: SeasonTiming = freezeTiming({
  autoS: 30,
  transitionS: 0,
  teleopS: 120,
  totalS: 150,
  cues: [{ id: 'endgame', label: 'Endgame', phase: 'teleop', kind: 'teleop', remainingS: 20, atS: 130, style: 'endgame' }],
  periods: [
    { id: 'auto', label: 'Autonomous', kind: 'auto', startS: 0, endS: 30, seconds: 30, driverControl: false, penalized: false },
    { id: 'teleop', label: 'TeleOp', kind: 'teleop', startS: 30, endS: 150, seconds: 120, driverControl: true, penalized: false },
  ],
});

/** A period's kind: `penalized` scoring marks a transition, driver control marks TELEOP, anything else is AUTO. */
export function periodKind(p: Pick<Period, 'driverControl' | 'scoring'>): PeriodKind {
  if (p.scoring === 'penalized') return 'transition';
  return p.driverControl ? 'teleop' : 'auto';
}

const timingCache = new WeakMap<SeasonPack, SeasonTiming>();

/** The one timing source. `null` (no pack) returns `NO_SEASON_TIMING`. Results are cached per pack object. */
export function seasonTiming(pack: SeasonPack | null | undefined): SeasonTiming {
  if (!pack) return NO_SEASON_TIMING;
  const hit = timingCache.get(pack);
  if (hit) return hit;
  const periods: TimingPeriod[] = [];
  let t = 0;
  for (const p of pack.periods) {
    const kind = periodKind(p);
    periods.push({
      id: p.id, label: p.label, kind, startS: t, endS: t + p.seconds, seconds: p.seconds,
      driverControl: p.driverControl, penalized: p.scoring === 'penalized',
    });
    t += p.seconds;
  }
  const sum = (k: PeriodKind) => periods.filter((p) => p.kind === k).reduce((s, p) => s + p.seconds, 0);
  const cues: TimingCue[] = [];
  for (const c of pack.cues) {
    const p = periods.find((x) => x.id === c.phase);
    if (!p) continue;
    const cue: TimingCue = { id: c.id, label: c.label, phase: c.phase, kind: p.kind, remainingS: c.remainingS, atS: p.endS - c.remainingS };
    if (c.tone !== undefined) cue.tone = c.tone;
    if (c.style !== undefined) cue.style = c.style;
    cues.push(cue);
  }
  cues.sort((a, b) => a.atS - b.atS);
  const timing = freezeTiming({ autoS: sum('auto'), transitionS: sum('transition'), teleopS: sum('teleop'), totalS: t, cues, periods });
  timingCache.set(pack, timing);
  return timing;
}

/** The `style: endgame` cue (the Match timer's endgame label and threshold), or null. */
export function endgameCue(timing: SeasonTiming): TimingCue | null {
  return timing.cues.find((c) => c.style === 'endgame') ?? null;
}
