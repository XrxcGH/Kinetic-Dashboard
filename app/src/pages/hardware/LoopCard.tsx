// Loop card: the OpMode's loop time (Robot/LoopMs mean, LoopMsP95, LoopMsMax, LoopHz) with a
// 60 s trend, where the timing comes from, the bulk read mode of each hub, and the cost of Kinetic's own hardware
// monitor (Kinetic/MonitorMs), and the robot's JVM heap (Robot/HeapUsedMB of Robot/HeapMaxMB).  Numbers only: no good or
// bad color (a loop time depends on the robot).
import { useMemo } from 'react';
import { DIAG_TOPICS, type DeviceInfo } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { activeOpModeName, useOldSince, useRobotLive } from '../../robot/selectors';
import { useHwMonitor } from '../../robot/hw';
import { hubRows } from '../../robot/hubs';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { useBoxSize } from '../../components/diag/useBoxSize';
import { InlineState, PanelCard, Stat } from '../../components/panelKit';
import { TimeChart } from '../../widgets/basic/TimeChart';
import { bulkModeActive, bulkSummary, hubTopicNames, hzText, LOOP_TOPICS, loopReadings, monitorText, msText, valuesOf } from '../../components/diag/diagSample';
import '../../components/diag/diag.css';

const NO_DEVICES: DeviceInfo[] = [];

const HEAP_TOPICS = [DIAG_TOPICS.heapUsedMB, DIAG_TOPICS.heapMaxMB] as const;

/** "JVM heap: 42 of 256 MB" (whole MB), "JVM heap: 42 MB used" without a maximum, or null without a reading. */
export function heapText(usedMB: unknown, maxMB: unknown): string | null {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const used = num(usedMB);
  const max = num(maxMB);
  if (used == null) return null;
  const mb = (v: number) => (v < 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v)));
  return max != null && max > 0 ? `Robot app memory: ${mb(used)} of ${mb(max)} MB` : `Robot app memory: ${mb(used)} MB used`;
}

function LoopTrend() {
  const [ref, size] = useBoxSize<HTMLDivElement>();
  return (
    <div className="sp-col" style={{ gap: 4 }}>
      <span className="hint">Mean loop time of each second (ms), last 60 seconds</span>
      <div ref={ref} className="diag-loop-chart">
        {size.width > 20 && (
        <TimeChart
          series={[{ topic: DIAG_TOPICS.loopMs, color: 'var(--accent)' }]}
          width={size.width}
          height={size.height}
          windowSec={60}
          yMin={0}
          labelEnds
          fill
          lineWidth={2}
          ariaLabel="Mean loop time of each second, over the last 60 seconds"
        />
        )}
      </div>
    </div>
  );
}

export function LoopCard() {
  const live = useRobotLive();
  const replay = useRobot((s) => s.source === 'replay');
  const diag = useRobot((s) => !!s.hello?.features.diag);
  const helloSeen = useRobot((s) => s.hello != null);
  const devices = useRobot((s) => s.devices?.devices ?? NO_DEVICES);
  const monitorHz = useHwMonitor((s) => (s.sent?.enabled ? s.sent.hz : null));
  const hubNames = useMemo(() => hubTopicNames(devices), [devices]);
  const names = useMemo(() => [...LOOP_TOPICS, ...hubNames], [hubNames]);
  const raw = useTopicValues(names);
  const values = useMemo(() => valuesOf(names, raw), [names, raw]);
  const old = useOldSince(names) != null;
  const r = loopReadings(values);
  const opActive = useRobot((s) => activeOpModeName(s.opModeState) != null);
  // each OpMode sets its own bulk read mode: with none in INIT or running there is nothing to report
  const bulk = bulkModeActive(opActive) ? bulkSummary(hubRows(devices, values)) : null;
  const monitor = monitorText(r.monitorMs, monitorHz);
  const [heapUsed, heapMax] = useTopicValues(HEAP_TOPICS);
  const heap = heapText(heapUsed, heapMax);

  const oldLibrary = helloSeen && !diag && !replay;
  let body;
  if (!live) {
    body = <InlineState kind="offline" title="Waiting for the robot" hint="Connect to the robot, or replay a recording, to see its loop time." what="its loop time" />;
  } else if (oldLibrary) {
    body = <InlineState kind="error" title="No loop time from this robot" hint="The robot did not report loop times. Update the Kinetic library in your project." />;
  } else if (r.loopMs == null) {
    body = replay ? (
      <InlineState kind="waiting" title="No loop time here" hint="This part of the recording has no loop time: no OpMode was running, or an older library recorded it." />
    ) : (
      <InlineState kind="waiting" title="No loop time yet" hint="Start an OpMode to see its loop time." />
    );
  } else {
    body = (
      <>
        <div className={`sp-stats ${old ? 'is-old' : ''}`} role="group" aria-label="Loop time">
          <Stat label="Mean">{msText(r.loopMs)}</Stat>
          <Stat label="95 of 100 within" title="95 of 100 loops were this fast or faster">
            {msText(r.p95Ms)}
          </Stat>
          <Stat label="Slowest">{msText(r.maxMs)}</Stat>
          <Stat label="Loops per second">{hzText(r.hz).replace(/ Hz$/, '')}</Stat>
        </div>
        <LoopTrend />
      </>
    );
  }

  return (
    <PanelCard icon="clock" title="Loop time" sub="Your OpMode's loop, each second">
      <div className="sp-col" style={{ gap: 12 }}>
        {body}
        {live && !oldLibrary && (
          <ul className="diag-loop-lines hint">
            <li>
              Timed from telemetry.update() once per loop. If your OpMode calls Kinetic.loop() in its loop, that gives the exact loop time instead.
            </li>
            {bulk && <li>Bulk reads: {bulk}.</li>}
            {monitor && <li>{monitor}.</li>}
            {heap && <li>{heap}.</li>}
          </ul>
        )}
      </div>
    </PanelCard>
  );
}
