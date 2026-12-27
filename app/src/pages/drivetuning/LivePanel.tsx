// The graph and readouts of the running test on its card.
import { useEffect, useMemo, useState } from 'react';
import type { DriveTestKind } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { testSession, useTestSession } from '../../robot/testSession';
import { TEST_LABELS } from '../../tuning/drive/order';
import { fmtValue } from './analysisHelpers';
import { lastSeconds, LiveGraph, sampleSeries } from './LiveGraph';
import { numOrUndef } from '../../lib/num';

/**
 * The live graph while this card's test runs (the run view's "Show the graph" uncovers it); a finished run's graph is
 * under the result's Details.  It shows the last few seconds ("Graph length" under More).  A run whose gains are typed
 * live keeps the page usable, so it can pause the graph with its own button (never a key); during any other powered
 * run a click stops the robot, so there is no pause button to press by mistake.
 */
export function LivePanel({ test, windowS, liveEdit }: { test: DriveTestKind; windowS: string; liveEdit: boolean }) {
  const running = useTestSession((s) => s.test === test && s.target?.kind === 'drive' && (s.phase === 'starting' || s.phase === 'running' || s.phase === 'stopping'));
  const version = useTestSession((s) => s.samplesVersion);
  const values = useTestSession((s) => s.values);
  const data = useMemo(() => {
    if (!running) return { x: [], series: [] };
    const smp = testSession.getSamples();
    return sampleSeries(smp.columns, smp.rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, version]);
  const [paused, setPaused] = useState<ReturnType<typeof sampleSeries> | null>(null);
  useEffect(() => {
    if (!running) setPaused(null);
  }, [running]);
  if (!running) return null;
  const win = numOrUndef(windowS);
  const live = lastSeconds(data, win !== undefined && win > 0 ? win : 5);
  const shown = paused ?? live;
  const readouts = Object.entries(values).slice(0, 6);
  return (
    <section className="dt-live" aria-label="Live graph">
      {readouts.length > 0 && (
        <dl className="dt-readouts">
          {readouts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="mono">{fmtValue(v, 4)}</dd>
            </div>
          ))}
        </dl>
      )}
      {liveEdit && (
        <div className="dt-graph-tools">
          <button type="button" className="btn small ghost" onClick={() => setPaused(paused ? null : live)}>
            <LineIcon className="dt-ic" d={paused ? LINE_ICONS.play : LINE_ICONS.pause} size={14} />
            {paused ? 'Resume graph' : 'Pause graph'}
          </button>
        </div>
      )}
      {shown.x.length > 1 ? (
        <LiveGraph x={shown.x} series={shown.series} leftLabel="Speed" rightLabel="Power" label={`${TEST_LABELS[test]} samples`} />
      ) : (
        <p className="dt-small-note">Waiting for samples from the robot.</p>
      )}
    </section>
  );
}
