// The practice match's run-time watch (practice-real plan, decisions 1 and 2), loaded by everything that shows the
// practice clock (the Practice page's ClockPanel and the Dashboard Match timer in practice mode), so every match gets it.
//
//   Guard    practice/enforcement.ts decides, about 10 times a second while a match runs and shortly after its end:
//            the STOPs go through robot/stopOpMode.ts `sendStop` (the connection bar's STOP path), and the marks go
//            through clockStore `notePracticeMatch` (event list and recording).  Kinetic never sends INIT or START.
//            Competition mode reads and sends nothing (enforcement.ts `linkAllowed`).
//   Audio    Sounds are on by default, and audio may only start from a user gesture: the first click or key press
//            while the practice clock is on screen, or a Match timer with its sounds on (practice/timerCues.ts), and
//            sounds are on, gets the AudioContext, Kinetic's recordings, and the speech voice ready, so a match that
//            Follow the robot starts from a Dashboard tab still plays its sounds.
//   Files    practice/soundFiles.ts registers how to read the team's own sound files.
import { steadyInterval } from '../lib/steadyInterval';
import { robotNowMs, useRobot } from '../robot/store';
import { isCurrentOpModeState, oweStop, type OwedEnd } from '../robot/autoStop';
import { sendStop } from '../robot/stopOpMode';
import { mainPoseTopic } from '../robot/poseRank';
import { notePracticeMatch, practiceClockArmed, practiceClockNow, usePracticeClock } from './clockStore';
import { OWED_END_S, freshGuard, guardBusy, guardStep, linkAllowed, type GuardState, type RobotSnap } from './enforcement';
import { getSoundSettings, prepareSounds, soundContextReady } from './tones';
import { soundsArmed } from './timerCues';
import './soundFiles';

// ------------------------------------------------------------------------------------------------ guard

let guard: GuardState = freshGuard();
let timer: (() => void) | null = null;

/** What the guard reads from the robot now (nothing at all unless the link is allowed). */
function robotSnap(): RobotSnap {
  const r = useRobot.getState();
  const allowed = linkAllowed(r);
  const known = allowed && isCurrentOpModeState(r.opModeState);
  const lost = !known && r.source === 'live' && !r.competitionLocal;
  if (!known) return { allowed, known, lost, opMode: null, state: null, flavor: undefined, pose: null, ts: null, ageMs: null };
  const st = r.opModeState;
  const robotNow = robotNowMs();
  const name = st?.name ?? null;
  const poseName = mainPoseTopic(r.topics);
  const v = poseName ? r.values[poseName] : undefined;
  const pose = Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as number[]) : null;
  const flavor = r.opModes.find((o) => o.name === name)?.flavor;
  return { allowed, known, lost, opMode: name, state: st?.state ?? null, flavor, pose, ts: st?.ts ?? null, ageMs: st && robotNow > 0 ? robotNow - st.ts : null };
}

/** The STOP this match owes a run it could not stop (no connection), and how to take it back. */
let owed: { matchId: string | null; opMode: string; cancel: () => void } | null = null;

/** What became of that STOP, for the event list. */
function owedLabel(name: string, end: OwedEnd): string {
  if (end === 'sent') return `Kinetic sent STOP: ${name} was still running when the connection came back`;
  if (end === 'ended') return `No STOP sent: that run of ${name} had ended when the connection came back`;
  return `No STOP sent: the connection came back more than ${OWED_END_S} s after 0:00, and ${name} is still running`;
}

/** One look at the match: send the STOPs and add the marks the guard decided. */
export function tickMatchGuard(): void {
  const { clock } = usePracticeClock.getState();
  const step = guardStep(guard, clock, practiceClockNow(), robotSnap());
  guard = step.state;
  for (const a of step.actions) {
    if (a.kind === 'stop') {
      const st = useRobot.getState().opModeState;
      const ts = st?.name === a.opMode ? st.ts : null;
      // Refused, lost with the link, or without effect: robot/autoStop.ts sends it again while that same run goes on.
      void sendStop({ name: a.opMode, ts: ts ?? undefined }).then(() => ts != null && oweStop(a.opMode, ts, true));
    }
    notePracticeMatch(a.code, a.label, a.data);
    if (a.kind === 'owe') {
      const done = (end: OwedEnd) => {
        owed = null;
        notePracticeMatch(end === 'sent' ? 'stopLate' : 'stopNotSent', owedLabel(a.opMode, end), { opMode: a.opMode });
      };
      owed = { matchId: clock.matchId, opMode: a.opMode, cancel: oweStop(a.opMode, a.ts, false, { forMs: a.forMs, done }) };
    }
  }
  syncGuardTimer();
}

function syncGuardTimer() {
  const busy = guardBusy(guard, usePracticeClock.getState().clock);
  if (busy && timer == null) {
    timer = steadyInterval(tickMatchGuard, 100); // the guard acts for a few seconds only, also in a minimized window
  } else if (!busy && timer != null) {
    timer();
    timer = null;
  }
}

usePracticeClock.subscribe((s, prev) => {
  if (s.clock === prev.clock) return;
  // Aborted, cleared, or a new match: a STOP that this match could not send would come as a surprise now.
  if (owed && (s.clock.matchId !== owed.matchId || s.clock.aborted)) {
    const { matchId, opMode, cancel } = owed;
    owed = null;
    cancel();
    // After the match's own mark of the abort.
    queueMicrotask(() => {
      if (usePracticeClock.getState().clock.matchId === matchId) notePracticeMatch('stopNotSent', `No STOP sent: the match was aborted without a connection, and ${opMode} may still be running`, { opMode });
    });
  }
  syncGuardTimer();
});
syncGuardTimer();

// ------------------------------------------------------------------------------------------------ audio from a gesture

function onGesture() {
  // Only while something shows the practice clock, so the rest of the app never opens audio.
  if (!(practiceClockArmed() || soundsArmed()) || !getSoundSettings().on) return;
  if (prepareSounds() && soundContextReady()) {
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
}
