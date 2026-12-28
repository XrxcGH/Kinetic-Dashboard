// What KineticAuto reports when an autonomous will not drive (Kinetic/Auto/Status "error"): no auto is picked, the picked
// one is not on the robot, or it has an error.  START then runs nothing, and every place with a START button says so.
// START stays on: an OpMode can do other work, and the Driver Station decides.  The same places say when the code
// misspells an alliance: the auto drives, but maybe for another one.
import { AUTO_TOPICS, type OpModeInfo, type OpModeStateMsg, type TopicValue } from '@shared/protocol';
import { create } from 'zustand';
import { notify } from '../components/toast';
import { isIdleState, opModeKind } from './opMode';
import { useRobot } from './store';

interface Facts {
  live: boolean;
  state: OpModeStateMsg | null;
  opModes: readonly OpModeInfo[];
  status: TopicValue | undefined;
  /** When the robot last sent the status, and when this OpMode's INIT began (robot time; null: before the connection). */
  statusTs: number | undefined;
  initTs: number | null;
  warnings: TopicValue | undefined;
  /** When the robot last sent the warnings (robot time). */
  warningsTs: number | undefined;
}

export interface AutoNotice {
  title: string;
  /** For a place with room for a few words only. */
  short: string;
  /** The robot's own reason, or ''. */
  reason: string;
}

/** Why this autonomous runs nothing, or maybe for the wrong alliance, or null.  What came before its INIT is of an older run. */
export function autoNotice(f: Facts): AutoNotice | null {
  if (!f.live || !f.state || isIdleState(f.state) || opModeKind(f.state, f.opModes) !== 'auto') return null;
  const old = (ts: number | undefined) => f.initTs != null && !(ts != null && ts >= f.initTs);
  const list = Array.isArray(f.warnings) ? f.warnings.filter((w): w is string => typeof w === 'string' && !!w) : [];
  if (f.status !== 'error' || old(f.statusTs)) {
    const word = old(f.warningsTs) ? undefined : list.find((w) => /^Options\.\w+ is .* not red or blue/.test(w));
    return word ? { short: 'Check the alliance', title: 'The alliance in the code is misspelled', reason: `${word}. The connection bar shows the alliance in use.` } : null;
  }
  const none = list.find((w) => /START runs nothing|no autos? /.test(w));
  const refused = list.find((w) => /does not start: its paths/.test(w));
  const running = f.state.state === 'RUNNING';
  // The robot's words are for INIT; after START they must also fit once the OpMode has stopped.
  const reason = none ?? refused ?? list[list.length - 1] ?? '';
  return {
    short: running ? 'Auto not running' : 'START runs nothing',
    title: running ? 'The auto is not running' : none ? `${/^The picked auto /.test(none) ? 'Picked auto missing' : 'No auto picked'}: START runs nothing` : 'The auto has an error: START runs nothing',
    reason: reason.replace('Pick an auto: without one, START runs nothing', running ? 'Pick an auto, then press INIT again.' : 'Pick an auto.'),
  };
}

/** One line for a hint or a tooltip. */
export function autoNoticeText(n: AutoNotice): string {
  return n.reason ? `${n.title}. ${n.reason}` : `${n.title}.`;
}

/** The robot time of the INIT of the OpMode in INIT or running; null when this app did not see it. */
const useInitTs = create<{ ts: number | null }>(() => ({ ts: null }));

function noticeNow(s: ReturnType<typeof useRobot.getState>, initTs: number | null): AutoNotice | null {
  return autoNotice({
    live: s.status === 'connected' && s.source === 'live',
    state: s.opModeState,
    opModes: s.opModes,
    status: s.values[AUTO_TOPICS.status],
    statusTs: s.valueTs[AUTO_TOPICS.status],
    initTs,
    warnings: s.values[AUTO_TOPICS.warnings],
    warningsTs: s.valueTs[AUTO_TOPICS.warnings],
  });
}

let toldRun = false; // the run in progress was reported, so a message comes once per run
useRobot.subscribe((s, prev) => {
  if (s.opModeState !== prev.opModeState) {
    const o = s.opModeState;
    const same = o?.state === 'RUNNING' && prev.opModeState?.name === o.name;
    if (o?.state === 'INIT') useInitTs.setState({ ts: o.ts });
    else if (!same) useInitTs.setState({ ts: null });
    if (o && o.state !== 'RUNNING') toldRun = false;
  } else if (s.values[AUTO_TOPICS.status] === prev.values[AUTO_TOPICS.status]) return;
  // No card with START may be on the screen during a run, and the bar shows a normal green one.
  if (toldRun || s.opModeState?.state !== 'RUNNING') return;
  const n = noticeNow(s, useInitTs.getState().ts);
  if (!n) return;
  toldRun = true;
  notify(n.reason || 'KineticAuto reports an error.', 'warn', { title: n.title });
});

/** React hook: the notice for the autonomous in INIT or running, or null. */
export function useAutoNotice(): AutoNotice | null {
  const initTs = useInitTs((s) => s.ts);
  // One string, so a card draws again only when the notice changes, not with every value.
  const key = useRobot((s) => {
    const n = noticeNow(s, initTs);
    return n ? `${n.short}\n${n.title}\n${n.reason}` : '';
  });
  if (!key) return null;
  const [short, title, ...reason] = key.split('\n');
  return { short, title, reason: reason.join('\n') };
}
