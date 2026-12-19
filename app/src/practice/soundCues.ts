// Practice match sounds as data (practice-real plan, decision 2): which sound plays when, what it says on screen, and
// the sound settings.  Pure and node-importable; practice/tones.ts plays them and practice/matchRuntime.ts fires them.
//
//   Moments    Kinetic's own look-alike sounds at the field's moments: a charge at the start of AUTO, a buzzer at the
//              end of AUTO, the spoken "Drivers, pick up your controllers" in the transition, a spoken 3-2-1 before
//              TELEOP, bells at the start of TELEOP, a whistle at the season's endgame cue (other cues play their pack
//              tone), a buzzer at 0:00, and a falling horn when a running match is aborted (`abortMoment`).  Every time
//              comes from the season timing (`periods` and `cues`); with no transition (season None) there is no
//              "Drivers" line and no 3-2-1 before TELEOP.
//   Countdown  Ready plays a spoken 3-2-1 and "Go" (`countdownSchedule`); AUTO starts on "Go", and the charge waits
//              until the spoken "Go" is over (`CHARGE_AFTER_GO_S`), so the two never play on top of each other.
//   Recorded   Each sound has a recorded version bundled with Kinetic (`bundledSoundFor`; practice/bundledSoundData.ts,
//              made by scripts/render-sounds.mjs); the tones and the system voice of practice/tones.ts are the
//              fallbacks.
//   Timer cues A Match timer in its robot countdown can play the endgame and end sounds (`timerCueSchedule`; opt-in,
//              off by default).
//   Captions   Every moment has words for the screen (`captionAt`): the clock never relies on sound.
//   Settings   App setting `practice.sounds` ({on, volume, custom}), per laptop.  On by default.  `custom` maps a slot
//              to a file the team picked, copied into the app's data folder (practice/soundFiles.ts).  The old
//              `practice.tones` setting ({on, volume}, off by default) is read once for its volume; its `on` is not
//              carried over, so every existing user gets the new default (sounds on) for practice matches.
//
// No FIRST audio is shipped or referenced: every sound is made by Kinetic (the bundled recordings and tones.ts) or is
// the team's own file.
import type { SeasonTiming, TimingCue } from '../../shared/season.ts';

// ------------------------------------------------------------------------------------------------ slots

/** The tones Kinetic makes.  Season packs name cue tones (`chime`, `whistle`); any other name plays `cue`. */
export const TONE_NAMES = ['charge', 'buzzer', 'bells', 'whistle', 'chime', 'cue', 'pip', 'attention', 'abort'] as const;
export type ToneName = (typeof TONE_NAMES)[number];

/** The pack tone names Kinetic knows; anything else plays `cue`. */
export function toneName(name: string | null | undefined): ToneName {
  return (TONE_NAMES as readonly string[]).includes(name ?? '') ? (name as ToneName) : 'cue';
}

/** A place a sound plays; each slot can use the team's own file instead of Kinetic's sound. */
export type SoundSlot = 'autoStart' | 'autoEnd' | 'pickUp' | 'countdown' | 'teleopStart' | 'endgame' | 'otherCue' | 'matchEnd' | 'abort';

export interface SoundSlotInfo {
  id: SoundSlot;
  label: string;
  /** When it plays, in words. */
  when: string;
  /** Kinetic's own sound, in words. */
  sound: string;
}

export const SOUND_SLOTS: readonly SoundSlotInfo[] = [
  { id: 'countdown', label: '3-2-1 countdown', when: 'The 3-2-1 before AUTO and before TELEOP', sound: 'Spoken 3-2-1' },
  { id: 'autoStart', label: 'AUTO start', when: 'The match starts', sound: 'Charge' },
  { id: 'autoEnd', label: 'AUTO end', when: 'AUTO ends', sound: 'Buzzer' },
  { id: 'pickUp', label: 'Drivers, pick up your controllers', when: 'In the transition', sound: 'Spoken' },
  { id: 'teleopStart', label: 'TELEOP start', when: 'TELEOP starts', sound: 'Bells' },
  { id: 'endgame', label: 'Endgame', when: "The season's endgame cue", sound: 'Whistle' },
  { id: 'otherCue', label: 'Other season cues', when: 'Any other cue of the season', sound: "The season's tone" },
  { id: 'matchEnd', label: 'End of the match', when: 'At 0:00', sound: 'Buzzer' },
  { id: 'abort', label: 'Match aborted', when: 'When a running match is aborted', sound: 'Falling horn' },
];

export const SOUND_SLOT_IDS: readonly SoundSlot[] = SOUND_SLOTS.map((s) => s.id);

// ------------------------------------------------------------------------------------------------ recorded sounds

/** Kinetic's recorded sounds (src/assets/sounds/<id>.mp3): the effects, then the five spoken lines. */
export const BUNDLED_SOUND_IDS = ['charge', 'buzzer', 'bells', 'whistle', 'chime', 'cue', 'abort', 'say-3', 'say-2', 'say-1', 'say-go', 'say-drivers'] as const;
export type BundledSoundId = (typeof BUNDLED_SOUND_IDS)[number];

const SPOKEN: Readonly<Record<string, BundledSoundId>> = { '3': 'say-3', '2': 'say-2', '1': 'say-1', Go: 'say-go' };

/** The recorded sound of a moment: its tone's recording, or its spoken line's; null when there is none (the beeps). */
export function bundledSoundFor(m: Pick<SoundMoment, 'tone' | 'say'>): BundledSoundId | null {
  if (m.tone) return (BUNDLED_SOUND_IDS as readonly string[]).includes(m.tone) ? (m.tone as BundledSoundId) : null;
  if (m.say === PICK_UP_LINE) return 'say-drivers';
  return (m.say && SPOKEN[m.say]) || null;
}

// ------------------------------------------------------------------------------------------------ status

/** What the sound status line reads from practice/tones.ts. */
export interface SoundStatus {
  on: boolean;
  /** `none`: no audio yet (it starts with a click); `ready`; `unsupported`: no Web Audio here. */
  audio: 'none' | 'ready' | 'unsupported';
  /** The recorded sounds: not loaded yet, loading, ready, or failed (the tones play instead). */
  recorded: 'idle' | 'loading' | 'ready' | 'failed';
  /** A local speech voice is installed (used only when the recorded voice is not). */
  voice: boolean;
}

/** The status line under the Sounds switch, or null when there is nothing to say (sounds off). */
export function soundStatusText(s: SoundStatus): string | null {
  if (!s.on) return null;
  if (s.audio === 'unsupported') return 'This browser cannot play sound. Every cue is still written on screen.';
  if (s.audio === 'none') return 'Sound starts with your first click on this page.';
  if (s.recorded === 'ready') return 'Sound ready.';
  if (s.recorded !== 'failed') return 'Getting the sounds ready…';
  return s.voice
    ? "Sound ready, with simple tones and this computer's voice."
    : 'Sound ready, with simple tones. No voice is installed, so spoken lines play as beeps.';
}

// ------------------------------------------------------------------------------------------------ schedule

/** One sound at a moment of the match (or of the countdown). */
export interface SoundMoment {
  /** Seconds from the start of AUTO (or from Ready, for the countdown). */
  atS: number;
  slot: SoundSlot;
  /** Kinetic's tone, or null for a spoken line. */
  tone: ToneName | null;
  /** The words a speech voice says, or null. */
  say: string | null;
  /** The words on screen. */
  caption: string;
  /** The first moment of its slot in a run of moments (the team's own file plays once, here). */
  first: boolean;
  /** Seconds after `atS` that the sound itself starts (the AUTO charge waits for the spoken "Go"); the caption does not wait. */
  delayS?: number;
}

/** Seconds from Ready to "Go" (the start of AUTO). */
export const COUNTDOWN_S = 3;
/** The spoken "Drivers" line starts this long into the transition (or sooner in a short one). */
export const PICK_UP_AFTER_S = 1;
/** Room the spoken "Drivers" line needs before the 3-2-1. */
export const PICK_UP_LENGTH_S = 2.5;
/** How long a caption stays on screen when no later moment replaces it. */
export const CAPTION_HOLD_S = 2.5;
/** The AUTO charge starts this long after "Go", when the recorded "Go" (about 0.52 s with its short tail) is over. */
export const CHARGE_AFTER_GO_S = 0.55;

export const PICK_UP_LINE = 'Drivers, pick up your controllers';

/** Ready's countdown: 3, 2, 1, one second apart, then "Go" when AUTO starts. */
export function countdownSchedule(): SoundMoment[] {
  const out: SoundMoment[] = [];
  for (let n = COUNTDOWN_S; n >= 1; n--) {
    out.push({ atS: COUNTDOWN_S - n, slot: 'countdown', tone: null, say: String(n), caption: String(n), first: n === COUNTDOWN_S });
  }
  out.push({ atS: COUNTDOWN_S, slot: 'countdown', tone: null, say: 'Go', caption: 'Go', first: false });
  return out;
}

/** The endgame cue slot (`style: endgame`) or the other-cue slot, and its tone (the pack's, else a whistle or a beep). */
function cueSound(cue: TimingCue): { slot: SoundSlot; tone: ToneName } {
  if (cue.style === 'endgame') return { slot: 'endgame', tone: cue.tone ? toneName(cue.tone) : 'whistle' };
  return { slot: 'otherCue', tone: toneName(cue.tone) };
}

/**
 * Every sound of a match, in time order, from the season timing: the charge at 0, the buzzer when AUTO ends (into a
 * transition), the "Drivers" line and the 3-2-1 inside the transition, the bells when TELEOP starts, each cue, and the
 * buzzer at the end.  With no transition (season None) AUTO runs straight into TELEOP: the bells play, and there is no
 * "Drivers" line and no 3-2-1.
 */
export function matchSoundSchedule(timing: SeasonTiming): SoundMoment[] {
  const out: SoundMoment[] = [];
  const periods = timing.periods;
  if (!periods.length) return out;
  out.push({ atS: periods[0].startS, slot: 'autoStart', tone: 'charge', say: null, caption: `${periods[0].label} started`, first: true, delayS: CHARGE_AFTER_GO_S });
  for (let i = 1; i < periods.length; i++) {
    const p = periods[i];
    const prev = periods[i - 1];
    if (p.kind === 'transition' && prev.kind === 'auto') {
      out.push({ atS: p.startS, slot: 'autoEnd', tone: 'buzzer', say: null, caption: `${prev.label} over`, first: true });
      // The "Drivers" line, then 3, 2, 1 in the last three seconds (only the numbers that fit after the buzzer).
      const room = p.seconds - COUNTDOWN_S - PICK_UP_LENGTH_S;
      if (room >= 0) out.push({ atS: p.startS + Math.min(PICK_UP_AFTER_S, room), slot: 'pickUp', tone: null, say: PICK_UP_LINE, caption: PICK_UP_LINE, first: true });
      let first = true;
      for (let n = COUNTDOWN_S; n >= 1; n--) {
        const at = p.endS - n;
        if (at < p.startS + 0.5) continue;
        out.push({ atS: at, slot: 'countdown', tone: null, say: String(n), caption: String(n), first });
        first = false;
      }
    } else if (p.kind === 'teleop' && prev.kind !== 'teleop') {
      out.push({ atS: p.startS, slot: 'teleopStart', tone: 'bells', say: null, caption: `${p.label} started`, first: true });
    }
  }
  for (const cue of timing.cues) {
    if (cue.atS > timing.totalS) continue;
    const s = cueSound(cue);
    out.push({ atS: cue.atS, slot: s.slot, tone: s.tone, say: null, caption: cue.label, first: true });
  }
  out.push({ atS: timing.totalS, slot: 'matchEnd', tone: 'buzzer', say: null, caption: 'Match over', first: true });
  // Stable by time: at the same moment the boundary sound comes before a cue, and the end comes last.
  return out.map((m, i) => ({ m, i })).sort((a, b) => a.m.atS - b.m.atS || a.i - b.i).map((x) => x.m);
}

/** The sound when a running match is aborted (at `atS` seconds of the match). */
export function abortMoment(atS = 0): SoundMoment {
  return { atS, slot: 'abort', tone: 'abort', say: null, caption: 'Match aborted', first: true };
}

/**
 * A Match timer's robot countdown (opt-in): the endgame sound when `endgameS` seconds are left (TeleOp only, and only
 * when the endgame starts inside the period) and the buzzer at 0:00.  `atS` is seconds from the OpMode's START.
 */
export function timerCueSchedule(p: { auto: boolean; totalS: number; endgameS?: number | null; endgameLabel?: string; endgameTone?: ToneName }): SoundMoment[] {
  if (!(p.totalS > 0)) return [];
  const out: SoundMoment[] = [];
  const eg = p.endgameS;
  if (!p.auto && eg != null && eg > 0 && eg < p.totalS) {
    out.push({ atS: p.totalS - eg, slot: 'endgame', tone: p.endgameTone ?? 'whistle', say: null, caption: p.endgameLabel ?? 'Endgame', first: true });
  }
  out.push({ atS: p.totalS, slot: p.auto ? 'autoEnd' : 'matchEnd', tone: 'buzzer', say: null, caption: p.auto ? 'Autonomous over' : 'TeleOp over', first: true });
  return out;
}

/** The moments after `afterS` up to and including `uptoS` (a tick's window). */
export function dueMoments(schedule: readonly SoundMoment[], afterS: number, uptoS: number): SoundMoment[] {
  return schedule.filter((m) => m.atS > afterS && m.atS <= uptoS);
}

/** A moment older than this when it is reached (a tab that slept, a card opened late) is skipped. */
export const SOUND_FRESH_S = 1.5;
/** A timer whose OpMode stops this close to 0:00 (the Driver Station's own stop) still gets its end sound. */
export const TIMER_END_GRACE_S = 1;

/**
 * The timer cues to play now: those after `prevS` up to `nowS` that are still fresh.  `prevS` null is the first look at
 * a run (a card opened mid-match): nothing already past plays.  `stopped` (the OpMode stopped at `nowS`) still plays the
 * end sound when the stop came within TIMER_END_GRACE_S of it.
 */
export function timerCuesDue(schedule: readonly SoundMoment[], prevS: number | null, nowS: number, stopped = false): SoundMoment[] {
  if (prevS == null) return [];
  const end = schedule.at(-1);
  const upto = stopped && end && nowS >= end.atS - TIMER_END_GRACE_S ? Math.max(nowS, end.atS) : nowS;
  return dueMoments(schedule, prevS, upto).filter((m) => upto - m.atS <= SOUND_FRESH_S);
}

/** The caption on screen at `s`: the latest moment at or before `s`, for `CAPTION_HOLD_S`; null otherwise. */
export function captionAt(schedule: readonly SoundMoment[], s: number): string | null {
  let found: SoundMoment | null = null;
  for (const m of schedule) if (m.atS <= s + 1e-9) found = m;
  if (!found || s - found.atS >= CAPTION_HOLD_S) return null;
  return found.caption;
}

// ------------------------------------------------------------------------------------------------ settings

/** App setting: {on, volume, custom}. */
export const SOUNDS_SETTING_KEY = 'practice.sounds';
/** The 1.9 setting it replaces ({on, volume}, off by default): read once for its volume. */
export const LEGACY_TONES_KEY = 'practice.tones';

/** A team's own sound for a slot: the copy in the app's data folder and the name of the file they picked. */
export interface CustomSound {
  file: string;
  name: string;
}

export interface SoundSettings {
  /** Sounds on (the default); off mutes every sound. */
  on: boolean;
  /** 0..1. */
  volume: number;
  custom: Partial<Record<SoundSlot, CustomSound>>;
}

export const SOUND_DEFAULTS: Readonly<SoundSettings> = Object.freeze({ on: true, volume: 0.6, custom: Object.freeze({}) });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function volumeOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null;
}

/**
 * A stored value as settings.  With no `practice.sounds` yet, `legacy` (the old `practice.tones`) gives only the
 * volume: sounds are on by default for practice matches, also for a laptop that had tones off.
 */
export function normalizeSoundSettings(v: unknown, legacy?: unknown): SoundSettings {
  if (!isObj(v)) {
    const vol = isObj(legacy) ? volumeOf(legacy.volume) : null;
    return { on: true, volume: vol ?? SOUND_DEFAULTS.volume, custom: {} };
  }
  const custom: Partial<Record<SoundSlot, CustomSound>> = {};
  if (isObj(v.custom)) {
    for (const id of SOUND_SLOT_IDS) {
      const c = v.custom[id];
      if (isObj(c) && typeof c.file === 'string' && c.file && typeof c.name === 'string') custom[id] = { file: c.file, name: c.name };
    }
  }
  return { on: v.on !== false, volume: volumeOf(v.volume) ?? SOUND_DEFAULTS.volume, custom };
}

/** The slot's own sound and the moment: whether this moment plays the team's file (once per run), Kinetic's, or nothing. */
export function momentSource(m: SoundMoment, settings: Pick<SoundSettings, 'custom'>): 'custom' | 'kinetic' | 'none' {
  if (!settings.custom[m.slot]) return 'kinetic';
  return m.first ? 'custom' : 'none';
}

/** File types "Use my own sound" offers. */
export const SOUND_FILE_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'webm'] as const;
/** The largest sound file Kinetic copies (5 MB): a cue is a few seconds long. */
export const SOUND_FILE_MAX_BYTES = 5 * 1024 * 1024;

/** The file name of a slot's copy in the app's data folder: `<slot>-<stamp>.<ext>` (a new name each time). */
export function soundCopyName(slot: SoundSlot, picked: string, stamp: number): string | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(picked)?.[1]?.toLowerCase();
  if (!ext || !(SOUND_FILE_EXTENSIONS as readonly string[]).includes(ext)) return null;
  return `${slot}-${Math.max(0, Math.floor(stamp))}.${ext}`;
}
