// The match-wide alliance (FIVE-FEATURES-DECISIONS section 4): one Red or Blue for the whole app.  The connection
// bar's chip sets it; the Field cards (unless pinned to a fixed view), Practice, and Shooter read it, and it is written
// to the robot (`Match/Alliance`, or an older robot's "Auto/Alliance" chooser) while the robot is stopped or in INIT.
// The robot's value wins when it reports one, with a note.  The choice is remembered between sessions.
//
// The rules are pure in robot/allianceRule.ts; this module keeps the store, watches the robot, and writes.
import { create } from 'zustand';
import { getAppSetting, setAppSetting } from '../lib/appSettings';
import { notify, notifyError } from '../components/toast';
import { useRobot } from './store';
import {
  allianceLocked,
  allianceSyncStep,
  allianceWord,
  allianceWriteValue,
  parseAlliance,
  robotAlliance,
  robotAllianceTopic,
  type Alliance,
} from './allianceRule';

export type { Alliance } from './allianceRule';

const SETTING = 'matchAlliance';
/** After a write, the robot's older value is not read as its own choice for this long (its echo is on the way). */
const ECHO_MS = 1500;

interface MatchAllianceStore {
  alliance: Alliance;
}

export const useMatchAllianceStore = create<MatchAllianceStore>(() => ({ alliance: 'red' }));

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

let writing = 0; // writes on their way
let echoUntil = 0;
let picked = false; // a person chose the alliance, and the robot has not confirmed it as a pick
let offline = false; // that pick was made while not connected: it is newer than what the robot has
/** The alliance topic whose value came over this connection. A topic is announced before its value arrives. */
let heard: string | undefined;

function setLocal(a: Alliance): void {
  if (useMatchAllianceStore.getState().alliance === a) return;
  useMatchAllianceStore.setState({ alliance: a });
  void setAppSetting(SETTING, a);
}

async function writeRobot(topic: string, a: Alliance): Promise<boolean> {
  const st = useRobot.getState();
  writing++;
  try {
    const r = await st.setTopic(topic, allianceWriteValue(st.topics[topic], a));
    if (!r.ok) throw new Error(r.error || 'refused');
    return true;
  } finally {
    writing--;
    echoUntil = performance.now() + ECHO_MS;
    setTimeout(syncStep, ECHO_MS + 50); // what the robot changed meanwhile
  }
}

/**
 * Sets the match-wide alliance (the chip, the Practice page).  While connected it is sent to the robot first and
 * changes only once the robot takes it; while an OpMode runs it is refused.  Returns false when it did not change.
 */
export async function setMatchAlliance(a: Alliance): Promise<boolean> {
  if (a === matchAlliance()) return true;
  const st = useRobot.getState();
  if (matchAllianceLocked(st)) {
    notify('Stop the OpMode first, or change the alliance in INIT.', 'warn', { title: 'The alliance is locked while the OpMode runs' });
    return false;
  }
  const robot = robotAlliance(st.topics, st.values);
  if (liveNow(st) && robot.topic && robot.writable) {
    try {
      await writeRobot(robot.topic, a);
    } catch (e) {
      notifyError(`Could not set the ${allianceWord(a).toLowerCase()} alliance on the robot`, e);
      return false;
    }
  }
  picked = true;
  offline = !liveNow(st);
  setLocal(a);
  return true;
}

/** Swaps red and blue. */
export function swapMatchAlliance(): Promise<boolean> {
  return setMatchAlliance(matchAlliance() === 'red' ? 'blue' : 'red');
}

let started = false;
let autoWriteAfter = 0; // a refused automatic write is tried again only after this time

/** Compares the app with the robot once, and follows the robot or writes to it. */
function syncStep(): void {
  const st = useRobot.getState();
  const now = performance.now();
  const robot = robotAlliance(st.topics, st.values);
  const input = {
    live: liveNow(st),
    busy: writing > 0 || now < echoUntil || heard !== robot.topic,
    locked: matchAllianceLocked(st),
    app: matchAlliance(),
    robot,
    picked,
    offline,
  };
  const s = allianceSyncStep(input);
  // The robot has an alliance of its own again, or took the pick: from here on it decides.
  if (input.live && !input.busy && input.robot.value && s.kind !== 'write') picked = offline = false;
  if (s.kind === 'adopt') {
    setLocal(s.alliance);
    notify(`The robot reports ${s.alliance}, so Kinetic uses ${s.alliance} everywhere.`, 'info', { title: `Alliance: ${allianceWord(s.alliance)}` });
  } else if (s.kind === 'write' && now >= autoWriteAfter) {
    // A refusal (live tuning locked, for example) leaves the robot without one; it is tried again a little later.
    writeRobot(s.topic, s.value).then(
      () => (offline = false),
      () => (autoWriteAfter = performance.now() + 10000),
    );
  }
}

/** Starts the match-wide alliance once: loads the saved choice and keeps it in step with the robot. */
export function startMatchAlliance(): void {
  if (started) return;
  started = true;
  void getAppSetting<string>(SETTING).then((v) => {
    const a = parseAlliance(v);
    if (a && a !== matchAlliance()) useMatchAllianceStore.setState({ alliance: a });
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
  useMatchAllianceStore.subscribe(syncStep);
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
