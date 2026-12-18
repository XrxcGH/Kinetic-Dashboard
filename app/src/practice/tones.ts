// Practice match sounds at run time (practice-real plan, decision 2): Kinetic's own look-alike tones made with Web
// Audio, spoken lines through the system's speech voice (Web Speech API), and the team's own files.  What plays when is
// practice/soundCues.ts; practice/matchRuntime.ts calls `playMoment` at each moment.  No FIRST audio is shipped or
// referenced.
//
//   On by default  The app setting `practice.sounds` ({on, volume, custom}); the Practice page has the Sounds switch
//                  (off mutes everything), the volume, and Sound files.  The old `practice.tones` gives only its volume
//                  (soundCues.ts `normalizeSoundSettings`).
//   User gesture   The AudioContext is created only from a click or a key press (`prepareSounds()`: the Practice page's
//                  buttons, the Sounds switch, and the first gesture in the app while sounds are on), never at import
//                  and never from a clock event.
//   Speech         A local (offline) system voice, English first.  With no local voice, or no Web Speech API, a spoken
//                  line plays a short tone of Kinetic's instead (`pip` for a number, `attention` for the "Drivers"
//                  line), so a laptop without voices still hears every cue.
//   Own files      practice/soundFiles.ts registers the reader (`setCustomSoundReader`); the decoded files are kept
//                  here.  A file that cannot be read or decoded plays Kinetic's sound instead.
//   OS settings    Sounds go through the system's audio output, so the OS volume and mute apply.  Sounds never carry
//                  information alone: every moment also has words on screen (soundCues.ts `captionAt`).
//
// The note tables (`toneNotes`) are pure, so node tests can check them.
import { peekAppSetting, setAppSetting, useAppSetting } from '../lib/appSettings';
import {
  LEGACY_TONES_KEY,
  SOUND_SLOT_IDS,
  SOUNDS_SETTING_KEY,
  TONE_NAMES,
  momentSource,
  normalizeSoundSettings,
  toneName,
  type SoundMoment,
  type SoundSettings,
  type SoundSlot,
  type ToneName,
} from './soundCues';

export { TONE_NAMES, toneName, type ToneName };

// ------------------------------------------------------------------------------------------------ pure tables

/** One note: frequency (Hz), start and length (s from the tone's start), wave, an optional glide, and a level (0..1). */
export interface ToneNote {
  hz: number;
  at: number;
  dur: number;
  wave: OscillatorType;
  toHz?: number;
  /** Relative level (default 1); harsh waves play softer. */
  level?: number;
}

const NOTES: Record<ToneName, readonly ToneNote[]> = {
  // A rising call: the match starts.
  charge: [
    { hz: 392, at: 0, dur: 0.14, wave: 'triangle' },
    { hz: 523, at: 0.16, dur: 0.14, wave: 'triangle' },
    { hz: 659, at: 0.32, dur: 0.14, wave: 'triangle' },
    { hz: 784, at: 0.48, dur: 0.3, wave: 'triangle' },
    { hz: 659, at: 0.82, dur: 0.14, wave: 'triangle' },
    { hz: 784, at: 0.98, dur: 0.5, wave: 'triangle' },
  ],
  // A low, rough buzz: AUTO is over, or the match is over.
  buzzer: [
    { hz: 175, at: 0, dur: 1.2, wave: 'sawtooth', level: 0.55 },
    { hz: 181, at: 0, dur: 1.2, wave: 'square', level: 0.35 },
  ],
  // Quick alternating bells: TELEOP starts.
  bells: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ hz: i % 2 ? 1568 : 1319, at: i * 0.1, dur: 0.24, wave: 'sine' as OscillatorType })),
  // A short rising whistle, twice.
  whistle: [
    { hz: 1400, at: 0, dur: 0.22, wave: 'sine', toHz: 1800 },
    { hz: 1400, at: 0.28, dur: 0.3, wave: 'sine', toHz: 1800 },
  ],
  // A soft two-note bell.
  chime: [
    { hz: 1047, at: 0, dur: 0.45, wave: 'sine' },
    { hz: 1319, at: 0.12, dur: 0.55, wave: 'sine' },
  ],
  cue: [{ hz: 988, at: 0, dur: 0.22, wave: 'triangle' }],
  // A short beep: a spoken number when no voice is installed.
  pip: [{ hz: 880, at: 0, dur: 0.14, wave: 'sine' }],
  // Two notes up: the spoken "Drivers" line when no voice is installed.
  attention: [
    { hz: 660, at: 0, dur: 0.2, wave: 'triangle' },
    { hz: 880, at: 0.24, dur: 0.36, wave: 'triangle' },
  ],
};

/** The notes of a tone. */
export function toneNotes(name: ToneName): readonly ToneNote[] {
  return NOTES[name] ?? NOTES.cue;
}

/** Length of a tone in seconds. */
export function toneLength(name: ToneName): number {
  return toneNotes(name).reduce((m, n) => Math.max(m, n.at + n.dur), 0);
}

/** The tone that stands in for a spoken line when no voice is installed. */
export function fallbackTone(m: Pick<SoundMoment, 'slot'>): ToneName {
  return m.slot === 'pickUp' ? 'attention' : 'pip';
}

// ------------------------------------------------------------------------------------------------ settings

/** The sound settings now (outside React). */
export function getSoundSettings(): SoundSettings {
  return normalizeSoundSettings(peekAppSetting(SOUNDS_SETTING_KEY), peekAppSetting(LEGACY_TONES_KEY));
}

/** Saves sound settings (a patch over the current ones). Call `prepareSounds()` from the same click when turning them on. */
export function setSoundSettings(patch: Partial<SoundSettings>): Promise<void> {
  const next = normalizeSoundSettings({ ...getSoundSettings(), ...patch });
  const p = setAppSetting(SOUNDS_SETTING_KEY, next);
  if (patch.custom) void p.then(() => reloadCustomSounds());
  return p;
}

/** React hook: the sound settings and a setter. */
export function useSoundSettings(): [SoundSettings, (patch: Partial<SoundSettings>) => void] {
  const [raw] = useAppSetting<unknown>(SOUNDS_SETTING_KEY, undefined);
  const [legacy] = useAppSetting<unknown>(LEGACY_TONES_KEY, undefined);
  return [normalizeSoundSettings(raw, legacy), (patch) => void setSoundSettings(patch)];
}

// ------------------------------------------------------------------------------------------------ audio

type AudioCtor = typeof AudioContext;
let ctx: AudioContext | null = null;

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** The AudioContext exists and runs (a gesture made it and let it start). */
export function soundContextReady(): boolean {
  return !!ctx && ctx.state === 'running';
}

/**
 * Creates (or resumes) the AudioContext and gets the speech voices ready.  Call it from a click or a key press.  Does
 * nothing while sounds are off (unless `force`), so a click never opens audio the user did not ask for.  Returns
 * whether audio is ready.
 */
export function prepareSounds(force = false): boolean {
  if (!force && !getSoundSettings().on) return false;
  warmVoices();
  try {
    if (!ctx) {
      const C = audioCtor();
      if (!C) return false;
      ctx = new C();
      void reloadCustomSounds();
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return true;
  } catch {
    ctx = null;
    return false;
  }
}

/**
 * Plays a Kinetic tone now when sounds are on and a click has made the AudioContext.  It never makes the context
 * itself.  Returns false when nothing played (off, no audio yet, or an error).
 */
export function playTone(name: ToneName, settings: SoundSettings = getSoundSettings()): boolean {
  if (!settings.on || settings.volume <= 0) return false;
  const c = ctx;
  if (!c) return false;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined);
    const t0 = c.currentTime + 0.02;
    // A moderate peak: loud enough across a practice field, never louder than the system volume allows.
    const peak = 0.3 * settings.volume;
    for (const n of toneNotes(name)) {
      const level = peak * (n.level ?? 1);
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = n.wave;
      osc.frequency.setValueAtTime(n.hz, t0 + n.at);
      if (n.toHz) osc.frequency.linearRampToValueAtTime(n.toHz, t0 + n.at + n.dur);
      // Short attack and release, so a note never clicks.
      gain.gain.setValueAtTime(0, t0 + n.at);
      gain.gain.linearRampToValueAtTime(level, t0 + n.at + 0.015);
      gain.gain.setValueAtTime(level, t0 + n.at + Math.max(0.016, n.dur - 0.06));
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

// ------------------------------------------------------------------------------------------------ speech

type Synth = Pick<SpeechSynthesis, 'speak' | 'cancel' | 'getVoices'> & { addEventListener?: SpeechSynthesis['addEventListener'] };
let voice: SpeechSynthesisVoice | null = null;
let voicesWatched = false;

function synth(): Synth | null {
  const s = (globalThis as { speechSynthesis?: Synth }).speechSynthesis;
  return s && typeof s.speak === 'function' && typeof s.getVoices === 'function' ? s : null;
}

/** The index of a local (offline) voice, English first; -1 when the system has none. */
export function pickVoice(voices: readonly Pick<SpeechSynthesisVoice, 'lang' | 'localService'>[]): number {
  const local = voices.map((v, i) => ({ v, i })).filter((x) => x.v.localService);
  const en = local.find((x) => /^en([-_]|$)/i.test(x.v.lang ?? ''));
  return (en ?? local[0])?.i ?? -1;
}

function warmVoices(): void {
  const s = synth();
  if (!s) return;
  const refresh = () => {
    try {
      const vs = s.getVoices() ?? [];
      const i = pickVoice(vs);
      voice = i >= 0 ? vs[i] : null;
    } catch {
      voice = null;
    }
  };
  refresh();
  if (!voicesWatched && s.addEventListener) {
    voicesWatched = true;
    s.addEventListener('voiceschanged', refresh);
  }
}

/** A local speech voice is ready (else spoken lines play a tone). */
export function speechReady(): boolean {
  if (!voice) warmVoices();
  return !!voice && !!synth();
}

/** Says `text` with the local voice; `interrupt` drops a line still being said (the countdown keeps its beat). */
export function speak(text: string, settings: SoundSettings = getSoundSettings(), interrupt = false): boolean {
  if (!settings.on || settings.volume <= 0 || !speechReady()) return false;
  const s = synth();
  const U = (globalThis as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }).SpeechSynthesisUtterance;
  if (!s || !U || !voice) return false;
  try {
    if (interrupt) s.cancel();
    const u = new U(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.volume = settings.volume;
    u.rate = 1.05;
    s.speak(u);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------------------ the team's own files

type Reader = (file: string) => Promise<Uint8Array>;
let reader: Reader | null = null;
const buffers = new Map<SoundSlot, { file: string; buffer: AudioBuffer }>();
let loading: Promise<void> = Promise.resolve();

/** practice/soundFiles.ts registers how to read a copied file (the desktop app's file bridge). */
export function setCustomSoundReader(fn: Reader | null): void {
  reader = fn;
  void reloadCustomSounds();
}

/** Decodes bytes with the app's AudioContext (null without one, or when the bytes are not audio). */
export async function decodeSound(bytes: Uint8Array): Promise<AudioBuffer | null> {
  const c = ctx;
  if (!c) return null;
  try {
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return await c.decodeAudioData(copy);
  } catch {
    return null;
  }
}

/** Loads (again) the team's files of the current settings; a file that fails is left out (Kinetic's sound plays). */
export function reloadCustomSounds(): Promise<void> {
  const run = async () => {
    const { custom } = getSoundSettings();
    for (const slot of SOUND_SLOT_IDS) {
      const want = custom[slot];
      if (!want) {
        buffers.delete(slot);
        continue;
      }
      if (buffers.get(slot)?.file === want.file || !reader || !ctx) continue;
      try {
        const buffer = await decodeSound(await reader(want.file));
        if (buffer) buffers.set(slot, { file: want.file, buffer });
        else buffers.delete(slot);
      } catch {
        buffers.delete(slot);
      }
    }
  };
  loading = loading.then(run, run);
  return loading;
}

/** The team's file for a slot is loaded and plays. */
export function customReady(slot: SoundSlot, settings: SoundSettings = getSoundSettings()): boolean {
  const want = settings.custom[slot];
  return !!want && buffers.get(slot)?.file === want.file;
}

function playBuffer(buffer: AudioBuffer, settings: SoundSettings): boolean {
  const c = ctx;
  if (!c || !settings.on || settings.volume <= 0) return false;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined);
    const src = c.createBufferSource();
    const gain = c.createGain();
    src.buffer = buffer;
    gain.gain.value = settings.volume;
    src.connect(gain).connect(c.destination);
    src.start();
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------------------ moments

/**
 * Plays one moment: the team's file (once per run of its slot), else Kinetic's tone, else the spoken line (or its
 * tone when no voice is installed).  Returns false when nothing played.
 */
export function playMoment(m: SoundMoment, settings: SoundSettings = getSoundSettings()): boolean {
  if (!settings.on || settings.volume <= 0) return false;
  const own = customReady(m.slot, settings) ? momentSource(m, settings) : 'kinetic';
  if (own === 'none') return false;
  if (own === 'custom') {
    const b = buffers.get(m.slot);
    if (b && playBuffer(b.buffer, settings)) return true;
  }
  if (m.tone) return playTone(m.tone, settings);
  if (m.say && speak(m.say, settings, m.slot === 'countdown')) return true;
  return playTone(fallbackTone(m), settings);
}

/** Plays a slot once, for the Sound files list's Play button: the team's file, else `sample` (Kinetic's sound). */
export function previewSlot(slot: SoundSlot, sample: SoundMoment | null): boolean {
  const settings = getSoundSettings();
  const loud = { ...settings, on: true, volume: settings.volume > 0 ? settings.volume : 0.6 };
  const b = buffers.get(slot);
  if (b && customReady(slot, settings)) return playBuffer(b.buffer, loud);
  return sample ? playMoment({ ...sample, first: true }, { ...loud, custom: {} }) : false;
}
