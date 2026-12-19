// Practice match sounds at run time (practice-real plan, decision 2; FIVE-FEATURES decisions 5): the official FIRST
// match sounds from FTC Live and Kinetic's own recorded sounds and voice (practice/bundledSoundData.ts), Kinetic's
// look-alike tones made with Web Audio and the system's speech voice (Web Speech API) as the fallbacks, and the team's
// own files.  What plays when is practice/soundCues.ts; practice/clockStore.ts calls `playMoment` at each moment.
//
//   Order      The team's file for the slot, else FIRST's recording, else Kinetic's recording, else the tone or the
//              system voice, else a beep.
//   Recorded   FIRST's match sounds, five spoken lines of Kinetic's (Kokoro-82M, voice "af_bella", rendered offline),
//              and Kinetic-made effects, decoded once the AudioContext exists.  A recording that cannot be decoded
//              leaves the tones and the system voice.
//   FIRST      As in FTC Live, a FIRST sound stops the FIRST sound still playing before it, except the AUTO charge,
//              which plays over the end of the countdown.  A moment inside a FIRST sound that still plays (the "2" of
//              its 3-2-1), or that played to its end just before a late moment, plays nothing more.
//   Level      Everything made here goes through one limiter (`LIMITER`), so loud overlaps never clip; tones peak at
//              `TONE_PEAK` of the volume.  `stopSounds()` cuts every sound (Abort, Test sounds).
//   Status     `useSoundStatus()` for the status line under the Sounds switch (soundCues.ts `soundStatusText`).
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
import { useSyncExternalStore } from 'react';
import {
  BUNDLED_SOUND_IDS,
  LEGACY_TONES_KEY,
  PICK_UP_LINE,
  SOUND_FRESH_S,
  SOUND_SLOT_IDS,
  SOUNDS_SETTING_KEY,
  TONE_NAMES,
  bundledSoundFor,
  momentSource,
  normalizeSoundSettings,
  toneName,
  type BundledSoundId,
  type FirstSoundId,
  type SoundMoment,
  type SoundSettings,
  type SoundSlot,
  type SoundStatus,
  type ToneName,
} from './soundCues';
import { BUNDLED_SOUND_DATA } from './bundledSoundData';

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
  // Three falling notes: a running match was aborted.
  abort: [
    { hz: 311, at: 0, dur: 0.22, wave: 'square', level: 0.45 },
    { hz: 262, at: 0.28, dur: 0.22, wave: 'square', level: 0.45 },
    { hz: 208, at: 0.56, dur: 0.42, wave: 'square', level: 0.45 },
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
  if (patch.on === false) stopSounds();
  void p.then(notifyStatus);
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

/** A tone's loudest note, as a share of the volume (the limiter catches overlapping notes). */
export const TONE_PEAK = 0.5;
/** The limiter every sound made here goes through: a fast, hard compressor just under full scale. */
export const LIMITER = Object.freeze({ thresholdDb: -3, kneeDb: 2, ratio: 20, attackS: 0.003, releaseS: 0.25 });

let bus: AudioNode | null = null;
/** Where every sound connects: the limiter (made once per context), or the output when the browser has none. */
function output(c: AudioContext): AudioNode {
  if (bus) return bus;
  if (typeof c.createDynamicsCompressor !== 'function') return c.destination;
  try {
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = LIMITER.thresholdDb;
    lim.knee.value = LIMITER.kneeDb;
    lim.ratio.value = LIMITER.ratio;
    lim.attack.value = LIMITER.attackS;
    lim.release.value = LIMITER.releaseS;
    lim.connect(c.destination);
    bus = lim;
  } catch {
    return c.destination;
  }
  return bus;
}

/** Every source that may still sound, so Abort and Test sounds can cut them. */
const live = new Set<AudioScheduledSourceNode>();
let voiceNode: AudioScheduledSourceNode | null = null;
/** The FIRST sounds that may still sound, by node. */
const fieldNodes = new Map<AudioScheduledSourceNode, FirstSoundId>();
/**
 * The FIRST sound that last played to its end, and when (AudioContext time).  A moment inside it that comes a little
 * late (a busy or hidden window's slow timer) still counts as inside it, so its word is not said a second time.
 */
let fieldEnded: { id: FirstSoundId; at: number } | null = null;
let testTimer: ReturnType<typeof setTimeout> | null = null;

function track(node: AudioScheduledSourceNode): void {
  live.add(node);
  node.onended = () => {
    live.delete(node);
    const id = fieldNodes.get(node);
    if (id) fieldEnded = { id, at: ctx?.currentTime ?? 0 };
    fieldNodes.delete(node);
    if (voiceNode === node) voiceNode = null;
  };
}

/** FIRST's sound `id` is still playing, or played to its end within SOUND_FRESH_S (a late moment inside it). */
function fieldPlaying(id: FirstSoundId): boolean {
  for (const [node, playing] of fieldNodes) if (playing === id && live.has(node)) return true;
  return !!ctx && fieldEnded?.id === id && ctx.currentTime - fieldEnded.at <= SOUND_FRESH_S;
}

/** Stops the FIRST sounds still playing (FTC Live lets one match sound play at a time). */
function cutField(): void {
  for (const node of Array.from(fieldNodes.keys())) {
    try {
      node.stop();
    } catch {
      /* already over */
    }
    live.delete(node);
  }
  fieldNodes.clear();
  fieldEnded = null;
}

/** Stops every sound now: Kinetic's, the team's files, a spoken line, and a Test sounds run. */
export function stopSounds(): void {
  if (testTimer != null) clearTimeout(testTimer);
  testTimer = null;
  for (const n of Array.from(live)) {
    try {
      n.stop();
    } catch {
      /* already stopped */
    }
  }
  live.clear();
  fieldNodes.clear();
  fieldEnded = null;
  voiceNode = null;
  try {
    synth()?.cancel();
  } catch {
    /* no speech */
  }
}

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** The AudioContext exists and runs (a gesture made it and let it start). */
export function soundContextReady(): boolean {
  return !!ctx && ctx.state === 'running';
}

// ------------------------------------------------------------------------------------------------ status

const statusListeners = new Set<() => void>();
let statusSnap: SoundStatus | null = null;

function notifyStatus(): void {
  statusSnap = null;
  for (const l of Array.from(statusListeners)) l();
}

/** The sound status now (for the status line); the same object until something changes. */
export function soundStatus(): SoundStatus {
  const on = getSoundSettings().on;
  if (statusSnap && statusSnap.on === on) return statusSnap;
  statusSnap = {
    on,
    audio: !audioCtor() ? 'unsupported' : soundContextReady() ? 'ready' : 'none',
    recorded: recordedState,
    voice: speechReady(),
  };
  return statusSnap;
}

function subscribeStatus(l: () => void): () => void {
  statusListeners.add(l);
  return () => {
    statusListeners.delete(l);
  };
}

/** React hook: the sound status, updated when audio starts, the recordings load, or Sounds is switched. */
export function useSoundStatus(): SoundStatus {
  useSoundSettings(); // the Sounds switch is an app setting: a change re-renders, and soundStatus() sees it
  return useSyncExternalStore(subscribeStatus, soundStatus, soundStatus);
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
      bus = null;
      const made = ctx;
      try {
        made.onstatechange = () => notifyStatus();
      } catch {
        /* no state events: the status updates on the next change */
      }
      void reloadCustomSounds();
      void loadBundledSounds();
    }
    if (ctx.state === 'suspended') void ctx.resume().then(notifyStatus, () => undefined);
    notifyStatus();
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
export function playTone(name: ToneName, settings: SoundSettings = getSoundSettings(), delayS = 0): boolean {
  if (!settings.on || settings.volume <= 0) return false;
  const c = ctx;
  if (!c) return false;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined);
    const t0 = c.currentTime + 0.02 + Math.max(0, delayS);
    // Loud enough across a practice field; the limiter keeps overlapping notes from clipping.
    const peak = TONE_PEAK * settings.volume;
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
      osc.connect(gain).connect(output(c));
      track(osc);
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
    s.addEventListener('voiceschanged', () => {
      refresh();
      notifyStatus();
    });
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

function playBuffer(buffer: AudioBuffer, settings: SoundSettings, delayS = 0, voice = false, field: FirstSoundId | null = null, fromS = 0): boolean {
  const c = ctx;
  if (!c || !settings.on || settings.volume <= 0) return false;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined);
    const src = c.createBufferSource();
    const gain = c.createGain();
    src.buffer = buffer;
    gain.gain.value = settings.volume;
    src.connect(gain).connect(output(c));
    track(src);
    if (voice) voiceNode = src;
    if (field) fieldNodes.set(src, field);
    const when = delayS > 0 ? c.currentTime + delayS : 0;
    if (fromS > 0) src.start(when, fromS);
    else src.start(when);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------------------ Kinetic's recordings

const recorded = new Map<BundledSoundId, AudioBuffer>();
let recordedState: SoundStatus['recorded'] = 'idle';
let recordedLoad: Promise<boolean> | null = null;

/** Base64 to bytes (atob is in every browser and in node). */
function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Decodes Kinetic's recorded sounds with the app's AudioContext (once; again after a failure).  Resolves true when
 * every recording is ready; false without a context, or when one could not be decoded (the tones play instead).
 */
export function loadBundledSounds(): Promise<boolean> {
  if (recordedState === 'ready') return Promise.resolve(true);
  if (recordedLoad) return recordedLoad;
  if (!ctx) return Promise.resolve(false);
  recordedState = 'loading';
  notifyStatus();
  const run = async () => {
    let ok = true;
    for (const id of BUNDLED_SOUND_IDS) {
      if (recorded.has(id)) continue;
      const buffer = await decodeSound(base64Bytes(BUNDLED_SOUND_DATA[id].mp3));
      if (buffer) recorded.set(id, buffer);
      else ok = false;
    }
    recordedState = ok ? 'ready' : 'failed';
    recordedLoad = null;
    notifyStatus();
    return ok;
  };
  recordedLoad = run();
  return recordedLoad;
}

/** The recording of a moment when it is decoded (every recording, or none: never a mix of recorded and tones). */
function recordingFor(m: Pick<SoundMoment, 'tone' | 'say' | 'firstSound'>): AudioBuffer | null {
  if (recordedState !== 'ready') return null;
  const id = bundledSoundFor(m);
  return id ? recorded.get(id) ?? null : null;
}

// ------------------------------------------------------------------------------------------------ moments

/**
 * Plays one moment: the team's file (once per run of its slot), else FIRST's recording (on time, from `firstFromS`),
 * else Kinetic's recording, else Kinetic's tone, else the spoken line through the system voice (or its tone when no
 * voice is installed).  A moment inside a FIRST sound that still plays plays nothing, and so does a FIRST-only moment
 * (FIRST's countdown lead-in) when FIRST's recording cannot play.  A countdown number cuts the
 * spoken line still playing, so the countdown keeps its beat.  Returns false when nothing played.
 */
export function playMoment(m: SoundMoment, settings: SoundSettings = getSoundSettings()): boolean {
  if (!settings.on || settings.volume <= 0) return false;
  const delayS = Math.max(0, m.delayS ?? 0);
  const own = customReady(m.slot, settings) ? momentSource(m, settings) : 'kinetic';
  if (own === 'none') return false;
  if (own === 'custom') {
    const b = buffers.get(m.slot);
    if (b && playBuffer(b.buffer, settings, delayS)) return true;
  }
  if (m.insideFirst && fieldPlaying(m.insideFirst)) return false;
  const rec = recordingFor(m);
  if (rec) {
    const field = m.firstSound ?? null;
    if (field && m.slot !== 'autoStart') cutField();
    if (m.say && m.slot === 'countdown' && voiceNode) {
      try {
        voiceNode.stop();
      } catch {
        /* already over */
      }
    }
    if (field ? playBuffer(rec, settings, 0, false, field, Math.max(0, m.firstFromS ?? 0)) : playBuffer(rec, settings, delayS, !!m.say)) return true;
  }
  if (m.firstOnly) return false;
  if (m.tone) return playTone(m.tone, settings, delayS);
  if (m.say && speak(m.say, settings, m.slot === 'countdown')) return true;
  return playTone(fallbackTone(m), settings, delayS);
}

/** Settings that always sound, for Play and Test sounds: on, at the set volume (or 60% when it is 0). */
function audible(settings: SoundSettings): SoundSettings {
  return { ...settings, on: true, volume: settings.volume > 0 ? settings.volume : 0.6 };
}

/**
 * Plays a slot once, for the Sound files list's Play button: the team's file, else `sample` (the default sound).  Waits
 * for Kinetic's recordings when they are still loading (the click that opened audio started them).
 */
export async function previewSlot(slot: SoundSlot, sample: SoundMoment | null): Promise<boolean> {
  await loadBundledSounds();
  const settings = getSoundSettings();
  const loud = audible(settings);
  const b = buffers.get(slot);
  stopSounds();
  if (b && customReady(slot, settings)) return playBuffer(b.buffer, loud);
  return sample ? playMoment({ ...sample, first: true, delayS: 0 }, { ...loud, custom: {} }) : false;
}

/** Seconds from the charge to the spoken line in Test sounds. */
export const TEST_GAP_S = 2;

/**
 * Test sounds: FIRST's AUTO charge, then FIRST's "Drivers, pick up your controllers", with the sounds the match would
 * play (the team's files included, and Kinetic's when FIRST's cannot play).  Call it from the click; it waits for the
 * recordings to load.
 */
export async function testSounds(): Promise<boolean> {
  if (!prepareSounds(true)) return false;
  await loadBundledSounds();
  stopSounds();
  const loud = audible(getSoundSettings());
  const first = playMoment({ atS: 0, slot: 'autoStart', tone: 'charge', say: null, caption: '', first: true, firstSound: 'first-charge' }, loud);
  testTimer = setTimeout(() => {
    testTimer = null;
    playMoment({ atS: 0, slot: 'pickUp', tone: null, say: PICK_UP_LINE, caption: '', first: true, firstSound: 'first-controllers' }, audible(getSoundSettings()));
  }, TEST_GAP_S * 1000);
  (testTimer as unknown as { unref?: () => void }).unref?.();
  return first;
}
