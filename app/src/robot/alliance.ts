// The match-wide alliance: one Red or Blue for the whole app.  The connection bar's chip sets it; the Field cards (unless
// pinned to a fixed view), Practice, and Shooter read it.  A pick is written to the robot, and what the robot reports is
// followed, with a note.  The choice is remembered between sessions, but a remembered one is never sent.
//
// The rules are pure in robot/allianceRule.ts; this module keeps the store, watches the robot, and writes.
import { create } from 'zustand';
import { getAppSetting, setAppSetting } from '../lib/appSettings';
import { dismissToast, notify, notifyError } from '../components/toast';
import { useRobot } from './store';
import {
  allianceLocked,
  allianceSyncStep,
  allianceWord,
  allianceWriteValue,
  parseAlliance,
  robotAlliance,
  robotAllianceTopic,
  robotPick,
  type Alliance,
  type PendingPick,
} from './allianceRule';

export type { Alliance } from './allianceRule';

const SETTING = 'matchAlliance';
/** After a write, the robot's older value is not read as its own choice for this long (its echo is on the way). */
const ECHO_MS = 1500;

interface MatchAllianceStore {
  alliance: Alliance;
  /** Somebody picked it, and the connected robot has it.  Else it is only remembered here, or an OpMode's default. */
  set: boolean;
  /** It is the default of the robot's OpMode. */
  isDefault: boolean;
  /** The pick that waits for the person's answer, since the robot's is another one. */
  ask: Alliance | null;
  /** `alliance` is a person's pick that the robot does not have yet. */
  waiting: boolean;
  /** The pick a fixed auto does not use (then `alliance` is the one in use), or null. */
  unused: Alliance | null;
}

const UNSET = { set: false, isDefault: false, ask: null, unused: null };

export const useMatchAllianceStore = create<MatchAllianceStore>(() => ({ alliance: 'red', ...UNSET, waiting: false }));

/** The match-wide alliance (red until the user picks one). */
export function useMatchAlliance(): Alliance {
  return useMatchAllianceStore((s) => s.alliance);
}

/** The match-wide alliance now (outside React). */
export function matchAlliance(): Alliance {
  return useMatchAllianceStore.getState().alliance;
}

/** Robot data is live: connected to a robot, not a replay (competition mode keeps the app disconnected). */
function liveNow(s = useRobot.getState()): boolean {
  return s.status === 'connected' && s.source === 'live';
}

/** The alliance may not change now: the connected robot runs an OpMode. */
export function matchAllianceLocked(s = useRobot.getState()): boolean {
  return allianceLocked(s.opModeState, liveNow(s));
}

/** React hook: whether the alliance is locked (the connected robot runs an OpMode). */
export function useMatchAllianceLocked(): boolean {
  return useRobot((s) => allianceLocked(s.opModeState, liveNow(s)));
}

/** The robot's library takes the alliance only once an OpMode asks for it (before 1.9.29). */
function oldLibrary(s = useRobot.getState()): boolean {
  if (!liveNow(s) || !s.topicsListed) return false;
  const topic = robotAllianceTopic(s.topics);
  return !topic || robotAlliance(s.topics, s.values).pick === undefined;
}

/** React hook: the robot's library is older than the alliance rules, so a pick may not reach it before INIT. */
export function useAllianceOldLibrary(): boolean {
  return useRobot(oldLibrary);
}

let writing = 0; // writes on their way
let echoUntil = 0;
let sent: Alliance | null = null; // what the app wrote last, until the robot's answer to it is in
let pending: PendingPick | null = null; // a person's pick the robot does not have
let seen = ''; // the robot's pick (robotPick) the app last saw
let told = ''; // the last message about a pick that is not used, so each is said once
let askToast: number | null = null;
let note: number | null = null; // the last note about the alliance in use, which another alliance makes untrue
/** The alliance topic whose value came over this connection. A topic is announced before its value arrives. */
let heard: string | undefined;

/** Shows what is known now.  `remember`: the alliance is also the one of the next session. */
function show(now: Omit<MatchAllianceStore, 'waiting'>, remember = true): void {
  const next: MatchAllianceStore = { ...now, waiting: !now.set && !now.ask && pending?.alliance === now.alliance };
  const old = useMatchAllianceStore.getState();
  if ((Object.keys(next) as (keyof MatchAllianceStore)[]).every((k) => next[k] === old[k])) return;
  useMatchAllianceStore.setState(next);
  if (next.alliance !== old.alliance && note != null) dismissToast(note);
  if (remember && next.alliance !== old.alliance) void setAppSetting(SETTING, next.alliance);
}

function closeAsk(): void {
  if (askToast != null) dismissToast(askToast);
  askToast = null;
}

function settle(): void {
  pending = null;
  closeAsk();
}

async function writeRobot(topic: string, a: Alliance): Promise<void> {
  const st = useRobot.getState();
  writing++;
  try {
    const r = await st.setTopic(topic, allianceWriteValue(st.topics[topic], a));
    if (!r.ok) throw new Error(r.error || 'refused');
  } finally {
    writing--;
    echoUntil = performance.now() + ECHO_MS;
    setTimeout(syncStep, ECHO_MS + 50); // what the robot changed meanwhile
  }
}

/** Why a click on the alliance did nothing. */
export function sayAllianceLocked(): void {
  notify('Stop the OpMode first, or change the alliance in INIT.', 'warn', { title: 'The alliance is locked while the OpMode runs' });
}

/**
 * A person picks the match-wide alliance (the chip, the Practice page), also the one already shown.  While connected it
 * is sent to the robot first and changes only once the robot takes it; while an OpMode runs it is refused.  Returns
 * false when it did not change.
 */
export async function setMatchAlliance(a: Alliance): Promise<boolean> {
  const st = useRobot.getState();
  if (matchAllianceLocked(st)) {
    sayAllianceLocked();
    return false;
  }
  const live = liveNow(st);
  const robot = robotAlliance(st.topics, st.values);
  if (live && robot.topic && robot.writable) {
    // Always sent, also when the robot seems to have it: a pick on the chooser may still be on its way.
    try {
      await writeRobot(robot.topic, a);
    } catch (e) {
      notifyError(`Could not set the ${a} alliance on the robot`, e);
      return false;
    }
    settle();
    sent = a;
    const { unused } = useMatchAllianceStore.getState();
    if (unused || matchAllianceLocked()) syncStep(); // a fixed auto keeps its own, and START may have been first
    else show({ alliance: a, ...UNSET, set: true });
    return true;
  }
  closeAsk();
  pending = { alliance: a, base: seen, offline: !live };
  show({ alliance: a, ...UNSET });
  if (oldLibrary(st))
    notify(`The robot's Kinetic library is older and has no alliance before INIT. Kinetic sends ${a} once the OpMode asks for it. Check the alliance here before START.`, 'warn', {
      title: `${allianceWord(a)} is not on the robot yet`,
    });
  return true;
}

let started = false;
let autoWriteAfter = 0; // a refused automatic write is tried again only after this time

/** Shows the robot's alliance, or the app's own while the robot has none. */
function follow(ask: Alliance | null, say = true): void {
  const st = useRobot.getState();
  const robot = robotAlliance(st.topics, st.values);
  const old = useMatchAllianceStore.getState();
  if (robot.inUse && robot.value) {
    show({ alliance: robot.inUse, set: true, isDefault: false, ask, unused: robot.value }, false);
    const key = `${robot.inUse}|${robot.pick}`;
    if (told !== key) notify(`This OpMode is fixed to ${robot.inUse}. Your pick, ${robot.value}, stays for the next OpMode.`, 'warn', { title: `This OpMode uses ${robot.inUse}, not ${robot.value}` });
    told = key;
    return;
  }
  if (!robot.value) {
    show({ alliance: ask ?? pending?.alliance ?? old.unused ?? old.alliance, ...UNSET, ask });
    return;
  }
  show({ alliance: robot.value, set: !robot.isDefault, isDefault: !!robot.isDefault, ask, unused: null });
  if (say && robot.value !== (old.unused ?? old.alliance) && !ask)
    note = notify(`The robot reports ${robot.value}, so Kinetic uses ${robot.value} everywhere.`, 'info', { title: `Alliance: ${allianceWord(robot.value)}` });
}

/** Asks which of the two alliances counts: the robot's stays until the person clicks. */
function ask(p: PendingPick, value: Alliance | null): void {
  if (askToast != null) return;
  const mine = p.alliance;
  askToast = notify(
    value
      ? `You picked ${mine}, but the robot has ${value}. It stays on ${value} until you choose.`
      : `You picked ${mine} while the robot was not connected, and it has not been sent. Set it here or in the connection bar.`,
    'warn',
    { title: 'Which alliance?', action: { label: `Use ${mine}`, onClick: () => void setMatchAlliance(mine) } },
  );
}

/** Compares the app with the robot once, and follows the robot, sends a waiting pick, or asks. */
function syncStep(): void {
  const st = useRobot.getState();
  if (!liveNow(st)) {
    // Nothing is set on a robot now.  A pick that did not arrive counts as one made while not connected.
    if (pending) pending.offline = true;
    closeAsk();
    const old = useMatchAllianceStore.getState();
    show({ alliance: pending?.alliance ?? old.unused ?? old.alliance, ...UNSET });
    return;
  }
  const now = performance.now();
  const running = st.opModeState?.state === 'RUNNING';
  // In a run the robot takes no pick, so what it reports counts at once.
  const early = now < echoUntil;
  if (writing > 0 || (early && !running) || !st.opModeState) return;
  const robot = robotAlliance(st.topics, st.values);
  // The robot's value has not arrived on this connection, or a default's is still on its way.
  if (heard !== robot.topic || (robot.isDefault && !robot.value && robot.pick === undefined)) return;
  const p = pending;
  const s = allianceSyncStep(robot, st.opModeState.state, p);
  if (s.kind === 'write' && p) {
    if (now < autoWriteAfter) return;
    // A refusal (live tuning locked, for example) leaves the robot as it is; it is tried again a little later.
    writeRobot(s.topic, s.value).then(
      () => {
        if (pending !== p) return;
        settle();
        sent = s.value;
        if (matchAllianceLocked()) return syncStep(); // START was first
        show({ alliance: s.value, ...UNSET, set: true });
        note = notify(`Kinetic sent your pick to the robot, so it uses ${s.value} now.`, 'info', { title: `Alliance: ${allianceWord(s.value)}` });
      },
      () => (autoWriteAfter = performance.now() + 10000),
    );
    return;
  }
  seen = robotPick(robot);
  if (s.kind === 'ask' && p) {
    p.asked = seen;
    follow(p.alliance);
    ask(p, robot.value);
    return;
  }
  if (s.kind === 'follow' && s.drop) settle();
  if (st.opModeState.state === 'STOPPED' && !robot.inUse) told = ''; // the next run is told again
  const late = early ? null : sent; // a click that reached the robot after START
  if (!early) sent = null;
  const mine = s.kind === 'wait' && p ? p.alliance : late;
  const missed = !!mine && !!robot.value && robot.value !== mine && running;
  if (missed) {
    const key = `${mine}|${robot.value}|${st.opModeState.name}`;
    if (told !== key) notify(`The OpMode already runs with ${robot.value}, so your pick, ${mine}, is not used in it.`, 'warn', { title: `Running for ${robot.value}, not ${mine}` });
    told = key;
  }
  follow(null, !missed && !early);
}

/** Starts the match-wide alliance once: loads the saved choice and keeps it in step with the robot. */
export function startMatchAlliance(): void {
  if (started) return;
  started = true;
  void getAppSetting<string>(SETTING).then((v) => {
    const a = parseAlliance(v);
    const s = useMatchAllianceStore.getState();
    if (a && a !== s.alliance && !s.set && !s.isDefault && !pending) useMatchAllianceStore.setState({ alliance: a });
  });

  useRobot.subscribe((s, prev) => {
    const topic = robotTopicOf(s.topics);
    if (s.status !== prev.status || s.hello !== prev.hello || topic !== heard) heard = undefined;
    const arrived = !heard && !!topic && s.valueTs[topic] !== prev.valueTs[topic] && s.values[topic] !== undefined;
    if (arrived) heard = topic;
    if (s.topics !== prev.topics || s.status !== prev.status || s.source !== prev.source || s.opModeState !== prev.opModeState) {
      autoWriteAfter = 0;
      syncStep();
      return;
    }
    if (s.values === prev.values) return;
    // Value batches arrive many times a second: only a change of the alliance topic matters.
    if (topic && (arrived || s.values[topic] !== prev.values[topic])) syncStep();
  });
}

// robotAllianceTopic per topic map (the map changes only when topics are announced or removed, not on every value batch)
const topicCache = new WeakMap<object, string | null>();
function robotTopicOf(topics: Parameters<typeof robotAllianceTopic>[0]): string | undefined {
  let t = topicCache.get(topics);
  if (t === undefined) {
    t = robotAllianceTopic(topics) ?? null;
    topicCache.set(topics, t);
  }
  return t ?? undefined;
}
