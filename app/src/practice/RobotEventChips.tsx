// Robot-reported game counts on the Practice Match page (PRACTICE-MATCH-SPEC 4.7 "Robot events" and 4.12; item 7b plan
// S10b).  The pure discovery and diff are practice/robotEvents.ts; this file is the run-time part and its two views.
//
//   Chips        A `scoreCount` rise during a running practice match becomes a chip "Robot reports: HIVE TIP
//                (Score/Tips)" with Confirm and Dismiss.  Confirm adds the counter change at the match time it was
//                reported (source: robot).  With the simulator (`hello.robot.sim`), the change is applied at once
//                (source: simulator) and no chip shows.  At the end of the match, each gauge (a number topic with meta
//                `achievement`) offers its last value as the at-rest count (the simulator's is applied).  Counts for
//                the other alliance, or for an achievement that is not a counter, are not offered (a note says why).
//   Held         `heldCount` topics: "Held 3 of 4 (G407)" against the pack's possession rule, with the words "risk of
//                G407" above the limit (never color alone).  Shown on the Practice page and on Shooter & Vision.
//   Launches     `launchCount` rises during a running match feed the tip assist (`useRobotLaunchFeeds`); the page
//                shows whichever is larger, the robot's count or the shot log's, so a launch logged in both counts once.
//   Off          In competition mode (R704 and R904) nothing is read from the robot: no chips, no held readout, and
//                no launches.  Nothing is ever sent to the robot from here.
//
// The watcher starts when this module loads (`connectRobotEvents`, idempotent), so a match that Follow the robot starts
// from another page still collects its chips; they show when the Practice page opens.
import { useMemo } from 'react';
import { create } from 'zustand';
import type { AllianceId, SeasonPack } from '@shared/season';
import type { TopicInfo } from '@shared/protocol';
import { onRobotMessage, useRobot } from '../robot/store';
import { Icon } from '../components/icons';
import { onPracticeClockEvent, practiceShotMatch, usePracticeClock } from './clockStore';
import { applyMatchChange } from './matchStore';
import { cap, feedingResult, finalPeriod, matchTimeText, type ShotFeeds } from './match';
import {
  diffRobotCounts,
  discoverRobotCounts,
  gaugeTotals,
  heldReadout,
  heldTotal,
  newRobotCountState,
  possessionLimit,
  resetRobotCounts,
  type RobotCountState,
  type RobotCountTopic,
} from './robotEvents';
import { activeSeason } from '../lib/season';

// ------------------------------------------------------------------------------------------------ store

export interface RobotChip {
  id: number;
  matchId: string;
  /** `score`: a counter change; `gauge`: an at-rest count offered at the end. */
  kind: 'score' | 'gauge';
  topic: string;
  achievement: string;
  /** `score`: the rise; `gauge`: 0. */
  delta: number;
  /** The topic's value. */
  value: number;
  /** Match time it was reported (null for a gauge: it fills the final count). */
  matchS: number | null;
}

export interface RobotLaunch {
  matchId: string;
  matchS: number;
  count: number;
}

export interface RobotReportsStore {
  chips: RobotChip[];
  launches: RobotLaunch[];
  /** Why some robot counts are not offered (unique sentences). */
  notes: string[];
  /** The UI audit's sample is showing (nothing real is in the store). */
  sample: boolean;
}

export const useRobotReports = create<RobotReportsStore>(() => ({ chips: [], launches: [], notes: [], sample: false }));

let nextChip = 1;

function addNote(text: string) {
  const s = useRobotReports.getState();
  if (!s.notes.includes(text)) useRobotReports.setState({ notes: [...s.notes, text].slice(-6) });
}

const isSim = () => useRobot.getState().hello?.robot?.sim === true;
const offline = () => useRobot.getState().competitionLocal;
const ourAlliance = (): AllianceId => usePracticeClock.getState().alliance ?? 'red';

/** Confirms a chip: the change goes on the sheet (source: robot). */
export function confirmRobotChip(id: number): boolean {
  const chip = useRobotReports.getState().chips.find((c) => c.id === id);
  if (!chip) return false;
  const ok = applyChip(chip, 'robot');
  dismissRobotChip(id);
  return ok;
}

export function dismissRobotChip(id: number): void {
  useRobotReports.setState((s) => ({ chips: s.chips.filter((c) => c.id !== id) }));
}

export function confirmAllRobotChips(): void {
  for (const c of [...useRobotReports.getState().chips]) confirmRobotChip(c.id);
}

export function dismissAllRobotChips(): void {
  useRobotReports.setState({ chips: [] });
}

function applyChip(chip: RobotChip, source: 'robot' | 'simulator'): boolean {
  if (useRobotReports.getState().sample) return false;
  const pack = activeSeason().pack;
  const a = pack?.achievements.find((x) => x.id === chip.achievement);
  if (!pack || !a) return false;
  if (chip.kind === 'gauge') return applyMatchChange({ kind: 'set', achievement: a.id, period: finalPeriod(a), value: chip.value }, source);
  if (chip.matchS == null) return false;
  return applyMatchChange({ kind: 'counter', achievement: a.id, delta: chip.delta, atS: chip.matchS }, source);
}

/** The chip, applied at once for the simulator, or offered. */
function report(chip: Omit<RobotChip, 'id'>) {
  const c: RobotChip = { ...chip, id: nextChip++ };
  if (isSim()) {
    applyChip(c, 'simulator');
    return;
  }
  useRobotReports.setState((s) => ({ chips: [...s.chips, c] }));
}

/** A counter achievement the pack can take a robot count for, or a note why not. */
function counterFor(pack: SeasonPack, topic: string, achievement: string): boolean {
  const a = pack.achievements.find((x) => x.id === achievement);
  if (!a) {
    addNote(`${topic} counts "${achievement}", which the season rules do not have.`);
    return false;
  }
  if (a.input !== 'counter') {
    addNote(`${topic} counts ${a.label}, which is not a count, so it is not offered.`);
    return false;
  }
  return true;
}

// ------------------------------------------------------------------------------------------------ the watcher

let state: RobotCountState = newRobotCountState();
let counts: RobotCountTopic[] = [];
let topicsSeen: Record<string, TopicInfo> | null = null;
let detach: (() => void) | null = null;

const activeName = (m: { name: string | null; state: string } | null | undefined) =>
  !m || m.state === 'STOPPED' || !m.name || m.name === '$Stop$Robot$' ? null : m.name;

/** Starts the robot watcher and the match listener (idempotent; called when this module loads). */
export function connectRobotEvents(): void {
  if (detach) return;
  let lastRun = activeName(useRobot.getState().opModeState);
  let joined = false;
  const offRobot = onRobotMessage((msg) => {
    if (msg.t === 'hello') {
      // A new connection: the robot may have restarted, so its counts are a new baseline, not new points.
      state = newRobotCountState();
      joined = true;
      return;
    }
    if (msg.t === 'opmodeState') {
      const running = activeName(msg);
      if (running && running !== lastRun && !joined) state = resetRobotCounts(state); // an OpMode started: from 0
      lastRun = running;
      joined = false;
      return;
    }
    if (msg.t !== 'values') return;
    const topics = useRobot.getState().topics;
    if (topics !== topicsSeen) {
      topicsSeen = topics;
      const d = discoverRobotCounts(topics);
      counts = d.counts;
      for (const name of d.missingAchievement) addNote(`${name} has the scoreCount role but no achievement meta, so it is not scored.`);
    }
    if (!counts.length) return;
    const d = diffRobotCounts(state, counts, msg.v, msg.ts);
    state = d.state;
    for (const line of d.logs) console.info(`[Kinetic] ${line}`);
    if (!d.events.length || offline() || useRobotReports.getState().sample) return;
    const m = practiceShotMatch();
    if (!m) return; // only during a running practice match
    const pack = activeSeason().pack;
    for (const ev of d.events) {
      if (ev.kind === 'launch') {
        useRobotReports.setState((s) => ({ launches: [...s.launches, { matchId: m.matchId, matchS: m.matchS, count: ev.delta }] }));
        continue;
      }
      if (!pack || !counterFor(pack, ev.topic, ev.achievement)) continue;
      if (ev.alliance && ev.alliance !== ourAlliance()) {
        addNote(`${ev.topic} counts for the ${cap(ev.alliance)} alliance, so it is not added to this match.`);
        continue;
      }
      report({ matchId: m.matchId, kind: 'score', topic: ev.topic, achievement: ev.achievement, delta: ev.delta, value: ev.value, matchS: m.matchS });
    }
  });
  const offClock = onPracticeClockEvent((ev) => {
    if (ev.type === 'start') {
      // A new match: chips and launches of an older match no longer apply.
      useRobotReports.setState((s) => ({
        chips: s.chips.filter((c) => c.matchId === ev.matchId),
        launches: s.launches.filter((l) => l.matchId === ev.matchId),
        sample: false,
      }));
      return;
    }
    if (ev.type !== 'end' || offline() || useRobotReports.getState().sample) return;
    const matchId = usePracticeClock.getState().clock.matchId;
    const pack = activeSeason().pack;
    if (!matchId || !pack) return;
    // The gauges' last values fill the at-rest counts (offered for a real robot, applied for the simulator).
    const totals = gaugeTotals(state, counts);
    for (const [achievement, value] of Object.entries(totals)) {
      const topic = counts.filter((c) => c.kind === 'gauge' && c.achievement === achievement).map((c) => c.name).join(' + ');
      if (!counterFor(pack, topic, achievement)) continue;
      report({ matchId, kind: 'gauge', topic, achievement, delta: 0, value: Math.max(0, Math.round(value)), matchS: null });
    }
  });
  detach = () => {
    offRobot();
    offClock();
  };
}

connectRobotEvents();

// ------------------------------------------------------------------------------------------------ hooks

/** Robot launches of the running (or last) match as tip assist feeds (one entry per launch). */
export function useRobotLaunchFeeds(pack: SeasonPack | null): ShotFeeds {
  const launches = useRobotReports((s) => s.launches);
  const matchId = usePracticeClock((s) => s.clock.matchId);
  const competition = useRobot((s) => s.competitionLocal);
  return useMemo(() => {
    const out: ShotFeeds = {};
    const f = pack ? feedingResult(pack) : null;
    if (!f || competition || !matchId) return out;
    launches.forEach((l, i) => {
      if (l.matchId !== matchId) return;
      for (let k = 0; k < Math.min(l.count, 50); k++) out[`robot-launch-${i}-${k}`] = { matchS: l.matchS, achievement: f.achievement };
    });
    return out;
  }, [launches, matchId, pack, competition]);
}

/** The held count now and its words, or null when the robot publishes no `heldCount` topic (or competition mode). */
export function useHeldReadout(pack: SeasonPack | null): { text: string; over: boolean; topics: string[] } | null {
  const topics = useRobot((s) => s.topics);
  const competition = useRobot((s) => s.competitionLocal);
  const held = useMemo(() => discoverRobotCounts(topics).counts.filter((c) => c.kind === 'held'), [topics]);
  const limit = useMemo(() => possessionLimit(pack), [pack]);
  const value = useRobot((s) => {
    if (!held.length) return undefined;
    const last: Record<string, number> = {};
    for (const c of held) {
      const v = s.values[c.name];
      if (typeof v === 'number' && Number.isFinite(v)) last[c.name] = v;
    }
    return heldTotal({ high: {}, last, decreaseLogged: {}, fromZero: false }, held, limit?.elements);
  });
  if (competition || !held.length) return null;
  return { ...heldReadout(value, limit), topics: held.map((c) => c.name) };
}

// ------------------------------------------------------------------------------------------------ views

/** "Held 3 of 4 (G407)": the robot's held count against the pack's possession rule (warning words above the limit). */
export function HeldReadout({ pack, className }: { pack: SeasonPack | null; className?: string }) {
  const r = useHeldReadout(pack);
  const sample = useRobotReports((s) => s.sample);
  const shown = r ?? (sample ? { ...heldReadout(5, possessionLimit(pack)), topics: ['Intake/Held'] } : null);
  if (!shown) return null;
  return (
    <span className={`badge ${shown.over ? 'warn' : 'info'} pm-held ${className ?? ''}`} title={`From ${shown.topics.join(', ')} (heldCount)`} role="status">
      <Icon name={shown.over ? 'alert' : 'robot'} size={13} /> {shown.text}
    </span>
  );
}

function chipText(pack: SeasonPack, c: RobotChip): { what: string; when: string } {
  const label = pack.achievements.find((a) => a.id === c.achievement)?.label ?? c.achievement;
  if (c.kind === 'gauge') return { what: `Robot reports: ${label} at rest: ${c.value} (${c.topic})`, when: 'At the end' };
  return { what: `Robot reports: ${label}${c.delta !== 1 ? ` +${c.delta}` : ''} (${c.topic})`, when: matchTimeText(c.matchS) };
}

const SHOWN = 8;

/** The Robot events card: chips with Confirm and Dismiss, the held readout, and notes. Null when there is nothing to show. */
export function RobotEventChips({ pack }: { pack: SeasonPack }) {
  const chips = useRobotReports((s) => s.chips);
  const notes = useRobotReports((s) => s.notes);
  const sample = useRobotReports((s) => s.sample);
  const competition = useRobot((s) => s.competitionLocal);
  const sim = useRobot((s) => s.hello?.robot?.sim === true);
  const held = useHeldReadout(pack);
  if (competition) return null;
  if (!chips.length && !notes.length && !held && !sample) return null;
  const shown = chips.slice(0, SHOWN);
  return (
    <section className="pm-robot panel" aria-label="Robot events" data-practice-robot>
      <div className="pm-group-head">
        <h2>Robot events</h2>
        <HeldReadout pack={pack} />
      </div>
      {sim && <p className="pm-item-note">Simulator counts are added by themselves (simulated, a demo model; not a measure of a real robot).</p>}
      {chips.length === 0 ? (
        <p className="pm-item-note">The robot&rsquo;s game counts show here during a match, for you to confirm.</p>
      ) : (
        <ul className="pm-chips">
          {shown.map((c) => {
            const t = chipText(pack, c);
            return (
              <li key={c.id} className="pm-chip">
                <span className="pm-chip-text">
                  <Icon name="robot" size={13} />
                  <span className="pm-chip-words">
                    {t.what} <span className="pm-chip-when mono">{t.when}</span>
                  </span>
                </span>
                <span className="pm-chip-btns">
                  <button className="btn small" onClick={() => confirmRobotChip(c.id)} aria-label={`Confirm: ${t.what}`}>
                    <Icon name="check" size={13} /> Confirm
                  </button>
                  <button className="btn small ghost" onClick={() => dismissRobotChip(c.id)} aria-label={`Dismiss: ${t.what}`}>
                    <Icon name="x" size={13} /> Dismiss
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {chips.length > SHOWN && <p className="pm-item-note">{`And ${chips.length - SHOWN} more.`}</p>}
      {chips.length > 1 && (
        <div className="row">
          <button className="btn small" onClick={confirmAllRobotChips}>
            <Icon name="check" size={13} /> Confirm all
          </button>
          <button className="btn small ghost" onClick={dismissAllRobotChips}>
            Dismiss all
          </button>
        </div>
      )}
      {notes.length > 0 && (
        <ul className="pm-notes">
          {notes.map((n) => (
            <li key={n}>
              <Icon name="info" size={14} /> {n}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ UI audit sample

/** The UI audit's sample (never applied, never saved): two chips, a gauge chip, a note, and a held count over its limit. */
export function setRobotReportsSample(on: boolean, pack: SeasonPack | null): void {
  if (!on) {
    useRobotReports.setState({ chips: [], launches: [], notes: [], sample: false });
    return;
  }
  const counter = pack?.achievements.find((a) => a.input === 'counter' && (a.assess === undefined || a.assess === 'live' || (Array.isArray(a.assess) && a.assess.includes('live'))));
  const gauge = pack?.achievements.find((a) => a.input === 'counter' && a !== counter);
  const chips: RobotChip[] = [];
  if (counter) {
    chips.push({ id: nextChip++, matchId: 'sample', kind: 'score', topic: 'Score/Tips', achievement: counter.id, delta: 1, value: 1, matchS: 21.4 });
    chips.push({ id: nextChip++, matchId: 'sample', kind: 'score', topic: 'Score/Tips', achievement: counter.id, delta: 2, value: 3, matchS: 96.2 });
  }
  if (gauge) chips.push({ id: nextChip++, matchId: 'sample', kind: 'gauge', topic: 'Score/CellNow', achievement: gauge.id, delta: 0, value: 3, matchS: null });
  useRobotReports.setState({ chips, launches: [], notes: ['Score/Other has the scoreCount role but no achievement meta, so it is not scored.'], sample: true });
}
