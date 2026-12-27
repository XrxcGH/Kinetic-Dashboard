// Launch rows: a rise of the robot's launch count adds one pending row per launch, for the person to rate (a result is
// never filled in).
import { useEffect, useMemo } from 'react';
import type { TopicInfo } from '@shared/protocol';
import { useRobot, onRobotMessage } from '../../robot/store';
import { addMark } from '../../robot/recorder';
import { liveGoalDistance, type ShotTableConfig } from '../../tuning/shotTable';
import { roundSpeed, speedScale } from '../../tuning/speedUnits';
import { diffRobotCounts, discoverRobotCounts, newRobotCountState, resetRobotCounts, type RobotCountTopic } from '../../practice/robotEvents';
import { num } from '../../lib/num';
import { finiteOr, type SessionShot, type ShotMatchLink } from './shotLog';
import { contextFields, pieceLaunchRows, type ShotContext, shotMark } from './shotContext';

/** The launch count topic names now (role launchCount, else the older Shooter/Shots), joined; '' when none. */
export function useLaunchTopicNames(): string {
  // Only when the topic list changes, not on every values batch.
  const topics = useRobot((s) => s.topics);
  return useMemo(
    () =>
      discoverRobotCounts(topics)
        .counts.filter((c) => c.kind === 'launch')
        .map((c) => c.name)
        .join(', '),
    [topics],
  );
}

/** What a new row takes from the page at that moment (the newest values, so the listener stays attached). */
interface LaunchRowInputs {
  match?: ShotMatchLink | null;
  config: ShotTableConfig;
  /** The robot's speed units. */
  units: string;
  /** Shots so far, for the row number in the mark. */
  count: number;
  /** The current distance (in), the row's taped distance. */
  dist: number | null;
}

export function useLaunchRows({
  autoRows,
  live,
  context,
  setShots,
  setLastId,
}: {
  autoRows: boolean;
  live: { readonly current: LaunchRowInputs };
  context(): ShotContext;
  setShots(fn: (list: SessionShot[]) => SessionShot[]): void;
  setLastId(id: number): void;
}): void {
  useEffect(() => {
    if (!autoRows) return;
    let state = newRobotCountState();
    let topicsSeen: Record<string, TopicInfo> | null = null;
    let launch: RobotCountTopic[] = [];
    const activeName = (m: { name: string | null; state: string } | null) => (!m || m.state === 'STOPPED' || !m.name || m.name === '$Stop$Robot$' ? null : m.name);
    // The OpMode already running when the switch is turned on keeps its count as the baseline (no old launches as new).
    let lastRun = activeName(useRobot.getState().opModeState);
    let joined = false;
    return onRobotMessage((msg) => {
      if (msg.t === 'hello') {
        // A new connection: the robot may have restarted meanwhile, so its counts are a new baseline (not launches).
        // The first OpMode state after it is the one already running, which keeps its count as the baseline too.
        state = newRobotCountState();
        joined = true;
        return;
      }
      if (msg.t === 'opmodeState') {
        const running = activeName(msg);
        if (running && running !== lastRun && !joined) state = resetRobotCounts(state); // an OpMode started: counts from 0
        lastRun = running;
        joined = false;
        return;
      }
      if (msg.t !== 'values') return;
      const topics = useRobot.getState().topics;
      if (topics !== topicsSeen) {
        topicsSeen = topics;
        launch = discoverRobotCounts(topics).counts.filter((c) => c.kind === 'launch');
      }
      if (!launch.length) return;
      const d = diffRobotCounts(state, launch, msg.v, msg.ts);
      state = d.state;
      for (const line of d.logs) console.info(`[Kinetic] ${line}`);
      const launches = d.events.flatMap((e) => (e.kind === 'launch' ? [{ delta: e.delta, element: e.element }] : []));
      if (!launches.some((l) => l.delta > 0)) return;
      const { config, units, match: link, count, dist } = live.current;
      const values = useRobot.getState().values;
      const m = link?.current() ?? null;
      const now = Date.now();
      const actual = num(values[config.actualTopic]);
      const range = liveGoalDistance(useRobot.getState(), config.rangeTopic) ?? null;
      const target = finiteOr(values[config.targetTopic], null);
      const rows = pieceLaunchRows(
        launches,
        {
          time: now,
          rangeIn: range === null ? null : Math.round(range * 10) / 10,
          targetTps: target === null ? null : roundSpeed(target, speedScale(units).digits),
          ...(actual !== undefined ? { actualTps: actual } : {}),
          speedUnit: units,
          tapedIn: dist,
          result: '',
          note: '',
          ...contextFields(context(), m),
        },
        now,
      );
      if (!rows.length) return;
      setShots((list) => [...list, ...rows]);
      setLastId(rows[rows.length - 1].id);
      rows.forEach((row, i) => {
        addMark(shotMark(row, count + i + 1));
        if (row.matchId) link?.onShot?.(row);
      });
    });
  }, [autoRows, live, context, setShots, setLastId]);
}
