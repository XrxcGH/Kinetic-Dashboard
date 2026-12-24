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
import type { ClockNoteCode } from './clock';
import { notePracticeMatch, practiceClockArmed, practiceClockNow, usePracticeClock } from './clockStore';
import { OWED_END_S, freshGuard, guardBusy, guardStep, linkAllowed, type GuardAction, type GuardState, type RobotSnap } from './enforcement';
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

/** The STOP this match owes a run that may still be running, and how to take it back (when the match is aborted or gone). */
let owed: { matchId: string | null; cancel: (aborted: boolean) => void } | null = null;

/** What became of that STOP, for the event list. */
function owedLabel(name: string, end: OwedEnd): string {
  if (end === 'sent') return `Kinetic sent STOP: ${name} was still running when the connection came back`;
  if (end === 'ended') return `No STOP sent: that run of ${name} had ended when the connection came back`;
  return `No STOP sent: the connection came back more than ${OWED_END_S} s after 0:00, and ${name} is still running`;
}

/** A mark about the abort of a match, after the match's own one. */
function noteAborted(matchId: string | null, label: string, opMode: string): void {
  queueMicrotask(() => {
    if (usePracticeClock.getState().clock.matchId === matchId) notePracticeMatch('stopNotSent', label, { opMode });
  });
}

/**
 * Sends the STOP of a match.  Refused, lost with the link, or without effect: robot/autoStop.ts sends it again while that
 * same run goes on, within the action's limit.  The event list says so when the robot did not confirm the first one.
 */
function stopRun({ opMode, forMs }: Extract<GuardAction, { kind: 'stop' }>, matchId: string | null): void {
  const st = useRobot.getState().opModeState;
  const ts = st?.name === opMode ? st.ts : null;
  const answer = sendStop({ name: opMode, ts: ts ?? undefined });
  if (ts == null) return;
  const sentAt = Date.now();
  const note = (code: ClockNoteCode, label: string) => notePracticeMatch(code, label, { opMode });
  let over: 'aborted' | 'gone' | 'ended' | null = null;
  const mine: NonNullable<typeof owed> = { matchId, cancel: (aborted) => (over = aborted ? 'aborted' : 'gone') };
  const dropped = () => noteAborted(matchId, `No other STOP sent: the match was aborted, and ${opMode} may still be running`, opMode);
  const done = (end: OwedEnd) => {
    over = 'ended';
    if (owed === mine) owed = null;
    if (end === 'sent') note('stopLate', owedLabel(opMode, end));
    else if (end === 'late') note('stopNotSent', `No other STOP sent: it is more than ${OWED_END_S} s after 0:00, and ${opMode} is still running`);
    else if (told) note('stopNotSent', `No other STOP sent: that run of ${opMode} has ended`);
  };
  let told = false;
  owed = mine;
  void answer.then((ok) => {
    if (over) {
      if (over === 'aborted' && !ok) dropped();
      return;
    }
    const takeBack = oweStop(opMode, ts, true, { forMs: forMs == null ? null : forMs - (Date.now() - sentAt), done });
    if (over) return; // that run has ended by now
    mine.cancel = (aborted) => {
      takeBack();
      if (aborted && !ok) dropped();
    };
    if (ok) return;
    told = true;
    note('stopOwed', `The robot did not confirm STOP: ${opMode} may still be running. Kinetic sends it again while that run goes on${forMs == null ? '' : `, until ${OWED_END_S} s after 0:00`}`);
  });
}

/** One look at the match: send the STOPs and add the marks the guard decided. */
export function tickMatchGuard(): void {
  const { clock } = usePracticeClock.getState();
  const step = guardStep(guard, clock, practiceClockNow(), robotSnap());
  guard = step.state;
  for (const a of step.actions) {
    if (a.kind === 'stop') stopRun(a, clock.matchId);
    notePracticeMatch(a.code, a.label, a.data);
    if (a.kind === 'owe') {
      const done = (end: OwedEnd) => {
        owed = null;
        notePracticeMatch(end === 'sent' ? 'stopLate' : 'stopNotSent', owedLabel(a.opMode, end), { opMode: a.opMode });
      };
      const takeBack = oweStop(a.opMode, a.ts, false, { forMs: a.forMs, done });
      owed = {
        matchId: clock.matchId,
        cancel: (aborted) => {
          takeBack();
          if (aborted) noteAborted(clock.matchId, `No STOP sent: the match was aborted without a connection, and ${a.opMode} may still be running`, a.opMode);
        },
      };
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
  // Aborted, cleared, or a new match: another STOP of this match would come as a surprise now.
  if (owed && (s.clock.matchId !== owed.matchId || s.clock.aborted)) {
    const { matchId, cancel } = owed;
    owed = null;
    cancel(s.clock.matchId === matchId);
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
