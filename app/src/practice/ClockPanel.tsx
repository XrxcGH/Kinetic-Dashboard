// The Practice Match page's clock (the practice-real plan): large
// field-style digits, the phase pill with its words (never color alone), the bar with a tick at every period change and
// season cue, the "Hands off" note in the transition, and the sounds.
//
//   Flow     Set up match opens Setup (the checklist, practice/matchFlow.ts); Ready (focused, so Enter or Space
//            presses it) plays the 6 s countdown, and the clock starts on "Go".  Abort works in every phase: Setup and
//            the countdown stop at once, a running match asks first.
//   Captions Every sound moment is also written under the digits ("3", "Drivers, pick up your controllers", ...).
//   Sounds   On by default, FIRST's match sounds with Kinetic's own as the fallback: the Sounds switch (off mutes), the
//            volume, Test sounds (FIRST's charge, then its "Drivers" line), and Sound files ("Use my own sound" per
//            cue, desktop app only), with one status line
//            under them (sound ready, waiting for a click, or the fallback in use).  The buttons here are clicks, so
//            they get the audio ready (prepareSounds).
//
// Reduced motion: nothing here pulses or slides.
import { useId, useState, type CSSProperties } from 'react';
import type { SeasonTiming } from '@shared/season';
import { Icon } from '../components/icons';
import { Switch } from '../components/Switch';
import { Modal, askConfirm } from '../components/Modal';
import { useRobot } from '../robot/store';
import {
  abortPracticeMatch,
  practiceCaption,
  practiceClockNow,
  readyPracticeMatch,
  setPracticeCheck,
  setupPracticeMatch,
  useFollowActive,
  usePracticeClock,
} from './clockStore';
import { cueLeftText, formatMatchClock, transitionNote, type ClockState, type ClockView } from './clock';
import { CHECKLIST, checkedCount, flowFace, isChecked, type FlowState } from './matchFlow';
import { SOUND_SLOTS, countdownSchedule, matchSoundSchedule, soundStatusText, type SoundMoment, type SoundSlot } from './soundCues';
import { prepareSounds, previewSlot, setSoundSettings, testSounds, useSoundSettings, useSoundStatus } from './tones';
import { customSoundsSupported, pickCustomSound, removeCustomSound } from './soundFiles';
import { phaseGlyph } from './match';
import { plural } from '../lib/text';
import './matchRuntime';

/** The phase class of the clock (colors and the pill); the words are always shown as well. */
function phaseClass(view: ClockView, flow: FlowState): string {
  if (flow.phase === 'countdown' || flow.phase === 'waiting') return 'countdown';
  if (flow.phase === 'setup') return 'ready';
  if (view.status === 'ended') return 'ended';
  if (view.status === 'ready') return 'ready';
  if (view.handsOff) return 'transition';
  if (view.phase !== 'transition' && view.displayS <= 10) return 'last';
  if (view.endgame) return 'endgame';
  return view.phase;
}

/** The bar's ticks: every period boundary inside the match, and every cue (with its "1:00 left" words as a tooltip). */
function BarTicks({ timing }: { timing: SeasonTiming }) {
  if (!(timing.totalS > 0)) return null;
  const pct = (s: number) => `${(Math.min(timing.totalS, Math.max(0, s)) / timing.totalS) * 100}%`;
  return (
    <>
      {timing.periods.slice(1).map((p) => (
        <span key={`p-${p.id}`} className="pm-tick period" style={{ left: pct(p.startS) } as CSSProperties} title={`${p.label} starts`} aria-hidden />
      ))}
      {timing.cues.map((c) => (
        <span key={`c-${c.id}`} className={`pm-tick cue ${c.style === 'endgame' ? 'endgame' : ''}`} style={{ left: pct(c.atS) } as CSSProperties} title={`${c.label} (${cueLeftText(c)})`} aria-hidden />
      ))}
    </>
  );
}

/** The words under the bar: the long periods where they start, and the time left at each cue. */
function BarLabels({ timing }: { timing: SeasonTiming }) {
  if (!(timing.totalS > 0)) return null;
  const marks = [
    ...timing.periods.filter((p) => p.endS - p.startS >= timing.totalS * 0.12).map((p) => ({ id: `p-${p.id}`, atS: p.startS, text: p.label, cue: false })),
    ...timing.cues.map((c) => ({ id: `c-${c.id}`, atS: c.atS, text: formatMatchClock(c.remainingS), cue: true })),
  ].sort((a, b) => a.atS - b.atS);
  let last = -Infinity;
  return (
    <div className="pm-bar-labels" aria-hidden>
      {marks.map((m) => {
        const at = (Math.min(timing.totalS, Math.max(0, m.atS)) / timing.totalS) * 100;
        // no room for a word this close to the one before: its mark keeps the tooltip
        if (at - last < 12) return null;
        last = at;
        return (
          <span key={m.id} className={m.cue ? 'cue' : ''} style={{ left: `${at}%` } as CSSProperties}>
            {m.text}
          </span>
        );
      })}
    </div>
  );
}

/** "Next: FLOWER ownership unlocked at 1:00 left in TELEOP" (or the period ahead), for the line under the bar. */
function nextText(view: ClockView, timing: SeasonTiming): string {
  if (view.status === 'ended') return view.aborted ? 'The match was aborted.' : 'The match is over.';
  const cue = view.nextCue;
  if (!cue) return view.status === 'ready' ? 'No cues in these rules.' : 'No more cues.';
  const period = timing.periods.find((p) => p.id === cue.phase)?.label ?? cue.phase;
  return `Next: ${cue.label} at ${formatMatchClock(cue.remainingS)} left in ${period}`;
}

/**
 * Takes the focus only when nothing has it: the button that had it went away when the phase changed (the countdown's
 * Abort at "Go", Abort match at 0:00), so a keyboard user keeps their place.  Never takes it from another control.
 */
function takeLostFocus(el: HTMLButtonElement | null) {
  if (el && typeof document !== 'undefined' && (!document.activeElement || document.activeElement === document.body)) el.focus();
}

/** Setup: the checklist before Ready. */
function SetupChecklist({ flow, follow, competition }: { flow: FlowState; follow: boolean; competition: boolean }) {
  const headId = useId();
  const done = checkedCount(flow);
  return (
    <div className="pm-setup-list" role="group" aria-labelledby={headId}>
      <p className="pm-setup-head" id={headId}>
        Setup has no clock. Get the robot ready, then press <strong>Ready</strong>.
      </p>
      <ul>
        {CHECKLIST.map((item) => {
          const byRobot = item.id === 'initd' && !!flow.robotInit;
          const hint = byRobot
            ? `The robot reports ${flow.robotInit} in INIT.`
            : item.id === 'initd' && competition
              ? 'On the Driver Station. Competition mode reads nothing from the robot, so tick it yourself.'
              : item.hint;
          return (
            <li key={item.id}>
              <label className="checkbox pm-check">
                <input type="checkbox" checked={isChecked(flow, item.id)} disabled={byRobot} onChange={(e) => setPracticeCheck(item.id, e.target.checked)} />
                <span className="pm-check-text">
                  <span>{item.label}</span>
                  <span className="pm-check-hint">{hint}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="pm-next">
        {`${done} of ${CHECKLIST.length} checked. `}
        {follow
          ? "Ready plays the 6 s countdown. Follow the robot is on, so the match starts when the robot's Autonomous OpMode starts."
          : 'Ready plays the 6 s countdown, and AUTO starts on Go.'}
      </p>
    </div>
  );
}

/**
 * A sample of a slot's default sound for the Play button: its first moment in this season, or FIRST's countdown from
 * its start for the countdown (or the plain cue).
 */
function sampleMoment(slot: SoundSlot, timing: SeasonTiming): SoundMoment {
  const all = [...countdownSchedule(), ...matchSoundSchedule(timing)];
  return all.find((m) => m.slot === slot && (m.first || m.firstOnly)) ?? { atS: 0, slot, tone: 'cue', say: null, caption: '', first: true };
}

/** Sound files: the default sound (FIRST's, else Kinetic's) or the team's own file for each cue. */
function SoundFilesDialog({ timing, onClose }: { timing: SeasonTiming; onClose(): void }) {
  const [sounds] = useSoundSettings();
  const [busy, setBusy] = useState<SoundSlot | null>(null);
  const [errors, setErrors] = useState<Partial<Record<SoundSlot, string>>>({});
  const pick = async (slot: SoundSlot) => {
    setBusy(slot);
    try {
      const r = await pickCustomSound(slot);
      if (r) setErrors((e) => ({ ...e, [slot]: r.ok ? undefined : r.error }));
    } finally {
      setBusy(null);
    }
  };
  const reset = async (slot: SoundSlot) => {
    setBusy(slot);
    try {
      await removeCustomSound(slot);
      setErrors((e) => ({ ...e, [slot]: undefined }));
    } finally {
      setBusy(null);
    }
  };
  const play = (slot: SoundSlot) => {
    prepareSounds(true);
    void previewSlot(slot, sampleMoment(slot, timing));
  };
  return (
    <Modal
      title="Sound files"
      onClose={onClose}
      width="min(720px, calc(100vw - 32px))"
      actions={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <p className="pm-item-note">
        {customSoundsSupported
          ? "The default sounds are the official FIRST match sounds from FTC Live, with Kinetic's own as the fallback. Pick a file to use your own for a cue: Kinetic copies it into its data folder on this laptop."
          : "The default sounds are the official FIRST match sounds from FTC Live, with Kinetic's own as the fallback. Your own sound files work in the desktop app."}
      </p>
      <ul className="pm-sound-list">
        {SOUND_SLOTS.map((s) => {
          const own = sounds.custom[s.id];
          return (
            <li key={s.id} className="pm-sound-row">
              <div className="pm-sound-text">
                <span className="pm-sound-name">{s.label}</span>
                <span className="pm-check-hint">{`${s.when}. ${own ? `Your file: ${own.name}` : `Default: ${s.sound}`}.`}</span>
                {errors[s.id] && (
                  <span className="pm-sound-error" role="alert">
                    {errors[s.id]}
                  </span>
                )}
              </div>
              <div className="pm-sound-actions">
                <button type="button" className="btn small" onClick={() => play(s.id)} aria-label={`Play ${s.label}`}>
                  <Icon name="play" size={13} /> Play
                </button>
                {customSoundsSupported &&
                  (own ? (
                    <button type="button" className={`btn small ${busy === s.id ? 'busy' : ''}`} disabled={!!busy} onClick={() => void reset(s.id)} aria-label={`Use the default sound for ${s.label}`}>
                      Use the default sound
                    </button>
                  ) : (
                    <button type="button" className={`btn small ${busy === s.id ? 'busy' : ''}`} disabled={!!busy} onClick={() => void pick(s.id)} aria-label={`Use my own sound for ${s.label}`}>
                      Use my own sound…
                    </button>
                  ))}
              </div>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}

export function ClockPanel({
  view,
  timing,
  clock,
  full,
}: {
  view: ClockView;
  timing: SeasonTiming;
  clock: ClockState;
  /** Full window: the digits only, very large. */
  full?: boolean;
}) {
  const [sounds, setSounds] = useSoundSettings();
  const statusText = soundStatusText(useSoundStatus());
  const flow = usePracticeClock((s) => s.flow);
  const follow = useFollowActive();
  const competition = useRobot((s) => s.competitionLocal);
  const [filesOpen, setFilesOpen] = useState(false);
  const volId = useId();
  const running = view.status === 'running';
  const face = flowFace(flow, practiceClockNow());
  const caption = practiceCaption();
  const cls = phaseClass(view, flow);
  const glyph = face ? (flow.phase === 'setup' ? '○' : '◐') : phaseGlyph(view.status, view.handsOff);
  const pill = face ? face.label : view.status === 'ready' ? 'Not started' : view.statusText;
  const digitsText = face?.digits ?? view.clockText;
  const shown = Math.max(0, Math.ceil(view.displayS - 1e-6));
  const spoken = face?.digits
    ? `Countdown, ${face.digits}`
    : `Match clock, ${pill}, ${plural(Math.floor(shown / 60), 'minute')} ${plural(shown % 60, 'second')}${view.status === 'ended' ? '' : ' left'}`;
  const showCaption = running || flow.phase === 'countdown';

  const setUp = () => {
    // The click is the user gesture that lets the sounds start their audio.
    prepareSounds();
    setupPracticeMatch();
  };
  const ready = () => {
    prepareSounds();
    readyPracticeMatch();
  };
  const abort = async () => {
    if (!running) {
      abortPracticeMatch();
      return;
    }
    const ok = await askConfirm({
      title: 'Abort this match?',
      message: 'The clock stops now and the match ends early. What you scored so far stays on the page.',
      okLabel: 'Abort match',
      danger: true,
    });
    if (ok) abortPracticeMatch();
  };
  const toggleSounds = (on: boolean) => {
    if (on) prepareSounds(true);
    void setSoundSettings({ on });
  };

  const digits = (
    <div className={`pm-digits ${cls}`} role="timer" aria-live="off" aria-label={spoken}>
      {digitsText}
    </div>
  );
  const phasePill = (
    <span className={`pm-phase ${cls}`}>
      <span aria-hidden>{glyph}</span>
      <span className="pm-phase-text">{pill}</span>
    </span>
  );
  const captionLine = showCaption && (
    <p className="pm-caption" aria-live="polite">
      {caption ?? ''}
    </p>
  );

  if (full) {
    return (
      <div className="pm-clock full">
        {phasePill}
        {digits}
        {captionLine}
        {view.handsOff && <div className="pm-handsoff">{transitionNote(clock)}</div>}
      </div>
    );
  }

  let actions;
  if (running) {
    actions = (
      <button className="btn stop" ref={takeLostFocus} onClick={() => void abort()}>
        <Icon name="stop" /> Abort match
      </button>
    );
  } else if (flow.phase === 'setup') {
    actions = (
      <>
        <button className="btn go" onClick={ready} autoFocus title="Play the 6 s countdown; AUTO starts on Go">
          <Icon name="play" /> Ready
        </button>
        <button className="btn" onClick={() => void abort()}>
          Abort
        </button>
      </>
    );
  } else if (flow.phase !== 'idle') {
    actions = (
      <button className="btn stop" onClick={() => void abort()} autoFocus>
        <Icon name="stop" /> Abort
      </button>
    );
  } else {
    actions = (
      <button className="btn go" ref={takeLostFocus} onClick={setUp} title="Set up the robot, then press Ready for the countdown">
        <Icon name="play" /> {view.status === 'ended' ? 'Set up the next match' : 'Set up match'}
      </button>
    );
  }

  return (
    <section className="pm-clock panel" aria-label="Match clock">
      <div className="pm-clock-top">
        <div className="pm-clock-face">
          {phasePill}
          {digits}
        </div>
        <div className="pm-clock-actions">{actions}</div>
      </div>
      <div className="pm-bar" aria-hidden>
        <span className={`pm-bar-fill ${cls}`} style={{ width: `${Math.round(view.progress * 1000) / 10}%` }} />
        <BarTicks timing={timing} />
      </div>
      <BarLabels timing={timing} />
      {captionLine}
      {flow.phase === 'setup' ? <SetupChecklist flow={flow} follow={follow} competition={competition} /> : <p className="pm-next">{nextText(view, timing)}</p>}
      {view.handsOff && (
        <p className="pm-handsoff" role="status">
          <Icon name="alert" size={15} /> {transitionNote(clock)}
        </p>
      )}
      <div className="pm-tones">
        <Switch checked={sounds.on} onChange={toggleSounds} label="Sounds" title="Kinetic's own sounds and spoken cues at the field's moments; every cue is also written on screen. On by default." />
        <label className="pm-volume" htmlFor={volId}>
          <span>Volume</span>
          <input
            id={volId}
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(sounds.volume * 100)}
            disabled={!sounds.on}
            aria-valuetext={`${Math.round(sounds.volume * 100)} percent`}
            onChange={(e) => setSounds({ volume: Number(e.target.value) / 100 })}
          />
          <span className="mono pm-volume-num">{Math.round(sounds.volume * 100)}%</span>
        </label>
        <button type="button" className="btn small pm-sound-test" disabled={!sounds.on} onClick={() => void testSounds()} title="Play the AUTO charge, then the spoken Drivers line">
          Test sounds
        </button>
        <button type="button" className="btn small pm-sound-files" onClick={() => setFilesOpen(true)}>
          <Icon name="folder" size={13} /> Sound files…
        </button>
      </div>
      <p className="pm-sound-status" role="status">
        {statusText ?? ''}
      </p>
      {filesOpen && <SoundFilesDialog timing={timing} onClose={() => setFilesOpen(false)} />}
    </section>
  );
}
