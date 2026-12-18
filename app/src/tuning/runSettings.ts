// Run settings for tests and tunes (SOLO-TESTING-SPEC §2.10): the app setting `tests.run`, edited in the "Run options"
// panel on each test card (RunOptions.tsx), and the in-memory, per app session flags that are never stored:
//   practiced   the person passed Practice stop once (§2.11); the gate for the first click-mode powered start
//   hubInHand   the person confirmed "The Driver Hub is in my hand" once (Walk-up without the gamepad remote, §2.2)
//   fullPower   the person allowed full power for mechanism runs above the test power cap once (§2.11)
// normalizeRunSettings is pure; the hooks read the shared app settings store.
import { create } from 'zustand';
import { peekAppSetting, setAppSetting, useAppSetting } from '../lib/appSettings';

export const RUN_SETTINGS_KEY = 'tests.run';

export interface RunSettings {
  /** Every powered test uses today's hold-to-run path (the opt-in for clubs and classrooms, and the rollback switch). */
  requireHold: boolean;
  /** Countdown before a Stand-back test: 3, 5, or 10 s (never under 3). */
  standBackS: 3 | 5 | 10;
  /** Countdown before a Walk-up test started at the laptop: 5 to 15 s. */
  walkUpS: number;
  sounds: boolean;
  /** 0..1. */
  volume: number;
  /** Say the steps out loud (speech), off by default. */
  voice: boolean;
  /** Use LB+RB and X on the robot's gamepad as a remote start and stop. */
  gamepadRemote: boolean;
  /** A second person watches the laptop: the run view opens as a top band, and hand tests end after 1.5 s still. */
  someoneAtLaptop: boolean;
}

export const RUN_DEFAULTS: Readonly<RunSettings> = Object.freeze({
  requireHold: false,
  standBackS: 3,
  walkUpS: 10,
  sounds: true,
  volume: 0.6,
  voice: false,
  gamepadRemote: true,
  someoneAtLaptop: false,
});

export const STAND_BACK_CHOICES = [3, 5, 10] as const;
export const WALK_UP_RANGE = { min: 5, max: 15 } as const;

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A stored value as settings: unknown keys dropped, every value checked and clamped, defaults for the rest. */
export function normalizeRunSettings(v: unknown): RunSettings {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const sb = num(o.standBackS);
  const standBackS = (sb == null ? RUN_DEFAULTS.standBackS : sb >= 10 ? 10 : sb >= 5 ? 5 : 3) as RunSettings['standBackS'];
  const wu = num(o.walkUpS);
  const walkUpS = wu == null ? RUN_DEFAULTS.walkUpS : Math.round(Math.min(WALK_UP_RANGE.max, Math.max(WALK_UP_RANGE.min, wu)));
  const vol = num(o.volume);
  return {
    requireHold: bool(o.requireHold, RUN_DEFAULTS.requireHold),
    standBackS,
    walkUpS,
    sounds: bool(o.sounds, RUN_DEFAULTS.sounds),
    volume: vol == null ? RUN_DEFAULTS.volume : Math.min(1, Math.max(0, vol)),
    voice: bool(o.voice, RUN_DEFAULTS.voice),
    gamepadRemote: bool(o.gamepadRemote, RUN_DEFAULTS.gamepadRemote),
    someoneAtLaptop: bool(o.someoneAtLaptop, RUN_DEFAULTS.someoneAtLaptop),
  };
}

/** The run settings now (outside React). */
export function getRunSettings(): RunSettings {
  return normalizeRunSettings(peekAppSetting(RUN_SETTINGS_KEY));
}

/** Saves a patch over the current run settings. */
export function setRunSettings(patch: Partial<RunSettings>): Promise<void> {
  return setAppSetting(RUN_SETTINGS_KEY, normalizeRunSettings({ ...getRunSettings(), ...patch }));
}

/** React hook: the run settings (re-renders when they change). */
export function useRunSettings(): RunSettings {
  const [raw] = useAppSetting<unknown>(RUN_SETTINGS_KEY, undefined);
  return normalizeRunSettings(raw);
}

// ------------------------------------------------------------------------------------------------ session flags

export interface RunSessionFlags {
  practicedThisSession: boolean;
  hubInHandThisSession: boolean;
  fullPowerThisSession: boolean;
}

/** In memory only: a new app session starts with every flag false. */
export const useRunSession = create<RunSessionFlags>(() => ({
  practicedThisSession: false,
  hubInHandThisSession: false,
  fullPowerThisSession: false,
}));

export function markPracticed(): void {
  useRunSession.setState({ practicedThisSession: true });
}
export function markHubInHand(): void {
  useRunSession.setState({ hubInHandThisSession: true });
}
export function markFullPower(): void {
  useRunSession.setState({ fullPowerThisSession: true });
}
export function practicedThisSession(): boolean {
  return useRunSession.getState().practicedThisSession;
}
export function hubInHandThisSession(): boolean {
  return useRunSession.getState().hubInHandThisSession;
}
export function fullPowerThisSession(): boolean {
  return useRunSession.getState().fullPowerThisSession;
}

// ------------------------------------------------------------------------------------------------ run activity

/**
 * How many test controls have a countdown or a run view open now (TestControls registers itself).  Pages disable every
 * input that can change the kind or the spec of a run while it is above 0 (SOLO-TESTING-SPEC §2.4: variant pickers, the
 * Burst feeder choice, the walk-up limit button).  In memory only.
 */
export const useRunActivity = create<{ busy: number }>(() => ({ busy: 0 }));

/** Registers one busy control; returns the release (call it once). */
export function holdRunBusy(): () => void {
  useRunActivity.setState((s) => ({ busy: s.busy + 1 }));
  let done = false;
  return () => {
    if (done) return;
    done = true;
    useRunActivity.setState((s) => ({ busy: Math.max(0, s.busy - 1) }));
  };
}

/** React hook: a countdown or a run view is open on any test control. */
export function useRunBusy(): boolean {
  return useRunActivity((s) => s.busy > 0);
}
