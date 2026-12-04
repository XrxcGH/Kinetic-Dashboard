// Practice match tones (PRACTICE-MATCH-SPEC 4.6, item 7b plan S5): short Web Audio tones that Kinetic makes itself (no
// FIRST audio), for the start, the end of AUTO, the TELEOP start, each season cue, and the end of the match.
//
//   Off by default.  The app setting `practice.tones` ({on, volume}) turns them on; the Practice page has the switch and
//                    the volume (PRACTICE-MATCH-SPEC 4.6).  Nothing plays while it is off.
//   User gesture     The AudioContext is created only from a click (`prepareTones()` on the Start button or the tones
//                    switch; plan S5 and risk 6), never at import.  A match that Follow the robot started can still play
//                    once a click has made the context.
//   OS settings      Tones go through the system's audio output, so the OS volume and mute apply.  The web platform has
//                    no "reduce sound" preference to read; reduced motion only stops visual pulsing, which this module
//                    has none of.  Tones never carry information alone: the clock always shows the phase and cue text.
//
// The note tables (`toneNotes`) and the event-to-tone mapping (`toneForEvent`) are pure, so node tests can check them.
import type { ClockEvent } from './clock';
import { peekAppSetting, setAppSetting, useAppSetting } from '../lib/appSettings';

// ------------------------------------------------------------------------------------------------ pure tables

/** The tones Kinetic makes. Season packs name cue tones (`chime`, `whistle`); any other name plays `cue`. */
export const TONE_NAMES = ['start', 'autoEnd', 'teleopStart', 'end', 'chime', 'whistle', 'cue'] as const;
export type ToneName = (typeof TONE_NAMES)[number];

/** One note: frequency (Hz), start and length (s from the tone's start), wave, and an optional glide to `toHz`. */
export interface ToneNote {
  hz: number;
  at: number;
  dur: number;
  wave: OscillatorType;
  toHz?: number;
}

const NOTES: Record<ToneName, readonly ToneNote[]> = {
  // Two rising notes: the match starts.
  start: [
    { hz: 880, at: 0, dur: 0.16, wave: 'triangle' },
    { hz: 1175, at: 0.18, dur: 0.32, wave: 'triangle' },
  ],
  // Two falling notes: AUTO is over.
  autoEnd: [
    { hz: 784, at: 0, dur: 0.2, wave: 'triangle' },
    { hz: 523, at: 0.22, dur: 0.36, wave: 'triangle' },
  ],
  // Three rising notes: TELEOP starts.
  teleopStart: [
    { hz: 523, at: 0, dur: 0.14, wave: 'triangle' },
    { hz: 659, at: 0.16, dur: 0.14, wave: 'triangle' },
    { hz: 784, at: 0.32, dur: 0.3, wave: 'triangle' },
  ],
  // One long low note: the match is over.
  end: [{ hz: 330, at: 0, dur: 0.8, wave: 'triangle' }],
  // A soft two-note bell.
  chime: [
    { hz: 1047, at: 0, dur: 0.45, wave: 'sine' },
    { hz: 1319, at: 0.12, dur: 0.55, wave: 'sine' },
  ],
  // A short rising whistle, twice.
  whistle: [
    { hz: 1400, at: 0, dur: 0.22, wave: 'sine', toHz: 1800 },
    { hz: 1400, at: 0.28, dur: 0.3, wave: 'sine', toHz: 1800 },
  ],
  cue: [{ hz: 988, at: 0, dur: 0.22, wave: 'triangle' }],
};

/** The known tone for a name (a pack's cue tone); anything else is `cue`. */
export function toneName(name: string | null | undefined): ToneName {
  return (TONE_NAMES as readonly string[]).includes(name ?? '') ? (name as ToneName) : 'cue';
}

/** The notes of a tone. */
export function toneNotes(name: ToneName): readonly ToneNote[] {
  return NOTES[name] ?? NOTES.cue;
}

/** Length of a tone in seconds. */
export function toneLength(name: ToneName): number {
  return toneNotes(name).reduce((m, n) => Math.max(m, n.at + n.dur), 0);
}

/**
 * The tone a clock event plays, or null: the start, entering the transition (AUTO is over), entering TELEOP, each cue
 * (its pack tone), and the end.  An abort, the first AUTO phase (the start tone covers it), and OpMode notes are silent.
 */
export function toneForEvent(ev: ClockEvent): ToneName | null {
  switch (ev.type) {
    case 'start':
      return 'start';
    case 'phase':
      if (ev.index === 0) return null;
      if (ev.phase === 'teleop') return 'teleopStart';
      if (ev.phase === 'transition') return 'autoEnd';
      return null;
    case 'cue':
      return toneName(ev.cue.tone);
    case 'end':
      return ev.aborted ? null : 'end';
    default:
      return null;
  }
}

// ------------------------------------------------------------------------------------------------ settings

/** App setting: {on: boolean, volume: 0..1}. */
export const TONES_SETTING_KEY = 'practice.tones';

export interface ToneSettings {
  on: boolean;
  /** 0..1. */
  volume: number;
}

export const TONE_DEFAULTS: ToneSettings = Object.freeze({ on: false, volume: 0.6 });

/** A stored value as settings: off unless `on` is exactly true; volume clamped to 0..1. */
export function normalizeToneSettings(v: unknown): ToneSettings {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const vol = typeof o.volume === 'number' && Number.isFinite(o.volume) ? Math.min(1, Math.max(0, o.volume)) : TONE_DEFAULTS.volume;
  return { on: o.on === true, volume: vol };
}

/** The tone settings now (outside React). */
export function getToneSettings(): ToneSettings {
  return normalizeToneSettings(peekAppSetting(TONES_SETTING_KEY));
}

/** Saves tone settings (a patch over the current ones). Call `prepareTones()` from the same click when turning them on. */
export function setToneSettings(patch: Partial<ToneSettings>): Promise<void> {
  return setAppSetting(TONES_SETTING_KEY, normalizeToneSettings({ ...getToneSettings(), ...patch }));
}

/** React hook: the tone settings and a setter. */
export function useToneSettings(): [ToneSettings, (patch: Partial<ToneSettings>) => void] {
  const [raw] = useAppSetting<unknown>(TONES_SETTING_KEY, undefined);
  const value = normalizeToneSettings(raw);
  return [value, (patch) => void setToneSettings(patch)];
}

// ------------------------------------------------------------------------------------------------ audio

type AudioCtor = typeof AudioContext;
let ctx: AudioContext | null = null;

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/**
 * Creates (or resumes) the AudioContext.  Call it from a click: the Start button or the tones switch.  Does nothing
 * while tones are off, so a click never opens audio the user did not ask for.  Returns whether audio is ready.
 */
export function prepareTones(force = false): boolean {
  if (!force && !getToneSettings().on) return false;
  try {
    if (!ctx) {
      const C = audioCtor();
      if (!C) return false;
      ctx = new C();
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return true;
  } catch {
    ctx = null;
    return false;
  }
}

/**
 * Plays a tone now when tones are on and a click has made the AudioContext (`prepareTones()`).  It never makes the
 * context itself, because a clock event is not a user gesture.  Returns false when nothing played (off, no audio yet,
 * or an error).
 */
export function playTone(name: ToneName): boolean {
  const settings = getToneSettings();
  if (!settings.on || settings.volume <= 0) return false;
  const c = ctx;
  if (!c) return false;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined);
    const t0 = c.currentTime + 0.02;
    // A gentle peak: the tones are a courtesy, never louder than the user's system volume allows.
    const peak = 0.25 * settings.volume;
    for (const n of toneNotes(name)) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = n.wave;
      osc.frequency.setValueAtTime(n.hz, t0 + n.at);
      if (n.toHz) osc.frequency.linearRampToValueAtTime(n.toHz, t0 + n.at + n.dur);
      // Short attack and release, so a note never clicks.
      gain.gain.setValueAtTime(0, t0 + n.at);
      gain.gain.linearRampToValueAtTime(peak, t0 + n.at + 0.015);
      gain.gain.setValueAtTime(peak, t0 + n.at + Math.max(0.016, n.dur - 0.06));
      gain.gain.linearRampToValueAtTime(0, t0 + n.at + n.dur);
      osc.connect(gain).connect(c.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + n.dur + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

/** Plays the tone of a clock event, if it has one. */
export function playEventTone(ev: ClockEvent): boolean {
  const name = toneForEvent(ev);
  return name ? playTone(name) : false;
}
