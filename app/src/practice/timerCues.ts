// The Match timer's opt-in sounds (FIVE-FEATURES decisions 5): a Match timer in its robot countdown can play the
// endgame sound and the buzzer at 0:00 while it follows the robot's OpMode.  Off by default (the widget setting
// `cues`), so a dashboard never makes a sound nobody asked for.  Live robot only: competition mode reads no OpMode,
// and a replay never sounds (widgets/basic/robot.tsx).
//
//   When     soundCues.ts `timerCueSchedule` (the endgame from the season or the widget's numbers, TeleOp only) and
//            `timerCuesDue` (fresh moments only; a card opened mid-period plays nothing already past; an OpMode the
//            Driver Station stops right at 0:00 still gets its buzzer).
//   Once     The cursor is per OpMode run (its name and START time), shared by every Match timer, so two cards with
//            sounds on never play a cue twice.  While a practice match is set up or runs, its clock plays the sounds:
//            the cards stay silent (`silent`) but keep their cursor, so nothing plays twice or late.
//   Audio    The practice sound settings (Sounds and Volume on the Practice Match page) apply, and the team's own files
//            too.  While a card with sounds on is shown, the first click or key press gets audio ready (`armSounds`).
import { useEffect, useRef } from 'react';
import { timerCuesDue, type SoundMoment } from './soundCues';
import { playMoment } from './tones';

/** Each run's cursor: the last second it played up to. */
const cursors = new Map<string, number>();
let armed = 0;

/** Something that plays sounds is on screen: the first click or key press may start audio (practice/matchRuntime.ts). */
export function armSounds(): () => void {
  armed++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    armed = Math.max(0, armed - 1);
  };
}

/** A card that plays sounds is on screen. */
export function soundsArmed(): boolean {
  return armed > 0;
}

/**
 * One look at a run: plays the cues due since the last look (by any card).  `key` names the run (null: no OpMode
 * runs); `stopped` is the first look after it stopped; `silent` moves the cursor without playing (a practice match
 * plays its own sounds).  Returns the moments it played.
 */
export function stepTimerCues(key: string, schedule: readonly SoundMoment[], nowS: number, stopped = false, silent = false): SoundMoment[] {
  const prev = cursors.get(key) ?? null;
  const due = timerCuesDue(schedule, prev, nowS, stopped);
  const upto = stopped ? Math.max(nowS, schedule.at(-1)?.atS ?? nowS) : nowS;
  cursors.set(key, Math.max(prev ?? upto, upto));
  // Keep the map small: only recent runs matter.
  if (cursors.size > 8) cursors.delete(cursors.keys().next().value as string);
  if (silent) return [];
  for (const m of due) playMoment(m);
  return due;
}

/**
 * React hook for a Match timer: while `on`, plays the cues of the running OpMode (`key` and `elapsedS`; key null when
 * none runs), and once more when it stops, for the buzzer of a stop right at 0:00.  `silent`: see `stepTimerCues`.
 */
export function useTimerCues(on: boolean, key: string | null, elapsedS: number, schedule: readonly SoundMoment[], silent = false): void {
  const last = useRef<{ key: string; elapsedS: number; schedule: readonly SoundMoment[] } | null>(null);
  useEffect(() => (on ? armSounds() : undefined), [on]);
  useEffect(() => {
    if (!on) {
      last.current = null;
      return;
    }
    if (key) {
      stepTimerCues(key, schedule, elapsedS, false, silent);
      last.current = { key, elapsedS, schedule };
    } else if (last.current) {
      const run = last.current;
      last.current = null;
      stepTimerCues(run.key, run.schedule, run.elapsedS, true, silent);
    }
  });
}
