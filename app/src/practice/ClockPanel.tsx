// The Practice Match page's clock (PRACTICE-MATCH-SPEC 4.6 and 4.7, item 7b plan S6): large field-style digits, the
// phase pill with its words (never color alone), the bar with a tick at every period change and season cue, the
// "Hands off" note in the transition, Start and Abort (with a confirmation), and the tones switch and volume.
//
// Tones are off by default.  Turning them on, and the Start click, are the only places that create the AudioContext
// (prepareTones), because audio may only start from a user gesture.  Reduced motion: nothing here pulses or slides.
import { useId, type CSSProperties } from 'react';
import type { SeasonTiming } from '@shared/season';
import { Icon } from '../components/icons';
import { Switch } from '../components/Switch';
import { askConfirm } from '../components/Modal';
import { abortPracticeMatch, startPracticeMatch } from './clockStore';
import { cueLeftText, formatMatchClock, transitionNote, type ClockState, type ClockView } from './clock';
import { prepareTones, setToneSettings, useToneSettings } from './tones';
import { phaseGlyph } from './match';

/** The phase class of the clock (colors and the pill); the words are always shown as well. */
function phaseClass(view: ClockView): string {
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

/** "Next: FLOWER ownership unlocked at 1:00 left in TELEOP" (or the period ahead), for the line under the bar. */
function nextText(view: ClockView, timing: SeasonTiming): string {
  if (view.status === 'ended') return view.aborted ? 'The match was aborted.' : 'The match is over.';
  const cue = view.nextCue;
  if (!cue) return view.status === 'ready' ? 'No cues in these rules.' : 'No more cues.';
  const period = timing.periods.find((p) => p.id === cue.phase)?.label ?? cue.phase;
  return `Next: ${cue.label} at ${formatMatchClock(cue.remainingS)} left in ${period}`;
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
  const [tones, setTones] = useToneSettings();
  const volId = useId();
  const running = view.status === 'running';
  const cls = phaseClass(view);
  const glyph = phaseGlyph(view.status, view.handsOff);
  const pill = view.status === 'ready' ? 'Ready' : view.statusText;
  const shown = Math.max(0, Math.ceil(view.displayS - 1e-6));
  const spoken = `${Math.floor(shown / 60)} minutes ${shown % 60} seconds`;

  const start = () => {
    // The click is the user gesture that lets the tones start their audio.
    if (tones.on) prepareTones(true);
    startPracticeMatch();
  };
  const abort = async () => {
    const ok = await askConfirm({
      title: 'Abort this match?',
      message: 'The clock stops now and the match ends early. What you scored so far stays on the page.',
      okLabel: 'Abort match',
      danger: true,
    });
    if (ok) abortPracticeMatch();
  };
  const toggleTones = (on: boolean) => {
    if (on) prepareTones(true);
    void setToneSettings({ on });
  };

  const digits = (
    <div className={`pm-digits ${cls}`} role="timer" aria-live="off" aria-label={`Match clock, ${pill}, ${spoken}${view.status === 'ended' ? '' : ' left'}`}>
      {view.clockText}
    </div>
  );
  const phasePill = (
    <span className={`pm-phase ${cls}`}>
      <span aria-hidden>{glyph}</span>
      <span className="pm-phase-text">{pill}</span>
    </span>
  );

  if (full) {
    return (
      <div className="pm-clock full">
        {phasePill}
        {digits}
        {view.handsOff && <div className="pm-handsoff">{transitionNote(clock)}</div>}
      </div>
    );
  }

  return (
    <section className="pm-clock panel" aria-label="Match clock">
      <div className="pm-clock-top">
        <div className="pm-clock-face">
          {phasePill}
          {digits}
        </div>
        <div className="pm-clock-actions">
          {running ? (
            <button className="btn stop" onClick={() => void abort()}>
              <Icon name="stop" /> Abort match
            </button>
          ) : (
            <button className="btn go" onClick={start} title="Start the match clock now (no robot needed)">
              <Icon name="play" /> {view.status === 'ended' ? 'Start a new match' : 'Start match'}
            </button>
          )}
        </div>
      </div>
      <div className="pm-bar" aria-hidden>
        <span className={`pm-bar-fill ${cls}`} style={{ width: `${Math.round(view.progress * 1000) / 10}%` }} />
        <BarTicks timing={timing} />
      </div>
      <p className="pm-next">{nextText(view, timing)}</p>
      {view.handsOff && (
        <p className="pm-handsoff" role="status">
          <Icon name="alert" size={15} /> {transitionNote(clock)}
        </p>
      )}
      <div className="pm-tones">
        <Switch checked={tones.on} onChange={toggleTones} label="Tones" title="Short tones made by Kinetic at the start, the end of AUTO, the start of TELEOP, each cue, and the end. Off by default." />
        <label className="pm-volume" htmlFor={volId}>
          <span>Volume</span>
          <input
            id={volId}
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(tones.volume * 100)}
            disabled={!tones.on}
            aria-valuetext={`${Math.round(tones.volume * 100)} percent`}
            onChange={(e) => setTones({ volume: Number(e.target.value) / 100 })}
          />
          <span className="mono pm-volume-num">{Math.round(tones.volume * 100)}%</span>
        </label>
      </div>
    </section>
  );
}
