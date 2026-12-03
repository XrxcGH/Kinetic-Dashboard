// Practice Match (PRACTICE-MATCH-SPEC 4.7, item 7b plan S6): a solo practice match with the season rules, for any team
// and any season (everything comes from the active season pack in Settings > Project > Season rules).
//
//   Header      The clock (practice/ClockPanel), Start or Abort, Solo or Two robots, the alliance, the pack's
//               `matchSetup` pickers, the robot link chip ("Following the robot" / "Manual"), Follow the robot, and
//               "Record this match".
//   Scoring     practice/Scorer: end of AUTO (the snapshot), during the match, at the end (the Review), and fouls.
//   Side        Totals (polite live summary every 2 s at most), ranking point bars, the reserve and tip assist, and the
//               event list with Undo (Ctrl+Z, ignored while a text field has focus) and notes.
//   Full window Only the clock and the total (a pit display); Escape or the button returns.
//   Footer      "Practice estimate. Official scores come from the referees." and the pack's source line.
//
// One column in a narrow page area, two columns when it is wide (a container query in practice.css).  With no pack: a
// plain clock and a note pointing to Season rules.  Competition mode (R704/R904): Follow the robot and the recording
// are off; the manual clock and scoring still work, because they use no radio.
//
// UI audit: while the audit runs (canvasAuditOn), window.__kineticPractice moves the clock to any period
// (jumpPracticeClock, no marks or tones) and opens the full window, so scripts/ui-audit/audit.mjs visitPractice can
// capture AUTO, the transition, TELEOP, the Review, and Full window.
import { useEffect, useMemo } from 'react';
import type { AllianceId } from '@shared/season';
import { useActiveSeason, useSeasonParams, useSeasonTiming, getSeasonTiming } from '../lib/season';
import { canvasAuditOn } from '../lib/canvasAudit';
import { isTextTarget } from '../lib/dom';
import { navigate } from '../lib/nav';
import { openExternal } from '../lib/ipc';
import { notifyError } from '../components/toast';
import { useRobot } from '../robot/store';
import { useRecorder } from '../robot/recorder';
import { Icon } from '../components/icons';
import { Switch } from '../components/Switch';
import { Callout } from '../components/pageKit';
import { Seg } from '../components/pickers';
import { sourceLine } from '@shared/season';
import {
  armPracticeClock,
  jumpPracticeClock,
  resetPracticeClock,
  setFollowRobot,
  setPracticeAlliance,
  useFollowActive,
  usePracticeClock,
  usePracticeClockView,
} from '../practice/clockStore';
import { cap, listWords, reserveView, scoreSheet, tipAssist, type ClockFacts, type MatchMode } from '../practice/match';
import { setFullWindow, setMatchMode, setMatchSetupChoice, setRecordMatch, undoMatchChange, usePracticeMatch } from '../practice/matchStore';
import { ClockPanel } from '../practice/ClockPanel';
import { Scorer } from '../practice/Scorer';
import { RpPanel, TotalsPanel } from '../practice/TotalsPanel';
import { ReservePanel } from '../practice/ReservePanel';
import { EventsList } from '../practice/EventsList';
import '../components/pageKit.css';
import '../practice/practice.css';

// ------------------------------------------------------------------------------------------------ UI audit hook

type PracticeAuditHook = {
  periods(): { id: string; kind: string; seconds: number }[];
  jump(periodId: string, remainingS: number): boolean;
  full(on: boolean): void;
  reset(): void;
};

if (canvasAuditOn()) {
  (globalThis as typeof globalThis & { __kineticPractice?: PracticeAuditHook }).__kineticPractice = {
    periods: () => getSeasonTiming().periods.map((p) => ({ id: p.id, kind: p.kind, seconds: p.seconds })),
    jump: (periodId, remainingS) => jumpPracticeClock(periodId, remainingS),
    full: (on) => setFullWindow(on),
    reset: () => {
      setFullWindow(false);
      resetPracticeClock();
    },
  };
}

const FOOTER = 'Practice estimate. Official scores come from the referees.';

// ------------------------------------------------------------------------------------------------ setup

/** A visible label and a segmented control (components/pickers Seg: one Tab stop, arrow keys move the choice). */
function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; swatch?: string }[]; onChange(v: T): void }) {
  return (
    <div className="pm-field">
      <span className="pm-field-label" aria-hidden>
        {label}
      </span>
      <Seg
        ariaLabel={label}
        value={value}
        onChange={onChange}
        options={options.map((o) => ({
          value: o.id,
          label: (
            <>
              {o.swatch && <span className={`pm-swatch ${o.swatch}`} aria-hidden />}
              {o.label}
            </>
          ),
        }))}
      />
    </div>
  );
}

function LinkChip({ competition, connected, follow, robotStarted, opMode }: { competition: boolean; connected: boolean; follow: boolean; robotStarted: boolean; opMode: string | null }) {
  if (robotStarted) {
    return (
      <span className="badge info pm-link">
        <Icon name="robot" size={13} /> {opMode ? `Started by ${opMode}` : 'Started by the robot'}
      </span>
    );
  }
  const following = !competition && follow && connected;
  return (
    <span className={`badge ${following ? 'info' : 'off'} pm-link`} title={following ? 'An AUTO OpMode start on the robot starts the match' : 'Start the match with the Start button'}>
      <Icon name={following ? 'robot' : 'clock'} size={13} /> {following ? 'Following the robot' : 'Manual'}
    </span>
  );
}

// ------------------------------------------------------------------------------------------------ page

export default function PracticePage() {
  const season = useActiveSeason();
  const pack = season.pack;
  const timing = useSeasonTiming();
  const view = usePracticeClockView(timing);
  const clock = usePracticeClock((s) => s.clock);
  const alliance: AllianceId = usePracticeClock((s) => s.alliance) ?? 'red';
  const follow = usePracticeClock((s) => s.follow);
  const followActive = useFollowActive();
  const competition = useRobot((s) => s.competitionLocal);
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const recording = useRecorder((s) => s.recording);
  const doc = usePracticeMatch((s) => s.doc);
  const mode = usePracticeMatch((s) => s.mode);
  const tier = usePracticeMatch((s) => s.eventTier);
  const matchSetup = usePracticeMatch((s) => s.matchSetup);
  const record = usePracticeMatch((s) => s.record);
  const recordingName = usePracticeMatch((s) => s.recordingName);
  const feeds = usePracticeMatch((s) => s.feeds);
  const autoConfirmed = usePracticeMatch((s) => s.autoConfirmed);
  const reviewed = usePracticeMatch((s) => s.reviewed);
  const notes = usePracticeMatch((s) => s.notes);
  const full = usePracticeMatch((s) => s.full);
  const [params] = useSeasonParams(pack);

  useEffect(() => armPracticeClock(), []);

  // Ctrl+Z: undo the last change (never while a text field has focus, so typing keeps its own undo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && usePracticeMatch.getState().full) {
        setFullWindow(false);
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || isTextTarget(e.target)) return;
      if (undoMatchChange()) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const status = view.status;
  const facts: ClockFacts = { status, matchS: status === 'ready' ? null : view.matchS };
  const ended = status === 'ended';
  const result = useMemo(
    () => (pack ? scoreSheet(pack, doc.sheet, { alliance, mode, eventTier: tier, matchSetup, final: ended }) : null),
    [pack, doc.sheet, alliance, mode, tier, matchSetup, ended],
  );
  const reserve = pack && result ? reserveView(pack, doc.sheet, result, facts) : null;
  const assist = pack && result ? tipAssist(pack, doc.sheet, feeds, params, result) : null;
  const missingSetup = pack ? pack.matchSetup.filter((m) => !matchSetup[m.id]).map((m) => m.label) : [];

  if (full) {
    return (
      <div className="pm-fullwin fade-in" data-practice-full>
        {/* First in the DOM, so the focus order matches what is seen; it takes the focus from the Full window button. */}
        <button className="btn pm-fullwin-exit" onClick={() => setFullWindow(false)} autoFocus>
          <Icon name="x" /> Exit full window
        </button>
        <ClockPanel view={view} timing={timing} clock={clock} full />
        {result && <TotalsPanel result={result} big />}
      </div>
    );
  }

  const header = (
    <div className="page-header">
      <h1>Practice Match</h1>
      <span className="page-sub">{pack ? `${pack.name} ${pack.years}: the clock, scoring, and ranking points from your season rules.` : 'A match clock for practice.'}</span>
      <div className="toolbar">
        <button className="btn" onClick={() => setFullWindow(true)} title="Show only the clock and the total (for a pit display). Escape returns.">
          <Icon name="desktop" /> Full window
        </button>
      </div>
    </div>
  );

  const compNote = competition && (
    <Callout kind="warn" className="pm-callout">
      Competition mode is on (R704 and R904): Follow the robot and recording are off. The manual clock and scoring still work, because they use no radio.
    </Callout>
  );

  if (!pack || !result) {
    return (
      <div className="pm-page fade-in">
        {header}
        {compNote}
        <ClockPanel view={view} timing={timing} clock={clock} />
        <Callout kind="info" className="pm-callout">
          <p>
            No season rules are chosen, so this is a plain match clock (AUTO {timing.autoS} s, TELEOP {timing.teleopS} s). Pick a season in Settings &gt; Project &gt; Season rules to score a practice match.
          </p>
          <button className="btn small" onClick={() => navigate('settings', { section: 'season' })}>
            Open Season rules
          </button>
        </Callout>
        <p className="pm-footer">{FOOTER}</p>
      </div>
    );
  }

  const modeOptions: { id: MatchMode; label: string }[] = [
    { id: 'solo', label: 'Solo: our robot' },
    { id: 'two', label: pack.robotsPerAlliance === 2 ? 'Two robots' : `${pack.robotsPerAlliance} robots` },
  ];
  const allianceOptions = pack.alliances.map((a) => ({ id: a, label: cap(a), swatch: a }));

  return (
    <div className="pm-page fade-in">
      {header}
      {compNote}
      <div className="pm-top">
        <ClockPanel view={view} timing={timing} clock={clock} />
        <section className="pm-setup panel" aria-label="Match setup">
          <div className="pm-setup-row">
            <Segmented label="Robots" value={mode} options={modeOptions} onChange={setMatchMode} />
            <Segmented label="Alliance" value={alliance} options={allianceOptions} onChange={(a) => setPracticeAlliance(a)} />
          </div>
          {pack.matchSetup.length > 0 && (
            <div className="pm-setup-row">
              {pack.matchSetup.map((m) => (
                <label key={m.id} className="pm-field">
                  <span className="pm-field-label">{m.label}</span>
                  <select className="select small" value={matchSetup[m.id] ?? ''} onChange={(e) => setMatchSetupChoice(m.id, e.target.value || null)}>
                    <option value="">Pick before the start</option>
                    {m.choices.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          <div className="pm-setup-row">
            <LinkChip competition={competition} connected={connected} follow={follow} robotStarted={clock.source === 'robot' && status !== 'ready'} opMode={clock.autoOpMode} />
            <Switch
              checked={followActive}
              disabled={competition}
              onChange={setFollowRobot}
              label={competition ? 'Follow the robot (Off: competition mode)' : 'Follow the robot'}
              title="Start the match when an AUTO OpMode starts on the robot"
            />
            <Switch
              checked={record && !competition}
              disabled={competition}
              onChange={setRecordMatch}
              label={competition ? 'Record this match (Off: competition mode)' : 'Record this match'}
              title="Record the robot's messages during the match, named after the match"
            />
          </div>
          <p className="pm-item-note">
            {recordingName && recording
              ? `Recording ${recordingName}.`
              : competition
                ? 'Nothing is sent to or recorded from the robot in competition mode.'
                : connected
                  ? record
                    ? 'A recording starts with the match and stops at its end.'
                    : 'This match is not recorded.'
                  : 'Not connected: the match runs on the manual clock, and nothing is recorded.'}
          </p>
          {missingSetup.length > 0 && <p className="pm-item-note">{`Pick the ${listWords(missingSetup)} to score the pattern.`}</p>}
        </section>
      </div>

      <div className="pm-layout">
        <div className="pm-main">
          <Scorer pack={pack} sheet={doc.sheet} result={result} clock={facts} mode={mode} alliance={alliance} autoConfirmed={autoConfirmed} reviewed={reviewed} />
        </div>
        <div className="pm-side">
          <TotalsPanel result={result} />
          <RpPanel pack={pack} result={result} mode={mode} tier={tier} />
          <ReservePanel pack={pack} reserve={reserve} assist={assist} />
          <EventsList doc={doc} notes={notes} />
        </div>
      </div>

      <footer className="pm-footer">
        <p>{FOOTER}</p>
        <p>
          {sourceLine(pack)}.{' '}
          <button type="button" className="btn small ghost" onClick={() => openExternal(pack.source.url, (e) => notifyError('Could not open the page', e))}>
            <Icon name="external" size={13} /> Open the manual
          </button>
        </p>
      </footer>
    </div>
  );
}
