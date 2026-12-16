// Sounds and spoken steps for tests and tunes (SOLO-TESTING-SPEC §2.9).  Each event has its own rhythm as well as its own
// pitch, and a cue never carries information alone: the run view always shows the same thing in words.  Sounds are on
// by default for tests (the `tests.run` setting, separate from the Practice page's `practice.tones`); "Say the steps out
// loud" (off by default) speaks a fixed phrase per event and falls back to the tones when no voice is installed.
// The AudioContext is created only from a click (prepareCues() on Start), never at import.  practice/tones.ts is not
// used or changed.  The tables are pure; node tests load this file directly.

export const CUE_NAMES = ['tick', 'tickLast', 'go', 'push', 'done', 'piece', 'stopped', 'fault'] as const;
export type CueName = (typeof CUE_NAMES)[number];

export interface CueNote {
  hz: number;
  /** Start and length in seconds from the cue's start. */
  at: number;
  dur: number;
  wave: OscillatorType;
  toHz?: number;
}

const CUES: Record<CueName, readonly CueNote[]> = {
  // A short tick each countdown second.
  tick: [{ hz: 660, at: 0, dur: 0.08, wave: 'square' }],
  // A higher, longer tick on the last second.
  tickLast: [{ hz: 880, at: 0, dur: 0.18, wave: 'square' }],
  // Go: two rising notes.
  go: [
    { hz: 784, at: 0, dur: 0.12, wave: 'triangle' },
    { hz: 1175, at: 0.14, dur: 0.3, wave: 'triangle' },
  ],
  // A push was detected: one very short high blip.
  push: [{ hz: 1568, at: 0, dur: 0.05, wave: 'sine' }],
  // Done: a soft two-note chime.
  done: [
    { hz: 1047, at: 0, dur: 0.4, wave: 'sine' },
    { hz: 1319, at: 0.15, dur: 0.5, wave: 'sine' },
  ],
  // One counted piece: one rising blip.
  piece: [{ hz: 1175, at: 0, dur: 0.12, wave: 'sine', toHz: 1568 }],
  // Stopped: one falling note.
  stopped: [{ hz: 660, at: 0, dur: 0.35, wave: 'triangle', toHz: 330 }],
  // A fault or a limit: three low pulses.
  fault: [
    { hz: 330, at: 0, dur: 0.12, wave: 'square' },
    { hz: 330, at: 0.2, dur: 0.12, wave: 'square' },
    { hz: 330, at: 0.4, dur: 0.12, wave: 'square' },
  ],
};

export function cueNotes(name: CueName): readonly CueNote[] {
  return CUES[name] ?? CUES.tick;
}

/** The rhythm of a cue (note starts and lengths, no pitch): every cue has its own. */
export function cueRhythm(name: CueName): string {
  return cueNotes(name)
    .map((n) => `${n.at.toFixed(2)}+${n.dur.toFixed(2)}${n.toHz ? (n.toHz > n.hz ? 'u' : 'd') : ''}`)
    .join(' ');
}

/** The fixed phrases "Say the steps out loud" speaks (copy-linted like every other line). */
export const CUE_PHRASES: Record<CueName, string> = {
  tick: '',
  tickLast: '',
  go: 'Running.',
  push: 'Push detected.',
  done: 'Done.',
  piece: '',
  stopped: 'Stopped.',
  fault: 'Fault. Walk to the laptop.',
};

/** The countdown number spoken each second. */
export const COUNT_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'] as const;

/** The phrase for a cue (the countdown number for a tick), or '' for none. */
export function cuePhrase(name: CueName, secondsLeft?: number): string {
  if ((name === 'tick' || name === 'tickLast') && secondsLeft != null) return COUNT_WORDS[secondsLeft] ?? '';
  return CUE_PHRASES[name];
}

// ------------------------------------------------------------------------------------------------ player

export interface CueSettings {
  sounds: boolean;
  volume: number;
  voice: boolean;
}

type AudioCtor = typeof AudioContext;
let ctx: AudioContext | null = null;

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Creates (or resumes) the AudioContext.  Call it from the click or key that starts a run.  Returns whether audio is ready. */
export function prepareCues(s: CueSettings): boolean {
  if (!s.sounds && !s.voice) return false;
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

function tone(name: CueName, volume: number): boolean {
  const c = ctx;
  if (!c || volume <= 0) return false;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined);
    const t0 = c.currentTime + 0.02;
    const peak = 0.3 * Math.min(1, Math.max(0, volume));
    for (const n of cueNotes(name)) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = n.wave;
      osc.frequency.setValueAtTime(n.hz, t0 + n.at);
      if (n.toHz) osc.frequency.linearRampToValueAtTime(n.toHz, t0 + n.at + n.dur);
      gain.gain.setValueAtTime(0, t0 + n.at);
      gain.gain.linearRampToValueAtTime(peak, t0 + n.at + 0.01);
      gain.gain.setValueAtTime(peak, t0 + n.at + Math.max(0.011, n.dur - 0.03));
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

function speak(text: string, volume: number): boolean {
  if (!text || typeof window === 'undefined') return false;
  const synth = (window as unknown as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  const U = (window as unknown as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }).SpeechSynthesisUtterance;
  if (!synth || !U) return false;
  try {
    if (!synth.getVoices().length) return false;
    const u = new U(text);
    u.volume = Math.min(1, Math.max(0, volume));
    u.rate = 1.05;
    synth.cancel();
    synth.speak(u);
    return true;
  } catch {
    return false;
  }
}

/** Plays a cue with the given settings: the spoken phrase when voice is on and a voice exists, else (or also) the tone. */
export function playCue(name: CueName, s: CueSettings, secondsLeft?: number): boolean {
  let spoke = false;
  if (s.voice) spoke = speak(cuePhrase(name, secondsLeft), s.volume);
  if (s.sounds || (s.voice && !spoke)) return tone(name, s.volume) || spoke;
  return spoke;
}
