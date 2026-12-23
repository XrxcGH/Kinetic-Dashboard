// The live data behind Test Day's suggestion chips: gathers the robot store
// (connection, hello versions and names, OpMode state, devices, the battery, hub readings, and Robot/HubWarnings),
// robot/diagFaults.ts, the active season pack's minVersions (lib/season.ts), the teamIdentity setting
// (lib/teamIdentity.ts through lib/appSettings.ts), the expected device names (robot/nameCheck.ts, with the same
// precedence as the Hardware page), and the session's last Robot check report (robot/robotCheck.ts), and maps them to
// autoChecks.ts's CheckInput with suggest.ts checkInputFrom (the pure mapping).  "Read now" asks for hub readings for
// 3 s at the rate of components/diag/useHubSampling.ts (not while the app is in competition mode or showing a replay),
// then drops the request, so the hub sampling is back to what it was.  Reads only: it never writes a setting or the
// expected names list, and it never marks a step.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { DIAG_TOPICS } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { batteryTopic } from '../../robot/roles';
import { useNotResponding } from '../../robot/reach';
import { oldSince } from '../../robot/selectors';
import { useDiagFaults } from '../../robot/diagFaults';
import { useHwMonitor } from '../../robot/hw';
import { expectedDeviceNames } from '../../robot/discover';
import { EXPECTED_NAMES_KEY, pickExpectedNames, scanCodeDeviceNames } from '../../robot/nameCheck';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { hubTopicNames, valuesOf } from '../../components/diag/diagSample';
import { HUB_SAMPLING_HZ } from '../../components/diag/useHubSampling';
import { useActiveSeason } from '../../lib/season';
import { useProjectDir, useTeamIdentity } from '../../lib/appSettings';
import { usePersistentState } from '../../lib/storage';
import { isElectron, native } from '../../lib/ipc';
import { getRobotCheckReport, subscribeRobotCheck } from '../../robot/robotCheck';
import type { CheckInput } from './autoChecks';
import { checkInputFrom } from './suggest';

/** How long "Read now" keeps hub readings on. */
export const READ_NOW_MS = 3000;

// ------------------------------------------------------------------------------------------------ audit seed (dev only)

// The UI audit (scripts/ui-audit/visits/test-day.mjs visitTestDaySuggestions) lays the chips out in their pass, warning, and
// unknown states with made-up values laid over the live ones; registered only in dev builds while the audit runs.
let seed: Partial<CheckInput> | null = null;
const seedListeners = new Set<() => void>();
const subscribeSeed = (f: () => void) => {
  seedListeners.add(f);
  return () => {
    seedListeners.delete(f);
  };
};
const getSeed = () => seed;
if (import.meta.env.DEV && (globalThis as { __kineticAudit?: unknown }).__kineticAudit) {
  (globalThis as { __kineticTestDaySeed?: unknown }).__kineticTestDaySeed = (o: Partial<CheckInput> | 'reset') => {
    seed = o === 'reset' ? null : { ...o };
    for (const f of seedListeners) f();
    return true;
  };
}

// ------------------------------------------------------------------------------------------------ expected names

/** Device names in the project's code, scanned only when a step checks device names and no other list has any. */
function useCodeDeviceNames(want: boolean): string[] | null {
  const [projectDir] = useProjectDir();
  const [names, setNames] = useState<string[] | null>(null);
  useEffect(() => {
    if (!want || !isElectron || !projectDir) return setNames(null);
    let alive = true;
    scanCodeDeviceNames(projectDir, native.fs).then(
      (r) => alive && setNames(r.names),
      () => alive && setNames(null),
    );
    return () => {
      alive = false;
    };
  }, [want, projectDir]);
  return names;
}

// ------------------------------------------------------------------------------------------------ the hook

export interface CheckInputState {
  input: CheckInput;
  /** true while "Read now" holds hub readings on. */
  reading: boolean;
  /** false in competition mode or during a replay (no robot request then). */
  canRead: boolean;
  readNow(): void;
}

/** The CheckInput for the open checklist; `ids` are the check ids its steps name (the code scan runs only for device-names). */
export function useCheckInput(ids: readonly string[]): CheckInputState {
  const status = useRobot((s) => s.status);
  const source = useRobot((s) => s.source);
  const silent = useNotResponding();
  const hello = useRobot((s) => s.hello);
  const opModeState = useRobot((s) => s.opModeState);
  const devices = useRobot((s) => s.devices);
  const topics = useRobot((s) => s.topics);
  const groups = useRobot((s) => s.tunables);
  const blocked = useRobot((s) => s.competitionLocal || s.source === 'replay');
  const faults = useDiagFaults((s) => s.faults);
  const [team] = useTeamIdentity();
  const pack = useActiveSeason().pack;

  const battery = useMemo(() => batteryTopic(topics), [topics]);
  const names = useMemo(() => [battery, DIAG_TOPICS.hubWarnings, ...hubTopicNames(devices?.devices)], [battery, devices]);
  const raw = useTopicValues(names);
  // A value from before a reconnect is not judged until the robot sends it again.
  const liveNames = useRobot(() => names.filter((n) => oldSince([n]) == null).join('\n'));
  const values = useMemo(() => {
    const live = new Set(liveNames.split('\n'));
    return valuesOf(names, raw.map((v, i) => (live.has(names[i]) ? v : undefined)));
  }, [names, raw, liveNames]);

  // The Hardware page's precedence: your own list, then a Hardware group of text tunables, then the code's names.
  const [custom] = usePersistentState<string[] | null>(EXPECTED_NAMES_KEY, null);
  const fromTunables = useMemo(() => expectedDeviceNames(groups), [groups]);
  const wantCode = ids.includes('device-names') && !custom && !fromTunables.length;
  const fromCode = useCodeDeviceNames(wantCode);
  const expectedNames = useMemo(() => pickExpectedNames(custom, fromTunables, fromCode).expected, [custom, fromTunables, fromCode]);

  // the Hardware page's Robot check card keeps the session's last report
  const robotCheck = useSyncExternalStore(subscribeRobotCheck, getRobotCheckReport);

  const override = useSyncExternalStore(subscribeSeed, getSeed);
  const input = useMemo(() => {
    const live = checkInputFrom({ status, source, silent, hello, opModeState, devices, values, batteryTopic: battery, team, pack, expectedNames, faults, robotCheck });
    return override ? { ...live, ...override } : live;
  }, [status, source, silent, hello, opModeState, devices, values, battery, team, pack, expectedNames, faults, robotCheck, override]);

  // "Read now": hub readings for READ_NOW_MS, merged with every other monitor request by robot/hw.ts.
  const [reading, setReading] = useState(false);
  const [requestId] = useState(() => `testday-read-now-${Math.random().toString(36).slice(2, 8)}`);
  useEffect(() => {
    if (!reading) return;
    if (blocked) return setReading(false);
    void useHwMonitor.getState().request(requestId, { scope: 'hubs', hz: HUB_SAMPLING_HZ }).catch(() => {});
    const t = window.setTimeout(() => setReading(false), READ_NOW_MS);
    return () => {
      window.clearTimeout(t);
      void useHwMonitor.getState().request(requestId, null).catch(() => {});
    };
  }, [reading, blocked, requestId]);
  const readNow = useCallback(() => setReading(true), []);

  return { input, reading, canRead: !blocked, readNow };
}
