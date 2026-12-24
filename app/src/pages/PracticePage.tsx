// Practice Match: a solo practice match with the season rules, for any team
// and any season (everything comes from the active season pack in Settings > Project > Season rules).
//
//   Header      The clock (practice/ClockPanel: Setup, Ready and the countdown, Abort, and the sounds), Solo or Two robots, the alliance, the pack's
//               `matchSetup` pickers, the robot link chip ("Following the robot" / "Manual"), Follow the robot, and
//               "Record this match".
//   Scoring     practice/Scorer: end of AUTO (the snapshot), during the match, at the end (the Review), and fouls.
//   Side        Totals (polite live summary every 2 s at most), ranking point bars, the reserve and tip assist, and the
//               event list with Undo (Ctrl+Z, ignored while a text field has focus) and notes.
//   Full window Only the clock and the total (a pit display); Escape or the button returns.
//   Robot       practice/RobotEventChips: the robot's scoreCount changes as chips to confirm (applied by
//               themselves for the simulator), gauges at the end, the held readout, and launchCount feeding the tip
//               assist (the larger of the robot's count and the shot log's).
//   Log         practice/SessionView: Save to log, Save to project (Markdown, only on request), exports, and the
//               session view of the day.  Opened from Test Day's Practice match button, a save attaches the match
//               summary to that checklist step (testday/session.ts appendCapture).
//   Footer      "Practice estimate. Official scores come from the referees." and the pack's source line.
//   Sim match   (practice/simMatch.ts) Offered only while the robot link is the
//               simulator and competition mode is off.  The simulator's autonomous START starts the clock (Follow the
//               robot), its tips apply by themselves (source "simulator", RobotEventChips), LEAVE and AUTO PARK are set
//               from its pose when AUTO ends (the Auto Builder estimate's judge), and its gauges fill the Review's
//               at-rest counts when the match ends (never during it).  Labeled "simulated, demo model".
//
// One column in a narrow page area, two columns when it is wide (practice/styles/page.css).  With no pack: a
// plain clock and a note pointing to Season rules.  Competition mode (R704/R904): Kinetic sends nothing to the robot and
// reads nothing from it (Follow the robot, the STOPs of practice/matchRuntime.ts, the recording, and robot events are
// off); the clock, its sounds, scoring, and the practice log still work, because they use no radio.
//
// UI audit: while the audit runs (canvasAuditOn), window.__kineticPractice moves the clock to any period
// (jumpPracticeClock, no marks or sounds), opens Setup, opens the full window, and shows a sample practice log and robot events
// (never saved), so scripts/ui-audit/visits/practice.mjs visitPractice can capture AUTO, the transition, TELEOP, the Review,
// Full window, and the practice log; `simSample` shows a sample Sim match snapshot and Review prefill (never applied).
import { useEffect, useMemo } from 'react';
import type { AllianceId } from '@shared/season';
import { activeSeason, seasonGapText, todayIso, useActiveSeason, useSeasonParams, useSeasonTiming, getSeasonTiming } from '../lib/season';
import { canvasAuditOn } from '../lib/canvasAudit';
import { isTextTarget } from '../lib/dom';
import { navigate, useNav } from '../lib/nav';
import { openExternal } from '../lib/ipc';
import { notifyError } from '../components/toast';
import { isModKey } from '../lib/platform';
import { useRobot } from '../robot/store';
import { useRecorder } from '../robot/recorder';
import { listText } from '../lib/text';
import { AllianceMark } from '../components/AllianceMark';
import { Icon } from '../components/icons';
import { Switch } from '../components/Switch';
import { Callout } from '../components/pageKit';
import { Seg } from '../components/pickers';
import { assessList, sourceLine } from '@shared/season';
import {
  abortPracticeMatch,
  armPracticeClock,
  jumpPracticeClock,
  onPracticeClockEvent,
  resetPracticeClock,
  setFollowRobot,
  setPracticeAlliance,
  setupPracticeMatch,
  useFollowActive,
  usePracticeClock,
  usePracticeClockView,
} from '../practice/clockStore';
import { cap, listWords, reserveView, scoreSheet, tipAssist, type ClockFacts, type MatchMode } from '../practice/match';
import { setFullWindow, setMatchMode, setMatchSetupChoice, setRecordMatch, undoMatchChange, usePracticeMatch } from '../practice/matchStore';
import { applyMatchChange, confirmAutoSnapshot, setMatchSource, setSimMatchId, setSimPrefill, setSimSnapshot } from '../practice/matchStore';
import {
  autoEndSnapshot,
  effectiveMatchSource,
  endsAuto,
  gaugeAchievements,
  gaugeValues,
  judgeProject,
  poseInProjectFrame,
  poseJudgedLabels,
  prefillChanges,
  reviewPrefill,
  simLabel,
  simMatchAvailable,
  simTipCounts,
  startsSimMatch,
  type JudgeRobot,
  type SimLink,
} from '../practice/simMatch';
import { requestFieldProject, useFieldProject } from '../field/projectInfo';
import { mainPoseTopic } from '../robot/poseRank';
import { publishedRobotSize, topicFrameOf } from '../widgets/special/fieldConfig';
import { ClockPanel } from '../practice/ClockPanel';
import { Scorer, type SimScorer } from '../practice/Scorer';
import { RpPanel, TotalsPanel } from '../practice/TotalsPanel';
import { ReservePanel } from '../practice/ReservePanel';
import { EventsList } from '../practice/EventsList';
import { SaveExportPanel, SessionView, setPracticeLogSample, type TestDayLink } from '../practice/SessionView';
import { RobotEventChips, setRobotReportsSample, useRobotLaunchFeeds } from '../practice/RobotEventChips';
import { practiceSummaryText, type PracticeMatch } from '../practice/record';
import { GameValueCard } from '../practice/GameValueCard';
import { StatsPanel } from '../practice/StatsPanel';
import { appendCapture } from './testday/session';
import '../components/pageKit.css';
import '../practice/practice.css';

// ------------------------------------------------------------------------------------------------ UI audit hook

type PracticeAuditHook = {
  periods(): { id: string; kind: string; seconds: number }[];
  jump(periodId: string, remainingS: number): boolean;
  /** Opens (true) or closes (false) Setup with its checklist. */
  setup(on: boolean): boolean;
  full(on: boolean): void;
  /** A sample practice log and robot events (never saved or applied), for the layout checks; false with no season rules. */
  sample(on: boolean): boolean;
  /** Sim match with a sample end-of-AUTO snapshot and Review prefill (never applied); false with no season rules. */
  simSample(on: boolean): boolean;
  reset(): void;
};

function showSample(on: boolean): boolean {
  const pack = activeSeason().pack;
  setPracticeLogSample(on, pack);
  setRobotReportsSample(on, pack);
  return !!pack;
}

/** The audit's Sim match sample: LEAVE judged met and PARK not, and the first at-rest count filled with 3 (never applied). */
function showSimSample(on: boolean): boolean {
  const pack = activeSeason().pack;
  if (!on || !pack) {
    setSimSnapshot(null);
    setSimPrefill([]);
    setMatchSource('manual');
    return on && !!pack;
  }
  setMatchSource('sim');
  const parts = pack.achievements
    .filter((a) => a.id === 'leave' || a.id === 'park')
    .map((a, i) => ({ id: a.id, label: a.label, kind: 'pose' as const, met: i === 0, count: i === 0 ? 1 : 0, points: i === 0 ? (a.points?.auto ?? 0) : 0 }));
  setSimSnapshot({ parts, changes: [], defaultRobot: false });
  const atRest = pack.achievements.find((a) => a.input === 'counter' && assessList(a).includes('atRest'));
  setSimPrefill(atRest ? reviewPrefill(pack, { [atRest.id]: 3 }, 'ended') : []);
  return true;
}

if (canvasAuditOn()) {
  (globalThis as typeof globalThis & { __kineticPractice?: PracticeAuditHook }).__kineticPractice = {
    periods: () => getSeasonTiming().periods.map((p) => ({ id: p.id, kind: p.kind, seconds: p.seconds })),
    jump: (periodId, remainingS) => jumpPracticeClock(periodId, remainingS),
    setup: (on) => {
      if (on) return setupPracticeMatch();
      if (usePracticeClock.getState().flow.phase !== 'idle') abortPracticeMatch();
      return true;
    },
    full: (on) => setFullWindow(on),
    sample: showSample,
    simSample: showSimSample,
    reset: () => {
      setFullWindow(false);
      void showSample(false);
      void showSimSample(false);
      resetPracticeClock();
    },
  };
}

// ------------------------------------------------------------------------------------------------ Sim match

function simLinkNow(): SimLink {
  const r = useRobot.getState();
  return { sim: r.hello?.robot?.sim === true, competition: r.competitionLocal };
}

/** The robot outline to judge LEAVE and PARK with: the project's robot, else the size the robot code publishes. */
function judgeRobotNow(): { robot: JudgeRobot | null; fieldSizeIn: number | null } {
  const fp = useFieldProject.getState().project;
  if (fp) {
    const robot: JudgeRobot = { w: fp.robot.w, l: fp.robot.l };
    if (fp.frameIn) robot.frameIn = fp.frameIn;
    if (fp.bumperIn !== undefined) robot.bumperIn = fp.bumperIn;
    if (fp.trackingOffset) robot.trackingOffset = fp.trackingOffset;
    return { robot, fieldSizeIn: fp.fieldSizeIn };
  }
  const r = useRobot.getState();
  const pose = mainPoseTopic(r.topics);
  const size = (pose ? r.topics[pose]?.meta?.robot : undefined) ?? publishedRobotSize(r);
  return { robot: size ? { w: size.w, l: size.l } : null, fieldSizeIn: null };
}

// The sim match at run time: a start by the simulator's autonomous OpMode marks the match, AUTO's end snapshots LEAVE
// and AUTO PARK from the simulator's pose, and the end fills the at-rest counts from its gauges.  Each change goes on the
// sheet with the source "simulator" (logged and undoable like any change).
onPracticeClockEvent((ev, state) => {
  const m = usePracticeMatch.getState();
  const link = simLinkNow();
  if (ev.type === 'start') {
    if (startsSimMatch(ev, m.source, link)) setSimMatchId(ev.matchId);
    return;
  }
  const pack = activeSeason().pack;
  if (!pack || !m.simMatchId || m.simMatchId !== state.matchId || effectiveMatchSource(m.source, link) !== 'sim') return;
  const r = useRobot.getState();
  if (endsAuto(ev, state.timing.periods)) {
    const { robot, fieldSizeIn } = judgeRobotNow();
    const { project, robotKnown } = judgeProject(robot, fieldSizeIn);
    const poseName = mainPoseTopic(r.topics);
    const pose = poseName ? poseInProjectFrame(r.values[poseName], topicFrameOf(r.topics[poseName], 'auto'), project) : null;
    const snapshot = autoEndSnapshot(pack, project, pose, usePracticeClock.getState().alliance ?? 'red', robotKnown);
    for (const c of snapshot.changes) applyMatchChange(c, 'simulator');
    setSimSnapshot(snapshot);
    if (snapshot.changes.length) confirmAutoSnapshot(true);
  } else if (ev.type === 'end') {
    const prefill = reviewPrefill(pack, gaugeValues(r.topics, r.values), state.status);
    for (const c of prefillChanges(prefill, usePracticeMatch.getState().doc.sheet)) applyMatchChange(c, 'simulator');
    setSimPrefill(prefill);
  }
});

const FOOTER = 'Practice estimate. Official scores come from the referees.';

// ------------------------------------------------------------------------------------------------ Test Day link

/** The Test Day step in the navigation params (Test Day's Practice match button), or null. */
function testDayLink(v: unknown): TestDayLink | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.file !== 'string' || !o.file || typeof o.itemId !== 'string' || !o.itemId) return null;
  const raw = typeof o.step === 'string' && o.step.trim() ? o.step : o.itemId;
  const step = raw.replace(/[*_`]/g, '').trim();
  return { file: o.file, itemId: o.itemId, step: step.length > 60 ? `${step.slice(0, 57)}…` : step };
}

/** Matches already attached to a step (match id + step), so saving the same match again does not attach it twice. */
const attachedToTestDay = new Set<string>();

/** After a save: attaches the match summary to the Test Day step that opened the page (once per match). */
function attachToTestDay(link: TestDayLink | null, rec: PracticeMatch): string {
  if (!link) return '';
  const key = `${rec.id}@${link.file}#${link.itemId}`;
  if (attachedToTestDay.has(key)) return '';
  if (!appendCapture(link.file, link.itemId, practiceSummaryText(rec))) return 'The summary could not be attached to Test Day (the browser storage is full or blocked).';
  attachedToTestDay.add(key);
  return `Its summary is attached to Test Day step ${link.step}.`;
}

// ------------------------------------------------------------------------------------------------ setup

/** A visible label and a segmented control (components/pickers Seg: one Tab stop, arrow keys move the choice). */
function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; alliance?: 'red' | 'blue' }[]; onChange(v: T): void }) {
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
              {o.alliance && <AllianceMark alliance={o.alliance} />}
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
    <span className={`badge ${following ? 'info' : 'off'} pm-link`} title={following ? 'An Autonomous OpMode start on the robot starts the match' : 'The match starts on Go, at the end of the countdown'}>
      <Icon name={following ? 'robot' : 'clock'} size={13} /> {following ? 'Starts with the robot’s AUTO' : 'Starts on Go'}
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
  const navParams = useNav((s) => s.params);
  const testday = useMemo(() => testDayLink(navParams.testday), [navParams]);
  const robotFeeds = useRobotLaunchFeeds(pack);
  const simRobot = useRobot((s) => s.hello?.robot?.sim === true);
  const topics = useRobot((s) => s.topics);
  const chosenSource = usePracticeMatch((s) => s.source);
  const simMatchId = usePracticeMatch((s) => s.simMatchId);
  const simSnapshot = usePracticeMatch((s) => s.simSnapshot);
  const simPrefill = usePracticeMatch((s) => s.simPrefill);
  const simLink: SimLink = { sim: simRobot, competition };
  const simOffered = simMatchAvailable(simLink);
  const simOn = effectiveMatchSource(chosenSource, simLink) === 'sim';
  const tipCounts = useMemo(() => simTipCounts(pack, topics), [pack, topics]);
  const simGauges = useMemo(() => gaugeAchievements(topics), [topics]);
  const poseLabels = useMemo(() => (pack ? poseJudgedLabels(pack) : []), [pack]);

  useEffect(() => armPracticeClock(), []);
  // Sim match judges LEAVE and PARK with the project's robot outline (loaded once, like the Field widget does).
  useEffect(() => {
    if (simOn) requestFieldProject();
  }, [simOn]);

  // Ctrl+Z (Command+Z on macOS): undo the last change (never while a text field has focus, so typing keeps its own
  // undo, and never while a dialog is open, so a confirmation or another page's dialog keeps its keys).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"]')) return;
      if (e.key === 'Escape' && usePracticeMatch.getState().full) {
        setFullWindow(false);
        return;
      }
      if (!isModKey(e) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || isTextTarget(e.target)) return;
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
  // The tip assist counts the shot log's launches or the robot's launchCount, whichever is larger (a launch in both
  // counts once).
  const shotAssist = pack && result ? tipAssist(pack, doc.sheet, feeds, params, result) : null;
  const robotAssist = pack && result && Object.keys(robotFeeds).length ? tipAssist(pack, doc.sheet, robotFeeds, params, result) : null;
  const assist = robotAssist && (!shotAssist || robotAssist.launched > shotAssist.launched) ? { ...robotAssist, text: `${robotAssist.text}, from the robot's launch count` } : shotAssist;
  const missingSetup = pack ? pack.matchSetup.filter((m) => !matchSetup[m.id]).map((m) => m.label) : [];
  // The scorer shows the Sim match parts before a start and for the sim match itself (a manual Start is scored by hand).
  const simMatchNow = simOn && (status === 'ready' || (simMatchId != null && simMatchId === clock.matchId));
  const simScorer: SimScorer | null = simMatchNow
    ? { tipAchievement: tipCounts.achievement, tipLabel: simLabel(tipCounts), snapshot: simSnapshot, poseLabels, gauges: simGauges, prefill: simPrefill }
    : null;
  const simNote = !simOn
    ? null
    : !followActive
      ? 'Sim match: turn on Follow the robot, so the simulator’s autonomous START starts the match.'
      : status === 'ready'
        ? `Sim match: start an autonomous OpMode in the simulator to start the match. Its counts score it, labeled “${simLabel(tipCounts)}.”`
        : simMatchNow
          ? `Sim match: scored from the simulator’s counts, labeled “${simLabel(tipCounts)}.”`
          : 'This match was started with the Start button, so it is scored by hand. Start an autonomous OpMode in the simulator for a Sim match.';
  const toggleSim = (on: boolean) => {
    setMatchSource(on ? 'sim' : 'manual');
    if (on) setFollowRobot(true);
  };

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
        <button className="btn" onClick={() => setFullWindow(true)} title="Show only the clock and the total (for a pit display). Escape returns, and stops a running OpMode.">
          <Icon name="desktop" /> Full window
        </button>
      </div>
    </div>
  );

  const ruleIds = (pack?.rules ?? []).filter((r) => r.role).map((r) => r.id);
  const compNote = competition && (
    <Callout kind="warn" className="pm-callout">
      Competition mode is on{ruleIds.length ? ` (${listText(ruleIds)})` : ''}: Kinetic sends nothing to the robot and reads nothing from it, so Follow the robot, the STOPs at the end of AUTO and at 0:00, recording, and robot events are off. The clock, its sounds, scoring, and the practice log still work, because they use no radio.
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
        <SessionView pack={null} />
        <p className="pm-footer">{FOOTER}</p>
      </div>
    );
  }

  const gap = seasonGapText(season, todayIso());
  const modeOptions: { id: MatchMode; label: string }[] = [
    { id: 'solo', label: 'Solo: our robot' },
    { id: 'two', label: pack.robotsPerAlliance === 2 ? 'Two robots' : `${pack.robotsPerAlliance} robots` },
  ];
  const allianceOptions = pack.alliances.map((a) => ({ id: a, label: cap(a), alliance: a }));

  return (
    <div className="pm-page fade-in">
      {header}
      {compNote}
      {gap && (
        <Callout kind="warn" className="pm-callout">
          <p>{gap}</p>
          <button className="btn small" onClick={() => navigate('settings', { section: 'season' })}>
            Open Season rules
          </button>
        </Callout>
      )}
      {testday && (
        <Callout kind="info" className="pm-callout">
          <p>{`Opened from Test Day step ${testday.step}. Save the match to the log to attach its summary to that step.`}</p>
          <button className="btn small" onClick={() => navigate('testday')}>
            <Icon name="arrowLeft" size={13} /> Back to Test Day
          </button>
        </Callout>
      )}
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
          <div className="pm-setup-row pm-setup-switches">
            <Switch
              checked={followActive}
              disabled={competition}
              onChange={setFollowRobot}
              label={competition ? 'Follow the robot (Off: competition mode)' : 'Follow the robot'}
              title="Off by default: the clock starts on Go. On: the clock starts when an Autonomous OpMode starts on the robot."
            />
            <Switch
              checked={record && !competition}
              disabled={competition}
              onChange={setRecordMatch}
              label={competition ? 'Record this match (Off: competition mode)' : 'Record this match'}
              title="Record the robot's messages during the match, named after the match"
            />
            {simOffered && (
              <Switch
                checked={simOn}
                onChange={toggleSim}
                label="Sim match"
                title="Score the simulator's match: its autonomous START starts the clock, and its counts and pose score it"
              />
            )}
            <LinkChip competition={competition} connected={connected} follow={follow} robotStarted={clock.source === 'robot' && status !== 'ready'} opMode={clock.autoOpMode} />
          </div>
          {simNote && (
            <p className="pm-item-note" data-practice-sim>
              <Icon name="robot" size={13} /> {simNote}
            </p>
          )}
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
          <Scorer pack={pack} sheet={doc.sheet} result={result} clock={facts} mode={mode} alliance={alliance} autoConfirmed={autoConfirmed} reviewed={reviewed} sim={simScorer} />
        </div>
        <div className="pm-side">
          <RobotEventChips pack={pack} />
          <TotalsPanel result={result} />
          <RpPanel pack={pack} result={result} mode={mode} tier={tier} />
          <ReservePanel pack={pack} reserve={reserve} assist={assist} />
          <EventsList doc={doc} notes={notes} />
          <SaveExportPanel pack={pack} params={params} testday={testday} ended={ended} onSaved={(rec) => attachToTestDay(testday, rec)} />
        </div>
      </div>

      <GameValueCard pack={pack} />

      <SessionView pack={pack} />
      <StatsPanel pack={pack} />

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
