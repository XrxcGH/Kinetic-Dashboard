// The Vision page's Fusion card: for each pose estimator the robot
// publishes (KineticPoseEstimator, found by role in fusionTopics.ts), its mode, the latest decision, the frames per
// reason as a bar chart with labels and numbers, a timeline of accepted and rejected frames (marks with numbers and
// words), and the current std devs with units.  In Shadow mode it says that the team's code applies nothing yet.  No
// dashboard widget in Phase 2.  It reads topics only: no robot request.  The timeline is built on this laptop from
// the growth of "<name>/counts" while the card is on screen.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ANY_VALUES } from '../../robot/contact';
import { useOldSince } from '../../robot/selectors';
import { useRobot, type RobotStore } from '../../robot/store';
import { useThrottledRobot } from '../../dashboard/widgetEnv';
import { InlineState, PanelCard, Stat } from '../../components/panelKit';
import { Callout } from '../../components/pageKit';
import {
  REASON_HINT,
  bucketText,
  countBars,
  decisionLabel,
  estimatorTopicList,
  frameEvent,
  fusionEstimators,
  inchesText,
  keepEvents,
  parseCounts,
  radiansText,
  readFusion,
  reasonOf,
  timelineBuckets,
  timelineSummary,
  type EstimatorTopics,
  type FrameEvent,
  type FusionReading,
  type Triple,
} from './fusionTopics';
import '../../components/panelKit.css';
import '../../components/pageKit.css';
import './fusion.css';

/** The timeline's window (s) and how many marks it has. */
const WINDOW_SEC = 30;
const BUCKETS = 15;
const WINDOW_MS = WINDOW_SEC * 1000;
/** The timeline's right end. */
const NOW_WORD = 'Now';

const NONE: unknown[] = [];
const sameItems = (a: readonly unknown[], b: readonly unknown[]) => a === b || (a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

/** The laptop's clock: the timeline is built here from when each counts value arrived, so one clock is enough. */
const nowMs = () => performance.now();

interface Sampler {
  raw: unknown;
  counts: number[] | null;
  events: FrameEvent[];
  /** The latest correction that was not zero, for the "Latest correction" line. */
  lastCorrection: Triple | null;
}

/** Follows every estimator's counts and correction values (each new value, not the throttled render). */
function useFrameEvents(estimators: EstimatorTopics[]): Map<string, Sampler> {
  const samplers = useRef(new Map<string, Sampler>());
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!estimators.length) return;
    const map = samplers.current;
    for (const k of [...map.keys()]) if (!estimators.some((e) => e.name === k)) map.delete(k);
    const step = (s: RobotStore) => {
      const t = nowMs();
      for (const e of estimators) {
        let sm = map.get(e.name);
        if (!sm) map.set(e.name, (sm = { raw: undefined, counts: null, events: [], lastCorrection: null }));
        if (e.correction) {
          const c = s.values[e.correction];
          if (Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every((x) => typeof x === 'number' && Number.isFinite(x)) && c.slice(0, 3).some((x) => x !== 0)) {
            sm.lastCorrection = [c[0], c[1], c[2]] as Triple;
          }
        }
        if (!e.counts) continue;
        const raw = s.values[e.counts];
        if (raw === sm.raw) continue;
        sm.raw = raw;
        const next = parseCounts(raw);
        const ev = frameEvent(sm.counts, next, t);
        sm.counts = next;
        if (ev) sm.events = keepEvents(sm.events, ev, t, WINDOW_MS);
      }
    };
    step(useRobot.getState());
    const unsub = useRobot.subscribe(step);
    // The marks move along once a second, frames or not.
    const id = window.setInterval(() => setTick((n) => (n + 1) % 1_000_000), 1000);
    return () => {
      unsub();
      window.clearInterval(id);
    };
  }, [estimators]);
  return samplers.current;
}

function ModeText({ mode, sent }: { mode: FusionReading['mode']; sent: boolean }) {
  if (mode === 'apply') return <>Apply</>;
  if (mode === 'shadow') return <>Shadow</>;
  return <span className="muted">{sent ? 'Waiting' : 'Not reported'}</span>;
}

function DecisionText({ decision }: { decision: string | null }) {
  if (!decision) return <span className="muted">No frames yet</span>;
  const ok = decision === 'accepted';
  return (
    <span className={`fu-decision ${ok ? 'ok' : 'rej'}`}>
      <span aria-hidden>{ok ? '✓' : '✕'}</span> {ok ? 'Accepted' : `Rejected: ${decisionLabel(decision).toLowerCase()}`}
    </span>
  );
}

function CountChart({ reading }: { reading: FusionReading }) {
  if (!reading.counts) return <p className="hint fu-note">This robot does not send the frame counts.</p>;
  const bars = countBars(reading.counts);
  return (
    <ul className="fu-bars" aria-label="Frames per reason">
      {bars.map((b) => {
        const ok = b.reason === 'accepted';
        return (
          <li key={b.reason} className="fu-bar-row" title={REASON_HINT[b.reason]} data-fu-reason={b.reason}>
            <span className="fu-bar-label">
              <span aria-hidden className="fu-glyph">
                {ok ? '✓' : '✕'}
              </span>
              <span>{b.label}</span>
              <span className="sp-sr-only">{ok ? '' : ' (rejected)'}</span>
            </span>
            <span className="fu-bar-track" aria-hidden>
              <span className={`fu-bar-fill ${ok ? 'ok' : 'rej'}`} style={{ width: `${(b.share * 100).toFixed(1)}%` }} />
            </span>
            <span className="fu-bar-num mono">{b.count}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Timeline({ events }: { events: FrameEvent[] }) {
  const buckets = timelineBuckets(events, nowMs(), WINDOW_MS, BUCKETS);
  const summary = timelineSummary(buckets, WINDOW_SEC);
  return (
    <div className="fu-timeline">
      <p className="hint fu-note">
        {summary}
      </p>
      <div className="fu-tl-grid" aria-hidden>
        <span className="fu-tl-head">
          <span className="fu-glyph">✓</span> Accepted
        </span>
        {buckets.map((b, i) => (
          <span key={`a${i}`} className={`fu-mark acc ${b.accepted ? '' : 'none'}`} title={bucketText(b)}>
            {b.accepted || '·'}
          </span>
        ))}
        <span className="fu-tl-head">
          <span className="fu-glyph">✕</span> Rejected
        </span>
        {buckets.map((b, i) => (
          <span key={`r${i}`} className={`fu-mark rej ${b.rejected ? '' : 'none'}`} title={bucketText(b)}>
            {b.rejected || '·'}
          </span>
        ))}
        <span className="fu-tl-from">{`${WINDOW_SEC} s ago`}</span>
        <span className="fu-tl-now">{NOW_WORD}</span>
      </div>
      <ul className="sp-sr-only" aria-label={`Accepted and rejected frames, every ${WINDOW_SEC / BUCKETS} s over the last ${WINDOW_SEC} s`}>
        {buckets.map((b, i) => (
          <li key={i}>{bucketText(b)}</li>
        ))}
      </ul>
    </div>
  );
}

function StdDevTable({ reading, sent }: { reading: FusionReading; sent: boolean }) {
  const sd = reading.stdDevs;
  if (!sd && sent) return <p className="hint fu-note">Waiting for the first value.</p>;
  if (!sd) {
    return <p className="hint fu-note">Not reported: the robot's Kinetic library is older than the one that sends std devs. Update it to see them here.</p>;
  }
  const row = (label: string, hint: string, v: Triple) => (
    <tr>
      <th scope="row" title={hint}>
        {label}
      </th>
      <td className="mono">{inchesText(v[0])}</td>
      <td className="mono">{inchesText(v[1])}</td>
      <td className="mono">{radiansText(v[2])}</td>
    </tr>
  );
  return (
    <div className="fu-table-wrap">
      <table className="fu-table">
        <caption className="sp-sr-only">Std devs in inches and radians</caption>
        <thead>
          <tr>
            <th scope="col">Source</th>
            <th scope="col">x</th>
            <th scope="col">y</th>
            <th scope="col">Heading</th>
          </tr>
        </thead>
        <tbody>
          {row('Vision', "The latest accepted frame's std devs (the base ones before a frame is accepted)", sd.vision)}
          {sd.odometry && row('Odometry', 'Odometry std devs one second after a correction; they grow with the time since the last accepted frame', sd.odometry)}
        </tbody>
      </table>
    </div>
  );
}

function correctionText(c: Triple): string {
  return `x ${c[0].toFixed(2)} in, y ${c[1].toFixed(2)} in, heading ${c[2].toFixed(3)} rad`;
}

function EstimatorView({ e, reading, sampler, titled }: { e: EstimatorTopics; reading: FusionReading; sampler: Sampler | undefined; titled: boolean }) {
  const last = sampler?.lastCorrection ?? null;
  const pct = reading.total > 0 ? Math.round((reading.accepted / reading.total) * 100) : null;
  const reason = reasonOf(reading.decision);
  return (
    <section className="fu-est" aria-label={`Estimator ${e.name}`} data-fu-estimator={e.name}>
      {titled && <h3 className="fu-name">{e.name}</h3>}
      {reading.mode === 'shadow' && (
        <Callout kind="info" role="status" className="fu-shadow">
          <strong>Shadow mode: your code applies nothing until you switch to Apply.</strong> The estimator runs every gate and
          publishes the fused pose, but correctionX(), correctionY(), and correctionHeading() return 0. Switch with mode(KineticPoseEstimator.APPLY) when the fused pose
          tracks the robot.
        </Callout>
      )}
      <div className="sp-stats dense fu-stats" role="group" aria-label={`${e.name}: status`}>
        <Stat label="Mode" title="Shadow: the fused pose is published, but the correction methods return 0. Apply: your code gets the real corrections.">
          <ModeText mode={reading.mode} sent={!!e.mode} />
        </Stat>
        <Stat label="Last decision" title={reason ? REASON_HINT[reason] : 'What the estimator decided about the latest vision frame'}>
          <DecisionText decision={reading.decision} />
        </Stat>
        <Stat label="Frames" title="Vision frames the estimator has seen since the robot code started">
          {reading.counts ? reading.total : <span className="muted">Not reported</span>}
        </Stat>
        <Stat label="Accepted" title="The share of frames the estimator used">
          {pct == null ? <span className="muted">None yet</span> : `${pct}%`}
        </Stat>
      </div>
      {e.correction && (
        <p className="hint fu-note">
          {reading.mode === 'apply' ? 'Latest correction' : 'Latest would-be correction'}: {last ? correctionText(last) : 'none yet'}
        </p>
      )}
      <div className="fu-grid">
        <div className="fu-block">
          <h4 className="fu-title">Frames per reason</h4>
          <CountChart reading={reading} />
        </div>
        <div className="fu-block">
          <h4 className="fu-title">Std devs</h4>
          <StdDevTable reading={reading} sent={!!e.stdDevs} />
        </div>
      </div>
      <div className="fu-block">
        <h4 className="fu-title">Accepted and rejected frames</h4>
        {e.counts ? <Timeline events={sampler?.events ?? []} /> : <p className="hint fu-note">This robot does not send the frame counts.</p>}
      </div>
    </section>
  );
}

export default function FusionCard() {
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const lastValues = useOldSince([ANY_VALUES]) != null; // after the connection is lost, they stay
  const topics = useRobot((s) => s.topics);
  const estimators = useMemo(() => fusionEstimators(topics), [topics]);
  const list = useMemo(() => estimators.flatMap(estimatorTopicList), [estimators]);
  const data = useThrottledRobot((s) => (list.length ? [list, ...list.map((t) => s.values[t])] : NONE), sameItems);
  const samplers = useFrameEvents(estimators);
  const values = useMemo(() => {
    const out: Record<string, unknown> = {};
    if (data[0] === list) list.forEach((t, i) => (out[t] = data[1 + i]));
    return out;
  }, [data, list]);

  let body;
  if (!connected && !lastValues) {
    body = <InlineState kind="offline" title="Not connected" hint="Connect to the robot to see its pose estimator's decisions." what="its pose estimator" />;
  } else if (!estimators.length) {
    body = <InlineState kind="empty" title="No pose estimator" hint="The card fills in when the robot code runs a KineticPoseEstimator and calls send() every loop." />;
  } else {
    body = (
      <div className="fu-body">
        {estimators.map((e) => (
          <EstimatorView key={e.name} e={e} reading={readFusion(values, e)} sampler={samplers.get(e.name)} titled={estimators.length > 1} />
        ))}
      </div>
    );
  }

  return (
    <PanelCard icon="chart" title="Fusion" sub={estimators.length === 1 ? estimators[0].name : undefined} className="vp-card">
      {body}
    </PanelCard>
  );
}
