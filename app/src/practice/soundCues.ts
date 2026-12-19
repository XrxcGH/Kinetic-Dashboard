// Practice match sounds as data (practice-real plan, decision 2): which sound plays when, what it says on screen, and
// the sound settings.  Pure and node-importable; practice/tones.ts plays them and practice/matchRuntime.ts fires them.
//
//   FIRST      The official FIRST Tech Challenge match sounds from FTC Live (bundled with permission) play at the
//              moments FTC Live plays them (`firstSound`, FIRST_SOUND_IDS): the countdown after Ready, the charge at
//              AUTO 0:00, the end of AUTO, "Drivers, pick up your controllers" 2 s into the transition, the 3-2-1 that
//              starts 3 s before TELEOP, the fire bell at TELEOP, the wind chimes at a `chime` cue (BIOBUZZ: 1:00
//              left, FLOWER ownership unlocks), the whistle at a `whistle` or endgame cue (0:20 left), the end of the
//              match at 0:00, and the foghorn on an abort.  A cue with another tone has no FIRST sound.
//   Kinetic    Kinetic's own look-alike sounds are the fallback (`kineticSoundFor`): for a cue FIRST has no sound for,
//              and with the tones and the system voice of practice/tones.ts when the recordings cannot play.  Every
//              time comes from the season timing (`periods` and `cues`); with no transition (season None) there is no
//              "Drivers" line and no 3-2-1 before TELEOP.
//   Countdown  Ready's countdown is 6 s, as in FTC Live (`READY_COUNTDOWN_S`; `countdownSchedule`), with AUTO on
//              "Go".  FIRST's countdown sound starts where FTC Live starts it, 5.15 s before AUTO
//              (`FIRST_COUNTDOWN_LEAD_S`), from its start: a spoken lead-in, then "three, two, one, go" 3.15, 2.15,
//              1.15, and 0.15 s before AUTO.  It has no Kinetic sound of its own (`firstOnly`).  The 3, 2, 1, and Go
//              beats in the last 3 s carry the captions and are only captions while it plays (`insideFirst`), so
//              nothing is said twice; when it cannot play, Kinetic says "3", "2", "1", and "Go" on them.  The charge
//              plays on "Go", as on the field; Kinetic's own charge (the fallback) waits until its spoken "Go" is over
//              (`CHARGE_AFTER_GO_S`).
//   Recorded   Every sound has a recording bundled with Kinetic (`bundledSoundFor`; practice/bundledSoundData.ts, made
//              by scripts/render-sounds.mjs).
//   Timer cues A Match timer in its robot countdown can play the endgame and end sounds (`timerCueSchedule`; opt-in,
//              off by default).
//   Captions   Every moment has words for the screen (`captionAt`): the clock never relies on sound.
//   Settings   App setting `practice.sounds` ({on, volume, custom}), per laptop.  On by default.  `custom` maps a slot
//              to a file the team picked, copied into the app's data folder (practice/soundFiles.ts).  The old
//              `practice.tones` setting ({on, volume}, off by default) is read once for its volume; its `on` is not
//              carried over, so every existing user gets the new default (sounds on) for practice matches.
//
// FIRST's match sounds are credited in build/licenses/THIRD-PARTY-NOTICES.md; Kinetic's own sounds imitate none of
// them sample for sample.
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
  /** The default sound, in words: FIRST's, or Kinetic's when FIRST has none. */
  sound: string;
}

export const SOUND_SLOTS: readonly SoundSlotInfo[] = [
  { id: 'countdown', label: '3-2-1 countdown', when: 'The 3-2-1 before AUTO and before TELEOP', sound: "FIRST's countdown and 3-2-1" },
  { id: 'autoStart', label: 'AUTO start', when: 'The match starts', sound: "FIRST's charge" },
  { id: 'autoEnd', label: 'AUTO end', when: 'AUTO ends', sound: "FIRST's end of AUTO" },
  { id: 'pickUp', label: 'Drivers, pick up your controllers', when: 'In the transition', sound: "FIRST's spoken line" },
  { id: 'teleopStart', label: 'TELEOP start', when: 'TELEOP starts', sound: "FIRST's fire bell" },
  { id: 'endgame', label: 'Endgame', when: "The season's endgame cue", sound: "FIRST's whistle" },
  { id: 'otherCue', label: 'Other season cues', when: 'Any other cue of the season', sound: "FIRST's wind chimes for a chime cue, else Kinetic's tone" },
  { id: 'matchEnd', label: 'End of the match', when: 'At 0:00', sound: "FIRST's end of the match" },
  { id: 'abort', label: 'Match aborted', when: 'When a running match is aborted', sound: "FIRST's foghorn" },
];

export const SOUND_SLOT_IDS: readonly SoundSlot[] = SOUND_SLOTS.map((s) => s.id);

// ------------------------------------------------------------------------------------------------ recorded sounds

/**
 * The official FIRST match sounds from FTC Live (src/assets/sounds/<id>.mp3, converted from FTC Live's audio folder as
 * they are), in match order.  FTC Live's names: countdown, charge, endauto, controllers, 3-2-1, firebell, windchimes,
 * whistle, endmatch, and foghorn.
 */
export const FIRST_SOUND_IDS = [
  'first-countdown',
  'first-charge',
  'first-endauto',
  'first-controllers',
  'first-3-2-1',
  'first-firebell',
  'first-windchimes',
  'first-whistle',
  'first-endmatch',
  'first-foghorn',
] as const;
export type FirstSoundId = (typeof FIRST_SOUND_IDS)[number];

/** Kinetic's own recorded sounds, the fallback (src/assets/sounds/<id>.mp3): the effects, then the five spoken lines. */
export const KINETIC_SOUND_IDS = ['charge', 'buzzer', 'bells', 'whistle', 'chime', 'cue', 'abort', 'say-3', 'say-2', 'say-1', 'say-go', 'say-drivers'] as const;
export type KineticSoundId = (typeof KINETIC_SOUND_IDS)[number];

/** Every bundled recording: FIRST's, then Kinetic's own. */
export const BUNDLED_SOUND_IDS = [...FIRST_SOUND_IDS, ...KINETIC_SOUND_IDS] as const;
export type BundledSoundId = FirstSoundId | KineticSoundId;

const SPOKEN: Readonly<Record<string, KineticSoundId>> = { '3': 'say-3', '2': 'say-2', '1': 'say-1', Go: 'say-go' };

/** Kinetic's own recording of a moment: its tone's, or its spoken line's; null when there is none (the beeps). */
export function kineticSoundFor(m: Pick<SoundMoment, 'tone' | 'say'>): KineticSoundId | null {
  if (m.tone) return (KINETIC_SOUND_IDS as readonly string[]).includes(m.tone) ? (m.tone as KineticSoundId) : null;
  if (m.say === PICK_UP_LINE) return 'say-drivers';
  return (m.say && SPOKEN[m.say]) || null;
}

/** The recording a moment plays: FIRST's sound when the moment has one, else Kinetic's own (or null: the beeps). */
export function bundledSoundFor(m: Pick<SoundMoment, 'tone' | 'say' | 'firstSound'>): BundledSoundId | null {
  return m.firstSound ?? kineticSoundFor(m);
}

/** FIRST's sound for a cue tone: the wind chimes for `chime` (FTC Live's mid-match warning), the whistle for `whistle`. */
export function firstSoundForTone(tone: ToneName): FirstSoundId | undefined {
  return tone === 'chime' ? 'first-windchimes' : tone === 'whistle' ? 'first-whistle' : undefined;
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
  /**
   * Seconds after `atS` that Kinetic's sound or the team's file starts (Kinetic's AUTO charge waits for its spoken
   * "Go"); FIRST's sound and the caption do not wait.
   */
  delayS?: number;
  /** The official FIRST sound of this moment, played in place of Kinetic's; none when FIRST has no sound for it. */
  firstSound?: FirstSoundId;
  /** Seconds into `firstSound` it starts from (a short transition starts FIRST's 3-2-1 at its "two"). */
  firstFromS?: number;
  /**
   * Only FIRST's sound plays here (FIRST's countdown and its spoken lead-in, 5.15 s before AUTO): when it cannot play,
   * nothing does, and Kinetic's sounds play on the later moments inside it.  Never the team's file (`first` is false).
   */
  firstOnly?: boolean;
  /**
   * The moment falls inside a FIRST sound that started at an earlier moment (the "2" and "1" of FIRST's 3-2-1): only
   * its caption shows while that sound plays.  When it does not play (the fallback), Kinetic's sound plays here.
   */
  insideFirst?: FirstSoundId;
}

/** Seconds from Ready to "Go" (the start of AUTO): FTC Live's countdown (its `matchTime.countdownDuration`). */
export const READY_COUNTDOWN_S = 6;
/** The 3-2-1 beats: "3" this long before "Go" (before AUTO) or before TELEOP. */
export const COUNTDOWN_S = 3;
/** The "Drivers" line starts this long into the transition (FTC Live's time), or sooner in a short one. */
export const PICK_UP_AFTER_S = 2;
/** Room the spoken "Drivers" line needs before the 3-2-1. */
export const PICK_UP_LENGTH_S = 2.5;
/** How long a caption stays on screen when no later moment replaces it. */
export const CAPTION_HOLD_S = 2.5;
/** Kinetic's AUTO charge (the fallback) starts this long after "Go", when its recorded "Go" (about 0.52 s) is over. */
export const CHARGE_AFTER_GO_S = 0.55;
/**
 * FTC Live plays its countdown sound 5.15 s before AUTO (6 s countdown, sound at 0.85 s), from its start: a spoken
 * lead-in, then "three", "two", "one", and "go" at 2, 3, 4, and 5 s into the sound, so 3.15, 2.15, 1.15, and 0.15 s
 * before AUTO.
 */
export const FIRST_COUNTDOWN_LEAD_S = 5.15;

export const PICK_UP_LINE = 'Drivers, pick up your controllers';

/**
 * Ready's 6 s countdown (seconds from Ready): FIRST's countdown sound from its start 5.15 s before AUTO (no caption:
 * the clock's digits count down), then the beats 3, 2, 1, one second apart, and "Go" when AUTO starts.  The beats are
 * inside FIRST's sound (captions only while it plays; Kinetic's spoken numbers when it does not), and the team's own
 * file for the slot plays on "3".
 */
export function countdownSchedule(): SoundMoment[] {
  const go = READY_COUNTDOWN_S;
  const out: SoundMoment[] = [
    { atS: Math.round((go - FIRST_COUNTDOWN_LEAD_S) * 1000) / 1000, slot: 'countdown', tone: null, say: null, caption: '', first: false, firstSound: 'first-countdown', firstOnly: true },
  ];
  for (let n = COUNTDOWN_S; n >= 1; n--) {
    out.push({ atS: go - n, slot: 'countdown', tone: null, say: String(n), caption: String(n), first: n === COUNTDOWN_S, insideFirst: 'first-countdown' });
  }
  out.push({ atS: go, slot: 'countdown', tone: null, say: 'Go', caption: 'Go', first: false, insideFirst: 'first-countdown' });
  return out;
}

/** The endgame cue slot (`style: endgame`) or the other-cue slot, and its tone (the pack's, else a whistle or a beep). */
function cueSound(cue: TimingCue): { slot: SoundSlot; tone: ToneName } {
  if (cue.style === 'endgame') return { slot: 'endgame', tone: cue.tone ? toneName(cue.tone) : 'whistle' };
  return { slot: 'otherCue', tone: toneName(cue.tone) };
}

/** `firstSound` for a cue tone, as a spread (nothing when FIRST has no sound for it). */
function cueFirst(tone: ToneName): Partial<SoundMoment> {
  const id = firstSoundForTone(tone);
  return id ? { firstSound: id } : {};
}

/**
 * Every sound of a match, in time order, from the season timing, at FTC Live's times: the charge at 0, the end of AUTO
 * (into a transition), the "Drivers" line 2 s into the transition, the 3-2-1 in its last 3 s, the fire bell when
 * TELEOP starts, each cue, and the end of the match.  With no transition (season None) AUTO runs straight into TELEOP:
 * the fire bell plays, and there is no "Drivers" line and no 3-2-1.
 */
export function matchSoundSchedule(timing: SeasonTiming): SoundMoment[] {
  const out: SoundMoment[] = [];
  const periods = timing.periods;
  if (!periods.length) return out;
  out.push({ atS: periods[0].startS, slot: 'autoStart', tone: 'charge', say: null, caption: `${periods[0].label} started`, first: true, delayS: CHARGE_AFTER_GO_S, firstSound: 'first-charge' });
  for (let i = 1; i < periods.length; i++) {
    const p = periods[i];
    const prev = periods[i - 1];
    if (p.kind === 'transition' && prev.kind === 'auto') {
      out.push({ atS: p.startS, slot: 'autoEnd', tone: 'buzzer', say: null, caption: `${prev.label} over`, first: true, firstSound: 'first-endauto' });
      // The "Drivers" line, then 3, 2, 1 in the last three seconds (only the numbers that fit after the end of AUTO).
      const room = p.seconds - COUNTDOWN_S - PICK_UP_LENGTH_S;
      if (room >= 0) out.push({ atS: p.startS + Math.min(PICK_UP_AFTER_S, room), slot: 'pickUp', tone: null, say: PICK_UP_LINE, caption: PICK_UP_LINE, first: true, firstSound: 'first-controllers' });
      // FIRST's 3-2-1 starts on the first number that fits (at its "three", or at its "two" in a short transition).
      let first = true;
      for (let n = COUNTDOWN_S; n >= 1; n--) {
        const at = p.endS - n;
        if (at < p.startS + 0.5) continue;
        const field: Partial<SoundMoment> = first ? { firstSound: 'first-3-2-1', ...(n < COUNTDOWN_S ? { firstFromS: COUNTDOWN_S - n } : {}) } : { insideFirst: 'first-3-2-1' };
        out.push({ atS: at, slot: 'countdown', tone: null, say: String(n), caption: String(n), first, ...field });
        first = false;
      }
    } else if (p.kind === 'teleop' && prev.kind !== 'teleop') {
      out.push({ atS: p.startS, slot: 'teleopStart', tone: 'bells', say: null, caption: `${p.label} started`, first: true, firstSound: 'first-firebell' });
    }
  }
  for (const cue of timing.cues) {
    if (cue.atS > timing.totalS) continue;
    const s = cueSound(cue);
    out.push({ atS: cue.atS, slot: s.slot, tone: s.tone, say: null, caption: cue.label, first: true, ...cueFirst(s.tone) });
  }
  out.push({ atS: timing.totalS, slot: 'matchEnd', tone: 'buzzer', say: null, caption: 'Match over', first: true, firstSound: 'first-endmatch' });
  // Stable by time: at the same moment the boundary sound comes before a cue, and the end comes last.
  return out.map((m, i) => ({ m, i })).sort((a, b) => a.m.atS - b.m.atS || a.i - b.i).map((x) => x.m);
}

/** The sound when a running match is aborted (at `atS` seconds of the match). */
export function abortMoment(atS = 0): SoundMoment {
  return { atS, slot: 'abort', tone: 'abort', say: null, caption: 'Match aborted', first: true, firstSound: 'first-foghorn' };
}

/**
 * A Match timer's robot countdown (opt-in): the endgame sound when `endgameS` seconds are left (TeleOp only, and only
 * when the endgame starts inside the period) and the end sound at 0:00, FIRST's like a practice match (its whistle,
 * or wind chimes for a `chime` endgame; the end of AUTO or of the match).  `atS` is seconds from the OpMode's START.
 */
export function timerCueSchedule(p: { auto: boolean; totalS: number; endgameS?: number | null; endgameLabel?: string; endgameTone?: ToneName }): SoundMoment[] {
  if (!(p.totalS > 0)) return [];
  const out: SoundMoment[] = [];
  const eg = p.endgameS;
  if (!p.auto && eg != null && eg > 0 && eg < p.totalS) {
    const tone = p.endgameTone ?? 'whistle';
    out.push({ atS: p.totalS - eg, slot: 'endgame', tone, say: null, caption: p.endgameLabel ?? 'Endgame', first: true, ...cueFirst(tone) });
  }
  out.push({ atS: p.totalS, slot: p.auto ? 'autoEnd' : 'matchEnd', tone: 'buzzer', say: null, caption: p.auto ? 'Autonomous over' : 'TeleOp over', first: true, firstSound: p.auto ? 'first-endauto' : 'first-endmatch' });
  return out;
}

/** The moments after `afterS` up to and including `uptoS` (a tick's window). */
export function dueMoments(schedule: readonly SoundMoment[], afterS: number, uptoS: number): SoundMoment[] {
  return schedule.filter((m) => m.atS > afterS && m.atS <= uptoS);
}

/** A moment older than this when it is reached (a tab that slept, a card opened late) is skipped. */
export const SOUND_FRESH_S = 1.5;

/**
 * A moment reached `lateS` late (the ticker's step, a busy tab): FIRST's countdown (FIRST-only) starts that much later
 * into its file, so its words stay on the beats; every other moment is unchanged.
 */
export function lateMoment(m: SoundMoment, lateS: number): SoundMoment {
  return m.firstOnly && lateS > 0 ? { ...m, firstFromS: (m.firstFromS ?? 0) + lateS } : m;
}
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

/**
 * The caption on screen at `s`: the latest moment with words at or before `s`, for `CAPTION_HOLD_S`; null otherwise.
 * A moment with no words (FIRST's countdown lead-in) shows none.
 */
export function captionAt(schedule: readonly SoundMoment[], s: number): string | null {
  let found: SoundMoment | null = null;
  for (const m of schedule) if (m.caption && m.atS <= s + 1e-9) found = m;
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
