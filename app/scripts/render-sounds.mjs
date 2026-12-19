// Renders Kinetic's recorded practice match sounds (FIVE-FEATURES decisions 5): the sound effects are made here from
// scratch (additive synthesis, a small room reverb, and fades; no samples), the five spoken lines are cleaned up from
// WAV files rendered offline with Kokoro-82M (by hexgrad, Apache 2.0) and its "af_bella" voice, and every sound is
// encoded as a mono MP3 in src/assets/sounds/.  The app plays them through practice/bundledSoundData.ts, which this
// script also writes (the MP3 bytes as base64, so the sounds load the same in the desktop app's file:// page and in a
// browser, with no fetch).  None of Kinetic's own sounds uses or imitates FIRST audio sample for sample.
//
// The official FIRST Tech Challenge match sounds (FTC Live's audio folder, bundled with permission) are the default
// sounds of a practice match; Kinetic's own are the fallback.  `--first <dir>` converts FTC Live's FLAC files to MP3 as
// they are: no level change, no fade, and nothing trimmed (they have no digital silence at either end, and their quiet
// lead-ins are part of FTC Live's timing).
//
//   node scripts/render-sounds.mjs                     renders the effects and keeps the voice and FIRST MP3s there
//   node scripts/render-sounds.mjs --voice <dir>       also converts <dir>/{three,two,one,go,drivers}.wav
//   node scripts/render-sounds.mjs --first <dir>       also converts FTC Live's <dir>/<name>.flac (FIRST_SOUNDS)
//   node scripts/render-sounds.mjs --review <dir>      also copies every MP3 to <dir>, named by its moment
//   node scripts/render-sounds.mjs --data-only         rewrites bundledSoundData.ts from the MP3s that are there
//
// Needs ffmpeg with libmp3lame on the PATH (a developer tool only: the app never runs it).  Output is bit-exact for the
// same ffmpeg build, so a re-render that changes nothing leaves the files the same.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SOUNDS_DIR = path.join(APP, 'src', 'assets', 'sounds');
export const DATA_FILE = path.join(APP, 'src', 'practice', 'bundledSoundData.ts');

const SR = 44100;
/** No sound peaks above this (dBFS), leaving room for the MP3 encoder's overshoot. */
const PEAK_DB = -1.5;
/**
 * How loud each kind of sound is (RMS of its sounding part, dBFS), set by measuring loudness (EBU R128) so the field
 * sounds and the spoken lines sound about as loud as each other: the buzzer, charge, and abort; the bells; the whistle
 * (high, so it sounds louder at the same RMS); the spoken lines; and the soft information cues.
 */
const LOUD_DB = -14;
const BELL_DB = -15.5;
const WHISTLE_DB = -17;
const VOICE_DB = -12;
const SOFT_DB = -19;

/**
 * The official FIRST match sounds, in match order: the id (soundCues.ts FIRST_SOUND_IDS), the review file name, and
 * FTC Live's file.  FTC Live's results and unmute sounds are not match cues and are not bundled.
 */
export const FIRST_SOUNDS = [
  { id: 'first-countdown', review: 'first-01-countdown', flac: 'countdown.flac' },
  { id: 'first-charge', review: 'first-02-auto-start-charge', flac: 'charge.flac' },
  { id: 'first-endauto', review: 'first-03-auto-end', flac: 'endauto.flac' },
  { id: 'first-controllers', review: 'first-04-drivers-pick-up-your-controllers', flac: 'controllers.flac' },
  { id: 'first-3-2-1', review: 'first-05-teleop-3-2-1', flac: '3-2-1.flac' },
  { id: 'first-firebell', review: 'first-06-teleop-start-firebell', flac: 'firebell.flac' },
  { id: 'first-windchimes', review: 'first-07-mid-match-windchimes', flac: 'windchimes.flac' },
  { id: 'first-whistle', review: 'first-08-endgame-whistle', flac: 'whistle.flac' },
  { id: 'first-endmatch', review: 'first-09-match-end', flac: 'endmatch.flac' },
  { id: 'first-foghorn', review: 'first-10-match-aborted-foghorn', flac: 'foghorn.flac' },
];

/**
 * Every bundled sound of Kinetic's own, in listening order: its id (soundCues.ts KINETIC_SOUND_IDS), the review file
 * name (its moment), and, for a spoken line, the source WAV.
 */
export const SOUNDS = [
  { id: 'say-3', review: '01-countdown-3', voice: 'three.wav' },
  { id: 'say-2', review: '02-countdown-2', voice: 'two.wav' },
  { id: 'say-1', review: '03-countdown-1', voice: 'one.wav' },
  { id: 'say-go', review: '04-go', voice: 'go.wav' },
  { id: 'charge', review: '05-auto-start-charge' },
  { id: 'buzzer', review: '06-auto-end-and-match-end-buzzer' },
  { id: 'say-drivers', review: '07-drivers-pick-up-your-controllers', voice: 'drivers.wav' },
  { id: 'bells', review: '08-teleop-start-bells' },
  { id: 'chime', review: '09-season-cue-chime' },
  { id: 'whistle', review: '10-endgame-whistle' },
  { id: 'cue', review: '11-other-season-cue' },
  { id: 'abort', review: '12-match-aborted' },
];

// ------------------------------------------------------------------------------------------------ synthesis helpers

const TAU = Math.PI * 2;
const buffer = (seconds) => new Float32Array(Math.ceil(seconds * SR));

/** A linear attack, hold, and release envelope at time `t` of a note `dur` long. */
function adsr(t, dur, attack, release) {
  if (t < 0 || t > dur) return 0;
  if (t < attack) return t / attack;
  if (t > dur - release) return Math.max(0, (dur - t) / release);
  return 1;
}

/**
 * Adds a band-limited harmonic note to `out`: `freq(t)` in Hz (a glide or vibrato), `harm(n, t)` the level of harmonic
 * n, and `env(t)` the loudness.  Harmonics above 16 kHz are left out, so nothing aliases.
 */
function addNote(out, { at, dur, freq, harm, env, maxHarm = 40, gain = 1 }) {
  const start = Math.round(at * SR);
  const len = Math.round(dur * SR);
  const phases = new Float64Array(maxHarm + 1);
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SR;
    const f = freq(t);
    const e = env(t) * gain;
    if (e === 0) {
      for (let n = 1; n <= maxHarm; n++) phases[n] += (TAU * n * f) / SR;
      continue;
    }
    let s = 0;
    for (let n = 1; n <= maxHarm; n++) {
      phases[n] += (TAU * n * f) / SR;
      if (n * f > 16000) continue;
      const a = harm(n, t);
      if (a) s += a * Math.sin(phases[n]);
    }
    out[start + i] += s * e;
  }
}

/** Adds a struck bell: inharmonic partials, each with its own exponential decay. */
function addBell(out, { at, hz, partials, gain = 1, length = 1.2 }) {
  const start = Math.round(at * SR);
  const len = Math.round(length * SR);
  for (const p of partials) {
    const f = hz * p.ratio;
    if (f > 16000) continue;
    for (let i = 0; i < len && start + i < out.length; i++) {
      const t = i / SR;
      const attack = Math.min(1, t / 0.002);
      out[start + i] += gain * p.amp * attack * Math.exp(-t / p.decay) * Math.sin(TAU * f * t);
    }
  }
}

/** A small deterministic noise source (the same every render). */
function noise(seed) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) / 4294967296) * 2 - 1;
  };
}

/** A two-pole band-pass filter (RBJ), for breath noise. */
function bandpass(input, hz, q) {
  const w = (TAU * hz) / SR;
  const alpha = Math.sin(w) / (2 * q);
  const b0 = alpha;
  const b2 = -alpha;
  const a0 = 1 + alpha;
  const a1 = -2 * Math.cos(w);
  const a2 = 1 - alpha;
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = (b0 * x + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}

/** A small room (Schroeder: four damped combs and two all-passes), mixed in at `wet`. */
function room(input, wet, tailS = 0.35) {
  const out = new Float32Array(input.length + Math.round(tailS * SR));
  out.set(input);
  const combs = [1557, 1617, 1491, 1422].map((d) => ({ d: Math.round((d * SR) / 44100 / 1.6), buf: new Float32Array(Math.round((d * SR) / 44100 / 1.6)), i: 0, lp: 0 }));
  const alls = [225, 556].map((d) => ({ buf: new Float32Array(d), i: 0 }));
  const verb = new Float32Array(out.length);
  for (let n = 0; n < out.length; n++) {
    const x = n < input.length ? input[n] : 0;
    let s = 0;
    for (const c of combs) {
      const y = c.buf[c.i];
      c.lp = y * 0.6 + c.lp * 0.4;
      c.buf[c.i] = x + c.lp * 0.72;
      c.i = (c.i + 1) % c.d;
      s += y;
    }
    s /= combs.length;
    for (const a of alls) {
      const y = a.buf[a.i];
      const v = s + y * 0.5;
      a.buf[a.i] = v;
      a.i = (a.i + 1) % a.buf.length;
      s = y - v * 0.5;
    }
    verb[n] = s;
  }
  for (let n = 0; n < out.length; n++) out[n] += verb[n] * wet;
  return out;
}

/**
 * Short fades at both ends (no click), then the level: as loud as `rmsDb` (the RMS of the sounding part, so a long buzz
 * and a short bell sound alike).  The peak stays at or below PEAK_DB: by turning the whole sound down, or with `limit`
 * (the spoken lines) by a look-ahead limiter on the few loudest peaks.
 */
function finish(samples, rmsDb, { fadeIn = 0.004, fadeOut = 0.03, limit = false, rate = SR } = {}) {
  let out = Float32Array.from(samples);
  const fi = Math.round(fadeIn * rate);
  const fo = Math.round(fadeOut * rate);
  for (let i = 0; i < fi && i < out.length; i++) out[i] *= i / fi;
  for (let i = 0; i < fo && i < out.length; i++) out[out.length - 1 - i] *= i / fo;
  let peak = 0;
  let sum = 0;
  let loud = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  // The RMS of the sounding part only (above -40 dB of the peak), so a tail of silence does not count.
  for (const v of out) {
    if (Math.abs(v) < peak * 0.01) continue;
    sum += v * v;
    loud++;
  }
  if (peak <= 0 || !loud) return out;
  const ceiling = 10 ** (PEAK_DB / 20);
  const want = 10 ** (rmsDb / 20) / Math.sqrt(sum / loud);
  const gain = limit ? want : Math.min(ceiling / peak, want);
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  if (limit) out = lookAheadLimit(out, ceiling, rate);
  return out;
}

/** A look-ahead peak limiter: 3 ms ahead, 25 ms release, never above `ceiling`. */
function lookAheadLimit(samples, ceiling, rate) {
  const ahead = Math.max(1, Math.round(0.003 * rate));
  const rel = Math.exp(-1 / (0.025 * rate));
  const need = samples.map((v) => Math.min(1, ceiling / Math.max(Math.abs(v), 1e-9)));
  const out = new Float32Array(samples.length);
  let g = 1;
  for (let i = 0; i < samples.length; i++) {
    let target = 1;
    for (let j = i; j < Math.min(samples.length, i + ahead); j++) target = Math.min(target, need[j]);
    // Down at once to what the next 3 ms need (ramped over the look-ahead), back up slowly.
    g = target < g ? Math.max(target, g - (g - target) / Math.max(1, ahead / 2)) : rel * g + (1 - rel) * target;
    out[i] = Math.max(-ceiling, Math.min(ceiling, samples[i] * g));
  }
  return out;
}

/**
 * A gentle speech compressor, so the quieter words carry: an RMS detector (10 ms attack, 120 ms release), 2.5:1 above
 * -22 dB of the loudest RMS.  Smooth enough that it adds no distortion.
 */
function compressSpeech(samples, rate) {
  const att = Math.exp(-1 / (0.01 * rate));
  const rel = Math.exp(-1 / (0.12 * rate));
  const env = new Float32Array(samples.length);
  let e = 0;
  let top = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i] * samples[i];
    e = p > e ? att * e + (1 - att) * p : rel * e + (1 - rel) * p;
    env[i] = Math.sqrt(e);
    top = Math.max(top, env[i]);
  }
  const threshold = top * 10 ** (-22 / 20);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const g = env[i] > threshold ? (threshold * (env[i] / threshold) ** (1 / 2.5)) / env[i] : 1;
    out[i] = samples[i] * g;
  }
  return out;
}

/** Cuts the quiet end (below -50 dBFS of the peak), keeping `keepS` after the last sound. */
function trimEnd(samples, rate, keepS = 0.05) {
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const floor = peak * 10 ** (-50 / 20);
  let last = samples.length - 1;
  while (last > 0 && Math.abs(samples[last]) < floor) last--;
  return samples.slice(0, Math.min(samples.length, last + 1 + Math.round(keepS * rate)));
}

// ------------------------------------------------------------------------------------------------ the effects

/** A brass-like voice: bright on the attack, a slight vibrato on long notes. */
const brass = (dur) => ({
  harm: (n, t) => (1 / n) * Math.exp(-(n - 1) / (2.2 + 5 * Math.exp(-t / 0.08) + (dur > 0.25 ? 1.2 : 0))),
  env: (t) => adsr(t, dur, 0.022, 0.05) * (1 - 0.12 * Math.min(1, t / Math.max(dur, 0.01))),
});

const EFFECTS = {
  /** AUTO starts: a rising brass call (G4, C5, E5, G5, E5, G5), with a soft octave below. */
  charge() {
    const out = buffer(1.6);
    const notes = [
      [392, 0, 0.15],
      [523.25, 0.16, 0.15],
      [659.25, 0.32, 0.15],
      [783.99, 0.48, 0.32],
      [659.25, 0.82, 0.15],
      [783.99, 0.98, 0.55],
    ];
    for (const [hz, at, dur] of notes) {
      const vib = (t) => hz * (1 + (dur > 0.25 ? 0.004 * Math.sin(TAU * 5.5 * t) * Math.min(1, Math.max(0, (t - 0.12) / 0.1)) : 0));
      const b = brass(dur);
      addNote(out, { at, dur, freq: vib, harm: b.harm, env: b.env, maxHarm: 24 });
      addNote(out, { at, dur, freq: (t) => vib(t) / 2, harm: b.harm, env: b.env, maxHarm: 24, gain: 0.35 });
    }
    return finish(trimEnd(room(out, 0.22, 0.3), SR), LOUD_DB);
  },

  /** AUTO and the match end: a low, rough buzzer (two close tones that beat). */
  buzzer() {
    const out = buffer(1.25);
    const env = (t) => adsr(t, 1.2, 0.012, 0.06);
    addNote(out, { at: 0, dur: 1.2, freq: () => 174.6, harm: (n) => (1 / n) * Math.exp(-(n * 174.6) / 4200), env, maxHarm: 40, gain: 0.6 });
    addNote(out, { at: 0, dur: 1.2, freq: () => 181, harm: (n) => (n % 2 ? (1 / n) * Math.exp(-(n * 181) / 4200) : 0), env, maxHarm: 40, gain: 0.45 });
    return finish(trimEnd(room(out, 0.06, 0.15), SR), LOUD_DB);
  },

  /** TELEOP starts: quick alternating bells (E6 and G6). */
  bells() {
    const out = buffer(1.45);
    const partials = [
      { ratio: 1, amp: 1, decay: 0.42 },
      { ratio: 2.0, amp: 0.45, decay: 0.26 },
      { ratio: 2.76, amp: 0.3, decay: 0.18 },
      { ratio: 4.07, amp: 0.16, decay: 0.11 },
      { ratio: 5.4, amp: 0.08, decay: 0.07 },
    ];
    for (let i = 0; i < 8; i++) addBell(out, { at: i * 0.1, hz: i % 2 ? 1567.98 : 1318.51, partials, gain: 0.9, length: 0.62 });
    return finish(trimEnd(room(out, 0.18, 0.2), SR), BELL_DB, { fadeOut: 0.08 });
  },

  /** The endgame: a referee-style whistle, two blasts, with a warble and a little breath. */
  whistle() {
    const blasts = [
      [0, 0.24],
      [0.32, 0.46],
    ];
    const out = buffer(0.95);
    const rnd = noise(7);
    const breath = new Float32Array(out.length);
    for (const [at, dur] of blasts) {
      const freq = (t) => (2250 + 250 * Math.min(1, t / 0.05)) * (1 + 0.035 * Math.sin(TAU * 27 * t));
      const env = (t) => adsr(t, dur, 0.015, 0.04);
      addNote(out, { at, dur, freq, harm: (n) => (n === 1 ? 1 : n === 2 ? 0.12 : n === 3 ? 0.04 : 0), env, maxHarm: 3 });
      const s = Math.round(at * SR);
      for (let i = 0; i < Math.round(dur * SR) && s + i < breath.length; i++) breath[s + i] += rnd() * env(i / SR);
    }
    const air = bandpass(breath, 2500, 3);
    for (let i = 0; i < out.length; i++) out[i] += air[i] * 0.25;
    return finish(trimEnd(room(out, 0.12, 0.2), SR), WHISTLE_DB);
  },

  /** A season's information cue: a soft two-note bell (C6, then E6). */
  chime() {
    const out = buffer(1.25);
    const partials = [
      { ratio: 1, amp: 1, decay: 0.55 },
      { ratio: 2.0, amp: 0.25, decay: 0.3 },
      { ratio: 3.0, amp: 0.08, decay: 0.15 },
    ];
    addBell(out, { at: 0, hz: 1046.5, partials, length: 1.1 });
    addBell(out, { at: 0.14, hz: 1318.51, partials, length: 1.1 });
    return finish(trimEnd(room(out, 0.2, 0.15), SR), SOFT_DB, { fadeOut: 0.15 });
  },

  /** Any other season cue: one soft bell note (B5). */
  cue() {
    const out = buffer(0.7);
    addBell(out, {
      at: 0,
      hz: 987.77,
      partials: [
        { ratio: 1, amp: 1, decay: 0.3 },
        { ratio: 2.0, amp: 0.2, decay: 0.15 },
      ],
      length: 0.7,
    });
    return finish(trimEnd(room(out, 0.15, 0.1), SR), SOFT_DB, { fadeOut: 0.12 });
  },

  /** The match was aborted: three falling honks, unlike the single steady buzzer and the rising charge. */
  abort() {
    const out = buffer(1.05);
    const honks = [
      [311.13, 0, 0.22],
      [261.63, 0.28, 0.22],
      [207.65, 0.56, 0.42],
    ];
    for (const [hz, at, dur] of honks) {
      const freq = (t) => hz * (1 - 0.04 * Math.max(0, (t - (dur - 0.12)) / 0.12));
      addNote(out, { at, dur, freq, harm: (n) => (n % 2 ? 1 / n : 0.5 / n) * Math.exp(-(n * hz) / 3500), env: (t) => adsr(t, dur, 0.01, 0.05), maxHarm: 30 });
    }
    return finish(trimEnd(room(out, 0.1, 0.15), SR), LOUD_DB);
  },
};

// ------------------------------------------------------------------------------------------------ WAV in and out

/** Reads a 16-bit PCM mono (or the first channel of a stereo) WAV file: {rate, samples}. */
export function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${file} is not a WAV file`);
  let off = 12;
  let fmt = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(body), channels: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw new Error(`${file}: only 16-bit PCM is read`);
      const frames = Math.floor(size / (2 * fmt.channels));
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i++) samples[i] = b.readInt16LE(body + i * 2 * fmt.channels) / 32768;
      return { rate: fmt.rate, samples };
    }
    off = body + size + (size % 2);
  }
  throw new Error(`${file} has no audio data`);
}

/** Writes 16-bit PCM mono with a light triangular dither. */
function writeWav(file, samples, rate) {
  const data = Buffer.alloc(samples.length * 2);
  const rnd = noise(11);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] + (rnd() + rnd()) / 65536));
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8, 'ascii');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii');
  head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([head, data]));
}

/** Encodes a sound file as MP3 with `channels` channels, at its own rate or at `rate` (no tags, bit-exact). */
function encodeMp3(input, mp3, kbps, channels = 1, rate = null) {
  execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-ac', String(channels), ...(rate ? ['-ar', String(rate)] : []), '-codec:a', 'libmp3lame', '-b:a', `${kbps}k`, '-map_metadata', '-1', '-id3v2_version', '0', '-write_id3v1', '0', '-fflags', '+bitexact', '-flags:a', '+bitexact', mp3],
    { stdio: 'inherit' },
  );
}

/** The number of channels of a sound file (ffprobe). */
function channelsOf(file) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', file]).toString().trim()) || 1;
}

/** FTC Live's FIRST sounds as MP3: mono at 96 kbps, stereo (the wind chimes) at 128 kbps, as the source has them. */
function convertFirst(dir) {
  for (const s of FIRST_SOUNDS) {
    const src = path.join(dir, s.flac);
    const mp3 = path.join(SOUNDS_DIR, `${s.id}.mp3`);
    const ch = Math.min(2, channelsOf(src));
    encodeMp3(src, mp3, ch === 2 ? 128 : 96, ch, SR);
    console.log(`[sounds] ${path.relative(APP, mp3)} ${fs.statSync(mp3).size} bytes`);
  }
}

// ------------------------------------------------------------------------------------------------ the data module

/**
 * The length of an MP3 in seconds, as a gapless decoder plays it: the Xing/Info frame count less the encoder delay and
 * padding of the LAME tag.  Null when the file has no Info frame.
 */
export function mp3Seconds(bytes) {
  const sync = bytes.findIndex((v, i) => v === 0xff && (bytes[i + 1] & 0xe0) === 0xe0);
  let info = bytes.indexOf('Info');
  if (info < 0) info = bytes.indexOf('Xing');
  if (info < 0 || sync < 0) return null;
  const h = bytes.readUInt32BE(sync);
  const version = (h >> 19) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const rates = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }[version];
  const rate = rates?.[(h >> 10) & 3];
  const flags = bytes.readUInt32BE(info + 4);
  if (!rate || !(flags & 1)) return null;
  const frames = bytes.readUInt32BE(info + 8);
  const lame = info + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  const d = lame + 21;
  const v = d + 3 <= bytes.length ? (bytes[d] << 16) | (bytes[d + 1] << 8) | bytes[d + 2] : 0;
  return (frames * (version === 3 ? 1152 : 576) - (v >> 12) - (v & 0xfff)) / rate;
}

/** The text of practice/bundledSoundData.ts for the MP3s in SOUNDS_DIR: FIRST's sounds, then Kinetic's own. */
export function dataModule(dir = SOUNDS_DIR) {
  const rows = [...FIRST_SOUNDS, ...SOUNDS].map(({ id }) => {
    const bytes = fs.readFileSync(path.join(dir, `${id}.mp3`));
    const secs = mp3Seconds(bytes);
    return `  '${id}': { file: '${id}.mp3', seconds: ${secs == null ? 'null' : secs.toFixed(3)}, mp3: '${bytes.toString('base64')}' },`;
  });
  return [
    '// The recorded practice match sounds (the official FIRST match sounds from FTC Live, then Kinetic\'s own fallbacks),',
    '// generated by scripts/render-sounds.mjs from src/assets/sounds/*.mp3: do not edit by hand.  Each entry is one MP3 as',
    '// base64 (practice/tones.ts decodes it with the app\'s AudioContext), so the sounds load the same in the desktop app',
    '// and in a browser.  Credits: build/licenses/THIRD-PARTY-NOTICES.md.',
    "import type { BundledSoundId } from './soundCues';",
    '',
    '/** One bundled sound: its file in src/assets/sounds, its length in seconds (from the MP3 header), and the bytes. */',
    'export interface BundledSoundData {',
    '  file: string;',
    '  seconds: number | null;',
    '  mp3: string;',
    '}',
    '',
    'export const BUNDLED_SOUND_DATA: Readonly<Record<BundledSoundId, BundledSoundData>> = {',
    ...rows,
    '};',
    '',
  ].join('\n');
}

// ------------------------------------------------------------------------------------------------ main

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : null;
  };
  const voiceDir = arg('--voice');
  const firstDir = arg('--first');
  const reviewDir = arg('--review');
  fs.mkdirSync(SOUNDS_DIR, { recursive: true });
  if (firstDir) convertFirst(firstDir);
  if (!argv.includes('--data-only')) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-sounds-'));
    try {
      for (const s of SOUNDS) {
        const mp3 = path.join(SOUNDS_DIR, `${s.id}.mp3`);
        const wav = path.join(tmp, `${s.id}.wav`);
        if (s.voice) {
          if (!voiceDir) continue;
          const { rate, samples } = readWav(path.join(voiceDir, s.voice));
          writeWav(wav, finish(compressSpeech(trimEnd(samples, rate), rate), VOICE_DB, { fadeIn: 0.003, fadeOut: 0.04, limit: true, rate }), rate);
          encodeMp3(wav, mp3, 48);
        } else {
          writeWav(wav, EFFECTS[s.id](), SR);
          encodeMp3(wav, mp3, 64);
        }
        console.log(`[sounds] ${path.relative(APP, mp3)} ${fs.statSync(mp3).size} bytes`);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  fs.writeFileSync(DATA_FILE, dataModule());
  console.log(`[sounds] ${path.relative(APP, DATA_FILE)} written`);
  if (reviewDir) {
    fs.mkdirSync(reviewDir, { recursive: true });
    for (const s of [...FIRST_SOUNDS, ...SOUNDS]) fs.copyFileSync(path.join(SOUNDS_DIR, `${s.id}.mp3`), path.join(reviewDir, `${s.review}.mp3`));
    console.log(`[sounds] review copies in ${reviewDir}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
